import fs from "fs/promises";
import { batch, Clipboard, computed, openUrl, Picker, signal, untracked } from "nsh";
import { openPath, revealPath, Window } from "nsh/desktop";
import { setLocale } from "nsh/i18n";
import { fileURLToPath } from "url";
import {
  BRIDGE_PORT,
  loadImportedSources,
  loadInjectedAccounts,
  readInjectedSignature,
  removeImportedSource,
  removeInjectedAccount,
  saveImportedSource,
  startLocalBridge,
  stopLocalBridge,
} from "./core/account-bridge";
import {
  applyAiOrganizePlan,
  DEFAULT_AI_INSTRUCTION,
  revertAiOrganizePlan,
  type AiOrganizePlan,
  type AiOrganizeScope,
  type AiProviderChoice,
} from "./core/ai-organize";
import {
  AI_PROVIDER_KIND_META,
  createDefaultProviderInstances,
  createProviderInstance,
  resolveExecutionOrder,
  type AiProviderInstance,
  type AiProviderKind,
  type AiProviderProbeStatus,
} from "./core/ai-providers";
import {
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
import { fnv1aHex } from "./core/hash";
import { parseNetscapeHtml } from "./core/html-importer";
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
import { loadDemoDataset } from "./core/sample-data";
import { createIndex, search } from "./core/search";
import { detectAndImportFile } from "./core/smart-import";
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
const _activePage = signal<AppPage>("library");
const _sortBy = signal<SortField>("dateAdded");
const _tagTreeSort = signal<TagTreeSortMode>("count");
const _selectedId = signal<string | null>(null);
const _mainOpen = signal<boolean>(true);
const _quickOpen = signal<boolean>(false);
const _syncStatus = signal<SyncStatus>("idle");
const _lastSyncedAt = signal<number | null>(null);
const _isDemoMode = signal<boolean>(false);
const _discoveryErrors = signal<DiscoveryError[]>([]);
const _toast = signal<string | null>(null);
const _recentOpenedIds = signal<string[]>([]);
const _syncIntervalSec = signal<number>(60);
const _normalizeOptions = signal<NormalizeOptions>({
  ...DEFAULT_NORMALIZE_OPTIONS,
});
const _searchFocusTick = signal<number>(0);
const _locale = signal<"zh-CN" | "en">("zh-CN");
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
const _aiInstruction = signal<string>(DEFAULT_AI_INSTRUCTION);
const _aiFetchSiteInfo = signal<boolean>(true);
const _aiScope = signal<AiOrganizeScope>("all");
const _aiRunning = signal<boolean>(false);
const _aiProgress = signal<AiRunProgress | null>(null);
const _aiError = signal<string | null>(null);
const _aiPendingPlan = signal<AiOrganizePlan | null>(null);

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

export function openProviderSettings(): void {
  batch(() => {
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
}

export function aiInstruction(): string {
  return _aiInstruction();
}

export function setAiInstruction(text: string): void {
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
  return _aiError();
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

export function isDemoMode(): boolean {
  return _isDemoMode();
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
  return _locale();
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
  if (view.startsWith("source:")) {
    const sourceId = view.slice("source:".length);
    return item.occurrences.some((o) => o.sourceId === sourceId);
  }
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
  const filtered = rawHits.filter((h) =>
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
  _sources.update((list) =>
    list.map((s) => (s.id === sourceId ? { ...s, enabled: !s.enabled } : s)),
  );
}

export function toggleStar(id: string): void {
  const item = _items().find((i) => i.id === id);
  const next = !(item?.starred ?? false);
  updateItemMeta(id, (prev) => ({ ...prev, starred: next }));
  showToast(next ? "已加入星标收藏" : "已取消星标");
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
    showToast(`已从 ${touched} 条书签中移除标签 #${rawTag}`);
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
      ? `已将 #${oldTag} 合并至 #${res.normalizedNewTag}（更新 ${res.touched} 条书签）`
      : `已将 #${oldTag} 重命名为 #${res.normalizedNewTag}（更新 ${res.touched} 条书签）`,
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
    `已将一级目录「${oldPrimary}」更名为「${res.normalizedPrimary}」（更新 ${res.touched} 条书签）`,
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
  showToast("已从书签库中隐藏");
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
  _locale.set(next);
  try {
    setLocale(next);
  } catch {
    // Ignore when locale tag unsupported in test
  }
}

export function loadDemo(): void {
  const demo = loadDemoDataset();
  batch(() => {
    _isDemoMode.set(true);
    _sources.set(demo.sources);
    _rawBookmarks.set(demo.rawBookmarks);
    _userData.set({ ...demo.userData, ..._userData() });
    _healthMap.set(demo.healthByCanonicalUrl);
    _lastSyncedAt.set(1797673200000);
    _syncStatus.set("ready");
    _activePage.set("library");
    _selectedId.set(null);
  });
  showToast("已加载多浏览器演示书签库（5 个 Profile）");
}

export async function syncAll(options?: {
  forceReal?: boolean;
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

    if (untracked(() => _isDemoMode()) && !options?.forceReal) {
      _lastSyncedAt.set(Date.now());
      _syncStatus.set("ready");
      if (!options?.silent) showToast("演示数据已刷新");
      return;
    }

    const prevEnabled = new Map(
      untracked(() => _sources()).map((s) => [s.id, s.enabled]),
    );
    const [discovered, injected, imported] = await Promise.all([
      discoverSources(),
      loadInjectedAccounts(),
      loadImportedSources(),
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
      if (options?.forceReal) {
        _isDemoMode.set(false);
        _healthMap.set({});
      }
      _sources.set(mergedSources);
      _rawBookmarks.set(allRaw);
      _discoveryErrors.set(discovered.errors);
      _lastSyncedAt.set(now);
      _syncStatus.set("ready");
    });

    if (!options?.silent && mergedSources.length > 0) {
      const extPart =
        injectedSources.length > 0
          ? `（含 ${injectedSources.length} 个联网账号）`
          : "";
      showToast(
        `已同步 ${mergedSources.length} 个来源${extPart}，共 ${untracked(() => _items()).length} 条书签`,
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
      await syncAll({ forceReal: true });
      return;
    }
    if (!untracked(() => _isDemoMode())) {
      await syncAll({ forceReal: true, silent: true });
      return;
    }
  }

  // If user clicked "Open System Privacy Settings", auto-check whether local discovery unlocked
  if (_waitingForPermission && !untracked(() => _isDemoMode())) {
    const discovered = await discoverSources();
    if (discovered.sources.length > 0) {
      _waitingForPermission = false;
      await syncAll({ forceReal: true });
    }
  }
}

export async function pollSourceChanges(): Promise<void> {
  if (untracked(() => _isDemoMode() || _syncStatus() === "syncing")) return;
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
    showToast("生成同步插件文件夹失败，请检查应用数据目录权限");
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
      "已打开插件文件夹并复制 chrome://extensions，在浏览器粘贴回车后直接拖入文件夹即可！",
    );
  } else {
    showToast("当前环境暂无本地数据目录，无法生成插件文件夹");
  }
}

export async function copyExtensionsUrl(): Promise<void> {
  try {
    await Clipboard.writeText("chrome://extensions");
    showToast("已复制 chrome://extensions，在浏览器地址栏按 ⌘V 回车即可打开");
  } catch {
    showToast("复制失败：请手动在地址栏输入 chrome://extensions");
  }
}

export async function openSystemPrivacySettings(): Promise<void> {
  _waitingForPermission = true;
  try {
    await openUrl(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
    );
    showToast(
      "已打开「完全磁盘访问权限」，勾选「书签中枢」后返回将自动扫描全部浏览器",
    );
  } catch {
    showToast("请手动打开：系统设置 → 隐私与安全性 → 完全磁盘访问权限");
  }
}

async function applyImportedEntries(
  entries: { name: string; content: string }[],
): Promise<number> {
  let totalBookmarks = 0;
  let restoredMetaCount = 0;
  const summaries: string[] = [];
  const opts = untracked(() => _normalizeOptions());
  const addedSources: Source[] = [];
  const addedRaw: RawBookmark[] = [];
  let updatedUserData = untracked(() => _userData());
  let userDataDirty = false;

  for (const entry of entries) {
    try {
      const res = detectAndImportFile(entry.name, entry.content, opts);
      summaries.push(res.summary);

      if (res.kind === "json-backup" && res.userData) {
        updatedUserData = mergeUserData(updatedUserData, res.userData);
        restoredMetaCount += Object.keys(res.userData).length;
        userDataDirty = true;
        continue;
      }

      if (res.source && res.bookmarks.length > 0) {
        const persisted = { ...res.source, origin: "imported" as const };
        await saveImportedSource(persisted, res.bookmarks);
        addedSources.push(persisted);
        addedRaw.push(...res.bookmarks);
        totalBookmarks += res.bookmarks.length;

        if (Object.keys(res.tagsByCanonicalUrl).length > 0) {
          const nextData: UserData = { ...updatedUserData };
          for (const [canon, tags] of Object.entries(res.tagsByCanonicalUrl)) {
            const id = fnv1aHex(canon);
            const existing = nextData[id] ?? {};
            nextData[id] = {
              ...existing,
              tags: Array.from(new Set([...(existing.tags ?? []), ...tags])),
            };
          }
          updatedUserData = nextData;
          userDataDirty = true;
        }
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "导入文件解析失败");
    }
  }

  if (userDataDirty) {
    _userData.set(updatedUserData);
    schedulePersist();
  }

  if (addedSources.length > 0) {
    const addedIds = new Set(addedSources.map((s) => s.id));
    batch(() => {
      const wasDemo = _isDemoMode();
      _isDemoMode.set(false);
      if (wasDemo) {
        _healthMap.set({});
        _sources.set(addedSources);
        _rawBookmarks.set(addedRaw);
      } else {
        _sources.update((prev) => [
          ...prev.filter((s) => !addedIds.has(s.id)),
          ...addedSources,
        ]);
        _rawBookmarks.update((prev) => [
          ...prev.filter((b) => !addedIds.has(b.sourceId)),
          ...addedRaw,
        ]);
      }
      _lastSyncedAt.set(Date.now());
      _syncStatus.set("ready");
      _activePage.set("library");
      _activeView.set("all");
      _selectedId.set(null);
    });
    showToast(`✦ 导入成功：${summaries.join("、")}`);
  } else if (restoredMetaCount > 0) {
    showToast(`✦ 已从备份恢复 ${restoredMetaCount} 条标签与备注`);
  }

  return totalBookmarks;
}

/**
 * Opens the native file picker so beginners can pick Chrome `Bookmarks`, exported `.html`, or JSON backup files.
 */
export async function pickAndImportFiles(): Promise<number> {
  try {
    const picked = await Picker.pickFiles({ multiple: true });
    if (!picked || picked.length === 0) return 0;

    const entries: { name: string; content: string }[] = [];
    for (const item of picked) {
      if (item.status === "read" && item.file) {
        const content = await item.file.text();
        entries.push({ name: item.name, content });
      }
    }
    if (entries.length === 0) {
      showToast("所选文件过大或无法读取");
      return 0;
    }
    return await applyImportedEntries(entries);
  } catch (err) {
    showToast(
      `选择文件失败：${err instanceof Error ? err.message : "未授予文件选择权限"}`,
    );
    return 0;
  }
}

/**
 * Handles drag-and-drop of local Chrome `Bookmarks`, Netscape `.html`, or JSON backup files onto the app window.
 */
export async function importDroppedFiles(payload: {
  uris: string[];
  files: { file: File | null; name: string; status: string }[];
}): Promise<number> {
  _isDragOver.set(false);
  const entries: { name: string; content: string }[] = [];

  for (const uri of payload.uris) {
    try {
      const filePath = uri.startsWith("file:") ? fileURLToPath(uri) : uri;
      const content = await fs.readFile(filePath, "utf8");
      const name = filePath.split(/[\\/]/).pop() || "Bookmarks";
      entries.push({ name, content });
    } catch {
      // Skip unreadable dropped items (e.g. folders)
    }
  }

  for (const item of payload.files) {
    if (item.status === "read" && item.file) {
      try {
        const content = await item.file.text();
        entries.push({ name: item.name, content });
      } catch {
        // Skip unreadable
      }
    }
  }

  if (entries.length === 0) {
    showToast("请拖入 Chrome Bookmarks 文件、导出的 .html 书签或 JSON 备份文件");
    return 0;
  }
  return await applyImportedEntries(entries);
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
    showToast("本机浏览器来源已停用（可随时重新开启）");
    return;
  }

  batch(() => {
    _sources.update((prev) => prev.filter((s) => s.id !== sourceId));
    _rawBookmarks.update((prev) => prev.filter((b) => b.sourceId !== sourceId));
    if (_activeView() === `source:${sourceId}`) {
      _activeView.set("all");
    }
  });
  showToast(`已移除来源「${src.account ?? src.name}」`);
}

export async function openItem(id: string, sourceId?: string): Promise<void> {
  const item = _items().find((i) => i.id === id);
  if (!item) return;

  const targetSourceId =
    sourceId ??
    [...item.occurrences].sort(
      (a, b) => (b.dateLastUsed ?? b.dateAdded) - (a.dateLastUsed ?? a.dateAdded),
    )[0]?.sourceId;

  const src = targetSourceId ? sourceById(targetSourceId) : undefined;
  _recentOpenedIds.update((prev) => [id, ...prev.filter((x) => x !== id)].slice(0, 12));

  const res = await openInSource(src, item.url);
  if (res.method === "profile" && src) {
    showToast(`已在 ${formatSourceLabel(src.id)} 中打开 ${item.title}`);
  } else {
    showToast(`已在默认浏览器中打开 ${item.title}`);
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
    showToast(format === "markdown" ? "已复制 Markdown 链接" : "已复制链接");
  } catch {
    showToast("复制失败：未授予剪贴板权限");
  }
}

export async function exportHtml(): Promise<void> {
  const currentItems = _items();
  if (currentItems.length === 0) {
    showToast("当前没有可导出的书签");
    return;
  }
  try {
    const html = toNetscapeHtml(currentItems);
    const outPath = await writeExportFile(html);
    if (outPath) {
      showToast(`已导出 ${currentItems.length} 条书签`);
      try {
        await revealPath(outPath);
      } catch {
        // Ignore if revealPath is unavailable headless
      }
    } else {
      showToast("无法写入导出目录");
    }
  } catch {
    showToast("导出 HTML 失败");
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
      showToast("已导出 JSON 备份文件");
      try {
        await revealPath(outPath);
      } catch {
        // Ignore if revealPath is unavailable headless
      }
    } else {
      showToast("无法写入备份目录");
    }
  } catch {
    showToast("导出 JSON 备份失败");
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
    showToast(`已为 ${res.taggedCount} 条书签自动补充 ${res.tagsAdded} 个标签`);
  } else {
    showToast("所有书签均已符合自动标签规则");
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
    showToast(`已规范合并 ${plan.mergedCount} 组重复书签标题`);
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
    showToast("书签库已经很整洁，暂无待自动整理项");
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
  if (summary.tagsAddedCount > 0) parts.push(`+${summary.tagsAddedCount} 标签`);
  if (summary.duplicateMergeCount > 0)
    parts.push(`合并 ${summary.duplicateMergeCount} 组重复`);
  if (summary.titleCleanCount > 0)
    parts.push(`清洗 ${summary.titleCleanCount} 个标题`);
  if (summary.staleCount > 0) parts.push(`归档 ${summary.staleCount} 条临时/失效`);

  showToast(
    `✦ 一键整理完成：共优化 ${summary.totalAffectedItems} 条书签（${parts.join(" · ")}）`,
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
export async function refreshAiProviders(
  onlyInstanceId?: string,
): Promise<Record<string, AiProviderProbeStatus>> {
  if (untracked(() => _aiProbing())) {
    return untracked(() => _aiProviderStatuses());
  }
  const allInstances = untracked(() => _aiProviderInstances());
  const targets = onlyInstanceId
    ? allInstances.filter((i) => i.id === onlyInstanceId)
    : allInstances;
  if (targets.length === 0) return untracked(() => _aiProviderStatuses());

  _aiProbing.set(true);
  try {
    const probed = await probeAiProviderInstances(targets);
    const now = Date.now();
    batch(() => {
      _aiProviderStatuses.update((prev) => ({ ...prev, ...probed }));
      _aiProvidersCheckedAt.set(now);
    });
    return untracked(() => _aiProviderStatuses());
  } finally {
    _aiProbing.set(false);
  }
}

export function toggleAiProviderEnabled(id: string, enabled: boolean): void {
  batch(() => {
    _aiProviderInstances.update((list) =>
      list.map((inst) => (inst.id === id ? { ...inst, enabled } : inst)),
    );
    _aiProviderStatuses.update((prev) => {
      const existing = prev[id];
      if (!existing) return prev;
      return {
        ...prev,
        [id]: {
          ...existing,
          authStatus: enabled
            ? existing.ready
              ? existing.kind === "openai-compatible"
                ? "configured"
                : "authenticated"
              : existing.installed
                ? "unauthenticated"
                : "not_installed"
            : "disabled",
        },
      };
    });
    if (!enabled && untracked(() => _aiProviderChoice()) === id) {
      _aiProviderChoice.set("auto");
    }
  });
  schedulePersistProviders();
  if (enabled && !untracked(() => _aiProviderStatuses())[id]) {
    void refreshAiProviders(id);
  }
}

export function updateAiProviderInstance(
  id: string,
  patch: Partial<AiProviderInstance>,
): void {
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
  showToast(`已添加模型提供方「${created.displayName}」`);
  void refreshAiProviders(created.id);
  return created;
}

export function removeAiProviderInstance(id: string): boolean {
  const existing = untracked(() => _aiProviderInstances());
  if (existing.length <= 1) {
    showToast("至少保留一个模型提供方实例");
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
  showToast(`已移除提供方「${target.displayName}」`);
  return true;
}

export function resetAiProviderInstance(id: string): void {
  const target = untracked(() => _aiProviderInstances()).find((i) => i.id === id);
  if (!target) return;
  const meta = AI_PROVIDER_KIND_META[target.kind];
  _aiProviderInstances.update((list) =>
    list.map((inst) =>
      inst.id === id
        ? {
            id: inst.id,
            kind: inst.kind,
            displayName: inst.builtIn ? meta.defaultName : inst.displayName,
            enabled: inst.enabled,
            builtIn: inst.builtIn,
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
  showToast(`已重置「${target.displayName}」为默认配置`);
  void refreshAiProviders(id);
}

export async function copyProviderLoginCommand(command: string): Promise<void> {
  try {
    await Clipboard.writeText(command);
    showToast(`已复制授权命令：${command}`);
  } catch {
    showToast("复制授权命令失败");
  }
}

/**
 * Starts the local AI natural-language organization workflow across configured enabled provider instances.
 */
export async function startAiOrganize(): Promise<void> {
  if (untracked(() => _aiRunning())) return;

  const targetItems = untracked(() => _aiTargetItems());
  if (targetItems.length === 0) {
    showToast("当前所选范围没有可整理的书签，可切换为「全部书签」");
    return;
  }

  const orderedInstances = resolveExecutionOrder(
    untracked(() => _aiProviderInstances()),
    untracked(() => _aiProviderStatuses()),
    untracked(() => _aiProviderChoice()),
  );
  if (orderedInstances.length === 0) {
    showToast("当前没有已启用的模型提供方，请先前往「设置 → 模型提供方」启用");
    return;
  }

  batch(() => {
    _aiRunning.set(true);
    _aiError.set(null);
    _aiPendingPlan.set(null);
    _aiProgress.set({
      phase: untracked(() => _aiFetchSiteInfo()) ? "fetching" : "analyzing",
      message: `正在准备使用「${orderedInstances[0]!.displayName}」整理书签…`,
      done: 0,
      total: targetItems.length,
    });
  });

  const handle = startAiBookmarkOrganize({
    items: targetItems,
    currentUserData: untracked(() => _userData()),
    instruction: untracked(() => _aiInstruction()),
    instances: orderedInstances,
    fetchSiteInfo: untracked(() => _aiFetchSiteInfo()),
    onProgress: (p) => _aiProgress.set(p),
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
      `✦ ${provName} 已完成 ${plan.items.length} 条精准归类${secStr}，请确认后一键应用！`,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    batch(() => {
      _aiRunning.set(false);
      _aiProgress.set(null);
      if (!msg.includes("已取消")) {
        _aiError.set(msg);
      }
    });
    showToast(msg);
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
      ? "Google 本地账号 (Gemini)"
      : plan.providerUsed === "claude"
        ? "Claude 本地账号"
        : "Codex 本地账号 (OpenAI)");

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
    `✦ 已应用 ${provLabel} 整理方案：${plan.items.length} 条书签已更新标准分类与中文摘要`,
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
    showToast("↩ 已撤销上次 AI 智能整理，书签库已原样恢复");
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
  showToast("↩ 已撤销上次自动整理，书签库已原样恢复");
  return true;
}

export function importNetscapeHtml(
  html: string,
  sourceName: string = "导入书签",
): number {
  const sourceId = `chrome:import-${fnv1aHex(sourceName + html.slice(0, 64))}`;
  const parsed = parseNetscapeHtml(
    html,
    sourceId,
    untracked(() => _normalizeOptions()),
  );
  if (parsed.bookmarks.length === 0) {
    showToast("未在 HTML 文件中解析到有效书签");
    return 0;
  }

  const now = Date.now();
  const newSource: Source = {
    id: sourceId,
    browser: "chrome",
    profileDir: sourceId,
    name: sourceName,
    bookmarksPath: `imported://${sourceName}`,
    enabled: true,
    lastSyncedAt: now,
  };

  batch(() => {
    _sources.update((prev) => [
      ...prev.filter((s) => s.id !== sourceId),
      newSource,
    ]);
    _rawBookmarks.update((prev) => [...prev, ...parsed.bookmarks]);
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
  showToast(`已导入 ${parsed.bookmarks.length} 条书签（${sourceName}）`);
  return parsed.bookmarks.length;
}
