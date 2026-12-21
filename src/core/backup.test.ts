import { describe, expect, test } from "nsh/test";
import {
  analyzeMetadataMatch,
  BACKUP_SCHEMA_VERSION,
  BackupParseError,
  exportBackupJson,
  hasMeaningfulUserMeta,
  inspectBackupExport,
  mergeUserData,
  parseBackupJson,
} from "./backup";
import { canonicalBookmarkId, collectCanonicalBookmarkIds } from "./library";
import { createCollection, DEFAULT_AUTO_TAG_RULES } from "./rules";
import type { RawBookmark, Source, UserData } from "./types";

describe("backup export & parse", () => {
  const sampleSources: Source[] = [
    {
      id: "chrome:Profile 1",
      browser: "chrome",
      profileDir: "Profile 1",
      name: "工作",
      account: "dev@example.com",
      bookmarksPath: "/Users/me/Chrome/Profile 1/Bookmarks",
      enabled: true,
      lastSyncedAt: 1700000100000,
      mtimeMs: 1700000090000,
    },
    {
      id: "ext:chrome_p_12345678",
      browser: "chrome",
      profileDir: "prof_1111aaaa-0000-4000-8000-000000000001",
      profileId: "prof_1111aaaa-0000-4000-8000-000000000001",
      accountId: "gaia-001",
      identityKind: "profile",
      origin: "extension",
      migratedFrom: ["ext:chrome_old12345"],
      name: "默认账号",
      bookmarksPath: "sync://chrome/prof_1111aaaa-0000-4000-8000-000000000001",
      enabled: true,
      lastSyncedAt: 1700000200000,
      mtimeMs: 1700000200000,
    },
  ];

  const sampleUserData: UserData = {
    a1b2c3d4: {
      tags: ["dev", "docs"],
      note: "核心文档",
      starred: true,
      title: "Native Shell 文档",
    },
  };

  const sampleCollections = [
    createCollection("前端精选", {
      id: "col:frontend",
      itemIds: ["a1b2c3d4"],
      createdAt: 1700000000000,
    }),
  ];

  const sampleRules = [DEFAULT_AUTO_TAG_RULES[0]!];

  test("round-trips a full versioned backup payload", () => {
    const json = exportBackupJson({
      exportedAt: 1700001234567,
      kind: "ai-organize",
      label: "Codex",
      sources: sampleSources,
      userData: sampleUserData,
      collections: sampleCollections,
      rules: sampleRules,
    });

    const parsed = parseBackupJson(json);
    expect(parsed.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(parsed.exportedAt).toBe(1700001234567);
    expect(parsed.kind).toBe("ai-organize");
    expect(parsed.label).toBe("Codex");
    expect(parsed.sources).toEqual(sampleSources);
    expect(parsed.userData).toEqual(sampleUserData);
    expect(parsed.collections).toEqual(sampleCollections);
    expect(parsed.rules).toEqual(sampleRules);
  });

  test("rejects unsupported backup kind or non-string label", () => {
    const badKind = JSON.stringify({
      schemaVersion: 1,
      exportedAt: 100,
      kind: "unknown-kind",
      sources: [],
      userData: {},
      collections: [],
      rules: [],
    });
    const badLabel = JSON.stringify({
      schemaVersion: 1,
      exportedAt: 100,
      kind: "manual",
      label: 123,
      sources: [],
      userData: {},
      collections: [],
      rules: [],
    });

    for (const payload of [badKind, badLabel]) {
      let caught: unknown;
      try {
        parseBackupJson(payload);
      } catch (err) {
        caught = err;
      }
      expect(caught instanceof BackupParseError).toBe(true);
      expect((caught as BackupParseError).code).toBe("E_BACKUP_PARSE");
    }
  });

  test("throws typed BackupParseError (E_BACKUP_PARSE) on corrupt or unsupported payloads", () => {
    const cases: string[] = [
      "{ not valid json",
      "[]",
      JSON.stringify({ schemaVersion: 2, exportedAt: 1, sources: [], userData: {}, collections: [], rules: [] }),
      JSON.stringify({ schemaVersion: 1, exportedAt: -5, sources: [], userData: {}, collections: [], rules: [] }),
      JSON.stringify({
        schemaVersion: 1,
        exportedAt: 100,
        sources: [{ id: "x", browser: "netscape", profileDir: "Default", name: "X", bookmarksPath: "/x", enabled: true }],
        userData: {},
        collections: [],
        rules: [],
      }),
      JSON.stringify({
        schemaVersion: 1,
        exportedAt: 100,
        sources: [{ id: "x", browser: "chrome", profileDir: "Default", identityKind: "unknown_kind", name: "X", bookmarksPath: "/x", enabled: true }],
        userData: {},
        collections: [],
        rules: [],
      }),
      JSON.stringify({
        schemaVersion: 1,
        exportedAt: 100,
        sources: [{ id: "x", browser: "chrome", profileDir: "Default", migratedFrom: [123], name: "X", bookmarksPath: "/x", enabled: true }],
        userData: {},
        collections: [],
        rules: [],
      }),
      JSON.stringify({
        schemaVersion: 1,
        exportedAt: 100,
        sources: [],
        userData: { abc: { tags: "not-an-array" } },
        collections: [],
        rules: [],
      }),
      JSON.stringify({
        schemaVersion: 1,
        exportedAt: 100,
        sources: [],
        userData: {},
        collections: [{ id: "c1", name: "", itemIds: [], createdAt: 1 }],
        rules: [],
      }),
      JSON.stringify({
        schemaVersion: 1,
        exportedAt: 100,
        sources: [],
        userData: {},
        collections: [],
        rules: [{ id: "r1", name: "Bad", enabled: true, match: { sourceBrowser: "opera" }, addTags: ["x"] }],
      }),
    ];

    for (const payload of cases) {
      let caught: unknown;
      try {
        parseBackupJson(payload);
      } catch (err) {
        caught = err;
      }
      expect(caught instanceof BackupParseError).toBe(true);
      expect((caught as BackupParseError).code).toBe("E_BACKUP_PARSE");
    }
  });
});

describe("mergeUserData", () => {
  test("merges tags without duplicates, preserves local non-empty note/title when incoming is empty, and ORs starred", () => {
    const base: UserData = {
      id1: {
        tags: ["dev", "docs"],
        note: "本地备注",
        title: "本地标题",
        starred: true,
      },
      id2: {
        tags: ["design"],
        note: "旧备注",
        title: "旧标题",
        starred: false,
      },
      onlyBase: {
        tags: ["local"],
        starred: true,
      },
    };

    const incoming: UserData = {
      id1: {
        tags: ["docs", "ai", "dev"],
        note: "   ",
        title: "",
        starred: false,
      },
      id2: {
        tags: ["figma"],
        note: "更新后的备注",
        title: "更新后的标题",
        starred: true,
      },
      onlyIncoming: {
        tags: ["new", "new"],
        note: "导入条目",
      },
    };

    const merged = mergeUserData(base, incoming);

    expect(merged.id1).toEqual({
      tags: ["dev", "docs", "ai"],
      note: "本地备注",
      title: "本地标题",
      starred: true,
    });

    expect(merged.id2).toEqual({
      tags: ["design", "figma"],
      note: "更新后的备注",
      title: "更新后的标题",
      starred: true,
    });

    expect(merged.onlyBase).toEqual({
      tags: ["local"],
      starred: true,
    });

    expect(merged.onlyIncoming).toEqual({
      tags: ["new"],
      note: "导入条目",
    });

    // Inputs must remain untouched
    expect(base.id1?.tags).toEqual(["dev", "docs"]);
    expect(incoming.id1?.starred).toBe(false);
  });
});

describe("metadata backup preview & match analysis (Issue #34)", () => {
  test("hasMeaningfulUserMeta ignores empty/default metadata entries", () => {
    expect(hasMeaningfulUserMeta(undefined)).toBe(false);
    expect(hasMeaningfulUserMeta({})).toBe(false);
    expect(hasMeaningfulUserMeta({ starred: false, hidden: false })).toBe(false);
    expect(hasMeaningfulUserMeta({ note: "   ", title: "", tags: [" ", ""] })).toBe(
      false,
    );

    expect(hasMeaningfulUserMeta({ starred: true })).toBe(true);
    expect(hasMeaningfulUserMeta({ hidden: true })).toBe(true);
    expect(hasMeaningfulUserMeta({ note: "重要资料" })).toBe(true);
    expect(hasMeaningfulUserMeta({ title: "自定义标题" })).toBe(true);
    expect(hasMeaningfulUserMeta({ tags: ["dev"] })).toBe(true);
  });

  test("inspectBackupExport reports exact metadata counts and discloses source accounts & paths", () => {
    const emptyPreview = inspectBackupExport({ sources: [], userData: {} });
    expect(emptyPreview.metadataRecordCount).toBe(0);
    expect(emptyPreview.sourceCount).toBe(0);
    expect(emptyPreview.accounts).toEqual([]);
    expect(emptyPreview.paths).toEqual([]);
    expect(emptyPreview.containsSensitiveSourceInfo).toBe(false);

    const preview = inspectBackupExport({
      sources: [
        {
          id: "chrome:Profile 1",
          browser: "chrome",
          profileDir: "Profile 1",
          name: "工作",
          account: "alice@example.com",
          bookmarksPath: "/Users/alice/Library/Application Support/Google/Chrome/Profile 1/Bookmarks",
          enabled: true,
        },
        {
          id: "edge:Default",
          browser: "edge",
          profileDir: "Default",
          name: "个人",
          account: "alice@example.com",
          bookmarksPath: "/Users/alice/Library/Application Support/Microsoft Edge/Default/Bookmarks",
          enabled: true,
        },
      ],
      userData: {
        a: { starred: true, note: "工作常用", tags: ["dev"] },
        b: { title: "定制标题", hidden: true },
        empty: { note: "   ", starred: false, tags: [] },
      },
    });

    expect(preview.metadataRecordCount).toBe(2);
    expect(preview.starredCount).toBe(1);
    expect(preview.notedCount).toBe(1);
    expect(preview.taggedCount).toBe(1);
    expect(preview.customTitleCount).toBe(1);
    expect(preview.hiddenCount).toBe(1);
    expect(preview.sourceCount).toBe(2);
    expect(preview.accounts).toEqual(["alice@example.com"]);
    expect(preview.paths).toHaveLength(2);
    expect(preview.containsSensitiveSourceInfo).toBe(true);
  });

  test("analyzeMetadataMatch reports 0 matched / N pending on empty library and tracks alignment after reconnect", () => {
    const urlA = "https://github.com/longbridge/nsh";
    const urlB = "https://nsh.dev/docs/project-structure/";
    const urlC = "https://example.com/hidden-ref";

    const idA = canonicalBookmarkId(urlA)!;
    const idB = canonicalBookmarkId(urlB)!;
    const idC = canonicalBookmarkId(urlC)!;

    const userData: UserData = {
      [idA]: { starred: true, note: "核心仓库", tags: ["dev", "rust"] },
      [idB]: { tags: ["docs"], note: "项目结构" },
      [idC]: { hidden: true, note: "暂存引用" },
      empty: { note: "  ", tags: [] },
    };

    // 1. Empty library: 0 matched, 3 pending
    const emptyReport = analyzeMetadataMatch(userData, new Set());
    expect(emptyReport.totalCount).toBe(3);
    expect(emptyReport.matchedCount).toBe(0);
    expect(emptyReport.pendingCount).toBe(3);
    expect(emptyReport.starredCount).toBe(1);
    expect(emptyReport.notedCount).toBe(3);
    expect(emptyReport.taggedCount).toBe(2);
    expect(emptyReport.hiddenCount).toBe(1);

    // 2. Partial reconnect (with trailing slash / utm variance normalized to same ID)
    const partialRaw: RawBookmark[] = [
      {
        sourceId: "s1",
        guid: "g1",
        title: "NSH",
        url: "https://www.github.com/longbridge/nsh?utm_source=test",
        folderPath: ["工作"],
        dateAdded: 1700000000000,
      },
    ];
    const partialReport = analyzeMetadataMatch(
      userData,
      collectCanonicalBookmarkIds(partialRaw),
    );
    expect(partialReport.matchedCount).toBe(1);
    expect(partialReport.pendingCount).toBe(2);
    expect(partialReport.matchedIds).toEqual([idA]);

    // 3. Full reconnect including hidden bookmark URL
    const fullRaw: RawBookmark[] = [
      ...partialRaw,
      {
        sourceId: "s1",
        guid: "g2",
        title: "NSH Docs",
        url: urlB,
        folderPath: ["文档"],
        dateAdded: 1700000000000,
      },
      {
        sourceId: "s1",
        guid: "g3",
        title: "Hidden Ref",
        url: urlC,
        folderPath: ["归档"],
        dateAdded: 1700000000000,
      },
    ];
    const fullReport = analyzeMetadataMatch(
      userData,
      collectCanonicalBookmarkIds(fullRaw),
    );
    expect(fullReport.matchedCount).toBe(3);
    expect(fullReport.pendingCount).toBe(0);
    expect(fullReport.pendingIds).toEqual([]);
  });
});
