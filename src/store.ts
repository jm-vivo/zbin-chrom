import fs from "fs/promises";
import { batch, Clipboard, computed, openUrl, Picker, signal, untracked } from "nsh";
import { openPath, revealPath, Window } from "nsh/desktop";
import { setLocale, t } from "nsh/i18n";
import { fileURLToPath } from "url";
import {
  BRIDGE_PORT,
  loadImportRecoveryPoints,
  loadImportedSources,
  loadInjectedAccounts,
  readInjectedSignature,
  removeImportRecoveryPoint,
  removeImportedSource,
  removeInjectedAccount,
  saveImportRecoveryPoint,
  saveImportedSource,
  startLocalBridge,
  stopLocalBridge,
  type ImportRecoveryPoint,
} from "./core/account-bridge";
import {
  applyAiOrganizePlan,
  AI_ORGANIZE_PRESETS,
  type AiOrganizePreset,
  revertAiOrganizePlan,
  type AiOrganizePlan,
  type AiOrganizeScope,
  type AiProviderChoice,
} from "./core/ai-organize";
import {
  AI_PROVIDER_KIND_META,
  createDefaultProviderInstances,
  createProviderInstance,
  googleConfigIssue,
  providerText,
  resolveExecutionOrder,
  type AiProviderInstance,
  type AiProviderKind,
  type AiProviderProbeStatus,
} from "./core/ai-providers";
import {
  AiRunError,
  launchGoogleLogin,
  probeAiProviderInstances,
  startAiBookmarkOrganize,
  type AiRunHandle,
  type AiRunProgress,
} from "./core/ai-runner";
import { exportBackupJson, mergeUserData } from "./core/backup";
import { getBrowserMeta } from "./core/browsers";
import { parseBookmarksJson } from "./core/chrome-parser";
import {
  analyzeDuplicates,
  applyMergePlan,
  buildMergePlan,
  type DuplicateGroup,
} from "./core/dedupe";
import { discoverSources } from "./core/discovery";
import { toNetscapeHtml } from "./core/exporter";
import { materializeExtensionBundle } from "./core/extension-bundle";
import { fnv1aHex, normalizeImportContent, sha256Hex } from "./core/hash";
import { parseNetscapeHtml } from "./core/html-importer";
import {
  buildImportBatchReport,
  computeImportReplacePreview,
  materializeIndependentSource,
  materializeReplacementSource,
  planImportEntries,
  type ImportBatchReport,
  type ImportEntryInput,
  type ImportFileReportItem,
  type ImportPlan,
  type ImportResolutionAction,
} from "./core/import-conflict";
import { openInSource } from "./core/launcher";
import { buildLibrary, findDuplicates } from "./core/library";
import { DEFAULT_NORMALIZE_OPTIONS } from "./core/normalize";
import {
  loadProviderInstances,
  loadUserData,
  saveProviderInstances,
  saveUserData,
  writeBackupFile,
  writeExportFile,
} from "./core/persistence";
import {
  analyzeOrganizePlan,
  applyOrganizePlan,
  DEFAULT_ORGANIZE_OPTIONS,
  revertOrganizePlan,
  type OrganizeOptions,
  type OrganizePlan,
  type OrganizeSummary,
} from "./core/organizer";
import { parseQuery } from "./core/query";
import { applyRulesToLibrary, DEFAULT_AUTO_TAG_RULES } from "./core/rules";
import { createIndex, search } from "./core/search";
import type { TagTone } from "./core/tag-tone";
import {
  buildTagTree,
  matchesTagGroup,
  matchesTagToneGroup,
  renameTagGroupInUserData,
  renameTagInUserData,
  type TagTree,
  type TagTreeSortMode,
} from "./core/tag-tree";
import type {
  ActiveView,
  DiscoveryError,
  HealthState,
  LibraryItem,
  NormalizeOptions,
  RawBookmark,
  SearchHit,
  SortField,
  Source,
  UserData,
  UserItemMeta,
} from "./core/types";

export type AppPage = "library" | "tags" | "organize" | "sources" | "settings";
export type SettingsSection = "providers" | "sync" | "general";
export type SyncStatus = "idle" | "syncing" | "ready" | "error";

export interface OrganizeReport {
  summary: OrganizeSummary;
  appliedAt: number;
  backupPath?: string | null;
  mode?: "rule" | "ai";
  providerLabel?: string;
}

const RECENT_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

const _sources = signal<Source[]>([]);
const _rawBookmarks = signal<RawBookmark[]>([]);
const _userData = signal<UserData>({});
const _healthMap = signal<Record<string, HealthState>>({});
const _query = signal<string>("");
const _quickQuery = signal<string>("");
const _activeView = signal<ActiveView>("all");
// The horizontal account selector narrows any view, including a tag directory.
const _sourceFilter = signal<string | null>(null);
const _activePage = signal<AppPage>("library");
const _sortBy = signal<SortField>("dateAdded");
const _tagTreeSort = signal<TagTreeSortMode>("count");
const _selectedId = signal<string | null>(null);
const _mainOpen = signal<boolean>(true);
const _quickOpen = signal<boolean>(false);
const _syncStatus = signal<SyncStatus>("idle");
const _lastSyncedAt = signal<number | null>(null);
const _discoveryErrors = signal<DiscoveryError[]>([]);
const _toast = signal<string | null>(null);
const _recentOpenedIds = signal<string[]>([]);
const _syncIntervalSec = signal<number>(60);
const _normalizeOptions = signal<NormalizeOptions>({
  ...DEFAULT_NORMALIZE_OPTIONS,
});
const _searchFocusTick = signal<number>(0);
const _bridgeStatus = signal<"stopped" | "running">("stopped");
const _extensionDir = signal<string | null>(null);
const _isDragOver = signal<boolean>(false);
const _organizeOptions = signal<OrganizeOptions>({
  ...DEFAULT_ORGANIZE_OPTIONS,
});
const _duplicateChoices = signal<Record<string, string>>({});
const _lastOrganizePlan = signal<OrganizePlan | null>(null);
const _lastAiPlan = signal<AiOrganizePlan | null>(null);
const _lastUndoKind = signal<"rule" | "ai" | null>(null);
const _lastOrganizeReport = signal<OrganizeReport | null>(null);
const _aiProviderInstances = signal<AiProviderInstance[]>(
  createDefaultProviderInstances(),
);
const _aiProviderStatuses = signal<Record<string, AiProviderProbeStatus>>({});
const _aiProvidersCheckedAt = signal<number | null>(null);
const _selectedProviderId = signal<string>("codex");
const _settingsSection = signal<SettingsSection>("providers");
const _aiProbing = signal<boolean>(false);
const _aiProviderChoice = signal<AiProviderChoice>("auto");
// Keep a preset reactive across language changes. A free-form draft is user data.
const _aiInstruction = signal<string | AiOrganizePreset>(AI_ORGANIZE_PRESETS[0]!);
const _aiFetchSiteInfo = signal<boolean>(true);
const _aiScope = signal<AiOrganizeScope>("all");
const _aiRunning = signal<boolean>(false);
const _aiProgress = signal<AiRunProgress | null>(null);
const _aiError = signal<string | AiRunError | null>(null);
const _aiPendingPlan = signal<AiOrganizePlan | null>(null);
const _pendingImportPlan = signal<ImportPlan | null>(null);
const _lastImportReport = signal<ImportBatchReport | null>(null);
const _importReportOpen = signal<boolean>(false);
const _importRecoveryPoints = signal<ImportRecoveryPoint[]>([]);

let _initializedUserData = false;
let _initializedProviders = false;
let _persistTimer: number | undefined;
let _persistProvidersTimer: number | undefined;
let _toastTimer: number | undefined;
let _lastInjectedSignature = "";
let _waitingForPermission = false;
let _activeAiHandle: AiRunHandle | null = null;

export function sources(): Source[] {
  return _sources();
}

export function bridgeStatus(): "stopped" | "running" {
  return _bridgeStatus();
}

export function bridgePort(): number {
  return BRIDGE_PORT;
}

export function extensionDir(): string | null {
  return _extensionDir();
}

export function isDragOver(): boolean {
  return _isDragOver();
}

export function setDragOver(over: boolean): void {
  _isDragOver.set(over);
}

export function pendingImportPlan(): ImportPlan | null {
  return _pendingImportPlan();
}

export function lastImportReport(): ImportBatchReport | null {
  return _lastImportReport();
}

export function importReportOpen(): boolean {
  return _importReportOpen();
}

export function importRecoveryPoints(): ImportRecoveryPoint[] {
  return _importRecoveryPoints();
}

export function closeImportReportOverlay(): void {
  _importReportOpen.set(false);
}

export function openImportReportOverlay(): void {
  if (untracked(() => _lastImportReport())) {
    _importReportOpen.set(true);
  }
}

export function dismissImportReport(): void {
  batch(() => {
    _importReportOpen.set(false);
    _lastImportReport.set(null);
  });
}

export function organizeOptions(): OrganizeOptions {
  return _organizeOptions();
}

export function duplicateChoices(): Record<string, string> {
  return _duplicateChoices();
}

export function lastOrganizeReport(): OrganizeReport | null {
  return _lastOrganizeReport();
}

export function canUndoOrganize(): boolean {
  return _lastUndoKind() !== null;
}

export function aiProviderInstances(): AiProviderInstance[] {
  return _aiProviderInstances();
}

export function aiProviderStatuses(): Record<string, AiProviderProbeStatus> {
  return _aiProviderStatuses();
}

