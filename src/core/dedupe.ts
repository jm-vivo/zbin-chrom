import { findDuplicates } from "./library";
import { DEFAULT_TRACKING_PARAMS } from "./normalize";
import type {
  LibraryItem,
  Occurrence,
  UserData,
  UserItemMeta,
} from "./types";

export type DiffReason =
  | "www"
  | "tracking"
  | "fragment"
  | "trailing-slash"
  | "query-order"
  | "title-diff"
  | "cross-source";

export interface DuplicateVariant {
  sourceId: string;
  guid: string;
  title: string;
  url: string;
  folderPath: string[];
  diffReasons: DiffReason[];
}

export interface DuplicateGroup {
  itemId: string;
  canonicalUrl: string;
  host: string;
  variants: DuplicateVariant[];
  recommendedTitle: string;
}

export interface MergePlan {
  userDataPatch: UserData;
  previousUserData: UserData;
  mergedCount: number;
  redundantOccurrences: number;
}

const TRACKING_SET = new Set<string>(
  DEFAULT_TRACKING_PARAMS.map((p) => p.toLowerCase()),
);

const PLACEHOLDER_TITLES = new Set<string>([
  "untitled",
  "new tab",
  "home",
  "homepage",
  "index",
  "loading",
  "loading...",
  "redirecting",
  "redirecting...",
  "404",
  "not found",
  "无标题",
  "新标签页",
  "加载中",
  "首页",
]);

const NOISY_SUFFIX_PATTERNS: readonly RegExp[] = [
  /\s*[-|–—]\s*(google chrome|microsoft edge|brave|arc|vivaldi|firefox|safari)\s*$/i,
  /\s*[-|–—]\s*(copy|old|backup|dup|duplicate|redirect)\s*$/i,
  /\s*\(\d+\)\s*$/,
  /\s*[-|–—]\s*(副本|旧|旧版|备份)\s*$/,
  /\s*[（(](副本|旧|旧版|备份)[)）]\s*$/,
  /\s*\[(old|copy|dup|旧)\]\s*$/i,
];

const UNREAD_PREFIX_PATTERN = /^(?:\(\d+\)|\[\d+\])\s+/;

function isTrackingParam(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith("utm_") || TRACKING_SET.has(lower);
}

function looksLikeRawUrl(title: string, host: string, canonicalUrl: string): boolean {
  const trimmed = title.trim();
  if (!trimmed) return true;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return true;
  const lower = trimmed.toLowerCase().replace(/^www\./, "").replace(/\/+$/, "");
  const canonNoScheme = canonicalUrl
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  if (lower === canonNoScheme) return true;
  if (host && lower === host.toLowerCase()) return true;
  return false;
}

function hasNoisySuffix(title: string): boolean {
  return NOISY_SUFFIX_PATTERNS.some((re) => re.test(title));
}

function stripNoise(title: string): string {
  let cleaned = title.trim().replace(UNREAD_PREFIX_PATTERN, "").trim();
  for (const re of NOISY_SUFFIX_PATTERNS) {
    cleaned = cleaned.replace(re, "").trim();
  }
  return cleaned || title.trim();
}

