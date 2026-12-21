import { describe, expect, test } from "nsh/test";
import { fnv1aHex } from "./hash";
import { buildLibrary, findDuplicates, summarizeLibraryCounts } from "./library";
import { normalizeUrl } from "./normalize";
import type { RawBookmark, Source, UserData } from "./types";

describe("library aggregation", () => {
  const raw: RawBookmark[] = [
    {
      sourceId: "chrome:Profile 1",
      guid: "g1",
      title: "Native Shell · Project structure",
      url: "https://nsh.dev/docs/project-structure/",
      folderPath: ["书签栏", "开发"],
      dateAdded: 2000,
      dateLastUsed: 5000,
    },
    {
      sourceId: "edge:Default",
      guid: "g2",
      title: "NSH 项目结构旧标题",
      url: "https://www.nsh.dev/docs/project-structure?utm_source=hn#top",
      folderPath: ["书签栏", "前端"],
      dateAdded: 1000,
      dateLastUsed: 8000,
    },
    {
      sourceId: "chrome:Default",
      guid: "g3",
      title: "GitHub",
      url: "https://github.com",
      folderPath: ["书签栏"],
      dateAdded: 3000,
    },
  ];

  test("merges duplicates by canonical URL with earliest dateAdded and latest dateLastUsed", () => {
    const items = buildLibrary(raw);
    expect(items).toHaveLength(2);

    const nshItem = items.find((i) => i.host === "nsh.dev");
    expect(nshItem).toBeDefined();
    expect(nshItem?.occurrences).toHaveLength(2);
    // Latest added non-empty title wins when user hasn't customized
    expect(nshItem?.title).toBe("Native Shell · Project structure");
    // Earliest dateAdded across occurrences
    expect(nshItem?.dateAdded).toBe(1000);
    // Latest dateLastUsed across occurrences
    expect(nshItem?.dateLastUsed).toBe(8000);

    const dups = findDuplicates(items);
    expect(dups).toHaveLength(1);
    expect(dups[0]?.id).toBe(nshItem?.id);
  });

  test("overlays local userData (custom title, tags, note, star, hidden)", () => {
    const nshId = fnv1aHex(
      normalizeUrl("https://nsh.dev/docs/project-structure/"),
    );
    const ghId = fnv1aHex(normalizeUrl("https://github.com"));
    const userData: UserData = {
      [nshId]: {
        title: "自定义标题 · NSH",
        tags: ["dev", "docs", "dev"],
        note: "桌面框架文档",
        starred: true,
      },
      [ghId]: {
        hidden: true,
      },
    };

    const items = buildLibrary(raw, userData);
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("自定义标题 · NSH");
    expect(items[0]?.tags).toEqual(["dev", "docs"]);
    expect(items[0]?.note).toBe("桌面框架文档");
    expect(items[0]?.starred).toBe(true);
  });

  test("Issue #30 (S07): T1 source breakdown tracks raw 3 / dedup 1 / hidden 1 / visible 1 across disable and re-enable", () => {
    const batchTs = 1797673200000;
    const t1Raw: RawBookmark[] = [
      {
        sourceId: "ext:chrome_t1",
        guid: "t1-1",
        title: "Example Docs",
        url: "https://example.com/docs/",
        folderPath: ["书签栏"],
        dateAdded: 1000,
      },
      {
        sourceId: "ext:chrome_t1",
        guid: "t1-2",
        title: "Example Docs (tracking)",
        url: "https://www.example.com/docs?utm_source=test#top",
        folderPath: ["书签栏"],
        dateAdded: 2000,
      },
      {
        sourceId: "ext:chrome_t1",
        guid: "t1-3",
        title: "Hidden Link",
        url: "https://hidden.example.org/page",
        folderPath: ["书签栏"],
        dateAdded: 3000,
      },
    ];
    const hiddenId = fnv1aHex(normalizeUrl("https://hidden.example.org/page"));
    const userData: UserData = {
      [hiddenId]: { hidden: true },
    };

    const enabledSource: Source = {
      id: "ext:chrome_t1",
      browser: "chrome",
      profileDir: "Profile 1",
      name: "T1 账号",
      bookmarksPath: "extension://chrome_t1",
      enabled: true,
      lastSyncedAt: batchTs,
      lastRawCount: 3,
    };

    const enabledSummary = summarizeLibraryCounts(
      [enabledSource],
      t1Raw,
      userData,
    );
    expect(enabledSummary.bySource["ext:chrome_t1"]).toEqual({
      sourceId: "ext:chrome_t1",
      enabled: true,
      batchSyncedAt: batchTs,
      rawCount: 3,
      uniqueCount: 2,
      dedupReducedCount: 1,
      hiddenCount: 1,
      enabledVisibleCount: 1,
      visibleCount: 1,
    });
    expect(enabledSummary.libraryVisibleCount).toBe(
      buildLibrary(t1Raw, userData).length,
    );
    expect(enabledSummary.totalRawCount).toBe(3);
    expect(enabledSummary.disabledSourceCount).toBe(0);

    // Disable source -> preserves rawCount (3) and breakdown, reports visibleCount 0
    const disabledSource: Source = { ...enabledSource, enabled: false };
    const disabledSummary = summarizeLibraryCounts(
      [disabledSource],
      t1Raw,
      userData,
    );
    expect(disabledSummary.bySource["ext:chrome_t1"]).toEqual({
      sourceId: "ext:chrome_t1",
      enabled: false,
      batchSyncedAt: batchTs,
      rawCount: 3,
      uniqueCount: 2,
      dedupReducedCount: 1,
      hiddenCount: 1,
      enabledVisibleCount: 1,
      visibleCount: 0,
    });
    expect(disabledSummary.totalRawCount).toBe(3);
    expect(disabledSummary.enabledRawCount).toBe(0);
    expect(disabledSummary.sourceVisibleSum).toBe(0);
    expect(disabledSummary.libraryVisibleCount).toBe(0);
    expect(disabledSummary.disabledSourceCount).toBe(1);

    // Even if raw array is temporarily unavailable while disabled, lastRawCount stays 3
    const disabledFallback = summarizeLibraryCounts(
      [disabledSource],
      [],
      userData,
    );
    expect(disabledFallback.bySource["ext:chrome_t1"]?.rawCount).toBe(3);
    expect(disabledFallback.bySource["ext:chrome_t1"]?.visibleCount).toBe(0);

    // Re-enable source -> restores original visible count (1)
    const reenabledSummary = summarizeLibraryCounts(
      [enabledSource],
      t1Raw,
      userData,
    );
    expect(reenabledSummary.bySource["ext:chrome_t1"]).toEqual(
      enabledSummary.bySource["ext:chrome_t1"],
    );
    expect(reenabledSummary.libraryVisibleCount).toBe(1);
    expect(reenabledSummary.disabledSourceCount).toBe(0);
  });

  test("Issue #30 (S07): counts shared cross-source links once per source and once in library total", () => {
    const sources: Source[] = [
      {
        id: "chrome:work",
        browser: "chrome",
        profileDir: "Work",
        name: "Work",
        bookmarksPath: "imported://work",
        enabled: true,
        lastSyncedAt: 1000,
      },
      {
        id: "edge:home",
        browser: "edge",
        profileDir: "Home",
        name: "Home",
        bookmarksPath: "imported://home",
        enabled: true,
        lastSyncedAt: 2000,
      },
    ];
    const sharedRaw: RawBookmark[] = [
      {
        sourceId: "chrome:work",
        guid: "c1",
        title: "Shared",
        url: "https://example.com/shared/",
        folderPath: ["书签栏"],
        dateAdded: 100,
      },
      {
        sourceId: "chrome:work",
        guid: "c2",
        title: "Chrome Only",
        url: "https://chrome-only.example.com",
        folderPath: ["书签栏"],
        dateAdded: 200,
      },
      {
        sourceId: "edge:home",
        guid: "e1",
        title: "Shared (Edge)",
        url: "https://www.example.com/shared?utm_source=edge#s",
        folderPath: ["收藏夹栏"],
        dateAdded: 300,
      },
    ];

    const summary = summarizeLibraryCounts(sources, sharedRaw);
    expect(summary.bySource["chrome:work"]?.visibleCount).toBe(2);
    expect(summary.bySource["edge:home"]?.visibleCount).toBe(1);
    expect(summary.sourceVisibleSum).toBe(3);
    expect(summary.libraryVisibleCount).toBe(2);
    expect(summary.libraryVisibleCount).toBe(buildLibrary(sharedRaw).length);
    expect(summary.crossSourceDedupReducedCount).toBe(1);
    expect(summary.sharedVisibleItemCount).toBe(1);
  });
});
