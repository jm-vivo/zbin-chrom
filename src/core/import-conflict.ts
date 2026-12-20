import { BackupParseError } from "./backup";
import { fnv1aHex } from "./hash";
import { normalizeUrl } from "./normalize";
import {
  detectAndImportFile,
  extractBaseFileName,
  extractParentDir,
  type SmartImportResult,
} from "./smart-import";
import type { NormalizeOptions, RawBookmark, Source } from "./types";

export interface ImportEntryInput {
  name: string;
  content?: string;
  path?: string;
  relativePath?: string;
  /** Pre-parse read failure (e.g. file too large or unreadable from disk). */
  readError?: string;
  readErrorCode?: "tooLarge" | "unreadable";
}

export interface ImportReplacePreview {
  targetSourceId: string;
  targetSourceName: string;
  targetBookmarkCount: number;
  incomingBookmarkCount: number;
  addedCount: number;
  removedCount: number;
  updatedCount: number;
  unchangedCount: number;
}

export type ImportItemStatusKind =
  | "new"
  | "exact-duplicate"
  | "name-conflict"
  | "invalid";

export type ImportResolutionAction =
  | "import"
  | "keep-separate"
  | "replace"
  | "skip";

export type ImportErrorCode =
  | "tooLarge"
  | "unreadable"
  | "invalidBackup"
  | "noBookmarks"
  | "updateBackupUnsupported"
  | "targetChanged"
  | "targetMissing"
  | "recoveryFailed"
  | "parseFailed";

export interface PlannedImportItem {
  id: string;
  fileName: string;
  filePath?: string;
  parentDir?: string;
  kind: ImportItemStatusKind;
  parsed?: SmartImportResult;
  /** Default or user-selected resolution action. */
  action: ImportResolutionAction;
  /** Matched existing source for exact-duplicate items. */
  matchedSourceId?: string;
  matchedSourceName?: string;
  /** Candidate existing sources for same-name / same-source conflicts with diff previews. */
  conflictCandidates: ImportReplacePreview[];
  /** Selected existing sourceId when action === "replace". */
  replaceTargetSourceId?: string;
  /** Disambiguated display name when keeping as an independent source. */
  separateSourceName?: string;
  /** Disambiguated profileDir when keeping as an independent source. */
  separateProfileDir?: string;
  /** Structured error code for reactive i18n rendering. */
  errorCode?: ImportErrorCode;
  /** Raw error message fallback when not covered by a fixed code. */
  errorMessage?: string;
}

export interface ImportPlan {
  id: string;
  createdAt: number;
  mode: "import" | "update-source";
  items: PlannedImportItem[];
  hasConflicts: boolean;
  hasDuplicates: boolean;
  hasInvalid: boolean;
}

export type ImportFileOutcomeStatus =
  | "success"
  | "skipped"
  | "failed"
  | "cancelled";

export type ImportFileOutcomeDetail =
  | "imported"
  | "kept-separate"
  | "replaced"
  | "backup-restored"
  | "exact-duplicate"
  | "user-skipped"
  | "cancelled"
  | "error";

export interface ImportFileReportItem {
  id: string;
  fileName: string;
  filePath?: string;
  status: ImportFileOutcomeStatus;
  detail: ImportFileOutcomeDetail;
  sourceId?: string;
  sourceName?: string;
  bookmarkCount?: number;
  restoredMetaCount?: number;
  diff?: {
    addedCount: number;
    removedCount: number;
    updatedCount: number;
    unchangedCount: number;
  };
  recoveryPointId?: string;
  errorCode?: ImportErrorCode;
  errorMessage?: string;
}

export interface ImportBatchReport {
  id: string;
  completedAt: number;
  items: ImportFileReportItem[];
  successCount: number;
  skippedCount: number;
  failedCount: number;
  cancelledCount: number;
  totalImportedBookmarks: number;
  recoveryPointIds: string[];
}

export interface PlanImportOptions {
  normalizeOpts?: Partial<NormalizeOptions>;
  mode?: "import" | "update-source";
  updateTargetSourceId?: string;
  now?: number;
}

