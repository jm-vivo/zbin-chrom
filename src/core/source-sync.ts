import { fnv1aHex } from "./hash";
import type {
  DiscoveryError,
  RawBookmark,
  Source,
  SourceError,
  SourceOrigin,
  SourceSyncState,
} from "./types";

export interface SourceLoadError {
  sourceId?: string;
  path: string;
  code: string;
  message: string;
}

export interface SourceSyncSummary {
  succeededCount: number;
  failedCount: number;
  failedSourceIds: string[];
  /** Non-empty when an unmapped file failed to load (e.g. brand-new corrupted snapshot). */
  unmappedErrors: SourceLoadError[];
  at: number;
}

export interface ReconcileInput {
  now: number;
  prevSources: readonly Source[];
  prevRawBookmarks: readonly RawBookmark[];
  /** Freshly discovered local sources (before reading their Bookmarks files). */
  discoveredLocalSources: readonly Source[];
  /** Result of reading & parsing each discovered local source, keyed by sourceId. */
  localReadResults: ReadonlyMap<
    string,
    { ok: true; bookmarks: RawBookmark[] } | { ok: false; error: SourceError }
  >;
  discoveryErrors: readonly DiscoveryError[];
  injectedSources: readonly Source[];
  injectedRawBookmarks: readonly RawBookmark[];
  injectedErrors?: readonly SourceLoadError[];
  importedSources: readonly Source[];
  importedRawBookmarks: readonly RawBookmark[];
  importedErrors?: readonly SourceLoadError[];
  /**
   * When true (background/extension-received passes), local sources that were already healthy
   * and whose mtime & bookmark list did not change preserve their prior `lastReadAt`/`lastSyncedAt`
   * so unrelated polls never falsely advance local timestamps or trigger store re-renders.
   */
  preserveUnchangedLocalTimestamps?: boolean;
}

export interface ReconcileResult {
  sources: Source[];
  rawBookmarks: RawBookmark[];
  summary: SourceSyncSummary;
  overallStatus: "ready" | "partial" | "error";
  /** True if at least one source succeeded in this sync pass. */
  anySucceeded: boolean;
}

export interface DescribedSourceStatus {
  origin: SourceOrigin;
  state: SourceSyncState;
  lastSuccessAt?: number;
  lastError?: SourceError;
  /**
   * True/false only when explicitly reported by the source/extension.
   * `undefined` means there is no evidence — UI must not claim live sync or offline.
   */
  autoSync?: boolean;
  /** True when the source failed its latest attempt while retaining an older snapshot. */
  retainingSnapshot: boolean;
}

export function normalizeSourceError(err: unknown, at: number, fallbackCode = "E_READ_FAILED"): SourceError {
  if (err && typeof err === "object") {
    const codeRaw = "code" in err ? (err as { code?: unknown }).code : undefined;
    const msgRaw = "message" in err ? (err as { message?: unknown }).message : undefined;
    const code = typeof codeRaw === "string" && codeRaw.trim() ? codeRaw.trim() : fallbackCode;
    const message =
      typeof msgRaw === "string" && msgRaw.trim()
        ? msgRaw.trim()
        : err instanceof Error && err.message
          ? err.message
          : code;
    return { code, message, at };
  }
  const message = typeof err === "string" && err.trim() ? err.trim() : String(err);
  return { code: fallbackCode, message, at };
}

function groupBookmarksBySource(raw: readonly RawBookmark[]): Map<string, RawBookmark[]> {
  const map = new Map<string, RawBookmark[]>();
  for (const bm of raw) {
    let list = map.get(bm.sourceId);
    if (!list) {
      list = [];
      map.set(bm.sourceId, list);
    }
    list.push(bm);
  }
  return map;
}

function pathMatchesDiscoveryError(bookmarksPath: string, errorPath: string): boolean {
  if (!bookmarksPath || !errorPath) return false;
  if (bookmarksPath === errorPath) return true;
  const normErr = errorPath.endsWith("/") ? errorPath : `${errorPath}/`;
  if (bookmarksPath.startsWith(normErr)) return true;
  // Error on "<base>/Local State" covers all profiles under "<base>/"
  if (errorPath.endsWith("/Local State")) {
    const base = errorPath.slice(0, -"/Local State".length);
    const normBase = base.endsWith("/") ? base : `${base}/`;
    if (bookmarksPath.startsWith(normBase)) return true;
  }
  return false;
}

function buildErrorRecord(prev: Source, error: SourceError): Source {
  const prevSuccessAt = prev.syncStatus?.lastSuccessAt ?? prev.lastSyncedAt;
  return {
    ...prev,
    lastSyncedAt: prevSuccessAt,
    syncStatus: {
      state: "error",
      lastSuccessAt: prevSuccessAt,
      lastError: error,
      ...(prev.autoSync !== undefined ? { autoSyncEnabled: prev.autoSync } : {}),
    },
  };
}

