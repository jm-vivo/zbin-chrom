import { describe, expect, test } from "nsh/test";
import { exportBackupJson, parseBackupJson } from "./backup";
import { toNetscapeHtml } from "./exporter";
import { fnv1aHex } from "./hash";
import {
  buildLibrary,
  filterDefaultExportData,
  resolveSourceEnabled,
} from "./library";
import { normalizeUrl } from "./normalize";
import { analyzeOrganizePlan } from "./organizer";
import {
  loadSourcePrefs,
  saveSourcePrefs,
  type PersistenceFs,
} from "./persistence";
import { applyRulesToLibrary, DEFAULT_AUTO_TAG_RULES } from "./rules";
import { createIndex, search } from "./search";
import type { RawBookmark, Source, UserData } from "./types";

function makeMemoryFs(options?: {
  failWrite?: Error;
  failRename?: Error;
}): {
  fs: PersistenceFs;
  files: Map<string, string>;
  ops: string[];
} {
  const files = new Map<string, string>();
  const ops: string[] = [];

  const fs: PersistenceFs = {
    async mkdir(path) {
      ops.push(`mkdir:${path}`);
    },
    async readFile(path) {
      ops.push(`read:${path}`);
      const content = files.get(path);
      if (content === undefined) {
        const err = new Error(`ENOENT: no such file ${path}`) as Error & {
          code: string;
        };
        err.code = "ENOENT";
        throw err;
      }
      return content;
    },
    async writeFile(path, data) {
      ops.push(`write:${path}`);
      if (options?.failWrite) throw options.failWrite;
      files.set(path, data);
    },
    async rename(from, to) {
      ops.push(`rename:${from}->${to}`);
      if (options?.failRename) throw options.failRename;
      const content = files.get(from);
      if (content === undefined) {
        throw new Error(`ENOENT: ${from}`);
      }
      files.set(to, content);
      files.delete(from);
    },
    async unlink(path) {
      ops.push(`unlink:${path}`);
      files.delete(path);
    },
  };

  return { fs, files, ops };
}

