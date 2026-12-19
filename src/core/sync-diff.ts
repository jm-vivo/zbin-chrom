import { normalizeUrl } from "./normalize";
import type { NormalizeOptions, RawBookmark } from "./types";

export interface UpdatedBookmark {
  before: RawBookmark;
  after: RawBookmark;
}

export interface SyncDiffResult {
  added: RawBookmark[];
  removed: RawBookmark[];
  updated: UpdatedBookmark[];
  unchangedCount: number;
  affectedCanonicalUrls: string[];
}

function bookmarkKey(bm: RawBookmark): string {
  return `${bm.sourceId}\0${bm.guid}`;
}

function sameFolderPath(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function hasBookmarkChanged(before: RawBookmark, after: RawBookmark): boolean {
  if (before.title !== after.title) return true;
  if (before.url !== after.url) return true;
  if (before.dateAdded !== after.dateAdded) return true;
  if ((before.dateLastUsed ?? 0) !== (after.dateLastUsed ?? 0)) return true;
  if (!sameFolderPath(before.folderPath, after.folderPath)) return true;
  return false;
}

function canonicalOf(
  url: string,
  normalizeOpts?: Partial<NormalizeOptions>,
): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  return normalizeUrl(trimmed, normalizeOpts) || trimmed;
}

/**
 * Computes an incremental diff between two bookmark snapshots matched by `sourceId + guid`.
 * Tracks added, removed, and modified bookmarks plus the deduplicated canonical URLs
 * affected in the unified library.
 */
export function diffSourceBookmarks(
  prev: readonly RawBookmark[],
  next: readonly RawBookmark[],
  normalizeOpts?: Partial<NormalizeOptions>,
): SyncDiffResult {
  const prevMap = new Map<string, RawBookmark>();
  for (const bm of prev) {
    prevMap.set(bookmarkKey(bm), bm);
  }

  const nextMap = new Map<string, RawBookmark>();
  const added: RawBookmark[] = [];
  const updated: UpdatedBookmark[] = [];
  let unchangedCount = 0;
  const affectedSet = new Set<string>();

  const recordAffected = (url: string) => {
    const canonical = canonicalOf(url, normalizeOpts);
    if (canonical) affectedSet.add(canonical);
  };

  for (const bm of next) {
    const key = bookmarkKey(bm);
    nextMap.set(key, bm);
    const before = prevMap.get(key);
    if (!before) {
      added.push(bm);
      recordAffected(bm.url);
    } else if (hasBookmarkChanged(before, bm)) {
      updated.push({ before, after: bm });
      recordAffected(before.url);
      recordAffected(bm.url);
    } else {
      unchangedCount += 1;
    }
  }

  const removed: RawBookmark[] = [];
  for (const bm of prev) {
    if (!nextMap.has(bookmarkKey(bm))) {
      removed.push(bm);
      recordAffected(bm.url);
    }
  }

  return {
    added,
    removed,
    updated,
    unchangedCount,
    affectedCanonicalUrls: Array.from(affectedSet),
  };
}

/**
 * Pure helper that retains only the newest `maxKeep` snapshots ordered by `createdAt` descending.
 */
export function pruneSnapshots<T extends { createdAt: number }>(
  snapshots: readonly T[],
  maxKeep: number,
): T[] {
  const limit = Math.floor(maxKeep);
  if (limit <= 0 || snapshots.length === 0) {
    return [];
  }

  return [...snapshots]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, limit);
}