export function aiProvidersCheckedAt(): number | null {
  return _aiProvidersCheckedAt();
}

export function selectedProviderId(): string {
  return _selectedProviderId();
}

export function setSelectedProviderId(id: string): void {
  _selectedProviderId.set(id);
}

export function settingsSection(): SettingsSection {
  return _settingsSection();
}

export function setSettingsSection(section: SettingsSection): void {
  _settingsSection.set(section);
}

export function openProviderSettings(id?: string): void {
  batch(() => {
    if (id) _selectedProviderId.set(id);
    _settingsSection.set("providers");
    _activePage.set("settings");
  });
  if (untracked(() => _aiProvidersCheckedAt()) === null) {
    void refreshAiProviders();
  }
}

export function aiProbing(): boolean {
  return _aiProbing();
}

export function aiProviderChoice(): AiProviderChoice {
  return _aiProviderChoice();
}

export function setAiProviderChoice(choice: AiProviderChoice): void {
  _aiProviderChoice.set(choice);
  _aiError.set(null);
}

export function aiInstruction(): string {
  const value = _aiInstruction();
  return typeof value === "string" ? value : value.instruction;
}

export function setAiInstruction(text: string | AiOrganizePreset): void {
  _aiInstruction.set(text);
}

export function aiFetchSiteInfo(): boolean {
  return _aiFetchSiteInfo();
}

export function setAiFetchSiteInfo(enabled: boolean): void {
  _aiFetchSiteInfo.set(enabled);
}

export function aiScope(): AiOrganizeScope {
  return _aiScope();
}

export function setAiScope(scope: AiOrganizeScope): void {
  _aiScope.set(scope);
}

export function aiRunning(): boolean {
  return _aiRunning();
}

export function aiProgress(): AiRunProgress | null {
  return _aiProgress();
}

export function aiError(): string | null {
  const error = _aiError();
  if (error instanceof AiRunError) return error.describe();
  return error ? providerText(error) : null;
}

export function aiPendingPlan(): AiOrganizePlan | null {
  return _aiPendingPlan();
}

export function query(): string {
  return _query();
}

export function quickQuery(): string {
  return _quickQuery();
}

export function activeView(): ActiveView {
  return _activeView();
}

export function activePage(): AppPage {
  return _activePage();
}

export function sortBy(): SortField {
  return _sortBy();
}

export function tagTreeSort(): TagTreeSortMode {
  return _tagTreeSort();
}

export function setTagTreeSort(mode: TagTreeSortMode): void {
  _tagTreeSort.set(mode);
}

export function selectedId(): string | null {
  return _selectedId();
}

export function mainOpen(): boolean {
  return _mainOpen();
}

export function quickOpen(): boolean {
  return _quickOpen();
}

export function syncStatus(): SyncStatus {
  return _syncStatus();
}

export function lastSyncedAt(): number | null {
  return _lastSyncedAt();
}

export function discoveryErrors(): DiscoveryError[] {
  return _discoveryErrors();
}

export function toastMessage(): string | null {
  return _toast();
}

export function syncIntervalSec(): number {
  return _syncIntervalSec();
}

export function normalizeOptions(): NormalizeOptions {
  return _normalizeOptions();
}

export function searchFocusTick(): number {
  return _searchFocusTick();
}

export function appLocale(): "zh-CN" | "en" {
  // Follow the active dictionary, including fallback and in-app overrides.
  return t("app.locale") === "zh-CN" ? "zh-CN" : "en";
}

const _enabledSourceIds = computed(
  () => new Set(_sources().filter((s) => s.enabled).map((s) => s.id)),
);

const _items = computed<LibraryItem[]>(() => {
  const enabled = _enabledSourceIds();
  const filteredRaw = _rawBookmarks().filter((b) => enabled.has(b.sourceId));
  return buildLibrary(
    filteredRaw,
    _userData(),
    _normalizeOptions(),
    _healthMap(),
  );
});

export function items(): LibraryItem[] {
  return _items();
}

const _duplicateGroups = computed<DuplicateGroup[]>(() =>
  analyzeDuplicates(_items()),
);

export function duplicateGroups(): DuplicateGroup[] {
  return _duplicateGroups();
}

const _organizePlan = computed<OrganizePlan>(() =>
  analyzeOrganizePlan(_items(), _sources(), _userData(), _organizeOptions(), {
    duplicateChoices: _duplicateChoices(),
  }),
);

export function organizePlan(): OrganizePlan {
  return _organizePlan();
}

const _aiTargetItems = computed<LibraryItem[]>(() => {
  const scope = _aiScope();
  if (scope === "inbox") {
    return _items().filter((i) => i.tags.length === 0);
  }
  if (scope === "filtered") {
    return _results().map((h) => h.item);
  }
  return _items();
});

export function aiTargetCount(): number {
  return _aiTargetItems().length;
}

const _searchIndex = computed(() => createIndex(_items(), _sources()));

export interface ViewCounts {
  all: number;
  starred: number;
  recent: number;
  inbox: number;
  dup: number;
  dead: number;
  bySource: Record<string, number>;
  byTag: { tag: string; count: number }[];
}

const _viewCounts = computed<ViewCounts>(() => {
  const allItems = _items();
  const now = _lastSyncedAt() ?? Date.now();
  const cutoff = now - RECENT_DAYS_MS;

  let starred = 0;
  let recent = 0;
  let inbox = 0;
  let dead = 0;
  const bySource: Record<string, number> = {};
  const tagMap = new Map<string, number>();

  for (const item of allItems) {
    if (item.starred) starred += 1;
    if (item.dateAdded >= cutoff) recent += 1;
    if (item.tags.length === 0) inbox += 1;
    if (item.health === "dead") dead += 1;

    const seenSources = new Set<string>();
    for (const occ of item.occurrences) {
      if (!seenSources.has(occ.sourceId)) {
        seenSources.add(occ.sourceId);
        bySource[occ.sourceId] = (bySource[occ.sourceId] ?? 0) + 1;
      }
    }

    for (const tag of item.tags) {
      tagMap.set(tag, (tagMap.get(tag) ?? 0) + 1);
    }
  }

  const dup = findDuplicates(allItems).length;
  const byTag = Array.from(tagMap.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

  return {
    all: allItems.length,
    starred,
    recent,
    inbox,
    dup,
    dead,
    bySource,
    byTag,
  };
});

export function viewCounts(): ViewCounts {
  return _viewCounts();
}

const _tagTree = computed<TagTree>(() =>
  buildTagTree(_items(), _tagTreeSort()),
);

export function tagTree(): TagTree {
  return _tagTree();
}

function matchesActiveView(
  item: LibraryItem,
  view: ActiveView,
  cutoff: number,
  explicitPrimaryKeys: ReadonlySet<string>,
): boolean {
  if (view === "all") return true;
  if (view === "starred") return item.starred;
  if (view === "recent") return item.dateAdded >= cutoff;
  if (view === "inbox") return item.tags.length === 0;
  if (view === "dup") return item.occurrences.length >= 2;
  if (view === "dead") return item.health === "dead";
  if (view.startsWith("tag:")) {
    const tag = view.slice("tag:".length).toLowerCase();
    return item.tags.some((t) => t.toLowerCase() === tag);
  }
  if (view.startsWith("tag-group:")) {
    const primary = view.slice("tag-group:".length);
    return matchesTagGroup(item.tags, primary);
  }
  if (view.startsWith("tag-tone:")) {
    const tone = view.slice("tag-tone:".length) as TagTone;
    return matchesTagToneGroup(item.tags, tone, explicitPrimaryKeys);
  }
  return true;
}

const _results = computed<SearchHit[]>(() => {
  const qText = _query();
  const parsed = parseQuery(qText);
  const rawHits = search(_searchIndex(), parsed, {
    now: _lastSyncedAt() ?? Date.now(),
  });
  const view = _activeView();
  const cutoff = (_lastSyncedAt() ?? Date.now()) - RECENT_DAYS_MS;
  const explicitPrimaryKeys = _tagTree().explicitPrimaryKeys;
  const sourceId = sourceFilter();
  const filtered = rawHits.filter((h) =>
    (!sourceId || h.item.occurrences.some((o) => o.sourceId === sourceId)) &&
    matchesActiveView(h.item, view, cutoff, explicitPrimaryKeys),
  );

  if (parsed.terms.length === 0) {
    const field = _sortBy();
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (field === "dateLastUsed") {
        return (
          (b.item.dateLastUsed ?? 0) - (a.item.dateLastUsed ?? 0) ||
          b.item.dateAdded - a.item.dateAdded
        );
      }
      if (field === "title") {
        return a.item.title.localeCompare(b.item.title);
      }
      if (field === "occurrences") {
        return (
          b.item.occurrences.length - a.item.occurrences.length ||
          b.item.dateAdded - a.item.dateAdded
        );
      }
      return b.item.dateAdded - a.item.dateAdded;
    });
    return sorted;
  }

  return filtered;
});

export function results(): SearchHit[] {
  return _results();
}

