import { t } from "nsh/i18n";
import {
  analyzeDuplicates,
  type DuplicateGroup,
} from "./dedupe";
import {
  DEFAULT_AUTO_TAG_RULES,
  evaluateRules,
  type AutoTagRule,
} from "./rules";
import { matchesPinyinQuery } from "./pinyin";
import type {
  LibraryItem,
  Source,
  UserData,
  UserItemMeta,
} from "./types";

export type StaleAction = "tag" | "hide";
export type RuleChangeKind = "autoTag" | "duplicate" | "titleClean" | "stale";
export type RuleSelectionFilter = "all" | "selected" | "excluded";

export interface OrganizeOptions {
  autoTag: boolean;
  mergeDuplicates: boolean;
  cleanTitles: boolean;
  handleStale: boolean;
  staleAction: StaleAction;
  inferFolderTags: boolean;
}

export const DEFAULT_ORGANIZE_OPTIONS: OrganizeOptions = {
  autoTag: true,
  mergeDuplicates: true,
  cleanTitles: true,
  handleStale: true,
  staleAction: "tag",
  inferFolderTags: true,
};

export interface TitleCleanupAction {
  itemId: string;
  before: string;
  after: string;
  reason: string;
  host: string;
  url: string;
  sourceIds: string[];
}

export interface AutoTagAction {
  itemId: string;
  title: string;
  host: string;
  url: string;
  sourceIds: string[];
  existingTags: string[];
  addedTags: string[];
  reason: string;
}

export interface DuplicateMergeAction {
  group: DuplicateGroup;
  currentTitle: string;
  chosenTitle: string;
  sourceIds: string[];
}

export interface StaleItemAction {
  itemId: string;
  title: string;
  url: string;
  sourceIds: string[];
  reason: string;
  action: StaleAction;
}

export interface IndexedOrganizeRow<T> {
  row: T;
  /** 1-based position in the full section list. */
  index: number;
}

export interface OrganizeSummary {
  totalAffectedItems: number;
  autoTagCount: number;
  tagsAddedCount: number;
  duplicateMergeCount: number;
  titleCleanCount: number;
  staleCount: number;
  healthBefore: number;
  healthAfter: number;
}

export interface OrganizePlan {
  options: OrganizeOptions;
  autoTags: AutoTagAction[];
  duplicateMerges: DuplicateMergeAction[];
  titleCleanups: TitleCleanupAction[];
  staleItems: StaleItemAction[];
  summary: OrganizeSummary;
  userDataPatch: UserData;
  previousUserData: UserData;
  createdIds: string[];
}

const UNREAD_PREFIX_RE = /^(?:[(（]\s*\d+\+?\s*[)）]|\[\s*\d+\+?\s*\])\s+/;

const NOISY_SUFFIX_PATTERNS: readonly RegExp[] = [
  /\s*[-|–—·]\s*(google chrome|microsoft edge|brave browser|brave|arc|vivaldi|firefox|safari)\s*$/i,
  /\s*[-|–—]\s*(copy|old|backup|dup|duplicate|redirect)\s*$/i,
  /\s*[(（]\d+[)）]\s*$/,
  /\s*[-|–—]\s*(副本|旧|旧版|备份)\s*$/,
  /\s*[(（](副本|旧|旧版|备份)[)）]\s*$/,
  /\s*\[(old|copy|dup|旧|备份)\]\s*$/i,
];

const GENERIC_FOLDERS = new Set<string>([
  "书签栏",
  "收藏夹栏",
  "其他书签",
  "其他收藏夹",
  "移动设备书签",
  "书签菜单",
  "bookmarks bar",
  "favorites bar",
  "bookmarks toolbar",
  "other bookmarks",
  "other favorites",
  "mobile bookmarks",
  "bookmarks",
  "favorites",
  "imported",
  "新建文件夹",
  "new folder",
  "default",
  "未分类",
  "临时",
  "temp",
  "tmp",
  "账号导出",
  "手动导入书签",
]);