export function rawBookmarksEqual(
  a: readonly RawBookmark[],
  b: readonly RawBookmark[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.sourceId !== y.sourceId ||
      x.guid !== y.guid ||
      x.title !== y.title ||
      x.url !== y.url ||
      x.dateAdded !== y.dateAdded ||
      (x.dateLastUsed ?? 0) !== (y.dateLastUsed ?? 0) ||
      x.folderPath.length !== y.folderPath.length
    ) {
      return false;
    }
    for (let j = 0; j < x.folderPath.length; j += 1) {
      if (x.folderPath[j] !== y.folderPath[j]) return false;
    }
    if (Boolean(x.xPost) !== Boolean(y.xPost)) return false;
    if (
      x.xPost &&
      y.xPost &&
      (x.xPost.id !== y.xPost.id ||
        x.xPost.author !== y.xPost.author ||
        x.xPost.text !== y.xPost.text ||
        x.xPost.publishedAt !== y.xPost.publishedAt)
    ) {
      return false;
    }
  }
  return true;
}

function stringArraysEqual(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  if (a === b) return true;
  const la = a?.length ?? 0;
  const lb = b?.length ?? 0;
  if (la !== lb) return false;
  for (let i = 0; i < la; i += 1) {
    if (a![i] !== b![i]) return false;
  }
  return true;
}

function sourceErrorsEqual(
  a: SourceError | undefined,
  b: SourceError | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.code === b.code && a.message === b.message && a.at === b.at;
}

export function sourcesEqual(
  a: readonly Source[],
  b: readonly Source[],
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.id !== y.id ||
      x.browser !== y.browser ||
      x.profileDir !== y.profileDir ||
      x.profileId !== y.profileId ||
      x.accountId !== y.accountId ||
      x.identityKind !== y.identityKind ||
      x.name !== y.name ||
      x.alias !== y.alias ||
      x.account !== y.account ||
      x.gaiaName !== y.gaiaName ||
      x.channel !== y.channel ||
      x.origin !== y.origin ||
      x.bookmarksPath !== y.bookmarksPath ||
      x.enabled !== y.enabled ||
      x.syncedAt !== y.syncedAt ||
      x.receivedAt !== y.receivedAt ||
      x.importedAt !== y.importedAt ||
      x.lastReadAt !== y.lastReadAt ||
      x.lastSyncedAt !== y.lastSyncedAt ||
      x.mtimeMs !== y.mtimeMs ||
      x.autoSync !== y.autoSync ||
      x.contentHash !== y.contentHash ||
      x.importFileName !== y.importFileName ||
      x.importFilePath !== y.importFilePath ||
      x.lastRawCount !== y.lastRawCount ||
      x.extensionVersion !== y.extensionVersion ||
      !stringArraysEqual(x.migratedFrom, y.migratedFrom)
    ) {
      return false;
    }
    const sx = x.syncStatus;
    const sy = y.syncStatus;
    if (sx !== sy) {
      if (!sx || !sy) return false;
      if (
        sx.state !== sy.state ||
        sx.lastSuccessAt !== sy.lastSuccessAt ||
        sx.autoSyncEnabled !== sy.autoSyncEnabled ||
        !sourceErrorsEqual(sx.lastError, sy.lastError)
      ) {
        return false;
      }
    }
  }
  return true;
}

function buildSuccessRecord(
  next: Source,
  prev: Source | undefined,
  successAt: number,
): Source {
  const autoSync = next.autoSync !== undefined ? next.autoSync : undefined;
  return {
    ...next,
    enabled: prev ? prev.enabled : next.enabled,
    lastSyncedAt: successAt,
    autoSync,
    syncStatus: {
      state: "ok",
      lastSuccessAt: successAt,
      ...(autoSync !== undefined ? { autoSyncEnabled: autoSync } : {}),
    },
  };
}

function errorForSourceId(
  errors: readonly SourceLoadError[] | undefined,
  sourceId: string,
): SourceLoadError | undefined {
  return errors?.find((e) => e.sourceId === sourceId);
}

/**
 * Reconciles previous source state with the results of a sync pass.
 *
 * Guarantees:
 * 1. If a source fails to read or parse, its previous bookmarks and `lastSyncedAt`
 *    are preserved verbatim and its `syncStatus` records the failure.
 * 2. When a previously failed source recovers, its new bookmarks and timestamp replace
 *    the old snapshot and the failure is cleared.
 * 3. Summary accurately counts succeeded and failed sources independently.
 */