function canonicalBookmarkUrl(
  url: string,
  normalizeOpts?: Partial<NormalizeOptions>,
): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  return normalizeUrl(trimmed, normalizeOpts) || trimmed;
}

function bookmarkSignature(bm: RawBookmark): string {
  return `${bm.title.trim()}\0${bm.folderPath.join("/")}`;
}

/**
 * Computes an accurate preview of added, removed, updated, and unchanged bookmarks
 * when replacing `targetSource` with incoming bookmarks, matched by canonical URL
 * (independent of file-specific sourceId/guid prefixes).
 */
export function computeImportReplacePreview(
  targetSource: Source,
  existingBookmarks: readonly RawBookmark[],
  incomingBookmarks: readonly RawBookmark[],
  normalizeOpts?: Partial<NormalizeOptions>,
): ImportReplacePreview {
  const prevByUrl = new Map<string, string[]>();
  for (const bm of existingBookmarks) {
    const key = canonicalBookmarkUrl(bm.url, normalizeOpts);
    const list = prevByUrl.get(key) ?? [];
    list.push(bookmarkSignature(bm));
    prevByUrl.set(key, list);
  }

  const nextByUrl = new Map<string, string[]>();
  for (const bm of incomingBookmarks) {
    const key = canonicalBookmarkUrl(bm.url, normalizeOpts);
    const list = nextByUrl.get(key) ?? [];
    list.push(bookmarkSignature(bm));
    nextByUrl.set(key, list);
  }

  const allUrls = new Set<string>([
    ...prevByUrl.keys(),
    ...nextByUrl.keys(),
  ]);

  let addedCount = 0;
  let removedCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;

  for (const url of allUrls) {
    const prevSigs = [...(prevByUrl.get(url) ?? [])];
    const nextSigs = [...(nextByUrl.get(url) ?? [])];

    // Match exact (title, folderPath) signatures first so reordering does not appear as updates.
    const prevCounts = new Map<string, number>();
    for (const sig of prevSigs) {
      prevCounts.set(sig, (prevCounts.get(sig) ?? 0) + 1);
    }

    let unmatchedPrev = prevSigs.length;
    let unmatchedNext = 0;
    for (const sig of nextSigs) {
      const avail = prevCounts.get(sig) ?? 0;
      if (avail > 0) {
        prevCounts.set(sig, avail - 1);
        unchangedCount += 1;
        unmatchedPrev -= 1;
      } else {
        unmatchedNext += 1;
      }
    }

    const pairedUpdates = Math.min(unmatchedPrev, unmatchedNext);
    updatedCount += pairedUpdates;
    if (unmatchedNext > pairedUpdates) {
      addedCount += unmatchedNext - pairedUpdates;
    }
    if (unmatchedPrev > pairedUpdates) {
      removedCount += unmatchedPrev - pairedUpdates;
    }
  }

  return {
    targetSourceId: targetSource.id,
    targetSourceName: targetSource.name,
    targetBookmarkCount: existingBookmarks.length,
    incomingBookmarkCount: incomingBookmarks.length,
    addedCount,
    removedCount,
    updatedCount,
    unchangedCount,
  };
}

/**
 * Extracts the normalized lowercase base filename associated with an imported source.
 */
