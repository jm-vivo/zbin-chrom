import { t } from "nsh/i18n";
import { fnv1aHex } from "./hash";
import { cleanBookmarkTitle } from "./organizer";
import { matchesPinyinQuery } from "./pinyin";
import type { LibraryItem, UserData, UserItemMeta } from "./types";

/** `"auto"` or any configured `AiProviderInstance.id` (or legacy `"openai"` / `"google"`). */
export type AiProviderChoice = "auto" | (string & {});
export type ResolvedAiProvider =
  | "openai"
  | "codex"
  | "claude"
  | "google"
  | "openai-compatible";
export type AiOrganizeScope = "all" | "inbox" | "filtered";
export type AiChangeType = "title" | "tags" | "summary" | "dead";
export type ReviewSelectionFilter = "all" | "selected" | "excluded";

export interface AiProviderProbe {
  provider: ResolvedAiProvider;
  label: string;
  installed: boolean;
  ready: boolean;
  path?: string;
  version?: string;
  hint?: string;
}

export interface SiteMeta {
  url: string;
  canonicalUrl: string;
  status: number | null;
  ok: boolean;
  siteTitle?: string;
  description?: string;
  h1?: string;
  fetchedAt: number;
  error?: string;
}

export interface AiItemSuggestion {
  id: string;
  category: string;
  tags: string[];
  cleanTitle: string;
  summary: string;
}

export interface AiOrganizeDiffItem {
  itemId: string;
  url: string;
  canonicalUrl: string;
  host: string;
  sourceIds: string[];
  beforeTitle: string;
  afterTitle: string;
  category: string;
  beforeTags: string[];
  afterTags: string[];
  addedTags: string[];
  removedTags: string[];
  beforeNote?: string;
  afterNote?: string;
  summary: string;
  changeTypes: AiChangeType[];
  siteStatus: number | null;
  siteDead: boolean;
  siteFetched: boolean;
}

export interface AiPlanFilter {
  query?: string;
  sourceId?: string | null;
  changeType?: AiChangeType | "all";
  selectionState?: ReviewSelectionFilter;
  excludedIds?: ReadonlySet<string>;
}

export interface AiOrganizePlan {
  providerUsed: ResolvedAiProvider;
  /** ID of the specific provider instance that ran this plan (e.g. `codex`, `google-2`). */
  providerInstanceId?: string;
  /** User-facing display label of the provider instance (e.g. `Codex`, `google one-jm`). */
  providerDisplayName?: string;
  instruction: string;
  items: AiOrganizeDiffItem[];
  deadCanonicalUrls: string[];
  fetchedSiteCount: number;
  cachedHitCount: number;
  elapsedMs: number;
  fallbackNotice?: () => string;
  userDataPatch: UserData;
  previousUserData: UserData;
  createdIds: string[];
}

export interface AiOrganizePreset {
  id: string;
  label: string;
  instruction: string;
}

export const AI_ORGANIZE_PRESETS: readonly AiOrganizePreset[] = [
  {
    id: "standard-2level",
    get label() { return t("templates.standard"); },
    get instruction() { return t("templates.standardText"); },
  },
  {
    id: "work-life",
    get label() { return t("templates.work"); },
    get instruction() { return t("templates.workText"); },
  },
  {
    id: "tech-stack",
    get label() { return t("templates.tech"); },
    get instruction() { return t("templates.techText"); },
  },
  {
    id: "minimal-clean",
    get label() { return t("templates.minimal"); },
    get instruction() { return t("templates.minimalText"); },
  },
];

const defaultInstruction = () => AI_ORGANIZE_PRESETS[0]!.instruction;

/** Multi-topic portals where each bookmark URL must be classified individually. */
const MULTI_TOPIC_HOSTS = new Set([
  "github.com",
  "gitlab.com",
  "medium.com",
  "juejin.cn",
  "zhihu.com",
  "v2ex.com",
  "youtube.com",
  "youtu.be",
  "bilibili.com",
  "x.com",
  "twitter.com",
  "reddit.com",
  "notion.so",
  "feishu.cn",
  "yuque.com",
  "docs.google.com",
  "mp.weixin.qq.com",
  "csdn.net",
  "cnblogs.com",
  "stackoverflow.com",
  "news.ycombinator.com",
  "huggingface.co",
  "arxiv.org",
]);

