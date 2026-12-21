import { fnv1aHex } from "./hash";
import { hostOf, normalizeUrl } from "./normalize";
import type {
  HealthState,
  LibraryCountSummary,
  LibraryItem,
  NormalizeOptions,
  Occurrence,
  RawBookmark,
  Source,
  SourceCountBreakdown,
  UserData,
} from "./types";

interface GroupBucket {
  id: string;
  canonicalUrl: string;
  url: string;
  title: string;
  latestTitleTime: number;
  occurrences: Occurrence[];
  seenKeys: Set<string>;
  dateAdded: number;
  dateLastUsed?: number;
}

/**
 * Merges raw bookmarks across sources into canonical LibraryItem entries
 * and overlays locally persisted UserData (tags, notes, stars, custom titles).
 */
export function buildLibrary(
  raw: readonly RawBookmark[],
  userData: UserData = {},
  normalizeOpts?: Partial<NormalizeOptions>,
  healthByCanonicalUrl: Record<string, HealthState> = {},
): LibraryItem[] {
  const buckets = new Map<string, GroupBucket>();

  for (const bm of raw) {
    const trimmedUrl = bm.url.trim();
    if (!trimmedUrl) continue;
    const canonical = normalizeUrl(trimmedUrl, normalizeOpts) || trimmedUrl;
    const id = fnv1aHex(canonical);
    const title = bm.title.trim();
    const occKey = `${bm.sourceId}\0${bm.guid}`;

    let bucket = buckets.get(canonical);
    if (!bucket) {
      bucket = {
        id,
        canonicalUrl: canonical,
        url: trimmedUrl,
        title: title || canonical,
        latestTitleTime: title ? bm.dateAdded : -1,
        occurrences: [],
        seenKeys: new Set<string>(),
        dateAdded: bm.dateAdded,
        dateLastUsed: bm.dateLastUsed,
      };
      buckets.set(canonical, bucket);
    }

    if (!bucket.seenKeys.has(occKey)) {
      bucket.seenKeys.add(occKey);
      bucket.occurrences.push({
        sourceId: bm.sourceId,
        guid: bm.guid,
        folderPath: [...bm.folderPath],
        title: title || canonical,
        url: trimmedUrl,
        dateAdded: bm.dateAdded,
        dateLastUsed: bm.dateLastUsed,
      });
    }

    // Earliest positive dateAdded across all occurrences
    if (
      bm.dateAdded > 0 &&
      (bucket.dateAdded <= 0 || bm.dateAdded < bucket.dateAdded)
    ) {
      bucket.dateAdded = bm.dateAdded;
    }

    // Latest positive dateLastUsed across all occurrences
    if (
      bm.dateLastUsed &&
      bm.dateLastUsed > 0 &&
      (!bucket.dateLastUsed || bm.dateLastUsed > bucket.dateLastUsed)
    ) {
      bucket.dateLastUsed = bm.dateLastUsed;
    }

    // Prefer newest non-empty title; prefer cleaner/shorter URL when newer
    if (title && bm.dateAdded >= bucket.latestTitleTime) {
      bucket.title = title;
      bucket.latestTitleTime = bm.dateAdded;
      bucket.url = trimmedUrl;
    }
  }

  const items: LibraryItem[] = [];
  for (const bucket of buckets.values()) {
    const meta = userData[bucket.id];
    if (meta?.hidden) continue;

    const preferredTitle =
      meta?.title && meta.title.trim() ? meta.title.trim() : bucket.title;
    const tags = meta?.tags
      ? Array.from(
          new Set(meta.tags.map((t) => t.trim()).filter((t) => t.length > 0)),
        )
      : [];
    const note = meta?.note?.trim() ? meta.note.trim() : undefined;
    const starred = Boolean(meta?.starred);
    const health = healthByCanonicalUrl[bucket.canonicalUrl];

    items.push({
      id: bucket.id,
      url: bucket.url,
      canonicalUrl: bucket.canonicalUrl,
      title: preferredTitle,
      host: hostOf(bucket.canonicalUrl),
      occurrences: bucket.occurrences,
      tags,
      note,
      starred,
      dateAdded: bucket.dateAdded,
      dateLastUsed: bucket.dateLastUsed,
      health,
    });
  }

  items.sort((a, b) => b.dateAdded - a.dateAdded || a.title.localeCompare(b.title));
  return items;
}

