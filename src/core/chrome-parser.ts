import { chromeTimeToMs } from "./chrome-time";
import type { RawBookmark } from "./types";

export class BookmarksParseError extends Error {
  readonly code = "E_BOOKMARKS_PARSE" as const;

  constructor(message: string) {
    super(message);
    this.name = "BookmarksParseError";
  }
}

interface ChromeBookmarkNode {
  type?: unknown;
  name?: unknown;
  url?: unknown;
  guid?: unknown;
  id?: unknown;
  date_added?: unknown;
  date_last_used?: unknown;
  children?: unknown;
}

interface ChromeBookmarksRoot {
  roots?: Record<string, ChromeBookmarkNode | undefined>;
}

const ROOT_LABELS: readonly [string, string][] = [
  ["bookmark_bar", "书签栏"],
  ["other", "其他书签"],
  ["synced", "移动设备书签"],
];

function walkNode(
  node: ChromeBookmarkNode,
  sourceId: string,
  folderPath: string[],
  out: RawBookmark[],
): void {
  if (!node || typeof node !== "object") return;

  if (node.type === "url") {
    const url = typeof node.url === "string" ? node.url.trim() : "";
    if (!url) return;
    const rawTitle = typeof node.name === "string" ? node.name.trim() : "";
    const guid =
      typeof node.guid === "string" && node.guid.trim()
        ? node.guid.trim()
        : typeof node.id === "string" && node.id.trim()
          ? `${sourceId}:id:${node.id.trim()}`
          : `${sourceId}:idx:${out.length}`;

    const dateAdded = chromeTimeToMs(
      typeof node.date_added === "string" || typeof node.date_added === "number"
        ? node.date_added
        : undefined,
    );
    const dateLastUsed = chromeTimeToMs(
      typeof node.date_last_used === "string" ||
        typeof node.date_last_used === "number"
        ? node.date_last_used
        : undefined,
    );

    out.push({
      sourceId,
      guid,
      title: rawTitle || url,
      url,
      folderPath: [...folderPath],
      dateAdded,
      dateLastUsed: dateLastUsed > 0 ? dateLastUsed : undefined,
    });
    return;
  }

  if (node.type === "folder" || Array.isArray(node.children)) {
    const children = Array.isArray(node.children) ? node.children : [];
    const folderName =
      typeof node.name === "string" && node.name.trim()
        ? node.name.trim()
        : "";
    const nextPath =
      folderPath.length === 0
        ? folderName
          ? [folderName]
          : []
        : folderName
          ? [...folderPath, folderName]
          : folderPath;

    for (const child of children) {
      if (child && typeof child === "object") {
        walkNode(child as ChromeBookmarkNode, sourceId, nextPath, out);
      }
    }
  }
}

/**
 * Parses a Chromium Bookmarks JSON file into flat RawBookmark records.
 * Throws BookmarksParseError (code: "E_BOOKMARKS_PARSE") on malformed JSON or missing roots.
 */
export function parseBookmarksJson(
  text: string,
  sourceId: string,
): RawBookmark[] {
  let parsed: ChromeBookmarksRoot;
  try {
    parsed = JSON.parse(text) as ChromeBookmarksRoot;
  } catch (err) {
    throw new BookmarksParseError(
      `Invalid Bookmarks JSON for ${sourceId}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!parsed || typeof parsed !== "object" || !parsed.roots || typeof parsed.roots !== "object") {
    throw new BookmarksParseError(
      `Missing 'roots' object in Bookmarks JSON for ${sourceId}`,
    );
  }

  const out: RawBookmark[] = [];
  for (const [rootKey, rootLabel] of ROOT_LABELS) {
    const rootNode = parsed.roots[rootKey];
    if (!rootNode || typeof rootNode !== "object") continue;
    const children = Array.isArray(rootNode.children) ? rootNode.children : [];
    for (const child of children) {
      if (child && typeof child === "object") {
        walkNode(child as ChromeBookmarkNode, sourceId, [rootLabel], out);
      }
    }
  }

  return out;
}
