import { fnv1aHex } from "./hash";
import { hostOf } from "./normalize";
import type { BrowserKind, LibraryItem, Source, UserData } from "./types";

export interface AutoTagRuleMatch {
  host?: string;
  pathIncludes?: string;
  titleIncludes?: string;
  sourceBrowser?: BrowserKind;
}

export interface AutoTagRule {
  id: string;
  name: string;
  enabled: boolean;
  match: AutoTagRuleMatch;
  addTags: string[];
}

export interface ApplyRulesResult {
  userData: UserData;
  taggedCount: number;
  tagsAdded: number;
}

export interface Collection {
  id: string;
  name: string;
  parentId?: string;
  itemIds: string[];
  createdAt: number;
}

export interface CreateCollectionOptions {
  id?: string;
  parentId?: string;
  itemIds?: readonly string[];
  createdAt?: number;
}

export const DEFAULT_AUTO_TAG_RULES: readonly AutoTagRule[] = [
  {
    id: "rule-github",
    name: "GitHub → dev",
    enabled: true,
    match: { host: "github.com" },
    addTags: ["dev"],
  },
  {
    id: "rule-gitlab",
    name: "GitLab → dev",
    enabled: true,
    match: { host: "gitlab.com" },
    addTags: ["dev"],
  },
  {
    id: "rule-stackoverflow",
    name: "Stack Overflow → dev",
    enabled: true,
    match: { host: "stackoverflow.com" },
    addTags: ["dev"],
  },
  {
    id: "rule-juejin",
    name: "掘金 → dev",
    enabled: true,
    match: { host: "juejin.cn" },
    addTags: ["dev"],
  },
  {
    id: "rule-mdn",
    name: "MDN → docs",
    enabled: true,
    match: { host: "developer.mozilla.org" },
    addTags: ["docs"],
  },
  {
    id: "rule-readthedocs",
    name: "Read the Docs → docs",
    enabled: true,
    match: { host: "readthedocs.io" },
    addTags: ["docs"],
  },
  {
    id: "rule-figma",
    name: "Figma → design",
    enabled: true,
    match: { host: "figma.com" },
    addTags: ["design"],
  },
  {
    id: "rule-dribbble",
    name: "Dribbble → design",
    enabled: true,
    match: { host: "dribbble.com" },
    addTags: ["design"],
  },
  {
    id: "rule-anthropic",
    name: "Anthropic Docs → ai",
    enabled: true,
    match: { host: "docs.anthropic.com" },
    addTags: ["ai"],
  },
  {
    id: "rule-openai",
    name: "OpenAI Platform → ai",
    enabled: true,
    match: { host: "platform.openai.com" },
    addTags: ["ai"],
  },
  {
    id: "rule-google-ai",
    name: "Google AI → ai",
    enabled: true,
    match: { host: "ai.google.dev" },
    addTags: ["ai"],
  },
  {
    id: "rule-huggingface",
    name: "Hugging Face → ai",
    enabled: true,
    match: { host: "huggingface.co" },
    addTags: ["ai"],
  },
  {
    id: "rule-weread",
    name: "微信读书 → 读书",
    enabled: true,
    match: { host: "weread.qq.com" },
    addTags: ["读书"],
  },
  {
    id: "rule-douban-book",
    name: "豆瓣读书 → 读书",
    enabled: true,
    match: { host: "book.douban.com" },
    addTags: ["读书"],
  },
  {
    id: "rule-feishu",
    name: "飞书 → 协作",
    enabled: true,
    match: { host: "feishu.cn" },
    addTags: ["协作"],
  },
  {
    id: "rule-bilibili",
    name: "哔哩哔哩 → 视频",
    enabled: true,
    match: { host: "bilibili.com" },
    addTags: ["视频"],
  },
  {
    id: "rule-nsh",
    name: "Native Shell → docs",
    enabled: true,
    match: { host: "nsh.dev" },
    addTags: ["docs"],
  },
  {
    id: "rule-npmjs",
    name: "npm → dev",
    enabled: true,
    match: { host: "npmjs.com" },
    addTags: ["dev"],
  },
  {
    id: "rule-crates",
    name: "crates.io → dev",
    enabled: true,
    match: { host: "crates.io" },
    addTags: ["dev"],
  },
  {
    id: "rule-pkg-go",
    name: "Go Packages → docs",
    enabled: true,
    match: { host: "pkg.go.dev" },
    addTags: ["docs"],
  },
  {
    id: "rule-react",
    name: "React → docs",
    enabled: true,
    match: { host: "react.dev" },
    addTags: ["docs"],
  },
  {
    id: "rule-vuejs",
    name: "Vue.js → docs",
    enabled: true,
    match: { host: "vuejs.org" },
    addTags: ["docs"],
  },
  {
    id: "rule-typescriptlang",
    name: "TypeScript → docs",
    enabled: true,
    match: { host: "typescriptlang.org" },
    addTags: ["docs"],
  },
  {
    id: "rule-tailwindcss",
    name: "Tailwind CSS → docs",
    enabled: true,
    match: { host: "tailwindcss.com" },
    addTags: ["docs"],
  },
  {
    id: "rule-vercel",
    name: "Vercel → 云服务",
    enabled: true,
    match: { host: "vercel.com" },
    addTags: ["云服务"],
  },
  {
    id: "rule-cloudflare",
    name: "Cloudflare → 云服务",
    enabled: true,
    match: { host: "cloudflare.com" },
    addTags: ["云服务"],
  },
  {
    id: "rule-aliyun",
    name: "阿里云 → 云服务",
    enabled: true,
    match: { host: "aliyun.com" },
    addTags: ["云服务"],
  },
  {
    id: "rule-tencent-cloud",
    name: "腾讯云 → 云服务",
    enabled: true,
    match: { host: "cloud.tencent.com" },
    addTags: ["云服务"],
  },
  {
    id: "rule-aws",
    name: "AWS → 云服务",
    enabled: true,
    match: { host: "aws.amazon.com" },
    addTags: ["云服务"],
  },
  {
    id: "rule-chatgpt",
    name: "ChatGPT → ai",
    enabled: true,
    match: { host: "chatgpt.com" },
    addTags: ["ai"],
  },
  {
    id: "rule-claude",
    name: "Claude → ai",
    enabled: true,
    match: { host: "claude.ai" },
    addTags: ["ai"],
  },
  {
    id: "rule-gemini",
    name: "Gemini → ai",
    enabled: true,
    match: { host: "gemini.google.com" },
    addTags: ["ai"],
  },
  {
    id: "rule-deepseek",
    name: "DeepSeek → ai",
    enabled: true,
    match: { host: "deepseek.com" },
    addTags: ["ai"],
  },
  {
    id: "rule-perplexity",
    name: "Perplexity → ai",
    enabled: true,
    match: { host: "perplexity.ai" },
    addTags: ["ai"],
  },
  {
    id: "rule-arxiv",
    name: "arXiv → ai",
    enabled: true,
    match: { host: "arxiv.org" },
    addTags: ["ai"],
  },
  {
    id: "rule-notion",
    name: "Notion → 协作",
    enabled: true,
    match: { host: "notion.so" },
    addTags: ["协作"],
  },
  {
    id: "rule-yuque",
    name: "语雀 → 协作",
    enabled: true,
    match: { host: "yuque.com" },
    addTags: ["协作"],
  },
  {
    id: "rule-linear",
    name: "Linear → 协作",
    enabled: true,
    match: { host: "linear.app" },
    addTags: ["协作"],
  },
  {
    id: "rule-docs-google",
    name: "Google Docs → 协作",
    enabled: true,
    match: { host: "docs.google.com" },
    addTags: ["协作"],
  },
  {
    id: "rule-behance",
    name: "Behance → design",
    enabled: true,
    match: { host: "behance.net" },
    addTags: ["design"],
  },
  {
    id: "rule-awwwards",
    name: "Awwwards → design",
    enabled: true,
    match: { host: "awwwards.com" },
    addTags: ["design"],
  },
  {
    id: "rule-mobbin",
    name: "Mobbin → design",
    enabled: true,
    match: { host: "mobbin.com" },
    addTags: ["design"],
  },
  {
    id: "rule-youtube",
    name: "YouTube → 视频",
    enabled: true,
    match: { host: "youtube.com" },
    addTags: ["视频"],
  },
  {
    id: "rule-v2ex",
    name: "V2EX → 社区",
    enabled: true,
    match: { host: "v2ex.com" },
    addTags: ["社区"],
  },
  {
    id: "rule-zhihu",
    name: "知乎 → 社区",
    enabled: true,
    match: { host: "zhihu.com" },
    addTags: ["社区"],
  },
  {
    id: "rule-hackernews",
    name: "Hacker News → 社区",
    enabled: true,
    match: { host: "news.ycombinator.com" },
    addTags: ["社区"],
  },
  {
    id: "rule-reddit",
    name: "Reddit → 社区",
    enabled: true,
    match: { host: "reddit.com" },
    addTags: ["社区"],
  },
  {
    id: "rule-x",
    name: "X (Twitter) → 社区",
    enabled: true,
    match: { host: "x.com" },
    addTags: ["社区"],
  },
  {
    id: "rule-wikipedia",
    name: "Wikipedia → 百科",
    enabled: true,
    match: { host: "wikipedia.org" },
    addTags: ["百科"],
  },
  {
    id: "rule-csdn",
    name: "CSDN → dev",
    enabled: true,
    match: { host: "csdn.net" },
    addTags: ["dev"],
  },
];