const FOLDER_KEYWORD_TAGS: readonly { keywords: readonly string[]; tag: string }[] = [
  { keywords: ["前端", "后端", "开发", "编程", "代码", "架构", "算法", "dev", "code", "engineering", "tech"], tag: "dev" },
  { keywords: ["框架", "文档", "手册", "规范", "api", "docs", "reference", "guide"], tag: "docs" },
  { keywords: ["设计", "灵感", "配色", "字体", "图标", "ui", "ux", "design"], tag: "design" },
  { keywords: ["ai", "人工智能", "大模型", "llm", "prompt", "agent", "机器学习"], tag: "ai" },
  { keywords: ["工具", "效率", "软件", "插件", "在线工具", "tools", "utils"], tag: "工具" },
  { keywords: ["读书", "阅读", "书籍", "书单", "电子书", "books", "reading"], tag: "读书" },
  { keywords: ["工作", "项目", "公司", "业务", "团队", "work", "project"], tag: "工作" },
  { keywords: ["学习", "教程", "课程", "笔记", "study", "learn", "course"], tag: "学习" },
  { keywords: ["视频", "影音", "播客", "音乐", "video", "media"], tag: "视频" },
  { keywords: ["云", "运维", "部署", "服务器", "cloud", "devops", "infra"], tag: "云服务" },
  { keywords: ["社区", "论坛", "博客", "资讯", "news", "blog", "community"], tag: "社区" },
  { keywords: ["协作", "办公", "表格", "日历", "office"], tag: "协作" },
];