const _quickResults = computed<SearchHit[]>(() => {
  const qText = _quickQuery().trim();
  if (qText) {
    return search(_searchIndex(), qText, {
      limit: 30,
      now: _lastSyncedAt() ?? Date.now(),
    });
  }

  const allItems = _items();
  const recentOrder = _recentOpenedIds();
  const byId = new Map(allItems.map((i) => [i.id, i]));
  const picked: LibraryItem[] = [];
  const seen = new Set<string>();

  for (const id of recentOrder) {
    const found = byId.get(id);
    if (found && !seen.has(id)) {
      seen.add(id);
      picked.push(found);
    }
  }

  const byLastUsed = [...allItems].sort(
    (a, b) =>
      (b.dateLastUsed ?? b.dateAdded) - (a.dateLastUsed ?? a.dateAdded),
  );
  for (const item of byLastUsed) {
    if (picked.length >= 16) break;
    if (!seen.has(item.id)) {
      seen.add(item.id);
      picked.push(item);
    }
  }

  return picked.map((item) => ({
    item,
    score: 0,
    titleRanges: [],
    urlRanges: [],
  }));
});

export function quickResults(): SearchHit[] {
  return _quickResults();
}

const _selectedItem = computed<LibraryItem | undefined>(() => {
  const list = _results();
  const currentId = _selectedId();
  if (currentId) {
    const match = list.find((h) => h.item.id === currentId);
    if (match) return match.item;
  }
  return list[0]?.item;
});

export function selectedItem(): LibraryItem | undefined {
  return _selectedItem();
}

export function sourceById(id: string): Source | undefined {
  return _sources().find((s) => s.id === id);
}

export function formatSourceLabel(sourceId: string): string {
  const src = sourceById(sourceId);
  if (!src) return sourceId;
  const meta = getBrowserMeta(src.browser);
  return `${meta.shortLabel}·${src.name}`;
}

export function showToast(message: string): void {
  _toast.set(message);
  if (_toastTimer !== undefined) {
    clearTimeout(_toastTimer);
  }
  _toastTimer = setTimeout(() => {
    _toast.set(null);
    _toastTimer = undefined;
  }, 2600);
}

function schedulePersist(): void {
  if (_persistTimer !== undefined) {
    clearTimeout(_persistTimer);
  }
  _persistTimer = setTimeout(() => {
    _persistTimer = undefined;
    void saveUserData(_userData());
  }, 500);
}

function updateItemMeta(
  id: string,
  updater: (prev: UserItemMeta) => UserItemMeta,
): void {
  _userData.update((prev) => {
    const curr = prev[id] ?? {};
    return {
      ...prev,
      [id]: updater(curr),
    };
  });
  schedulePersist();
}

export function setQuery(value: string): void {
  _query.set(value);
}

export function setQuickQuery(value: string): void {
  _quickQuery.set(value);
}

export function sourceFilter(): string | null {
  const id = _sourceFilter();
  return id && _enabledSourceIds().has(id) ? id : null;
}

export function setSourceFilter(id: string | null): void {
  _sourceFilter.set(id);
}

export function setActiveView(view: ActiveView): void {
  batch(() => {
    _activeView.set(view);
    _activePage.set("library");
  });
}

export function setActivePage(page: AppPage): void {
  _activePage.set(page);
}

export function setSortBy(field: SortField): void {
  _sortBy.set(field);
}

export function setSelectedId(id: string | null): void {
  _selectedId.set(id);
}

export function setMainOpen(open: boolean): void {
  _mainOpen.set(open);
}

/**
 * Reopens the main window if closed, or restores & focuses it if minimized/hidden behind other apps.
 */
export function showMainWindow(page?: AppPage): void {
  batch(() => {
    if (page) _activePage.set(page);
    _mainOpen.set(true);
  });
  try {
    const win = Window.get("main");
    if (win) {
      win.show();
      win.restore();
      win.focus();
    }
  } catch {
    // Ignore when window is still mounting or off desktops
  }
}

export function setQuickOpen(open: boolean): void {
  batch(() => {
    _quickOpen.set(open);
    if (open) _quickQuery.set("");
  });
}

export function toggleQuickOpen(): void {
  setQuickOpen(!_quickOpen());
}

export function requestSearchFocus(): void {
  showMainWindow("library");
  _searchFocusTick.update((n) => n + 1);
}

export function moveSelection(delta: number): void {
  const list = _results();
  if (list.length === 0) return;
  const currentId = _selectedItem()?.id ?? null;
  const idx = currentId ? list.findIndex((h) => h.item.id === currentId) : -1;
  const nextIdx =
    idx === -1
      ? 0
      : Math.max(0, Math.min(list.length - 1, idx + delta));
  _selectedId.set(list[nextIdx]!.item.id);
}

export function toggleSource(sourceId: string): void {
  batch(() => {
    if (_sourceFilter() === sourceId) setSourceFilter(null);
    _sources.update((list) =>
      list.map((s) => (s.id === sourceId ? { ...s, enabled: !s.enabled } : s)),
    );
  });
}

export function toggleStar(id: string): void {
  const item = _items().find((i) => i.id === id);
  const next = !(item?.starred ?? false);
  updateItemMeta(id, (prev) => ({ ...prev, starred: next }));
  showToast(next ? t("toast.starred") : t("toast.unstarred"));
}

