import fs from "fs/promises";
import { join } from "path";
import process from "process";
import { PRD_PERF_TARGETS } from "./benchmark";

/**
 * Privacy-minimized, explicit opt-in local metrics module for Issue #38 (B02).
 *
 * Guarantees:
 * - Default OFF: `consent.enabled` starts `false`; no event is recorded without opt-in.
 * - Zero PII: strict runtime allowlist drops emails, URLs, titles, file paths, queries,
 *   notes, account labels, hostnames, folder names, and any arbitrary string fields.
 * - Local-only: persisted to `${dataDir}/local-metrics.json`; never transmitted over network.
 * - Revocable: revoking consent stops recording immediately and purges stored events by default.
 */

export const METRICS_SCHEMA_VERSION = 1;
export const MAX_METRICS_EVENTS = 500;
export const METRICS_FILE = "local-metrics.json";

export const ALLOWED_METRICS_EVENTS = [
  "onboarding_started",
  "first_source_connected",
  "second_source_connected",
  "quick_panel_opened",
  "search_executed",
  "bookmark_opened",
  "account_launch_selected",
  "account_launch_mismatch_reported",
  "trial_abandoned",
] as const;

export type MetricsEventName = (typeof ALLOWED_METRICS_EVENTS)[number];

export const ALLOWED_QUERY_KINDS = [
  "text",
  "syntax",
  "pinyin",
  "empty",
] as const;

export type MetricsQueryKind = (typeof ALLOWED_QUERY_KINDS)[number];

export const ALLOWED_METRICS_STEPS = [
  "onboarding",
  "first_source",
  "second_source",
  "search",
  "account_open",
] as const;

export type MetricsStep = (typeof ALLOWED_METRICS_STEPS)[number];

export const ALLOWED_EXIT_REASONS = [
  "permission_denied",
  "source_not_found",
  "confusing_ui",
  "wrong_account",
  "slow_or_error",
  "other",
] as const;

export type MetricsExitReason = (typeof ALLOWED_EXIT_REASONS)[number];

const EVENT_SET: ReadonlySet<string> = new Set(ALLOWED_METRICS_EVENTS);
const QUERY_KIND_SET: ReadonlySet<string> = new Set(ALLOWED_QUERY_KINDS);
const STEP_SET: ReadonlySet<string> = new Set(ALLOWED_METRICS_STEPS);
const EXIT_REASON_SET: ReadonlySet<string> = new Set(ALLOWED_EXIT_REASONS);

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_DURATION_MS = 60 * 60 * 1000; // 1 hour sanity cap

/**
 * Strictly non-PII numeric, boolean, and fixed-enum payload fields.
 * No free-text string field is ever permitted.
 */
export interface MetricsEventPayload {
  durationMs?: number;
  sourceCount?: number;
  hitCount?: number;
  queryKind?: MetricsQueryKind;
  step?: MetricsStep;
  exitReason?: MetricsExitReason;
  openedInTargetProfile?: boolean;
  within3sTarget?: boolean;
}

export interface MetricsEvent {
  name: MetricsEventName;
  /** Epoch milliseconds rounded to the nearest second to minimize precision fingerprinting. */
  ts: number;
  /** UTC calendar date string (YYYY-MM-DD) for day-7 retention bucketing. */
  dayBucket: string;
  data?: MetricsEventPayload;
}

export interface MetricsConsent {
  enabled: boolean;
  consentedAt?: number;
  revokedAt?: number;
  schemaVersion: number;
}

export interface MetricsState {
  schemaVersion: number;
  consent: MetricsConsent;
  events: MetricsEvent[];
}

export interface MetricsStepFunnelStat {
  step: MetricsStep;
  entered: number;
  completed: number;
  abandoned: number;
  medianDurationMs: number | null;
  p95DurationMs: number | null;
  exitReasons: Partial<Record<MetricsExitReason, number>>;
}

export interface LatencySummary {
  sampleCount: number;
  medianMs: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  targetMs: number;
  passedPrdTarget: boolean | null;
}

