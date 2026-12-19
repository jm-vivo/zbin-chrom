import type { LibraryItem, UserData, UserItemMeta } from "./types";

export type AiProviderChoice = "auto" | "openai" | "google";
export type ResolvedAiProvider = "openai" | "google";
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
  finalUrl?: string;
  siteTitle?: string;
  description?: string;
  keywords?: string[];
  h1?: string;
  snippet?: string;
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
  instruction: string;
  items: AiOrganizeDiffItem[];
  deadCanonicalUrls: string[];
  fetchedSiteCount: number;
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
      "基于每个网站的真实页面内容，建立清晰统一的专业二级分类（例如：开发/前端框架、开发/系统与后端、AI/大模型与Agent、设计/视觉与UI、效率/文档协作、云原生/部署运维、学习/技术文档、阅读/书籍文章、社区/技术资讯、影音/视频播客），拒绝笼统的「其他/网站/工具」；为每条书签精简规范标题，打 2~3 个精准标签，并写一句 30 字以内的中文用途摘要。",
  },
  {
    id: "work-life",
    label: "工作研发 / 学习 / 设计 / 效率 / 生活 五大域",
    instruction:
      "按「工作研发、个人学习、设计参考、效率工具、休闲阅读」五大一级域加精准二级子类整理，标题统一简洁可读，为每条书签补充一句中文核心用途说明，方便以后通过自然语言搜索找到。",
  },
  {
    id: "tech-stack",
    label: "按技术栈精细打标",
    instruction:
      "面向软件工程师视角，根据网站真实内容按具体技术栈与场景分类（如 前端/React、前端/TypeScript、底层/Rust、后端/Go、AI/Agent、AI/模型平台、云原生/运维、设计/系统），提取核心技术关键词作为标签，并总结该页面的具体参考价值。",
  },
  {
    id: "minimal-clean",
    label: "极简精炼 · 强力清洗标题",
    instruction:
      "保持分类极简克制（全库收敛在 8 个以内的标准分类内），重点清洗冗长、杂乱或无意义的网页标题为 15 字以内的精准名称，并补充一句简明中文描述。",
  },
];

export const DEFAULT_AI_INSTRUCTION = AI_ORGANIZE_PRESETS[0]!.instruction;

export const AI_OUTPUT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "category", "tags", "cleanTitle", "summary"],
        properties: {
          id: { type: "string" },
          category: { type: "string" },
          tags: {
            type: "array",
            items: { type: "string" },
          },
          cleanTitle: { type: "string" },
          summary: { type: "string" },
        },
      },
    },
  },
};

function cloneMeta(meta: UserItemMeta): UserItemMeta {
  return {
    ...meta,
    ...(meta.tags ? { tags: [...meta.tags] } : {}),
  };
}

