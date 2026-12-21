import fs from "fs/promises";
import { join } from "path";
import process from "process";
import type { BrowserKind } from "./types";

export type VerifiedInstallBrowser = "chrome" | "edge";
export type InstallBrowserChoice = VerifiedInstallBrowser | "other";

export type StepCheckStatus = "idle" | "succeeded" | "failed" | "skipped";
export type StageState = "pending" | "active" | "done" | "warning" | "failed";

export type FirstBatchMissingReason =
  | "zero_bookmarks"
  | "connected_no_inject"
  | "no_extension_connection"
  | null;

export type StuckPointStep =
  | "bridge"
  | "prepare_folder"
  | "copy_url"
  | "open_folder"
  | "unverified_browser"
  | "await_connection"
  | "first_batch";

export type RecoveryMethod =
  | "retry"
  | "manual_url"
  | "manual_path"
  | "file_import"
  | "switch_browser";

export interface VerifiedBrowserPath {
  id: VerifiedInstallBrowser;
  name: string;
  shortName: "Chrome" | "Edge";
  extensionsUrl: "chrome://extensions" | "edge://extensions";
}

export interface VerifiedBrowserInstallGuide extends VerifiedBrowserPath {
  verified: true;
  devModePosition: "top-right" | "left-sidebar";
}

export interface UnverifiedBrowserInstallGuide {
  id: "other";
  verified: false;
  extensionsUrl: null;
  verifiedPaths: readonly VerifiedBrowserPath[];
}

export type BrowserInstallGuide =
  | VerifiedBrowserInstallGuide
  | UnverifiedBrowserInstallGuide;

export interface StepCheckResult {
  status: StepCheckStatus;
  code?: string;
  detail?: string;
  checkedAt?: number;
}

export interface ExtensionInstallChecks {
  bridge: StepCheckResult;
  prepareFolder: StepCheckResult;
  copyUrl: StepCheckResult;
  openFolder: StepCheckResult;
  copyPath: StepCheckResult;
  firstBatchCheck: StepCheckResult;
}

export interface ExtensionConnectionState {
  connectedAt: number;
  browser?: BrowserKind;
  lastInjectedAt?: number;
  lastInjectedBookmarkCount?: number;
  lastInjectedSourceId?: string;
}

export interface InstallStageSummary {
  id: "prepare" | "connect" | "first_batch";
  state: StageState;
}

export interface InstallProgressInput {
  browser: InstallBrowserChoice;
  bridgeRunning: boolean;
  extensionDir: string | null;
  checks: ExtensionInstallChecks;
  connection: ExtensionConnectionState | null;
  extensionSourceCount: number;
  extensionBookmarkCount: number;
  importedBookmarkCount: number;
  now: number;
  awaitingSince: number | null;
  firstBatchTimeoutMs?: number;
}

export interface InstallProgressState {
  stages: [InstallStageSummary, InstallStageSummary, InstallStageSummary];
  prepareReady: boolean;
  extensionConnected: boolean;
  firstBatchReceived: boolean;
  firstBatchMissing: boolean;
  firstBatchReason: FirstBatchMissingReason;
  hasTrialImport: boolean;
  anyFailure: boolean;
}

export interface OnboardingStuckPoint {
  step: StuckPointStep;
  reason: string;
  occurredAt: number;
  resolvedAt?: number;
  recoveryAction?: RecoveryMethod;
}

export interface OnboardingSession {
  schemaVersion: 1;
  startedAt: number | null;
  browser: InstallBrowserChoice;
  completedAt: number | null;
  elapsedMs: number | null;
  completionMethod: "extension" | "file-import" | null;
  stuckPoints: OnboardingStuckPoint[];
}

export const FIRST_BATCH_WAIT_TIMEOUT_MS = 20_000;

export const INSTALL_BROWSER_CHOICES: readonly InstallBrowserChoice[] = [
  "chrome",
  "edge",
  "other",
];

export const VERIFIED_BROWSER_PATHS: readonly VerifiedBrowserPath[] = [
  {
    id: "chrome",
    name: "Google Chrome",
    shortName: "Chrome",
    extensionsUrl: "chrome://extensions",
  },
  {
    id: "edge",
    name: "Microsoft Edge",
    shortName: "Edge",
    extensionsUrl: "edge://extensions",
  },
];

