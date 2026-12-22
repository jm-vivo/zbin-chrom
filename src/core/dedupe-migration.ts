import { fnv1aHex } from "./hash";
import { normalizeUrl } from "./normalize";
import type {
  NormalizeOptions,
  RawBookmark,
  UserData,
  UserItemMeta,
} from "./types";

export type DedupeConflictField =
  | "tags"
  | "note"
  | "starred"
  | "title"
  | "hidden";

export type DedupeConflictKind = "one-to-many" | "many-to-one";

/**
 * Resolution strategy for a single conflict item:
 * - For `one-to-many`: `"copy-all"`, `"keep-source"`, or `"target:<newId>"`
 * - For `many-to-one`: `"merge"`, `"skip"`, or `"pick:<sourceId>"`
 */
export type DedupeConflictResolution =
  | "copy-all"
  | "keep-source"
  | "merge"
  | "skip"
  | `target:${string}`
  | `pick:${string}`;

export interface DedupeMetaEntry {
  id: string;
  canonicalUrl: string;
  title: string;
  meta: UserItemMeta;
  isExistingTarget?: boolean;
}

export interface DedupeAutoMigration {
  fromIds: string[];
  toId: string;
  fromUrls: string[];
  toUrl: string;
  title: string;
  meta: UserItemMeta;
}

export interface DedupeConflict {
  id: string;
  kind: DedupeConflictKind;
  fields: DedupeConflictField[];
  /** For `one-to-many`: the single source entry; for `many-to-one`: all conflicting candidate entries. */
  sources: DedupeMetaEntry[];
  /** For `one-to-many`: all split destination entries; for `many-to-one`: the single merged destination entry. */
  targets: DedupeMetaEntry[];
  defaultResolution: DedupeConflictResolution;
}

export interface DedupeMigrationSummary {
  splitCount: number;
  mergeCount: number;
  autoMigratedCount: number;
  conflictCount: number;
}

export interface DedupeMigrationPlan {
  fromOptions: NormalizeOptions;
  toOptions: NormalizeOptions;
  changedKeys: (keyof NormalizeOptions)[];
  summary: DedupeMigrationSummary;
  autoMigrations: DedupeAutoMigration[];
  conflicts: DedupeConflict[];
  /** All canonical IDs produced by `rawBookmarks` under `toOptions`. */
  activeTargetIds: string[];
}

export interface DedupeRollbackSummary {
  splitCount: number;
  mergeCount: number;
  autoMigratedCount: number;
  conflictCount: number;
  resolvedConflictCount: number;
}

export interface DedupeRollbackSnapshot {
  id: string;
  appliedAt: number;
  fromOptions: NormalizeOptions;
  toOptions: NormalizeOptions;
  prevUserData: UserData;
  backupPath: string | null;
  summary: DedupeRollbackSummary;
}

interface UrlGroup {
  id: string;
  canonicalUrl: string;
  title: string;
  latestTitleTime: number;
  linkedIds: Set<string>;
}

