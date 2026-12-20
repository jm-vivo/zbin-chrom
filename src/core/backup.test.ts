import { describe, expect, test } from "nsh/test";
import {
  BACKUP_SCHEMA_VERSION,
  BackupParseError,
  exportBackupJson,
  mergeUserData,
  parseBackupJson,
} from "./backup";
import { createCollection, DEFAULT_AUTO_TAG_RULES } from "./rules";
import type { Source, UserData } from "./types";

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