const VERIFIED_GUIDES: Record<
  VerifiedInstallBrowser,
  VerifiedBrowserInstallGuide
> = {
  chrome: {
    ...VERIFIED_BROWSER_PATHS[0]!,
    verified: true,
    devModePosition: "top-right",
  },
  edge: {
    ...VERIFIED_BROWSER_PATHS[1]!,
    verified: true,
    devModePosition: "left-sidebar",
  },
};

export function normalizeInstallBrowserChoice(
  value: string | null | undefined,
): InstallBrowserChoice {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "chrome") return "chrome";
  if (normalized === "edge") return "edge";
  return "other";
}

/**
 * Resolves the verified installation guide for a browser.
 * Only Chrome (`chrome://extensions`) and Edge (`edge://extensions`) are verified;
 * any other browser returns an unverified guide listing only verified paths and recommending file import.
 */
export function getBrowserInstallGuide(
  browser: InstallBrowserChoice | BrowserKind | string,
): BrowserInstallGuide {
  const normalized = normalizeInstallBrowserChoice(browser);
  if (normalized === "chrome" || normalized === "edge") {
    return VERIFIED_GUIDES[normalized];
  }
  return {
    id: "other",
    verified: false,
    extensionsUrl: null,
    verifiedPaths: VERIFIED_BROWSER_PATHS,
  };
}

export function createInitialInstallChecks(): ExtensionInstallChecks {
  return {
    bridge: { status: "idle" },
    prepareFolder: { status: "idle" },
    copyUrl: { status: "idle" },
    openFolder: { status: "idle" },
    copyPath: { status: "idle" },
    firstBatchCheck: { status: "idle" },
  };
}

export function computeInstallProgress(
  input: InstallProgressInput,
): InstallProgressState {
  const timeoutMs = input.firstBatchTimeoutMs ?? FIRST_BATCH_WAIT_TIMEOUT_MS;
  const prepareReady =
    Boolean(input.extensionDir) || input.extensionSourceCount > 0;
  const extensionConnected =
    Boolean(input.connection?.connectedAt) || input.extensionSourceCount > 0;
  const firstBatchReceived = input.extensionBookmarkCount > 0;
  const hasTrialImport = !firstBatchReceived && input.importedBookmarkCount > 0;

  // Stage 1: Files prepared
  let prepareState: StageState = "pending";
  if (input.checks.prepareFolder.status === "failed") {
    prepareState = "failed";
  } else if (prepareReady) {
    if (
      input.checks.copyUrl.status === "failed" ||
      input.checks.openFolder.status === "failed"
    ) {
      prepareState = "warning";
    } else {
      prepareState = "done";
    }
  }

  // Stage 2: Waiting for extension connection
  let connectState: StageState = "pending";
  if (extensionConnected) {
    connectState = "done";
  } else if (
    !input.bridgeRunning &&
    (input.checks.bridge.status === "failed" || prepareReady)
  ) {
    connectState = "failed";
  } else if (prepareReady && input.bridgeRunning) {
    connectState = "active";
  }

  // Stage 3: First batch of bookmarks received
  const injectedEmpty =
    input.connection?.lastInjectedAt !== undefined &&
    input.connection.lastInjectedAt > 0 &&
    (input.connection.lastInjectedBookmarkCount ?? 0) === 0;
  const timedOut =
    !firstBatchReceived &&
    prepareReady &&
    input.awaitingSince !== null &&
    input.now - input.awaitingSince >= timeoutMs;
  const explicitCheckFailed =
    !firstBatchReceived && input.checks.firstBatchCheck.status === "failed";

  let firstBatchReason: FirstBatchMissingReason = null;
  if (!firstBatchReceived) {
    if (injectedEmpty) {
      firstBatchReason = "zero_bookmarks";
    } else if (explicitCheckFailed || timedOut) {
      firstBatchReason = extensionConnected
        ? "connected_no_inject"
        : "no_extension_connection";
    }
  }
  const firstBatchMissing = firstBatchReason !== null;

  let firstBatchState: StageState = "pending";
  if (firstBatchReceived) {
    firstBatchState = "done";
  } else if (firstBatchMissing) {
    firstBatchState = "warning";
  } else if (extensionConnected) {
    firstBatchState = "active";
  }

  const anyFailure =
    input.checks.bridge.status === "failed" ||
    input.checks.prepareFolder.status === "failed" ||
    input.checks.copyUrl.status === "failed" ||
    input.checks.openFolder.status === "failed" ||
    firstBatchMissing;

  return {
    stages: [
      { id: "prepare", state: prepareState },
      { id: "connect", state: connectState },
      { id: "first_batch", state: firstBatchState },
    ],
    prepareReady,
    extensionConnected,
    firstBatchReceived,
    firstBatchMissing,
    firstBatchReason,
    hasTrialImport,
    anyFailure,
  };
}

