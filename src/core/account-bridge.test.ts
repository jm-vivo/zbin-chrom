import { join } from "path";
import { describe, expect, test } from "nsh/test";
import {
  buildInjectedSource,
  flattenExtensionTree,
  loadImportRecoveryPoints,
  loadImportedSources,
  parseInjectedPayload,
  removeImportRecoveryPoint,
  removeImportedSource,
  sanitizeAccountKey,
  saveImportRecoveryPoint,
  saveImportedSource,
  type ImportRecoveryPoint,
  type ImportedFsLike,
} from "./account-bridge";
import { fnv1aHex } from "./hash";
import { buildLibrary } from "./library";
import { createIndex, search } from "./search";
import { detectAndImportFile } from "./smart-import";

function makeMemoryFs(): {
  fs: ImportedFsLike;
  files: Map<string, string>;
  dirs: Set<string>;
} {
  const files = new Map<string, string>();
  const dirs = new Set<string>();

  const memFs: ImportedFsLike = {
    async mkdir(p) {
      dirs.add(p);
    },
    async writeFile(p, data) {
      files.set(p, data);
    },
    async readFile(p) {
      const val = files.get(p);
      if (val === undefined) throw new Error(`ENOENT: ${p}`);
      return val;
    },
    async readdir(dir) {
      const prefix = dir.endsWith("/") ? dir : `${dir}/`;
      const out: string[] = [];
      for (const key of files.keys()) {
        if (key.startsWith(prefix)) {
          const rest = key.slice(prefix.length);
          if (!rest.includes("/")) out.push(rest);
        }
      }
      return out;
    },
    async exists(p) {
      return files.has(p) || dirs.has(p);
    },
    async unlink(p) {
      files.delete(p);
    },
  };

  return { fs: memFs, files, dirs };
}

