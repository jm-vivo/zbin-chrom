import { msToChromeTime } from "./chrome-time";
import { fnv1aHex } from "./hash";
import { normalizeUrl } from "./normalize";
import type { HealthState, Source, UserData } from "./types";

export interface SyntheticDatasetOptions {
  /** Total raw bookmarks distributed across all browser profiles (default: 10,000). */
  totalRawBookmarks?: number;
  /** Fraction of raw bookmarks that duplicate existing canonical URLs across profiles (default: 0.12). */
  duplicateRatio?: number;
  /** Seed for deterministic pseudo-random generation (default: 2026038). */
  seed?: number;
  /** Include boundary bookmarks (long URLs, deep folders, non-HTTP schemes, duplicate cluster, Chinese polyphones). */
  includeBoundaryCases?: boolean;
}

export interface SyntheticSourceBundle {
  source: Source;
  bookmarksJson: string;
  rawCount: number;
  jsonBytes: number;
}

export interface KnownBenchmarkTarget {
  label: string;
  query: string;
  expectedTitleContains: string;
  expectedSourceId: string;
}

export interface SyntheticLibraryDataset {
  totalRawBookmarks: number;
  totalJsonBytes: number;
  sources: Source[];
  sourceBundles: SyntheticSourceBundle[];
  userData: UserData;
  healthMap: Record<string, HealthState>;
  anchorNow: number;
  knownTargets: KnownBenchmarkTarget[];
  boundarySummary: {
    deepFolderDepth: number;
    longUrlLength: number;
    duplicateClusterSize: number;
    nonHttpCount: number;
  };
}

interface ChromeFolderNode {
  type: "folder";
  id: string;
  guid: string;
  name: string;
  date_added: string;
  children: Array<ChromeFolderNode | ChromeUrlNode>;
}

interface ChromeUrlNode {
  type: "url";
  id: string;
  guid: string;
  name: string;
  url: string;
  date_added: string;
  date_last_used?: string;
}

interface SourceTemplate {
  id: string;
  browser: Source["browser"];
  profileDir: string;
  name: string;
  account: string;
  weight: number;
}

const SOURCE_TEMPLATES: readonly SourceTemplate[] = [
  {
    id: "chrome:Profile 1",
    browser: "chrome",
    profileDir: "Profile 1",
    name: "工作",
    account: "work.dev@example.test",
    weight: 0.34,
  },
  {
    id: "chrome:Default",
    browser: "chrome",
    profileDir: "Default",
    name: "个人",
    account: "personal.user@example.test",
    weight: 0.32,
  },
  {
    id: "edge:Default",
    browser: "edge",
    profileDir: "Default",
    name: "默认",
    account: "edge.ops@example.test",
    weight: 0.2,
  },
  {
    id: "arc:Default",
    browser: "arc",
    profileDir: "Default",
    name: "设计",
    account: "design.arc@example.test",
    weight: 0.14,
  },
];

const HOSTS: readonly string[] = [
  "github.com",
  "developer.mozilla.org",
  "docs.rs",
  "nsh.dev",
  "react.dev",
  "nextjs.org",
  "figma.com",
  "notion.so",
  "vercel.com",
  "juejin.cn",
  "zhihu.com",
  "v2ex.com",
  "bilibili.com",
  "youtube.com",
  "stackoverflow.com",
  "kubernetes.io",
  "tailwindcss.com",
  "typescriptlang.org",
  "feishu.cn",
  "linear.app",
  "stripe.com",
  "cloudflare.com",
  "aws.amazon.com",
  "arxiv.org",
];

const TOPIC_PREFIXES: readonly string[] = [
  "React",
  "TypeScript",
  "Rust",
  "Kubernetes",
  "QuickJS",
  "Design System",
  "Performance",
  "Observability",
  "Native Shell",
  "GraphQL",
  "PostgreSQL",
  "Tailwind",
  "前端工程化",
  "架构设计",
  "书签同步",
  "产品增长",
  "交互规范",
  "云原生部署",
  "性能优化",
  "人工智能",
];

