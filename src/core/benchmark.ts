import { parseBookmarksJson } from "./chrome-parser";
import { buildLibrary, findDuplicates } from "./library";
import { createIndex, search } from "./search";
import {
  generateSyntheticLibrary,
  type SyntheticDatasetOptions,
} from "./synthetic-library";
import type { RawBookmark } from "./types";

/**
 * PRD §8 & §12 performance targets (docs/PRD.md:15-30, 325-329).
 */
export const PRD_PERF_TARGETS = {
  /** Cold start to searchable library for 10,000 bookmarks: < 10,000 ms */
  coldStartMs: 10_000,
  /** Quick Search floating panel open/mount latency: < 150 ms */
  quickPanelOpenMs: 150,
  /** Single query latency (10k / 20k bookmarks): < 30 ms */
  queryMs: 30,
  /** End-to-end human task target (invoke -> locate -> open): < 3,000 ms */
  endToEndTaskMs: 3_000,
} as const;

export interface QueryBenchmarkSpec {
  id: string;
  label: string;
  query: string;
  limit?: number;
  expectedMinHits?: number;
}

export const DEFAULT_BENCHMARK_QUERIES: readonly QueryBenchmarkSpec[] = [
  {
    id: "single-en",
    label: "单英文词 (react)",
    query: "react",
    expectedMinHits: 10,
  },
  {
    id: "multi-and",
    label: "多关键词 AND (kubernetes incident playbook)",
    query: "kubernetes incident playbook",
    expectedMinHits: 1,
  },
  {
    id: "syntax-site-tag",
    label: "结构化语法 (site:github.com tag:dev)",
    query: "site:github.com tag:dev",
    expectedMinHits: 10,
  },
  {
    id: "syntax-source-folder",
    label: "来源+目录 (in:工作 folder:前端)",
    query: "in:工作 folder:前端",
    expectedMinHits: 10,
  },
  {
    id: "syntax-dup",
    label: "重复项过滤 (is:dup)",
    query: "is:dup",
    expectedMinHits: 50,
  },
  {
    id: "syntax-starred",
    label: "星标过滤 (is:starred)",
    query: "is:starred",
    expectedMinHits: 50,
  },
  {
    id: "exclude-term",
    label: "排除词 (react -native)",
    query: "react -native",
    expectedMinHits: 10,
  },
  {
    id: "chinese-text",
    label: "中文关键词 (前端工程化)",
    query: "前端工程化",
    expectedMinHits: 10,
  },
  {
    id: "pinyin-initials",
    label: "拼音首字母 (sqzs)",
    query: "sqzs",
    expectedMinHits: 1,
  },
  {
    id: "pinyin-polyphone",
    label: "多音字拼音 (gh)",
    query: "gh",
    expectedMinHits: 1,
  },
  {
    id: "fuzzy-subseq",
    label: "子序列模糊 (arch)",
    query: "arch",
    expectedMinHits: 10,
  },
  {
    id: "zero-hit",
    label: "无命中边界 (zznonexistenttoken99)",
    query: "zznonexistenttoken99",
    expectedMinHits: 0,
  },
  {
    id: "empty-sort",
    label: "空查询全量排序 (\"\")",
    query: "",
    expectedMinHits: 1000,
  },
  {
    id: "quick-top30",
    label: "快搜 Top30 (github, limit=30)",
    query: "github",
    limit: 30,
    expectedMinHits: 10,
  },
];

export interface QueryLatencyStat {
  id: string;
  label: string;
  query: string;
  limit?: number;
  iterations: number;
  hitCount: number;
  minMs: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  meanMs: number;
  passedPrdTarget: boolean;
}

export interface MemorySnapshot {
  rssBytes: number;
  heapUsedBytes: number;
  heapTotalBytes: number;
  externalBytes?: number;
}

export interface BenchmarkReport {
  totalRawBookmarks: number;
  uniqueLibraryItems: number;
  duplicateItems: number;
  sourceCount: number;
  totalJsonBytes: number;
  coldStart: {
    parseMs: number;
    buildLibraryMs: number;
    createIndexMs: number;
    totalMs: number;
    passedPrdTarget: boolean;
  };
  duplicateScanMs: number;
  queries: QueryLatencyStat[];
  querySummary: {
    overallMedianMs: number;
    overallP95Ms: number;
    worstQueryId: string;
    worstQueryP95Ms: number;
    allQueriesPassedPrdTarget: boolean;
  };
  knownTargetChecks: {
    label: string;
    query: string;
    matched: boolean;
    sourceMatched: boolean;
    topTitle?: string;
    elapsedMs: number;
  }[];
  boundarySummary: {
    deepFolderDepth: number;
    longUrlLength: number;
    duplicateClusterSize: number;
    nonHttpCount: number;
  };
  memory?: {
    baseline: MemorySnapshot;
    afterColdStart: MemorySnapshot;
    deltaHeapBytes: number;
    deltaRssBytes: number;
  };
}

