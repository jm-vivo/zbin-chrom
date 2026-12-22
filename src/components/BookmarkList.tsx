import { computed, effect, List, signal, Text, untracked, View, type ListRef } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import { TAG_TONE_LABELS, type TagTone } from "../core/tag-tone";
import type { LibraryItem, Occurrence, SearchHit, SortField } from "../core/types";
import {
  activeView,
  inAppSearchDisplay,
  openItem,
  query,
  resolveLibraryItem,
  restoreHiddenItems,
  results,
  searchFocusTick,
  selectedItem,
  selectionScrollTick,
  setActivePage,
  setActiveView,
  setQuery,
  setSortBy,
  setSourceFilter,
  sortBy,
  sourceFilter,
  sources,
  viewCounts,
  xSources,
} from "../store";
import { Button } from "../ui/Button";
import { SearchField } from "../ui/SearchField";
import { TagPill } from "../ui/TagPill";
import {
  BookmarkRow,
  BookmarkVariantRow,
  ROW_HEIGHT,
  VARIANT_ROW_HEIGHT,
} from "./BookmarkRow";
import { FirstSyncBanner } from "./FirstSyncBanner";
import { MetadataImportBanner } from "./MetadataImportBanner";
import { PermissionNotice } from "./PermissionNotice";
import { SourceBar } from "./SourceBar";
import { XFilters, XGuide, XToolbar } from "./XBookmarks";

type LibraryListRow =
  | { kind: "item"; key: string; hit: SearchHit; expanded: boolean }
  | {
      kind: "variant";
      key: string;
      item: LibraryItem;
      occurrence: Occurrence;
      singleSource: boolean;
    };

const SORT_OPTIONS: readonly { field: SortField; label: TranslationKey }[] = [
  { field: "dateAdded", label: "nav.recent" },
  { field: "dateLastUsed", label: "list.visited" },
  { field: "title", label: "list.title" },
  { field: "occurrences", label: "list.sources" },
];

const SYNTAX_CHIPS: readonly { label: string; snippet: string }[] = [
  { label: "GitHub", snippet: "site:github.com" },
  { label: "#dev", snippet: "tag:dev" },
  { get label() { return t("nav.duplicates"); }, snippet: "is:dup" },
  { get label() { return t("nav.starred"); }, snippet: "is:starred" },
];

const EXTRA_VIEWS = [
  { id: "recent", label: "nav.recent" },
  { id: "inbox", label: "nav.inbox" },
  { id: "dead", label: "nav.dead" },
] as const;

