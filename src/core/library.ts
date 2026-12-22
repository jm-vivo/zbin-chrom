import { isPlaceholderAiSummary, isPlaceholderAiTitle } from "./ai-title";
import { fnv1aHex } from "./hash";
import { hostOf, normalizeUrl } from "./normalize";

const LEGACY_AI_SUMMARY_RE = /^\[AI\s*摘要\]\s*/i;

function splitLegacyNote(note: string | undefined): {
  legacySummary?: string;
  pureNote?: string;
} {
  if (!note) return {};
  let legacySummary: string | undefined;
  const userLines: string[] = [];
  for (const rawLine of note.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (LEGACY_AI_SUMMARY_RE.test(trimmed)) {
      if (!legacySummary) {
        const extracted = trimmed.replace(LEGACY_AI_SUMMARY_RE, "").trim();
        if (extracted && !isPlaceholderAiSummary(extracted)) legacySummary = extracted;
      }
      continue;
    }
    userLines.push(rawLine);
  }
  const pureNote = userLines.join("\n").trim();
  return {
    ...(legacySummary ? { legacySummary } : {}),
    ...(pureNote ? { pureNote } : {}),
  };
}

function deriveDisplayTitleFromSummary(
  summary: string | undefined,
  author: string,
  rawTitle: string,
): string | undefined {
  if (!summary || !rawTitle.startsWith(`@${author} · `)) return undefined;
  const trimmed = summary.trim();
  if (!trimmed || !/[\u3400-\u9fff]/.test(trimmed) || isPlaceholderAiTitle(trimmed)) {
    return undefined;
  }
  const chars = Array.from(trimmed);
  if (chars.length > 36) return undefined;
  return trimmed;
}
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
  XPost,
} from "./types";

interface GroupBucket {
  xPost?: XPost;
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

export interface LibraryPartition {
  visible: LibraryItem[];
  hidden: LibraryItem[];
}

export function canonicalBookmarkId(
  url: string,
  normalizeOpts?: Partial<NormalizeOptions>,
): string | null {
  const trimmedUrl = url.trim();
  if (!trimmedUrl) return null;
  const canonical = normalizeUrl(trimmedUrl, normalizeOpts) || trimmedUrl;
  return fnv1aHex(canonical);
}

export function collectCanonicalBookmarkIds(
  raw: readonly RawBookmark[],
  normalizeOpts?: Partial<NormalizeOptions>,
): Set<string> {
  const ids = new Set<string>();
  for (const bm of raw) {
    const id = canonicalBookmarkId(bm.url, normalizeOpts);
    if (id) ids.add(id);
  }
  return ids;
}

/**
 * Merges raw bookmarks across sources into canonical LibraryItem entries,
 * overlays locally persisted UserData (tags, notes, stars, custom titles),
 * and partitions them into visible and hidden lists in a single pass.
 */
export function partitionLibrary(
  raw: readonly RawBookmark[],
  userData: UserData = {},
  normalizeOpts?: Partial<NormalizeOptions>,
  healthByCanonicalUrl: Record<string, HealthState> = {},
  preferredSource?: string | null,
): LibraryPartition {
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

    // A browser bookmark of the same URL may have a newer title but no post body.
    if (bm.xPost && (!bucket.xPost || bm.xPost.text.length > bucket.xPost.text.length)) {
      bucket.xPost = bm.xPost;
    }

    if (!bucket.seenKeys.has(occKey)) {
      bucket.seenKeys.add(occKey);
      bucket.occurrences.push({
        xPost: bm.xPost,
        sourceId: bm.sourceId,
        guid: bm.guid,
        folderPath: [...bm.folderPath],
        title: title || canonical,
        url: trimmedUrl,
        dateAdded: bm.dateAdded,
        dateLastUsed: bm.dateLastUsed,
      });
    }

    if (
      bm.dateAdded > 0 &&
      (bucket.dateAdded <= 0 || bm.dateAdded < bucket.dateAdded)
    ) {
      bucket.dateAdded = bm.dateAdded;
    }

    if (
      bm.dateLastUsed &&
      bm.dateLastUsed > 0 &&
      (!bucket.dateLastUsed || bm.dateLastUsed > bucket.dateLastUsed)
    ) {
      bucket.dateLastUsed = bm.dateLastUsed;
    }

    if (title && bm.dateAdded >= bucket.latestTitleTime) {
      bucket.title = title;
      bucket.latestTitleTime = bm.dateAdded;
      bucket.url = trimmedUrl;
    }
  }