export interface AnonymousMetricsSummary {
  schemaVersion: number;
  consentEnabled: boolean;
  totalEvents: number;
  activeDays: number;
  day7Reused: boolean | null;
  funnel: MetricsStepFunnelStat[];
  latencies: {
    quickPanelOpen: LatencySummary;
    searchQuery: LatencySummary;
    endToEndOpen: LatencySummary;
  };
  accountAccuracy: {
    totalAccountLaunches: number;
    targetProfileMatched: number;
    mismatchesReported: number;
    zeroMismatchPassed: boolean;
  };
  endToEnd3sHitRate: {
    samples: number;
    within3s: number;
    ratio: number | null;
  };
  exitReasonCounts: Partial<Record<MetricsExitReason, number>>;
  queryKindCounts: Partial<Record<MetricsQueryKind, number>>;
}

export interface MetricsFsLike {
  readFile(path: string, encoding: "utf8"): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  mkdir(path: string, options?: { recursive?: boolean }): Promise<unknown>;
  unlink?(path: string): Promise<void>;
}

function toDayBucket(ts: number): string {
  const d = new Date(ts);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function roundToSecond(ts: number): number {
  return Math.floor(ts / 1000) * 1000;
}

function sanitizeFiniteNumber(
  value: unknown,
  min: number,
  max: number,
  integer: boolean,
): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  const clamped = Math.min(max, Math.max(min, value));
  return integer ? Math.round(clamped) : Math.round(clamped * 100) / 100;
}

/**
 * Strips every non-allowlisted key and rejects free-text strings, ensuring zero PII
 * can enter persisted local metrics or exported summaries.
 */
export function sanitizeEventPayload(
  input: Record<string, unknown> | undefined | null,
): MetricsEventPayload {
  const clean: MetricsEventPayload = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return clean;
  }

  const durationMs = sanitizeFiniteNumber(
    input.durationMs,
    0,
    MAX_DURATION_MS,
    false,
  );
  if (durationMs !== undefined) clean.durationMs = durationMs;

  const sourceCount = sanitizeFiniteNumber(input.sourceCount, 0, 1000, true);
  if (sourceCount !== undefined) clean.sourceCount = sourceCount;

  const hitCount = sanitizeFiniteNumber(input.hitCount, 0, 1_000_000, true);
  if (hitCount !== undefined) clean.hitCount = hitCount;

  if (
    typeof input.queryKind === "string" &&
    QUERY_KIND_SET.has(input.queryKind)
  ) {
    clean.queryKind = input.queryKind as MetricsQueryKind;
  }

  if (typeof input.step === "string" && STEP_SET.has(input.step)) {
    clean.step = input.step as MetricsStep;
  }

  if (
    typeof input.exitReason === "string" &&
    EXIT_REASON_SET.has(input.exitReason)
  ) {
    clean.exitReason = input.exitReason as MetricsExitReason;
  }

  if (typeof input.openedInTargetProfile === "boolean") {
    clean.openedInTargetProfile = input.openedInTargetProfile;
  }

  if (typeof input.within3sTarget === "boolean") {
    clean.within3sTarget = input.within3sTarget;
  }

  return clean;
}

export function createDefaultMetricsState(): MetricsState {
  return {
    schemaVersion: METRICS_SCHEMA_VERSION,
    consent: {
      enabled: false,
      schemaVersion: METRICS_SCHEMA_VERSION,
    },
    events: [],
  };
}

/**
 * Grants explicit opt-in consent for local, PII-free milestone recording.
 */
export function grantMetricsConsent(
  state: MetricsState,
  now: number = Date.now(),
): MetricsState {
  return {
    ...state,
    schemaVersion: METRICS_SCHEMA_VERSION,
    consent: {
      enabled: true,
      consentedAt: roundToSecond(now),
      schemaVersion: METRICS_SCHEMA_VERSION,
    },
  };
}

/**
 * Revokes consent immediately. By default (`purgeEvents: true`), clears all stored events.
 */
export function revokeMetricsConsent(
  state: MetricsState,
  options: { purgeEvents?: boolean; now?: number } = {},
): MetricsState {
  const purgeEvents = options.purgeEvents ?? true;
  const now = options.now ?? Date.now();
  return {
    schemaVersion: METRICS_SCHEMA_VERSION,
    consent: {
      enabled: false,
      revokedAt: roundToSecond(now),
      schemaVersion: METRICS_SCHEMA_VERSION,
    },
    events: purgeEvents ? [] : [...state.events],
  };
}

export function clearMetricsEvents(state: MetricsState): MetricsState {
  return {
    ...state,
    events: [],
  };
}

/**
 * Records a milestone event if and only if the user has explicitly opted in.
 * Returns the original state reference untouched when consent is disabled.
 */
