import { fnv1aHex } from "./hash";
import { hostOf, normalizeUrl } from "./normalize";
import type {
  HealthState,
  LibraryItem,
  NormalizeOptions,
  Occurrence,
  RawBookmark,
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