export function reconcileSources(input: ReconcileInput): ReconcileResult {
  const { now } = input;
  const prevById = new Map<string, Source>(input.prevSources.map((s) => [s.id, s]));
  const prevBmBySource = groupBookmarksBySource(input.prevRawBookmarks);
  const injectedBmBySource = groupBookmarksBySource(input.injectedRawBookmarks);
  const importedBmBySource = groupBookmarksBySource(input.importedRawBookmarks);

  const injectedOut: Source[] = [];
  const localOut: Source[] = [];
  const importedOut: Source[] = [];
  const rawOut: RawBookmark[] = [];

  let succeededCount = 0;
  let failedCount = 0;
  const failedSourceIds: string[] = [];
  const unmappedErrors: SourceLoadError[] = [];

  const seenInjected = new Set<string>();
  const seenLocal = new Set<string>();
  const seenImported = new Set<string>();

  // 1. Injected extension sources
  for (const s of input.injectedSources) {
    seenInjected.add(s.id);
    const prev = prevById.get(s.id);
    const loadErr = errorForSourceId(input.injectedErrors, s.id);
    if (loadErr) {
      failedCount += 1;
      failedSourceIds.push(s.id);
      if (prev) {
        injectedOut.push(buildErrorRecord(prev, { code: loadErr.code, message: loadErr.message, at: now }));
        rawOut.push(...(prevBmBySource.get(s.id) ?? []));
      } else {
        unmappedErrors.push(loadErr);
      }
      continue;
    }
    const successAt = s.lastSyncedAt ?? prev?.lastSyncedAt ?? now;
    injectedOut.push(buildSuccessRecord({ ...s, origin: s.origin === "x" ? "x" : "extension" }, prev, successAt));
    rawOut.push(...(injectedBmBySource.get(s.id) ?? []));
    succeededCount += 1;
  }

  for (const err of input.injectedErrors ?? []) {
    if (err.sourceId && seenInjected.has(err.sourceId)) continue;
    if (err.sourceId) {
      const prev = prevById.get(err.sourceId);
      if (prev) {
        seenInjected.add(prev.id);
        failedCount += 1;
        failedSourceIds.push(prev.id);
        injectedOut.push(buildErrorRecord(prev, { code: err.code, message: err.message, at: now }));
        rawOut.push(...(prevBmBySource.get(prev.id) ?? []));
        continue;
      }
    }
    failedCount += 1;
    unmappedErrors.push(err);
  }

  // 2. Local discovered sources
  for (const s of input.discoveredLocalSources) {
    seenLocal.add(s.id);
    const prev = prevById.get(s.id);
    const readResult = input.localReadResults.get(s.id);
    if (!readResult || !readResult.ok) {
      const error: SourceError = readResult && !readResult.ok
        ? readResult.error
        : { code: "E_READ_FAILED", message: "No read result for source", at: now };
      failedCount += 1;
      failedSourceIds.push(s.id);
      const preserved: Source = prev
        ? buildErrorRecord(prev, error)
        : {
            ...s,
            origin: "local",
            enabled: true,
            lastReadAt: undefined,
            lastSyncedAt: undefined,
            mtimeMs: undefined,
            syncStatus: {
              state: "error",
              lastSuccessAt: undefined,
              lastError: error,
            },
          };
      localOut.push(preserved);
      if (prev) {
        rawOut.push(...(prevBmBySource.get(prev.id) ?? []));
      }
      continue;
    }

    const prevHealthy =
      Boolean(prev) &&
      prev!.syncStatus?.state !== "error" &&
      typeof (prev!.lastReadAt ?? prev!.lastSyncedAt) === "number" &&
      (prev!.lastReadAt ?? prev!.lastSyncedAt)! > 0;
    const unchangedLocal =
      Boolean(input.preserveUnchangedLocalTimestamps) &&
      prevHealthy &&
      prev!.mtimeMs !== undefined &&
      s.mtimeMs !== undefined &&
      Math.floor(prev!.mtimeMs) === Math.floor(s.mtimeMs) &&
      rawBookmarksEqual(prevBmBySource.get(s.id) ?? [], readResult.bookmarks);
    const localSuccessAt = unchangedLocal
      ? (prev!.lastReadAt ?? prev!.lastSyncedAt ?? now)
      : now;

    localOut.push(
      buildSuccessRecord(
        { ...s, origin: "local", lastReadAt: localSuccessAt },
        prev,
        localSuccessAt,
      ),
    );
    rawOut.push(...readResult.bookmarks);
    succeededCount += 1;
  }

  // Preserve previously-known local sources that vanished due to a matching DiscoveryError (e.g. EPERM)
  for (const prev of input.prevSources) {
    if (prev.origin !== "local" && prev.origin !== undefined) continue;
    if (seenLocal.has(prev.id)) continue;
    const match = input.discoveryErrors.find((e) =>
      pathMatchesDiscoveryError(prev.bookmarksPath, e.path),
    );
    if (!match) continue;
    seenLocal.add(prev.id);
    failedCount += 1;
    failedSourceIds.push(prev.id);
    localOut.push(
      buildErrorRecord(prev, {
        code: match.code,
        message: match.message ?? match.code,
        at: now,
      }),
    );
    rawOut.push(...(prevBmBySource.get(prev.id) ?? []));
  }

  // 3. Imported sources
  for (const s of input.importedSources) {
    seenImported.add(s.id);
    const prev = prevById.get(s.id);
    const loadErr = errorForSourceId(input.importedErrors, s.id);
    if (loadErr) {
      failedCount += 1;
      failedSourceIds.push(s.id);
      if (prev) {
        importedOut.push(buildErrorRecord(prev, { code: loadErr.code, message: loadErr.message, at: now }));
        rawOut.push(...(prevBmBySource.get(s.id) ?? []));
      } else {
        unmappedErrors.push(loadErr);
      }
      continue;
    }
    const successAt = s.lastSyncedAt ?? prev?.lastSyncedAt ?? now;
    importedOut.push(buildSuccessRecord({ ...s, origin: "imported" }, prev, successAt));
    rawOut.push(...(importedBmBySource.get(s.id) ?? []));
    succeededCount += 1;
  }

  for (const err of input.importedErrors ?? []) {
    if (err.sourceId && seenImported.has(err.sourceId)) continue;
    let prev = err.sourceId ? prevById.get(err.sourceId) : undefined;
    if (!prev && err.path) {
      prev = input.prevSources.find(
        (s) =>
          s.origin === "imported" &&
          !seenImported.has(s.id) &&
          err.path.endsWith(`/${fnv1aHex(s.id)}.json`),
      );
    }
    if (prev) {
      seenImported.add(prev.id);
      failedCount += 1;
      failedSourceIds.push(prev.id);
      importedOut.push(buildErrorRecord(prev, { code: err.code, message: err.message, at: now }));
      rawOut.push(...(prevBmBySource.get(prev.id) ?? []));
      continue;
    }
    failedCount += 1;
    unmappedErrors.push(err);
  }

  const sources = [...injectedOut, ...localOut, ...importedOut];
  const overallStatus: "ready" | "partial" | "error" =
    failedCount === 0
      ? "ready"
      : succeededCount > 0
        ? "partial"
        : "error";

  return {
    sources,
    rawBookmarks: rawOut,
    summary: {
      succeededCount,
      failedCount,
      failedSourceIds,
      unmappedErrors,
      at: now,
    },
    overallStatus,
    anySucceeded: succeededCount > 0,
  };
}

