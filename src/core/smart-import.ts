import { t } from "nsh/i18n";
import { parseInjectedPayload, buildInjectedSource } from "./account-bridge";
import { hasMeaningfulUserMeta, parseBackupJson } from "./backup";
import { parseBookmarksJson } from "./chrome-parser";
import { normalizeImportContent, sha256Hex } from "./hash";
import { parseNetscapeHtml } from "./html-importer";
import { resolveSourceTitle } from "./source-display";
import type { NormalizeOptions, RawBookmark, Source, UserData } from "./types";

export interface SmartImportMeta {
  /** Full local file path or folder-relative path when known (e.g. from drag-and-drop). */
  filePath?: string;
  /** Optional explicit sourceId override (e.g. when updating an existing source). */
  sourceIdOverride?: string;
}

export interface SmartImportResult {
  kind: "chrome-bookmarks" | "netscape-html" | "json-backup" | "account-inject";
  source?: Source;
  bookmarks: RawBookmark[];
  tagsByCanonicalUrl: Record<string, string[]>;
  userData?: UserData;
  backupSources?: Source[];
  summary: string;
  /** Full-content SHA-256 hex digest of normalized file text. */
  contentHash: string;
  /** Base filename without directory segments (e.g. "bookmarks.html"). */
  fileName: string;
  /** Original file path or relative path when available. */
  filePath?: string;
  /** Immediate parent folder name extracted from filePath when available. */
  parentDir?: string;
}

export function extractBaseFileName(rawName: string): string {
  const cleaned = rawName.trim().replace(/[\\/]+$/, "");
  const base = cleaned.replace(/^.*[\\/]/, "").trim();
  return base || "Bookmarks";
}

