import { basename } from "path";
import { afterEach, describe, expect, test } from "nsh/test";
import { loadSampleLibraryFixture } from "../tests/sample-fixture";
import { buildXSource } from "./core/account-bridge";
import { buildAiOrganizePlan, buildAiOrganizePrompt, buildCompactPromptUnits,
  expandUnitSuggestions, parseAiOrganizeResponse } from "./core/ai-organize";
import { fnv1aHex } from "./core/hash";
import {
  listBackupRecords,
  loadUserData,
  saveUserDataResult,
  setPersistenceConfig,
  type PersistenceFs,
} from "./core/persistence";
import {
  addTag,
  aiApplyError,
  aiConsentPlan,
  aiScopeResolution,
  aiPendingPlan,
  applyPendingAiPlan,
  autoTagError,
  backupRecords,
  duplicateChoices,
  exportBackup,
  exportHtml,
  flushUserDataSave,
  hasSaveError,
  isItemUnsaved,
  items,
  lastOrganizeReport,
  offlineConsentPlan,
  organizePlan,
  reloadUserDataFromDiskForTesting,
  resetStoreForTesting,
  restoreBackupRecord,
  restoreError,
  retryApplyPendingAiPlan,
  retryAutoTagRules,
  retryRestoreBackup,
  retryRuleOrganize,
  retrySaveUserData,
  ruleOrganizeError,
  runAutoOrganize,
  runAutoTagRules,
  saveError,
  saveState,
  seedLibraryForTesting,
  setActiveView,
  setAiFetchSiteInfo,
  setAiScope,
  setSourceFilter,
  setDuplicateTitleChoice,
  setNote,
  setPendingAiPlanForTesting,
  setPersistDebounceMsForTesting,
  toastMessage,
  tagTree,
  toggleAiExcludedSource,
  toggleStar,
  undoLastOrganize,
  userDataSnapshot,
} from "./store";

interface ControllableFs {
  fs: PersistenceFs;
  files: Map<string, string>;
  setWriteError(code: string | null, opts?: { onlyMatching?: RegExp }): void;
}