export async function tryCopyText(
  text: string,
  writeText: (value: string) => Promise<unknown>,
  now = Date.now(),
): Promise<StepCheckResult> {
  try {
    const outcome = await writeText(text);
    if (outcome === "failed") {
      return {
        status: "failed",
        code: "clipboard_denied",
        detail: "clipboard_write_failed",
        checkedAt: now,
      };
    }
    return { status: "succeeded", detail: text, checkedAt: now };
  } catch (err) {
    return {
      status: "failed",
      code: "clipboard_denied",
      detail: err instanceof Error ? err.message : String(err),
      checkedAt: now,
    };
  }
}

export async function tryOpenExtensionFolder(
  dir: string,
  openPathFn: (path: string) => Promise<void>,
  revealPathFn: (path: string) => Promise<void>,
  now = Date.now(),
): Promise<StepCheckResult> {
  try {
    await openPathFn(dir);
    return { status: "succeeded", detail: dir, checkedAt: now };
  } catch (openErr) {
    try {
      await revealPathFn(dir);
      return { status: "succeeded", detail: dir, checkedAt: now };
    } catch (revealErr) {
      const detail =
        revealErr instanceof Error
          ? revealErr.message
          : openErr instanceof Error
            ? openErr.message
            : String(openErr);
      return {
        status: "failed",
        code: "open_failed",
        detail,
        checkedAt: now,
      };
    }
  }
}

export function createOnboardingSession(
  browser: InstallBrowserChoice = "chrome",
): OnboardingSession {
  return {
    schemaVersion: 1,
    startedAt: null,
    browser,
    completedAt: null,
    elapsedMs: null,
    completionMethod: null,
    stuckPoints: [],
  };
}

export function startOnboardingSession(
  session: OnboardingSession,
  now: number,
  browser?: InstallBrowserChoice,
): OnboardingSession {
  const nextBrowser = browser ?? session.browser;
  if (session.startedAt !== null) {
    if (nextBrowser === session.browser) return session;
    return { ...session, browser: nextBrowser };
  }
  return {
    ...session,
    startedAt: now,
    browser: nextBrowser,
  };
}

export function recordOnboardingStuckPoint(
  session: OnboardingSession,
  step: StuckPointStep,
  reason: string,
  now: number,
): OnboardingSession {
  const started = startOnboardingSession(session, now);
  const openIdx = started.stuckPoints.findIndex(
    (p) => p.step === step && p.resolvedAt === undefined,
  );
  if (openIdx >= 0) {
    const existing = started.stuckPoints[openIdx]!;
    if (existing.reason === reason) return started;
    const next = [...started.stuckPoints];
    next[openIdx] = { ...existing, reason, occurredAt: now };
    return { ...started, stuckPoints: next };
  }
  return {
    ...started,
    stuckPoints: [
      ...started.stuckPoints,
      {
        step,
        reason,
        occurredAt: now,
      },
    ],
  };
}

export function resolveOnboardingStuckPoint(
  session: OnboardingSession,
  step: StuckPointStep,
  recoveryAction: RecoveryMethod,
  now: number,
): OnboardingSession {
  let changed = false;
  const next = session.stuckPoints.map((p) => {
    if (p.step === step && p.resolvedAt === undefined) {
      changed = true;
      return { ...p, resolvedAt: now, recoveryAction };
    }
    return p;
  });
  return changed ? { ...session, stuckPoints: next } : session;
}

