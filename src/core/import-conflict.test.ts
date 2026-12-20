import { describe, expect, test } from "nsh/test";
import { exportBackupJson } from "./backup";
import {
  buildImportBatchReport,
  computeImportReplacePreview,
  materializeIndependentSource,
  materializeReplacementSource,
  planImportEntries,
} from "./import-conflict";
import { detectAndImportFile } from "./smart-import";
import type { RawBookmark, Source } from "./types";

const STANDARD_NETSCAPE_HEADER = [
  "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
  "<!-- This is an automatically generated file.",
  "     It will be read and overwritten.",
  "     DO NOT EDIT! -->",
  '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
  "<TITLE>Bookmarks</TITLE>",
  "<H1>Bookmarks</H1>",
  "<DL><p>",
].join("\n");

function makeHtml(links: { url: string; title: string; folder?: string }[]): string {
  const rows = links
    .map((item) => {
      const a = `<DT><A HREF="${item.url}" ADD_DATE="1797604200">${item.title}</A>`;
      if (!item.folder) return `  ${a}`;
      return `  <DT><H3>${item.folder}</H3>\n  <DL><p>\n    ${a}\n  </DL><p>`;
    })
    .join("\n");
  return `${STANDARD_NETSCAPE_HEADER}\n${rows}\n</DL><p>`;
}