const SEARCH_RESULT_PATTERNS: readonly RegExp[] = [
  /^https?:\/\/(?:www\.)?google\.[^/]+\/search(?:\?|$)/i,
  /^https?:\/\/(?:www\.)?baidu\.com\/s(?:\?|$)/i,
  /^https?:\/\/(?:www\.)?bing\.com\/search(?:\?|$)/i,
  /^https?:\/\/(?:www\.)?duckduckgo\.com\/\?[^#]*q=/i,
  /^https?:\/\/(?:www\.)?sogou\.com\/web(?:\?|$)/i,
];

function cloneMeta(meta: UserItemMeta): UserItemMeta {
  return {
    ...meta,
    ...(meta.tags ? { tags: [...meta.tags] } : {}),
  };
}

function looksLikeRawUrlTitle(
  title: string,
  host: string,
  canonicalUrl: string,
): boolean {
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

function humanizeUrlTitle(rawUrl: string, host: string): string {
  try {
    const parsed = new URL(rawUrl);
    const cleanHost = (host || parsed.hostname.replace(/^www\./i, "")).trim();
    const segments = parsed.pathname
      .split("/")
      .map((s) => {
        try {
          return decodeURIComponent(s).trim();
        } catch {
          return s.trim();
        }
      })
      .filter((s) => s.length > 0 && s.toLowerCase() !== "index.html");

    if (segments.length === 0) return cleanHost || rawUrl;
    const tail = segments
      .slice(0, 2)
      .map((s) => s.replace(/[-_]+/g, " "))
      .join(" / ");
    const candidate = `${cleanHost} · ${tail}`;
    return candidate.length > 64 ? `${candidate.slice(0, 61)}…` : candidate;
  } catch {
    return host || rawUrl;
  }
}

/**
 * Cleans noisy bookmark titles (unread counts, browser/copy suffixes, or raw URL titles).
 * Returns `null` if the title is already clean.
 */
export function cleanBookmarkTitle(
  title: string,
  host: string,
  canonicalUrl: string,
): { cleaned: string; reason: string } | null {
  const original = title.trim();
  if (!original || looksLikeRawUrlTitle(original, host, canonicalUrl)) {
    const humanized = humanizeUrlTitle(canonicalUrl || original, host);
    if (humanized && humanized !== original) {
      return { cleaned: humanized, reason: t("reasons.url") };
    }
    return null;
  }

  let next = original;
  const reasons: string[] = [];

  if (UNREAD_PREFIX_RE.test(next)) {
    next = next.replace(UNREAD_PREFIX_RE, "").trim();
    reasons.push(t("reasons.unread"));
  }

  let strippedSuffix = false;
  for (const re of NOISY_SUFFIX_PATTERNS) {
    if (re.test(next)) {
      next = next.replace(re, "").trim();
      strippedSuffix = true;
    }
  }
  if (strippedSuffix) {
    reasons.push(t("reasons.suffix"));
  }

  const collapsed = next.replace(/\s{2,}/g, " ").trim();
  if (collapsed !== next) {
    next = collapsed;
    if (reasons.length === 0) reasons.push(t("reasons.spaces"));
  }

  if (!next || next === original) return null;
  return {
    cleaned: next,
    reason: reasons.join(" · ") || t("reasons.title"),
  };
}

/**
 * Classifies dead, localhost, internal, or transient search-result bookmarks.
 */
export function classifyStaleItem(item: LibraryItem): string | null {
  if (item.health === "dead") return t("reasons.dead");

  const url = item.url.trim();
  const lower = url.toLowerCase();

  if (
    lower.startsWith("chrome://") ||
    lower.startsWith("edge://") ||
    lower.startsWith("brave://") ||
    lower.startsWith("about:") ||
    lower.startsWith("file://")
  ) {
    return t("reasons.path");
  }

  const hostLower = item.host.toLowerCase();
  if (
    hostLower === "localhost" ||
    hostLower === "127.0.0.1" ||
    hostLower === "0.0.0.0" ||
    hostLower === "::1" ||
    hostLower.endsWith(".local")
  ) {
    return t("reasons.local");
  }

  for (const re of SEARCH_RESULT_PATTERNS) {
    if (re.test(url)) return t("reasons.search");
  }

  return null;
}

function inferTagsFromPath(item: LibraryItem): string[] {
  const tags: string[] = [];
  const hostLower = item.host.toLowerCase();
  let pathLower = "";
  try {
    pathLower = new URL(item.canonicalUrl || item.url).pathname.toLowerCase();
  } catch {
    pathLower = item.url.toLowerCase();
  }

  if (
    hostLower.startsWith("docs.") ||
    hostLower.startsWith("doc.") ||
    hostLower.startsWith("wiki.") ||
    /\/(docs?|documentation|guide|manual|reference|wiki)(\/|$)/.test(pathLower)
  ) {
    tags.push("docs");
  }

  if (/\/(blog|posts?|articles?)(\/|$)/.test(pathLower)) {
    tags.push("阅读");
  }

  return tags;
}

function inferTagsFromFolders(
  item: LibraryItem,
  hasAnyTagAlready: boolean,
): string[] {
  const matched: string[] = [];
  const seen = new Set<string>();
  let fallbackLeaf: string | null = null;

  for (const occ of item.occurrences) {
    for (let i = occ.folderPath.length - 1; i >= 0; i -= 1) {
      const seg = occ.folderPath[i]!.trim();
      if (!seg) continue;
      const segLower = seg.toLowerCase();
      if (GENERIC_FOLDERS.has(segLower)) continue;

      let mapped = false;
      for (const mapping of FOLDER_KEYWORD_TAGS) {
        if (mapping.keywords.some((kw) => segLower.includes(kw))) {
          if (!seen.has(mapping.tag.toLowerCase())) {
            seen.add(mapping.tag.toLowerCase());
            matched.push(mapping.tag);
          }
          mapped = true;
          break;
        }
      }

      if (!mapped && !fallbackLeaf && seg.length >= 2 && seg.length <= 10) {
        fallbackLeaf = seg;
      }
    }
  }

  if (matched.length > 0) return matched;
  if (!hasAnyTagAlready && fallbackLeaf) return [fallbackLeaf];
  return [];
}

function computeHealthScore(metrics: {
  total: number;
  untagged: number;
  unresolvedDuplicates: number;
  noisyTitles: number;
  unresolvedStale: number;
}): number {
  if (metrics.total === 0) return 100;
  const taggedRatio = Math.max(0, 1 - metrics.untagged / metrics.total);
  const cleanTitleRatio = Math.max(0, 1 - metrics.noisyTitles / metrics.total);
  const dupRatio = Math.max(
    0,
    1 - Math.min(1, metrics.unresolvedDuplicates / Math.max(1, metrics.total * 0.25)),
  );
  const staleRatio = Math.max(
    0,
    1 - Math.min(1, metrics.unresolvedStale / Math.max(1, metrics.total * 0.2)),
  );
  return Math.round(
    taggedRatio * 40 + cleanTitleRatio * 25 + dupRatio * 20 + staleRatio * 15,
  );
}

/**
 * Analyzes the unified bookmark library and builds a previewable, idempotent,
 * and 100% reversible automation plan covering:
 * 1) Auto-categorization & tagging (domain rules + URL path + semantic folder inference)
 * 2) Duplicate title normalization
 * 3) Noisy title cleanup (unread counters, browser/copy suffixes, raw URL titles)
 * 4) Stale/temporary/dead link triage (tag `#待清理` or hide)
 */
export function analyzeOrganizePlan(
  items: readonly LibraryItem[],
  sources: readonly Source[],
  currentUserData: UserData = {},
  optionsInput: Partial<OrganizeOptions> = {},
  optionsExtra?: {
    rules?: readonly AutoTagRule[];
    duplicateChoices?: Record<string, string>;
  },
): OrganizePlan {
  const options: OrganizeOptions = {
    ...DEFAULT_ORGANIZE_OPTIONS,
    ...optionsInput,
  };
  const rules = optionsExtra?.rules ?? DEFAULT_AUTO_TAG_RULES;
  const duplicateChoices = optionsExtra?.duplicateChoices ?? {};

  const duplicateGroups = analyzeDuplicates(items);
  const duplicateById = new Map<string, DuplicateGroup>(
    duplicateGroups.map((g) => [g.itemId, g]),
  );

  // Baseline diagnostics (for before/after health score)
  let baselineUntagged = 0;
  let baselineUnresolvedDups = 0;
  let baselineNoisyTitles = 0;
  let baselineUnresolvedStale = 0;

  const autoTags: AutoTagAction[] = [];
  const duplicateMerges: DuplicateMergeAction[] = [];
  const titleCleanups: TitleCleanupAction[] = [];
  const staleItems: StaleItemAction[] = [];

  const userDataPatch: UserData = {};
  const previousUserData: UserData = {};
  const createdIds: string[] = [];
  const affectedItemIds = new Set<string>();

  const ensurePatchEntry = (itemId: string): UserItemMeta => {
    if (!(itemId in userDataPatch)) {
      const existing = currentUserData[itemId];
      if (existing) {
        previousUserData[itemId] = cloneMeta(existing);
        userDataPatch[itemId] = cloneMeta(existing);
      } else {
        createdIds.push(itemId);
        userDataPatch[itemId] = {};
      }
    }
    return userDataPatch[itemId]!;
  };

  for (const item of items) {
    const existingMeta = currentUserData[item.id];
    const effectiveTags: string[] = [];
    const seenTagsLower = new Set<string>();
    for (const tag of [...item.tags, ...(existingMeta?.tags ?? [])]) {
      const cleaned = tag.trim();
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (!seenTagsLower.has(lower)) {
        seenTagsLower.add(lower);
        effectiveTags.push(cleaned);
      }
    }

    if (effectiveTags.length === 0) {
      baselineUntagged += 1;
    }

    const itemSourceIds = Array.from(new Set(item.occurrences.map((o) => o.sourceId)));

    // 1. Duplicate title merge
    const dupGroup = duplicateById.get(item.id);
    let handledTitleViaDup = false;
    if (dupGroup) {
      const chosenTitle = (
        duplicateChoices[item.id]?.trim() || dupGroup.recommendedTitle
      ).trim();
      const alreadyNormalized = existingMeta?.title?.trim() === chosenTitle;
      if (!alreadyNormalized) {
        baselineUnresolvedDups += 1;
        if (options.mergeDuplicates) {
          duplicateMerges.push({
            group: dupGroup,
            currentTitle: item.title,
            chosenTitle,
            sourceIds: itemSourceIds,
          });
          const entry = ensurePatchEntry(item.id);
          entry.title = chosenTitle;
          affectedItemIds.add(item.id);
          handledTitleViaDup = true;
        }
      } else {
        handledTitleViaDup = true;
      }
    }

    // 2. Title cleanup (only when not already handled by duplicate merge)
    if (!handledTitleViaDup) {
      const cleaned = cleanBookmarkTitle(
        item.title,
        item.host,
        item.canonicalUrl,
      );
      if (cleaned && existingMeta?.title?.trim() !== cleaned.cleaned) {
        baselineNoisyTitles += 1;
        if (options.cleanTitles) {
          titleCleanups.push({
            itemId: item.id,
            before: item.title,
            after: cleaned.cleaned,
            reason: cleaned.reason,
            host: item.host,
            url: item.url,
            sourceIds: itemSourceIds,
          });
          const entry = ensurePatchEntry(item.id);
          entry.title = cleaned.cleaned;
          affectedItemIds.add(item.id);
        }
      }
    }

    // 3. Auto-categorization & tagging
    const effectiveItem: LibraryItem =
      effectiveTags.length === item.tags.length
        ? item
        : { ...item, tags: effectiveTags };

    const ruleTags = evaluateRules(effectiveItem, rules, sources);
    const pathTags = inferTagsFromPath(effectiveItem);
    const folderTags = options.inferFolderTags
      ? inferTagsFromFolders(
          effectiveItem,
          effectiveTags.length + ruleTags.length + pathTags.length > 0,
        )
      : [];

    const candidateTags: string[] = [];
    const candidateReasons: string[] = [];
    const localSeen = new Set<string>(seenTagsLower);

    const pushTags = (list: string[], reasonLabel: string) => {
      let pushed = false;
      for (const raw of list) {
        const t = raw.trim();
        if (!t) continue;
        const lower = t.toLowerCase();
        if (localSeen.has(lower)) continue;
        localSeen.add(lower);
        candidateTags.push(t);
        pushed = true;
      }
      if (pushed) candidateReasons.push(reasonLabel);
    };

    pushTags(ruleTags, t("reasons.site"));
    pushTags(pathTags, t("reasons.urlPath"));
    pushTags(folderTags, t("reasons.folder"));

    if (options.autoTag && candidateTags.length > 0) {
      autoTags.push({
        itemId: item.id,
        title: item.title,
        host: item.host,
        url: item.url,
        sourceIds: itemSourceIds,
        existingTags: effectiveTags,
        addedTags: candidateTags,
        reason: candidateReasons.join(" + "),
      });
      const entry = ensurePatchEntry(item.id);
      entry.tags = [...effectiveTags, ...candidateTags];
      affectedItemIds.add(item.id);
    }

    // 4. Stale / temp / dead link triage
    const staleReason = classifyStaleItem(item);
    if (staleReason) {
      const alreadyTagged = localSeen.has("待清理");
      const alreadyHidden = existingMeta?.hidden === true;
      const resolved =
        options.staleAction === "hide" ? alreadyHidden : alreadyTagged;

      if (!resolved) {
        baselineUnresolvedStale += 1;
        if (options.handleStale) {
          staleItems.push({
            itemId: item.id,
            title: item.title,
            url: item.url,
            sourceIds: itemSourceIds,
            reason: staleReason,
            action: options.staleAction,
          });
          const entry = ensurePatchEntry(item.id);
          if (options.staleAction === "hide") {
            entry.hidden = true;
          } else {
            const baseTags = entry.tags ?? effectiveTags;
            if (!baseTags.some((t) => t.toLowerCase() === "待清理")) {
              entry.tags = [...baseTags, "待清理"];
            }
          }
          affectedItemIds.add(item.id);
        }
      }
    }
  }

  const resolvedUntagged = autoTags.filter(
    (a) => a.existingTags.length === 0,
  ).length;
  const staleHiddenCount = staleItems.filter((s) => s.action === "hide").length;
  const afterTotal = Math.max(0, items.length - staleHiddenCount);

  const healthBefore = computeHealthScore({
    total: items.length,
    untagged: baselineUntagged,
    unresolvedDuplicates: baselineUnresolvedDups,
    noisyTitles: baselineNoisyTitles,
    unresolvedStale: baselineUnresolvedStale,
  });

  const healthAfter = computeHealthScore({
    total: afterTotal,
    untagged: Math.max(0, baselineUntagged - resolvedUntagged),
    unresolvedDuplicates: Math.max(
      0,
      baselineUnresolvedDups - duplicateMerges.length,
    ),
    noisyTitles: Math.max(0, baselineNoisyTitles - titleCleanups.length),
    unresolvedStale: Math.max(0, baselineUnresolvedStale - staleItems.length),
  });

  const tagsAddedCount = autoTags.reduce((acc, a) => acc + a.addedTags.length, 0);

  return {
    options,
    autoTags,
    duplicateMerges,
    titleCleanups,
    staleItems,
    summary: {
      totalAffectedItems: affectedItemIds.size,
      autoTagCount: autoTags.length,
      tagsAddedCount,
      duplicateMergeCount: duplicateMerges.length,
      titleCleanCount: titleCleanups.length,
      staleCount: staleItems.length,
      healthBefore,
      healthAfter,
    },
    userDataPatch,
    previousUserData,
    createdIds,
  };
}

function matchesRuleField(text: string | undefined, q: string): boolean {
  if (!text) return false;
  if (text.toLowerCase().includes(q)) return true;
  if (/^[a-z]{2,}$/.test(q) && matchesPinyinQuery(text, q)) return true;
  return false;
}

/**
 * Collects unique item IDs affected across all sections of an `OrganizePlan`.
 */
export function collectOrganizeItemIds(plan: OrganizePlan): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  };
  for (const row of plan.autoTags) push(row.itemId);
  for (const row of plan.duplicateMerges) push(row.group.itemId);
  for (const row of plan.titleCleanups) push(row.itemId);
  for (const row of plan.staleItems) push(row.itemId);
  return out;
}