export function setTags(id: string, tags: string[]): void {
  const cleaned = Array.from(
    new Set(tags.map((t) => t.trim().replace(/^#/, "")).filter((t) => t.length > 0)),
  );
  updateItemMeta(id, (prev) => ({ ...prev, tags: cleaned }));
}

export function addTag(id: string, rawTag: string): void {
  const tag = rawTag.trim().replace(/^#/, "");
  if (!tag) return;
  const current = _items().find((i) => i.id === id)?.tags ?? [];
  if (current.includes(tag)) return;
  setTags(id, [...current, tag]);
}

export function removeTag(id: string, tag: string): void {
  const current = _items().find((i) => i.id === id)?.tags ?? [];
  setTags(
    id,
    current.filter((t) => t !== tag),
  );
}

/**
 * Removes a tag across every bookmark in the library (used by TagsPage).
 */
export function deleteTagGlobal(rawTag: string): number {
  const target = rawTag.trim().toLowerCase();
  if (!target) return 0;
  const allItems = untracked(() => _items());
  let touched = 0;

  _userData.update((prev) => {
    const next: UserData = { ...prev };
    for (const item of allItems) {
      if (!item.tags.some((t) => t.toLowerCase() === target)) continue;
      const filtered = item.tags.filter((t) => t.toLowerCase() !== target);
      next[item.id] = { ...(next[item.id] ?? {}), tags: filtered };
      touched += 1;
    }
    return next;
  });

  if (touched > 0) {
    const currView = untracked(() => _activeView());
    if (
      currView.startsWith("tag:") &&
      currView.slice("tag:".length).toLowerCase() === target
    ) {
      _activeView.set("all");
    }
    schedulePersist();
    showToast(t("toast.tagRemoved", { count: touched, tag: rawTag }));
  }
  return touched;
}

/**
 * Renames, categorizes (e.g. `ChatGPT` -> `AI/ChatGPT`), or merges a tag globally across all bookmarks.
 */
export function renameTagGlobal(oldTag: string, newTag: string): number {
  const allItems = untracked(() => _items());
  const prevData = untracked(() => _userData());
  const res = renameTagInUserData(allItems, prevData, oldTag, newTag);
  if (res.touched === 0) return 0;

  batch(() => {
    _userData.set(res.nextUserData);
    const currView = untracked(() => _activeView());
    if (
      currView.startsWith("tag:") &&
      currView.slice("tag:".length).toLowerCase() === oldTag.trim().toLowerCase()
    ) {
      _activeView.set(`tag:${res.normalizedNewTag}`);
    }
  });
  schedulePersist();
  showToast(
    res.merged
      ? t("toast.merged", { old: oldTag, next: res.normalizedNewTag, count: res.touched })
      : t("toast.renamed", { old: oldTag, next: res.normalizedNewTag, count: res.touched }),
  );
  return res.touched;
}

/**
 * Renames an entire 1st-level directory (`oldPrimary` -> `newPrimary`) across all matching bookmarks.
 */
export function renameTagGroupGlobal(
  oldPrimary: string,
  newPrimary: string,
): number {
  const allItems = untracked(() => _items());
  const prevData = untracked(() => _userData());
  const res = renameTagGroupInUserData(allItems, prevData, oldPrimary, newPrimary);
  if (res.touched === 0) return 0;

  batch(() => {
    _userData.set(res.nextUserData);
    const currView = untracked(() => _activeView());
    if (
      currView.startsWith("tag-group:") &&
      currView.slice("tag-group:".length).toLowerCase() ===
        oldPrimary.trim().toLowerCase()
    ) {
      _activeView.set(`tag-group:${res.normalizedPrimary}`);
    }
  });
  schedulePersist();
  showToast(
    t("toast.groupRenamed", { old: oldPrimary, next: res.normalizedPrimary, count: res.touched }),
  );
  return res.touched;
}

export function setNote(id: string, note: string): void {
  updateItemMeta(id, (prev) => ({ ...prev, note }));
}

export function setCustomTitle(id: string, title: string): void {
  const trimmed = title.trim();
  updateItemMeta(id, (prev) => ({
    ...prev,
    title: trimmed || undefined,
  }));
}

export function hideItem(id: string): void {
  updateItemMeta(id, (prev) => ({ ...prev, hidden: true }));
  if (_selectedId() === id) {
    _selectedId.set(null);
  }
  showToast(t("toast.hidden"));
}

export function setSyncIntervalSec(sec: number): void {
  _syncIntervalSec.set(Math.max(15, sec));
}

export function setNormalizeOption<K extends keyof NormalizeOptions>(
  key: K,
  value: NormalizeOptions[K],
): void {
  _normalizeOptions.update((prev) => ({ ...prev, [key]: value }));
}

export function setAppLocale(next: "zh-CN" | "en"): void {
  // A transient notification may describe a completed action in the previous language.
  if (next !== appLocale()) _toast.set(null);
  setLocale(next);
}

export async function syncAll(options?: {
  silent?: boolean;
}): Promise<void> {
  if (untracked(() => _syncStatus()) === "syncing") return;
  _syncStatus.set("syncing");

  try {
    if (!_initializedUserData) {
      const loaded = await loadUserData();
      _initializedUserData = true;
      if (Object.keys(loaded).length > 0) {
        _userData.update((prev) => ({ ...loaded, ...prev }));
      }
    }
    if (!_initializedProviders) {
      const loadedProviders = await loadProviderInstances();
      _initializedProviders = true;
      _aiProviderInstances.set(loadedProviders);
      if (loadedProviders.length > 0) {
        _selectedProviderId.set(loadedProviders[0]!.id);
      }
    }

    const prevEnabled = new Map(
      untracked(() => _sources()).map((s) => [s.id, s.enabled]),
    );
    const [discovered, injected, imported, recoveryPoints] = await Promise.all([
      discoverSources(),
      loadInjectedAccounts(),
      loadImportedSources(),
      loadImportRecoveryPoints(),
    ]);

    const now = Date.now();
    const localSources: Source[] = discovered.sources.map((s) => ({
      ...s,
      origin: "local",
      enabled: prevEnabled.get(s.id) ?? true,
      lastSyncedAt: now,
    }));

    const localRaw: RawBookmark[] = [];
    for (const src of localSources) {
      try {
        const text = await fs.readFile(src.bookmarksPath, "utf8");
        localRaw.push(...parseBookmarksJson(text, src.id));
      } catch {
        // Keep other sources syncing cleanly
      }
    }

    const injectedSources: Source[] = injected.sources.map((s) => ({
      ...s,
      enabled: prevEnabled.get(s.id) ?? true,
    }));
    const importedSources: Source[] = imported.sources.map((s) => ({
      ...s,
      enabled: prevEnabled.get(s.id) ?? true,
    }));

    // Order: live extension accounts first, then local discovered profiles, then imported files
    const mergedSources: Source[] = [
      ...injectedSources,
      ...localSources,
      ...importedSources,
    ];
    const allRaw: RawBookmark[] = [
      ...injected.rawBookmarks,
      ...localRaw,
      ...imported.rawBookmarks,
    ];

    _lastInjectedSignature = injected.signature;
    if (localSources.length > 0) {
      _waitingForPermission = false;
    }

    batch(() => {
      _sources.set(mergedSources);
      if (!sourceFilter()) setSourceFilter(null);
      _rawBookmarks.set(allRaw);
      _discoveryErrors.set(discovered.errors);
      _importRecoveryPoints.set(recoveryPoints);
      _lastSyncedAt.set(now);
      _syncStatus.set("ready");
    });

    if (!options?.silent && mergedSources.length > 0) {
      const extPart =
        injectedSources.length > 0
          ? t("toast.accounts", { count: injectedSources.length })
          : "";
      showToast(
        t("toast.synced", { sources: mergedSources.length, accounts: extPart, count: untracked(() => _items()).length }),
      );
    }
  } catch {
    _syncStatus.set("error");
  }
}

export async function ensureBridgeStarted(): Promise<void> {
  await startLocalBridge((status) => {
    _bridgeStatus.set(status);
  });
}

export function shutdownBridge(): void {
  stopLocalBridge();
  _bridgeStatus.set("stopped");
}

/**
 * Lightweight 2.5s poller: detects new Google account injections from the companion Chrome extension
 * and automatically detects when macOS Full Disk Access permission starts working.
 */
export async function pollInjectedChanges(): Promise<void> {
  if (untracked(() => _syncStatus() === "syncing")) return;

  const sig = await readInjectedSignature();
  if (sig !== _lastInjectedSignature) {
    _lastInjectedSignature = sig;
    if (sig.length > 0) {
      await syncAll();
      return;
    }
    await syncAll({ silent: true });
    return;
  }

  // If user clicked "Open System Privacy Settings", auto-check whether local discovery unlocked
  if (_waitingForPermission) {
    const discovered = await discoverSources();
    if (discovered.sources.length > 0) {
      _waitingForPermission = false;
      await syncAll();
    }
  }
}

export async function pollSourceChanges(): Promise<void> {
  if (untracked(() => _syncStatus() === "syncing")) return;
  const current = untracked(() => _sources());
  if (current.length === 0) return;

  for (const src of current) {
    if (!src.enabled) continue;
    if (src.origin === "extension" || src.origin === "imported") continue;
    try {
      const stats = await fs.stat(src.bookmarksPath);
      if (src.mtimeMs !== undefined && stats.mtimeMs !== src.mtimeMs) {
        await syncAll({ silent: true });
        return;
      }
    } catch {
      // Ignore transient stat failures during background polling
    }
  }
}

/**
 * Materializes the self-contained MV3 extension into `${dataDir}/chrome-extension/`,
 * copies `chrome://extensions` to clipboard, opens Finder to the folder, and ensures the sync bridge is live.
 */
export async function prepareExtensionInstall(): Promise<void> {
  await ensureBridgeStarted();

  let dir: string | null = null;
  try {
    dir = await materializeExtensionBundle();
    _extensionDir.set(dir);
  } catch {
    showToast(t("toast.folderFailed"));
    return;
  }

  try {
    await Clipboard.writeText("chrome://extensions");
  } catch {
    // Clipboard optional
  }

  if (dir) {
    try {
      await openPath(dir);
    } catch {
      try {
        await revealPath(dir);
      } catch {
        // Ignore headless
      }
    }
    showToast(
      t("toast.openedFolder"),
    );
  } else {
    showToast(t("toast.noFolder"));
  }
}

export async function copyExtensionsUrl(): Promise<void> {
  try {
    await Clipboard.writeText("chrome://extensions");
    showToast(t("toast.copiedUrl"));
  } catch {
    showToast(t("toast.copyFailed"));
  }
}

export async function openSystemPrivacySettings(): Promise<void> {
  _waitingForPermission = true;
  try {
    await openUrl(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
    );
    showToast(
      t("toast.access"),
    );
  } catch {
    showToast(t("toast.manualAccess"));
  }
}

export function setImportItemAction(
  itemId: string,
  action: ImportResolutionAction,
): void {
  _pendingImportPlan.update((plan) => {
    if (!plan) return null;
    return {
      ...plan,
      items: plan.items.map((item) => {
        if (item.id !== itemId || item.kind !== "name-conflict") return item;
        const replaceTargetSourceId =
          action === "replace"
            ? item.replaceTargetSourceId ?? item.conflictCandidates[0]?.targetSourceId
            : item.replaceTargetSourceId;
        return {
          ...item,
          action,
          replaceTargetSourceId,
        };
      }),
    };
  });
}

export function setImportItemReplaceTarget(
  itemId: string,
  targetSourceId: string,
): void {
  _pendingImportPlan.update((plan) => {
    if (!plan) return null;
    return {
      ...plan,
      items: plan.items.map((item) =>
        item.id === itemId && item.kind === "name-conflict"
          ? { ...item, replaceTargetSourceId: targetSourceId, action: "replace" }
          : item,
      ),
    };
  });
}

export function cancelPendingImport(): ImportBatchReport | null {
  const plan = untracked(() => _pendingImportPlan());
  if (!plan) return null;

  const reportItems: ImportFileReportItem[] = plan.items.map((item) => {
    if (item.kind === "invalid") {
      return {
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "failed",
        detail: "error",
        errorCode: item.errorCode,
        errorMessage: item.errorMessage,
      };
    }
    if (item.kind === "exact-duplicate") {
      return {
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "skipped",
        detail: "exact-duplicate",
        sourceId: item.matchedSourceId,
        sourceName: item.matchedSourceName,
        bookmarkCount: item.parsed?.bookmarks.length,
      };
    }
    return {
      id: item.id,
      fileName: item.fileName,
      filePath: item.filePath,
      status: "cancelled",
      detail: "cancelled",
      bookmarkCount: item.parsed?.bookmarks.length,
    };
  });

  const report = buildImportBatchReport(reportItems);
  batch(() => {
    _pendingImportPlan.set(null);
    _lastImportReport.set(report);
    _importReportOpen.set(false);
  });
  showToast(t("importConflict.cancelledToast"));
  return report;
}

async function executeImportPlan(plan: ImportPlan): Promise<ImportBatchReport> {
  const opts = untracked(() => _normalizeOptions());
  let workingSources = [...untracked(() => _sources())];
  let workingRaw = [...untracked(() => _rawBookmarks())];
  let workingUserData = untracked(() => _userData());
  let userDataDirty = false;
  let touchedSources = false;
  let restoredMetaCount = 0;
  let nextSourceFilter = untracked(() => _sourceFilter());
  const summaries: string[] = [];
  const reportItems: ImportFileReportItem[] = [];
  const createdRecoveryPoints: ImportRecoveryPoint[] = [];

  for (const item of plan.items) {
    if (item.kind === "invalid") {
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "failed",
        detail: "error",
        errorCode: item.errorCode,
        errorMessage: item.errorMessage,
      });
      continue;
    }

    if (item.kind === "exact-duplicate") {
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "skipped",
        detail: "exact-duplicate",
        sourceId: item.matchedSourceId,
        sourceName: item.matchedSourceName,
        bookmarkCount: item.parsed?.bookmarks.length,
      });
      continue;
    }

    if (item.action === "skip") {
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "skipped",
        detail: "user-skipped",
        bookmarkCount: item.parsed?.bookmarks.length,
      });
      continue;
    }

    const parsed = item.parsed;
    if (!parsed) {
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "failed",
        detail: "error",
        errorCode: "parseFailed",
      });
      continue;
    }

    if (parsed.kind === "json-backup" && parsed.userData) {
      workingUserData = mergeUserData(workingUserData, parsed.userData);
      const count = Object.keys(parsed.userData).length;
      restoredMetaCount += count;
      userDataDirty = true;
      summaries.push(parsed.summary);
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "success",
        detail: "backup-restored",
        restoredMetaCount: count,
      });
      continue;
    }

    const mergeParsedTags = () => {
      if (Object.keys(parsed.tagsByCanonicalUrl).length === 0) return;
      const nextData: UserData = { ...workingUserData };
      for (const [canon, tags] of Object.entries(parsed.tagsByCanonicalUrl)) {
        const id = fnv1aHex(canon);
        const existing = nextData[id] ?? {};
        nextData[id] = {
          ...existing,
          tags: Array.from(new Set([...(existing.tags ?? []), ...tags])),
        };
      }
      workingUserData = nextData;
      userDataDirty = true;
    };

    if (item.action === "replace") {
      const targetSource = workingSources.find(
        (s) => s.id === item.replaceTargetSourceId,
      );
      if (!targetSource) {
        reportItems.push({
          id: item.id,
          fileName: item.fileName,
          filePath: item.filePath,
          status: "failed",
          detail: "error",
          errorCode: "targetMissing",
        });
        continue;
      }

      if (createdRecoveryPoints.some((point) => point.replacedSource.id === targetSource.id)) {
        // The second preview was computed against the original snapshot.
        reportItems.push({
          id: item.id, fileName: item.fileName, filePath: item.filePath,
          status: "failed", detail: "error", errorCode: "targetChanged",
        });
        continue;
      }

      const targetBookmarks = workingRaw.filter(
        (b) => b.sourceId === targetSource.id,
      );
      const preview = computeImportReplacePreview(
        targetSource,
        targetBookmarks,
        parsed.bookmarks,
        opts,
      );
      const now = Date.now();
      const { source, bookmarks } = materializeReplacementSource(
        item,
        targetSource,
        now,
      );

      // Step 1: Always persist a recovery point BEFORE replacing the existing source.
      const recoveryPoint: ImportRecoveryPoint = {
        id: `rec_${now}_${fnv1aHex(`${targetSource.id}|${source.id}|${item.id}`)}`,
        schemaVersion: 1,
        createdAt: now,
        reason: "replace-imported-source",
        replacedSource: { ...targetSource },
        replacedBookmarks: targetBookmarks.map((b) => ({
          ...b,
          folderPath: [...b.folderPath],
        })),
        replacementSourceId: source.id,
        replacementSourceName: source.name,
        addedCount: preview.addedCount,
        removedCount: preview.removedCount,
        updatedCount: preview.updatedCount,
        unchangedCount: preview.unchangedCount,
      };

      try {
        await saveImportRecoveryPoint(recoveryPoint);
      } catch (err) {
        reportItems.push({
          id: item.id,
          fileName: item.fileName,
          filePath: item.filePath,
          status: "failed",
          detail: "error",
          errorCode: "recoveryFailed",
          errorMessage: err instanceof Error ? err.message : undefined,
        });
        continue;
      }

      try {
        await saveImportedSource(source, bookmarks);
      } catch (err) {
        reportItems.push({
          id: item.id,
          fileName: item.fileName,
          filePath: item.filePath,
          status: "failed",
          detail: "error",
          errorMessage: err instanceof Error ? err.message : undefined,
        });
        continue;
      }

      workingSources = workingSources.map((s) =>
        s.id === targetSource.id ? source : s,
      );
      workingRaw = [
        ...workingRaw.filter((b) => b.sourceId !== targetSource.id),
        ...bookmarks,
      ];
      if (nextSourceFilter === targetSource.id) {
        nextSourceFilter = source.id;
      }
      mergeParsedTags();
      createdRecoveryPoints.push(recoveryPoint);
      summaries.push(parsed.summary);
      touchedSources = true;

      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "success",
        detail: "replaced",
        sourceId: source.id,
        sourceName: source.name,
        bookmarkCount: bookmarks.length,
        diff: {
          addedCount: preview.addedCount,
          removedCount: preview.removedCount,
          updatedCount: preview.updatedCount,
          unchangedCount: preview.unchangedCount,
        },
        recoveryPointId: recoveryPoint.id,
      });
      continue;
    }

    // Default path: "import" (brand new) or "keep-separate" (independent source for same-name conflict)
    const existingIds = new Set(workingSources.map((s) => s.id));
    const { source, bookmarks } = materializeIndependentSource(
      item,
      existingIds,
    );

    try {
      await saveImportedSource(source, bookmarks);
    } catch (err) {
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "failed",
        detail: "error",
        errorMessage: err instanceof Error ? err.message : undefined,
      });
      continue;
    }

    workingSources = [...workingSources, source];
    workingRaw = [...workingRaw, ...bookmarks];
    mergeParsedTags();
    summaries.push(parsed.summary);
    touchedSources = true;

    reportItems.push({
      id: item.id,
      fileName: item.fileName,
      filePath: item.filePath,
      status: "success",
      detail: item.kind === "name-conflict" ? "kept-separate" : "imported",
      sourceId: source.id,
      sourceName: source.name,
      bookmarkCount: bookmarks.length,
    });
  }

  const report = buildImportBatchReport(reportItems);
  const shouldOpenOverlay =
    report.skippedCount > 0 ||
    report.failedCount > 0 ||
    report.recoveryPointIds.length > 0;

  batch(() => {
    if (userDataDirty) {
      _userData.set(workingUserData);
    }
    if (touchedSources) {
      _sources.set(workingSources);
      _rawBookmarks.set(workingRaw);
      _lastSyncedAt.set(Date.now());
      _syncStatus.set("ready");
      if (plan.mode === "import") {
        _activePage.set("library");
        _activeView.set("all");
        setSourceFilter(null);
        _selectedId.set(null);
      } else {
        setSourceFilter(nextSourceFilter);
      }
    }
    if (createdRecoveryPoints.length > 0) {
      _importRecoveryPoints.update((prev) =>
        [...createdRecoveryPoints.reverse(), ...prev].slice(0, 20),
      );
    }
    _lastImportReport.set(report);
    _importReportOpen.set(shouldOpenOverlay);
  });

  if (userDataDirty) {
    schedulePersist();
  }

  // Emit clear, situation-specific toast feedback
  if (
    report.items.length === 1 &&
    report.items[0]?.detail === "exact-duplicate"
  ) {
    const dup = report.items[0];
    showToast(
      t("importReport.duplicateToast", {
        file: dup.fileName,
        source: dup.sourceName ?? dup.fileName,
      }),
    );
  } else if (report.items.length > 1) {
    showToast(
      t("importReport.batchToast", {
        success: report.successCount,
        skipped: report.skippedCount,
        failed: report.failedCount,
      }),
    );
  } else if (
    report.items.length === 1 &&
    report.items[0]?.detail === "replaced" &&
    report.items[0].diff
  ) {
    const rep = report.items[0];
    showToast(
      t("importReport.replacedToast", {
        source: rep.sourceName ?? rep.fileName,
        added: rep.diff!.addedCount,
        removed: rep.diff!.removedCount,
      }),
    );
  } else if (
    report.items.length === 1 &&
    report.items[0]?.detail === "kept-separate"
  ) {
    const kept = report.items[0];
    showToast(
      t("importReport.keptSeparateToast", {
        source: kept.sourceName ?? kept.fileName,
        count: kept.bookmarkCount ?? 0,
      }),
    );
  } else if (report.items.length === 1 && report.items[0]?.status === "failed") {
    const failed = report.items[0];
    showToast(
      failed.errorCode === "invalidBackup"
        ? t("importFile.invalidBackup")
        : failed.errorCode === "tooLarge"
          ? t("toast.tooLarge")
          : failed.errorCode === "noBookmarks"
            ? t("importFile.noBookmarks")
            : failed.errorMessage || t("toast.parseFailed"),
    );
  } else if (touchedSources) {
    showToast(t("toast.imported", { summary: summaries.join(" · ") }));
  } else if (restoredMetaCount > 0) {
    showToast(t("toast.restored", { count: restoredMetaCount }));
  }

  return report;
}