  const visible: LibraryItem[] = [];
  const hidden: LibraryItem[] = [];
  for (const bucket of buckets.values()) {
    const meta = userData[bucket.id];
    const isHidden = Boolean(meta?.hidden);

    const occurrence = bucket.xPost && preferredSource
      ? bucket.occurrences.find(o => o.sourceId === preferredSource && o.xPost)
      : undefined;
    const post = occurrence?.xPost ?? bucket.xPost;
    const postHash = post && fnv1aHex(post.text);
    const { legacySummary, pureNote } = splitLegacyNote(meta?.note);
    const hasExplicitXSummary = Boolean(
      postHash && meta?.xSummaries && Object.prototype.hasOwnProperty.call(meta.xSummaries, postHash),
    );
    const aiSummary = post
      ? (hasExplicitXSummary
          ? (meta?.xSummaries?.[postHash!]?.trim() || undefined)
          : (legacySummary || undefined))
      : (meta?.summary !== undefined
          ? (meta.summary.trim() || undefined)
          : (legacySummary || undefined));
    const rawTitle = occurrence?.title || bucket.title;
    const explicitXTitle = postHash && meta?.xTitles?.[postHash]?.trim();
    const titleResetByUser = Boolean(
      postHash && meta?.xManualTitleHashes?.includes(postHash) && !explicitXTitle,
    );
    const summaryTitleFallback =
      post && !titleResetByUser
        ? deriveDisplayTitleFromSummary(aiSummary, post.author, rawTitle)
        : undefined;
    const preferredTitle =
      explicitXTitle ||
      meta?.title?.trim() ||
      summaryTitleFallback ||
      rawTitle;
    const tags = meta?.tags
      ? Array.from(
          new Set(meta.tags.map((t) => t.trim()).filter((t) => t.length > 0)),
        )
      : [];
    const note = pureNote;
    const starred = Boolean(meta?.starred);
    const health = healthByCanonicalUrl[bucket.canonicalUrl];

    const item: LibraryItem = {
      id: bucket.id,
      xPost: post,
      translation: postHash && meta?.xTranslations?.[postHash],
      url: bucket.url,
      canonicalUrl: bucket.canonicalUrl,
      title: preferredTitle,
      host: hostOf(bucket.canonicalUrl),
      occurrences: bucket.occurrences,
      tags,
      ...(aiSummary ? { aiSummary } : {}),
      note,
      starred,
      ...(isHidden ? { hidden: true } : {}),
      dateAdded: bucket.dateAdded,
      dateLastUsed: bucket.dateLastUsed,
      health,
    };
    if (isHidden) hidden.push(item);
    else visible.push(item);
  }

  const byDateDesc = (a: LibraryItem, b: LibraryItem) =>
    b.dateAdded - a.dateAdded || a.title.localeCompare(b.title);
  visible.sort(byDateDesc);
  hidden.sort(byDateDesc);
  return { visible, hidden };
}

export function buildLibrary(
  raw: readonly RawBookmark[],
  userData: UserData = {},
  normalizeOpts?: Partial<NormalizeOptions>,
  healthByCanonicalUrl: Record<string, HealthState> = {},
  preferredSource?: string | null,
): LibraryItem[] {
  return partitionLibrary(raw, userData, normalizeOpts, healthByCanonicalUrl, preferredSource).visible;
}