describe("import-conflict engine (Issue #21 / D02)", () => {
  test("T7: detects same-name same-header different-body file as conflict defaulting to keep-separate with accurate +/- preview", () => {
    const workHtml = makeHtml([
      { url: "https://work.example.com/roadmap", title: "Work Roadmap" },
      { url: "https://github.com/shared/repo", title: "Shared Repo" },
    ]);
    const personalHtml = makeHtml([
      { url: "https://personal.example.com/recipes", title: "Personal Recipes" },
      { url: "https://personal.example.com/travel", title: "Travel Notes" },
      { url: "https://github.com/shared/repo", title: "Shared Repo" },
    ]);

    const first = detectAndImportFile("/Users/alice/work/bookmarks.html", workHtml);
    const existingSources: Source[] = [first.source!];
    const existingRaw: RawBookmark[] = first.bookmarks;

    const plan = planImportEntries(
      [
        {
          name: "bookmarks.html",
          path: "/Users/alice/personal/bookmarks.html",
          content: personalHtml,
        },
      ],
      existingSources,
      existingRaw,
    );

    expect(plan.hasConflicts).toBe(true);
    expect(plan.hasDuplicates).toBe(false);
    expect(plan.items).toHaveLength(1);

    const item = plan.items[0]!;
    expect(item.kind).toBe("name-conflict");
    expect(item.action).toBe("keep-separate");
    expect(item.separateSourceName).toContain("personal");
    expect(item.conflictCandidates).toHaveLength(1);

    const preview = item.conflictCandidates[0]!;
    expect(preview.targetSourceId).toBe(first.source!.id);
    expect(preview.targetBookmarkCount).toBe(2);
    expect(preview.incomingBookmarkCount).toBe(3);
    expect(preview.addedCount).toBe(2);
    expect(preview.removedCount).toBe(1);
    expect(preview.updatedCount).toBe(0);
    expect(preview.unchangedCount).toBe(1);

    // Materializing keep-separate yields a distinct sourceId that never overwrites first
    const independent = materializeIndependentSource(
      item,
      new Set(existingSources.map((s) => s.id)),
    );
    expect(independent.source.id).not.toBe(first.source!.id);
    expect(independent.source.name).toBe(item.separateSourceName);
    expect(independent.bookmarks.every((b) => b.sourceId === independent.source.id)).toBe(true);
  });

  test("detects exact full-content duplicates regardless of filename and skips by default", () => {
    const html = makeHtml([
      { url: "https://nsh.dev/docs", title: "NSH Docs" },
      { url: "https://github.com/jm-vivo/zbin-chrom", title: "Bookmark Hub" },
    ]);
    const first = detectAndImportFile("/dirA/bookmarks.html", html);

    // Same name + exact same content
    const planSameName = planImportEntries(
      [{ name: "bookmarks.html", path: "/dirB/bookmarks.html", content: html }],
      [first.source!],
      first.bookmarks,
    );
    expect(planSameName.hasConflicts).toBe(false);
    expect(planSameName.hasDuplicates).toBe(true);
    expect(planSameName.items[0]?.kind).toBe("exact-duplicate");
    expect(planSameName.items[0]?.action).toBe("skip");
    expect(planSameName.items[0]?.matchedSourceId).toBe(first.source!.id);

    // Renamed copy with exact same content is also detected as exact duplicate
    const planRenamed = planImportEntries(
      [{ name: "bookmarks-copy.html", content: html }],
      [first.source!],
      first.bookmarks,
    );
    expect(planRenamed.hasDuplicates).toBe(true);
    expect(planRenamed.items[0]?.kind).toBe("exact-duplicate");
    expect(planRenamed.items[0]?.action).toBe("skip");
  });

  test("preserves legacy sources when exact file identity cannot be established", () => {
    const html = makeHtml([
      { url: "https://legacy.example.com/a", title: "Legacy A" },
    ]);
    const parsed = detectAndImportFile("bookmarks.html", html);
    const legacySource: Source = {
      ...parsed.source!,
      id: "imported:html-deadbeef",
      contentHash: undefined,
      importFileName: undefined,
      bookmarksPath: "imported://bookmarks.html",
    };
    const legacyRaw = parsed.bookmarks.map((b) => ({
      ...b,
      sourceId: legacySource.id,
    }));

    const dupPlan = planImportEntries(
      [{ name: "bookmarks.html", content: html }],
      [legacySource],
      legacyRaw,
    );
    expect(dupPlan.items[0]?.kind).toBe("name-conflict");
    expect(dupPlan.items[0]?.action).toBe("keep-separate");

    const differentHtml = makeHtml([
      { url: "https://legacy.example.com/b", title: "Legacy B" },
    ]);
    const conflictPlan = planImportEntries(
      [{ name: "bookmarks.html", content: differentHtml }],
      [legacySource],
      legacyRaw,
    );
    expect(conflictPlan.items[0]?.kind).toBe("name-conflict");
    expect(conflictPlan.items[0]?.action).toBe("keep-separate");
  });

  test("classifies mixed batch entries individually: new, exact-duplicate, intra-batch duplicate, invalid, and tooLarge", () => {
    const existingHtml = makeHtml([
      { url: "https://existing.example.com", title: "Existing" },
    ]);
    const newHtml = makeHtml([
      { url: "https://brandnew.example.com", title: "Brand New" },
    ]);
    const first = detectAndImportFile("existing.html", existingHtml);

    const plan = planImportEntries(
      [
        { name: "new_links.html", content: newHtml },
        { name: "existing.html", content: existingHtml },
        { name: "new_links_dup.html", content: newHtml },
        { name: "corrupt.txt", content: "not a bookmark file at all" },
        { name: "huge.html", readErrorCode: "tooLarge" },
      ],
      [first.source!],
      first.bookmarks,
    );

    expect(plan.hasConflicts).toBe(false);
    expect(plan.hasDuplicates).toBe(true);
    expect(plan.hasInvalid).toBe(true);
    expect(plan.items.map((i) => i.kind)).toEqual([
      "new",
      "exact-duplicate",
      "exact-duplicate",
      "invalid",
      "invalid",
    ]);
    expect(plan.items[4]?.errorCode).toBe("tooLarge");
  });

  test("disambiguates two brand-new same-name files dropped together in one batch", () => {
    const htmlA = makeHtml([{ url: "https://a.example.com", title: "Alpha" }]);
    const htmlB = makeHtml([{ url: "https://b.example.com", title: "Beta" }]);

    const plan = planImportEntries(
      [
        { name: "bookmarks.html", path: "/work/bookmarks.html", content: htmlA },
        { name: "bookmarks.html", path: "/personal/bookmarks.html", content: htmlB },
      ],
      [],
      [],
    );

    expect(plan.hasConflicts).toBe(false);
    expect(plan.items).toHaveLength(2);
    expect(plan.items[0]?.kind).toBe("new");
    expect(plan.items[1]?.kind).toBe("new");
    expect(plan.items[0]?.separateSourceName).toContain("work");
    expect(plan.items[1]?.separateSourceName).toContain("personal");
    expect(plan.items[0]?.separateSourceName).not.toBe(
      plan.items[1]?.separateSourceName,
    );
  });

  test("update-source mode pre-selects replace with diff preview, skips identical content, and rejects JSON backup", () => {
    const v1 = makeHtml([
      { url: "https://example.com/keep", title: "Keep" },
      { url: "https://example.com/old", title: "Old" },
      { url: "https://example.com/rename", title: "Title V1" },
    ]);
    const v2 = makeHtml([
      { url: "https://example.com/keep", title: "Keep" },
      { url: "https://example.com/rename", title: "Title V2" },
      { url: "https://example.com/new1", title: "New 1" },
      { url: "https://example.com/new2", title: "New 2" },
    ]);
    const base = detectAndImportFile("work.html", v1);

    const updatePlan = planImportEntries(
      [{ name: "work_updated.html", content: v2 }],
      [base.source!],
      base.bookmarks,
      { mode: "update-source", updateTargetSourceId: base.source!.id },
    );
    expect(updatePlan.hasConflicts).toBe(true);
    expect(updatePlan.items[0]?.action).toBe("replace");
    expect(updatePlan.items[0]?.replaceTargetSourceId).toBe(base.source!.id);
    expect(updatePlan.items[0]?.conflictCandidates[0]).toMatchObject({
      targetBookmarkCount: 3,
      incomingBookmarkCount: 4,
      addedCount: 2,
      removedCount: 1,
      updatedCount: 1,
      unchangedCount: 1,
    });

    const replaced = materializeReplacementSource(
      updatePlan.items[0]!,
      base.source!,
    );
    expect(replaced.source.id).toBe(base.source!.id);
    expect(replaced.bookmarks.every((b) => b.sourceId === base.source!.id)).toBe(true);
    expect(replaced.source.name).toBe(base.source!.name);
    expect(replaced.source.contentHash).toBe(updatePlan.items[0]!.parsed!.contentHash);

    // Exact same content in update-source mode -> skipped as exact-duplicate
    const samePlan = planImportEntries(
      [{ name: "work.html", content: v1 }],
      [base.source!],
      base.bookmarks,
      { mode: "update-source", updateTargetSourceId: base.source!.id },
    );
    expect(samePlan.hasConflicts).toBe(false);
    expect(samePlan.items[0]?.kind).toBe("exact-duplicate");

    // JSON metadata backup cannot replace a bookmark source
    const backupPlan = planImportEntries(
      [
        {
          name: "backup.json",
          content: exportBackupJson({ sources: [], userData: {} }),
        },
      ],
      [base.source!],
      base.bookmarks,
      { mode: "update-source", updateTargetSourceId: base.source!.id },
    );
    expect(backupPlan.items[0]?.kind).toBe("invalid");
    expect(backupPlan.items[0]?.errorCode).toBe("updateBackupUnsupported");
  });

  test("computeImportReplacePreview ignores bookmark reordering and buildImportBatchReport tallies statuses", () => {
    const src: Source = {
      id: "imported:html-1",
      browser: "chrome",
      profileDir: "work",
      name: "Work",
      origin: "imported",
      bookmarksPath: "imported://work.html",
      enabled: true,
    };
    const prev: RawBookmark[] = [
      { sourceId: src.id, guid: "1", title: "A", url: "https://a.com/", folderPath: ["Dev"], dateAdded: 1 },
      { sourceId: src.id, guid: "2", title: "B", url: "https://b.com/", folderPath: ["Dev"], dateAdded: 2 },
    ];
    const reorderedNext: RawBookmark[] = [
      { sourceId: "imported:html-2", guid: "9", title: "B", url: "https://www.b.com", folderPath: ["Dev"], dateAdded: 2 },
      { sourceId: "imported:html-2", guid: "8", title: "A", url: "https://a.com", folderPath: ["Dev"], dateAdded: 1 },
    ];

    const preview = computeImportReplacePreview(src, prev, reorderedNext);
    expect(preview.addedCount).toBe(0);
    expect(preview.removedCount).toBe(0);
    expect(preview.updatedCount).toBe(0);
    expect(preview.unchangedCount).toBe(2);

    const report = buildImportBatchReport([
      { id: "1", fileName: "a.html", status: "success", detail: "imported", bookmarkCount: 5 },
      { id: "2", fileName: "b.html", status: "skipped", detail: "exact-duplicate" },
      { id: "3", fileName: "c.txt", status: "failed", detail: "error", errorCode: "parseFailed" },
      { id: "4", fileName: "d.html", status: "cancelled", detail: "cancelled" },
    ]);
    expect(report.successCount).toBe(1);
    expect(report.skippedCount).toBe(1);
    expect(report.failedCount).toBe(1);
    expect(report.cancelledCount).toBe(1);
    expect(report.totalImportedBookmarks).toBe(5);
  });
});