export function BookmarkList() {
  const filtersOpen = signal(false);
  const inX = () => activeView() === "x";
  const expandedVariantIds = signal<ReadonlySet<string>>(new Set());
  const extraView = () => EXTRA_VIEWS.find((view) => activeView() === view.id);
  let list: ListRef | undefined;
  let offset = 0;
  let height = 0;
  let lastScrollTick = untracked(selectionScrollTick);
  let prevSource = untracked(sourceFilter);
  let prevView = untracked(activeView);
  let prevSort = untracked(sortBy);
  let prevQuery = untracked(query);

  // Only reset expanded rows or list scroll when the user explicitly changes view/filter/sort/query,
  // never when background polls or refreshes update underlying data.
  effect(() => {
    const nextSource = sourceFilter();
    const nextView = activeView();
    const nextSort = sortBy();
    const nextQuery = query();
    const scopeChanged = nextSource !== prevSource || nextView !== prevView;
    const listQueryChanged =
      scopeChanged || nextSort !== prevSort || nextQuery !== prevQuery;
    prevSource = nextSource;
    prevView = nextView;
    prevSort = nextSort;
    prevQuery = nextQuery;

    if (scopeChanged) {
      expandedVariantIds.set(new Set());
    }
    if (listQueryChanged) {
      offset = 0;
      list?.scrollToOffset({ offset: 0, animated: false });
    }
  });

  const toggleExpandedVariants = (itemId: string) => {
    expandedVariantIds.update((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  const displayRows = computed<LibraryListRow[]>(() => {
    const expanded = expandedVariantIds();
    const rows: LibraryListRow[] = [];
    for (const hit of results()) {
      const resolved = resolveLibraryItem(hit.item);
      const isExpanded =
        resolved.hasMultipleVariants && expanded.has(hit.item.id);
      rows.push({
        kind: "item",
        key: `item:${hit.item.id}`,
        hit,
        expanded: isExpanded,
      });
      if (isExpanded) {
        const singleSource =
          new Set(resolved.variants.map((v) => v.sourceId)).size === 1;
        for (const occ of resolved.variants) {
          rows.push({
            kind: "variant",
            key: `variant:${hit.item.id}:${occ.sourceId}:${occ.guid}`,
            item: hit.item,
            occurrence: occ,
            singleSource,
          });
        }
      }
    }
    return rows;
  });

  // Keep keyboard navigation and the fixed inspector in agreement as the list scrolls.
  // Only scroll on explicit keyboard navigation (selectionScrollTick), never when
  // background polls or refreshes recompute displayRows, so manual scrolling stays put.
  effect(() => {
    const tick = selectionScrollTick();
    if (tick === 0 || tick === lastScrollTick) {
      lastScrollTick = tick;
      return;
    }
    lastScrollTick = tick;
    if (!list) return;
    const selected = untracked(() => selectedItem()?.id);
    if (!selected) return;
    const rows = untracked(displayRows);
    const index = rows.findIndex(
      (row) => row.kind === "item" && row.hit.item.id === selected,
    );
    if (index < 0) return;
    let top = 0;
    for (let i = 0; i < index; i += 1) {
      top += rows[i]!.kind === "item" ? ROW_HEIGHT : VARIANT_ROW_HEIGHT;
    }
    if (top < offset || (height && top + ROW_HEIGHT > offset + height)) {
      list.scrollToIndex({ index, animated: false, viewPosition: top < offset ? 0 : 0.5 });
    }
  });
  const activeTagFilter = () => {
    const v = activeView();
    if (v.startsWith("tag:")) {
      const tag = v.slice("tag:".length);
      return {
        heading: t("list.filter"),
        toneKey: tag,
        label: undefined as string | undefined,
      };
    }
    if (v.startsWith("tag-group:")) {
      const primary = v.slice("tag-group:".length);
      return {
        heading: t("list.category"),
        toneKey: primary,
        label: t("list.children", { name: primary }),
      };
    }
    if (v.startsWith("tag-tone:")) {
      const tone = v.slice("tag-tone:".length) as TagTone;
      return {
        heading: t("list.domain"),
        toneKey: tone,
        label: t("list.standalone", { name: TAG_TONE_LABELS[tone] ?? tone }),
      };
    }
    return null;
  };

  const appendChip = (snippet: string) => {
    const curr = query().trim();
    if (curr.split(/\s+/).includes(snippet)) {
      setQuery(curr.split(/\s+/).filter((part) => part !== snippet).join(" "));
    } else {
      setQuery(curr ? `${curr} ${snippet}` : snippet);
    }
  };

  return (
    <View class="min-w-0 flex-1 gap-2">
      <SearchField
        testID="main-search-input"
        value={query()}
        placeholder={
          inX()
            ? t("x.search", { count: viewCounts().x })
            : activeView() === "hidden"
              ? t("hidden.searchPlaceholder", { count: viewCounts().hidden })
              : t("rail.search", { count: viewCounts().all })
        }
        shortcutHint={inAppSearchDisplay()}
        actionLabel={extraView() ? t(extraView()!.label) : t("rail.filters")}
        actionActive={filtersOpen() || !!extraView()}
        onAction={() => filtersOpen.update((open) => !open)}
        focusTick={searchFocusTick()}
        onChange={setQuery}
        onSubmit={() => {
          const first = selectedItem();
          if (first) void openItem(first.id, undefined, { surface: "main" });
        }}
      />
      <If when={!inX() || xSources().length > 0}><SourceBar /></If>
      <If when={!inX()}><FirstSyncBanner /></If>
      <If when={inX() && xSources().length > 0}><XToolbar /></If>
      <If when={filtersOpen() && inX()}><XFilters /></If>
      <If when={filtersOpen() && !inX()}>
        <View testID="filter-options" class="flex-row flex-wrap items-center gap-1.5 rounded-xl bg-card/75 p-2">
          <Each of={EXTRA_VIEWS}>
            {(view) => {
              const active = () => activeView() === view().id;
              return (
                <View testID={`nav-${view().id}`} role="button"
                  onPress={() => setActiveView(active() ? "all" : view().id)}
                  class="rounded-lg px-2 py-1 hover:bg-muted" classList={{ "bg-accent": active() }}>
                  <Text class="text-xs" classList={{
                    "font-semibold text-accent-foreground": active(), "text-foreground": !active(),
                  }}>{t(view().label)} · {viewCounts()[view().id]}</Text>
                </View>
              );
            }}
          </Each>
          <Each of={SYNTAX_CHIPS}>
            {(chip) => {
              const active = () => query().trim().split(/\s+/).includes(chip().snippet);
              return (
                <View role="button" onPress={() => appendChip(chip().snippet)}
                  class="rounded-lg px-2 py-1 hover:bg-muted" classList={{ "bg-accent": active() }}>
                  <Text class="text-xs" classList={{
                    "font-semibold text-accent-foreground": active(), "text-muted-foreground": !active(),
                  }}>{chip().label}</Text>
                </View>
              );
            }}
          </Each>
        </View>
      </If>

      <MetadataImportBanner />

      <If when={activeView() === "hidden"}>
        <View
          testID="hidden-view-banner"
          class="flex-row flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/35 bg-card/85 px-3 py-2"
        >
          <View class="min-w-0 flex-1 gap-0.5">
            <Text class="text-xs font-semibold text-foreground">
              {t("hidden.bannerTitle", { count: viewCounts().hidden })}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {t("hidden.bannerHint")}
            </Text>
          </View>
          <View class="flex-row items-center gap-1.5">
            <If when={results().length > 0}>
              <Button
                testID="hidden-restore-all-btn"
                size="sm"
                variant="primary"
                label={
                  results().length < viewCounts().hidden
                    ? t("hidden.restoreFiltered", { count: results().length })
                    : t("hidden.restoreAll", { count: results().length })
                }
                onPress={() => {
                  restoreHiddenItems(results().map((h) => h.item.id));
                }}
              />
            </If>
            <Button
              testID="hidden-back-all-btn"
              size="sm"
              variant="ghost"
              label={t("hidden.backToAll")}
              onPress={() => setActiveView("all")}
            />
          </View>
        </View>
      </If>

      {/* Active Tag / Directory Highlight Banner */}
      <If when={activeTagFilter()}>
        {(filter) => (
          <View
            testID="active-tag-banner"
            class="flex-row flex-wrap items-center justify-between gap-2 rounded-xl bg-card/80 px-3 py-2"
          >
            <View class="flex-row items-center gap-2">
              <Text class="text-xs font-semibold text-muted-foreground">
                {filter().heading}
              </Text>
              <TagPill
                tag={filter().toneKey}
                label={filter().label}
                count={results().length}
                emphasis="solid"
              />
            </View>
            <View class="flex-row items-center gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                label={t("list.tags")}
                onPress={() => setActivePage("tags")}
              />
              <Button
                size="sm"
                variant="ghost"
                label={t("list.clear")}
                onPress={() => setActiveView("all")}
              />
            </View>
          </View>
        )}
      </If>

      <List
        testID="bookmark-list"
        class="flex-1"
        each={displayRows()}
        ref={(node) => { list = node; }}
        onLayout={(e) => { height = e.bounds.size.height; }}
        onScroll={(e) => { offset = e.offset.y; }}
        estimatedItemSize={ROW_HEIGHT}
        keyExtractor={(row) => row.key}
        empty={
          <If when={inX() && !xSources().length} else={
            <If when={sources().length > 0} else={<PermissionNotice />}>
              <If
                when={activeView() === "hidden"}
                else={
                  <View class="flex-1 items-center justify-center gap-3 p-8">
                    <Text class="text-sm text-muted-foreground">{t("search.empty")}</Text>
                    <If when={sources().some((s) => s.enabled)} else={
                      <Button size="sm" label={t("nav.manageSources")} onPress={() => setActivePage("sources")} />
                    }>
                      <Button testID="clear-library-filters" size="sm" label={t("list.clear")}
                        onPress={() => {
                          setQuery("");
                          setSourceFilter(null);
                          if (!inX()) setActiveView("all");
                        }} />
                    </If>
                  </View>
                }
              >
                <View testID="hidden-empty-state" class="flex-1 items-center justify-center gap-2.5 p-8">
                  <Text class="text-sm font-medium text-foreground">
                    {viewCounts().hidden === 0 ? t("hidden.empty") : t("hidden.noMatches")}
                  </Text>
                  <If when={viewCounts().hidden === 0}>
                    <Text class="max-w-80 text-center text-xs leading-5 text-muted-foreground">
                      {t("hidden.emptyHint")}
                    </Text>
                  </If>
                  <If
                    when={viewCounts().hidden > 0 && (query().trim().length > 0 || sourceFilter() !== null)}
                    else={
                      <Button
                        testID="hidden-empty-back-btn"
                        size="sm"
                        variant="secondary"
                        label={t("hidden.backToAll")}
                        onPress={() => setActiveView("all")}
                      />
                    }
                  >
                    <Button
                      testID="clear-library-filters"
                      size="sm"
                      label={t("list.clear")}
                      onPress={() => {
                        setQuery("");
                        setSourceFilter(null);
                      }}
                    />
                  </If>
                </View>
              </If>
            </If>
          }>
            <XGuide />
          </If>
        }
      >
        {(row) => (
          <If
            when={row().kind === "item"}
            else={
              <BookmarkVariantRow
                item={() => {
                  const r = row();
                  return r.kind === "variant" ? r.item : r.hit.item;
                }}
                occurrence={() => {
                  const r = row();
                  return r.kind === "variant"
                    ? r.occurrence
                    : r.hit.item.occurrences[0]!;
                }}
                singleSource={() => {
                  const r = row();
                  return r.kind === "variant" ? r.singleSource : true;
                }}
              />
            }
          >
            <BookmarkRow
              hit={() => {
                const r = row();
                return r.kind === "item"
                  ? r.hit
                  : { item: r.item, score: 0, titleRanges: [], urlRanges: [] };
              }}
              expanded={() => {
                const r = row();
                return r.kind === "item" ? r.expanded : false;
              }}
              onToggleExpand={toggleExpandedVariants}
            />
          </If>
        )}
      </List>
      <View testID="sort-bar" class="flex-row flex-wrap items-center gap-1">
        <Text class="px-1.5 text-xs text-muted-foreground">{t("rail.sort")}</Text>
        <Each of={SORT_OPTIONS}>
          {(opt) => (
            <View testID={`sort-${opt().field}`} role="button" onPress={() => setSortBy(opt().field)}
              class="rounded-lg px-2 py-1 hover:bg-card/70" classList={{ "bg-card/90": sortBy() === opt().field }}>
              <Text class="text-xs" classList={{
                "font-semibold text-accent-foreground": sortBy() === opt().field,
                "text-muted-foreground": sortBy() !== opt().field,
              }}>{inX() && opt().field === "dateAdded" ? t("x.latest") : t(opt().label)}</Text>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}