export function buildHiddenLibrary(
  raw: readonly RawBookmark[],
  userData: UserData = {},
  normalizeOpts?: Partial<NormalizeOptions>,
  healthByCanonicalUrl: Record<string, HealthState> = {},
  preferredSource?: string | null,
): LibraryItem[] {
  return partitionLibrary(raw, userData, normalizeOpts, healthByCanonicalUrl, preferredSource).hidden;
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

export interface OccurrenceRef {
  sourceId: string;
  guid: string;
}

export interface ResolveOccurrenceOptions {
  /** Preferred or explicit source ID (e.g. active source filter or explicit open target). */
  sourceId?: string | null;
  /** Optional list of allowed source IDs (e.g. narrowed by `in:` search syntax). */
  allowedSourceIds?: readonly string[] | null;
  /** Explicit original occurrence record chosen by the user. */
  occurrence?: OccurrenceRef | null;
  /** Fallback source ID used when `sourceId` has no saved occurrence on this item. */
  fallbackSourceId?: string | null;
  /** Fallback occurrence used when `sourceId` has no saved occurrence on this item. */
  fallbackOccurrence?: OccurrenceRef | null;
  /** Optional lowercase search terms used to prefer matching URL/fragment variants within scope. */
  queryTerms?: readonly string[] | null;
}

export interface ResolvedOccurrence {
  occurrence?: Occurrence;
  /** Verbatim original URL to display, open, copy, or export. */
  url: string;
  /** Source ID associated with the resolved occurrence, if any. */
  sourceId?: string;
  /** Distinct-URL occurrence variants within the active scope, ordered by recency. */
  variants: Occurrence[];
  /** True when the active scope contains 2+ occurrences with distinct raw URLs (e.g. different #fragments). */
  hasMultipleVariants: boolean;
}

export interface ExportEntry {
  item: LibraryItem;
  occurrence?: Occurrence;
  url: string;
  title: string;
  folderPath: string[];
  dateAdded: number;
  tags: string[];
}

export interface ResolveExportOptions {
  sourceId?: string | null;
  /**
   * When true, emits one export entry per distinct raw URL variant in scope.
   * Defaults to true when `sourceId` is specified (so multi-anchor bookmarks in one source are preserved),
   * and false for whole-library deduplicated export.
   */
  preserveDistinctUrls?: boolean;
}

/**
 * Stable composite key identifying a single saved occurrence within a LibraryItem.
 */
export function occurrenceKey(occ: OccurrenceRef): string {
  return `${occ.sourceId}\0${occ.guid}`;
}

/**
 * Ranks occurrences by most recent activity (`dateLastUsed ?? dateAdded`), then newest `dateAdded`.
 */
export function compareOccurrences(a: Occurrence, b: Occurrence): number {
  const recencyDiff =
    (b.dateLastUsed ?? b.dateAdded) - (a.dateLastUsed ?? a.dateAdded);
  if (recencyDiff !== 0) return recencyDiff;
  return b.dateAdded - a.dateAdded;
}

/**
 * Extracts a non-empty `#fragment` from a URL (including the leading `#`), or null if none.
 */
export function extractUrlFragment(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.hash.length > 1 ? parsed.hash : null;
  } catch {
    const hashIdx = trimmed.indexOf("#");
    return hashIdx !== -1 && hashIdx < trimmed.length - 1
      ? trimmed.slice(hashIdx)
      : null;
  }
}

function scoreOccurrenceQueryMatch(
  occ: Occurrence,
  queryTerms: readonly string[] | null | undefined,
): number {
  if (!queryTerms || queryTerms.length === 0) return 0;
  const urlLower = occ.url.toLowerCase();
  const fragmentLower = (extractUrlFragment(occ.url) ?? "").toLowerCase();
  const titleLower = occ.title.toLowerCase();
  let score = 0;
  for (const raw of queryTerms) {
    const term = raw.trim().toLowerCase();
    if (!term) continue;
    if (fragmentLower && fragmentLower.includes(term)) {
      score += 3;
    } else if (urlLower.includes(term)) {
      score += 2;
    } else if (titleLower.includes(term)) {
      score += 1;
    }
  }
  return score;
}