function pickRecommendedTitle(item: LibraryItem): string {
  const occurrences = item.occurrences;
  if (occurrences.length === 0) return item.title;

  const dates = occurrences.map((o) => o.dateAdded).filter((d) => d > 0);
  const minDate = dates.length > 0 ? Math.min(...dates) : 0;
  const maxDate = dates.length > 0 ? Math.max(...dates) : 0;
  const dateSpan = maxDate - minDate;

  const freqMap = new Map<string, number>();
  for (const occ of occurrences) {
    const t = occ.title.trim();
    if (!t) continue;
    freqMap.set(t, (freqMap.get(t) ?? 0) + 1);
  }

  let bestTitle = "";
  let bestScore = -Infinity;
  let bestDate = -1;
  let allNoisyOrPrefixed = true;

  for (const occ of occurrences) {
    const title = occ.title.trim();
    if (!title) continue;

    let score = 100;
    const isUrl = looksLikeRawUrl(title, item.host, item.canonicalUrl);
    const isPlaceholder = PLACEHOLDER_TITLES.has(title.toLowerCase());
    const noisySuffix = hasNoisySuffix(title);
    const unreadPrefix = UNREAD_PREFIX_PATTERN.test(title);

    if (!isUrl && !isPlaceholder && !noisySuffix && !unreadPrefix) {
      allNoisyOrPrefixed = false;
    }

    if (isUrl) score -= 80;
    if (isPlaceholder) score -= 60;
    if (noisySuffix) score -= 25;
    if (unreadPrefix) score -= 20;

    // Prefer clean descriptive length
    if (title.length >= 4 && title.length <= 80) {
      score += 15;
    } else if (title.length > 120) {
      score -= 10;
    } else if (title.length < 4) {
      score -= 10;
    }

    // Recency bonus (0..10): breaks ties in favor of the most recently added clean title
    if (occ.dateAdded > 0) {
      if (dateSpan > 0) {
        score += ((occ.dateAdded - minDate) / dateSpan) * 10;
      } else {
        score += 5;
      }
    }

    // Mild consensus bonus when multiple occurrences share a non-URL title
    const count = freqMap.get(title) ?? 1;
    if (!isUrl && count > 1) {
      score += Math.min(4, (count - 1) * 2);
    }

    if (
      score > bestScore ||
      (score === bestScore && occ.dateAdded > bestDate)
    ) {
      bestScore = score;
      bestTitle = title;
      bestDate = occ.dateAdded;
    }
  }

  if (!bestTitle) return item.title;

  // If every single variant has noisy markers/unread counts, offer the cleaned title
  if (allNoisyOrPrefixed && !looksLikeRawUrl(bestTitle, item.host, item.canonicalUrl)) {
    return stripNoise(bestTitle);
  }

  return bestTitle;
}

function hasTrailingSlashInRawUrl(rawUrl: string): boolean {
  const withoutFragment = rawUrl.split("#")[0] ?? rawUrl;
  const withoutQuery = withoutFragment.split("?")[0] ?? withoutFragment;
  const schemeEnd = withoutQuery.indexOf("://");
  if (schemeEnd === -1) return false;
  const afterScheme = withoutQuery.slice(schemeEnd + 3);
  const firstSlash = afterScheme.indexOf("/");
  if (firstSlash === -1) return false;
  return afterScheme.endsWith("/");
}

function computeUrlDiffReasons(
  occ: Occurrence,
  canonicalUrl: string,
): DiffReason[] {
  const reasons: DiffReason[] = [];
  let parsed: URL;
  try {
    parsed = new URL(occ.url.trim());
  } catch {
    return reasons;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return reasons;
  }

  let canonicalHost = "";
  try {
    canonicalHost = new URL(canonicalUrl).hostname.toLowerCase();
  } catch {
    // ignore
  }

  const hostLower = parsed.hostname.toLowerCase();
  if (hostLower.startsWith("www.") && !canonicalHost.startsWith("www.")) {
    reasons.push("www");
  }

  let hasTracking = false;
  const nonTracking: [string, string][] = [];
  parsed.searchParams.forEach((value, key) => {
    if (isTrackingParam(key)) {
      hasTracking = true;
    } else {
      nonTracking.push([key, value]);
    }
  });

  if (hasTracking) {
    reasons.push("tracking");
  }

  if (parsed.hash.length > 0 || occ.url.includes("#")) {
    reasons.push("fragment");
  }

  if (hasTrailingSlashInRawUrl(occ.url.trim()) && !hasTrailingSlashInRawUrl(canonicalUrl)) {
    reasons.push("trailing-slash");
  }

  if (nonTracking.length >= 2) {
    let isSorted = true;
    for (let i = 1; i < nonTracking.length; i += 1) {
      const prev = nonTracking[i - 1]!;
      const curr = nonTracking[i]!;
      if (prev[0] > curr[0] || (prev[0] === curr[0] && prev[1] > curr[1])) {
        isSorted = false;
        break;
      }
    }
    if (!isSorted) {
      reasons.push("query-order");
    }
  }

  return reasons;
}

