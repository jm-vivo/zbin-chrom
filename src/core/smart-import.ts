import { parseInjectedPayload, buildInjectedSource } from "./account-bridge";
import { parseBackupJson } from "./backup";
import { parseBookmarksJson } from "./chrome-parser";
import { fnv1aHex } from "./hash";
import { parseNetscapeHtml } from "./html-importer";
import type { NormalizeOptions, RawBookmark, Source, UserData } from "./types";

export interface SmartImportResult {
  kind: "chrome-bookmarks" | "netscape-html" | "json-backup" | "account-inject";
  source?: Source;
  bookmarks: RawBookmark[];
  tagsByCanonicalUrl: Record<string, string[]>;
  userData?: UserData;
  summary: string;
}

function cleanFileLabel(fileName: string): string {
  const base = fileName
    .replace(/^.*[\\/]/, "")
    .replace(/\.(html?|json)$/i, "")
    .trim();
  if (!base || base.toLowerCase() === "bookmarks") return "手动导入书签";
  return base;
}

/**
 * Automatically detects the format of a user-picked or dropped bookmark file
 * (Chrome Bookmarks JSON, Netscape HTML export, 书签中枢 JSON Backup, or Injected Account JSON)
 * and converts it into unified Source + RawBookmark records with zero manual configuration.
 */
export function detectAndImportFile(
  fileName: string,
  content: string,
  normalizeOpts?: Partial<NormalizeOptions>,
): SmartImportResult {
  const trimmed = content.trim();
  if (!trimmed) {
    throw new Error("文件内容为空");
  }

  const label = cleanFileLabel(fileName);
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
        const sourceId = `imported:chrome-${fnv1aHex(fileName + trimmed.slice(0, 128))}`;
        const bookmarks = parseBookmarksJson(trimmed, sourceId);
        const source: Source = {
          id: sourceId,
          browser: "chrome",
          profileDir: label,
          name: label,
          origin: "imported",
          bookmarksPath: `imported://${fileName}`,
          enabled: true,
          lastSyncedAt: now,
        };
        return {
          kind: "chrome-bookmarks",
          source,
          bookmarks,
          tagsByCanonicalUrl: {},
          summary: `Chrome 书签文件（${bookmarks.length} 条）`,
        };
      }

      // 1b. Injected Account payload (`bookmarks` array)
      if (Array.isArray(probe.bookmarks)) {
        const payload = parseInjectedPayload(trimmed);
        const built = buildInjectedSource(payload);
        return {
          kind: "account-inject",
          source: built.source,
          bookmarks: built.bookmarks,
          tagsByCanonicalUrl: {},
          summary: `账号同步包 ${built.source.account ?? built.source.name}（${built.bookmarks.length} 条）`,
        };
      }

      // 1c. 书签中枢 JSON Backup (`schemaVersion` & `userData`)
      if ("schemaVersion" in probe && "userData" in probe) {
        const backup = parseBackupJson(trimmed);
        const count = Object.keys(backup.userData).length;
        return {
          kind: "json-backup",
          bookmarks: [],
          tagsByCanonicalUrl: {},
          userData: backup.userData,
          summary: `书签中枢备份（恢复 ${count} 条标签与备注）`,
        };
      }
    }
  }

  // 2. Netscape HTML bookmark file
  if (
    /<a\s+[^>]*href=/i.test(trimmed) ||
    /NETSCAPE-Bookmark-file/i.test(trimmed)
  ) {
    const sourceId = `imported:html-${fnv1aHex(fileName + trimmed.slice(0, 128))}`;
    const parsed = parseNetscapeHtml(trimmed, sourceId, normalizeOpts);
    const source: Source = {
      id: sourceId,
      browser: "chrome",
      profileDir: label,
      name: label,
      origin: "imported",
      bookmarksPath: `imported://${fileName}`,
      enabled: true,
      lastSyncedAt: now,
    };
    return {
      kind: "netscape-html",
      source,
      bookmarks: parsed.bookmarks,
      tagsByCanonicalUrl: parsed.tagsByCanonicalUrl,
      summary: `HTML 书签导出（${parsed.bookmarks.length} 条）`,
    };
  }

  throw new Error(
    "无法识别该文件格式，请拖入 Chrome Bookmarks 文件、浏览器导出的 .html 书签或书签中枢 JSON 备份",
  );
}
