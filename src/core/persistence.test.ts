import { basename } from "path";
import { afterEach, describe, expect, test } from "nsh/test";
import { exportBackupJson } from "./backup";
import {
  listBackupRecords,
  loadUserData,
  PersistenceError,
  readBackupRecord,
  saveUserDataResult,
  setPersistenceConfig,
  writeBackupFile,
  writeExportFile,
  type PersistenceFs,
} from "./persistence";

interface MemoryFsController {
  fs: PersistenceFs;
  files: Map<string, string>;
  setWriteError(code: string | null, opts?: { onlyMatching?: RegExp }): void;
}

function createMemoryFs(): MemoryFsController {
  const files = new Map<string, string>();
  const dirs = new Set<string>(["/data", "/data/exports"]);
  let failCode: string | null = null;
  let failPattern: RegExp | undefined;

  const maybeThrow = (targetPath: string) => {
    if (!failCode) return;
    if (failPattern && !failPattern.test(targetPath)) return;
    const err = new Error(`${failCode}: write failed for ${targetPath}`) as Error & {
      code: string;
    };
    err.code = failCode;
    throw err;
  };

  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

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

describe("persistence versioning, recovery points & atomic safety", () => {
  afterEach(() => {
    setPersistenceConfig(null);
  });

  test("preserves multiple same-day and same-second JSON backups with distinct kinds without overwriting", async () => {
    const mem = createMemoryFs();
    const sameMoment = new Date(2026, 11, 20, 14, 5, 9);

    const pManual = await writeBackupFile(
      exportBackupJson({
        kind: "manual",
        exportedAt: sameMoment.getTime(),
        userData: { a: { tags: ["v1"], note: "manual-snapshot" } },
      }),
      { dataDir: "/data", fs: mem.fs, kind: "manual", now: sameMoment },
    );

    const pRule = await writeBackupFile(
      exportBackupJson({
        kind: "rule-organize",
        exportedAt: sameMoment.getTime() + 1000,
        userData: { a: { tags: ["v1", "dev"], note: "rule-snapshot" } },
      }),
      { dataDir: "/data", fs: mem.fs, kind: "rule-organize", now: sameMoment },
    );

    const pAi = await writeBackupFile(
      exportBackupJson({
        kind: "ai-organize",
        label: "Codex",
        exportedAt: sameMoment.getTime() + 2000,
        userData: { a: { tags: ["开发/工具"], note: "ai-snapshot" } },
      }),
      { dataDir: "/data", fs: mem.fs, kind: "ai-organize", now: sameMoment },
    );

    expect(new Set([pManual, pRule, pAi]).size).toBe(3);
    expect(basename(pManual)).toBe("backup-2026-12-20_14-05-09-001-manual.json");
    expect(basename(pRule)).toBe("backup-2026-12-20_14-05-09-002-rule-organize.json");
    expect(basename(pAi)).toBe("backup-2026-12-20_14-05-09-003-ai-organize.json");

    const records = await listBackupRecords({ dataDir: "/data", fs: mem.fs });
    expect(records).toHaveLength(3);
    expect(records.map((r) => r.kind)).toEqual([
      "ai-organize",
      "rule-organize",
      "manual",
    ]);
    expect(records[0]?.label).toBe("Codex");

    const earliest = records[records.length - 1]!;
    const restoredPayload = await readBackupRecord(earliest.path, {
      dataDir: "/data",
      fs: mem.fs,
    });
    expect(restoredPayload.userData.a?.note).toBe("manual-snapshot");
    expect(restoredPayload.userData.a?.tags).toEqual(["v1"]);
  });

  test("preserves concurrent same-second JSON backups and same-day HTML exports without overwriting", async () => {
    const mem = createMemoryFs();
    const moment = new Date(2026, 11, 20, 9, 30, 0);

    const [b1, b2] = await Promise.all([
      writeBackupFile(
        exportBackupJson({ kind: "manual", exportedAt: moment.getTime(), userData: { k1: { starred: true } } }),
        { dataDir: "/data", fs: mem.fs, kind: "manual", now: moment },
      ),
      writeBackupFile(
        exportBackupJson({ kind: "manual", exportedAt: moment.getTime() + 1, userData: { k2: { starred: true } } }),
        { dataDir: "/data", fs: mem.fs, kind: "manual", now: moment },
      ),
    ]);
    expect(b1).not.toBe(b2);
    expect(mem.files.has(b1)).toBe(true);
    expect(mem.files.has(b2)).toBe(true);

    const h1 = await writeExportFile("<html>export-1</html>", {
      dataDir: "/data",
      fs: mem.fs,
      now: moment,
    });
    const h2 = await writeExportFile("<html>export-2</html>", {
      dataDir: "/data",
      fs: mem.fs,
      now: moment,
    });
    expect(h1).not.toBe(h2);
    expect(basename(h1)).toBe("bookmarks-2026-12-20_09-30-00-001.html");
    expect(basename(h2)).toBe("bookmarks-2026-12-20_09-30-00-002.html");
    expect(mem.files.get(h1)).toBe("<html>export-1</html>");
    expect(mem.files.get(h2)).toBe("<html>export-2</html>");
  });

  test("lists legacy date-only backups alongside versioned recovery points and ignores corrupt or temp files", async () => {
    const mem = createMemoryFs();
    const legacyTs = new Date(2026, 11, 19, 12, 0, 0).getTime();
    mem.files.set(
      "/data/exports/backup-2026-12-19.json",
      exportBackupJson({ exportedAt: legacyTs, userData: { old: { note: "legacy" } } }),
    );
    mem.files.set("/data/exports/.tmp-backup-partial.json", "{broken");
    mem.files.set("/data/exports/backup-corrupt.json", "{not-json");

    const newerDate = new Date(2026, 11, 20, 10, 0, 0);
    await writeBackupFile(
      exportBackupJson({ kind: "manual", exportedAt: newerDate.getTime(), userData: { fresh: { starred: true } } }),
      { dataDir: "/data", fs: mem.fs, kind: "manual", now: newerDate },
    );

    const records = await listBackupRecords({ dataDir: "/data", fs: mem.fs });
    expect(records).toHaveLength(2);
    expect(records[0]?.kind).toBe("manual");
    expect(records[1]?.kind).toBe("legacy");
    expect(records[1]?.fileName).toBe("backup-2026-12-19.json");
  });

  test("classifies EACCES and ENOSPC, cleans temp files, and keeps existing library.json intact", async () => {
    const mem = createMemoryFs();
    const initial = await saveUserDataResult(
      { item1: { note: "baseline", starred: false } },
      { dataDir: "/data", fs: mem.fs },
    );
    expect(initial.ok).toBe(true);

    // Unwritable directory (EACCES)
    mem.setWriteError("EACCES");
    const denied = await saveUserDataResult(
      { item1: { note: "should-not-corrupt", starred: true } },
      { dataDir: "/data", fs: mem.fs },
    );
    expect(denied.ok).toBe(false);
    if (!denied.ok) {
      expect(denied.error.code).toBe("E_PERMISSION_DENIED");
    }

    // Disk full (ENOSPC)
    mem.setWriteError("ENOSPC");
    const full = await saveUserDataResult(
      { item1: { note: "disk-full-attempt", starred: true } },
      { dataDir: "/data", fs: mem.fs },
    );
    expect(full.ok).toBe(false);
    if (!full.ok) {
      expect(full.error.code).toBe("E_NO_SPACE");
    }

    // Backup write also throws typed PersistenceError on ENOSPC
    let caught: unknown;
    try {
      await writeBackupFile(exportBackupJson({ kind: "manual" }), {
        dataDir: "/data",
        fs: mem.fs,
        kind: "manual",
      });
    } catch (err) {
      caught = err;
    }
    expect(caught instanceof PersistenceError).toBe(true);
    expect((caught as PersistenceError).code).toBe("E_NO_SPACE");

    // Existing library.json remains intact and no .tmp files linger
    mem.setWriteError(null);
    const loaded = await loadUserData({ dataDir: "/data", fs: mem.fs });
    expect(loaded).toEqual({ item1: { note: "baseline", starred: false } });
    const leftoverTemps = Array.from(mem.files.keys()).filter((p) =>
      basename(p).startsWith(".tmp-"),
    );
    expect(leftoverTemps).toEqual([]);

    // Explicit null dataDir reports E_NO_DATA_DIR
    const missingDir = await saveUserDataResult(
      { item1: { starred: true } },
      { dataDir: null },
    );
    expect(missingDir.ok).toBe(false);
    if (!missingDir.ok) {
      expect(missingDir.error.code).toBe("E_NO_DATA_DIR");
    }
  });
});
