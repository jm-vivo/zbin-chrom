import {
  formatBenchmarkSummary,
  runPerformanceBenchmark,
  type MemorySnapshot,
} from "../src/core/benchmark";

interface RuntimeMemoryResult {
  rss?: number;
  heapUsed?: number;
  heapTotal?: number;
  external?: number;
}

interface HostRuntime {
  process?: {
    argv?: string[];
    version?: string;
    memoryUsage?: () => RuntimeMemoryResult;
  };
  Bun?: {
    version?: string;
    gc?: (force?: boolean) => void;
  };
  gc?: () => void;
}

const host = globalThis as unknown as HostRuntime;

function readMemory(): MemorySnapshot | null {
  const fn = host.process?.memoryUsage;
  if (typeof fn !== "function") return null;
  const usage = fn();
  return {
    rssBytes: usage.rss ?? 0,
    heapUsedBytes: usage.heapUsed ?? 0,
    heapTotalBytes: usage.heapTotal ?? 0,
    externalBytes: usage.external,
  };
}

function detectRuntime(): string {
  if (host.Bun?.version) return `Bun ${host.Bun.version}`;
  if (host.process?.version) return `Node ${host.process.version}`;
  return "JS Runtime";
}

function main(): void {
  const args = host.process?.argv?.slice(2) ?? [];
  const jsonMode = args.includes("--json");
  const scaleArg = args.find((a) => a.startsWith("--count="));
  const counts = scaleArg
    ? [Math.max(100, Number(scaleArg.slice("--count=".length)) || 10_000)]
    : [10_000, 20_000];
  const iterationsArg = args.find((a) => a.startsWith("--iterations="));
  const queryIterations = iterationsArg
    ? Math.max(3, Number(iterationsArg.slice("--iterations=".length)) || 15)
    : 15;

  const runtime = detectRuntime();
  const reports = counts.map((count) => {
    host.Bun?.gc?.(true);
    host.gc?.();
    return runPerformanceBenchmark({
      totalRawBookmarks: count,
      queryIterations,
      warmupIterations: 2,
      readMemory,
    });
  });

  if (jsonMode) {
    console.log(JSON.stringify({ runtime, reports }, null, 2));
    return;
  }

  for (const report of reports) {
    console.log(formatBenchmarkSummary(report, runtime));
    console.log("");
  }
}

main();
