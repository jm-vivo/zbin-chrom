import { resolveExportEntries } from "./library";
import { getBrowserMeta } from "./browsers";
import { parseQuery } from "./query";
import type {
  ActiveView,
  BrowserKind,
  LibraryItem,
  Occurrence,
  Source,
} from "./types";

export type ExportScopeMode = "current" | "source" | "all";

export interface ExportFieldOptions {
  /** Whether to include local tags as Netscape `TAGS="..."` attributes. */
  includeTags: boolean;
  /** Whether to include local notes as Netscape `<DD>` description lines. */
  includeNotes: boolean;
}

export interface NetscapeExportOptions {
  /** Restrict exported URL, title, folder, and timestamp to occurrences from this source. */
  sourceId?: string | null;
  /** Restrict occurrences to this set of source IDs (ignored when `sourceId` is set). */
  allowedSourceIds?: ReadonlySet<string> | readonly string[] | null;
  /** Include `TAGS="..."` attribute (default `true` for backward compatibility). */
  includeTags?: boolean;
  /** Include `<DD>` note description lines (default `false`). */
  includeNotes?: boolean;
}

export interface LibraryFilterState {
  query: string;
  activeView: ActiveView;
  sourceFilter: string | null;
}

export interface ExportScopeInput {
  mode: ExportScopeMode;
  /** Explicit source ID when `mode === "source"`. */
  sourceId?: string | null;
  /** All visible items in the library (enabled sources, non-hidden). */
  allVisibleItems: readonly LibraryItem[];
  /** Currently filtered items shown in the library list. */
  currentItems: readonly LibraryItem[];
  /** Known sources used to resolve account identity and query source narrowing. */
  sources: readonly Source[];
  /** Active source chip filter in the library (`sourceFilter()`). */
  activeSourceFilter?: string | null;
  /** Current search query string (used to detect `in:` source narrowing). */
  activeQuery?: string;
  /** Active view in the library. */
  activeView?: ActiveView;
  /** Optional field inclusion overrides. */
  fields?: Partial<ExportFieldOptions>;
}

export interface ResolvedExportRecord {
  item: LibraryItem;
  /** Occurrence selected for this export (strictly inside scoped source(s) when scoped). */
  occurrence?: Occurrence;
  /** Final URL written to `<A HREF="...">`. */
  url: string;
  /** Final title written inside `<A>...</A>`. */
  title: string;
  /** Final nested folder path written as `<H3>` / `<DL>`. */
  folderPath: string[];
  /** Final ADD_DATE timestamp in milliseconds. */
  dateAdded: number;
  /** Tags emitted for this record (empty when `includeTags` is false). */
  tags: string[];
  /** Note emitted for this record (`undefined` when `includeNotes` is false). */
  note?: string;
}

export interface ExportSourceSummary {
  id: string;
  browser: BrowserKind;
  name: string;
  account?: string;
  profileDir: string;
  itemCount: number;
}

export interface ExportPlan {
  mode: ExportScopeMode;
  /** Single targeted source ID when restricted to one source, else `null`. */
  targetSourceId: string | null;
  /** Single targeted Source metadata when `targetSourceId` resolves, else `null`. */
  targetSource: Source | null;
  /** Source IDs allowed in this export when source-scoped, else `null`. */
  scopedSourceIds: string[] | null;
  /** True when export is scoped to a single source or an `in:` source subset. */
  isSourceScoped: boolean;
  /** Final records that will be rendered into HTML. Never falls back to full library when empty. */
  records: ResolvedExportRecord[];
  /** Exact count of bookmarks that will be exported (`records.length`). */
  count: number;
  /** Distinct sources actually represented in `records` (`itemCount > 0`). */
  includedSources: ExportSourceSummary[];
  /** Count of records in `records` that have at least one local tag (regardless of `includeTags`). */
  taggedItemCount: number;
  /** Count of records in `records` that have a non-empty local note (regardless of `includeNotes`). */
  notedItemCount: number;
  /** Effective field inclusion flags applied to `records`. */
  fields: ExportFieldOptions;
}