export async function confirmPendingImport(): Promise<ImportBatchReport | null> {
  const plan = untracked(() => _pendingImportPlan());
  if (!plan) return null;
  _pendingImportPlan.set(null);
  return await executeImportPlan(plan);
}

/**
 * Restores an imported source from a pre-replacement recovery point snapshot.
 */
export async function restoreRecoveryPoint(pointId: string): Promise<boolean> {
  const point = untracked(() =>
    _importRecoveryPoints().find((p) => p.id === pointId),
  );
  if (!point) return false;

  const restoredSource: Source = {
    ...point.replacedSource,
    origin: "imported",
  };
  await saveImportedSource(restoredSource, point.replacedBookmarks);
  await removeImportRecoveryPoint(point.id);

  batch(() => {
    _sources.update((prev) => {
      const withoutIds = new Set(
        [point.replacementSourceId, restoredSource.id].filter(Boolean),
      );
      return [...prev.filter((s) => !withoutIds.has(s.id)), restoredSource];
    });
    _rawBookmarks.update((prev) => {
      const withoutIds = new Set(
        [point.replacementSourceId, restoredSource.id].filter(Boolean),
      );
      return [
        ...prev.filter((b) => !withoutIds.has(b.sourceId)),
        ...point.replacedBookmarks,
      ];
    });
    _importRecoveryPoints.update((prev) =>
      prev.filter((p) => p.id !== point.id),
    );
    _lastSyncedAt.set(Date.now());
  });

  showToast(
    t("importReport.restoredSnapshotToast", {
      source: restoredSource.name,
      count: point.replacedBookmarks.length,
    }),
  );
  return true;
}