export interface AiPromptUnit {
  unitId: string;
  itemIds: string[];
  line: string;
}

const AI_NOTE_PREFIX = "[AI摘要] ";

function cloneMeta(meta: UserItemMeta): UserItemMeta {
  return { ...meta, ...(meta.tags ? { tags: [...meta.tags] } : {}) };
}

function clip(text: string | undefined, max: number): string {
  if (!text) return "";
  const s = text.replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim();
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

export function instructionHash(instruction: string): string {
  return fnv1aHex((instruction.trim() || defaultInstruction()).toLowerCase());
}

/**
 * Compresses repetitive single-product hosts (e.g., 15 pages on figma.com or docs.python.org)
 * into a single prompt unit while keeping multi-topic portals (GitHub, YouTube, Zhihu, etc.) per-URL.
 */
export function buildCompactPromptUnits(
  items: readonly LibraryItem[],
  siteMetaByCanonical: Readonly<Record<string, SiteMeta>>,
): AiPromptUnit[] {
  const byHost = new Map<string, LibraryItem[]>();
  for (const item of items) {
    const h = item.host.toLowerCase();
    const list = byHost.get(h) ?? [];
    list.push(item);
    byHost.set(h, list);
  }

  const units: AiPromptUnit[] = [];
  let clusterIdx = 0;

  for (const [host, group] of byHost.entries()) {
    const canCluster =
      host.length > 0 && !MULTI_TOPIC_HOSTS.has(host) && group.length >= 4;

    if (canCluster) {
      clusterIdx += 1;
      const sampleTitles = group
        .slice(0, 3)
        .map((i) => clip(i.title, 28))
        .join(" / ");
      const sampleDesc = group
        .map((i) => siteMetaByCanonical[i.canonicalUrl]?.description)
        .find((d) => Boolean(d));
      const unitId = `g${clusterIdx}`;
      units.push({
        unitId,
        itemIds: group.map((i) => i.id),
        line: `${unitId}|${host}(${group.length}条): ${sampleTitles}|${clip(sampleDesc, 90)}`,
      });
      continue;
    }

    for (const item of group) {
      const m = siteMetaByCanonical[item.canonicalUrl];
      let path = "";
      try {
        const p = new URL(item.canonicalUrl || item.url).pathname;
        if (p && p !== "/") path = clip(p, 40);
      } catch {
        // ignore
      }
      const desc = clip(m?.description || m?.h1 || m?.siteTitle, 80);
      units.push({
        unitId: item.id,
        itemIds: [item.id],
        line: `${item.id}|${clip(item.title, 55)}|${item.host}${path}${desc ? `|${desc}` : ""}`,
      });
    }
  }

  return units;
}

/**
 * Builds an ultra-compact pipe-delimited prompt (~65% fewer tokens than verbose JSON)
 * grounded in real fetched website metadata and the user's natural-language instruction.
 */
export function buildAiOrganizePrompt(
  items: readonly LibraryItem[],
  siteMetaByCanonical: Readonly<Record<string, SiteMeta>>,
  instruction: string,
  prebuiltUnits?: readonly AiPromptUnit[],
): string {
  const goal = instruction.trim() || defaultInstruction();
  const units =
    prebuiltUnits ?? buildCompactPromptUnits(items, siteMetaByCanonical);

  return [
    "你是书签信息架构师。请按要求归类以下书签（格式：id|标题|域名路径|网页简介）。",
    `要求：${goal}`,
    "输出规则：严格逐行输出，每行用 | 分隔 4 列：id|一级/二级分类|标签1,标签2|15字内纯文本中文用途",
    "禁止输出表头、序号、解释、代码块或 Markdown 链接；id 必须原样一致；同领域复用相同分类名；禁用「其他/杂项/网站」。",
    ...units.map((u) => u.line),
  ].join("\n");
}

function normalizeCategory(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .replace(/^#+/, "")
    .replace(/\s*[>→|\\-]\s*/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^\/|\/$/g, "")
    .slice(0, 32);
}

function normalizeTags(raw: unknown, category: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (val: string) => {
    const t = val.trim().replace(/^#+/, "").slice(0, 24);
    if (!t) return;
    const low = t.toLowerCase();
    if (seen.has(low)) return;
    seen.add(low);
    out.push(t);
  };
  if (category) add(category);
  const parts = Array.isArray(raw)
    ? raw.filter((x): x is string => typeof x === "string")
    : typeof raw === "string"
      ? raw.split(/[,，、;；]/)
      : [];
  for (const p of parts) {
    add(p);
    if (out.length >= 4) break;
  }
  return out;
}

function cleanSummary(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\s*\[[^\]]+\]\([^)]+\)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

function unwrapEnvelope(text: string): string {
  let inner = text.trim();
  if (inner.startsWith("{")) {
    try {
      const obj = JSON.parse(inner) as Record<string, unknown>;
      if (typeof obj.response === "string" && !Array.isArray(obj.items)) {
        inner = obj.response.trim();
      }
    } catch {
      // Not a JSON envelope
    }
  }
  const fence = inner.match(/```(?:json|text|csv)?\s*([\s\S]*?)```/i);
  return fence && fence[1] ? fence[1].trim() : inner;
}

/**
 * Parses AI model output in either ultra-compact pipe-line format (`id|cat|tags|summary[|title]`)
 * OR structured JSON (`{"items":[...]}` / Gemini CLI `{"response":"..."}` envelope).
 */
export function parseAiOrganizeResponse(
  rawText: string,
  allowedIds?: ReadonlySet<string>,
): AiItemSuggestion[] {
  const body = unwrapEnvelope(rawText);
  if (!body) throw new Error(t("run.noOutput"));

  const results: AiItemSuggestion[] = [];
  const seen = new Set<string>();

  const pushItem = (
    id: string,
    catRaw: unknown,
    tagsRaw: unknown,
    titleRaw: unknown,
    summaryRaw: unknown,
  ) => {
    const cleanId = id.trim();
    if (!cleanId || seen.has(cleanId)) return;
    if (allowedIds && !allowedIds.has(cleanId)) return;
    const category = normalizeCategory(catRaw);
    const tags = normalizeTags(tagsRaw, category);
    seen.add(cleanId);
    results.push({
      id: cleanId,
      category: category || tags[0] || "未分类",
      tags,
      cleanTitle:
        typeof titleRaw === "string" ? titleRaw.trim().slice(0, 120) : "",
      summary: cleanSummary(summaryRaw),
    });
  };

  // 1. JSON format ({"items":[...]} or {"r":[[...]]})
  if (body.startsWith("{") || body.startsWith("[")) {
    try {
      const parsed = JSON.parse(body) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object"
          ? ((parsed as Record<string, unknown>).items ??
            (parsed as Record<string, unknown>).r)
          : null;
      if (Array.isArray(arr)) {
        for (const row of arr) {
          if (Array.isArray(row) && row.length >= 4) {
            pushItem(String(row[0] ?? ""), row[1], row[2], row[4] ? row[3] : "", row[4] ?? row[3]);
          } else if (row && typeof row === "object") {
            const rec = row as Record<string, unknown>;
            pushItem(
              typeof rec.id === "string" ? rec.id : "",
              rec.category,
              rec.tags,
              rec.cleanTitle,
              rec.summary,
            );
          }
        }
        return results;
      }
    } catch {
      // Fall through to pipe-line parser
    }
  }

  // 2. Ultra-compact pipe-delimited lines: id|cat|tags|summary (or optional 5th col cleanTitle)
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[-*•]\s*/, "");
    if (!line || !line.includes("|")) continue;
    const cols = line.split("|").map((c) => c.trim());
    if (cols.length < 3) continue;
    const [id, cat, tags, col4 = "", col5 = ""] = cols;
    if (!id || id.toLowerCase() === "id") continue;
    pushItem(id, cat, tags, col5 ? col4 : "", col5 || col4);
  }

  if (results.length === 0) {
    throw new Error(t("run.parse"));
  }
  return results;
}