function createControllableFs(): ControllableFs {
  const files = new Map<string, string>();
  const dirs = new Set<string>(["/mock-data", "/mock-data/exports"]);
  let failCode: string | null = null;
  let failPattern: RegExp | undefined;

  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

  const maybeThrow = (targetPath: string) => {
    if (!failCode) return;
    if (failPattern && !failPattern.test(targetPath)) return;
    const err = new Error(`${failCode}: simulated failure on ${targetPath}`) as Error & {
      code: string;
    };
    err.code = failCode;
    throw err;
  };

  const fs: PersistenceFs = {
    async exists(p: string) {
      const k = norm(p);
      return files.has(k) || dirs.has(k);
    },
    async readFile(p: string) {
      const k = norm(p);
      if (!files.has(k)) {
        const err = new Error(`ENOENT: ${k}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
      return files.get(k)!;
    },
    async writeFile(p: string, data: string) {
      const k = norm(p);
      maybeThrow(k);
      files.set(k, data);
    },
    async readdir(p: string) {
      const prefix = `${norm(p)}/`;
      const names = new Set<string>();
      for (const filePath of files.keys()) {
        if (!filePath.startsWith(prefix)) continue;
        const rest = filePath.slice(prefix.length);
        const seg = rest.split("/")[0];
        if (seg) names.add(seg);
      }
      return Array.from(names).sort();
    },
    async stat(p: string) {
      const k = norm(p);
      const val = files.get(k);
      if (val === undefined) {
        const err = new Error(`ENOENT: ${k}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
      return {
        size: new TextEncoder().encode(val).byteLength,
        mtimeMs: 1797673200000,
      };
    },
    async mkdir(p: string) {
      const k = norm(p);
      maybeThrow(k);
      dirs.add(k);
    },
    async rename(from: string, to: string) {
      const f = norm(from);
      const t = norm(to);
      maybeThrow(t);
      const val = files.get(f);
      if (val === undefined) {
        const err = new Error(`ENOENT: ${f}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
      files.set(t, val);
      files.delete(f);
    },
    async unlink(p: string) {
      files.delete(norm(p));
    },
  };

  return {
    fs,
    files,
    setWriteError(code: string | null, opts?: { onlyMatching?: RegExp }) {
      failCode = code;
      failPattern = opts?.onlyMatching;
    },
  };
}

function setupFixtureStore(ctrl: ControllableFs) {
  setPersistenceConfig({ dataDir: "/mock-data", fs: ctrl.fs });
  setPersistDebounceMsForTesting(10);
  const dataset = loadSampleLibraryFixture();
  seedLibraryForTesting({
    sources: dataset.sources,
    rawBookmarks: dataset.rawBookmarks,
    userData: dataset.userData,
    healthMap: dataset.healthByCanonicalUrl,
  });
  return dataset;
}

describe("One-click organization of X posts and web bookmarks", () => {
  function setup() {
    const { fs } = createControllableFs();
    setPersistenceConfig({ dataDir: "/mock-data", fs });
    const source = (handle: string, text: string) => buildXSource(JSON.stringify({
      schemaVersion: 1, browser: "chrome", handle, syncedAt: 10000,
      bookmarks: [
        { id: "100", author: "reporter", text, publishedAt: 2000 },
        { id: "101", author: "reporter", text: "  ", publishedAt: 1000 },
      ],
    }));
    const team = source("team", "Warehouse costs fell. " + "a".repeat(120) + " Results by region.");
    const personal = source("personal", "PRIVATE COPY " + "p".repeat(300));
    const web = loadSampleLibraryFixture().sources[0]!;
    const postId = fnv1aHex(team.bookmarks[0].url);
    seedLibraryForTesting({
      sources: [web, team.source, personal.source],
      rawBookmarks: [
        ...team.bookmarks, ...personal.bookmarks,
        { sourceId: web.id, guid: "guide", title: "Dashboard guide", url: "https://example.org/guide", dateAdded: 500, folderPath: [] },
        { sourceId: web.id, guid: "copy", title: "Web copy", url: team.bookmarks[0].url, dateAdded: 100, folderPath: [] },
      ],
      userData: { [postId]: { tags: ["手动"], note: "私人备注", starred: true } },
    });
    return { team: team.source.id, personal: personal.source.id, web: web.id, postId };
  }

  afterEach(() => {
    setAiFetchSiteInfo(false);
    resetStoreForTesting();
    setPersistenceConfig(null);
  });

  test("uses only selected X text, skips media, excludes web copies and never requests X metadata", () => {
    const { team, personal, web } = setup();
    setAiFetchSiteInfo(true);
    expect(aiScopeResolution().items).toHaveLength(2);
    expect(aiConsentPlan().webCount).toBe(1);
    expect(offlineConsentPlan().webCount).toBe(1);
    setActiveView("x");
    expect(aiScopeResolution().includedSourceIds).toEqual([team, personal]);
    toggleAiExcludedSource(personal);
    const scoped = aiScopeResolution().items;
    expect(scoped).toHaveLength(1);
    expect(aiConsentPlan().fetchSiteInfo).toBe(false);
    expect(offlineConsentPlan().webCount).toBe(0);
    const prompt = buildAiOrganizePrompt(scoped, {}, "整理");
    expect(prompt).toContain("简体中文标题");
    expect(prompt).toContain("Results by region.");
    for (const forbidden of ["PRIVATE COPY", "私人备注", "reporter", "Web copy", "x.com/"]) {
      expect(prompt).not.toContain(forbidden);
    }
    toggleAiExcludedSource(team);
    expect(aiScopeResolution().items).toHaveLength(0);
    toggleAiExcludedSource(team);
    toggleAiExcludedSource(personal);
    setActiveView("all");
    setSourceFilter(web);
    expect(aiScopeResolution().items.some(i => i.xPost)).toBe(false);
    expect(buildAiOrganizePrompt(aiScopeResolution().items, {}, "整理")).toContain("Web copy");
  });

  test("previews, persists, searches by tag and undoes per-post Chinese titles without rewriting originals", async () => {
    const { team, personal, postId } = setup();
    setActiveView("x");
    setSourceFilter(team);
    const original = userDataSnapshot();
    setAiScope("inbox");
    expect(aiScopeResolution().items).toHaveLength(0);
    setAiScope("filtered");
    const scope = aiScopeResolution().items;
    const units = buildCompactPromptUnits(scope, {});
    const rows = parseAiOrganizeResponse(`${units[0].unitId}|运营/仓储|成本分析|各地区仓储成本下降|区域成本对比`);
    const plan = buildAiOrganizePlan({
      providerUsed: "codex", instruction: "整理", items: scope,
      suggestions: expandUnitSuggestions(rows, units), siteMetaByCanonical: {}, currentUserData: original,
    });
    expect(plan.items[0].afterTitle).toBe("各地区仓储成本下降");
    expect(userDataSnapshot()).toEqual(original);
    setPendingAiPlanForTesting(plan);
    addTag(postId, "新标签");
    setNote(postId, "预览后新增的备注");
    const beforeApply = userDataSnapshot();
    expect(await applyPendingAiPlan()).toBe(true);
    const saved = await reloadUserDataFromDiskForTesting();
    expect(saved[postId].tags).toEqual(["手动", "新标签", "运营/仓储", "成本分析"]);
    expect(saved[postId].note).toContain("预览后新增的备注");
    expect(saved[postId].starred).toBe(true);
    expect(items().find(i => i.id === postId)?.title).toBe("各地区仓储成本下降");
    expect(tagTree().categories[0].children[0].samples[0].title).toBe("各地区仓储成本下降");
    expect(items().find(i => i.id === postId)?.xPost?.text).toContain("Warehouse costs fell.");
    setSourceFilter(personal);
    expect(items().find(i => i.id === postId)?.title).not.toBe("各地区仓储成本下降");
    expect(await undoLastOrganize()).toBe(true);
    expect(await reloadUserDataFromDiskForTesting()).toEqual(beforeApply);
  });
});

describe("Issue #22 (D04): backup versioning, write-safe batch ops & normal edit retry", () => {
  afterEach(() => {
    resetStoreForTesting();
    setPersistenceConfig(null);
  });

  test("AC1: same-day manual backup, rule organize, and AI organize keep 3 distinct recovery points, earliest restores cleanly, and 2 HTML exports never overwrite", async () => {
    const ctrl = createControllableFs();
    setupFixtureStore(ctrl);
    const baseline = userDataSnapshot();
    await saveUserDataResult(baseline);

    const t1 = new Date(2026, 11, 20, 9, 0, 0);
    const t2 = new Date(2026, 11, 20, 10, 0, 0);
    const t3 = new Date(2026, 11, 20, 11, 0, 0);

    // 1. Manual backup
    const manualRes = await exportBackup({ label: "晨间手动备份", now: t1 });
    expect(manualRes.ok).toBe(true);
    expect(manualRes.path).toBeTruthy();

    // 2. Rule organize on the same day
    const ruleRes = await runAutoOrganize({ now: t2 });
    expect(ruleRes.ok).toBe(true);
    expect(ruleRes.applied).toBe(true);
    expect(ruleRes.backupPath).toBeTruthy();
    const afterRuleData = userDataSnapshot();
    expect(afterRuleData).not.toEqual(baseline);

    // 3. AI organize on the same day
    const targetItems = items().slice(0, 3);
    const aiPlan = buildAiOrganizePlan({
      providerUsed: "codex",
      providerDisplayName: "Codex",
      instruction: "按二级分类整理",
      items: targetItems,
      suggestions: targetItems.map((it, idx) => ({
        id: it.id,
        category: idx === 0 ? "开发/核心框架" : "AI/效率工具",
        tags: [idx === 0 ? "开发/核心框架" : "AI/效率工具", "AI精选"],
        cleanTitle: `${it.title} [AI]`,
        summary: `AI总结条目${idx + 1}`,
      })),
      siteMetaByCanonical: {},
      currentUserData: afterRuleData,
    });
    setPendingAiPlanForTesting(aiPlan);
    const aiApplied = await applyPendingAiPlan({ now: t3 });
    expect(aiApplied).toBe(true);
    const afterAiData = userDataSnapshot();
    expect(afterAiData[targetItems[0]!.id]?.summary).toBe("AI总结条目1");
    expect(afterAiData[targetItems[0]!.id]?.note ?? "").not.toContain("[AI摘要]");

    // Verify 3 distinct identifiable recovery points exist for the same day
    const records = backupRecords();
    expect(records).toHaveLength(3);
    expect(records.map((r) => r.kind)).toEqual([
      "ai-organize",
      "rule-organize",
      "manual",
    ]);
    expect(new Set(records.map((r) => r.path)).size).toBe(3);
    expect(records.every((r) => r.fileName.startsWith("backup-2026-12-20_"))).toBe(
      true,
    );
    expect(records[0]?.label).toBe("Codex");
    expect(records[2]?.label).toBe("晨间手动备份");

    // Restore earliest recovery point (manual backup) and verify exact state & disk persistence
    const earliest = records[2]!;
    const restoreRes = await restoreBackupRecord(earliest.id, {
      now: new Date(2026, 11, 20, 12, 0, 0),
    });
    expect(restoreRes.ok).toBe(true);
    expect(restoreRes.backupPath).toBeTruthy();
    expect(userDataSnapshot()).toEqual(baseline);

    // Pre-restore snapshot was also created safely (4 total recovery points now)
    expect(backupRecords()).toHaveLength(4);
    expect(backupRecords()[0]?.kind).toBe("pre-restore");

    // Simulated restart reads exact restored earliest state from disk
    const restarted = await reloadUserDataFromDiskForTesting();
    expect(restarted).toEqual(baseline);

    // Two HTML exports on the same day (even at the exact same timestamp) do not overwrite each other
    const html1 = await exportHtml({ now: t1 });
    const html2 = await exportHtml({ now: t1 });
    expect(html1.exported).toBe(true);
    expect(html2.exported).toBe(true);
    expect(html1.filePath).not.toBe(html2.filePath);
    expect(ctrl.files.has(html1.filePath!)).toBe(true);
    expect(ctrl.files.has(html2.filePath!)).toBe(true);
    expect(ctrl.files.get(html1.filePath!)).toContain("NETSCAPE-Bookmark-file-1");
    expect(ctrl.files.get(html2.filePath!)).toContain("NETSCAPE-Bookmark-file-1");
  });

  test("AC2 (rule organize): EACCES aborts without mutating data or reporting success, preserves preview, and retry applies only once", async () => {
    const ctrl = createControllableFs();
    setupFixtureStore(ctrl);
    const baseline = userDataSnapshot();
    await saveUserDataResult(baseline);

    const previewBefore = organizePlan();
    expect(previewBefore.summary.totalAffectedItems).toBeGreaterThan(0);
    const dupGroup = previewBefore.duplicateMerges[0];
    if (dupGroup) {
      setDuplicateTitleChoice(dupGroup.group.itemId, dupGroup.chosenTitle);
    }
    const choicesBefore = { ...duplicateChoices() };

    // Simulate unwritable directory (EACCES)
    ctrl.setWriteError("EACCES");
    const failed = await runAutoOrganize({
      now: new Date(2026, 11, 20, 14, 0, 0),
    });
    expect(failed.ok).toBe(false);
    expect(failed.applied).toBe(false);
    expect(failed.error?.code).toBe("E_PERMISSION_DENIED");

    // Existing data, disk file, preview & duplicate choices remain untouched; no success reported
    expect(userDataSnapshot()).toEqual(baseline);
    expect(await loadUserData()).toEqual(baseline);
    expect(lastOrganizeReport()).toBeNull();
    expect(ruleOrganizeError()?.error.code).toBe("E_PERMISSION_DENIED");
    expect(organizePlan().summary.totalAffectedItems).toBe(
      previewBefore.summary.totalAffectedItems,
    );
    expect(duplicateChoices()).toEqual(choicesBefore);
    expect(toastMessage() ?? "").not.toContain("一键整理完成");
    expect(await listBackupRecords()).toHaveLength(0);

    // Restore write access and invoke concurrent double retry + sequential 3rd retry
    ctrl.setWriteError(null);
    const [r1, r2] = await Promise.all([
      retryRuleOrganize({ now: new Date(2026, 11, 20, 14, 1, 0) }),
      retryRuleOrganize({ now: new Date(2026, 11, 20, 14, 1, 0) }),
    ]);
    const r3 = await retryRuleOrganize({ now: new Date(2026, 11, 20, 14, 2, 0) });

    const appliedCount = [r1, r2, r3].filter((r) => r.applied).length;
    expect(appliedCount).toBe(1);
    expect(ruleOrganizeError()).toBeNull();
    expect(lastOrganizeReport()?.mode).toBe("rule");

    // Exactly 1 rule backup created and disk matches applied state
    const records = await listBackupRecords();
    expect(records).toHaveLength(1);
    expect(records[0]?.kind).toBe("rule-organize");
    expect(await loadUserData()).toEqual(userDataSnapshot());
  });

  test("AC2 (AI organize): ENOSPC aborts at backup or library.json write, preserves AI preview, and retry applies only once", async () => {
    const ctrl = createControllableFs();
    setupFixtureStore(ctrl);
    const baseline = userDataSnapshot();
    await saveUserDataResult(baseline);

    const targetItems = items().slice(0, 2);
    const aiPlan = buildAiOrganizePlan({
      providerUsed: "google",
      providerDisplayName: "Google Gemini",
      instruction: "精细分类",
      items: targetItems,
      suggestions: targetItems.map((it, idx) => ({
        id: it.id,
        category: "研发/文档",
        tags: ["研发/文档", `标签${idx + 1}`],
        cleanTitle: `整理后标题 ${idx + 1}`,
        summary: `用途说明 ${idx + 1}`,
      })),
      siteMetaByCanonical: {},
      currentUserData: baseline,
    });
    setPendingAiPlanForTesting(aiPlan);

    // Case A: Disk full (ENOSPC) while writing backup
    ctrl.setWriteError("ENOSPC");
    const firstAttempt = await applyPendingAiPlan({
      now: new Date(2026, 11, 20, 15, 0, 0),
    });
    expect(firstAttempt).toBe(false);
    expect(userDataSnapshot()).toEqual(baseline);
    expect(await loadUserData()).toEqual(baseline);
    expect(aiPendingPlan()).toBe(aiPlan);
    expect(aiApplyError()?.error.code).toBe("E_NO_SPACE");
    expect(lastOrganizeReport()).toBeNull();
    expect(await listBackupRecords()).toHaveLength(0);

    // Case B: Backup succeeds, then disk fills up (ENOSPC) right before writing library.json
    ctrl.setWriteError("ENOSPC", { onlyMatching: /library\.json/ });
    const secondAttempt = await retryApplyPendingAiPlan({
      now: new Date(2026, 11, 20, 15, 1, 0),
    });
    expect(secondAttempt).toBe(false);
    expect(userDataSnapshot()).toEqual(baseline);
    expect(await loadUserData()).toEqual(baseline);
    expect(aiPendingPlan()).toBe(aiPlan);
    expect(aiApplyError()?.error.code).toBe("E_NO_SPACE");
    expect(lastOrganizeReport()).toBeNull();
    // Backup succeeded on attempt 2 and is preserved
    expect(await listBackupRecords()).toHaveLength(1);

    // Free space -> concurrent double retry + 3rd call applies ONLY ONCE and reuses the existing backup
    ctrl.setWriteError(null);
    const [ok1, ok2] = await Promise.all([
      retryApplyPendingAiPlan({ now: new Date(2026, 11, 20, 15, 2, 0) }),
      retryApplyPendingAiPlan({ now: new Date(2026, 11, 20, 15, 2, 0) }),
    ]);
    const ok3 = await applyPendingAiPlan({
      now: new Date(2026, 11, 20, 15, 3, 0),
    });

    expect([ok1, ok2, ok3].filter(Boolean)).toHaveLength(1);
    expect(aiPendingPlan()).toBeNull();
    expect(aiApplyError()).toBeNull();
    expect(lastOrganizeReport()?.mode).toBe("ai");
    expect(userDataSnapshot()[targetItems[0]!.id]?.title).toBe("整理后标题 1");
    expect(await loadUserData()).toEqual(userDataSnapshot());
    // Reused backup so still exactly 1 ai-organize backup (no redundant duplicates)
    const records = await listBackupRecords();
    expect(records).toHaveLength(1);
    expect(records[0]?.kind).toBe("ai-organize");
  });

  test("AC2 (settings auto-tag rules & restore): write failure aborts cleanly and retries safely", async () => {
    const ctrl = createControllableFs();
    setupFixtureStore(ctrl);
    const baseline = userDataSnapshot();
    await saveUserDataResult(baseline);

    // Create one recovery point first
    const manual = await exportBackup({ now: new Date(2026, 11, 20, 16, 0, 0) });
    expect(manual.ok).toBe(true);

    // Auto-tag rules fails on EACCES without modifying userData
    ctrl.setWriteError("EACCES");
    const addedFailed = await runAutoTagRules({
      now: new Date(2026, 11, 20, 16, 1, 0),
    });
    expect(addedFailed).toBe(0);
    expect(userDataSnapshot()).toEqual(baseline);
    expect(autoTagError()?.error.code).toBe("E_PERMISSION_DENIED");

    // Retry succeeds once
    ctrl.setWriteError(null);
    const addedRetry = await retryAutoTagRules({
      now: new Date(2026, 11, 20, 16, 2, 0),
    });
    expect(addedRetry).toBeGreaterThan(0);
    expect(autoTagError()).toBeNull();
    const afterTagData = userDataSnapshot();
    expect(afterTagData).not.toEqual(baseline);

    // Restore fails on ENOSPC without modifying userData
    ctrl.setWriteError("ENOSPC");
    const failRestore = await restoreBackupRecord(basename(manual.path!), {
      now: new Date(2026, 11, 20, 16, 3, 0),
    });
    expect(failRestore.ok).toBe(false);
    expect(failRestore.error?.code).toBe("E_NO_SPACE");
    expect(userDataSnapshot()).toEqual(afterTagData);
    expect(restoreError()?.error.code).toBe("E_NO_SPACE");

    // Retry restore succeeds and reverts back to baseline
    ctrl.setWriteError(null);
    const okRestore = await retryRestoreBackup({
      now: new Date(2026, 11, 20, 16, 4, 0),
    });
    expect(okRestore.ok).toBe(true);
    expect(restoreError()).toBeNull();
    expect(userDataSnapshot()).toEqual(baseline);
  });

  test("serializes restore clicks and keeps edits made while organizing", async () => {
    const ctrl = createControllableFs();
    setupFixtureStore(ctrl);
    const target = items().find((item) => !item.starred)!;
    const manual = await exportBackup();
    const organizing = runAutoOrganize();
    setNote(target.id, "during batch");
    toggleStar(target.id);
    addTag(target.id, "during-batch");
    expect((await organizing).applied).toBe(true);
    expect((await flushUserDataSave()).ok).toBe(true);
    const saved = await loadUserData();
    expect(saved[target.id]?.note).toBe("during batch");
    expect(saved[target.id]?.starred).toBe(true);
    expect(saved[target.id]?.tags?.includes("during-batch")).toBe(true);
    const results = await Promise.all([
      restoreBackupRecord(manual.path!),
      restoreBackupRecord(manual.path!),
    ]);
    expect(results.filter((result) => result.ok).length).toBe(1);
  });

  test("AC3: normal star, note, and tag save failures stay visible as unsaved, retry directly, and persist consistently across restart", async () => {
    const ctrl = createControllableFs();
    setupFixtureStore(ctrl);
    const baseline = userDataSnapshot();
    await saveUserDataResult(baseline);

    const target = items().find((i) => !i.starred)!;
    expect(target).toBeTruthy();

    // Simulate unwritable directory during star, note, and tag edits
    ctrl.setWriteError("EACCES");
    toggleStar(target.id);
    setNote(target.id, "初次备注草稿");
    addTag(target.id, "重要/待复查");

    const flushRes = await flushUserDataSave();
    expect(flushRes.ok).toBe(false);
    expect(saveState()).toBe("error");
    expect(hasSaveError()).toBe(true);
    expect(saveError()?.code).toBe("E_PERMISSION_DENIED");
    expect(isItemUnsaved(target.id)).toBe(true);
    expect(toastMessage() ?? "").not.toContain("已加入星标收藏");
    // Disk still holds the clean baseline (uncorrupted)
    expect(await loadUserData()).toEqual(baseline);

    // Retry while disk is full (ENOSPC) -> still clearly marked unsaved with updated reason
    ctrl.setWriteError("ENOSPC");
    const retryFull = await retrySaveUserData();
    expect(retryFull.ok).toBe(false);
    expect(saveState()).toBe("error");
    expect(saveError()?.code).toBe("E_NO_SPACE");
    expect(isItemUnsaved(target.id)).toBe(true);

    // User edits note again before fixing disk, then retries save
    setNote(target.id, "最终确认备注");
    ctrl.setWriteError(null);
    const retryOk = await retrySaveUserData();
    expect(retryOk.ok).toBe(true);
    expect(saveState()).toBe("saved");
    expect(hasSaveError()).toBe(false);
    expect(saveError()).toBeNull();
    expect(isItemUnsaved(target.id)).toBe(false);

    const finalStateBeforeRestart = userDataSnapshot();
    expect(finalStateBeforeRestart[target.id]?.starred).toBe(true);
    expect(finalStateBeforeRestart[target.id]?.note).toBe("最终确认备注");
    expect(finalStateBeforeRestart[target.id]?.tags).toContain("重要/待复查");

    // Simulate full app restart by resetting store and reloading from disk
    resetStoreForTesting();
    const afterRestart = await reloadUserDataFromDiskForTesting();
    expect(afterRestart).toEqual(finalStateBeforeRestart);
    expect(afterRestart[target.id]?.starred).toBe(true);
    expect(afterRestart[target.id]?.note).toBe("最终确认备注");
    expect(afterRestart[target.id]?.tags).toContain("重要/待复查");
  });
});