export async function deleteRecoveryPoint(pointId: string): Promise<void> {
  await removeImportRecoveryPoint(pointId);
  _importRecoveryPoints.update((prev) => prev.filter((p) => p.id !== pointId));
}

/**
 * Core import entry point: analyzes incoming entries against existing sources.
 * Opens the conflict/replace preview dialog when a same-name conflict or explicit update
 * requires user decision; otherwise executes immediately and produces a per-file report.
 */
export async function importFileEntries(
  entries: readonly ImportEntryInput[],
  options?: {
    mode?: "import" | "update-source";
    updateTargetSourceId?: string;
  },
): Promise<number> {
  if (entries.length === 0) return 0;

  const plan = planImportEntries(
    entries,
    untracked(() => _sources()),
    untracked(() => _rawBookmarks()),
    {
      normalizeOpts: untracked(() => _normalizeOptions()),
      mode: options?.mode ?? "import",
      updateTargetSourceId: options?.updateTargetSourceId,
    },
  );

  if (plan.hasConflicts) {
    batch(() => {
      _importReportOpen.set(false);
      _pendingImportPlan.set(plan);
    });
    return 0;
  }

  const report = await executeImportPlan(plan);
  return report.totalImportedBookmarks;
}

/**
 * Opens the native file picker so users can pick Chrome `Bookmarks`, exported `.html`, or JSON backup files.
 */
export async function pickAndImportFiles(): Promise<number> {
  try {
    const picked = await Picker.pickFiles({ multiple: true });
    if (!picked || picked.length === 0) return 0;

    const entries: ImportEntryInput[] = [];
    for (const item of picked) {
      const relativePath = item.relativePath?.trim() || undefined;
      if (item.status === "read" && item.file) {
        try {
          const content = await item.file.text();
          entries.push({ name: item.name, content, relativePath });
        } catch (err) {
          entries.push({
            name: item.name,
            relativePath,
            readErrorCode: "unreadable",
            readError: err instanceof Error ? err.message : undefined,
          });
        }
      } else {
        entries.push({
          name: item.name,
          relativePath,
          readErrorCode: item.status === "tooLarge" ? "tooLarge" : "unreadable",
        });
      }
    }
    return await importFileEntries(entries);
  } catch (err) {
    showToast(
      t("toast.pickerFailed", { error: err instanceof Error ? err.message : t("toast.pickerDenied") }),
    );
    return 0;
  }
}

/**
 * Lets the user pick an updated file for an existing imported source, previewing +/- counts
 * and creating a recovery point before replacing (or skipping if content is identical).
 */
export async function pickAndUpdateImportedSource(
  targetSourceId: string,
): Promise<number> {
  try {
    const picked = await Picker.pickFiles({ multiple: false });
    if (!picked || picked.length === 0) return 0;

    const item = picked[0]!;
    const relativePath = item.relativePath?.trim() || undefined;
    let entry: ImportEntryInput;
    if (item.status === "read" && item.file) {
      try {
        const content = await item.file.text();
        entry = { name: item.name, content, relativePath };
      } catch (err) {
        entry = {
          name: item.name,
          relativePath,
          readErrorCode: "unreadable",
          readError: err instanceof Error ? err.message : undefined,
        };
      }
    } else {
      entry = {
        name: item.name,
        relativePath,
        readErrorCode: item.status === "tooLarge" ? "tooLarge" : "unreadable",
      };
    }

    return await importFileEntries([entry], {
      mode: "update-source",
      updateTargetSourceId: targetSourceId,
    });
  } catch (err) {
    showToast(
      t("toast.pickerFailed", { error: err instanceof Error ? err.message : t("toast.pickerDenied") }),
    );
    return 0;
  }
}

/**
 * Handles drag-and-drop of local Chrome `Bookmarks`, Netscape `.html`, or JSON backup files onto the app window.
 */
export async function importDroppedFiles(payload: {
  uris: string[];
  files: { file: File | null; name: string; status: string; relativePath?: string }[];
}): Promise<number> {
  _isDragOver.set(false);
  const entries: ImportEntryInput[] = [];

  for (const uri of payload.uris) {
    const filePath = uri.startsWith("file:") ? fileURLToPath(uri) : uri;
    const name = filePath.split(/[\\/]/).pop() || "Bookmarks";
    try {
      const content = await fs.readFile(filePath, "utf8");
      entries.push({ name, content, path: filePath });
    } catch (err) {
      entries.push({
        name,
        path: filePath,
        readErrorCode: "unreadable",
        readError: err instanceof Error ? err.message : undefined,
      });
    }
  }

  for (const item of payload.files) {
    const relativePath = item.relativePath?.trim() || undefined;
    if (item.status === "read" && item.file) {
      try {
        const content = await item.file.text();
        entries.push({ name: item.name, content, relativePath });
      } catch (err) {
        entries.push({
          name: item.name,
          relativePath,
          readErrorCode: "unreadable",
          readError: err instanceof Error ? err.message : undefined,
        });
      }
    } else {
      entries.push({
        name: item.name,
        relativePath,
        readErrorCode: item.status === "tooLarge" ? "tooLarge" : "unreadable",
      });
    }
  }

  if (entries.length === 0) {
    showToast(t("toast.drop"));
    return 0;
  }
  return await importFileEntries(entries);
}

/**
 * Removes an extension-synced or manually imported source from disk and the current library.
 */
export async function removeSavedSource(sourceId: string): Promise<void> {
  const src = untracked(() => sourceById(sourceId));
  if (!src) return;

  if (src.origin === "extension") {
    await removeInjectedAccount(sourceId);
    _lastInjectedSignature = await readInjectedSignature();
  } else if (src.origin === "imported") {
    await removeImportedSource(sourceId);
  } else {
    toggleSource(sourceId);
    showToast(t("toast.disabled"));
    return;
  }

  batch(() => {
    _sources.update((prev) => prev.filter((s) => s.id !== sourceId));
    _rawBookmarks.update((prev) => prev.filter((b) => b.sourceId !== sourceId));
    if (_sourceFilter() === sourceId) setSourceFilter(null);
  });
  showToast(t("toast.removed", { source: src.account ?? src.name }));
}

// Use the selected profile for library actions. Quick Search stays global.
export function preferredSourceId(item: LibraryItem, filter = sourceFilter()): string | undefined {
  if (filter && item.occurrences.some((occ) => occ.sourceId === filter)) return filter;
  return [...item.occurrences].sort(
    (a, b) => (b.dateLastUsed ?? b.dateAdded) - (a.dateLastUsed ?? a.dateAdded),
  )[0]?.sourceId;
}

export async function openItem(id: string, sourceId?: string): Promise<void> {
  const item = _items().find((i) => i.id === id);
  if (!item) return;

  const targetSourceId = sourceId ?? preferredSourceId(item);

  const src = targetSourceId ? sourceById(targetSourceId) : undefined;
  _recentOpenedIds.update((prev) => [id, ...prev.filter((x) => x !== id)].slice(0, 12));

  const res = await openInSource(src, item.url);
  if (res.method === "profile" && src) {
    showToast(t("toast.opened", { browser: formatSourceLabel(src.id), title: item.title }));
  } else {
    showToast(t("toast.defaultOpened", { title: item.title }));
  }
}

export async function copyLink(
  id: string,
  format: "url" | "markdown" = "url",
): Promise<void> {
  const item = _items().find((i) => i.id === id);
  if (!item) return;

  const payload =
    format === "markdown" ? `[${item.title}](${item.url})` : item.url;
  try {
    await Clipboard.writeText(payload);
    showToast(format === "markdown" ? t("toast.markdown") : t("toast.copied"));
  } catch {
    showToast(t("toast.clipboard"));
  }
}

export async function exportHtml(): Promise<void> {
  const currentItems = _items();
  if (currentItems.length === 0) {
    showToast(t("toast.empty"));
    return;
  }
  try {
    const html = toNetscapeHtml(currentItems);
    const outPath = await writeExportFile(html);
    if (outPath) {
      showToast(t("toast.exported", { count: currentItems.length }));
      try {
        await revealPath(outPath);
      } catch {
        // Ignore if revealPath is unavailable headless
      }
    } else {
      showToast(t("toast.writeFailed"));
    }
  } catch {
    showToast(t("toast.htmlFailed"));
  }
}

export async function exportBackup(): Promise<void> {
  try {
    const json = exportBackupJson({
      sources: untracked(() => _sources()),
      userData: untracked(() => _userData()),
      rules: [...DEFAULT_AUTO_TAG_RULES],
    });
    const outPath = await writeBackupFile(json);
    if (outPath) {
      showToast(t("toast.json"));
      try {
        await revealPath(outPath);
      } catch {
        // Ignore if revealPath is unavailable headless
      }
    } else {
      showToast(t("toast.backupFailed"));
    }
  } catch {
    showToast(t("toast.jsonFailed"));
  }
}

