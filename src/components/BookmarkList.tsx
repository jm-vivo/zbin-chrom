import { List, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { TAG_TONE_LABELS, type TagTone } from "../core/tag-tone";
import type { SortField } from "../core/types";
import {
  activeView,
  discoveryErrors,
  loadDemo,
  openItem,
  pickAndImportFiles,
  query,
  results,
  searchFocusTick,
  selectedItem,
  setActivePage,
  setActiveView,
  setQuery,
  setQuickOpen,
  setSortBy,
  sortBy,
  sources,
} from "../store";
import { Button } from "../ui/Button";
import { SearchField } from "../ui/SearchField";
import { TagPill } from "../ui/TagPill";
import { BookmarkRow } from "./BookmarkRow";
import { PermissionNotice } from "./PermissionNotice";

const SORT_OPTIONS: readonly { field: SortField; label: string }[] = [
  { field: "dateAdded", label: "最近添加" },
  { field: "dateLastUsed", label: "最近访问" },
  { field: "title", label: "标题" },
  { field: "occurrences", label: "多来源" },
];

const SYNTAX_CHIPS: readonly { label: string; snippet: string }[] = [
  { label: "GitHub", snippet: "site:github.com" },
  { label: "#dev", snippet: "tag:dev" },
  { label: "重复项", snippet: "is:dup" },
  { label: "星标", snippet: "is:starred" },
];

export function BookmarkList() {
  const showPermissionBanner = () =>
    sources().length === 0 && discoveryErrors().length > 0;
  const activeTagFilter = () => {
    const v = activeView();
    if (v.startsWith("tag:")) {
      const tag = v.slice("tag:".length);
      return {
        heading: "✦ 标签筛选",
        toneKey: tag,
        label: undefined as string | undefined,
      };
    }
    if (v.startsWith("tag-group:")) {
      const primary = v.slice("tag-group:".length);
      return {
        heading: "✦ 一级目录",
        toneKey: primary,
        label: `${primary} / 全部子分类`,
      };
    }
    if (v.startsWith("tag-tone:")) {
      const tone = v.slice("tag-tone:".length) as TagTone;
      return {
        heading: "✦ 领域目录",
        toneKey: tone,
        label: `${TAG_TONE_LABELS[tone] ?? tone} · 独立标签`,
      };
    }
    return null;
  };

  const appendChip = (snippet: string) => {
    const curr = query().trim();
    if (curr.includes(snippet)) {
      setQuery(curr.replace(snippet, "").replace(/\s+/g, " ").trim());
    } else {
      setQuery(curr ? `${curr} ${snippet}` : snippet);
    }
  };

  return (
    <View class="flex-1 bg-background">
      {/* Search + archival filter bar */}
      <View class="gap-2.5 border-b border-border bg-card px-4 py-3">
        <SearchField
          testID="main-search-input"
          value={query()}
          placeholder={t("search.placeholder")}
          shortcutHint="⌘K"
          actionLabel="快搜 →"
          onAction={() => setQuickOpen(true)}
          focusTick={searchFocusTick()}
          onChange={setQuery}
          onSubmit={() => {
            const first = selectedItem() ?? results()[0]?.item;
            if (first) void openItem(first.id);
          }}
        />

        <View class="flex-row items-center justify-between gap-2">
          {/* Quick filter syntax chips */}
          <View class="flex-row flex-wrap items-center gap-1.5">
            <Each of={SYNTAX_CHIPS}>
              {(chip) => {
                const active = () => query().includes(chip().snippet);
                return (
                  <View
                    role="button"
                    onPress={() => appendChip(chip().snippet)}
                    class="rounded-(--radius) border px-2 py-0.5 transition-colors"
                    classList={{
                      "border-primary bg-primary": active(),
                      "border-border bg-secondary hover:bg-accent": !active(),
                    }}
                  >
                    <Text
                      class="text-xs"
                      classList={{
                        "font-medium text-primary-foreground": active(),
                        "text-secondary-foreground": !active(),
                      }}
                    >
                      {chip().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>

          {/* Sort switcher with vertical pipe rhythm */}
          <View class="flex-row items-center gap-1">
            <Each of={SORT_OPTIONS}>
              {(opt, idx) => {
                const active = () => sortBy() === opt().field;
                return (
                  <View class="flex-row items-center gap-1">
                    <If when={idx() > 0}>
                      <Text class="text-xs text-muted-foreground/40">|</Text>
                    </If>
                    <View
                      role="button"
                      onPress={() => setSortBy(opt().field)}
                      class="rounded-(--radius) px-1.5 py-0.5 transition-colors"
                      classList={{
                        "bg-accent": active(),
                        "hover:bg-muted": !active(),
                      }}
                    >
                      <Text
                        class="text-xs"
                        classList={{
                          "font-semibold text-accent-foreground": active(),
                          "text-muted-foreground": !active(),
                        }}
                      >
                        {opt().label}
                      </Text>
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </View>

      {/* Active Tag / Directory Highlight Banner */}
      <If when={activeTagFilter()}>
        {(filter) => (
          <View
            testID="active-tag-banner"
            class="flex-row items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5"
          >
            <View class="flex-row items-center gap-2">
              <Text class="font-(family-name:--font-serif) text-xs font-semibold text-muted-foreground">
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
                label="标签目录"
                onPress={() => setActivePage("tags")}
              />
              <Button
                size="sm"
                variant="ghost"
                label="清除筛选 ×"
                onPress={() => setActiveView("all")}
              />
            </View>
          </View>
        )}
      </If>

      {/* Permission banner or virtualized list */}
      <If when={showPermissionBanner()}>
        <PermissionNotice />
      </If>

      <List
        testID="bookmark-list"
        class="flex-1"
        each={results()}
        estimatedItemSize={82}
        keyExtractor={(hit) => hit.item.id}
        empty={
          <View class="flex-1 items-center justify-center gap-3 p-10">
            <Text class="text-lg text-primary/60">✦</Text>
            <Text class="font-(family-name:--font-serif) text-sm italic text-muted-foreground">
              {t("search.empty")}
            </Text>
            <If when={sources().length === 0}>
              <View class="flex-row flex-wrap items-center justify-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  label="✦ 一键接入多账号书签 →"
                  onPress={() => setActivePage("sources")}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  label="选择 / 拖入书签文件"
                  onPress={() => {
                    void pickAndImportFiles();
                  }}
                />
                <Button
                  testID="empty-load-demo-btn"
                  variant="ghost"
                  size="sm"
                  label={t("actions.useDemo")}
                  onPress={() => loadDemo()}
                />
              </View>
            </If>
          </View>
        }
      >
        {(hit) => <BookmarkRow hit={hit} />}
      </List>
    </View>
  );
}