function dedupeVariants(
  candidates: readonly Occurrence[],
  singleSourceScope: boolean,
  queryTerms?: readonly string[] | null,
): { variants: Occurrence[]; hasMultipleVariants: boolean } {
  const hasTerms = Boolean(queryTerms && queryTerms.length > 0);
  const sorted = [...candidates].sort((a, b) => {
    if (hasTerms) {
      const scoreDiff =
        scoreOccurrenceQueryMatch(b, queryTerms) -
        scoreOccurrenceQueryMatch(a, queryTerms);
      if (scoreDiff !== 0) return scoreDiff;
    }
    return compareOccurrences(a, b);
  });
  const distinctUrls = new Set(sorted.map((o) => o.url));
  const hasMultipleVariants = distinctUrls.size >= 2;

  const seen = new Set<string>();
  const variants: Occurrence[] = [];
  for (const occ of sorted) {
    // When multiple distinct URLs exist across sources, keep one representative per (sourceId, url)
    // so the user can choose both source and exact URL; within a single source or single URL, dedupe by url.
    const key =
      !singleSourceScope && hasMultipleVariants
        ? `${occ.sourceId}\0${occ.url}`
        : occ.url;
    if (seen.has(key)) continue;
    seen.add(key);
    variants.push(occ);
  }

  return { variants, hasMultipleVariants };
}

function findMatchingOccurrence(
  occurrences: readonly Occurrence[],
  ref: OccurrenceRef | null | undefined,
): Occurrence | undefined {
  if (!ref) return undefined;
  return occurrences.find(
    (occ) => occ.sourceId === ref.sourceId && occ.guid === ref.guid,
  );
}

/**
 * Pure resolver that determines which original saved occurrence and verbatim URL
 * should be used for a LibraryItem when displaying, opening, copying, or exporting.
 *
 * Resolution priority:
 * 1. Explicit `occurrence` (`sourceId` + `guid`) when valid for the active scope
 * 2. Occurrences matching `sourceId`
 * 3. Occurrences matching `allowedSourceIds` (e.g. `in:` query filters)
 * 4. `fallbackOccurrence` / `fallbackSourceId` (when `sourceId` has no saved copy)
 * 5. Most relevant (query-matched) / most recently used/added occurrence across the item
 * 6. Fallback to `item.url` if `item.occurrences` is empty
 */