const TOPIC_SUFFIXES: readonly string[] = [
  "Reference Guide",
  "Architecture Notes",
  "API Handbook",
  "Production Checklist",
  "Deep Dive",
  "Best Practices",
  "Migration Plan",
  "Design Spec",
  "开发手册",
  "排查记录",
  "最佳实践",
  "设计评审",
];

const FOLDER_TREES: readonly (readonly string[])[] = [
  ["开发", "前端"],
  ["开发", "后端", "数据库"],
  ["开发", "云原生", "运维"],
  ["AI", "模型与工具"],
  ["设计", "灵感与规范"],
  ["产品", "评审文档"],
  ["阅读", "技术博客"],
  ["效率", "工作台"],
  ["Engineering", "RFCs"],
  ["Reference", "Docs", "Guides"],
];

const TAG_POOL: readonly string[] = [
  "dev",
  "docs",
  "design",
  "ai",
  "work",
  "reading",
  "开发/前端",
  "开发/云原生",
  "AI/智能体",
  "设计/系统",
  "效率/协作",
  "待整理",
];

const TRACKING_VARIANTS: readonly string[] = [
  "utm_source=newsletter&utm_medium=email",
  "utm_campaign=launch&ref=homepage",
  "fbclid=IwAR0synthetic123&spm=a2c6h",
  "gclid=EAIaIQobChMI999&from=share",
];

function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(arr: readonly T[], rand: () => number): T {
  return arr[Math.floor(rand() * arr.length)]!;
}

function makeGuid(sourceIdx: number, seq: number): string {
  const s = (sourceIdx + 1).toString(16).padStart(4, "0");
  const n = seq.toString(16).padStart(12, "0");
  return `00000000-${s}-4000-8000-${n}`;
}

function ensureFolder(
  root: ChromeFolderNode,
  path: readonly string[],
  nextId: () => string,
  dateAddedChrome: string,
  sourceIdx: number,
  nextSeq: () => number,
): ChromeFolderNode {
  let current = root;
  for (const segment of path) {
    let found = current.children.find(
      (child): child is ChromeFolderNode =>
        child.type === "folder" && child.name === segment,
    );
    if (!found) {
      found = {
        type: "folder",
        id: nextId(),
        guid: makeGuid(sourceIdx, nextSeq()),
        name: segment,
        date_added: dateAddedChrome,
        children: [],
      };
      current.children.push(found);
    }
    current = found;
  }
  return current;
}