export function recordMetricsEvent(
  state: MetricsState,
  name: MetricsEventName,
  payload?: MetricsEventPayload | Record<string, unknown>,
  now: number = Date.now(),
): MetricsState {
  if (!state.consent.enabled) return state;
  if (!EVENT_SET.has(name)) return state;

  const ts = roundToSecond(now);
  const cleanPayload = sanitizeEventPayload(
    payload as Record<string, unknown> | undefined,
  );
  const hasData = Object.keys(cleanPayload).length > 0;

  const event: MetricsEvent = {
    name,
    ts,
    dayBucket: toDayBucket(ts),
    ...(hasData ? { data: cleanPayload } : {}),
  };

  const nextEvents =
    state.events.length >= MAX_METRICS_EVENTS
      ? [...state.events.slice(state.events.length - MAX_METRICS_EVENTS + 1), event]
      : [...state.events, event];

  return {
    ...state,
    events: nextEvents,
  };
}

/**
 * Validates and re-sanitizes an untrusted persisted metrics JSON object.
 * Fails closed: malformed or missing consent defaults to `enabled: false`.
 */
export function sanitizeMetricsState(raw: unknown): MetricsState {
  const fallback = createDefaultMetricsState();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return fallback;
  }

  const obj = raw as Record<string, unknown>;
  const rawConsent = obj.consent;
  if (
    !rawConsent ||
    typeof rawConsent !== "object" ||
    Array.isArray(rawConsent)
  ) {
    return fallback;
  }

  const cObj = rawConsent as Record<string, unknown>;
  const enabled = cObj.enabled === true;
  const consentedAt = sanitizeFiniteNumber(
    cObj.consentedAt,
    0,
    Number.MAX_SAFE_INTEGER,
    true,
  );
  const revokedAt = sanitizeFiniteNumber(
    cObj.revokedAt,
    0,
    Number.MAX_SAFE_INTEGER,
    true,
  );

  const consent: MetricsConsent = {
    enabled,
    ...(consentedAt !== undefined ? { consentedAt } : {}),
    ...(revokedAt !== undefined ? { revokedAt } : {}),
    schemaVersion: METRICS_SCHEMA_VERSION,
  };

  // If consent is not enabled, discard any stale events defensively only? No — honor stored events only if schema valid & sanitized.
  const events: MetricsEvent[] = [];
  if (Array.isArray(obj.events)) {
    for (const entry of obj.events) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const eObj = entry as Record<string, unknown>;
      if (typeof eObj.name !== "string" || !EVENT_SET.has(eObj.name)) continue;
      const ts = sanitizeFiniteNumber(
        eObj.ts,
        0,
        Number.MAX_SAFE_INTEGER,
        true,
      );
      if (ts === undefined) continue;
      const cleanData = sanitizeEventPayload(
        eObj.data as Record<string, unknown> | undefined,
      );
      events.push({
        name: eObj.name as MetricsEventName,
        ts,
        dayBucket: toDayBucket(ts),
        ...(Object.keys(cleanData).length > 0 ? { data: cleanData } : {}),
      });
    }
  }

  const bounded =
    events.length > MAX_METRICS_EVENTS
      ? events.slice(events.length - MAX_METRICS_EVENTS)
      : events;

  return {
    schemaVersion: METRICS_SCHEMA_VERSION,
    consent,
    events: bounded,
  };
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function calcPercentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(p * sorted.length) - 1),
  );
  return roundMs(sorted[idx]!);
}