/**
 * Computes overall sync status from the current per-source states.
 */
export function deriveOverallSyncStatus(
  sources: readonly Source[],
  unmappedErrorCount = 0,
): "ready" | "partial" | "error" {
  let ok = 0;
  let err = unmappedErrorCount;
  for (const s of sources) {
    if (s.syncStatus?.state === "error") err += 1;
    else if (s.syncStatus?.state === "ok" || (s.lastSyncedAt ?? 0) > 0) ok += 1;
  }
  if (err === 0) return "ready";
  if (ok > 0) return "partial";
  return "error";
}

/**
 * Produces an evidence-based description of a source's sync status.
 *
 * Rules:
 * - Elapsed time alone (e.g. 16 hours since last update) NEVER marks a source as disconnected or failed.
 * - `autoSync` is only populated when the sender explicitly reported it; otherwise it is `undefined`.
 * - A source is marked `"error"` only when an actual read/parse/load error was recorded.
 */
export function describeSourceStatus(source: Source): DescribedSourceStatus {
  const origin: SourceOrigin = source.origin ?? "local";
  const lastSuccessAt = source.syncStatus?.lastSuccessAt ?? source.lastSyncedAt;
  const lastError = source.syncStatus?.lastError;
  const autoSync =
    typeof source.autoSync === "boolean"
      ? source.autoSync
      : typeof source.syncStatus?.autoSyncEnabled === "boolean"
        ? source.syncStatus.autoSyncEnabled
        : undefined;

  let state: SourceSyncState = "unknown";
  if (source.syncStatus?.state === "error") {
    state = "error";
  } else if (source.syncStatus?.state === "ok") {
    state = "ok";
  } else if (typeof lastSuccessAt === "number" && lastSuccessAt > 0) {
    state = "ok";
  }

  return {
    origin,
    state,
    lastSuccessAt,
    lastError,
    autoSync,
    retainingSnapshot: state === "error" && typeof lastSuccessAt === "number" && lastSuccessAt > 0,
  };
}