/**
 * Returns items appearing in multiple places (occurrences >= 2) or having URL variants under one canonical URL.
 */
export function findDuplicates(items: readonly LibraryItem[]): LibraryItem[] {
  return items.filter((item) => {
    if (item.occurrences.length >= 2) return true;
    const rawUrls = new Set(item.occurrences.map((o) => o.url));
    return rawUrls.size >= 2;
  });
}

/**
 * Computes exact per-source count breakdowns (`rawCount`, `dedupReducedCount`,
 * `hiddenCount`, `visibleCount`) aligned to the same received batch, plus
 * whole-library cross-source deduplication totals.
 *
 * Disabled sources preserve their last received `rawCount` (and within-source
 * dedup/hidden breakdown) while contributing `0` to `visibleCount` until re-enabled.
 */
export function summarizeLibraryCounts(
  sources: readonly Source[],
  raw: readonly RawBookmark[],
  userData: UserData = {},
  normalizeOpts?: Partial<NormalizeOptions>,
): LibraryCountSummary {
  const rawBySource = new Map<string, RawBookmark[]>();
  for (const bm of raw) {
    if (!bm.url.trim()) continue;
    let list = rawBySource.get(bm.sourceId);
    if (!list) {
      list = [];
      rawBySource.set(bm.sourceId, list);
    }
    list.push(bm);
  }

  const bySource: Record<string, SourceCountBreakdown> = {};
  const visibleSourceCountByCanonical = new Map<string, number>();

  let totalRawCount = 0;
  let enabledRawCount = 0;
  let sourceVisibleSum = 0;
  let disabledSourceCount = 0;

  for (const src of sources) {
    const sourceRaw = rawBySource.get(src.id) ?? [];
    const canonicalSet = new Set<string>();

    for (const bm of sourceRaw) {
      const trimmedUrl = bm.url.trim();
      if (!trimmedUrl) continue;
      const canonical = normalizeUrl(trimmedUrl, normalizeOpts) || trimmedUrl;
      canonicalSet.add(canonical);
    }

    const fallbackRawCount =
      !src.enabled &&
      sourceRaw.length === 0 &&
      typeof src.lastRawCount === "number" &&
      src.lastRawCount > 0
        ? src.lastRawCount
        : 0;
    const rawCount = sourceRaw.length > 0 ? sourceRaw.length : fallbackRawCount;
    const uniqueCount = canonicalSet.size;
    const dedupReducedCount =
      sourceRaw.length > 0 ? Math.max(0, rawCount - uniqueCount) : 0;

    let hiddenCount = 0;
    for (const canonical of canonicalSet) {
      const id = fnv1aHex(canonical);
      if (userData[id]?.hidden) {
        hiddenCount += 1;
      } else if (src.enabled) {
        visibleSourceCountByCanonical.set(
          canonical,
          (visibleSourceCountByCanonical.get(canonical) ?? 0) + 1,
        );
      }
    }

    const enabledVisibleCount = Math.max(0, uniqueCount - hiddenCount);
    const visibleCount = src.enabled ? enabledVisibleCount : 0;

    bySource[src.id] = {
      sourceId: src.id,
      enabled: src.enabled,
      batchSyncedAt: src.lastSyncedAt,
      rawCount,
      uniqueCount,
      dedupReducedCount,
      hiddenCount,
      enabledVisibleCount,
      visibleCount,
    };

    totalRawCount += rawCount;
    if (src.enabled) {
      enabledRawCount += rawCount;
    } else {
      disabledSourceCount += 1;
    }
    sourceVisibleSum += visibleCount;
  }

  const libraryVisibleCount = visibleSourceCountByCanonical.size;
  let sharedVisibleItemCount = 0;
  for (const count of visibleSourceCountByCanonical.values()) {
    if (count >= 2) sharedVisibleItemCount += 1;
  }
  const crossSourceDedupReducedCount = Math.max(
    0,
    sourceVisibleSum - libraryVisibleCount,
  );

  return {
    bySource,
    totalRawCount,
    enabledRawCount,
    sourceVisibleSum,
    libraryVisibleCount,
    crossSourceDedupReducedCount,
    sharedVisibleItemCount,
    disabledSourceCount,
  };
}