function truncateText(text: string | undefined, maxLen: number): string {
  if (!text) return "";
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

/**
 * Builds the structured prompt sent to the local OpenAI (Codex) or Google (Gemini) account model.
 * Feeds real fetched website metadata so classification is grounded in actual page content.
 */
export function buildAiOrganizePrompt(
  items: readonly LibraryItem[],
  siteMetaByCanonical: Readonly<Record<string, SiteMeta>>,
  instruction: string,
): string {
  const userGoal = instruction.trim() || DEFAULT_AI_INSTRUCTION;

  const payload = items.map((item) => {
    const meta = siteMetaByCanonical[item.canonicalUrl];
    const folder = item.occurrences[0]?.folderPath.join("/") ?? "";
    const entry: Record<string, unknown> = {
      id: item.id,
      title: truncateText(item.title, 100),
      url: truncateText(item.canonicalUrl || item.url, 180),
      host: item.host,
    };
    if (folder) entry.folder = truncateText(folder, 60);
    if (item.tags.length > 0) entry.existingTags = item.tags;
    if (meta) {
      if (meta.status !== null) entry.httpStatus = meta.status;
      if (meta.siteTitle) entry.siteTitle = truncateText(meta.siteTitle, 100);
      if (meta.description)
        entry.siteDesc = truncateText(meta.description, 180);
      if (meta.h1) entry.siteH1 = truncateText(meta.h1, 80);
      if (meta.snippet && !meta.description) {
        entry.siteSnippet = truncateText(meta.snippet, 160);
      }
      if (meta.keywords && meta.keywords.length > 0) {
        entry.siteKeywords = meta.keywords.slice(0, 6);
      }
    }
    return entry;
  });

  return [
    "你是「书签中枢」的专业信息架构师，负责把杂乱的跨浏览器书签整理为标准、精准、易检索的知识库。",
    "",
    "【用户的自然语言整理要求（最高优先级）】",
    userGoal,
    "",
    "【严格输出规范】",
    "1. 只返回严格合法的 JSON 对象，不要包含任何解释、前后缀或 Markdown 代码块，结构为：",
    '   {"items":[{"id":"原样返回输入id","category":"一级域/二级子类","tags":["标签1","标签2"],"cleanTitle":"规范简洁标题","summary":"一句话中文网站用途摘要"}]}',
    "2. 必须覆盖输入的每一条书签，id 必须逐字一致，不可遗漏或编造 id。",
    "3. category 必须是标准化二级分类（用 / 分隔，例如「开发/前端框架」「AI/大模型工具」「设计/UI灵感」「效率/文档协作」），严禁使用「其他」「杂项」「网站」「默认」等笼统分类；同领域同类站点必须复用完全一致的 category 命名。",
    "4. tags 给 2~3 个高区分度标签（不含 # 号，不要重复 category 的完全相同字符串），中英文术语保持统一规范。",
    "5. cleanTitle 去除未读数、副本标记、站点冗长副标题，保留清晰主体名称；若原标题已经清晰准确则保持简洁。",
    "6. summary 必须优先基于 siteDesc / siteTitle / siteH1 / siteSnippet 真实网站信息，用 1 句 12~36 字的纯文本简体中文说明这个网站的真实用途或内容，不要附带 Markdown 链接或引用。",
    "",
    "【待整理书签数据（JSON）】",
    JSON.stringify(payload),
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

function normalizeTagList(raw: unknown, category: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  const pushTag = (candidate: string) => {
    const cleaned = candidate.trim().replace(/^#+/, "").slice(0, 24);
    if (!cleaned) return;
    const lower = cleaned.toLowerCase();
    if (seen.has(lower)) return;
    seen.add(lower);
    out.push(cleaned);
  };

  if (category) {
    pushTag(category);
  }

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") {
        pushTag(item);
        if (out.length >= 4) break;
      }
    }
  }
  return out;
}

function extractJsonObject(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error("AI 模型返回为空");
  }

  // 1. Direct JSON parse (handles raw JSON & Gemini CLI `{ "response": "..." }` envelope)
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const rec = parsed as Record<string, unknown>;
      if (typeof rec.response === "string" && !Array.isArray(rec.items)) {
        return extractJsonObject(rec.response);
      }
      return parsed;
    }
  } catch {
    // Fall through to fenced/brace extraction
  }

  // 2. Markdown ```json ... ``` fenced block
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim()) as unknown;
    } catch {
      // Continue
    }
  }

  // 3. First outermost `{ ... }` slice
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start !== -1 && end > start) {
    const slice = trimmed.slice(start, end + 1);
    return JSON.parse(slice) as unknown;
  }

  throw new Error("无法从 AI 输出中解析结构化 JSON");
}

/**
 * Parses raw stdout / JSON output from OpenAI Codex CLI or Google Gemini CLI
 * into validated, normalized `AiItemSuggestion[]`.
 */
export function parseAiOrganizeResponse(
  rawText: string,
  allowedIds?: ReadonlySet<string>,
): AiItemSuggestion[] {
  const parsed = extractJsonObject(rawText);
  let arr: unknown[] | null = null;

  if (Array.isArray(parsed)) {
    arr = parsed;
  } else if (parsed && typeof parsed === "object") {
    const rec = parsed as Record<string, unknown>;
    if (Array.isArray(rec.items)) {
      arr = rec.items;
    }
  }

  if (!arr) {
    throw new Error("AI 返回的 JSON 缺少 items 数组");
  }

  const results: AiItemSuggestion[] = [];
  const seenIds = new Set<string>();

  for (const raw of arr) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const rec = raw as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (!id || seenIds.has(id)) continue;
    if (allowedIds && !allowedIds.has(id)) continue;

    const category = normalizeCategory(rec.category);
    const tags = normalizeTagList(rec.tags, category);
    const cleanTitle =
      typeof rec.cleanTitle === "string" ? rec.cleanTitle.trim().slice(0, 120) : "";
    const summary =
      typeof rec.summary === "string"
        ? rec.summary
            .replace(/\s*\[[^\]]+\]\([^)]+\)\s*/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 160)
        : "";

    seenIds.add(id);
    results.push({
      id,
      category: category || tags[0] || "未分类",
      tags,
      cleanTitle,
      summary,
    });
  }

  return results;
}