/**
 * Analyzes duplicate library items into structured `DuplicateGroup` records
 * with per-variant diff diagnostics and a smart `recommendedTitle`.
 */
export function analyzeDuplicates(
  items: readonly LibraryItem[],
): DuplicateGroup[] {
  const duplicates = findDuplicates(items);
  const groups: DuplicateGroup[] = [];

  for (const item of duplicates) {
    const recommendedTitle = pickRecommendedTitle(item);
    const distinctSources = new Set(item.occurrences.map((o) => o.sourceId));
    const isCrossSource = distinctSources.size >= 2;
    const distinctTitles = new Set(
      item.occurrences.map((o) => o.title.trim()).filter((t) => t.length > 0),
    );
    const hasTitleDiff = distinctTitles.size >= 2;

    const variants: DuplicateVariant[] = item.occurrences.map((occ) => {
      const diffReasons = computeUrlDiffReasons(occ, item.canonicalUrl);
      if (hasTitleDiff && occ.title.trim() !== recommendedTitle) {
        diffReasons.push("title-diff");
      }
      if (isCrossSource) {
        diffReasons.push("cross-source");
      }
      return {
        sourceId: occ.sourceId,
        guid: occ.guid,
        title: occ.title,
        url: occ.url,
        folderPath: [...occ.folderPath],
        diffReasons,
      };
    });

    groups.push({
      itemId: item.id,
      canonicalUrl: item.canonicalUrl,
      host: item.host,
      variants,
      recommendedTitle,
    });
  }

  groups.sort(
    (a, b) =>
      b.variants.length - a.variants.length ||
      a.canonicalUrl.localeCompare(b.canonicalUrl),
  );

  return groups;
}

function cloneMeta(meta: UserItemMeta): UserItemMeta {
  return {
    ...meta,
    ...(meta.tags ? { tags: [...meta.tags] } : {}),
  };
}

/**
 * Builds a non-destructive merge plan that overrides duplicate group titles via `UserData`
 * while capturing `previousUserData` for clean undo/revert.
 */
export function buildMergePlan(
  groups: readonly DuplicateGroup[],
  choices?: Record<string, string>,
  currentUserData: UserData = {},
): MergePlan {
  const userDataPatch: UserData = {};
  const previousUserData: UserData = {};
  let mergedCount = 0;
  let redundantOccurrences = 0;

  for (const group of groups) {
    const customChoice = choices?.[group.itemId]?.trim();
    const chosenTitle = customChoice || group.recommendedTitle;
    const existing = currentUserData[group.itemId];

    if (existing) {
      previousUserData[group.itemId] = cloneMeta(existing);
    }

    userDataPatch[group.itemId] = {
      ...(existing ? cloneMeta(existing) : {}),
      title: chosenTitle,
    };

    mergedCount += 1;
    redundantOccurrences += Math.max(0, group.variants.length - 1);
  }

  return {
    userDataPatch,
    previousUserData,
    mergedCount,
    redundantOccurrences,
  };
}

/**
 * Applies a `MergePlan` onto `UserData` without mutating the input.
 */
export function applyMergePlan(base: UserData, plan: MergePlan): UserData {
  const next: UserData = {};
  for (const [id, meta] of Object.entries(base)) {
    next[id] = cloneMeta(meta);
  }
  for (const [id, patch] of Object.entries(plan.userDataPatch)) {
    next[id] = {
      ...(next[id] ?? {}),
      ...cloneMeta(patch),
    };
  }
  return next;
}

/**
 * Reverts a previously applied `MergePlan` back to its captured previous state.
 */
export function revertMergePlan(current: UserData, plan: MergePlan): UserData {
  const next: UserData = {};
  for (const [id, meta] of Object.entries(current)) {
    next[id] = cloneMeta(meta);
  }
  for (const id of Object.keys(plan.userDataPatch)) {
    const prev = plan.previousUserData[id];
    if (prev) {
      next[id] = cloneMeta(prev);
    } else if (next[id]) {
      const rest = { ...next[id] };
      delete rest.title;
      if (Object.keys(rest).length === 0) {
        delete next[id];
      } else {
        next[id] = rest;
      }
    }
  }
  return next;
}
