import { fnv1aHex } from "./hash";
import { hostOf, normalizeUrl } from "./normalize";
import type {
  HealthState,
  LibraryItem,
  NormalizeOptions,
  Occurrence,
  RawBookmark,
  Source,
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
 * Resolves whether a source should be shown in the library, honoring saved preferences first,
 * then an optional in-memory fallback map, defaulting to `true`.
 */
export function resolveSourceEnabled(
  sourceId: string,
  prefs: Readonly<Record<string, boolean>>,
  fallback?: ReadonlyMap<string, boolean>,
): boolean {
  if (Object.prototype.hasOwnProperty.call(prefs, sourceId)) {
    return prefs[sourceId]!;
  }
  return fallback?.get(sourceId) ?? true;
}

/**
 * Filters default backup export data to exclude disabled sources and metadata for items
 * that belong exclusively to disabled sources. Shared items and unrelated restored metadata are preserved.
 */
export function filterDefaultExportData(
  sources: readonly Source[],
  rawBookmarks: readonly RawBookmark[],
  userData: UserData,
  normalizeOpts?: Partial<NormalizeOptions>,
): {
  sources: Source[];
  userData: UserData;
} {
  const enabledIds = new Set(
    sources.filter((s) => s.enabled).map((s) => s.id),
  );
  const enabledSources = sources.filter((s) => s.enabled);

  const visibleItemIds = new Set<string>();
  const disabledItemIds = new Set<string>();
  for (const bm of rawBookmarks) {
    const trimmedUrl = bm.url.trim();
    if (!trimmedUrl) continue;
    const canonical = normalizeUrl(trimmedUrl, normalizeOpts) || trimmedUrl;
    const id = fnv1aHex(canonical);
    if (enabledIds.has(bm.sourceId)) {
      visibleItemIds.add(id);
    } else {
      disabledItemIds.add(id);
    }
  }

  const filteredUserData: UserData = {};
  for (const [id, meta] of Object.entries(userData)) {
    if (disabledItemIds.has(id) && !visibleItemIds.has(id)) {
      continue;
    }
    filteredUserData[id] = meta;
  }

  return {
    sources: enabledSources,
    userData: filteredUserData,
  };
}
