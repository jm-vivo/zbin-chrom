import { describe, expect, test } from "nsh/test";
import {
  closeExportDialog,
  confirmExportHtml,
  exportDialogOpen,
  exportHtml,
  exportIncludeNotes,
  exportIncludeTags,
  exportPlan,
  exportScopeMode,
  importNetscapeHtml,
  openExportDialog,
  setActiveView,
  setExportIncludeNotes,
  setExportIncludeTags,
  setExportScopeMode,
  setExportSelectedSourceId,
  setNote,
  setQuery,
  setSourceFilter,
  setTags,
  sources,
} from "./store";
import { fnv1aHex } from "./core/hash";
import { parseNetscapeHtml } from "./core/html-importer";
import { normalizeUrl } from "./core/normalize";

describe("store export confirmation & isolation (Issue #20 / D01)", () => {
  test("enforces Work/Personal isolation, tag/note exclusion, all-visible preview consistency, empty guard, and cancel no-write", async () => {
    const personalHtml = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>个人私密</H3>
  <DL><p>
    <DT><A HREF="https://personal.me/diary" ADD_DATE="1700000300">私人日记</A>
    <DT><A HREF="https://shared.example/guide?utm_source=personal#secret" ADD_DATE="1700000250">私人共享标题</A>
  </DL><p>
</DL><p>`;

    const workHtml = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3>工作书签</H3>
  <DL><p>
    <DT><A HREF="https://work.internal/rfc" ADD_DATE="1700000200">公司 RFC 文档</A>
    <DT><A HREF="https://shared.example/guide?utm_source=work" ADD_DATE="1700000100">工作指南</A>
  </DL><p>
</DL><p>`;

    const personalAdded = importNetscapeHtml(personalHtml, "个人账号");
    const workAdded = importNetscapeHtml(workHtml, "工作账号");
    expect(personalAdded).toBe(2);
    expect(workAdded).toBe(2);

    const allSources = sources();
    const personalSrc = allSources.find((s) => s.name === "个人账号")!;
    const workSrc = allSources.find((s) => s.name === "工作账号")!;
    expect(personalSrc).toBeDefined();
    expect(workSrc).toBeDefined();

    const sharedId = fnv1aHex(
      normalizeUrl("https://shared.example/guide?utm_source=work"),
    );
    setTags(sharedId, ["个人/隐私", "工作/文档"]);
    setNote(sharedId, "私人备注不要外泄");

    const written: { path: string; html: string }[] = [];
    const makeWriter = (label: string) => async (html: string) => {
      const path = `/exports/${label}.html`;
      written.push({ path, html });
      return path;
    };

    // 1. Filter to Work -> openExportDialog defaults to "current", Work-only, tags/notes OFF
    setActiveView("all");
    setQuery("");
    setSourceFilter(workSrc.id);
    openExportDialog();

    expect(exportDialogOpen()).toBe(true);
    expect(exportScopeMode()).toBe("current");
    expect(exportIncludeTags()).toBe(false);
    expect(exportIncludeNotes()).toBe(false);
    expect(exportPlan().count).toBe(2);
    expect(exportPlan().includedSources.map((s) => s.id)).toEqual([workSrc.id]);

    // 2. Cancel closes dialog without writing any file
    closeExportDialog();
    expect(exportDialogOpen()).toBe(false);
    expect(written).toHaveLength(0);

    // 3. Reopen under Work filter and confirm -> writes ONLY Work items with Work original URL/title/folder & no personal tags/notes
    openExportDialog();
    const workRes = await confirmExportHtml({ writer: makeWriter("work") });
    expect(workRes.exported).toBe(true);
    expect(workRes.count).toBe(2);
    expect(workRes.filePath).toBe("/exports/work.html");
    expect(exportDialogOpen()).toBe(false);
    expect(written).toHaveLength(1);

    const workExportedHtml = written[0]!.html;
    const workParsed = parseNetscapeHtml(workExportedHtml, "verify:work");
    expect(workParsed.bookmarks).toHaveLength(2);
    expect(workExportedHtml).not.toContain("personal.me");
    expect(workExportedHtml).not.toContain("私人日记");
    expect(workExportedHtml).not.toContain("个人私密");
    expect(workExportedHtml).not.toContain("私人共享标题");
    expect(workExportedHtml).not.toContain("utm_source=personal");
    expect(workExportedHtml).not.toContain("个人/隐私");
    expect(workExportedHtml).not.toContain("TAGS=");
    expect(workExportedHtml).not.toContain("私人备注不要外泄");
    expect(workExportedHtml).toContain("https://work.internal/rfc");
    expect(workExportedHtml).toContain("https://shared.example/guide?utm_source=work");
    expect(workExportedHtml).toContain("工作指南");
    expect(workExportedHtml).toContain("<DT><H3>工作书签</H3>");

    // 4. Opting in tags & notes writes them explicitly
    openExportDialog();
    setExportIncludeTags(true);
    setExportIncludeNotes(true);
    const workMetaRes = await confirmExportHtml({
      writer: makeWriter("work-meta"),
    });
    expect(workMetaRes.exported).toBe(true);
    const workMetaHtml = written[1]!.html;
    expect(workMetaHtml).toContain('TAGS="个人/隐私,工作/文档"');
    expect(workMetaHtml).toContain("<DD>私人备注不要外泄");

    // 5. Switch to "all" (全部可见) -> preview count (3) matches exported count (3)
    openExportDialog();
    setExportScopeMode("all");
    expect(exportPlan().count).toBe(3);
    expect(exportPlan().includedSources.map((s) => s.id).sort()).toEqual(
      [personalSrc.id, workSrc.id].sort(),
    );
    const allRes = await confirmExportHtml({ writer: makeWriter("all") });
    expect(allRes.exported).toBe(true);
    expect(allRes.count).toBe(3);
    const allExportedHtml = written[2]!.html;
    expect(parseNetscapeHtml(allExportedHtml, "verify:all").bookmarks).toHaveLength(
      3,
    );

    // 6. Specific source mode ("source") picks Personal cleanly even while library filter is Work
    openExportDialog();
    setExportSelectedSourceId(personalSrc.id);
    expect(exportScopeMode()).toBe("source");
    expect(exportPlan().count).toBe(2);
    const personalRes = await confirmExportHtml({
      writer: makeWriter("personal"),
    });
    expect(personalRes.exported).toBe(true);
    const personalExportedHtml = written[3]!.html;
    expect(personalExportedHtml).toContain("https://personal.me/diary");
    expect(personalExportedHtml).toContain("私人共享标题");
    expect(personalExportedHtml).not.toContain("work.internal");
    expect(personalExportedHtml).not.toContain("工作书签");

    // 7. Empty filtered result NEVER falls back to full library and writes ZERO files
    const writesBeforeEmpty = written.length;
    setQuery("does-not-match-anything-xyz");
    openExportDialog();
    expect(exportScopeMode()).toBe("current");
    expect(exportPlan().count).toBe(0);

    const emptyConfirm = await confirmExportHtml({
      writer: makeWriter("should-not-write-1"),
    });
    expect(emptyConfirm.exported).toBe(false);
    expect(emptyConfirm.reason).toBe("empty");
    expect(emptyConfirm.count).toBe(0);
    expect(emptyConfirm.filePath).toBeNull();
    expect(written).toHaveLength(writesBeforeEmpty);

    const emptyDirect = await exportHtml({
      writer: makeWriter("should-not-write-2"),
    });
    expect(emptyDirect.exported).toBe(false);
    expect(emptyDirect.reason).toBe("empty");
    expect(written).toHaveLength(writesBeforeEmpty);

    // Cleanup store filter state
    closeExportDialog();
    setQuery("");
    setSourceFilter(null);
    setActiveView("all");
  });
});