export interface BenchmarkRunOptions extends SyntheticDatasetOptions {
  /** Number of measured iterations per query (default: 7). */
  queryIterations?: number;
  /** Number of warmup runs per query before timing (default: 1). */
  warmupIterations?: number;
  /** Optional memory reader (e.g., process.memoryUsage in Node/Bun). */
  readMemory?: () => MemorySnapshot | null;
}

function nowMs(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(p * sorted.length) - 1),
  );
  return sorted[idx]!;
}

/**
 * Executes the full synthetic multi-source bookmark benchmark:
 * 1. Generate synthetic Chrome Bookmarks JSON files (untimed fixture setup)
 * 2. Cold-start load: parseBookmarksJson -> buildLibrary -> createIndex
 * 3. Duplicate scan timing
 * 4. Multi-pattern search query latency benchmark + known target accuracy verification
 */
export function runPerformanceBenchmark(
  options: BenchmarkRunOptions = {},
): BenchmarkReport {
  const queryIterations = Math.max(3, options.queryIterations ?? 7);
  const warmupIterations = Math.max(0, options.warmupIterations ?? 1);

  const dataset = generateSyntheticLibrary(options);
  const baselineMem = options.readMemory?.() ?? null;

  // Stage 1: Parse all Chromium Bookmarks JSON bundles
  const tParseStart = nowMs();
  const allRaw: RawBookmark[] = [];
  for (const bundle of dataset.sourceBundles) {
    const parsed = parseBookmarksJson(bundle.bookmarksJson, bundle.source.id);
    for (let i = 0; i < parsed.length; i += 1) {
      allRaw.push(parsed[i]!);
    }
  }
  const parseMs = nowMs() - tParseStart;

  // Stage 2: Normalize URLs, merge occurrences, overlay UserData -> unified LibraryItem[]
  const tBuildStart = nowMs();
  const items = buildLibrary(
    allRaw,
    dataset.userData,
    undefined,
    dataset.healthMap,
  );
  const buildLibraryMs = nowMs() - tBuildStart;

  // Stage 3: Build in-memory search index
  const tIndexStart = nowMs();
  const index = createIndex(items, dataset.sources);
  const createIndexMs = nowMs() - tIndexStart;

  const coldStartTotalMs = parseMs + buildLibraryMs + createIndexMs;
  const afterColdStartMem = options.readMemory?.() ?? null;

  // Duplicate scan check
  const tDupStart = nowMs();
  const dupItems = findDuplicates(items);
  const duplicateScanMs = nowMs() - tDupStart;

  // Stage 4: Query latency suite
  const queries: QueryLatencyStat[] = [];
  const allSamples: number[] = [];

  for (const spec of DEFAULT_BENCHMARK_QUERIES) {
    for (let w = 0; w < warmupIterations; w += 1) {
      search(index, spec.query, {
        limit: spec.limit,
        now: dataset.anchorNow,
      });
    }

    const samples: number[] = [];
    let hitCount = 0;
    for (let iter = 0; iter < queryIterations; iter += 1) {
      const t0 = nowMs();
      const hits = search(index, spec.query, {
        limit: spec.limit,
        now: dataset.anchorNow,
      });
      const elapsed = nowMs() - t0;
      samples.push(elapsed);
      allSamples.push(elapsed);
      hitCount = hits.length;
    }

    const sorted = [...samples].sort((a, b) => a - b);
    const mean = sorted.reduce((acc, v) => acc + v, 0) / sorted.length;
    const median = percentile(sorted, 0.5);
    const p95 = percentile(sorted, 0.95);

    queries.push({
      id: spec.id,
      label: spec.label,
      query: spec.query,
      limit: spec.limit,
      iterations: queryIterations,
      hitCount,
      minMs: roundMs(sorted[0]!),
      medianMs: roundMs(median),
      p95Ms: roundMs(p95),
      maxMs: roundMs(sorted[sorted.length - 1]!),
      meanMs: roundMs(mean),
      passedPrdTarget: p95 < PRD_PERF_TARGETS.queryMs,
    });
  }

  // Known cross-profile target verification
  const knownTargetChecks = dataset.knownTargets.map((target) => {
    const t0 = nowMs();
    const hits = search(index, target.query, {
      limit: 30,
      now: dataset.anchorNow,
    });
    const elapsedMs = roundMs(nowMs() - t0);
    const match = hits.find((h) =>
      h.item.title.includes(target.expectedTitleContains),
    );
    const sourceMatched = Boolean(
      match?.item.occurrences.some(
        (occ) => occ.sourceId === target.expectedSourceId,
      ),
    );
    return {
      label: target.label,
      query: target.query,
      matched: Boolean(match),
      sourceMatched,
      topTitle: hits[0]?.item.title,
      elapsedMs,
    };
  });

  const sortedAll = [...allSamples].sort((a, b) => a - b);
  let worstQuery = queries[0]!;
  for (const q of queries) {
    if (q.p95Ms > worstQuery.p95Ms) worstQuery = q;
  }

  return {
    totalRawBookmarks: allRaw.length,
    uniqueLibraryItems: items.length,
    duplicateItems: dupItems.length,
    sourceCount: dataset.sources.length,
    totalJsonBytes: dataset.totalJsonBytes,
    coldStart: {
      parseMs: roundMs(parseMs),
      buildLibraryMs: roundMs(buildLibraryMs),
      createIndexMs: roundMs(createIndexMs),
      totalMs: roundMs(coldStartTotalMs),
      passedPrdTarget: coldStartTotalMs < PRD_PERF_TARGETS.coldStartMs,
    },
    duplicateScanMs: roundMs(duplicateScanMs),
    queries,
    querySummary: {
      overallMedianMs: roundMs(percentile(sortedAll, 0.5)),
      overallP95Ms: roundMs(percentile(sortedAll, 0.95)),
      worstQueryId: worstQuery.id,
      worstQueryP95Ms: worstQuery.p95Ms,
      allQueriesPassedPrdTarget: queries.every((q) => q.passedPrdTarget),
    },
    knownTargetChecks,
    boundarySummary: dataset.boundarySummary,
    ...(baselineMem && afterColdStartMem
      ? {
          memory: {
            baseline: baselineMem,
            afterColdStart: afterColdStartMem,
            deltaHeapBytes:
              afterColdStartMem.heapUsedBytes - baselineMem.heapUsedBytes,
            deltaRssBytes:
              afterColdStartMem.rssBytes - baselineMem.rssBytes,
          },
        }
      : {}),
  };
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function formatBenchmarkSummary(
  report: BenchmarkReport,
  runtimeLabel: string,
): string {
  const lines: string[] = [
    `=== Bookmark Hub Synthetic Benchmark (${runtimeLabel}) ===`,
    `Scale: ${report.totalRawBookmarks} raw bookmarks (${report.sourceCount} profiles, ${formatMiB(report.totalJsonBytes)} JSON) -> ${report.uniqueLibraryItems} unique items (${report.duplicateItems} duplicated)`,
    `Cold Start: total ${report.coldStart.totalMs} ms [parse ${report.coldStart.parseMs} ms | buildLibrary ${report.coldStart.buildLibraryMs} ms | createIndex ${report.coldStart.createIndexMs} ms] (PRD < ${PRD_PERF_TARGETS.coldStartMs} ms: ${report.coldStart.passedPrdTarget ? "PASS" : "FAIL"})`,
    `Duplicate Scan: ${report.duplicateScanMs} ms`,
    `Query Summary: overall median ${report.querySummary.overallMedianMs} ms | p95 ${report.querySummary.overallP95Ms} ms | worst ${report.querySummary.worstQueryId} (${report.querySummary.worstQueryP95Ms} ms) (PRD < ${PRD_PERF_TARGETS.queryMs} ms: ${report.querySummary.allQueriesPassedPrdTarget ? "PASS" : "FAIL"})`,
  ];

  if (report.memory) {
    lines.push(
      `Memory: RSS ${formatMiB(report.memory.afterColdStart.rssBytes)} (delta ${formatMiB(report.memory.deltaRssBytes)}) | Heap ${formatMiB(report.memory.afterColdStart.heapUsedBytes)} (delta ${formatMiB(report.memory.deltaHeapBytes)})`,
    );
  }

  lines.push("Per-Query Latencies (ms):");
  for (const q of report.queries) {
    lines.push(
      `  - ${q.id.padEnd(20)} hits=${String(q.hitCount).padStart(5)} | min=${q.minMs} med=${q.medianMs} p95=${q.p95Ms} max=${q.maxMs} [${q.passedPrdTarget ? "PASS" : "FAIL"}]`,
    );
  }
  return lines.join("\n");
}