interface ExportFolder {
  name: string;
  children: Map<string, ExportFolder>;
  records: ResolvedExportRecord[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeNoteForDd(note: string): string {
  return note.replace(/\r?\n+/g, " ").trim();
}

function occurrenceRecency(occ: Occurrence): number {
  return occ.dateLastUsed && occ.dateLastUsed > 0
    ? occ.dateLastUsed
    : occ.dateAdded;
}

/**
 * Returns true when any library filter (source chip, view/tag filter, or search query) is active.
 */
export function hasActiveLibraryFilter(state: LibraryFilterState): boolean {
  return (
    state.sourceFilter !== null ||
    state.activeView !== "all" ||
    state.query.trim().length > 0
  );
}

/**
 * Picks the default export scope: `"current"` whenever any filter is active, otherwise `"all"`.
 */
export function resolveDefaultExportScope(
  state: LibraryFilterState,
): ExportScopeMode {
  return hasActiveLibraryFilter(state) ? "current" : "all";
}

/**
 * Matches a source against parsed `in:<source>` query filters using the same label rules as search.
 */
export function matchesQuerySourceFilters(
  source: Source,
  sourceQueries: readonly string[],
): boolean {
  if (sourceQueries.length === 0) return true;
  const meta = getBrowserMeta(source.browser);
  const labels = [
    source.id,
    source.browser,
    meta.shortLabel,
    meta.label,
    source.name,
    source.profileDir,
    `${meta.shortLabel}·${source.name}`,
    source.account ?? "",
    source.gaiaName ?? "",
  ]
    .filter((s) => s.length > 0)
    .map((s) => s.toLowerCase());

  return sourceQueries.every((q) => {
    const lower = q.toLowerCase();
    return labels.some((label) => label.includes(lower));
  });
}

/**
 * Selects the best occurrence for a bookmark item, optionally restricted to a specific
 * `sourceId` or `allowedSourceIds` subset.
 *
 * Shared rule (also reusable by F02 original URL selection):
 * - When `sourceId` is set, ONLY occurrences from that exact source are considered.
 * - Else when `allowedSourceIds` is set, ONLY occurrences from those sources are considered.
 * - Among matching occurrences, picks the one with the latest activity (`dateLastUsed ?? dateAdded`),
 *   breaking ties by `dateAdded`, then preferring a non-empty `folderPath` / original order.
 * - Returns `undefined` when no matching occurrence exists (never falls back to another source).
 */
export function selectSourceOccurrence(
  item: Pick<LibraryItem, "occurrences">,
  options?: {
    sourceId?: string | null;
    allowedSourceIds?: ReadonlySet<string> | readonly string[] | null;
  },
): Occurrence | undefined {
  let candidates: readonly Occurrence[] = item.occurrences;

  if (options?.sourceId) {
    candidates = candidates.filter((o) => o.sourceId === options.sourceId);
  } else if (options?.allowedSourceIds) {
    const allowed =
      options.allowedSourceIds instanceof Set
        ? options.allowedSourceIds
        : new Set(options.allowedSourceIds);
    candidates = candidates.filter((o) => allowed.has(o.sourceId));
  }

  if (candidates.length === 0) return undefined;
  if (candidates.length === 1) return candidates[0];

  let best = candidates[0]!;
  for (let i = 1; i < candidates.length; i += 1) {
    const curr = candidates[i]!;
    const bestRec = occurrenceRecency(best);
    const currRec = occurrenceRecency(curr);
    if (currRec > bestRec) {
      best = curr;
      continue;
    }
    if (currRec === bestRec) {
      if (curr.dateAdded > best.dateAdded) {
        best = curr;
        continue;
      }
      if (
        curr.dateAdded === best.dateAdded &&
        curr.folderPath.length > 0 &&
        best.folderPath.length === 0
      ) {
        best = curr;
      }
    }
  }
  return best;
}

/**
 * Resolves the source-specific original URL for an item (shared rule with F02).
 * When `sourceId` is provided and present in `item.occurrences`, returns that source's original URL.
 */
export function resolveSourceOriginalUrl(
  item: Pick<LibraryItem, "url" | "occurrences">,
  sourceId?: string | null,
): string {
  const occ = selectSourceOccurrence(item, { sourceId });
  return occ?.url ?? item.url;
}

function buildRecords(
  items: readonly LibraryItem[],
  options: {
    sourceId?: string | null;
    allowedSourceIds?: ReadonlySet<string> | readonly string[] | null;
    isSourceScoped: boolean;
    includeTags: boolean;
    includeNotes: boolean;
  },
): ResolvedExportRecord[] {
  const records: ResolvedExportRecord[] = [];

  for (const item of items) {
    if (options.sourceId) {
      for (const entry of resolveExportEntries([item], {sourceId: options.sourceId})) {
        const occ = entry.occurrence!;
        records.push({
          ...entry, occurrence: occ, title: occ.title.trim() || occ.url,
          tags: options.includeTags ? [...item.tags] : [],
          note: options.includeNotes ? item.note?.trim() || undefined : undefined,
        });
      }
      continue;
    }
    const occ = selectSourceOccurrence(item, {
      sourceId: options.sourceId,
      allowedSourceIds: options.allowedSourceIds,
    });

    // When scoped to specific source(s), strictly exclude items without a matching occurrence.
    if (options.isSourceScoped && !occ) {
      continue;
    }

    const url = options.isSourceScoped && occ ? occ.url : item.url;
    const title =
      options.isSourceScoped && occ
        ? occ.title.trim() || occ.url
        : item.title;
    const folderPath = occ ? [...occ.folderPath] : [];
    const dateAdded =
      options.isSourceScoped && occ ? occ.dateAdded : item.dateAdded;
    const tags = options.includeTags ? [...item.tags] : [];
    const trimmedNote = item.note?.trim();
    const note =
      options.includeNotes && trimmedNote ? trimmedNote : undefined;

    records.push({
      item,
      occurrence: occ,
      url,
      title,
      folderPath,
      dateAdded,
      tags,
      note,
    });
  }

  return records;
}

/**
 * Resolves the exact export plan (records, accounts, item count, and included fields)
 * for `"current"`, `"source"`, or `"all"` scope.
 *
 * Guarantees:
 * - Empty scopes ALWAYS produce `count: 0` and NEVER silently fall back to `allVisibleItems`.
 * - Source-scoped exports strictly use the target source's original URL, title, folder path,
 *   and timestamp, preventing cross-source leakage of private URLs, titles, or folders.
 * - Preview count (`plan.count`) is guaranteed to match the exact number of exported `<A>` records.
 */
export function resolveExportPlan(input: ExportScopeInput): ExportPlan {
  const sourceMap = new Map<string, Source>(input.sources.map((s) => [s.id, s]));
  const enabledSources = input.sources.filter((s) => s.enabled);

  let targetSourceId: string | null = null;
  let scopedSourceIds: string[] | null = null;
  let isSourceScoped = false;
  let candidateItems: readonly LibraryItem[] = [];

  if (input.mode === "all") {
    candidateItems = input.allVisibleItems;
  } else if (input.mode === "source") {
    isSourceScoped = true;
    targetSourceId = input.sourceId ?? null;
    scopedSourceIds = targetSourceId ? [targetSourceId] : [];
    candidateItems = targetSourceId
      ? input.allVisibleItems.filter((item) =>
          item.occurrences.some((occ) => occ.sourceId === targetSourceId),
        )
      : [];
  } else {
    // mode === "current": strictly honor currentItems, never fall back to allVisibleItems
    candidateItems = input.currentItems;
    if (input.activeSourceFilter) {
      isSourceScoped = true;
      targetSourceId = input.activeSourceFilter;
      scopedSourceIds = [input.activeSourceFilter];
    } else if (input.activeQuery && input.activeQuery.trim()) {
      const parsed = parseQuery(input.activeQuery);
      if (parsed.sources.length > 0) {
        isSourceScoped = true;
        const matched = enabledSources.filter((s) =>
          matchesQuerySourceFilters(s, parsed.sources),
        );
        scopedSourceIds = matched.map((s) => s.id);
        targetSourceId = matched.length === 1 ? matched[0]!.id : null;
      }
    }
  }

  const fields: ExportFieldOptions = {
    includeTags: input.fields?.includeTags ?? !isSourceScoped,
    includeNotes: input.fields?.includeNotes ?? false,
  };

  const records = buildRecords(candidateItems, {
    sourceId: targetSourceId,
    allowedSourceIds: scopedSourceIds,
    isSourceScoped,
    includeTags: fields.includeTags,
    includeNotes: fields.includeNotes,
  });

  // Compute source counts represented in the actual exported records
  const countsBySource = new Map<string, number>();
  let taggedItemCount = 0;
  let notedItemCount = 0;

  for (const record of records) {
    if (record.item.tags.length > 0) taggedItemCount += 1;
    if (record.item.note && record.item.note.trim().length > 0) {
      notedItemCount += 1;
    }

    if (isSourceScoped) {
      const sid = record.occurrence?.sourceId;
      if (sid) {
        countsBySource.set(sid, (countsBySource.get(sid) ?? 0) + 1);
      }
    } else {
      const seen = new Set<string>();
      for (const occ of record.item.occurrences) {
        if (!seen.has(occ.sourceId)) {
          seen.add(occ.sourceId);
          countsBySource.set(
            occ.sourceId,
            (countsBySource.get(occ.sourceId) ?? 0) + 1,
          );
        }
      }
    }
  }

  const includedSources: ExportSourceSummary[] = [];
  const addedSourceIds = new Set<string>();

  for (const src of input.sources) {
    const itemCount = countsBySource.get(src.id) ?? 0;
    if (itemCount > 0) {
      addedSourceIds.add(src.id);
      includedSources.push({
        id: src.id,
        browser: src.browser,
        name: src.name,
        account: src.account,
        profileDir: src.profileDir,
        itemCount,
      });
    }
  }

  for (const [sid, itemCount] of countsBySource.entries()) {
    if (itemCount > 0 && !addedSourceIds.has(sid)) {
      includedSources.push({
        id: sid,
        browser: "chromium",
        name: sid,
        profileDir: sid,
        itemCount,
      });
    }
  }

  return {
    mode: input.mode,
    targetSourceId,
    targetSource: targetSourceId ? (sourceMap.get(targetSourceId) ?? null) : null,
    scopedSourceIds,
    isSourceScoped,
    records,
    count: records.length,
    includedSources,
    taggedItemCount,
    notedItemCount,
    fields,
  };
}

function renderFolder(folder: ExportFolder, depth: number, lines: string[]): void {
  const indent = "    ".repeat(depth);

  for (const sub of folder.children.values()) {
    lines.push(`${indent}<DT><H3>${escapeHtml(sub.name)}</H3>`);
    lines.push(`${indent}<DL><p>`);
    renderFolder(sub, depth + 1, lines);
    lines.push(`${indent}</DL><p>`);
  }

  for (const record of folder.records) {
    const addDate =
      record.dateAdded > 0 ? Math.floor(record.dateAdded / 1000) : 0;
    const tagsAttr =
      record.tags.length > 0
        ? ` TAGS="${escapeHtml(record.tags.join(","))}"`
        : "";
    lines.push(
      `${indent}<DT><A HREF="${escapeHtml(record.url)}" ADD_DATE="${addDate}"${tagsAttr}>${escapeHtml(record.title)}</A>`,
    );
    if (record.note) {
      const cleanedNote = sanitizeNoteForDd(record.note);
      if (cleanedNote) {
        lines.push(`${indent}<DD>${escapeHtml(cleanedNote)}`);
      }
    }
  }
}

/**
 * Renders pre-resolved export records into standard Netscape Bookmark HTML format.
 */
export function renderExportRecordsToNetscapeHtml(
  records: readonly ResolvedExportRecord[],
): string {
  const root: ExportFolder = {
    name: "书签中枢",
    children: new Map(),
    records: [],
  };

  for (const record of records) {
    let current = root;
    for (const seg of record.folderPath) {
      const name = seg.trim();
      if (!name) continue;
      let next = current.children.get(name);
      if (!next) {
        next = { name, children: new Map(), records: [] };
        current.children.set(name, next);
      }
      current = next;
    }
    current.records.push(record);
  }

  const lines: string[] = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    "<!-- This is an automatically generated file by 书签中枢 (zbin-chrom). -->",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    "<TITLE>Bookmarks</TITLE>",
    "<H1>Bookmarks</H1>",
    "<DL><p>",
  ];

  renderFolder(root, 1, lines);
  lines.push("</DL><p>");
  return `${lines.join("\n")}\n`;
}

/**
 * Renders a resolved `ExportPlan` directly into Netscape Bookmark HTML.
 */
export function renderExportPlanToNetscapeHtml(plan: ExportPlan): string {
  return renderExportRecordsToNetscapeHtml(plan.records);
}

/**
 * Exports library items to standard Netscape Bookmark HTML format importable by any browser.
 * Supports optional source scoping (`sourceId` / `allowedSourceIds`) and field toggles
 * (`includeTags`, `includeNotes`).
 */
export function toNetscapeHtml(
  items: readonly LibraryItem[],
  options: NetscapeExportOptions = {},
): string {
  const isSourceScoped = Boolean(
    options.sourceId ||
      (options.allowedSourceIds !== undefined &&
        options.allowedSourceIds !== null),
  );
  const records = buildRecords(items, {
    sourceId: options.sourceId,
    allowedSourceIds: options.allowedSourceIds,
    isSourceScoped,
    includeTags: options.includeTags ?? true,
    includeNotes: options.includeNotes ?? false,
  });
  return renderExportRecordsToNetscapeHtml(records);
}