/**
 * Collects unique source IDs appearing in an `OrganizePlan`.
 */
export function collectOrganizeSourceIds(plan: OrganizePlan): string[] {
  const seen = new Set<string>();
  const pushAll = (ids: readonly string[]) => {
    for (const id of ids) seen.add(id);
  };
  for (const row of plan.autoTags) pushAll(row.sourceIds);
  for (const row of plan.duplicateMerges) pushAll(row.sourceIds);
  for (const row of plan.titleCleanups) pushAll(row.sourceIds);
  for (const row of plan.staleItems) pushAll(row.sourceIds);
  return Array.from(seen);
}

/**
 * Filters a rule-organize section while keeping each entry's original 1-based `#index`.
 */
export function filterOrganizeSection<T extends { sourceIds: string[] }>(
  rows: readonly T[],
  options: {
    itemIdOf: (row: T) => string;
    fieldsOf: (row: T) => readonly (string | undefined)[];
    query?: string;
    sourceId?: string | null;
    selectionState?: RuleSelectionFilter;
    excludedIds?: ReadonlySet<string>;
  },
): IndexedOrganizeRow<T>[] {
  const sourceId =
    options.sourceId && options.sourceId !== "all" ? options.sourceId : null;
  const selectionState = options.selectionState ?? "all";
  const excluded = options.excludedIds;
  const q = (options.query ?? "").trim().toLowerCase();
  const indexMatch = q.match(/^#(\d+)$/);
  const targetIndex = indexMatch ? Number(indexMatch[1]) : null;

  const out: IndexedOrganizeRow<T>[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const oneBased = i + 1;
    const itemId = options.itemIdOf(row);
    if (sourceId && !row.sourceIds.includes(sourceId)) continue;
    if (selectionState === "selected" && excluded?.has(itemId)) continue;
    if (selectionState === "excluded" && !excluded?.has(itemId)) continue;

    if (q) {
      const hitIndex = targetIndex !== null && oneBased === targetIndex;
      const hitText =
        matchesRuleField(itemId, q) ||
        options.fieldsOf(row).some((f) => matchesRuleField(f, q));
      if (!hitIndex && !hitText) continue;
    }

    out.push({ row, index: oneBased });
  }
  return out;
}

/**
 * Builds an exact batch `OrganizePlan` containing ONLY the selected item IDs,
 * with `userDataPatch`, `previousUserData`, and `createdIds` strictly scoped so
 * unselected items are never modified or reverted by undo.
 */
export function selectOrganizePlan(
  plan: OrganizePlan,
  selectedIds: ReadonlySet<string> | readonly string[],
  liveUserData?: UserData,
): OrganizePlan {
  const selectedSet =
    selectedIds instanceof Set ? selectedIds : new Set(selectedIds);
  const autoTags = plan.autoTags.filter((a) => selectedSet.has(a.itemId));
  const duplicateMerges = plan.duplicateMerges.filter((m) =>
    selectedSet.has(m.group.itemId),
  );
  const titleCleanups = plan.titleCleanups.filter((c) =>
    selectedSet.has(c.itemId),
  );
  const staleItems = plan.staleItems.filter((s) => selectedSet.has(s.itemId));

  const affectedIds = new Set<string>();
  for (const row of autoTags) affectedIds.add(row.itemId);
  for (const row of duplicateMerges) affectedIds.add(row.group.itemId);
  for (const row of titleCleanups) affectedIds.add(row.itemId);
  for (const row of staleItems) affectedIds.add(row.itemId);

  const createdLookup = new Set(plan.createdIds);
  const userDataPatch: UserData = {};
  const previousUserData: UserData = {};
  const createdIds: string[] = [];

  for (const id of affectedIds) {
    const patch = plan.userDataPatch[id];
    if (!patch) continue;

    if (liveUserData) {
      const liveMeta = liveUserData[id];
      if (liveMeta) {
        previousUserData[id] = cloneMeta(liveMeta);
      } else {
        createdIds.push(id);
      }
      userDataPatch[id] = {
        ...(liveMeta ? cloneMeta(liveMeta) : {}),
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.tags !== undefined ? { tags: [...patch.tags] } : {}),
        ...(patch.hidden !== undefined ? { hidden: patch.hidden } : {}),
      };
    } else {
      userDataPatch[id] = cloneMeta(patch);
      if (plan.previousUserData[id]) {
        previousUserData[id] = cloneMeta(plan.previousUserData[id]!);
      } else if (createdLookup.has(id)) {
        createdIds.push(id);
      }
    }
  }

  const tagsAddedCount = autoTags.reduce((acc, a) => acc + a.addedTags.length, 0);
  const totalInPlan = plan.summary.totalAffectedItems;
  const selectedCount = affectedIds.size;
  const healthBefore = plan.summary.healthBefore;
  const healthAfter =
    selectedCount === 0
      ? healthBefore
      : selectedCount >= totalInPlan
        ? plan.summary.healthAfter
        : Math.round(
            healthBefore +
              ((plan.summary.healthAfter - healthBefore) * selectedCount) /
                Math.max(1, totalInPlan),
          );

  return {
    options: { ...plan.options },
    autoTags,
    duplicateMerges,
    titleCleanups,
    staleItems,
    summary: {
      totalAffectedItems: selectedCount,
      autoTagCount: autoTags.length,
      tagsAddedCount,
      duplicateMergeCount: duplicateMerges.length,
      titleCleanCount: titleCleanups.length,
      staleCount: staleItems.length,
      healthBefore,
      healthAfter,
    },
    userDataPatch,
    previousUserData,
    createdIds,
  };
}

/**
 * Applies an `OrganizePlan` immutably onto `UserData`.
 */
export function applyOrganizePlan(
  base: UserData,
  plan: OrganizePlan,
): UserData {
  const next: UserData = {};
  for (const [id, meta] of Object.entries(base)) {
    next[id] = cloneMeta(meta);
  }
  for (const [id, patch] of Object.entries(plan.userDataPatch)) {
    next[id] = cloneMeta(patch);
  }
  return next;
}

/**
 * Reverts an applied `OrganizePlan` back to its exact pre-organization state.
 */
export function revertOrganizePlan(
  current: UserData,
  plan: OrganizePlan,
): UserData {
  const next: UserData = {};
  for (const [id, meta] of Object.entries(current)) {
    next[id] = cloneMeta(meta);
  }
  const createdSet = new Set(plan.createdIds);
  for (const id of Object.keys(plan.userDataPatch)) {
    if (createdSet.has(id)) {
      delete next[id];
    } else if (plan.previousUserData[id]) {
      next[id] = cloneMeta(plan.previousUserData[id]!);
    }
  }
  return next;
}
