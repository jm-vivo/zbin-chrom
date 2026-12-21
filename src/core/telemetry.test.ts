import { describe, expect, test } from "nsh/test";
import {
  MAX_METRICS_EVENTS,
  buildAnonymousSummary,
  clearMetricsEvents,
  createDefaultMetricsState,
  exportAnonymousSummaryJson,
  grantMetricsConsent,
  loadMetricsState,
  recordMetricsEvent,
  revokeMetricsConsent,
  sanitizeMetricsState,
  saveMetricsState,
  deleteMetricsState,
  type MetricsFsLike,
} from "./telemetry";

function createMemoryFs(): MetricsFsLike & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    async readFile(path: string) {
      const content = files.get(path);
      if (content === undefined) {
        const err = new Error(`ENOENT: ${path}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
      return content;
    },
    async writeFile(path: string, content: string) {
      files.set(path, content);
    },
    async mkdir() {
      // No-op in memory
    },
    async unlink(path: string) {
      if (!files.delete(path)) {
        const err = new Error(`ENOENT: ${path}`) as Error & { code: string };
        err.code = "ENOENT";
        throw err;
      }
    },
  };
}

describe("local opt-in telemetry (B02 privacy-minimal metrics)", () => {
  const T0 = 1797673200000; // 2026-12-19T15:00:00Z
  const DAY_MS = 24 * 60 * 60 * 1000;

  test("defaults to opted-out and ignores events until explicit consent", () => {
    const initial = createDefaultMetricsState();
    expect(initial.consent.enabled).toBe(false);
    expect(initial.events.length).toBe(0);

    const afterAttempt = recordMetricsEvent(
      initial,
      "onboarding_started",
      { durationMs: 1200 },
      T0,
    );
    expect(afterAttempt).toBe(initial);
    expect(afterAttempt.events.length).toBe(0);
  });

  test("records only allowlisted non-PII fields and strips all sensitive keys", () => {
    let state = grantMetricsConsent(createDefaultMetricsState(), T0);
    state = recordMetricsEvent(
      state,
      "bookmark_opened",
      {
        durationMs: 1840.256,
        sourceCount: 2,
        hitCount: 5,
        queryKind: "pinyin",
        openedInTargetProfile: true,
        within3sTarget: true,
        // Attempted PII leaks that must be stripped unconditionally
        email: "secret.user@company.dev",
        url: "https://internal.corp/payroll/2026",
        title: "Confidential Board Deck",
        path: "/Users/alice/Library/Application Support/Google/Chrome/Profile 1/Bookmarks",
        query: "salary bonus",
        note: "private note",
        account: "alice@gmail.com",
        host: "internal.corp",
        folder: "Finance/Secret",
        name: "Alice",
      },
      T0 + 5000,
    );

    expect(state.events.length).toBe(1);
    const serialized = JSON.stringify(state);
    expect(serialized).not.toContain("secret.user@company.dev");
    expect(serialized).not.toContain("internal.corp");
    expect(serialized).not.toContain("Confidential Board Deck");
    expect(serialized).not.toContain("/Users/alice");
    expect(serialized).not.toContain("salary bonus");
    expect(serialized).not.toContain("private note");
    expect(serialized).not.toContain("alice@gmail.com");
    expect(serialized).not.toContain("Finance/Secret");
    expect(serialized).not.toContain("Alice");

    expect(state.events[0]?.data).toEqual({
      durationMs: 1840.26,
      sourceCount: 2,
      hitCount: 5,
      queryKind: "pinyin",
      openedInTargetProfile: true,
      within3sTarget: true,
    });
  });

  test("revoking consent stops further recording and purges events by default", () => {
    let state = grantMetricsConsent(createDefaultMetricsState(), T0);
    state = recordMetricsEvent(state, "onboarding_started", undefined, T0);
    state = recordMetricsEvent(
      state,
      "first_source_connected",
      { durationMs: 15_000, sourceCount: 1 },
      T0 + 15_000,
    );
    expect(state.events.length).toBe(2);

    const revokedPurged = revokeMetricsConsent(state, { now: T0 + 20_000 });
    expect(revokedPurged.consent.enabled).toBe(false);
    expect(revokedPurged.events.length).toBe(0);

    const afterRevoke = recordMetricsEvent(
      revokedPurged,
      "second_source_connected",
      { durationMs: 22_000, sourceCount: 2 },
      T0 + 25_000,
    );
    expect(afterRevoke.events.length).toBe(0);

    // Explicit keep option pauses recording without deleting prior events
    const revokedKept = revokeMetricsConsent(state, {
      purgeEvents: false,
      now: T0 + 20_000,
    });
    expect(revokedKept.consent.enabled).toBe(false);
    expect(revokedKept.events.length).toBe(2);
    expect(clearMetricsEvents(revokedKept).events.length).toBe(0);
  });

  test("enforces bounded ring buffer size and safe loader sanitization", () => {
    let state = grantMetricsConsent(createDefaultMetricsState(), T0);
    for (let i = 0; i < MAX_METRICS_EVENTS + 40; i += 1) {
      state = recordMetricsEvent(
        state,
        "search_executed",
        { durationMs: i, queryKind: "text" },
        T0 + i * 1000,
      );
    }
    expect(state.events.length).toBe(MAX_METRICS_EVENTS);
    expect(state.events[0]?.data?.durationMs).toBe(40);

    // Malformed / tampered input fails closed and strips injected strings
    expect(sanitizeMetricsState(null).consent.enabled).toBe(false);
    expect(sanitizeMetricsState("corrupt").consent.enabled).toBe(false);
    const sanitized = sanitizeMetricsState({
      consent: { enabled: "yes" },
      events: [
        {
          name: "search_executed",
          ts: T0,
          data: {
            durationMs: -50,
            hitCount: Number.NaN,
            queryKind: "invalid_kind",
            url: "https://leak.example.com",
          },
        },
        { name: "unknown_event", ts: T0 },
      ],
    });
    expect(sanitized.consent.enabled).toBe(false);
    expect(sanitized.events.length).toBe(1);
    expect(JSON.stringify(sanitized)).not.toContain("leak.example.com");
    expect(sanitized.events[0]?.data?.durationMs).toBe(0);
    expect(sanitized.events[0]?.data?.queryKind).toBeUndefined();
  });

  test("aggregates anonymous funnel, PRD latency targets, mismatches, exit reasons, and day-7 reuse", () => {
    let state = grantMetricsConsent(createDefaultMetricsState(), T0);
    state = recordMetricsEvent(state, "onboarding_started", undefined, T0);
    state = recordMetricsEvent(
      state,
      "first_source_connected",
      { durationMs: 12_000, sourceCount: 1 },
      T0 + 12_000,
    );
    state = recordMetricsEvent(
      state,
      "second_source_connected",
      { durationMs: 18_500, sourceCount: 2 },
      T0 + 30_500,
    );
    state = recordMetricsEvent(
      state,
      "quick_panel_opened",
      { durationMs: 92 },
      T0 + 31_000,
    );
    state = recordMetricsEvent(
      state,
      "search_executed",
      { durationMs: 14, queryKind: "text", hitCount: 3 },
      T0 + 31_500,
    );
    state = recordMetricsEvent(
      state,
      "bookmark_opened",
      { durationMs: 2150, openedInTargetProfile: true },
      T0 + 33_000,
    );
    state = recordMetricsEvent(
      state,
      "trial_abandoned",
      { step: "second_source", exitReason: "permission_denied" },
      T0 + 40_000,
    );
    // Day-7 return usage
    state = recordMetricsEvent(
      state,
      "search_executed",
      { durationMs: 19, queryKind: "pinyin", hitCount: 2 },
      T0 + 7 * DAY_MS,
    );
    state = recordMetricsEvent(
      state,
      "bookmark_opened",
      { durationMs: 3600, openedInTargetProfile: true },
      T0 + 7 * DAY_MS + 3600,
    );

    const summary = buildAnonymousSummary(state, { trialStartAt: T0 });
    expect(summary.totalEvents).toBe(9);
    expect(summary.activeDays).toBe(2);
    expect(summary.day7Reused).toBe(true);
    expect(summary.latencies.quickPanelOpen.passedPrdTarget).toBe(true);
    expect(summary.latencies.searchQuery.passedPrdTarget).toBe(true);
    expect(summary.accountAccuracy.totalAccountLaunches).toBe(2);
    expect(summary.accountAccuracy.targetProfileMatched).toBe(2);
    expect(summary.accountAccuracy.mismatchesReported).toBe(0);
    expect(summary.accountAccuracy.zeroMismatchPassed).toBe(true);
    expect(summary.endToEnd3sHitRate).toEqual({
      samples: 2,
      within3s: 1,
      ratio: 0.5,
    });
    expect(summary.exitReasonCounts.permission_denied).toBe(1);
    expect(summary.queryKindCounts).toEqual({ text: 1, pinyin: 1 });

    const secondStep = summary.funnel.find((s) => s.step === "second_source");
    expect(secondStep?.entered).toBe(1);
    expect(secondStep?.completed).toBe(1);
    expect(secondStep?.abandoned).toBe(1);
    expect(secondStep?.exitReasons.permission_denied).toBe(1);

    const exported = JSON.parse(exportAnonymousSummaryJson(state)) as {
      schemaVersion: number;
      accountAccuracy: { mismatchesReported: number };
    };
    expect(exported.schemaVersion).toBe(1);
    expect(exported.accountAccuracy.mismatchesReported).toBe(0);
  });

  test("persists, reloads, and deletes local metrics file safely", async () => {
    const memFs = createMemoryFs();
    const dir = "/virtual/app-data";

    const initial = await loadMetricsState(dir, memFs);
    expect(initial.consent.enabled).toBe(false);

    let state = grantMetricsConsent(initial, T0);
    state = recordMetricsEvent(
      state,
      "search_executed",
      { durationMs: 11.5, queryKind: "syntax" },
      T0 + 1000,
    );
    expect(await saveMetricsState(state, dir, memFs)).toBe(true);

    const reloaded = await loadMetricsState(dir, memFs);
    expect(reloaded.consent.enabled).toBe(true);
    expect(reloaded.events.length).toBe(1);
    expect(reloaded.events[0]?.data?.queryKind).toBe("syntax");

    expect(await deleteMetricsState(dir, memFs)).toBe(true);
    const afterDelete = await loadMetricsState(dir, memFs);
    expect(afterDelete.consent.enabled).toBe(false);
    expect(afterDelete.events.length).toBe(0);
  });
});