/** Expands domain-clustered unit suggestions back onto every individual bookmark ID. */
export function expandUnitSuggestions(
  unitSuggestions: readonly AiItemSuggestion[],
  units: readonly AiPromptUnit[],
): AiItemSuggestion[] {
  const unitMap = new Map(units.map((u) => [u.unitId, u.itemIds]));
  const out: AiItemSuggestion[] = [];
  for (const sug of unitSuggestions) {
    const memberIds = unitMap.get(sug.id) ?? [sug.id];
    for (const itemId of memberIds) {
      out.push({ ...sug, id: itemId });
    }
  }
  return out;
}

function mergeNoteWithSummary(
  existingNote: string | undefined,
  summary: string,
): string | undefined {
  const clean = summary.trim();
  if (!clean) return existingNote;
  const current = (existingNote ?? "").trim();
  if (!current) return `${AI_NOTE_PREFIX}${clean}`;
  const lines = current
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith(AI_NOTE_PREFIX));
  return lines.length === 0
    ? `${AI_NOTE_PREFIX}${clean}`
    : `${AI_NOTE_PREFIX}${clean}\n${lines.join("\n")}`;
}

export function isSiteMetaDead(meta: SiteMeta | undefined): boolean {
  if (!meta) return false;
  if (meta.status === 404 || meta.status === 410) return true;
  return Boolean(
    !meta.ok &&
      meta.error &&
      /NXDOMAIN|nodename nor servname|Name or service not known|ENOTFOUND/i.test(
        meta.error,
      ),
  );
}