export function completeOnboardingSession(
  session: OnboardingSession,
  method: "extension" | "file-import",
  now: number,
): OnboardingSession {
  const startedAt = session.startedAt ?? now;
  const resolvedSteps: StuckPointStep[] =
    method === "extension"
      ? ["await_connection", "first_batch", "bridge"]
      : [
          "unverified_browser",
          "copy_url",
          "open_folder",
          "prepare_folder",
          "await_connection",
          "first_batch",
          "bridge",
        ];
  const recovery: RecoveryMethod =
    method === "extension" ? "retry" : "file_import";

  const stuckPoints = session.stuckPoints.map((p) =>
    p.resolvedAt === undefined && resolvedSteps.includes(p.step)
      ? { ...p, resolvedAt: now, recoveryAction: recovery }
      : p,
  );

  // Preserve the earliest first-account completion duration, while upgrading method to extension if completed later.
  const alreadyCompleted = session.completedAt !== null;
  const completedAt = alreadyCompleted ? session.completedAt! : now;
  const elapsedMs = alreadyCompleted
    ? session.elapsedMs ?? Math.max(0, completedAt - startedAt)
    : Math.max(0, now - startedAt);
  const completionMethod =
    session.completionMethod === "extension" ? "extension" : method;

  return {
    ...session,
    startedAt,
    completedAt,
    elapsedMs,
    completionMethod,
    stuckPoints,
  };
}

export function onboardingElapsedMs(
  session: OnboardingSession,
  now: number,
): number | null {
  if (session.elapsedMs !== null) return session.elapsedMs;
  if (session.startedAt === null) return null;
  return Math.max(0, now - session.startedAt);
}

const ONBOARDING_METRICS_FILE = "onboarding-metrics.json";

function resolveMetricsPath(dataDirOverride?: string | null): string | null {
  const base = dataDirOverride ?? process.dataDir;
  if (!base || !base.trim()) return null;
  return join(base, ONBOARDING_METRICS_FILE);
}

export async function saveOnboardingSession(
  session: OnboardingSession,
  dataDirOverride?: string | null,
): Promise<string | null> {
  const filePath = resolveMetricsPath(dataDirOverride);
  if (!filePath) return null;
  try {
    const dir = dataDirOverride ?? process.dataDir;
    if (dir) await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(session, null, 2));
    return filePath;
  } catch {
    return null;
  }
}

export function parseOnboardingSession(
  raw: string,
): OnboardingSession | null {
  try {
    const parsed = JSON.parse(raw) as Partial<OnboardingSession>;
    if (!parsed || typeof parsed !== "object") return null;
    const stuckPoints: OnboardingStuckPoint[] = Array.isArray(
      parsed.stuckPoints,
    )
      ? parsed.stuckPoints.filter(
          (p): p is OnboardingStuckPoint =>
            Boolean(p) &&
            typeof p === "object" &&
            typeof p.step === "string" &&
            typeof p.reason === "string" &&
            typeof p.occurredAt === "number",
        )
      : [];
    return {
      schemaVersion: 1,
      startedAt: typeof parsed.startedAt === "number" ? parsed.startedAt : null,
      browser: normalizeInstallBrowserChoice(parsed.browser),
      completedAt:
        typeof parsed.completedAt === "number" ? parsed.completedAt : null,
      elapsedMs: typeof parsed.elapsedMs === "number" ? parsed.elapsedMs : null,
      completionMethod:
        parsed.completionMethod === "extension" ||
        parsed.completionMethod === "file-import"
          ? parsed.completionMethod
          : null,
      stuckPoints,
    };
  } catch {
    return null;
  }
}

export async function loadOnboardingSession(
  dataDirOverride?: string | null,
): Promise<OnboardingSession | null> {
  const filePath = resolveMetricsPath(dataDirOverride);
  if (!filePath) return null;
  try {
    if (!(await fs.exists(filePath))) return null;
    const raw = await fs.readFile(filePath, "utf8");
    return parseOnboardingSession(raw);
  } catch {
    return null;
  }
}
