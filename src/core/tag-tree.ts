import { t } from "nsh/i18n";
import { toPinyinInitials } from "./pinyin";
import {
  resolveTagTone,
  TAG_TONE_LABELS,
  type TagTone,
} from "./tag-tone";
import type { LibraryItem, UserData } from "./types";

export type TagTreeSortMode = "count" | "name";
export type TagGroupKind = "category" | "domain";

export interface ParsedTagPath {
  /** Normalized full tag without leading `#` or outer whitespace. */
  raw: string;
  /** First-level segment (`AI` for `AI/Agent`, `dev` for `dev`). */
  primary: string;
  /** Case-folded primary key. */
  primaryLower: string;
  /** Second-level segment (`Agent` for `AI/Agent`, `B/C` for `A/B/C`, `null` for flat tags). */
  secondary: string | null;
  /** Whether the tag explicitly encodes a 2-level (`一级/二级`) hierarchy via `/`. */
  isHierarchical: boolean;
}

export interface TagSampleBookmark {
  id: string;
  title: string;
  host: string;
}

export interface TagTreeChild {
  /** Exact full tag stored on bookmarks (e.g. `AI/应用构建` or `ChatGPT`). */
  fullTag: string;
  /** Short display label inside its parent directory (e.g. `应用构建`, `综合（直接标签）`, or `ChatGPT`). */
  label: string;
  /** Whether this node represents bookmarks tagged directly with the 1st-level name itself (e.g. `#AI` inside `AI`). */
  isDirect: boolean;
  /** Number of bookmarks carrying this exact tag. */
  count: number;
  /** Percentage of total library bookmarks (clamped 4..100 for bar visualization). */
  pct: number;
  /** Semantic color tone matching `theme.json`. */
  tone: TagTone;
  /** Up to 3 sample bookmarks for quick preview. */
  samples: TagSampleBookmark[];
}

export interface TagTreeGroup {
  /** Stable unique key: `cat:<primaryLower>` for explicit categories, `tone:<tone>` for flat-tag domain groups. */
  id: string;
  /** `"category"` = explicit `一级/二级` directory; `"domain"` = flat tags auto-grouped by semantic domain. */
  kind: TagGroupKind;
  /** Display name of the 1st-level directory (e.g. `AI`, `开发`, or `AI · 智能`). */
  label: string;
  /** Underlying filter key: exact primary display name for `"category"`, or `TagTone` for `"domain"`. */
  filterKey: string;
  /** Semantic color tone of the 1st-level directory. */
  tone: TagTone;
  /** Deduplicated count of unique bookmarks belonging to any child tag under this 1st-level directory. */
  bookmarkCount: number;
  /** Number of 2nd-level child tags under this directory. */
  tagCount: number;
  /** Sorted 2nd-level child nodes. */
  children: TagTreeChild[];
}

export interface TagTree {
  /** Explicit 1st-level directories parsed from `一级/二级` tags (plus matching flat `#一级` tags). */
  categories: TagTreeGroup[];
  /** Remaining standalone flat tags cleanly grouped by semantic domain so nothing is left unsorted. */
  domainGroups: TagTreeGroup[];
  /** Combined ordered list: `categories` followed by `domainGroups`. */
  allGroups: TagTreeGroup[];
  /** Total distinct tag count across the library. */
  totalTags: number;
  /** Total deduplicated bookmarks that have at least one tag. */
  taggedBookmarkCount: number;
  /** Lowercase primary keys of all explicit `category` groups (used for exact view filtering). */
  explicitPrimaryKeys: ReadonlySet<string>;
}

const DOMAIN_ORDER: readonly TagTone[] = [
  "ai",
  "dev",
  "docs",
  "design",
  "work",
  "read",
  "media",
  "cleanup",
];

/**
 * Parses a tag into 1st-level (`primary`) and optional 2nd-level (`secondary`) directory segments.
 * Deep paths (`A/B/C`) collapse cleanly into `primary = "A"`, `secondary = "B/C"`.
 */