export function runAutoTagRules(): number {
  const res = applyRulesToLibrary(
    untracked(() => _items()),
    DEFAULT_AUTO_TAG_RULES,
    untracked(() => _userData()),
    untracked(() => _sources()),
  );
  if (res.tagsAdded > 0) {
    _userData.set(res.userData);
    schedulePersist();
    showToast(t("toast.tagged", { count: res.taggedCount, tags: res.tagsAdded }));
  } else {
    showToast(t("toast.complete"));
  }
  return res.tagsAdded;
}

export function mergeDuplicateTitles(
  choices?: Record<string, string>,
): number {
  const groups = untracked(() => _duplicateGroups());
  if (groups.length === 0) return 0;
  const current = untracked(() => _userData());
  const plan = buildMergePlan(groups, choices, current);
  if (plan.mergedCount > 0) {
    _userData.set(applyMergePlan(current, plan));
    schedulePersist();
    showToast(t("toast.duplicates", { count: plan.mergedCount }));
  }
  return plan.mergedCount;
}

export function setOrganizeOption<K extends keyof OrganizeOptions>(
  key: K,
  value: OrganizeOptions[K],
): void {
  _organizeOptions.update((prev) => ({ ...prev, [key]: value }));
}

export function setDuplicateTitleChoice(itemId: string, title: string): void {
  _duplicateChoices.update((prev) => ({ ...prev, [itemId]: title }));
}

/**
 * Executes the current one-click automated organization plan:
 * automatically writes a safety JSON backup snapshot first, applies all enabled
 * optimizations (auto-tagging, duplicate title merging, title cleanup, stale triage),
 * and stores a complete rollback plan for one-click undo.
 */
export async function runAutoOrganize(): Promise<OrganizeSummary> {
  const plan = untracked(() => _organizePlan());
  const summary = plan.summary;

  if (summary.totalAffectedItems === 0) {
    showToast(t("toast.clean"));
    return summary;
  }

  let backupPath: string | null = null;
  try {
    const backupJson = exportBackupJson({
      sources: untracked(() => _sources()),
      userData: untracked(() => _userData()),
      rules: [...DEFAULT_AUTO_TAG_RULES],
    });
    backupPath = await writeBackupFile(backupJson);
  } catch {
    // Non-fatal in headless tests or restricted environments
  }

  const nextData = applyOrganizePlan(untracked(() => _userData()), plan);
  batch(() => {
    _userData.set(nextData);
    _lastOrganizePlan.set(plan);
    _lastAiPlan.set(null);
    _lastUndoKind.set("rule");
    _lastOrganizeReport.set({
      summary,
      appliedAt: Date.now(),
      backupPath,
      mode: "rule",
    });
    _duplicateChoices.set({});
  });
  schedulePersist();

  const parts: string[] = [];
  if (summary.tagsAddedCount > 0) parts.push(t("toast.tags", { count: summary.tagsAddedCount }));
  if (summary.duplicateMergeCount > 0)
    parts.push(t("toast.groups", { count: summary.duplicateMergeCount }));
  if (summary.titleCleanCount > 0)
    parts.push(t("toast.titles", { count: summary.titleCleanCount }));
  if (summary.staleCount > 0) parts.push(t("toast.archived", { count: summary.staleCount }));

  showToast(
    t("toast.organized", { count: summary.totalAffectedItems, details: parts.join(" · ") }),
  );
  return summary;
}

function schedulePersistProviders(): void {
  if (_persistProvidersTimer !== undefined) {
    clearTimeout(_persistProvidersTimer);
  }
  _persistProvidersTimer = setTimeout(() => {
    _persistProvidersTimer = undefined;
    void saveProviderInstances(untracked(() => _aiProviderInstances()));
  }, 200) as unknown as number;
}

/**
 * Probes all configured AI provider instances (or a single specified instance) in parallel.
 */
let currentProbe: Promise<void> | null = null;

function invalidateProvider(id: string): void {
  _aiProviderStatuses.update((prev) => {
    const next = { ...prev };
    delete next[id];
    return next;
  });
}

export async function refreshAiProviders(
  onlyInstanceId?: string,
): Promise<Record<string, AiProviderProbeStatus>> {
  // Do not drop a login refresh or a newly added account while another probe runs.
  while (currentProbe) await currentProbe;
  const all = untracked(() => _aiProviderInstances());
  const targets = all.filter((i) => !onlyInstanceId || i.id === onlyInstanceId);
  if (!targets.length) return untracked(() => _aiProviderStatuses());

  _aiProbing.set(true);
  currentProbe = (async () => {
    const valid = targets.filter((i) => !googleConfigIssue(i, all));
    const probed = valid.length ? await probeAiProviderInstances(valid) : {};
    const now = Date.now();
    const latest = untracked(() => _aiProviderInstances());
    const updates: Record<string, AiProviderProbeStatus> = {};
    for (const inst of targets) {
      const live = latest.find((i) => i.id === inst.id);
      if (!live || live.configDir !== inst.configDir || live.binaryPath !== inst.binaryPath ||
          live.enabled !== inst.enabled || live.kind !== inst.kind) continue;
      const hint = googleConfigIssue(live, latest);
      if (hint) {
        updates[inst.id] = { instanceId: inst.id, kind: inst.kind, installed: false,
          ready: false, authStatus: "check_failed", checkedAt: now,
          get hint() { return googleConfigIssue(live, latest); } };
      } else if (probed[inst.id]) {
        updates[inst.id] = probed[inst.id]!;
      }
    }
    batch(() => {
      _aiProviderStatuses.update((prev) => ({ ...prev, ...updates }));
      _aiProvidersCheckedAt.set(now);
      const selected = untracked(() => _aiProviderChoice());
      if (updates[selected]?.kind === "google" && updates[selected]?.ready) _aiError.set(null);
    });
  })();
  try {
    await currentProbe;
    return untracked(() => _aiProviderStatuses());
  } finally {
    currentProbe = null;
    _aiProbing.set(false);
  }
}

export async function loginGoogleProvider(id: string): Promise<void> {
  const all = untracked(() => _aiProviderInstances());
  const inst = all.find((i) => i.id === id);
  const path = untracked(() => _aiProviderStatuses())[id]?.path;
  if (!inst?.enabled || !path || googleConfigIssue(inst, all)) {
    showToast(t("toast.checkDir"));
    return;
  }
  showToast(await launchGoogleLogin(inst, path)
    ? t("toast.signIn")
    : t("toast.terminal"));
}

export function toggleAiProviderEnabled(id: string, enabled: boolean): void {
  batch(() => {
    _aiProviderInstances.update((list) =>
      list.map((inst) => (inst.id === id ? { ...inst, enabled } : inst)),
    );
    invalidateProvider(id);
    if (!enabled && untracked(() => _aiProviderChoice()) === id) {
      _aiProviderChoice.set("auto");
    }
  });
  schedulePersistProviders();
  if (enabled) {
    void refreshAiProviders(id);
  }
}

export function updateAiProviderInstance(
  id: string,
  patch: Partial<AiProviderInstance>,
): void {
  if ("binaryPath" in patch || "configDir" in patch) invalidateProvider(id);
  _aiProviderInstances.update((list) =>
    list.map((inst) => (inst.id === id ? { ...inst, ...patch, id } : inst)),
  );
  schedulePersistProviders();
}

export function addAiProviderInstance(
  kind: AiProviderKind,
  customName?: string,
): AiProviderInstance {
  const existing = untracked(() => _aiProviderInstances());
  const created = createProviderInstance(kind, existing, customName);
  batch(() => {
    _aiProviderInstances.set([...existing, created]);
    _selectedProviderId.set(created.id);
  });
  schedulePersistProviders();
  showToast(t("toast.providerAdded", { name: created.displayName }));
  void refreshAiProviders(created.id);
  return created;
}