function matchesHost(itemHostLower: string, patternRaw: string): boolean {
  const pattern = patternRaw
    .trim()
    .toLowerCase()
    .replace(/^\*\./, "")
    .replace(/^www\./, "");
  if (!pattern || !itemHostLower) return false;
  return itemHostLower === pattern || itemHostLower.endsWith(`.${pattern}`);
}

function extractUrlPath(item: LibraryItem): string {
  const candidate = item.canonicalUrl || item.url;
  try {
    const parsed = new URL(candidate);
    return `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    return candidate.toLowerCase();
  }
}

function inferBrowserFromSourceId(sourceId: string): string {
  const idx = sourceId.indexOf(":");
  if (idx <= 0) return "";
  return sourceId.slice(0, idx).toLowerCase();
}

function matchesRule(
  item: LibraryItem,
  rule: AutoTagRule,
  sourceMap: Map<string, Source>,
): boolean {
  if (!rule.enabled) return false;

  const { host, pathIncludes, titleIncludes, sourceBrowser } = rule.match;
  const hasHost = Boolean(host && host.trim());
  const hasPath = Boolean(pathIncludes && pathIncludes.trim());
  const hasTitle = Boolean(titleIncludes && titleIncludes.trim());
  const hasBrowser = Boolean(sourceBrowser);

  if (!hasHost && !hasPath && !hasTitle && !hasBrowser) {
    return false;
  }

  if (hasHost) {
    const itemHost = (item.host || hostOf(item.canonicalUrl || item.url))
      .trim()
      .toLowerCase();
    if (!matchesHost(itemHost, host!)) return false;
  }

  if (hasPath) {
    const pathLower = extractUrlPath(item);
    if (!pathLower.includes(pathIncludes!.trim().toLowerCase())) return false;
  }

  if (hasTitle) {
    const titleLower = item.title.toLowerCase();
    if (!titleLower.includes(titleIncludes!.trim().toLowerCase())) return false;
  }

  if (hasBrowser) {
    const target = sourceBrowser!;
    const matched = item.occurrences.some((occ) => {
      const src = sourceMap.get(occ.sourceId);
      if (src) return src.browser === target;
      return inferBrowserFromSourceId(occ.sourceId) === target;
    });
    if (!matched) return false;
  }

  return true;
}

/**
 * Evaluates enabled auto-tag rules against a single library item and returns
 * newly suggested tags not already present on the item (case-insensitively deduplicated).
 */
export function evaluateRules(
  item: LibraryItem,
  rules: readonly AutoTagRule[],
  sources?: readonly Source[],
): string[] {
  const sourceMap = new Map<string, Source>(
    (sources ?? []).map((s) => [s.id, s]),
  );
  const existingLower = new Set<string>(
    item.tags.map((t) => t.trim().toLowerCase()).filter((t) => t.length > 0),
  );
  const suggested: string[] = [];

  for (const rule of rules) {
    if (!matchesRule(item, rule, sourceMap)) continue;
    for (const rawTag of rule.addTags) {
      const tag = rawTag.trim();
      if (!tag) continue;
      const lower = tag.toLowerCase();
      if (existingLower.has(lower)) continue;
      existingLower.add(lower);
      suggested.push(tag);
    }
  }

  return suggested;
}

/**
 * Non-destructively applies auto-tag rules across a library, returning an updated
 * `UserData` map along with counts of tagged items and total tags added.
 */
export function applyRulesToLibrary(
  items: readonly LibraryItem[],
  rules: readonly AutoTagRule[],
  userData: UserData,
  sources?: readonly Source[],
): ApplyRulesResult {
  const nextUserData: UserData = {};
  for (const [id, meta] of Object.entries(userData)) {
    nextUserData[id] = {
      ...meta,
      ...(meta.tags ? { tags: [...meta.tags] } : {}),
    };
  }

  let taggedCount = 0;
  let tagsAdded = 0;

  for (const item of items) {
    const existingMeta = nextUserData[item.id];
    const combinedExistingTags: string[] = [];
    const seenLower = new Set<string>();

    for (const t of [...item.tags, ...(existingMeta?.tags ?? [])]) {
      const trimmed = t.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (seenLower.has(lower)) continue;
      seenLower.add(lower);
      combinedExistingTags.push(trimmed);
    }

    const effectiveItem: LibraryItem =
      combinedExistingTags.length === item.tags.length
        ? item
        : { ...item, tags: combinedExistingTags };

    const newTags = evaluateRules(effectiveItem, rules, sources);
    if (newTags.length === 0) continue;

    nextUserData[item.id] = {
      ...existingMeta,
      tags: [...combinedExistingTags, ...newTags],
    };
    taggedCount += 1;
    tagsAdded += newTags.length;
  }

  return {
    userData: nextUserData,
    taggedCount,
    tagsAdded,
  };
}

/**
 * Creates a new virtual collection with a clean name, deduplicated itemIds, and stable id.
 */
export function createCollection(
  name: string,
  options: CreateCollectionOptions = {},
): Collection {
  const trimmedName = name.trim();
  if (!trimmedName) {
    throw new Error("Collection name must not be empty");
  }

  const createdAt = options.createdAt ?? Date.now();
  const parentId = options.parentId?.trim() || undefined;
  const id =
    options.id?.trim() ||
    `col:${fnv1aHex(`${trimmedName}\0${parentId ?? ""}\0${createdAt}`)}`;

  const itemIds = options.itemIds
    ? Array.from(
        new Set(
          options.itemIds
            .map((itemId) => itemId.trim())
            .filter((itemId) => itemId.length > 0),
        ),
      )
    : [];

  const collection: Collection = {
    id,
    name: trimmedName,
    itemIds,
    createdAt,
  };
  if (parentId) {
    collection.parentId = parentId;
  }
  return collection;
}

/**
 * Pure helper that adds an item ID to a collection without duplicates or mutation.
 */
export function addItemToCollection(
  collection: Collection,
  itemId: string,
): Collection {
  const trimmed = itemId.trim();
  if (!trimmed || collection.itemIds.includes(trimmed)) {
    return collection;
  }
  return {
    ...collection,
    itemIds: [...collection.itemIds, trimmed],
  };
}

/**
 * Pure helper that removes an item ID from a collection without mutation.
 */
export function removeItemFromCollection(
  collection: Collection,
  itemId: string,
): Collection {
  if (!collection.itemIds.includes(itemId)) {
    return collection;
  }
  return {
    ...collection,
    itemIds: collection.itemIds.filter((id) => id !== itemId),
  };
}