/**
 * Builds a previewable, non-destructive `AiOrganizePlan` combining AI semantic suggestions,
 * fast local title cleanup, and fetched website dead-link diagnostics, with full rollback support.
 */
export function buildAiOrganizePlan(params: {
  providerUsed: ResolvedAiProvider;
  providerInstanceId?: string;
  providerDisplayName?: string;
  instruction: string;
  items: readonly LibraryItem[];
  suggestions: readonly AiItemSuggestion[];
  siteMetaByCanonical: Readonly<Record<string, SiteMeta>>;
  currentUserData: UserData;
  cachedHitCount?: number;
  elapsedMs?: number;
  fallbackNotice?: () => string;
}): AiOrganizePlan {
  const itemMap = new Map(params.items.map((i) => [i.id, i]));
  const diffItems: AiOrganizeDiffItem[] = [];
  const deadSet = new Set<string>();
  const userDataPatch: UserData = {};
  const previousUserData: UserData = {};
  const createdIds: string[] = [];

  for (const meta of Object.values(params.siteMetaByCanonical)) {
    if (isSiteMetaDead(meta)) deadSet.add(meta.canonicalUrl);
  }

  for (const sug of params.suggestions) {
    const item = itemMap.get(sug.id);
    if (!item) continue;

    const existingMeta = params.currentUserData[item.id];
    const beforeTags = Array.from(
      new Set([...item.tags, ...(existingMeta?.tags ?? [])]),
    );
    const meta = params.siteMetaByCanonical[item.canonicalUrl];
    const siteDead = isSiteMetaDead(meta);

    const seenLow = new Set<string>();
    const afterTags: string[] = [];
    for (const t of sug.tags) {
      const low = t.toLowerCase();
      if (!seenLow.has(low)) {
        seenLow.add(low);
        afterTags.push(t);
      }
    }
    if (siteDead && !seenLow.has("待清理")) {
      afterTags.push("待清理");
    }

    const beforeLow = new Set(beforeTags.map((t) => t.toLowerCase()));
    const afterLow = new Set(afterTags.map((t) => t.toLowerCase()));
    const addedTags = afterTags.filter((t) => !beforeLow.has(t.toLowerCase()));
    const removedTags = beforeTags.filter((t) => !afterLow.has(t.toLowerCase()));
    const localClean = cleanBookmarkTitle(
      item.title,
      item.host,
      item.canonicalUrl,
    )?.cleaned;
    const afterTitle = sug.cleanTitle || localClean || item.title;
    const beforeNote = existingMeta?.note ?? item.note;
    const nextNote = mergeNoteWithSummary(beforeNote, sug.summary);
    const sourceIds = Array.from(new Set(item.occurrences.map((o) => o.sourceId)));
    const changeTypes: AiChangeType[] = [];
    if (afterTitle !== item.title) changeTypes.push("title");
    if (addedTags.length > 0 || removedTags.length > 0) changeTypes.push("tags");
    if (sug.summary.trim().length > 0 && nextNote !== beforeNote) {
      changeTypes.push("summary");
    }
    if (siteDead) changeTypes.push("dead");

    if (existingMeta) {
      previousUserData[item.id] = cloneMeta(existingMeta);
    } else {
      createdIds.push(item.id);
    }

    userDataPatch[item.id] = {
      ...(existingMeta ? cloneMeta(existingMeta) : {}),
      tags: afterTags,
      title: afterTitle,
      ...(nextNote !== undefined ? { note: nextNote } : {}),
    };

    diffItems.push({
      itemId: item.id,
      url: item.url,
      canonicalUrl: item.canonicalUrl,
      host: item.host,
      sourceIds,
      beforeTitle: item.title,
      afterTitle,
      category: sug.category,
      beforeTags,
      afterTags,
      addedTags,
      removedTags,
      ...(beforeNote !== undefined ? { beforeNote } : {}),
      ...(nextNote !== undefined ? { afterNote: nextNote } : {}),
      summary: sug.summary,
      changeTypes,
      siteStatus: meta?.status ?? null,
      siteDead,
      siteFetched: Boolean(meta),
    });
  }

  const fetchedSiteCount = Object.values(params.siteMetaByCanonical).filter(
    (m) => m.ok || m.status !== null,
  ).length;

  return {
    providerUsed: params.providerUsed,
    ...(params.providerInstanceId
      ? { providerInstanceId: params.providerInstanceId }
      : {}),
    ...(params.providerDisplayName
      ? { providerDisplayName: params.providerDisplayName }
      : {}),
    instruction: params.instruction,
    items: diffItems,
    deadCanonicalUrls: Array.from(deadSet),
    fetchedSiteCount,
    cachedHitCount: params.cachedHitCount ?? 0,
    elapsedMs: params.elapsedMs ?? 0,
    fallbackNotice: params.fallbackNotice,
    userDataPatch,
    previousUserData,
    createdIds,
  };
}