export function extractParentDir(filePath?: string): string | undefined {
  if (!filePath) return undefined;
  const normalized = filePath
    .trim()
    .replace(/^imported:\/\//i, "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");
  const segments = normalized.split("/").filter((s) => s.length > 0);
  if (segments.length < 2) return undefined;
  const parent = segments[segments.length - 2]?.trim();
  if (!parent || /^[a-zA-Z]:$/.test(parent) || parent === "." || parent === "..") {
    return undefined;
  }
  return parent;
}

export function cleanFileLabel(fileName: string): string {
  const base = extractBaseFileName(fileName)
    .replace(/\.(html?|json)$/i, "")
    .trim();
  if (!base || base.toLowerCase() === "bookmarks") return t("importFile.manual");
  return base;
}

function buildImportedBookmarksPath(baseFileName: string, resolvedPath?: string): string {
  if (resolvedPath) {
    return resolvedPath.startsWith("imported://")
      ? resolvedPath
      : `imported://${resolvedPath}`;
  }
  return `imported://${baseFileName}`;
}

/**
 * Automatically detects the format of a user-picked or dropped bookmark file
 * (Chrome Bookmarks JSON, Netscape HTML export, 书签中枢 JSON Backup, or Injected Account JSON)
 * and converts it into unified Source + RawBookmark records with full-content hashing.
 */
export function detectAndImportFile(
  fileName: string,
  content: string,
  normalizeOpts?: Partial<NormalizeOptions>,
  meta?: SmartImportMeta,
): SmartImportResult {
  const trimmed = normalizeImportContent(content);
  if (!trimmed) {
    throw new Error(t("importFile.empty"));
  }

  const resolvedPath =
    meta?.filePath?.trim() ||
    (/[\\/]/.test(fileName) ? fileName.trim() : undefined);
  const baseFileName = extractBaseFileName(resolvedPath ?? fileName);
  const parentDir = extractParentDir(resolvedPath);
  const label = cleanFileLabel(baseFileName);
  const contentHash = sha256Hex(trimmed);
  const shortHash = contentHash.slice(0, 16);
  const bookmarksPath = buildImportedBookmarksPath(baseFileName, resolvedPath);
  const profileDir = parentDir ? `${parentDir}/${baseFileName}` : label;
  const now = Date.now();

  // 1. JSON formats (Chrome Bookmarks / Backup / Injected Account)
  if (trimmed.startsWith("{")) {
    let probe: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        probe = parsed as Record<string, unknown>;
      }
    } catch {
      // Not valid JSON, fall through
    }

    if (probe) {
      // 1a. Chrome Bookmarks JSON (`roots` present)
      if (probe.roots && typeof probe.roots === "object") {
        const sourceId = meta?.sourceIdOverride ?? `imported:chrome-${shortHash}`;
        const bookmarks = parseBookmarksJson(trimmed, sourceId);
        const source: Source = {
          id: sourceId,
          browser: "chrome",
          profileDir,
          name: label,
          origin: "imported",
          bookmarksPath,
          enabled: true,
          importedAt: now,
          lastSyncedAt: now,
          lastRawCount: bookmarks.length,
          contentHash,
          importFileName: baseFileName,
          importFilePath: resolvedPath,
        };
        return {
          kind: "chrome-bookmarks",
          source,
          bookmarks,
          tagsByCanonicalUrl: {},
          summary: t("importFile.chrome", { count: bookmarks.length }),
          contentHash,
          fileName: baseFileName,
          filePath: resolvedPath,
          parentDir,
        };
      }

      // 1b. Injected Account payload (`bookmarks` array)
      if (Array.isArray(probe.bookmarks)) {
        const payload = parseInjectedPayload(trimmed);
        const built = buildInjectedSource(payload);
        const source: Source = {
          ...built.source,
          importedAt: now,
          contentHash,
          importFileName: baseFileName,
          importFilePath: resolvedPath,
        };
        return {
          kind: "account-inject",
          source,
          bookmarks: built.bookmarks,
          tagsByCanonicalUrl: {},
          summary: t("importFile.account", {
            name: resolveSourceTitle(built.source).title,
            count: built.bookmarks.length,
          }),
          contentHash,
          fileName: baseFileName,
          filePath: resolvedPath,
          parentDir,
        };
      }

      // 1c. 书签中枢 JSON 整理信息备份 (`schemaVersion` & `userData`)
      if ("schemaVersion" in probe && "userData" in probe) {
        const backup = parseBackupJson(trimmed);
        const count = Object.values(backup.userData).filter(
          hasMeaningfulUserMeta,
        ).length;
        return {
          kind: "json-backup",
          bookmarks: [],
          tagsByCanonicalUrl: {},
          userData: backup.userData,
          backupSources: backup.sources,
          summary: t("importFile.backup", { count }),
          contentHash,
          fileName: baseFileName,
          filePath: resolvedPath,
          parentDir,
        };
      }
    }
  }

  // 2. Netscape HTML bookmark file
  if (
    /<a\s+[^>]*href=/i.test(trimmed) ||
    /NETSCAPE-Bookmark-file/i.test(trimmed)
  ) {
    const sourceId = meta?.sourceIdOverride ?? `imported:html-${shortHash}`;
    const parsed = parseNetscapeHtml(trimmed, sourceId, normalizeOpts);
    const source: Source = {
      id: sourceId,
      browser: "chrome",
      profileDir,
      name: label,
      origin: "imported",
      bookmarksPath,
      enabled: true,
      importedAt: now,
      lastSyncedAt: now,
      lastRawCount: parsed.bookmarks.length,
      contentHash,
      importFileName: baseFileName,
      importFilePath: resolvedPath,
    };
    return {
      kind: "netscape-html",
      source,
      bookmarks: parsed.bookmarks,
      tagsByCanonicalUrl: parsed.tagsByCanonicalUrl,
      summary: t("importFile.html", { count: parsed.bookmarks.length }),
      contentHash,
      fileName: baseFileName,
      filePath: resolvedPath,
      parentDir,
    };
  }

  throw new Error(
    t("importFile.unknown"),
  );
}