function summarizeLatency(samples: readonly number[], targetMs: number): LatencySummary {
  if (samples.length === 0) {
    return {
      sampleCount: 0,
      medianMs: null,
      p95Ms: null,
      maxMs: null,
      targetMs,
      passedPrdTarget: null,
    };
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const p95Ms = calcPercentile(sorted, 0.95);
  return {
    sampleCount: sorted.length,
    medianMs: calcPercentile(sorted, 0.5),
    p95Ms,
    maxMs: roundMs(sorted[sorted.length - 1]!),
    targetMs,
    passedPrdTarget: p95Ms !== null ? p95Ms < targetMs : null,
  };
}

/**
 * Aggregates local milestone events into a strictly anonymous summary report
 * ready for B02 evaluation without exposing any personal or browsing data.
 */
export function buildAnonymousSummary(
  state: MetricsState,
  options: { trialStartAt?: number } = {},
): AnonymousMetricsSummary {
  const quickOpenSamples: number[] = [];
  const searchSamples: number[] = [];
  const endToEndSamples: number[] = [];
  const dayBuckets = new Set<string>();
  const exitReasonCounts: Partial<Record<MetricsExitReason, number>> = {};
  const queryKindCounts: Partial<Record<MetricsQueryKind, number>> = {};

  const stepEntered: Record<MetricsStep, number> = {
    onboarding: 0,
    first_source: 0,
    second_source: 0,
    search: 0,
    account_open: 0,
  };
  const stepCompleted: Record<MetricsStep, number> = {
    onboarding: 0,
    first_source: 0,
    second_source: 0,
    search: 0,
    account_open: 0,
  };
  const stepAbandoned: Record<MetricsStep, number> = {
    onboarding: 0,
    first_source: 0,
    second_source: 0,
    search: 0,
    account_open: 0,
  };
  const stepDurations: Record<MetricsStep, number[]> = {
    onboarding: [],
    first_source: [],
    second_source: [],
    search: [],
    account_open: [],
  };
  const stepExitReasons: Record<
    MetricsStep,
    Partial<Record<MetricsExitReason, number>>
  > = {
    onboarding: {},
    first_source: {},
    second_source: {},
    search: {},
    account_open: {},
  };

  let totalAccountLaunches = 0;
  let targetProfileMatched = 0;
  let mismatchesReported = 0;
  let endToEndWithin3s = 0;
  let endToEndFlagSamples = 0;

  let earliestTs: number | null = options.trialStartAt ?? null;
  let latestReuseTs: number | null = null;

  for (const ev of state.events) {
    dayBuckets.add(ev.dayBucket);
    if (earliestTs === null || ev.ts < earliestTs) {
      earliestTs = ev.ts;
    }

    const d = ev.data;
    switch (ev.name) {
      case "onboarding_started":
        stepEntered.onboarding += 1;
        stepEntered.first_source += 1;
        if (d?.durationMs !== undefined) {
          stepDurations.onboarding.push(d.durationMs);
        }
        break;
      case "first_source_connected":
        stepCompleted.onboarding += 1;
        stepCompleted.first_source += 1;
        stepEntered.second_source += 1;
        if (d?.durationMs !== undefined) {
          stepDurations.first_source.push(d.durationMs);
        }
        break;
      case "second_source_connected":
        stepCompleted.second_source += 1;
        stepEntered.search += 1;
        if (d?.durationMs !== undefined) {
          stepDurations.second_source.push(d.durationMs);
        }
        break;
      case "quick_panel_opened":
        if (d?.durationMs !== undefined) {
          quickOpenSamples.push(d.durationMs);
        }
        break;
      case "search_executed":
        stepCompleted.search += 1;
        stepEntered.account_open += 1;
        if (d?.durationMs !== undefined) {
          searchSamples.push(d.durationMs);
          stepDurations.search.push(d.durationMs);
        }
        if (d?.queryKind) {
          queryKindCounts[d.queryKind] =
            (queryKindCounts[d.queryKind] ?? 0) + 1;
        }
        if (latestReuseTs === null || ev.ts > latestReuseTs) {
          latestReuseTs = ev.ts;
        }
        break;
      case "bookmark_opened":
        stepCompleted.account_open += 1;
        if (d?.durationMs !== undefined) {
          endToEndSamples.push(d.durationMs);
          stepDurations.account_open.push(d.durationMs);
          endToEndFlagSamples += 1;
          const within =
            d.within3sTarget ?? d.durationMs < PRD_PERF_TARGETS.endToEndTaskMs;
          if (within) endToEndWithin3s += 1;
        } else if (d?.within3sTarget !== undefined) {
          endToEndFlagSamples += 1;
          if (d.within3sTarget) endToEndWithin3s += 1;
        }
        if (d?.openedInTargetProfile !== undefined) {
          totalAccountLaunches += 1;
          if (d.openedInTargetProfile) targetProfileMatched += 1;
        }
        if (latestReuseTs === null || ev.ts > latestReuseTs) {
          latestReuseTs = ev.ts;
        }
        break;
      case "account_launch_selected":
        if (d?.openedInTargetProfile !== undefined) {
          totalAccountLaunches += 1;
          if (d.openedInTargetProfile) targetProfileMatched += 1;
        }
        break;
      case "account_launch_mismatch_reported":
        mismatchesReported += 1;
        break;
      case "trial_abandoned":
        if (d?.step) {
          stepAbandoned[d.step] += 1;
          if (d.exitReason) {
            stepExitReasons[d.step][d.exitReason] =
              (stepExitReasons[d.step][d.exitReason] ?? 0) + 1;
          }
        }
        if (d?.exitReason) {
          exitReasonCounts[d.exitReason] =
            (exitReasonCounts[d.exitReason] ?? 0) + 1;
        }
        break;
    }
  }

  let day7Reused: boolean | null = null;
  if (earliestTs !== null && latestReuseTs !== null) {
    const spanDays = (latestReuseTs - earliestTs) / MS_PER_DAY;
    day7Reused = spanDays >= 6;
  }

  const funnel: MetricsStepFunnelStat[] = ALLOWED_METRICS_STEPS.map((step) => {
    const sorted = [...stepDurations[step]].sort((a, b) => a - b);
    return {
      step,
      entered: stepEntered[step],
      completed: stepCompleted[step],
      abandoned: stepAbandoned[step],
      medianDurationMs: calcPercentile(sorted, 0.5),
      p95DurationMs: calcPercentile(sorted, 0.95),
      exitReasons: stepExitReasons[step],
    };
  });

  return {
    schemaVersion: METRICS_SCHEMA_VERSION,
    consentEnabled: state.consent.enabled,
    totalEvents: state.events.length,
    activeDays: dayBuckets.size,
    day7Reused,
    funnel,
    latencies: {
      quickPanelOpen: summarizeLatency(
        quickOpenSamples,
        PRD_PERF_TARGETS.quickPanelOpenMs,
      ),
      searchQuery: summarizeLatency(searchSamples, PRD_PERF_TARGETS.queryMs),
      endToEndOpen: summarizeLatency(
        endToEndSamples,
        PRD_PERF_TARGETS.endToEndTaskMs,
      ),
    },
    accountAccuracy: {
      totalAccountLaunches,
      targetProfileMatched,
      mismatchesReported,
      zeroMismatchPassed: mismatchesReported === 0,
    },
    endToEnd3sHitRate: {
      samples: endToEndFlagSamples,
      within3s: endToEndWithin3s,
      ratio:
        endToEndFlagSamples > 0
          ? Math.round((endToEndWithin3s / endToEndFlagSamples) * 1000) / 1000
          : null,
    },
    exitReasonCounts,
    queryKindCounts,
  };
}

export function exportAnonymousSummaryJson(
  state: MetricsState,
  options: { trialStartAt?: number } = {},
): string {
  return JSON.stringify(buildAnonymousSummary(state, options), null, 2);
}

function resolveDataDir(override?: string | null): string | null {
  const dir = override ?? process.dataDir;
  return dir && dir.trim() ? dir : null;
}

const defaultFs: MetricsFsLike = {
  readFile: (p, enc) => fs.readFile(p, enc),
  writeFile: (p, content) => fs.writeFile(p, content),
  mkdir: (p, opts) => fs.mkdir(p, opts),
  unlink: (p) => fs.unlink(p),
};

export async function loadMetricsState(
  dataDirOverride?: string | null,
  fsImpl: MetricsFsLike = defaultFs,
): Promise<MetricsState> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return createDefaultMetricsState();

  const filePath = join(dir, METRICS_FILE);
  try {
    const text = await fsImpl.readFile(filePath, "utf8");
    return sanitizeMetricsState(JSON.parse(text) as unknown);
  } catch {
    return createDefaultMetricsState();
  }
}

export async function saveMetricsState(
  state: MetricsState,
  dataDirOverride?: string | null,
  fsImpl: MetricsFsLike = defaultFs,
): Promise<boolean> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir) return false;

  try {
    await fsImpl.mkdir(dir, { recursive: true });
    const filePath = join(dir, METRICS_FILE);
    const sanitized = sanitizeMetricsState(state);
    await fsImpl.writeFile(filePath, JSON.stringify(sanitized, null, 2));
    return true;
  } catch {
    return false;
  }
}

export async function deleteMetricsState(
  dataDirOverride?: string | null,
  fsImpl: MetricsFsLike = defaultFs,
): Promise<boolean> {
  const dir = resolveDataDir(dataDirOverride);
  if (!dir || !fsImpl.unlink) return false;

  try {
    await fsImpl.unlink(join(dir, METRICS_FILE));
    return true;
  } catch {
    return false;
  }
}