function matchesSearchField(text: string | undefined, q: string): boolean {
  if (!text) return false;
  if (text.toLowerCase().includes(q)) return true;
  if (/^[a-z]{2,}$/.test(q) && matchesPinyinQuery(text, q)) return true;
  return false;
}

export interface AiIndexedDiffItem {
  item: AiOrganizeDiffItem;
  /** 1-based position in the full pending plan. */
  index: number;
}

/**
 * Filters AI suggestion diff items by source, change type, selection state, and free-text / `#index` search,
 * preserving each item's original 1-based index inside the full plan.
 */
export function filterAiPlanItemsIndexed(
  items: readonly AiOrganizeDiffItem[],
  filter: AiPlanFilter = {},
): AiIndexedDiffItem[] {
  const sourceId = filter.sourceId && filter.sourceId !== "all" ? filter.sourceId : null;
  const changeType = filter.changeType && filter.changeType !== "all" ? filter.changeType : null;
  const selectionState = filter.selectionState ?? "all";
  const excluded = filter.excludedIds;
  const q = (filter.query ?? "").trim().toLowerCase();
  const indexMatch = q.match(/^#(\d+)$/);
  const targetIndex = indexMatch ? Number(indexMatch[1]) : null;

  const out: AiIndexedDiffItem[] = [];
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    const oneBased = i + 1;
    if (sourceId && !item.sourceIds.includes(sourceId)) continue;
    if (changeType && !item.changeTypes.includes(changeType)) continue;
    if (selectionState === "selected" && excluded?.has(item.itemId)) continue;
    if (selectionState === "excluded" && !excluded?.has(item.itemId)) continue;

    if (q) {
      const hitIndex = targetIndex !== null && oneBased === targetIndex;
      const hitText =
        matchesSearchField(item.beforeTitle, q) ||
        matchesSearchField(item.afterTitle, q) ||
        matchesSearchField(item.host, q) ||
        matchesSearchField(item.url, q) ||
        matchesSearchField(item.category, q) ||
        matchesSearchField(item.summary, q) ||
        matchesSearchField(item.beforeNote, q) ||
        matchesSearchField(item.afterNote, q) ||
        matchesSearchField(item.itemId, q) ||
        item.beforeTags.some((tag) => matchesSearchField(tag, q)) ||
        item.afterTags.some((tag) => matchesSearchField(tag, q));
      if (!hitIndex && !hitText) continue;
    }

    out.push({ item, index: oneBased });
  }
  return out;
}