describe("account-bridge", () => {
  const sampleTree = [
    {
      id: "0",
      title: "",
      children: [
        {
          id: "1",
          title: "Bookmarks bar",
          children: [
            {
              id: "10",
              title: "开发文档",
              children: [
                {
                  id: "101",
                  title: "Native Shell",
                  url: "https://nsh.dev/docs/project-structure/",
                  dateAdded: 1797604200000,
                },
              ],
            },
            {
              id: "102",
              title: "",
              url: "https://github.com/jm-vivo/zbin-chrom",
              dateAdded: 1797605200000,
            },
          ],
        },
        {
          id: "2",
          title: "Other bookmarks",
          children: [
            {
              id: "201",
              title: "Gmail",
              url: "https://mail.google.com/",
              dateAdded: 1797600000000,
            },
          ],
        },
      ],
    },
  ];

  test("flattens Chrome MV3 bookmark tree and maps root folder names", () => {
    const flat = flattenExtensionTree(sampleTree, "ext:chrome_work");
    expect(flat).toHaveLength(3);
    expect(flat[0]).toMatchObject({
      sourceId: "ext:chrome_work",
      title: "Native Shell",
      url: "https://nsh.dev/docs/project-structure/",
      folderPath: ["书签栏", "开发文档"],
      dateAdded: 1797604200000,
    });
    // Empty title falls back to URL
    expect(flat[1]?.title).toBe("https://github.com/jm-vivo/zbin-chrom");
    expect(flat[2]?.folderPath).toEqual(["其他书签"]);
  });

  test("parses injected payload and builds stable Source keyed by Google account email", () => {
    const raw = JSON.stringify({
      schemaVersion: 1,
      browser: "chrome",
      profileName: "工作账号",
      accountEmail: "alice@company.dev",
      syncedAt: 1797673200000,
      bookmarks: sampleTree,
    });

    const payload = parseInjectedPayload(raw);
    const { source, bookmarks } = buildInjectedSource(payload);

    expect(source.browser).toBe("chrome");
    expect(source.account).toBe("alice@company.dev");
    expect(source.name).toBe("工作账号");
    expect(source.origin).toBe("extension");
    expect(bookmarks).toHaveLength(3);

    // Same Google email produces identical deterministic key even if profile label changes
    const k1 = sanitizeAccountKey("chrome", "Alice@Company.dev", undefined, "A");
    const k2 = sanitizeAccountKey("chrome", "alice@company.dev", undefined, "B");
    expect(k1).toBe(k2);
  });

  test("T7 persistence: two same-name same-header different-body HTML files persist separately and both remain searchable after reload", async () => {
    const testDir = "/virtual-data-dir/t7";
    const { fs: memFs } = makeMemoryFs();

    const sharedHeader = [
      "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
      "<!-- This is an automatically generated file.",
      "     It will be read and overwritten.",
      "     DO NOT EDIT! -->",
      '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
      "<TITLE>Bookmarks</TITLE>",
      "<H1>Bookmarks</H1>",
      "<DL><p>",
    ].join("\n");

    const workHtml = `${sharedHeader}
  <DT><A HREF="https://work.internal.dev/q4-plan" ADD_DATE="1797604200">工作内部规划</A>
  <DT><A HREF="https://github.com/shared/hub" ADD_DATE="1797604201">Shared Hub</A>
</DL><p>`;
    const personalHtml = `${sharedHeader}
  <DT><A HREF="https://personal.life.dev/coffee" ADD_DATE="1797604300">私人手冲咖啡指南</A>
  <DT><A HREF="https://github.com/shared/hub" ADD_DATE="1797604301">Shared Hub</A>
</DL><p>`;

    const work = detectAndImportFile("/Users/alice/work/bookmarks.html", workHtml);
    const personal = detectAndImportFile(
      "/Users/alice/personal/bookmarks.html",
      personalHtml,
    );

    const workPath = await saveImportedSource(
      work.source!,
      work.bookmarks,
      testDir,
      memFs,
    );
    const personalPath = await saveImportedSource(
      {
        ...personal.source!,
        name: `${personal.source!.name} (personal)`,
      },
      personal.bookmarks,
      testDir,
      memFs,
    );

    expect(workPath).not.toBeNull();
    expect(personalPath).not.toBeNull();
    expect(workPath).not.toBe(personalPath);

    // Simulate restart: reload from disk and search both unique records
    const reloaded = await loadImportedSources(testDir, memFs);
    expect(reloaded.sources).toHaveLength(2);
    expect(reloaded.rawBookmarks).toHaveLength(4);

    const library = buildLibrary(reloaded.rawBookmarks, {});
    const index = createIndex(library, reloaded.sources);

    const workHits = search(index, "工作内部规划");
    expect(workHits).toHaveLength(1);
    expect(workHits[0]?.item.url).toBe("https://work.internal.dev/q4-plan");

    const personalHits = search(index, "私人手冲咖啡指南");
    expect(personalHits).toHaveLength(1);
    expect(personalHits[0]?.item.url).toBe("https://personal.life.dev/coffee");

    const sharedHits = search(index, "Shared Hub");
    expect(sharedHits).toHaveLength(1);
    expect(sharedHits[0]?.item.occurrences).toHaveLength(2);

    // Clean up legacy fnv1a file if present & verify removal deletes persisted snapshot
    const legacyFile = join(
      testDir,
      "imported",
      `${fnv1aHex(work.source!.id)}.json`,
    );
    await memFs.writeFile(
      legacyFile,
      JSON.stringify({
        schemaVersion: 1,
        source: work.source!,
        bookmarks: work.bookmarks,
      }),
    );
    await saveImportedSource(work.source!, work.bookmarks, testDir, memFs);
    expect(await memFs.exists(legacyFile)).toBe(false);

    expect(await removeImportedSource(work.source!.id, testDir, memFs)).toBe(true);
    const afterRemove = await loadImportedSources(testDir, memFs);
    expect(afterRemove.sources).toHaveLength(1);
    expect(afterRemove.sources[0]?.id).toBe(personal.source!.id);
  });

  test("persists, prunes, loads, and removes import recovery points", async () => {
    const testDir = "/virtual-data-dir/recovery";
    const { fs: memFs } = makeMemoryFs();

    const makePoint = (seq: number): ImportRecoveryPoint => ({
      id: `rec_${seq}`,
      schemaVersion: 1,
      createdAt: 1797600000000 + seq * 1000,
      reason: "replace-imported-source",
      replacedSource: {
        id: `imported:html-old-${seq}`,
        browser: "chrome",
        profileDir: "work",
        name: `Work ${seq}`,
        origin: "imported",
        bookmarksPath: "imported://bookmarks.html",
        enabled: true,
      },
      replacedBookmarks: [
        {
          sourceId: `imported:html-old-${seq}`,
          guid: `g-${seq}`,
          title: `Old Bookmark ${seq}`,
          url: `https://old${seq}.example.com`,
          folderPath: ["Work"],
          dateAdded: 1797600000000,
        },
      ],
      replacementSourceId: `imported:html-new-${seq}`,
      replacementSourceName: `Work ${seq}`,
      addedCount: 2,
      removedCount: 1,
      updatedCount: 0,
      unchangedCount: 0,
    });

    await saveImportRecoveryPoint(makePoint(1), testDir, 2, memFs);
    await saveImportRecoveryPoint(makePoint(2), testDir, 2, memFs);
    await saveImportRecoveryPoint(makePoint(3), testDir, 2, memFs);

    const loaded = await loadImportRecoveryPoints(testDir, memFs);
    expect(loaded).toHaveLength(2);
    expect(loaded.map((p) => p.id)).toEqual(["rec_3", "rec_2"]);
    expect(loaded[0]?.replacedBookmarks[0]?.title).toBe("Old Bookmark 3");

    expect(await removeImportRecoveryPoint("rec_3", testDir, memFs)).toBe(true);
    const remaining = await loadImportRecoveryPoints(testDir, memFs);
    expect(remaining.map((p) => p.id)).toEqual(["rec_2"]);
  });
});