function byteLengthUtf8(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Generates a deterministic, realistic multi-source Chromium Bookmarks dataset
 * for performance benchmarking (default: 10,000 raw bookmarks across 4 browser profiles).
 * Contains zero real user PII — all accounts and URLs are synthetic `.test` / public docs shapes.
 */
export function generateSyntheticLibrary(
  options: SyntheticDatasetOptions = {},
): SyntheticLibraryDataset {
  const totalRaw = Math.max(100, Math.floor(options.totalRawBookmarks ?? 10_000));
  const duplicateRatio = Math.min(
    0.45,
    Math.max(0, options.duplicateRatio ?? 0.12),
  );
  const seed = options.seed ?? 2026038;
  const includeBoundaryCases = options.includeBoundaryCases ?? true;
  const rand = createPrng(seed);

  // Fixed anchor timestamp for deterministic recency boosts & relative date calculations
  const anchorNow = 1797673200000; // 2026-12-19T15:00:00Z
  const yearMs = 365 * 24 * 60 * 60 * 1000;

  // Allocate raw counts per source
  const targetCounts = SOURCE_TEMPLATES.map((tpl) =>
    Math.floor(totalRaw * tpl.weight),
  );
  let assigned = targetCounts.reduce((acc, n) => acc + n, 0);
  targetCounts[0] = (targetCounts[0] ?? 0) + (totalRaw - assigned);

  const rootsBySource = SOURCE_TEMPLATES.map((tpl, idx) => {
    const baseChrome = msToChromeTime(anchorNow - yearMs);
    return {
      source: {
        id: tpl.id,
        browser: tpl.browser,
        profileDir: tpl.profileDir,
        name: tpl.name,
        account: tpl.account,
        origin: "local" as const,
        bookmarksPath: `/synthetic/${tpl.browser}/${tpl.profileDir}/Bookmarks`,
        enabled: true,
        lastSyncedAt: anchorNow,
      },
      bookmarkBar: {
        type: "folder" as const,
        id: "1",
        guid: makeGuid(idx, 1),
        name: "Bookmarks bar",
        date_added: baseChrome,
        children: [] as Array<ChromeFolderNode | ChromeUrlNode>,
      },
      other: {
        type: "folder" as const,
        id: "2",
        guid: makeGuid(idx, 2),
        name: "Other bookmarks",
        date_added: baseChrome,
        children: [] as Array<ChromeFolderNode | ChromeUrlNode>,
      },
      synced: {
        type: "folder" as const,
        id: "3",
        guid: makeGuid(idx, 3),
        name: "Mobile bookmarks",
        date_added: baseChrome,
        children: [] as Array<ChromeFolderNode | ChromeUrlNode>,
      },
      idCounter: 10,
      seqCounter: 10,
      rawCount: 0,
    };
  });

  const userData: UserData = {};
  const healthMap: Record<string, HealthState> = {};

  interface SeedBookmarkRecord {
    title: string;
    url: string;
    canonical: string;
    folderPath: readonly string[];
    dateAdded: number;
  }

  const canonicalPool: SeedBookmarkRecord[] = [];
  const knownTargets: KnownBenchmarkTarget[] = [];

  const addBookmarkToSource = (
    sourceIdx: number,
    entry: {
      title: string;
      url: string;
      folderPath: readonly string[];
      rootKey: "bookmark_bar" | "other" | "synced";
      dateAdded: number;
      dateLastUsed?: number;
      tags?: string[];
      note?: string;
      starred?: boolean;
      health?: HealthState;
    },
  ): string => {
    const bucket = rootsBySource[sourceIdx]!;
    const rootNode =
      entry.rootKey === "bookmark_bar"
        ? bucket.bookmarkBar
        : entry.rootKey === "other"
          ? bucket.other
          : bucket.synced;
    const nextId = () => String(bucket.idCounter++);
    const nextSeq = () => bucket.seqCounter++;
    const dateAddedChrome = msToChromeTime(entry.dateAdded);
    const folderNode =
      entry.folderPath.length > 0
        ? ensureFolder(
            rootNode,
            entry.folderPath,
            nextId,
            dateAddedChrome,
            sourceIdx,
            nextSeq,
          )
        : rootNode;

    const urlNode: ChromeUrlNode = {
      type: "url",
      id: nextId(),
      guid: makeGuid(sourceIdx, nextSeq()),
      name: entry.title,
      url: entry.url,
      date_added: dateAddedChrome,
      ...(entry.dateLastUsed
        ? { date_last_used: msToChromeTime(entry.dateLastUsed) }
        : {}),
    };
    folderNode.children.push(urlNode);
    bucket.rawCount += 1;

    const canonical = normalizeUrl(entry.url) || entry.url.trim();
    const itemId = fnv1aHex(canonical);
    if (entry.tags?.length || entry.note || entry.starred) {
      const prev = userData[itemId] ?? {};
      userData[itemId] = {
        ...prev,
        ...(entry.tags?.length
          ? { tags: Array.from(new Set([...(prev.tags ?? []), ...entry.tags])) }
          : {}),
        ...(entry.note ? { note: entry.note } : {}),
        ...(entry.starred ? { starred: true } : {}),
      };
    }
    if (entry.health) {
      healthMap[canonical] = entry.health;
    }
    return canonical;
  };

  // 1. Seed deterministic known targets & boundary cases first
  const boundarySummary = {
    deepFolderDepth: 0,
    longUrlLength: 0,
    duplicateClusterSize: 0,
    nonHttpCount: 0,
  };

  const anchorBookmarks: Array<{
    sourceIdx: number;
    title: string;
    url: string;
    folderPath: readonly string[];
    tags: string[];
    note?: string;
    starred?: boolean;
    query: string;
    label: string;
  }> = [
    {
      sourceIdx: 0,
      title: "书签中枢架构文档 · Native Shell Spec",
      url: "https://nsh.dev/docs/bookmark-hub-architecture",
      folderPath: ["开发", "架构"],
      tags: ["dev", "docs"],
      note: "核心架构与检索指标基准",
      starred: true,
      query: "sqzs",
      label: "Pinyin initials (sqzs)",
    },
    {
      sourceIdx: 0,
      title: "工行企业网银财务对账入口",
      url: "https://corp.icbc.example.test/finance/reconcile",
      folderPath: ["工作", "财务"],
      tags: ["work"],
      starred: true,
      query: "gh",
      label: "Polyphone pinyin (gh -> 工行)",
    },
    {
      sourceIdx: 1,
      title: "GitHub · longbridge/nsh Native Shell Runtime",
      url: "https://github.com/longbridge/nsh",
      folderPath: ["开发", "前端"],
      tags: ["dev", "开发/前端"],
      starred: true,
      query: "site:github.com tag:dev longbridge",
      label: "Structured syntax + keyword",
    },
    {
      sourceIdx: 2,
      title: "Kubernetes Production Incident Playbook",
      url: "https://kubernetes.io/docs/ops/incident-playbook",
      folderPath: ["开发", "云原生", "运维"],
      tags: ["dev", "开发/云原生"],
      query: "kubernetes incident playbook",
      label: "Multi-keyword AND",
    },
    {
      sourceIdx: 3,
      title: "Cyanotype Archive Design Tokens Spec",
      url: "https://figma.com/file/cyanotype-archive-tokens",
      folderPath: ["设计", "灵感与规范"],
      tags: ["design", "设计/系统"],
      starred: true,
      query: "in:设计 cyanotype",
      label: "Source filter + keyword",
    },
  ];

  for (let i = 0; i < anchorBookmarks.length; i += 1) {
    const ab = anchorBookmarks[i]!;
    const canonical = addBookmarkToSource(ab.sourceIdx, {
      title: ab.title,
      url: ab.url,
      folderPath: ab.folderPath,
      rootKey: "bookmark_bar",
      dateAdded: anchorNow - (i + 1) * 3_600_000,
      dateLastUsed: anchorNow - i * 1_800_000,
      tags: ab.tags,
      note: ab.note,
      starred: ab.starred,
    });
    canonicalPool.push({
      title: ab.title,
      url: ab.url,
      canonical,
      folderPath: ab.folderPath,
      dateAdded: anchorNow - (i + 1) * 3_600_000,
    });
    knownTargets.push({
      label: ab.label,
      query: ab.query,
      expectedTitleContains: ab.title.slice(0, 8),
      expectedSourceId: SOURCE_TEMPLATES[ab.sourceIdx]!.id,
    });
  }

  if (includeBoundaryCases) {
    // Deeply nested folder (8 levels)
    const deepPath = [
      "Level1",
      "Level2",
      "Level3",
      "Level4",
      "Level5",
      "Level6",
      "Level7",
      "Level8-Deepest",
    ];
    boundarySummary.deepFolderDepth = deepPath.length;
    addBookmarkToSource(0, {
      title: "Deep Folder Boundary Bookmark",
      url: "https://docs.rs/boundary/deep-nesting-test",
      folderPath: deepPath,
      rootKey: "other",
      dateAdded: anchorNow - 86_400_000,
      tags: ["docs"],
    });

    // Very long URL (~2KB query string with mixed tracking + real params)
    const params: string[] = [];
    for (let p = 0; p < 24; p += 1) {
      params.push(
        p % 4 === 0
          ? `utm_extra_${p}=${"x".repeat(48)}`
          : `param_${String(24 - p).padStart(2, "0")}=val_${p}_${"a".repeat(52)}`,
      );
    }
    const longUrl = `https://www.vercel.com/docs/edge-network/long-query-boundary/?${params.join("&")}#section-perf`;
    boundarySummary.longUrlLength = longUrl.length;
    addBookmarkToSource(1, {
      title: "Long Query URL Normalization Boundary",
      url: longUrl,
      folderPath: ["开发", "边界测试"],
      rootKey: "other",
      dateAdded: anchorNow - 90_000_000,
      tags: ["dev"],
    });

    // High-duplication cluster: 24 occurrences across all 4 profiles with tracking/www/fragment variants
    const clusterSize = 24;
    boundarySummary.duplicateClusterSize = clusterSize;
    for (let c = 0; c < clusterSize; c += 1) {
      const sIdx = c % SOURCE_TEMPLATES.length;
      const prefix = c % 2 === 0 ? "https://www." : "https://";
      const suffix =
        c % 3 === 0
          ? `/?${TRACKING_VARIANTS[c % TRACKING_VARIANTS.length]}#top`
          : c % 3 === 1
            ? "/?utm_source=cluster"
            : "";
      addBookmarkToSource(sIdx, {
        title: `Hot Cluster Shared Guide v${c + 1}`,
        url: `${prefix}nsh.dev/docs/shared-cluster-target${suffix}`,
        folderPath: ["开发", `集群副本-${sIdx + 1}`],
        rootKey: c % 2 === 0 ? "bookmark_bar" : "other",
        dateAdded: anchorNow - (clusterSize - c) * 600_000,
        dateLastUsed: anchorNow - c * 120_000,
        tags: c === 0 ? ["docs", "dev"] : undefined,
      });
    }

    // Non-HTTP browser/script schemes
    const nonHttpEntries = [
      { title: "Chrome Extensions Manager", url: "chrome://extensions/" },
      { title: "Chrome Flags Lab", url: "chrome://flags/#enable-experimental" },
      { title: "Reader Mode Bookmarklet", url: "javascript:(function(){window.print();})();" },
      { title: "Local Specs File", url: "file:///Users/synthetic/docs/spec.pdf" },
    ];
    boundarySummary.nonHttpCount = nonHttpEntries.length;
    for (let n = 0; n < nonHttpEntries.length; n += 1) {
      const entry = nonHttpEntries[n]!;
      addBookmarkToSource(n % SOURCE_TEMPLATES.length, {
        title: entry.title,
        url: entry.url,
        folderPath: ["工具", "非HTTP协议"],
        rootKey: "other",
        dateAdded: anchorNow - 120_000_000 - n * 1000,
      });
    }
  }

  // 2. Fill remaining raw bookmarks up to each source's exact quota
  let uniqueSeq = 1;
  const rootChoices: readonly ("bookmark_bar" | "other" | "synced")[] = [
    "bookmark_bar",
    "other",
    "synced",
  ];

  for (let sIdx = 0; sIdx < rootsBySource.length; sIdx += 1) {
    const bucket = rootsBySource[sIdx]!;
    const target = targetCounts[sIdx]!;

    while (bucket.rawCount < target) {
      const makeDup =
        canonicalPool.length > 20 && rand() < duplicateRatio;

      if (makeDup) {
        const base = pick(canonicalPool, rand);
        const tracking = pick(TRACKING_VARIANTS, rand);
        const useWww = rand() < 0.45 && base.url.startsWith("https://") && !base.url.startsWith("https://www.");
        const baseWithHost = useWww
          ? base.url.replace("https://", "https://www.")
          : base.url;
        const sep = baseWithHost.includes("?") ? "&" : "?";
        const variantUrl = `${baseWithHost}${sep}${tracking}${rand() < 0.35 ? "#section" : ""}`;
        const dateAdded = base.dateAdded + Math.floor(rand() * 14 * 86_400_000);
        const dateLastUsed =
          rand() < 0.4 ? anchorNow - Math.floor(rand() * 45 * 86_400_000) : undefined;

        addBookmarkToSource(sIdx, {
          title: rand() < 0.5 ? base.title : `${base.title} (${bucket.source.name})`,
          url: variantUrl,
          folderPath: pick(FOLDER_TREES, rand),
          rootKey: pick(rootChoices, rand),
          dateAdded,
          dateLastUsed,
        });
        continue;
      }

      const host = pick(HOSTS, rand);
      const prefix = pick(TOPIC_PREFIXES, rand);
      const suffix = pick(TOPIC_SUFFIXES, rand);
      const folderPath = pick(FOLDER_TREES, rand);
      const slug = `${prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "topic"}-${uniqueSeq}`;
      const queryPart =
        rand() < 0.35 ? `?page=${(uniqueSeq % 12) + 1}&lang=zh` : "";
      const url = `https://${host}/articles/${folderPath.length}/${slug}${queryPart}`;
      const title = `${prefix} · ${suffix} #${uniqueSeq}`;
      const dateAdded = anchorNow - Math.floor(rand() * yearMs);
      const dateLastUsed =
        rand() < 0.35
          ? anchorNow - Math.floor(rand() * 60 * 86_400_000)
          : undefined;

      // Overlay realistic UserData on ~26% of bookmarks, ~3% starred, ~1% dead
      const tags: string[] = [];
      if (rand() < 0.26) {
        tags.push(pick(TAG_POOL, rand));
        if (rand() < 0.35) tags.push(pick(TAG_POOL, rand));
      }
      const starred = rand() < 0.03;
      const note =
        rand() < 0.08
          ? `合成备注：${prefix} 相关参考资料，索引编号 ${uniqueSeq}`
          : undefined;
      const health: HealthState | undefined = rand() < 0.01 ? "dead" : undefined;

      const canonical = addBookmarkToSource(sIdx, {
        title,
        url,
        folderPath,
        rootKey: pick(rootChoices, rand),
        dateAdded,
        dateLastUsed,
        tags,
        note,
        starred,
        health,
      });

      // Keep a bounded pool of reusable URLs for realistic duplicate generation
      if (canonicalPool.length < 1500) {
        canonicalPool.push({
          title,
          url,
          canonical,
          folderPath,
          dateAdded,
        });
      }

      uniqueSeq += 1;
    }
  }

  let totalJsonBytes = 0;
  let actualTotalRaw = 0;
  const sourceBundles: SyntheticSourceBundle[] = rootsBySource.map((bucket) => {
    const doc = {
      checksum: fnv1aHex(`${bucket.source.id}:${bucket.rawCount}:${seed}`).repeat(4),
      roots: {
        bookmark_bar: bucket.bookmarkBar,
        other: bucket.other,
        synced: bucket.synced,
      },
      version: 1,
    };
    const bookmarksJson = JSON.stringify(doc);
    const jsonBytes = byteLengthUtf8(bookmarksJson);
    totalJsonBytes += jsonBytes;
    actualTotalRaw += bucket.rawCount;
    return {
      source: bucket.source,
      bookmarksJson,
      rawCount: bucket.rawCount,
      jsonBytes,
    };
  });

  return {
    totalRawBookmarks: actualTotalRaw,
    totalJsonBytes,
    sources: sourceBundles.map((b) => b.source),
    sourceBundles,
    userData,
    healthMap,
    anchorNow,
    knownTargets,
    boundarySummary,
  };
}
