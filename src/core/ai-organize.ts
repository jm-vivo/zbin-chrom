import { fnv1aHex } from "./hash";
import { cleanBookmarkTitle } from "./organizer";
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
  beforeTitle: string;
  afterTitle: string;
  category: string;
  beforeTags: string[];
  afterTags: string[];
  addedTags: string[];
  summary: string;
  siteStatus: number | null;
  siteDead: boolean;
  siteFetched: boolean;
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
  fallbackNotice?: string;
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
    label: "标准二级分类 + 中文摘要（推荐）",
    instruction:
      "按专业二级分类整理（如 开发/前端框架、AI/大模型工具、设计/UI灵感、效率/文档协作、云原生/运维、学习/技术文档、社区/技术资讯），禁用「其他/杂项/网站」；补 2~3 个精准标签与 15 字内中文用途摘要。",
  },
  {
    id: "work-life",
    label: "工作研发 / 学习 / 设计 / 效率 / 生活",
    instruction:
      "按「工作研发、个人学习、设计参考、效率工具、休闲阅读」五大域加精准二级子类整理，补充简短中文用途说明。",
  },
  {
    id: "tech-stack",
    label: "按技术栈精细打标",
    instruction:
      "按具体技术栈与场景分类（如 前端/React、底层/Rust、后端/Go、AI/Agent、云原生/运维、设计/系统），提取精准技术标签并说明参考价值。",
  },
  {
    id: "minimal-clean",
    label: "极简 8 大类 · 强力精简",
    instruction:
      "全库收敛在 8 个以内的标准二级分类，给出简明精准的标签与 12 字内中文描述。",
  },
];

export const DEFAULT_AI_INSTRUCTION = AI_ORGANIZE_PRESETS[0]!.instruction;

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
  return fnv1aHex((instruction.trim() || DEFAULT_AI_INSTRUCTION).toLowerCase());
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
  const goal = instruction.trim() || DEFAULT_AI_INSTRUCTION;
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
  if (!body) throw new Error("AI 模型返回为空");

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
    throw new Error("无法从 AI 输出中解析分类结果");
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
  fallbackNotice?: string;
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
    const addedTags = afterTags.filter((t) => !beforeLow.has(t.toLowerCase()));
    const localClean = cleanBookmarkTitle(
      item.title,
      item.host,
      item.canonicalUrl,
    )?.cleaned;
    const afterTitle = sug.cleanTitle || localClean || item.title;
    const nextNote = mergeNoteWithSummary(
      existingMeta?.note ?? item.note,
      sug.summary,
    );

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
      beforeTitle: item.title,
      afterTitle,
      category: sug.category,
      beforeTags,
      afterTags,
      addedTags,
      summary: sug.summary,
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
