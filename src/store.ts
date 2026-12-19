import fs from "fs/promises";
import { batch, Clipboard, computed, signal, untracked } from "nsh";
import { revealPath } from "nsh/desktop";
import { setLocale } from "nsh/i18n";
import { exportBackupJson } from "./core/backup";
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
import { fnv1aHex } from "./core/hash";
import { parseNetscapeHtml } from "./core/html-importer";
import { openInSource } from "./core/launcher";
import { buildLibrary, findDuplicates } from "./core/library";
import { DEFAULT_NORMALIZE_OPTIONS } from "./core/normalize";
import {
  loadUserData,
  saveUserData,
  writeBackupFile,
  writeExportFile,
} from "./core/persistence";
import { parseQuery } from "./core/query";
import { applyRulesToLibrary, DEFAULT_AUTO_TAG_RULES } from "./core/rules";
import { loadDemoDataset } from "./core/sample-data";
import { createIndex, search } from "./core/search";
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

export type AppPage = "library" | "sources" | "settings";
export type SyncStatus = "idle" | "syncing" | "ready" | "error";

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
const _selectedId = signal<string | null>(null);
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

let _initializedUserData = false;
let _persistTimer: number | undefined;
let _toastTimer: number | undefined;

export function sources(): Source[] {
  return _sources();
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

export function selectedId(): string | null {
  return _selectedId();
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

function matchesActiveView(
  item: LibraryItem,
  view: ActiveView,
  cutoff: number,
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
  const filtered = rawHits.filter((h) => matchesActiveView(h.item, view, cutoff));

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
  _activePage.set("library");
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

export async function syncAll(): Promise<void> {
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

    if (untracked(() => _isDemoMode())) {
      _lastSyncedAt.set(Date.now());
      _syncStatus.set("ready");
      showToast("演示数据已刷新");
      return;
    }

    const prevEnabled = new Map(
      untracked(() => _sources()).map((s) => [s.id, s.enabled]),
    );
    const discovered = await discoverSources();
    const now = Date.now();
    const mergedSources: Source[] = discovered.sources.map((s) => ({
      ...s,
      enabled: prevEnabled.get(s.id) ?? true,
      lastSyncedAt: now,
    }));

    const allRaw: RawBookmark[] = [];
    for (const src of mergedSources) {
      try {
        const text = await fs.readFile(src.bookmarksPath, "utf8");
        allRaw.push(...parseBookmarksJson(text, src.id));
      } catch {
        // Keep other sources syncing cleanly
      }
    }

    batch(() => {
      _sources.set(mergedSources);
      _rawBookmarks.set(allRaw);
      _discoveryErrors.set(discovered.errors);
      _lastSyncedAt.set(now);
      _syncStatus.set("ready");
    });

    if (mergedSources.length > 0) {
      showToast(
        `已同步 ${mergedSources.length} 个来源，共 ${untracked(() => _items()).length} 条书签`,
      );
    }
  } catch {
    _syncStatus.set("error");
  }
}

export async function pollSourceChanges(): Promise<void> {
  if (untracked(() => _isDemoMode() || _syncStatus() === "syncing")) return;
  const current = untracked(() => _sources());
  if (current.length === 0) return;

  for (const src of current) {
    if (!src.enabled) continue;
    try {
      const stats = await fs.stat(src.bookmarksPath);
      if (src.mtimeMs !== undefined && stats.mtimeMs !== src.mtimeMs) {
        await syncAll();
        return;
      }
    } catch {
      // Ignore transient stat failures during background polling
    }
  }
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
