import { t } from "nsh/i18n";
import { fnv1aHex } from "./hash";

export type TagTone =
  | "ai"
  | "dev"
  | "docs"
  | "design"
  | "work"
  | "read"
  | "media"
  | "cleanup";

const FALLBACK_TONES: readonly TagTone[] = [
  "ai",
  "dev",
  "docs",
  "design",
  "work",
  "read",
  "media",
];

const TONE_RULES: readonly { tone: TagTone; keywords: readonly string[] }[] = [
  {
    tone: "cleanup",
    keywords: ["待清理", "失效", "临时", "dead", "cleanup", "trash", "废弃", "旧"],
  },
  {
    tone: "ai",
    keywords: [
      "ai",
      "大模型",
      "agent",
      "llm",
      "gpt",
      "claude",
      "gemini",
      "openai",
      "prompt",
      "机器学习",
      "人工智能",
      "模型",
    ],
  },
  {
    tone: "design",
    keywords: [
      "design",
      "设计",
      "ui",
      "ux",
      "灵感",
      "视觉",
      "原型",
      "figma",
      "配色",
      "字体",
      "图标",
    ],
  },
  {
    tone: "docs",
    keywords: [
      "docs",
      "doc",
      "文档",
      "手册",
      "规范",
      "wiki",
      "百科",
      "教程",
      "学习",
      "参考",
      "指南",
      "api",
    ],
  },
  {
    tone: "dev",
    keywords: [
      "dev",
      "开发",
      "前端",
      "后端",
      "代码",
      "编程",
      "框架",
      "rust",
      "go",
      "react",
      "vue",
      "typescript",
      "github",
      "原生",
      "工程",
      "数据库",
    ],
  },
  {
    tone: "work",
    keywords: [
      "协作",
      "工作",
      "效率",
      "工具",
      "办公",
      "云服务",
      "云原生",
      "运维",
      "部署",
      "项目",
      "管理",
      "书签",
      "产品",
    ],
  },
  {
    tone: "read",
    keywords: ["读书", "阅读", "书籍", "文章", "博客", "笔记", "book", "reading", "blog"],
  },
  {
    tone: "media",
    keywords: [
      "视频",
      "影音",
      "社区",
      "资讯",
      "新闻",
      "播客",
      "讨论",
      "娱乐",
      "生活",
      "video",
      "media",
      "news",
    ],
  },
];

export const TAG_TONE_LABELS: Record<TagTone, string> = {
  get ai() { return t("topics.ai"); },
  get dev() { return t("topics.dev"); },
  get docs() { return t("topics.docs"); },
  get design() { return t("topics.design"); },
  get work() { return t("topics.work"); },
  get read() { return t("topics.read"); },
  get media() { return t("topics.media"); },
  get cleanup() { return t("topics.cleanup"); },
};

/**
 * Deterministically maps any tag or 2-level category (e.g. `AI/Agent`, `开发/前端`, `待清理`, or custom tags)
 * to a high-contrast semantic color tone defined in `theme.json`.
 */
export function resolveTagTone(rawTag: string): TagTone {
  const cleaned = rawTag.trim().replace(/^#/, "").toLowerCase();
  if (!cleaned) return "dev";

  // Check primary segment first when 2-level category (e.g. "AI/框架" -> "ai" takes priority over "框架")
  const primary = cleaned.split("/")[0]?.trim() ?? cleaned;

  for (const rule of TONE_RULES) {
    if (
      rule.keywords.some(
        (kw) => primary === kw || (kw.length >= 2 && primary.includes(kw)),
      )
    ) {
      return rule.tone;
    }
  }

  for (const rule of TONE_RULES) {
    if (
      rule.keywords.some(
        (kw) => cleaned === kw || (kw.length >= 2 && cleaned.includes(kw)),
      )
    ) {
      return rule.tone;
    }
  }

  const hashNum = parseInt(fnv1aHex(cleaned).slice(0, 8), 16);
  return FALLBACK_TONES[hashNum % FALLBACK_TONES.length]!;
}