describe("source visibility persistence (S08 / #31)", () => {
  test("persists and recovers per-source preferences atomically across cold start", async () => {
    const mem = makeMemoryFs();
    const saveRes = await saveSourcePrefs(
      {
        "chrome:Default": true,
        "ext:chrome_private": false,
      },
      "/mock-data",
      mem.fs,
    );
    expect(saveRes).toEqual({ ok: true });
    expect(mem.ops.some((op) => op.startsWith("write:/mock-data/source-prefs.json."))).toBe(
      true,
    );
    expect(
      mem.ops.some(
        (op) =>
          op.startsWith("rename:/mock-data/source-prefs.json.") &&
          op.endsWith("->/mock-data/source-prefs.json"),
      ),
    ).toBe(true);
    expect(mem.files.has("/mock-data/source-prefs.json")).toBe(true);

    // Simulate cold start reading from persisted file
    const loaded = await loadSourcePrefs("/mock-data", mem.fs);
    expect(loaded).toEqual({
      "chrome:Default": true,
      "ext:chrome_private": false,
    });
  });

  test("returns {} for missing or malformed files and drops non-boolean entries", async () => {
    const mem = makeMemoryFs();
    expect(await loadSourcePrefs("/mock-data", mem.fs)).toEqual({});

    mem.files.set("/mock-data/source-prefs.json", "{broken json");
    expect(await loadSourcePrefs("/mock-data", mem.fs)).toEqual({});

    mem.files.set("/mock-data/source-prefs.json", JSON.stringify([false, true]));
    expect(await loadSourcePrefs("/mock-data", mem.fs)).toEqual({});

    mem.files.set(
      "/mock-data/source-prefs.json",
      JSON.stringify({
        "chrome:Default": false,
        "edge:Default": true,
        "bad-str": "false",
        "bad-num": 0,
        "bad-null": null,
      }),
    );
    expect(await loadSourcePrefs("/mock-data", mem.fs)).toEqual({
      "chrome:Default": false,
      "edge:Default": true,
    });
  });

  test("reports explicit failure reason when dataDir is missing or write/rename fails, and cleans up temp file", async () => {
    const memMissingDir = makeMemoryFs();
    expect(await saveSourcePrefs({ "chrome:Default": false }, null, memMissingDir.fs)).toEqual({
      ok: false,
      error: "no-data-dir",
    });

    const writeErr = Object.assign(new Error("Read-only file system"), {
      code: "EROFS",
    });
    const memWriteFail = makeMemoryFs({ failWrite: writeErr });
    const writeRes = await saveSourcePrefs(
      { "chrome:Default": false },
      "/mock-data",
      memWriteFail.fs,
    );
    expect(writeRes.ok).toBe(false);
    expect(writeRes.error).toContain("EROFS");

    const renameErr = Object.assign(new Error("Permission denied"), {
      code: "EACCES",
    });
    const memRenameFail = makeMemoryFs({ failRename: renameErr });
    const renameRes = await saveSourcePrefs(
      { "chrome:Default": false },
      "/mock-data",
      memRenameFail.fs,
    );
    expect(renameRes.ok).toBe(false);
    expect(renameRes.error).toContain("EACCES");
    // Temp file must be removed and target file untouched
    expect(memRenameFail.ops.some((op) => op.startsWith("unlink:"))).toBe(true);
    expect(memRenameFail.files.size).toBe(0);
  });

  test("resolveSourceEnabled prioritizes persisted prefs over fallback and defaults to true", () => {
    const fallback = new Map<string, boolean>([
      ["s-a", true],
      ["s-b", false],
    ]);
    const prefs = {
      "s-a": false,
      "s-b": true,
    };
    expect(resolveSourceEnabled("s-a", prefs, fallback)).toBe(false);
    expect(resolveSourceEnabled("s-b", prefs, fallback)).toBe(true);
    expect(resolveSourceEnabled("s-c", prefs, fallback)).toBe(true);
    expect(resolveSourceEnabled("s-b", {}, fallback)).toBe(false);
    expect(resolveSourceEnabled("s-new", {}, fallback)).toBe(true);
  });
});