export function removeAiProviderInstance(id: string): boolean {
  const existing = untracked(() => _aiProviderInstances());
  if (existing.length <= 1) {
    showToast(t("toast.lastProvider"));
    return false;
  }
  const target = existing.find((i) => i.id === id);
  if (!target) return false;
  const remaining = existing.filter((i) => i.id !== id);
  batch(() => {
    _aiProviderInstances.set(remaining);
    _aiProviderStatuses.update((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (untracked(() => _selectedProviderId()) === id) {
      _selectedProviderId.set(remaining[0]!.id);
    }
    if (untracked(() => _aiProviderChoice()) === id) {
      _aiProviderChoice.set("auto");
    }
  });
  schedulePersistProviders();
  showToast(t("toast.providerRemoved", { name: target.displayName }));
  return true;
}

export function resetAiProviderInstance(id: string): void {
  const target = untracked(() => _aiProviderInstances()).find((i) => i.id === id);
  if (!target) return;
  const meta = AI_PROVIDER_KIND_META[target.kind];
  invalidateProvider(id);
  _aiProviderInstances.update((list) =>
    list.map((inst) =>
      inst.id === id
        ? {
            id: inst.id,
            kind: inst.kind,
            displayName: inst.builtIn ? meta.defaultName : inst.displayName,
            enabled: inst.enabled,
            builtIn: inst.builtIn,
            ...(inst.kind === "google" && !inst.builtIn
              ? { configDir: `~/.zbin-chrom/accounts/${inst.id}-${Date.now()}` }
              : {}),
            ...(inst.kind === "openai-compatible"
              ? {
                  apiBaseUrl: "http://127.0.0.1:11434/v1",
                  defaultModel: "qwen2.5:7b",
                }
              : {}),
          }
        : inst,
    ),
  );
  schedulePersistProviders();
  showToast(t("toast.reset", { name: target.displayName }));
  void refreshAiProviders(id);
}

export async function copyProviderLoginCommand(command: string): Promise<void> {
  try {
    await Clipboard.writeText(command);
    showToast(t("toast.commandCopied"));
  } catch {
    showToast(t("toast.commandFailed"));
  }
}

/**
 * Starts the local AI natural-language organization workflow across configured enabled provider instances.
 */
export async function startAiOrganize(): Promise<void> {
  if (untracked(() => _aiRunning())) return;

  const targetItems = untracked(() => _aiTargetItems());
  if (targetItems.length === 0) {
    showToast(t("toast.noItems"));
    return;
  }

  const all = untracked(() => _aiProviderInstances());
  const choice = untracked(() => _aiProviderChoice());
  const statuses = untracked(() => _aiProviderStatuses());
  const orderedInstances = resolveExecutionOrder(all, statuses, choice).filter((inst) => {
    if (inst.kind !== "google") return true;
    const status = statuses[inst.id];
    return !googleConfigIssue(inst, all) && (status?.ready || status?.authStatus === "configured");
  });
  if (!orderedInstances.length && all.some((i) => i.kind === "google" && i.enabled)) {
    _aiError.set(statuses[choice]?.hint || "worker.signIn");
    return;
  }
  if (orderedInstances.length === 0) {
    showToast(t("toast.enable"));
    return;
  }

  batch(() => {
    _aiRunning.set(true);
    _aiError.set(null);
    _aiPendingPlan.set(null);
    _aiProgress.set({
      phase: untracked(() => _aiFetchSiteInfo()) ? "fetching" : "analyzing",
      get message() { return t("toast.preparing", { name: orderedInstances[0]!.displayName }); },
      done: 0,
      total: targetItems.length,
    });
  });

  const handle = startAiBookmarkOrganize({
    items: targetItems,
    currentUserData: untracked(() => _userData()),
    instruction: untracked(aiInstruction),
    instances: orderedInstances,
    fetchSiteInfo: untracked(() => _aiFetchSiteInfo()),
    onProgress: (p) => _aiProgress.set(p),
    onGoogleAuthError: (id, hint) => {
      const original = orderedInstances.find((i) => i.id === id);
      const live = untracked(() => _aiProviderInstances()).find((i) => i.id === id);
      if (!live?.enabled || live.binaryPath !== original?.binaryPath || live.configDir !== original?.configDir) return;
      _aiProviderStatuses.update((prev) => ({
        ...prev,
        [id]: { ...prev[id], instanceId: id, kind: "google", installed: true, ready: false,
          identity: undefined, authMethodLabel: undefined, authStatus: "unauthenticated", hint, checkedAt: Date.now() },
      }));
    },
    onPartialPlan: (partial) => _aiPendingPlan.set(partial),
  });
  _activeAiHandle = handle;

  try {
    const plan = await handle.promise;
    batch(() => {
      _aiPendingPlan.set(plan);
      _aiRunning.set(false);
      _aiError.set(null);
    });
    const provName =
      plan.providerDisplayName ||
      (plan.providerUsed === "google"
        ? "Google (Gemini)"
        : plan.providerUsed === "claude"
          ? "Claude"
          : "Codex (OpenAI)");
    const secStr =
      plan.elapsedMs > 0 ? ` · ${(plan.elapsedMs / 1000).toFixed(1)}s` : "";
    showToast(
      t("toast.preview", { name: provName, count: plan.items.length, time: secStr }),
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    batch(() => {
      _aiRunning.set(false);
      _aiProgress.set(null);
      if (msg !== "worker.cancelled") {
        _aiError.set(err instanceof AiRunError ? err : msg);
      }
    });
    showToast(providerText(msg));
  } finally {
    if (_activeAiHandle === handle) {
      _activeAiHandle = null;
    }
  }
}

export function cancelAiOrganize(): void {
  if (_activeAiHandle) {
    _activeAiHandle.cancel();
    _activeAiHandle = null;
  }
  batch(() => {
    _aiRunning.set(false);
    _aiProgress.set(null);
  });
}

export function discardPendingAiPlan(): void {
  _aiPendingPlan.set(null);
  _aiProgress.set(null);
}

/**
 * Applies the generated AI organization preview plan with automatic safety JSON backup & full undo support.
 */
export async function applyPendingAiPlan(): Promise<boolean> {
  const plan = untracked(() => _aiPendingPlan());
  if (!plan || plan.items.length === 0) return false;

  let backupPath: string | null = null;
  try {
    const backupJson = exportBackupJson({
      sources: untracked(() => _sources()),
      userData: untracked(() => _userData()),
      rules: [...DEFAULT_AUTO_TAG_RULES],
    });
    backupPath = await writeBackupFile(backupJson);
  } catch {
    // Non-fatal
  }

  const nextData = applyAiOrganizePlan(untracked(() => _userData()), plan);
  const tagsAddedCount = plan.items.reduce(
    (acc, item) => acc + item.addedTags.length,
    0,
  );
  const titleCleanCount = plan.items.filter(
    (item) => item.afterTitle !== item.beforeTitle,
  ).length;
  const provLabel =
    plan.providerDisplayName ||
    (plan.providerUsed === "google"
      ? t("toast.googleName")
      : plan.providerUsed === "claude"
        ? t("toast.claudeName")
        : t("toast.codexName"));

  batch(() => {
    _userData.set(nextData);
    if (plan.deadCanonicalUrls.length > 0) {
      _healthMap.update((prev) => {
        const next = { ...prev };
        for (const canon of plan.deadCanonicalUrls) {
          next[canon] = "dead";
        }
        return next;
      });
    }
    _lastAiPlan.set(plan);
    _lastOrganizePlan.set(null);
    _lastUndoKind.set("ai");
    _aiPendingPlan.set(null);
    _aiProgress.set(null);
    _lastOrganizeReport.set({
      summary: {
        totalAffectedItems: plan.items.length,
        autoTagCount: plan.items.length,
        tagsAddedCount,
        duplicateMergeCount: 0,
        titleCleanCount,
        staleCount: plan.deadCanonicalUrls.length,
        healthBefore: 0,
        healthAfter: 100,
      },
      appliedAt: Date.now(),
      backupPath,
      mode: "ai",
      providerLabel: provLabel,
    });
  });
  schedulePersist();

  showToast(
    t("toast.applied", { name: provLabel, count: plan.items.length }),
  );
  return true;
}

/**
 * Reverts the most recent one-click organization (either rule-based or AI-generated) back to its exact prior state.
 */
export function undoLastOrganize(): boolean {
  const kind = untracked(() => _lastUndoKind());
  if (!kind) return false;

  if (kind === "ai") {
    const plan = untracked(() => _lastAiPlan());
    if (!plan) return false;
    const restored = revertAiOrganizePlan(untracked(() => _userData()), plan);
    batch(() => {
      _userData.set(restored);
      _lastAiPlan.set(null);
      _lastUndoKind.set(null);
      _lastOrganizeReport.set(null);
    });
    schedulePersist();
    showToast(t("toast.undoAI"));
    return true;
  }

  const plan = untracked(() => _lastOrganizePlan());
  if (!plan) return false;

  const restored = revertOrganizePlan(untracked(() => _userData()), plan);
  batch(() => {
    _userData.set(restored);
    _lastOrganizePlan.set(null);
    _lastUndoKind.set(null);
    _lastOrganizeReport.set(null);
  });
  schedulePersist();
  showToast(t("toast.undo"));
  return true;
}

export function importNetscapeHtml(
  html: string,
  sourceName: string = t("toast.defaultSource"),
): number {
  const normalized = normalizeImportContent(html);
  const contentHash = sha256Hex(normalized);
  const sourceId = `imported:html-${contentHash.slice(0, 16)}`;
  const parsed = parseNetscapeHtml(
    normalized,
    sourceId,
    untracked(() => _normalizeOptions()),
  );
  if (parsed.bookmarks.length === 0) {
    showToast(t("toast.noHtml"));
    return 0;
  }

  const now = Date.now();
  const newSource: Source = {
    id: sourceId,
    browser: "chrome",
    profileDir: sourceName,
    name: sourceName,
    origin: "imported",
    bookmarksPath: `imported://${sourceName}`,
    enabled: true,
    lastSyncedAt: now,
    contentHash,
    importFileName: sourceName,
  };

  batch(() => {
    _sources.update((prev) => [
      ...prev.filter((s) => s.id !== sourceId),
      newSource,
    ]);
    _rawBookmarks.update((prev) => [
      ...prev.filter((b) => b.sourceId !== sourceId),
      ...parsed.bookmarks,
    ]);
    if (Object.keys(parsed.tagsByCanonicalUrl).length > 0) {
      _userData.update((prev) => {
        const next: UserData = { ...prev };
        for (const [canon, tags] of Object.entries(parsed.tagsByCanonicalUrl)) {
          const id = fnv1aHex(canon);
          const existing = next[id] ?? {};
          next[id] = {
            ...existing,
            tags: Array.from(new Set([...(existing.tags ?? []), ...tags])),
          };
        }
        return next;
      });
    }
  });
  schedulePersist();
  showToast(t("toast.html", { count: parsed.bookmarks.length, source: sourceName }));
  return parsed.bookmarks.length;
}