const AI_NOTE_PREFIX = "[AI摘要] ";

function mergeNoteWithSummary(
  existingNote: string | undefined,
  summary: string,
): string | undefined {
  const cleanSummary = summary.trim();
  if (!cleanSummary) return existingNote;

  const current = (existingNote ?? "").trim();
  if (!current) return `${AI_NOTE_PREFIX}${cleanSummary}`;

  // Replace previous AI summary line cleanly while preserving any user-written manual notes
  const lines = current
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith(AI_NOTE_PREFIX));

  if (lines.length === 0) {
    return `${AI_NOTE_PREFIX}${cleanSummary}`;
  }
  return `${AI_NOTE_PREFIX}${cleanSummary}\n${lines.join("\n")}`;
}

export function isSiteMetaDead(meta: SiteMeta | undefined): boolean {
  if (!meta) return false;
  if (meta.status === 404 || meta.status === 410) return true;
  if (
    !meta.ok &&
    meta.error &&
    /NXDOMAIN|nodename nor servname|Name or service not known|ENOTFOUND/i.test(
      meta.error,
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Converts AI item suggestions + real website metadata into a previewable,
 * non-destructive `AiOrganizePlan` with full rollback metadata.
 */
export function buildAiOrganizePlan(params: {
  providerUsed: ResolvedAiProvider;
  instruction: string;
  items: readonly LibraryItem[];
  suggestions: readonly AiItemSuggestion[];
  siteMetaByCanonical: Readonly<Record<string, SiteMeta>>;
  currentUserData: UserData;
  fallbackNotice?: string;
}): AiOrganizePlan {
  const itemMap = new Map<string, LibraryItem>(
    params.items.map((item) => [item.id, item]),
  );

  const diffItems: AiOrganizeDiffItem[] = [];
  const deadSet = new Set<string>();
  const userDataPatch: UserData = {};
  const previousUserData: UserData = {};
  const createdIds: string[] = [];

  for (const meta of Object.values(params.siteMetaByCanonical)) {
    if (isSiteMetaDead(meta)) {
      deadSet.add(meta.canonicalUrl);
    }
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

    // Build standardized tag list: AI standardized category + tags, preserving manual non-generic tags
    const seenLower = new Set<string>();
    const afterTags: string[] = [];
    for (const t of sug.tags) {
      const lower = t.toLowerCase();
      if (!seenLower.has(lower)) {
        seenLower.add(lower);
        afterTags.push(t);
      }
    }
    if (siteDead && !seenLower.has("待清理")) {
      seenLower.add("待清理");
      afterTags.push("待清理");
    }
    const beforeLower = new Set(beforeTags.map((t) => t.toLowerCase()));
    const addedTags = afterTags.filter((t) => !beforeLower.has(t.toLowerCase()));

    const afterTitle = sug.cleanTitle || item.title;
    const nextNote = mergeNoteWithSummary(existingMeta?.note ?? item.note, sug.summary);

    if (existingMeta) {
      previousUserData[item.id] = cloneMeta(existingMeta);
    } else {
      createdIds.push(item.id);
    }

    const patched: UserItemMeta = {
      ...(existingMeta ? cloneMeta(existingMeta) : {}),
      tags: afterTags,
      title: afterTitle,
      ...(nextNote !== undefined ? { note: nextNote } : {}),
    };
    userDataPatch[item.id] = patched;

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
    instruction: params.instruction,
    items: diffItems,
    deadCanonicalUrls: Array.from(deadSet),
    fetchedSiteCount,
    fallbackNotice: params.fallbackNotice,
    userDataPatch,
    previousUserData,
    createdIds,
  };
}

/**
 * Applies an `AiOrganizePlan` immutably onto `UserData`.
 */
export function applyAiOrganizePlan(
  base: UserData,
  plan: AiOrganizePlan,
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
 * Reverts an applied `AiOrganizePlan` back to its exact pre-organization state.
 */
export function revertAiOrganizePlan(
  current: UserData,
  plan: AiOrganizePlan,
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