export function resolveItemOccurrence(
  item: LibraryItem,
  options: ResolveOccurrenceOptions = {},
): ResolvedOccurrence {
  const all = item.occurrences;
  if (all.length === 0) {
    return {
      occurrence: undefined,
      url: item.url,
      sourceId: options.sourceId ?? undefined,
      variants: [],
      hasMultipleVariants: false,
    };
  }

  const requestedSourceId = options.sourceId ?? null;
  const allowedSet =
    options.allowedSourceIds && options.allowedSourceIds.length > 0
      ? new Set(options.allowedSourceIds)
      : null;

  const sourceMatches = requestedSourceId
    ? all.filter((occ) => occ.sourceId === requestedSourceId)
    : [];
  const allowedMatches = allowedSet
    ? all.filter((occ) => allowedSet.has(occ.sourceId))
    : [];
  const fallbackSourceMatches =
    options.fallbackSourceId && options.fallbackSourceId !== requestedSourceId
      ? all.filter((occ) => occ.sourceId === options.fallbackSourceId)
      : [];

  let scoped: Occurrence[];
  let singleSourceScope = false;

  if (sourceMatches.length > 0) {
    scoped = sourceMatches;
    singleSourceScope = true;
  } else if (allowedMatches.length > 0) {
    scoped = allowedMatches;
    singleSourceScope = new Set(allowedMatches.map((o) => o.sourceId)).size === 1;
  } else if (fallbackSourceMatches.length > 0) {
    scoped = fallbackSourceMatches;
    singleSourceScope = true;
  } else {
    scoped = [...all];
    singleSourceScope = new Set(all.map((o) => o.sourceId)).size === 1;
  }

  const { variants, hasMultipleVariants } = dedupeVariants(
    scoped,
    singleSourceScope,
    options.queryTerms,
  );

  // Explicit occurrence wins verbatim when it matches the active scope (or when the requested source has no copy)
  const explicit = findMatchingOccurrence(all, options.occurrence);
  if (explicit) {
    const inRequestedSource =
      !requestedSourceId ||
      sourceMatches.length === 0 ||
      explicit.sourceId === requestedSourceId;
    const inAllowedSources =
      !allowedSet ||
      requestedSourceId !== null ||
      allowedMatches.length === 0 ||
      allowedSet.has(explicit.sourceId);

    if (inRequestedSource && inAllowedSources) {
      return {
        occurrence: explicit,
        url: explicit.url,
        sourceId: explicit.sourceId,
        variants,
        hasMultipleVariants,
      };
    }
  }

  // If the requested source had no saved copy, prefer an explicit fallback occurrence before recency
  if (sourceMatches.length === 0 && options.fallbackOccurrence) {
    const fallbackOcc =
      findMatchingOccurrence(scoped, options.fallbackOccurrence) ??
      findMatchingOccurrence(all, options.fallbackOccurrence);
    if (fallbackOcc) {
      return {
        occurrence: fallbackOcc,
        url: fallbackOcc.url,
        sourceId: fallbackOcc.sourceId,
        variants,
        hasMultipleVariants,
      };
    }
  }

  const chosen = variants[0] ?? [...scoped].sort(compareOccurrences)[0]!;
  return {
    occurrence: chosen,
    url: chosen.url,
    sourceId: chosen.sourceId,
    variants,
    hasMultipleVariants,
  };
}

/**
 * Resolves export entries for HTML / bookmark export using the shared original-URL rules.
 * When `sourceId` is specified, only items present in that source are exported, using that source's
 * verbatim URLs and folder paths (preserving multiple distinct-URL occurrences such as different anchors).
 */
export function resolveExportEntries(
  items: readonly LibraryItem[],
  options: ResolveExportOptions = {},
): ExportEntry[] {
  const sourceId = options.sourceId ?? null;
  const preserveDistinct =
    options.preserveDistinctUrls ?? Boolean(sourceId);
  const entries: ExportEntry[] = [];

  for (const item of items) {
    if (sourceId) {
      const matched = item.occurrences.filter((o) => o.sourceId === sourceId);
      if (matched.length === 0) continue;

      const { variants } = dedupeVariants(matched, true);
      if (preserveDistinct && variants.length > 1) {
        for (const occ of variants) {
          entries.push({
            item,
            occurrence: occ,
            url: occ.url,
            title: occ.title || item.title,
            folderPath: occ.folderPath,
            dateAdded: occ.dateAdded > 0 ? occ.dateAdded : item.dateAdded,
            tags: item.tags,
          });
        }
      } else {
        const occ = variants[0]!;
        entries.push({
          item,
          occurrence: occ,
          url: occ.url,
          title: item.title,
          folderPath: occ.folderPath,
          dateAdded: occ.dateAdded > 0 ? occ.dateAdded : item.dateAdded,
          tags: item.tags,
        });
      }
      continue;
    }

    const resolved = resolveItemOccurrence(item);
    if (preserveDistinct && resolved.variants.length > 1) {
      for (const occ of resolved.variants) {
        entries.push({
          item,
          occurrence: occ,
          url: occ.url,
          title: occ.title || item.title,
          folderPath: occ.folderPath,
          dateAdded: occ.dateAdded > 0 ? occ.dateAdded : item.dateAdded,
          tags: item.tags,
        });
      }
    } else {
      const occ = resolved.occurrence;
      entries.push({
        item,
        occurrence: occ,
        url: resolved.url,
        title: item.title,
        folderPath: occ?.folderPath ?? [],
        dateAdded: item.dateAdded,
        tags: item.tags,
      });
    }
  }

  return entries;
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