export function parseTagPath(rawTag: string): ParsedTagPath {
  const cleaned = rawTag.trim().replace(/^#/, "");
  if (!cleaned) {
    return {
      raw: "",
      primary: "",
      primaryLower: "",
      secondary: null,
      isHierarchical: false,
    };
  }

  const parts = cleaned
    .split("/")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  if (parts.length >= 2) {
    const primary = parts[0]!;
    const secondary = parts.slice(1).join("/");
    return {
      raw: cleaned,
      primary,
      primaryLower: primary.toLowerCase(),
      secondary,
      isHierarchical: true,
    };
  }

  const single = parts[0] ?? cleaned;
  return {
    raw: cleaned,
    primary: single,
    primaryLower: single.toLowerCase(),
    secondary: null,
    isHierarchical: false,
  };
}

/**
 * Returns true if any tag in `tags` matches the 1st-level category directory `primary`
 * (either exact `#primary` or any 2nd-level `#primary/*`, case-insensitively).
 */
export function matchesTagGroup(
  tags: readonly string[],
  primary: string,
): boolean {
  const target = primary.trim().replace(/^#/, "").toLowerCase();
  if (!target) return false;
  for (const tag of tags) {
    const parsed = parseTagPath(tag);
    if (parsed.primaryLower === target) return true;
  }
  return false;
}

/**
 * Returns true if any standalone flat tag (not belonging to an explicit 1st-level category)
 * in `tags` maps to the given semantic domain `tone`.
 */
export function matchesTagToneGroup(
  tags: readonly string[],
  tone: TagTone,
  explicitPrimaryKeys: ReadonlySet<string>,
): boolean {
  for (const tag of tags) {
    const parsed = parseTagPath(tag);
    if (!parsed.raw) continue;
    if (parsed.isHierarchical) continue;
    if (explicitPrimaryKeys.has(parsed.primaryLower)) continue;
    if (resolveTagTone(parsed.raw) === tone) return true;
  }
  return false;
}

function nameSortKey(label: string): string {
  const py = toPinyinInitials(label);
  return (py || label).toLowerCase();
}

function compareNames(a: string, b: string): number {
  const ka = nameSortKey(a);
  const kb = nameSortKey(b);
  if (ka !== kb) return ka < kb ? -1 : 1;
  return a.localeCompare(b);
}

/**
 * Chooses the cleanest canonical display label for a primary directory when multiple casings exist
 * (e.g. prefers `AI` over `ai` when both `AI/Agent` and `ai/tools` exist).
 */
function pickPreferredLabel(variants: Map<string, number>): string {
  let best = "";
  let bestScore = -1;
  for (const [label, freq] of variants.entries()) {
    const hasUpper = /[A-Z]/.test(label) ? 1 : 0;
    const score = freq * 10 + hasUpper;
    if (
      score > bestScore ||
      (score === bestScore && label.localeCompare(best) < 0)
    ) {
      best = label;
      bestScore = score;
    }
  }
  return best;
}

interface RawTagEntry {
  fullTag: string;
  parsed: ParsedTagPath;
  tone: TagTone;
  itemIds: Set<string>;
  samples: TagSampleBookmark[];
}

/**
 * Builds a deterministic, deduplicated 1st-level / 2nd-level tag directory tree from library items.
 *
 * Rules:
 * 1. Explicit `一级/二级` tags create 1st-level `category` directories (`AI`, `开发`, `设计`, ...).
 * 2. Flat tags sharing the exact same name as an explicit 1st-level directory (`#AI` alongside `#AI/Agent`)
 *    merge into that 1st-level directory as a direct entry (`isDirect = true`) instead of duplicating.
 * 3. Remaining standalone flat tags (`macOS`, `ChatGPT`, `dev`, `docs`) are organized into clean
 *    2-level `domainGroups` by semantic domain (`AI · 智能`, `开发 · 技术`, ...).
 * 4. 1st-level bookmark counts are strictly deduplicated per bookmark.
 * 5. `cleanup` (e.g. `待清理`) groups are pinned to the bottom so archival maintenance never clutters top directories.
 */
export function buildTagTree(
  items: readonly LibraryItem[],
  sortMode: TagTreeSortMode = "count",
): TagTree {
  const totalItems = Math.max(1, items.length);
  const tagEntries = new Map<string, RawTagEntry>();
  const taggedItemIds = new Set<string>();
  const explicitPrimaryVariants = new Map<string, Map<string, number>>();

  // Pass 1: Collect unique tags, sample bookmarks, and discover explicit `一级/二级` primary directories
  for (const item of items) {
    if (item.tags.length > 0) taggedItemIds.add(item.id);
    for (const rawTag of item.tags) {
      const parsed = parseTagPath(rawTag);
      if (!parsed.raw) continue;

      let entry = tagEntries.get(rawTag);
      if (!entry) {
        entry = {
          fullTag: rawTag,
          parsed,
          tone: resolveTagTone(parsed.raw),
          itemIds: new Set<string>(),
          samples: [],
        };
        tagEntries.set(rawTag, entry);
      }

      if (!entry.itemIds.has(item.id)) {
        entry.itemIds.add(item.id);
        if (entry.samples.length < 3) {
          entry.samples.push({
            id: item.id,
            title: item.title,
            host: item.host,
          });
        }
      }

      if (parsed.isHierarchical) {
        let variants = explicitPrimaryVariants.get(parsed.primaryLower);
        if (!variants) {
          variants = new Map<string, number>();
          explicitPrimaryVariants.set(parsed.primaryLower, variants);
        }
        variants.set(parsed.primary, (variants.get(parsed.primary) ?? 0) + 1);
      }
    }
  }

  const explicitPrimaryKeys = new Set<string>(explicitPrimaryVariants.keys());

  // Pass 2: Bucket tags into explicit `category` groups vs standalone `domain` groups
  interface GroupAccumulator {
    id: string;
    kind: TagGroupKind;
    label: string;
    filterKey: string;
    tone: TagTone;
    itemIds: Set<string>;
    children: TagTreeChild[];
  }

  const categoryMap = new Map<string, GroupAccumulator>();
  const domainMap = new Map<TagTone, GroupAccumulator>();

  for (const [primaryLower, variants] of explicitPrimaryVariants.entries()) {
    const label = pickPreferredLabel(variants);
    categoryMap.set(primaryLower, {
      id: `cat:${primaryLower}`,
      kind: "category",
      label,
      filterKey: label,
      tone: resolveTagTone(label),
      itemIds: new Set<string>(),
      children: [],
    });
  }

  for (const entry of tagEntries.values()) {
    const count = entry.itemIds.size;
    const pct = Math.max(4, Math.min(100, Math.round((count / totalItems) * 100)));

    if (
      entry.parsed.isHierarchical ||
      explicitPrimaryKeys.has(entry.parsed.primaryLower)
    ) {
      const group = categoryMap.get(entry.parsed.primaryLower)!;
      for (const id of entry.itemIds) group.itemIds.add(id);
      const isDirect = !entry.parsed.isHierarchical;
      group.children.push({
        fullTag: entry.fullTag,
        label: isDirect ? t("tags.direct", { name: group.label }) : entry.parsed.secondary!,
        isDirect,
        count,
        pct,
        tone: group.tone,
        samples: entry.samples,
      });
    } else {
      const tone = entry.tone;
      let group = domainMap.get(tone);
      if (!group) {
        group = {
          id: `tone:${tone}`,
          kind: "domain",
          label: TAG_TONE_LABELS[tone],
          filterKey: tone,
          tone,
          itemIds: new Set<string>(),
          children: [],
        };
        domainMap.set(tone, group);
      }
      for (const id of entry.itemIds) group.itemIds.add(id);
      group.children.push({
        fullTag: entry.fullTag,
        label: entry.parsed.raw,
        isDirect: false,
        count,
        pct,
        tone,
        samples: entry.samples,
      });
    }
  }

  const sortChildren = (children: TagTreeChild[]): TagTreeChild[] =>
    children.sort((a, b) => {
      if (sortMode === "name") {
        // Keep direct root tag first if present, then alphabetical/pinyin order
        if (a.isDirect !== b.isDirect) return a.isDirect ? -1 : 1;
        return compareNames(a.label, b.label) || b.count - a.count;
      }
      return (
        b.count - a.count ||
        (a.isDirect !== b.isDirect ? (a.isDirect ? -1 : 1) : 0) ||
        compareNames(a.label, b.label)
      );
    });

  const finalizeGroup = (acc: GroupAccumulator): TagTreeGroup => ({
    id: acc.id,
    kind: acc.kind,
    label: acc.label,
    filterKey: acc.filterKey,
    tone: acc.tone,
    bookmarkCount: acc.itemIds.size,
    tagCount: acc.children.length,
    children: sortChildren(acc.children),
  });

  const categories = Array.from(categoryMap.values())
    .map(finalizeGroup)
    .sort((a, b) => {
      // Pin cleanup directories (e.g. 待清理) to the bottom so active categories stay cleanly ranked
      const aClean = a.tone === "cleanup" ? 1 : 0;
      const bClean = b.tone === "cleanup" ? 1 : 0;
      if (aClean !== bClean) return aClean - bClean;
      if (sortMode === "name") {
        return compareNames(a.label, b.label) || b.bookmarkCount - a.bookmarkCount;
      }
      return (
        b.bookmarkCount - a.bookmarkCount ||
        b.tagCount - a.tagCount ||
        compareNames(a.label, b.label)
      );
    });

  const domainGroups = DOMAIN_ORDER.map((t) => domainMap.get(t))
    .filter((g): g is GroupAccumulator => Boolean(g))
    .map(finalizeGroup)
    .sort((a, b) => {
      const aClean = a.tone === "cleanup" ? 1 : 0;
      const bClean = b.tone === "cleanup" ? 1 : 0;
      if (aClean !== bClean) return aClean - bClean;
      if (sortMode === "name") {
        return compareNames(a.label, b.label) || b.bookmarkCount - a.bookmarkCount;
      }
      return (
        b.bookmarkCount - a.bookmarkCount ||
        b.tagCount - a.tagCount ||
        DOMAIN_ORDER.indexOf(a.tone) - DOMAIN_ORDER.indexOf(b.tone)
      );
    });

  return {
    categories,
    domainGroups,
    allGroups: [...categories, ...domainGroups],
    totalTags: tagEntries.size,
    taggedBookmarkCount: taggedItemIds.size,
    explicitPrimaryKeys,
  };
}

export interface TagRenameResult {
  nextUserData: UserData;
  touched: number;
  /** True when `newTag` already existed elsewhere in the library, effectively merging two tags. */
  merged: boolean;
  normalizedNewTag: string;
}

/**
 * Pure helper to rename or merge a single tag across all bookmarks (or move a flat tag into `一级/二级`).
 * Deduplicates tags on each bookmark and preserves all unrelated metadata (notes, stars, custom titles).
 */
export function renameTagInUserData(
  items: readonly LibraryItem[],
  userData: UserData,
  oldTag: string,
  newTag: string,
): TagRenameResult {
  const oldClean = oldTag.trim().replace(/^#/, "");
  const newClean = newTag
    .trim()
    .replace(/^#/, "")
    .split("/")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .join("/");

  if (!oldClean || !newClean || oldClean === newClean) {
    return {
      nextUserData: userData,
      touched: 0,
      merged: false,
      normalizedNewTag: newClean,
    };
  }

  const oldLower = oldClean.toLowerCase();
  const newLower = newClean.toLowerCase();
  const merged =
    oldLower !== newLower &&
    items.some((item) => item.tags.some((t) => t.toLowerCase() === newLower));

  const nextUserData: UserData = { ...userData };
  let touched = 0;

  for (const item of items) {
    if (!item.tags.some((t) => t.toLowerCase() === oldLower)) continue;
    const updatedTags: string[] = [];
    const seenLower = new Set<string>();
    for (const tag of item.tags) {
      const replacement = tag.toLowerCase() === oldLower ? newClean : tag;
      const key = replacement.toLowerCase();
      if (!seenLower.has(key)) {
        seenLower.add(key);
        updatedTags.push(replacement);
      }
    }
    nextUserData[item.id] = {
      ...(nextUserData[item.id] ?? {}),
      tags: updatedTags,
    };
    touched += 1;
  }

  return {
    nextUserData,
    touched,
    merged,
    normalizedNewTag: newClean,
  };
}

/**
 * Pure helper to rename an entire 1st-level directory (`oldPrimary` -> `newPrimary`),
 * updating both `#oldPrimary` and all `#oldPrimary/<sub...>` tags cleanly without duplicates.
 */
export function renameTagGroupInUserData(
  items: readonly LibraryItem[],
  userData: UserData,
  oldPrimary: string,
  newPrimary: string,
): { nextUserData: UserData; touched: number; normalizedPrimary: string } {
  const oldClean = oldPrimary.trim().replace(/^#/, "");
  const newClean = newPrimary
    .trim()
    .replace(/^#/, "")
    .replace(/\//g, "")
    .trim();

  if (!oldClean || !newClean || oldClean === newClean) {
    return {
      nextUserData: userData,
      touched: 0,
      normalizedPrimary: newClean,
    };
  }

  const oldLower = oldClean.toLowerCase();
  const nextUserData: UserData = { ...userData };
  let touched = 0;

  for (const item of items) {
    if (!matchesTagGroup(item.tags, oldClean)) continue;
    const updatedTags: string[] = [];
    const seenLower = new Set<string>();
    for (const tag of item.tags) {
      const parsed = parseTagPath(tag);
      const replacement =
        parsed.primaryLower === oldLower
          ? parsed.secondary
            ? `${newClean}/${parsed.secondary}`
            : newClean
          : tag;
      const key = replacement.toLowerCase();
      if (!seenLower.has(key)) {
        seenLower.add(key);
        updatedTags.push(replacement);
      }
    }
    nextUserData[item.id] = {
      ...(nextUserData[item.id] ?? {}),
      tags: updatedTags,
    };
    touched += 1;
  }

  return {
    nextUserData,
    touched,
    normalizedPrimary: newClean,
  };
}