describe("source visibility exclusion across library, quick search, default export, and organize (S08 / #31)", () => {
  const workSource: Source = {
    id: "chrome:work",
    browser: "chrome",
    profileDir: "Profile 1",
    name: "Work",
    origin: "extension",
    bookmarksPath: "sync://chrome/work@example.com",
    enabled: true,
  };
  const privateSource: Source = {
    id: "ext:private",
    browser: "chrome",
    profileDir: "Profile 2",
    name: "Private",
    origin: "extension",
    bookmarksPath: "sync://chrome/private@example.com",
    enabled: false,
  };
  const allSources = [workSource, privateSource];

  const rawBookmarks: RawBookmark[] = [
    {
      sourceId: workSource.id,
      guid: "w1",
      title: "Work Only Docs",
      url: "https://github.com/org/work-repo",
      folderPath: ["书签栏", "工作"],
      dateAdded: 1000,
    },
    {
      sourceId: workSource.id,
      guid: "w2",
      title: "Shared Reference",
      url: "https://developer.mozilla.org/en-US/docs/Web",
      folderPath: ["书签栏", "参考"],
      dateAdded: 2000,
    },
    {
      sourceId: privateSource.id,
      guid: "p1",
      title: "Shared Reference (Private Copy)",
      url: "https://developer.mozilla.org/en-US/docs/Web?utm_source=private",
      folderPath: ["书签栏", "个人"],
      dateAdded: 2500,
    },
    {
      sourceId: privateSource.id,
      guid: "p2",
      title: "Private Diary Secret",
      url: "https://private-only.example.org/diary",
      folderPath: ["书签栏", "私人"],
      dateAdded: 3000,
    },
  ];

  const itemId = (url: string) => fnv1aHex(normalizeUrl(url));
  const workOnlyId = itemId("https://github.com/org/work-repo");
  const sharedId = itemId("https://developer.mozilla.org/en-US/docs/Web");
  const privateOnlyId = itemId("https://private-only.example.org/diary");
  const orphanedId = itemId("https://restored-from-old-backup.example.com/");

  const userData: UserData = {
    [workOnlyId]: { note: "Work repo" },
    [sharedId]: { tags: ["docs"], starred: true },
    [privateOnlyId]: { note: "Personal secret", tags: ["personal"], starred: true },
    [orphanedId]: { note: "Unrelated restored note" },
  };

  test("excludes hidden source unique records from main library, quick search, HTML/JSON export, and organize", () => {
    const enabledSources = allSources.filter((s) => s.enabled);
    const enabledIds = new Set(enabledSources.map((s) => s.id));
    const visibleRaw = rawBookmarks.filter((b) => enabledIds.has(b.sourceId));

    // 1. Main Library
    const items = buildLibrary(visibleRaw, userData);
    expect(items.map((i) => i.id).sort()).toEqual([sharedId, workOnlyId].sort());
    const shared = items.find((i) => i.id === sharedId)!;
    expect(shared.occurrences).toHaveLength(1);
    expect(shared.occurrences[0]?.sourceId).toBe(workSource.id);
    expect(shared.title).toBe("Shared Reference");

    // 2. Quick Search
    const index = createIndex(items, enabledSources);
    expect(search(index, "Private Diary Secret")).toHaveLength(0);
    expect(search(index, "private-only.example.org")).toHaveLength(0);
    expect(search(index, "Shared Reference")).toHaveLength(1);
    expect(search(index, "Work Only Docs")).toHaveLength(1);

    // 3. Default HTML Export
    const html = toNetscapeHtml(items);
    expect(html).toContain("https://github.com/org/work-repo");
    expect(html).toContain("https://developer.mozilla.org/en-US/docs/Web");
    expect(html).not.toContain("private-only.example.org");
    expect(html).not.toContain("Private Diary Secret");

    // 4. Default JSON Backup Export
    const scopedBackup = filterDefaultExportData(allSources, rawBookmarks, userData);
    expect(scopedBackup.sources.map((s) => s.id)).toEqual([workSource.id]);
    expect(Object.keys(scopedBackup.userData).sort()).toEqual(
      [orphanedId, sharedId, workOnlyId].sort(),
    );
    expect(scopedBackup.userData[privateOnlyId]).toBeUndefined();
    const parsedBackup = parseBackupJson(
      exportBackupJson({
        sources: scopedBackup.sources,
        userData: scopedBackup.userData,
        rules: [...DEFAULT_AUTO_TAG_RULES],
      }),
    );
    expect(parsedBackup.sources).toHaveLength(1);
    expect(parsedBackup.userData[privateOnlyId]).toBeUndefined();
    expect(parsedBackup.userData[sharedId]?.starred).toBe(true);
    expect(parsedBackup.userData[orphanedId]?.note).toBe("Unrelated restored note");

    // 5. Default Rule Organize & Auto-Tagging
    const plan = analyzeOrganizePlan(items, enabledSources, userData);
    const touchedIds = new Set([
      ...plan.autoTags.map((a) => a.itemId),
      ...plan.titleCleanups.map((t) => t.itemId),
      ...plan.staleItems.map((s) => s.itemId),
    ]);
    expect(touchedIds.has(privateOnlyId)).toBe(false);

    const ruleRes = applyRulesToLibrary(
      items,
      DEFAULT_AUTO_TAG_RULES,
      userData,
      enabledSources,
    );
    expect(ruleRes.userData[workOnlyId]?.tags).toContain("dev");
    expect(ruleRes.userData[privateOnlyId]?.tags).toEqual(["personal"]);
  });
});
