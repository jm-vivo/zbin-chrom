import { describe, expect, test } from "nsh/test";
import {
  applyDedupeMigrationPlan,
  cloneUserData,
  planDedupeMigration,
  type DedupeRollbackSnapshot,
} from "./dedupe-migration";
import { fnv1aHex } from "./hash";
import { buildLibrary } from "./library";
import {
  DEFAULT_NORMALIZE_OPTIONS,
  normalizeUrl,
  sanitizeNormalizeOptions,
} from "./normalize";
import {
  parseAppSettingsJson,
  parseDedupeRollbackHistoryJson,
  serializeAppSettings,
  serializeDedupeRollbackHistory,
} from "./persistence";
import type { NormalizeOptions, RawBookmark, UserData } from "./types";

function idFor(url: string, opts: NormalizeOptions): string {
  return fnv1aHex(normalizeUrl(url, opts));
}

describe("dedupe-migration (Issue #36 / D06)", () => {
  test("T8: preserves star, note, and tags across sequential fragment & tracking switches, cold restart, and multi-step rollback", () => {
    const deepUrl =
      "https://docs.example.com/guide/?utm_source=hn&ref=tw#deep-section";
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Default",
        guid: "t8-1",
        title: "Deep Guide",
        url: deepUrl,
        folderPath: ["书签栏", "开发"],
        dateAdded: 1000,
      },
    ];

    const initialOpts: NormalizeOptions = {
      ...DEFAULT_NORMALIZE_OPTIONS,
      trackingParams: [...DEFAULT_NORMALIZE_OPTIONS.trackingParams],
    };
    const initialId = idFor(deepUrl, initialOpts);
    const initialMeta: UserData = {
      [initialId]: {
        starred: true,
        note: "核心深链接备注",
        tags: ["dev", "docs"],
      },
    };

    // Step 1: disable stripFragment + stripTrailingSlash
    const step1Opts: NormalizeOptions = {
      ...initialOpts,
      stripFragment: false,
      stripTrailingSlash: false,
    };
    const plan1 = planDedupeMigration(raw, initialMeta, initialOpts, step1Opts);
    expect(plan1.summary).toEqual({
      splitCount: 0,
      mergeCount: 0,
      autoMigratedCount: 1,
      conflictCount: 0,
    });
    const res1 = applyDedupeMigrationPlan(initialMeta, plan1);
    const snap1: DedupeRollbackSnapshot = {
      id: "snap-1",
      appliedAt: 1000,
      fromOptions: initialOpts,
      toOptions: step1Opts,
      prevUserData: cloneUserData(initialMeta),
      backupPath: null,
      summary: {
        ...plan1.summary,
        resolvedConflictCount: res1.resolvedConflictCount,
      },
    };

    const lib1 = buildLibrary(raw, res1.nextUserData, step1Opts);
    expect(lib1).toHaveLength(1);
    expect(lib1[0]?.canonicalUrl).toBe(
      "https://docs.example.com/guide/#deep-section",
    );
    expect(lib1[0]?.starred).toBe(true);
    expect(lib1[0]?.note).toBe("核心深链接备注");
    expect(lib1[0]?.tags).toEqual(["dev", "docs"]);

    // Step 2: disable stripTrackingParams
    const step2Opts: NormalizeOptions = {
      ...step1Opts,
      stripTrackingParams: false,
    };
    const plan2 = planDedupeMigration(
      raw,
      res1.nextUserData,
      step1Opts,
      step2Opts,
    );
    expect(plan2.summary).toEqual({
      splitCount: 0,
      mergeCount: 0,
      autoMigratedCount: 1,
      conflictCount: 0,
    });
    const res2 = applyDedupeMigrationPlan(res1.nextUserData, plan2);
    const snap2: DedupeRollbackSnapshot = {
      id: "snap-2",
      appliedAt: 2000,
      fromOptions: step1Opts,
      toOptions: step2Opts,
      prevUserData: cloneUserData(res1.nextUserData),
      backupPath: null,
      summary: {
        ...plan2.summary,
        resolvedConflictCount: res2.resolvedConflictCount,
      },
    };

    // Simulate cold restart via exact persistence serialization/parsing pipeline
    const settingsJson = serializeAppSettings({ normalizeOptions: step2Opts });
    const libraryJson = JSON.stringify(res2.nextUserData, null, 2);
    const rollbackJson = serializeDedupeRollbackHistory([snap2, snap1]);

    const reloadedSettings = parseAppSettingsJson(settingsJson);
    const reloadedUserData = JSON.parse(libraryJson) as UserData;
    const reloadedHistory = parseDedupeRollbackHistoryJson(rollbackJson);

    expect(reloadedSettings.normalizeOptions.stripFragment).toBe(false);
    expect(reloadedSettings.normalizeOptions.stripTrailingSlash).toBe(false);
    expect(reloadedSettings.normalizeOptions.stripTrackingParams).toBe(false);
    expect(reloadedHistory).toHaveLength(2);

    const libAfterRestart = buildLibrary(
      raw,
      reloadedUserData,
      reloadedSettings.normalizeOptions,
    );
    expect(libAfterRestart).toHaveLength(1);
    expect(libAfterRestart[0]?.canonicalUrl).toBe(
      "https://docs.example.com/guide/?ref=tw&utm_source=hn#deep-section",
    );
    expect(libAfterRestart[0]?.starred).toBe(true);
    expect(libAfterRestart[0]?.note).toBe("核心深链接备注");
    expect(libAfterRestart[0]?.tags).toEqual(["dev", "docs"]);

    // Roll back step 2 -> step 1
    const rb1 = reloadedHistory[0]!;
    const libAfterRb1 = buildLibrary(raw, rb1.prevUserData, rb1.fromOptions);
    expect(rb1.fromOptions.stripTrackingParams).toBe(true);
    expect(rb1.fromOptions.stripFragment).toBe(false);
    expect(libAfterRb1[0]?.starred).toBe(true);
    expect(libAfterRb1[0]?.note).toBe("核心深链接备注");
    expect(libAfterRb1[0]?.tags).toEqual(["dev", "docs"]);

    // Roll back step 1 -> original defaults
    const rb2 = reloadedHistory[1]!;
    const libAfterRb2 = buildLibrary(raw, rb2.prevUserData, rb2.fromOptions);
    expect(rb2.fromOptions.stripFragment).toBe(true);
    expect(rb2.fromOptions.stripTrackingParams).toBe(true);
    expect(libAfterRb2[0]?.canonicalUrl).toBe("https://docs.example.com/guide");
    expect(libAfterRb2[0]?.starred).toBe(true);
    expect(libAfterRb2[0]?.note).toBe("核心深链接备注");
    expect(libAfterRb2[0]?.tags).toEqual(["dev", "docs"]);
  });

  test("one-to-many split conflict surfaces preview and supports copy-all, single target, and keep-source", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Profile 1",
        guid: "s1",
        title: "MDN Flex",
        url: "https://developer.mozilla.org/zh-CN/docs/Web/CSS/CSS_flexible_box_layout",
        folderPath: ["书签栏"],
        dateAdded: 2000,
      },
      {
        sourceId: "edge:Default",
        guid: "s2",
        title: "MDN Flex Guides",
        url: "https://developer.mozilla.org/zh-CN/docs/Web/CSS/CSS_flexible_box_layout#guides",
        folderPath: ["书签栏"],
        dateAdded: 1000,
      },
    ];

    const fromOpts: NormalizeOptions = {
      ...DEFAULT_NORMALIZE_OPTIONS,
      trackingParams: [...DEFAULT_NORMALIZE_OPTIONS.trackingParams],
    };
    const toOpts: NormalizeOptions = {
      ...fromOpts,
      stripFragment: false,
      stripTrailingSlash: false,
    };

    const mergedId = idFor(raw[0]!.url, fromOpts);
    const bareId = idFor(raw[0]!.url, toOpts);
    const hashId = idFor(raw[1]!.url, toOpts);
    const userData: UserData = {
      [mergedId]: {
        starred: true,
        note: "布局必读",
        tags: ["css", "docs"],
      },
    };

    const plan = planDedupeMigration(raw, userData, fromOpts, toOpts);
    expect(plan.summary.splitCount).toBe(1);
    expect(plan.summary.mergeCount).toBe(0);
    expect(plan.summary.conflictCount).toBe(1);
    expect(plan.conflicts[0]?.kind).toBe("one-to-many");
    expect(plan.conflicts[0]?.targets).toHaveLength(2);

    const conflictId = plan.conflicts[0]!.id;

    // Strategy 1: copy-all
    const copyAllRes = applyDedupeMigrationPlan(userData, plan, {
      [conflictId]: "copy-all",
    });
    const copyAllLib = buildLibrary(raw, copyAllRes.nextUserData, toOpts);
    expect(copyAllLib).toHaveLength(2);
    expect(copyAllLib.every((i) => i.starred && i.note === "布局必读")).toBe(true);

    // Strategy 2: move only to hash target
    const singleTargetRes = applyDedupeMigrationPlan(userData, plan, {
      [conflictId]: `target:${hashId}`,
    });
    expect(singleTargetRes.nextUserData[hashId]?.starred).toBe(true);
    expect(singleTargetRes.nextUserData[hashId]?.note).toBe("布局必读");
    expect(singleTargetRes.nextUserData[bareId]).toBeUndefined();

    // Strategy 3: keep-source (no silent overwrite of targets)
    const keepRes = applyDedupeMigrationPlan(userData, plan, {
      [conflictId]: "keep-source",
    });
    expect(keepRes.nextUserData[mergedId]?.note).toBe("布局必读");
    expect(keepRes.nextUserData[hashId]).toBeUndefined();
  });

  test("many-to-one merge conflict previews field diffs and supports safe merge, pick, and skip", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Profile 1",
        guid: "m1",
        title: "MDN Flex",
        url: "https://developer.mozilla.org/zh-CN/docs/Web/CSS/CSS_flexible_box_layout",
        folderPath: ["书签栏"],
        dateAdded: 2000,
      },
      {
        sourceId: "edge:Default",
        guid: "m2",
        title: "MDN Flex Guides",
        url: "https://developer.mozilla.org/zh-CN/docs/Web/CSS/CSS_flexible_box_layout#guides",
        folderPath: ["书签栏"],
        dateAdded: 1000,
      },
    ];

    const fromOpts: NormalizeOptions = {
      ...DEFAULT_NORMALIZE_OPTIONS,
      stripFragment: false,
      stripTrailingSlash: false,
      trackingParams: [...DEFAULT_NORMALIZE_OPTIONS.trackingParams],
    };
    const toOpts: NormalizeOptions = {
      ...fromOpts,
      stripFragment: true,
      stripTrailingSlash: true,
    };

    const bareId = idFor(raw[0]!.url, fromOpts);
    const hashId = idFor(raw[1]!.url, fromOpts);
    const mergedId = idFor(raw[0]!.url, toOpts);

    const userData: UserData = {
      [bareId]: {
        starred: true,
        note: "主文档备注",
        tags: ["dev", "css"],
      },
      [hashId]: {
        starred: false,
        note: "锚点章节备注",
        tags: ["css", "guides"],
        title: "Flexbox 指南",
      },
    };

    const plan = planDedupeMigration(raw, userData, fromOpts, toOpts);
    expect(plan.summary.mergeCount).toBe(1);
    expect(plan.summary.conflictCount).toBe(1);
    expect(plan.conflicts[0]?.kind).toBe("many-to-one");
    expect(plan.conflicts[0]?.fields).toEqual([
      "tags",
      "note",
      "starred",
      "title",
    ]);

    const conflictId = plan.conflicts[0]!.id;

    // Safe merge keeps all tags, both notes, starred=true, and non-empty custom title
    const mergedRes = applyDedupeMigrationPlan(userData, plan, {
      [conflictId]: "merge",
    });
    expect(mergedRes.nextUserData[mergedId]).toEqual({
      tags: ["dev", "css", "guides"],
      note: "主文档备注\n---\n锚点章节备注",
      starred: true,
      title: "Flexbox 指南",
    });
    expect(mergedRes.nextUserData[hashId]).toBeUndefined();

    // Pick single source
    const pickRes = applyDedupeMigrationPlan(userData, plan, {
      [conflictId]: `pick:${hashId}`,
    });
    expect(pickRes.nextUserData[mergedId]).toEqual({
      starred: false,
      note: "锚点章节备注",
      tags: ["css", "guides"],
      title: "Flexbox 指南",
    });

    // Skip preserves both original entries without silent overwrite
    const skipRes = applyDedupeMigrationPlan(userData, plan, {
      [conflictId]: "skip",
    });
    expect(skipRes.nextUserData[bareId]?.note).toBe("主文档备注");
    expect(skipRes.nextUserData[hashId]?.note).toBe("锚点章节备注");
  });

  test("auto-migrates identical many-to-one metadata and preserves unrelated orphan entries", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Profile 1",
        guid: "eq1",
        title: "Docs",
        url: "https://example.com/docs",
        folderPath: ["书签栏"],
        dateAdded: 1000,
      },
      {
        sourceId: "edge:Default",
        guid: "eq2",
        title: "Docs #sec",
        url: "https://example.com/docs#sec",
        folderPath: ["书签栏"],
        dateAdded: 2000,
      },
    ];
    const fromOpts: NormalizeOptions = {
      ...DEFAULT_NORMALIZE_OPTIONS,
      stripFragment: false,
      trackingParams: [...DEFAULT_NORMALIZE_OPTIONS.trackingParams],
    };
    const toOpts: NormalizeOptions = { ...fromOpts, stripFragment: true };
    const bareId = idFor(raw[0]!.url, fromOpts);
    const hashId = idFor(raw[1]!.url, fromOpts);
    const orphanId = "deadbeef";

    const userData: UserData = {
      [bareId]: { starred: true, tags: ["b", "a"], note: "same" },
      [hashId]: { starred: true, tags: ["a", "b"], note: "same" },
      [orphanId]: { starred: true, note: "离线来源数据" },
    };

    const plan = planDedupeMigration(raw, userData, fromOpts, toOpts);
    expect(plan.summary.mergeCount).toBe(1);
    expect(plan.summary.autoMigratedCount).toBe(1);
    expect(plan.summary.conflictCount).toBe(0);

    const applied = applyDedupeMigrationPlan(userData, plan);
    expect(applied.nextUserData[orphanId]).toEqual({
      starred: true,
      note: "离线来源数据",
    });
    expect(applied.nextUserData[bareId]?.starred).toBe(true);
    expect(applied.nextUserData[hashId]).toBeUndefined();
  });

  test("detects 1:1 target metadata collision as conflict instead of silently overwriting", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Default",
        guid: "c1",
        title: "Guide",
        url: "https://example.com/guide#sec",
        folderPath: ["书签栏"],
        dateAdded: 1000,
      },
    ];
    const fromOpts: NormalizeOptions = {
      ...DEFAULT_NORMALIZE_OPTIONS,
      trackingParams: [...DEFAULT_NORMALIZE_OPTIONS.trackingParams],
    };
    const toOpts: NormalizeOptions = { ...fromOpts, stripFragment: false };
    const oldId = idFor(raw[0]!.url, fromOpts);
    const newId = idFor(raw[0]!.url, toOpts);

    const userData: UserData = {
      [oldId]: { starred: true, note: "旧标识备注", tags: ["old"] },
      [newId]: { starred: false, note: "目标既有备注", tags: ["new"] },
    };

    const plan = planDedupeMigration(raw, userData, fromOpts, toOpts);
    expect(plan.summary.conflictCount).toBe(1);
    expect(plan.conflicts[0]?.kind).toBe("many-to-one");
    expect(plan.conflicts[0]?.sources).toHaveLength(2);
  });

  test("sanitizes missing or corrupt persisted settings and rollback files safely", () => {
    const settings = parseAppSettingsJson("{ broken json");
    expect(settings.normalizeOptions).toEqual(DEFAULT_NORMALIZE_OPTIONS);
    expect(parseDedupeRollbackHistoryJson("not-json")).toEqual([]);
    expect(parseDedupeRollbackHistoryJson("null")).toEqual([]);

    const sanitized = sanitizeNormalizeOptions({
      stripFragment: false,
      stripTrackingParams: "invalid",
      trackingParams: ["UTM_TEST", " ", "utm_test", 123],
    });
    expect(sanitized.stripFragment).toBe(false);
    expect(sanitized.stripTrackingParams).toBe(true);
    expect(sanitized.trackingParams).toEqual(["utm_test"]);
  });
});