export function extractSourceFileName(source: Source): string | null {
  if (source.importFileName?.trim()) {
    return extractBaseFileName(source.importFileName).toLowerCase();
  }
  if (source.origin === "imported" && source.bookmarksPath) {
    const stripped = source.bookmarksPath.replace(/^imported:\/\//i, "").trim();
    if (!stripped) return null;
    return extractBaseFileName(stripped).toLowerCase();
  }
  return null;
}

function buildDisambiguatedIdentity(
  baseName: string,
  baseFileName: string,
  parentDir: string | undefined,
  takenNames: Set<string>,
  takenProfileDirs: Set<string>,
): { name: string; profileDir: string } {
  const tryReserve = (candidateName: string, candidateProfileDir: string) => {
    const lowerName = candidateName.toLowerCase();
    if (takenNames.has(lowerName)) return null;
    let finalProfileDir = candidateProfileDir;
    if (takenProfileDirs.has(finalProfileDir.toLowerCase())) {
      let suffix = 2;
      while (takenProfileDirs.has(`${candidateProfileDir} #${suffix}`.toLowerCase())) {
        suffix += 1;
      }
      finalProfileDir = `${candidateProfileDir} #${suffix}`;
    }
    takenNames.add(lowerName);
    takenProfileDirs.add(finalProfileDir.toLowerCase());
    return { name: candidateName, profileDir: finalProfileDir };
  };

  if (parentDir) {
    const first = tryReserve(`${baseName} (${parentDir})`, `${parentDir}/${baseFileName}`);
    if (first) return first;
    let seq = 2;
    while (seq < 1000) {
      const next = tryReserve(
        `${baseName} (${parentDir} #${seq})`,
        `${parentDir}/${baseFileName} #${seq}`,
      );
      if (next) return next;
      seq += 1;
    }
  }

  let seq = 2;
  while (seq < 1000) {
    const next = tryReserve(`${baseName} (${seq})`, `${baseFileName} · #${seq}`);
    if (next) return next;
    seq += 1;
  }

  const fallback = `${baseName} (${Date.now()})`;
  takenNames.add(fallback.toLowerCase());
  return { name: fallback, profileDir: fallback };
}

/**
 * Analyzes one or more incoming import files against existing sources and earlier files
 * in the same batch:
 * - Full-content SHA-256 match -> `exact-duplicate` (default: skip)
 * - Same filename / source identity with different full content -> `name-conflict`
 *   (default: `keep-separate` for regular import, or `replace` for explicit source update)
 *   with precomputed +/- diff preview for every candidate source
 * - Brand new content -> `new` (default: `import`)
 * - Empty / unreadable / unsupported -> `invalid`
 */
export function planImportEntries(
  entries: readonly ImportEntryInput[],
  existingSources: readonly Source[],
  existingRawBookmarks: readonly RawBookmark[],
  options?: PlanImportOptions,
): ImportPlan {
  const now = options?.now ?? Date.now();
  const mode = options?.mode ?? "import";
  const normalizeOpts = options?.normalizeOpts;

  const bookmarksBySource = new Map<string, RawBookmark[]>();
  for (const bm of existingRawBookmarks) {
    const list = bookmarksBySource.get(bm.sourceId) ?? [];
    list.push(bm);
    bookmarksBySource.set(bm.sourceId, list);
  }

  const takenNames = new Set<string>(
    existingSources.map((s) => s.name.trim().toLowerCase()),
  );
  const takenProfileDirs = new Set<string>(
    existingSources.map((s) => s.profileDir.trim().toLowerCase()),
  );

  // Detect repeated basenames within the same incoming batch so two distinct files
  // with the same name dropped together get clean folder-disambiguated names.
  const incomingFileNameCounts = new Map<string, number>();
  for (const entry of entries) {
    const resolvedPath =
      entry.path?.trim() ||
      entry.relativePath?.trim() ||
      (/[\\/]/.test(entry.name) ? entry.name.trim() : undefined);
    const lowerBase = extractBaseFileName(resolvedPath ?? entry.name).toLowerCase();
    incomingFileNameCounts.set(
      lowerBase,
      (incomingFileNameCounts.get(lowerBase) ?? 0) + 1,
    );
  }

  const seenBatchContentHashes = new Map<
    string,
    { sourceId: string; sourceName: string }
  >();

  const items: PlannedImportItem[] = [];

  for (let idx = 0; idx < entries.length; idx += 1) {
    const entry = entries[idx]!;
    const resolvedPath =
      entry.path?.trim() ||
      entry.relativePath?.trim() ||
      (/[\\/]/.test(entry.name) ? entry.name.trim() : undefined);
    const fileName = extractBaseFileName(resolvedPath ?? entry.name);
    const parentDir = extractParentDir(resolvedPath);
    const itemId = `imp-${idx}-${fnv1aHex(`${fileName}|${resolvedPath ?? ""}|${idx}`)}`;

    if (entry.readError || entry.readErrorCode) {
      items.push({
        id: itemId,
        fileName,
        filePath: resolvedPath,
        parentDir,
        kind: "invalid",
        action: "skip",
        conflictCandidates: [],
        errorCode: entry.readErrorCode ?? "unreadable",
        errorMessage: entry.readError,
      });
      continue;
    }

    let parsed: SmartImportResult;
    try {
      parsed = detectAndImportFile(
        entry.name,
        entry.content ?? "",
        normalizeOpts,
        { filePath: resolvedPath },
      );
    } catch (err) {
      items.push({
        id: itemId,
        fileName,
        filePath: resolvedPath,
        parentDir,
        kind: "invalid",
        action: "skip",
        conflictCandidates: [],
        errorCode:
          err instanceof BackupParseError ? "invalidBackup" : "parseFailed",
        errorMessage: err instanceof Error ? err.message : undefined,
      });
      continue;
    }

    if (parsed.kind === "json-backup") {
      if (mode === "update-source") {
        items.push({
          id: itemId,
          fileName: parsed.fileName,
          filePath: parsed.filePath,
          parentDir: parsed.parentDir,
          kind: "invalid",
          parsed,
          action: "skip",
          conflictCandidates: [],
          errorCode: "updateBackupUnsupported",
        });
      } else {
        items.push({
          id: itemId,
          fileName: parsed.fileName,
          filePath: parsed.filePath,
          parentDir: parsed.parentDir,
          kind: "new",
          parsed,
          action: "import",
          conflictCandidates: [],
        });
      }
      continue;
    }

    if (!parsed.source || parsed.bookmarks.length === 0) {
      items.push({
        id: itemId,
        fileName: parsed.fileName,
        filePath: parsed.filePath,
        parentDir: parsed.parentDir,
        kind: "invalid",
        parsed,
        action: "skip",
        conflictCandidates: [],
        errorCode: "noBookmarks",
      });
      continue;
    }

    const incomingSource = parsed.source;
    const incomingLowerName = parsed.fileName.toLowerCase();
    // Legacy snapshots lack the original file. Matching URLs and titles cannot
    // prove identical content (tags and other metadata may have changed).
    const isExactMatchWithSource = (source: Source) =>
      source.contentHash === parsed.contentHash;

    // Proactive single-source update flow ("更新文件")
    if (mode === "update-source") {
      const target = existingSources.find(
        (s) => s.origin === "imported" && s.id === options?.updateTargetSourceId,
      );
      if (!target) {
        items.push({
          id: itemId,
          fileName: parsed.fileName,
          filePath: parsed.filePath,
          parentDir: parsed.parentDir,
          kind: "invalid",
          parsed,
          action: "skip",
          conflictCandidates: [],
          errorCode: "targetMissing",
        });
        continue;
      }

      if (isExactMatchWithSource(target)) {
        items.push({
          id: itemId,
          fileName: parsed.fileName,
          filePath: parsed.filePath,
          parentDir: parsed.parentDir,
          kind: "exact-duplicate",
          parsed,
          action: "skip",
          matchedSourceId: target.id,
          matchedSourceName: target.name,
          conflictCandidates: [],
        });
        continue;
      }

      const preview = computeImportReplacePreview(
        target,
        bookmarksBySource.get(target.id) ?? [],
        parsed.bookmarks,
        normalizeOpts,
      );
      const separate = buildDisambiguatedIdentity(
        incomingSource.name,
        parsed.fileName,
        parsed.parentDir,
        takenNames,
        takenProfileDirs,
      );

      items.push({
        id: itemId,
        fileName: parsed.fileName,
        filePath: parsed.filePath,
        parentDir: parsed.parentDir,
        kind: "name-conflict",
        parsed,
        action: "replace",
        conflictCandidates: [preview],
        replaceTargetSourceId: target.id,
        separateSourceName: separate.name,
        separateProfileDir: separate.profileDir,
      });
      continue;
    }

    // 1. Check exact content duplicate against earlier files in the same batch
    const batchDup = seenBatchContentHashes.get(parsed.contentHash);
    if (batchDup) {
      items.push({
        id: itemId,
        fileName: parsed.fileName,
        filePath: parsed.filePath,
        parentDir: parsed.parentDir,
        kind: "exact-duplicate",
        parsed,
        action: "skip",
        matchedSourceId: batchDup.sourceId,
        matchedSourceName: batchDup.sourceName,
        conflictCandidates: [],
      });
      continue;
    }

    // 2. Check exact content duplicate against existing persisted/loaded sources
    const exactMatchedSource = existingSources.find(
      (s) => s.origin === "imported" && isExactMatchWithSource(s),
    );
    if (exactMatchedSource) {
      items.push({
        id: itemId,
        fileName: parsed.fileName,
        filePath: parsed.filePath,
        parentDir: parsed.parentDir,
        kind: "exact-duplicate",
        parsed,
        action: "skip",
        matchedSourceId: exactMatchedSource.id,
        matchedSourceName: exactMatchedSource.name,
        conflictCandidates: [],
      });
      continue;
    }

    // 3. Check same-name / same-source conflict (different full content)
    const conflictingSources = existingSources.filter(
      (s) => s.origin === "imported" &&
        (extractSourceFileName(s) === incomingLowerName || s.id === incomingSource.id),
    );

    if (conflictingSources.length > 0) {
      const conflictCandidates = conflictingSources.map((target) =>
        computeImportReplacePreview(
          target,
          bookmarksBySource.get(target.id) ?? [],
          parsed.bookmarks,
          normalizeOpts,
        ),
      );
      const separate = buildDisambiguatedIdentity(
        incomingSource.name,
        parsed.fileName,
        parsed.parentDir,
        takenNames,
        takenProfileDirs,
      );
      seenBatchContentHashes.set(parsed.contentHash, {
        sourceId: incomingSource.id,
        sourceName: separate.name,
      });

      items.push({
        id: itemId,
        fileName: parsed.fileName,
        filePath: parsed.filePath,
        parentDir: parsed.parentDir,
        kind: "name-conflict",
        parsed,
        action: "keep-separate",
        conflictCandidates,
        replaceTargetSourceId: conflictCandidates[0]!.targetSourceId,
        separateSourceName: separate.name,
        separateProfileDir: separate.profileDir,
      });
      continue;
    }

    // 4. Brand new source (disambiguate cleanly if multiple distinct files with same basename are in this batch)
    let chosenName = incomingSource.name;
    let chosenProfileDir = incomingSource.profileDir;
    const repeatedInBatch =
      (incomingFileNameCounts.get(incomingLowerName) ?? 0) > 1;
    const nameCollision = takenNames.has(chosenName.toLowerCase());

    if (nameCollision || (repeatedInBatch && parsed.parentDir)) {
      const disambiguated = buildDisambiguatedIdentity(
        incomingSource.name,
        parsed.fileName,
        parsed.parentDir,
        takenNames,
        takenProfileDirs,
      );
      chosenName = disambiguated.name;
      chosenProfileDir = disambiguated.profileDir;
    } else {
      takenNames.add(chosenName.toLowerCase());
      takenProfileDirs.add(chosenProfileDir.toLowerCase());
    }

    seenBatchContentHashes.set(parsed.contentHash, {
      sourceId: incomingSource.id,
      sourceName: chosenName,
    });

    items.push({
      id: itemId,
      fileName: parsed.fileName,
      filePath: parsed.filePath,
      parentDir: parsed.parentDir,
      kind: "new",
      parsed,
      action: "import",
      conflictCandidates: [],
      separateSourceName:
        chosenName !== incomingSource.name ? chosenName : undefined,
      separateProfileDir:
        chosenProfileDir !== incomingSource.profileDir
          ? chosenProfileDir
          : undefined,
    });
  }

  return {
    id: `plan-${now}-${fnv1aHex(items.map((i) => i.id).join("|"))}`,
    createdAt: now,
    mode,
    items,
    hasConflicts: items.some((i) => i.kind === "name-conflict"),
    hasDuplicates: items.some((i) => i.kind === "exact-duplicate"),
    hasInvalid: items.some((i) => i.kind === "invalid"),
  };
}

/**
 * Builds the concrete `Source` + `RawBookmark[]` for importing an item as an independent source,
 * ensuring its `sourceId` never collides with any existing source ID.
 */
export function materializeIndependentSource(
  item: PlannedImportItem,
  existingIds: ReadonlySet<string>,
  now: number = Date.now(),
): { source: Source; bookmarks: RawBookmark[] } {
  const parsed = item.parsed!;
  const baseSource = parsed.source!;
  let sourceId = baseSource.id;

  if (existingIds.has(sourceId)) {
    const prefix =
      parsed.kind === "chrome-bookmarks"
        ? "imported:chrome"
        : parsed.kind === "account-inject"
          ? "imported:account"
          : "imported:html";
    let candidate = `${prefix}-${parsed.contentHash.slice(0, 16)}`;
    let seq = 2;
    while (existingIds.has(candidate)) {
      candidate = `${prefix}-${parsed.contentHash.slice(0, 12)}-${seq}`;
      seq += 1;
    }
    sourceId = candidate;
  }

  const bookmarks =
    sourceId === baseSource.id
      ? parsed.bookmarks
      : parsed.bookmarks.map((bm) => ({ ...bm, sourceId }));

  const source: Source = {
    ...baseSource,
    id: sourceId,
    origin: "imported",
    name: item.separateSourceName ?? baseSource.name,
    profileDir: item.separateProfileDir ?? baseSource.profileDir,
    lastSyncedAt: now,
    contentHash: parsed.contentHash,
    importFileName: parsed.fileName,
    importFilePath: parsed.filePath ?? baseSource.importFilePath,
  };

  return { source, bookmarks };
}

/**
 * Builds the replacement `Source` + `RawBookmark[]` when explicitly replacing an existing source,
 * preserving the user-facing name of `targetSource` while recording the new full content hash.
 */
export function materializeReplacementSource(
  item: PlannedImportItem,
  targetSource: Source,
  now: number = Date.now(),
): { source: Source; bookmarks: RawBookmark[] } {
  const parsed = item.parsed!;
  const baseSource = parsed.source!;
  // A replacement updates the same logical source. Keep filters and recovery
  // points attached to it even after multiple successive updates.
  const sourceId = targetSource.id;

  const bookmarks =
    sourceId === baseSource.id
      ? parsed.bookmarks
      : parsed.bookmarks.map((bm) => ({ ...bm, sourceId }));

  const source: Source = {
    ...baseSource,
    id: sourceId,
    origin: "imported",
    name: targetSource.name,
    enabled: targetSource.enabled,
    profileDir: parsed.parentDir
      ? `${parsed.parentDir}/${parsed.fileName}`
      : targetSource.profileDir,
    lastSyncedAt: now,
    contentHash: parsed.contentHash,
    importFileName: parsed.fileName,
    importFilePath: parsed.filePath ?? targetSource.importFilePath,
  };

  return { source, bookmarks };
}

/**
 * Summarizes per-file outcomes into an `ImportBatchReport`.
 */
export function buildImportBatchReport(
  items: readonly ImportFileReportItem[],
  now: number = Date.now(),
): ImportBatchReport {
  let successCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;
  let totalImportedBookmarks = 0;
  const recoveryPointIds: string[] = [];

  for (const item of items) {
    if (item.status === "success") {
      successCount += 1;
      totalImportedBookmarks += item.bookmarkCount ?? 0;
    } else if (item.status === "skipped") {
      skippedCount += 1;
    } else if (item.status === "failed") {
      failedCount += 1;
    } else if (item.status === "cancelled") {
      cancelledCount += 1;
    }
    if (item.recoveryPointId) {
      recoveryPointIds.push(item.recoveryPointId);
    }
  }

  return {
    id: `report-${now}-${fnv1aHex(items.map((i) => `${i.id}:${i.status}`).join("|"))}`,
    completedAt: now,
    items: [...items],
    successCount,
    skippedCount,
    failedCount,
    cancelledCount,
    totalImportedBookmarks,
    recoveryPointIds,
  };
}