/**
 * Filters AI suggestion diff items by source, change type, selection state, and free-text / `#index` search.
 */
export function filterAiPlanItems(
  items: readonly AiOrganizeDiffItem[],
  filter: AiPlanFilter = {},
): AiOrganizeDiffItem[] {
  return filterAiPlanItemsIndexed(items, filter).map((entry) => entry.item);
}

/**
 * Builds an exact batch `AiOrganizePlan` containing ONLY the selected item IDs,
 * with a clean rollback snapshot (`previousUserData` / `createdIds`) scoped exclusively
 * to those selected items so unselected items are never modified or reverted.
 */
export function selectAiOrganizePlan(
  plan: AiOrganizePlan,
  selectedIds: ReadonlySet<string> | readonly string[],
  liveUserData?: UserData,
): AiOrganizePlan {
  const selectedSet =
    selectedIds instanceof Set ? selectedIds : new Set(selectedIds);
  const selectedItems = plan.items.filter((item) => selectedSet.has(item.itemId));
  const createdLookup = new Set(plan.createdIds);
  const userDataPatch: UserData = {};
  const previousUserData: UserData = {};
  const createdIds: string[] = [];
  const deadSet = new Set<string>();

  for (const item of selectedItems) {
    const patch = plan.userDataPatch[item.itemId];
    if (!patch) continue;

    if (item.siteDead) deadSet.add(item.canonicalUrl);

    if (liveUserData) {
      const liveMeta = liveUserData[item.itemId];
      if (liveMeta) {
        previousUserData[item.itemId] = cloneMeta(liveMeta);
      } else {
        createdIds.push(item.itemId);
      }
      userDataPatch[item.itemId] = {
        ...(liveMeta ? cloneMeta(liveMeta) : {}),
        ...(patch.tags !== undefined ? { tags: [...patch.tags] } : {}),
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.note !== undefined ? { note: patch.note } : {}),
      };
    } else {
      userDataPatch[item.itemId] = cloneMeta(patch);
      if (plan.previousUserData[item.itemId]) {
        previousUserData[item.itemId] = cloneMeta(plan.previousUserData[item.itemId]!);
      } else if (createdLookup.has(item.itemId)) {
        createdIds.push(item.itemId);
      }
    }
  }

  return {
    ...plan,
    items: selectedItems,
    deadCanonicalUrls: Array.from(deadSet),
    userDataPatch,
    previousUserData,
    createdIds,
  };
}

/**
 * Returns the remaining pending AI plan after removing items already applied in a batch,
 * or `null` if every item in the plan has now been applied.
 */
export function removeItemsFromAiPlan(
  plan: AiOrganizePlan,
  appliedIds: ReadonlySet<string> | readonly string[],
): AiOrganizePlan | null {
  const appliedSet =
    appliedIds instanceof Set ? appliedIds : new Set(appliedIds);
  const remainingIds = plan.items
    .map((item) => item.itemId)
    .filter((id) => !appliedSet.has(id));
  if (remainingIds.length === 0) return null;
  return selectAiOrganizePlan(plan, remainingIds);
}

export function applyAiOrganizePlan(base: UserData, plan: AiOrganizePlan): UserData {
  const next: UserData = {};
  for (const [id, meta] of Object.entries(base)) next[id] = cloneMeta(meta);
  for (const [id, patch] of Object.entries(plan.userDataPatch))
    next[id] = cloneMeta(patch);
  return next;
}

export function revertAiOrganizePlan(
  current: UserData,
  plan: AiOrganizePlan,
): UserData {
  const next: UserData = {};
  for (const [id, meta] of Object.entries(current)) next[id] = cloneMeta(meta);
  const created = new Set(plan.createdIds);
  for (const id of Object.keys(plan.userDataPatch)) {
    if (created.has(id)) delete next[id];
    else if (plan.previousUserData[id])
      next[id] = cloneMeta(plan.previousUserData[id]!);
  }
  return next;
}