function dedupeTags(tags?: readonly string[]): string[] {
  if (!tags) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function cloneUserMeta(meta: UserItemMeta): UserItemMeta {
  const out: UserItemMeta = {};
  if (meta.xTranslations) out.xTranslations = { ...meta.xTranslations };
  if (meta.xTitles) out.xTitles = { ...meta.xTitles };
  if (meta.xSummaries) out.xSummaries = { ...meta.xSummaries };
  if (meta.xTaggedHashes) out.xTaggedHashes = [...meta.xTaggedHashes];
  if (meta.xManualTitleHashes) out.xManualTitleHashes = [...meta.xManualTitleHashes];
  if (meta.xManualSummaryHashes) out.xManualSummaryHashes = [...meta.xManualSummaryHashes];
  if (meta.tags !== undefined) out.tags = dedupeTags(meta.tags);
  if (meta.summary !== undefined) out.summary = meta.summary;
  if (meta.note !== undefined) out.note = meta.note;
  if (meta.summaryManual !== undefined) out.summaryManual = meta.summaryManual;
  if (meta.starred !== undefined) out.starred = meta.starred;
  if (meta.title !== undefined) out.title = meta.title;
  if (meta.titleManual !== undefined) out.titleManual = meta.titleManual;
  if (meta.hidden !== undefined) out.hidden = meta.hidden;
  return out;
}

export function cloneUserData(data: UserData): UserData {
  const out: UserData = {};
  for (const [id, meta] of Object.entries(data)) {
    out[id] = cloneUserMeta(meta);
  }
  return out;
}

export function hasMeaningfulMeta(meta?: UserItemMeta): boolean {
  if (!meta) return false;
  if (meta.starred === true) return true;
  if (meta.hidden === true) return true;
  if (meta.note && meta.note.trim().length > 0) return true;
  if (meta.title && meta.title.trim().length > 0) return true;
  if (meta.tags && meta.tags.some((t) => t.trim().length > 0)) return true;
  return false;
}

function normalizeMetaForCompare(meta?: UserItemMeta): {
  tags: string[];
  note: string;
  title: string;
  starred: boolean;
  hidden: boolean;
} {
  return {
    tags: dedupeTags(meta?.tags).sort(),
    note: meta?.note?.trim() ?? "",
    title: meta?.title?.trim() ?? "",
    starred: Boolean(meta?.starred),
    hidden: Boolean(meta?.hidden),
  };
}

export function hasSameMeta(a?: UserItemMeta, b?: UserItemMeta): boolean {
  const na = normalizeMetaForCompare(a);
  const nb = normalizeMetaForCompare(b);
  if (
    na.note !== nb.note ||
    na.title !== nb.title ||
    na.starred !== nb.starred ||
    na.hidden !== nb.hidden ||
    na.tags.length !== nb.tags.length
  ) {
    return false;
  }
  for (let i = 0; i < na.tags.length; i += 1) {
    if (na.tags[i] !== nb.tags[i]) return false;
  }
  return true;
}

function diffMetaFields(metas: readonly UserItemMeta[]): DedupeConflictField[] {
  const fields: DedupeConflictField[] = [];
  if (metas.length < 2) return fields;
  const normalized = metas.map(normalizeMetaForCompare);
  const first = normalized[0]!;

  if (
    normalized.some(
      (n) =>
        n.tags.length !== first.tags.length ||
        n.tags.some((t, idx) => t !== first.tags[idx]),
    )
  ) {
    fields.push("tags");
  }
  if (normalized.some((n) => n.note !== first.note)) fields.push("note");
  if (normalized.some((n) => n.starred !== first.starred)) fields.push("starred");
  if (normalized.some((n) => n.title !== first.title)) fields.push("title");
  if (normalized.some((n) => n.hidden !== first.hidden)) fields.push("hidden");
  return fields;
}

/**
 * Safely merges multiple `UserItemMeta` entries without discarding tags, notes, or stars.
 * - `tags`: deduplicated union preserving order
 * - `note`: distinct non-empty notes joined with `\n---\n`
 * - `starred`: `true` if any entry is starred
 * - `title`: first non-empty custom title
 * - `hidden`: `true` only if all entries are hidden
 */
export function mergeConflictMetas(
  metas: readonly UserItemMeta[],
): UserItemMeta {
  const merged: UserItemMeta = {};

  const tags = dedupeTags(metas.flatMap((m) => m.tags ?? []));
  if (tags.length > 0 || metas.some((m) => m.tags !== undefined)) {
    merged.tags = tags;
  }

  const notes: string[] = [];
  const seenNotes = new Set<string>();
  for (const m of metas) {
    const trimmed = m.note?.trim();
    if (!trimmed || seenNotes.has(trimmed)) continue;
    seenNotes.add(trimmed);
    notes.push(trimmed);
  }
  if (notes.length > 0) {
    merged.note = notes.join("\n---\n");
  }

  const firstTitle = metas
    .map((m) => m.title?.trim())
    .find((t) => Boolean(t && t.length > 0));
  if (firstTitle) {
    merged.title = firstTitle;
  }

  if (metas.some((m) => m.starred === true)) {
    merged.starred = true;
  } else if (metas.some((m) => m.starred !== undefined)) {
    merged.starred = false;
  }

  if (metas.length > 0 && metas.every((m) => m.hidden === true)) {
    merged.hidden = true;
  } else if (metas.some((m) => m.hidden !== undefined)) {
    merged.hidden = false;
  }

  return merged;
}

function getChangedOptionKeys(
  from: NormalizeOptions,
  to: NormalizeOptions,
): (keyof NormalizeOptions)[] {
  const keys: (keyof NormalizeOptions)[] = [];
  if (from.stripTrackingParams !== to.stripTrackingParams) {
    keys.push("stripTrackingParams");
  }
  if (from.stripWww !== to.stripWww) keys.push("stripWww");
  if (from.stripDefaultPort !== to.stripDefaultPort) {
    keys.push("stripDefaultPort");
  }
  if (from.stripTrailingSlash !== to.stripTrailingSlash) {
    keys.push("stripTrailingSlash");
  }
  if (from.stripFragment !== to.stripFragment) keys.push("stripFragment");
  if (from.sortQueryParams !== to.sortQueryParams) keys.push("sortQueryParams");
  if (
    from.trackingParams.length !== to.trackingParams.length ||
    from.trackingParams.some((p, i) => p !== to.trackingParams[i])
  ) {
    keys.push("trackingParams");
  }
  return keys;
}

function cloneOptions(opts: NormalizeOptions): NormalizeOptions {
  return {
    ...opts,
    trackingParams: [...opts.trackingParams],
  };
}

/**
 * Analyzes how changing `NormalizeOptions` from `fromOptions` to `toOptions`
 * affects bookmark IDs and persisted `UserData` (stars, notes, tags, titles, hidden flags).
 *
 * - Unambiguous 1:1 moves and merges with at most one unique metadata record are auto-migrated.
 * - One-to-many splits that carry metadata are surfaced as conflicts so nothing is silently copied or dropped.
 * - Many-to-one merges (or 1:1 moves colliding with existing target metadata) with differing metadata
 *   are surfaced as conflicts with field-level diffs so the user decides how to resolve them or cancels.
 */
export function planDedupeMigration(
  rawBookmarks: readonly RawBookmark[],
  userData: UserData,
  fromOptions: NormalizeOptions,
  toOptions: NormalizeOptions,
): DedupeMigrationPlan {
  const fromCopy = cloneOptions(fromOptions);
  const toCopy = cloneOptions(toOptions);
  const oldGroups = new Map<string, UrlGroup>();
  const newGroups = new Map<string, UrlGroup>();

  for (const bm of rawBookmarks) {
    const trimmedUrl = bm.url.trim();
    if (!trimmedUrl) continue;

    const oldCanon = normalizeUrl(trimmedUrl, fromCopy) || trimmedUrl;
    const newCanon = normalizeUrl(trimmedUrl, toCopy) || trimmedUrl;
    const oldId = fnv1aHex(oldCanon);
    const newId = fnv1aHex(newCanon);
    const title = bm.title.trim() || oldCanon;

    let og = oldGroups.get(oldId);
    if (!og) {
      og = {
        id: oldId,
        canonicalUrl: oldCanon,
        title,
        latestTitleTime: bm.title.trim() ? bm.dateAdded : -1,
        linkedIds: new Set<string>(),
      };
      oldGroups.set(oldId, og);
    } else if (bm.title.trim() && bm.dateAdded >= og.latestTitleTime) {
      og.title = title;
      og.latestTitleTime = bm.dateAdded;
    }
    og.linkedIds.add(newId);

    let ng = newGroups.get(newId);
    if (!ng) {
      ng = {
        id: newId,
        canonicalUrl: newCanon,
        title: bm.title.trim() || newCanon,
        latestTitleTime: bm.title.trim() ? bm.dateAdded : -1,
        linkedIds: new Set<string>(),
      };
      newGroups.set(newId, ng);
    } else if (bm.title.trim() && bm.dateAdded >= ng.latestTitleTime) {
      ng.title = bm.title.trim();
      ng.latestTitleTime = bm.dateAdded;
    }
    ng.linkedIds.add(oldId);
  }

  let splitCount = 0;
  let mergeCount = 0;
  const splitSourceIds = new Set<string>();
  const autoMigrations: DedupeAutoMigration[] = [];
  const conflicts: DedupeConflict[] = [];

  for (const og of oldGroups.values()) {
    if (og.linkedIds.size > 1) {
      splitCount += 1;
      splitSourceIds.add(og.id);
    }
  }
  for (const ng of newGroups.values()) {
    if (ng.linkedIds.size > 1) {
      mergeCount += 1;
    }
  }

  // 1. One-to-many splits with meaningful metadata
  for (const og of oldGroups.values()) {
    if (og.linkedIds.size <= 1) continue;
    const sourceMeta = userData[og.id];
    if (!hasMeaningfulMeta(sourceMeta)) continue;

    const targets: DedupeMetaEntry[] = Array.from(og.linkedIds)
      .map((tid) => {
        const ng = newGroups.get(tid)!;
        const existingTargetMeta = tid !== og.id ? userData[tid] : undefined;
        return {
          id: tid,
          canonicalUrl: ng.canonicalUrl,
          title: ng.title,
          meta: hasMeaningfulMeta(existingTargetMeta)
            ? cloneUserMeta(existingTargetMeta!)
            : {},
          isExistingTarget: hasMeaningfulMeta(existingTargetMeta),
        };
      })
      .sort((a, b) => a.canonicalUrl.localeCompare(b.canonicalUrl));

    const allMetas: UserItemMeta[] = [
      sourceMeta!,
      ...targets
        .filter((t) => hasMeaningfulMeta(t.meta))
        .map((t) => t.meta),
    ];
    const fields =
      allMetas.length > 1 ? diffMetaFields(allMetas) : ([] as DedupeConflictField[]);

    conflicts.push({
      id: `split:${og.id}`,
      kind: "one-to-many",
      fields,
      sources: [
        {
          id: og.id,
          canonicalUrl: og.canonicalUrl,
          title: og.title,
          meta: cloneUserMeta(sourceMeta!),
        },
      ],
      targets,
      defaultResolution: "copy-all",
    });
  }

  // 2. One-to-one moves and many-to-one merges
  for (const ng of newGroups.values()) {
    const sourceIds = Array.from(ng.linkedIds).sort((a, b) => {
      const ua = oldGroups.get(a)?.canonicalUrl ?? a;
      const ub = oldGroups.get(b)?.canonicalUrl ?? b;
      return ua.localeCompare(ub);
    });

    // Skip single unchanged mapping (oldId === newId)
    if (sourceIds.length === 1 && sourceIds[0] === ng.id) continue;

    const candidateMap = new Map<string, DedupeMetaEntry>();
    for (const sid of sourceIds) {
      const og = oldGroups.get(sid);
      const meta = userData[sid];
      if (!hasMeaningfulMeta(meta)) continue;
      // Avoid double-reporting pure 1-to-many split source when no merge target exists
      if (splitSourceIds.has(sid) && sourceIds.length === 1) continue;
      candidateMap.set(sid, {
        id: sid,
        canonicalUrl: og?.canonicalUrl ?? ng.canonicalUrl,
        title: og?.title ?? ng.title,
        meta: cloneUserMeta(meta!),
        isExistingTarget: sid === ng.id,
      });
    }

    // Also inspect pre-existing metadata sitting directly on `ng.id` even if not in `sourceIds`
    const existingAtTarget = userData[ng.id];
    if (hasMeaningfulMeta(existingAtTarget) && !candidateMap.has(ng.id)) {
      candidateMap.set(ng.id, {
        id: ng.id,
        canonicalUrl: ng.canonicalUrl,
        title: ng.title,
        meta: cloneUserMeta(existingAtTarget!),
        isExistingTarget: true,
      });
    }

    const candidates = Array.from(candidateMap.values());
    if (candidates.length === 0) continue;

    // Single candidate: either already in place or clean auto-migration
    if (candidates.length === 1) {
      const sole = candidates[0]!;
      if (sole.id === ng.id) continue;
      if (splitSourceIds.has(sole.id)) continue;

      autoMigrations.push({
        fromIds: [sole.id],
        toId: ng.id,
        fromUrls: [sole.canonicalUrl],
        toUrl: ng.canonicalUrl,
        title: ng.title,
        meta: cloneUserMeta(sole.meta),
      });
      continue;
    }

    // Multiple candidates with identical metadata: safe auto-migration without conflict
    const allEqual = candidates.every((c) => hasSameMeta(candidates[0]!.meta, c.meta));
    if (allEqual) {
      const movingIds = candidates
        .map((c) => c.id)
        .filter((id) => !splitSourceIds.has(id));
      const fromUrls = candidates.map((c) => c.canonicalUrl);
      if (movingIds.some((id) => id !== ng.id)) {
        autoMigrations.push({
          fromIds: movingIds,
          toId: ng.id,
          fromUrls,
          toUrl: ng.canonicalUrl,
          title: ng.title,
          meta: cloneUserMeta(candidates[0]!.meta),
        });
      }
      continue;
    }

    // Differing metadata across multiple candidates -> surface conflict for user decision
    const fields = diffMetaFields(candidates.map((c) => c.meta));
    conflicts.push({
      id: `merge:${ng.id}`,
      kind: "many-to-one",
      fields,
      sources: candidates,
      targets: [
        {
          id: ng.id,
          canonicalUrl: ng.canonicalUrl,
          title: ng.title,
          meta: hasMeaningfulMeta(existingAtTarget)
            ? cloneUserMeta(existingAtTarget!)
            : {},
          isExistingTarget: hasMeaningfulMeta(existingAtTarget),
        },
      ],
      defaultResolution: "merge",
    });
  }

  return {
    fromOptions: fromCopy,
    toOptions: toCopy,
    changedKeys: getChangedOptionKeys(fromCopy, toCopy),
    summary: {
      splitCount,
      mergeCount,
      autoMigratedCount: autoMigrations.length,
      conflictCount: conflicts.length,
    },
    autoMigrations,
    conflicts,
    activeTargetIds: Array.from(newGroups.keys()),
  };
}

/**
 * Applies a `DedupeMigrationPlan` using explicit per-conflict user resolutions.
 * Always reads source entries from `prevUserData` so key swaps never clobber data.
 * Never deletes keys outside `rawBookmarks`, and only removes a migrated old key
 * when it is no longer an active canonical ID under `toOptions`.
 */
export function applyDedupeMigrationPlan(
  prevUserData: UserData,
  plan: DedupeMigrationPlan,
  resolutions: Record<string, DedupeConflictResolution> = {},
): { nextUserData: UserData; resolvedConflictCount: number } {
  const nextUserData = cloneUserData(prevUserData);
  const activeTargets = new Set(plan.activeTargetIds);
  const writes = new Map<string, UserItemMeta>();
  const removableIds = new Set<string>();
  const forceRemoveSplitSourceIds = new Set<string>();
  const keptSourceIds = new Set<string>();
  let resolvedConflictCount = 0;

  // 1. Auto migrations (unambiguous 1:1 and identical merges)
  for (const mig of plan.autoMigrations) {
    writes.set(mig.toId, cloneUserMeta(mig.meta));
    for (const fid of mig.fromIds) {
      if (fid !== mig.toId) removableIds.add(fid);
    }
  }

  // 2. Apply one-to-many split conflict resolutions first
  for (const conflict of plan.conflicts) {
    if (conflict.kind !== "one-to-many") continue;
    const choice = resolutions[conflict.id] ?? conflict.defaultResolution;
    const source = conflict.sources[0];
    if (!source) continue;
    resolvedConflictCount += 1;

    if (choice === "keep-source") {
      keptSourceIds.add(source.id);
      continue;
    }

    if (choice === "copy-all") {
      for (const target of conflict.targets) {
        const existing = writes.get(target.id) ?? prevUserData[target.id];
        const merged = hasMeaningfulMeta(existing)
          ? mergeConflictMetas([existing!, source.meta])
          : cloneUserMeta(source.meta);
        writes.set(target.id, merged);
      }
      removableIds.add(source.id);
      continue;
    }

    if (choice.startsWith("target:")) {
      const targetId = choice.slice("target:".length);
      const target = conflict.targets.find((t) => t.id === targetId);
      if (target) {
        const existing = writes.get(target.id) ?? prevUserData[target.id];
        const merged = hasMeaningfulMeta(existing)
          ? mergeConflictMetas([existing!, source.meta])
          : cloneUserMeta(source.meta);
        writes.set(target.id, merged);
        if (source.id !== target.id) {
          forceRemoveSplitSourceIds.add(source.id);
        }
      } else {
        keptSourceIds.add(source.id);
      }
    }
  }

  // 3. Apply many-to-one merge conflict resolutions
  for (const conflict of plan.conflicts) {
    if (conflict.kind !== "many-to-one") continue;
    const choice = resolutions[conflict.id] ?? conflict.defaultResolution;
    const target = conflict.targets[0];
    if (!target) continue;
    resolvedConflictCount += 1;

    if (choice === "skip") {
      for (const src of conflict.sources) {
        keptSourceIds.add(src.id);
      }
      continue;
    }

    if (choice === "merge") {
      const metas = conflict.sources.map((s) => s.meta);
      const staged = writes.get(target.id);
      if (staged && hasMeaningfulMeta(staged)) {
        metas.push(staged);
      }
      writes.set(target.id, mergeConflictMetas(metas));
      for (const src of conflict.sources) {
        if (src.id !== target.id && !keptSourceIds.has(src.id)) {
          removableIds.add(src.id);
        }
      }
      continue;
    }

    if (choice.startsWith("pick:")) {
      const pickedId = choice.slice("pick:".length);
      const picked = conflict.sources.find((s) => s.id === pickedId);
      if (picked) {
        writes.set(target.id, cloneUserMeta(picked.meta));
        for (const src of conflict.sources) {
          if (src.id !== target.id && !keptSourceIds.has(src.id)) {
            removableIds.add(src.id);
          }
        }
      } else {
        for (const src of conflict.sources) {
          keptSourceIds.add(src.id);
        }
      }
    }
  }

  // Delete moved-away old keys only if they are no longer active and not explicitly kept
  for (const id of removableIds) {
    if (activeTargets.has(id) || writes.has(id) || keptSourceIds.has(id)) {
      continue;
    }
    delete nextUserData[id];
  }
  for (const id of forceRemoveSplitSourceIds) {
    if (writes.has(id) || keptSourceIds.has(id)) continue;
    delete nextUserData[id];
  }

  // Commit all staged target writes
  for (const [id, meta] of writes.entries()) {
    nextUserData[id] = meta;
  }

  return { nextUserData, resolvedConflictCount };
}

/**
 * Formats a concise human-readable list of metadata highlights for diff preview.
 */
export function summarizeMetaFields(meta?: UserItemMeta): {
  starred: boolean;
  tags: string[];
  note: string | undefined;
  title: string | undefined;
  hidden: boolean;
  hasAny: boolean;
} {
  const tags = dedupeTags(meta?.tags);
  const note = meta?.note?.trim() || undefined;
  const title = meta?.title?.trim() || undefined;
  const starred = Boolean(meta?.starred);
  const hidden = Boolean(meta?.hidden);
  return {
    starred,
    tags,
    note,
    title,
    hidden,
    hasAny: starred || hidden || tags.length > 0 || Boolean(note) || Boolean(title),
  };
}
