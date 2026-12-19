import { List, Text, View } from "nsh";
import { t } from "nsh/i18n";
import type { SortField } from "../core/types";
import {
  discoveryErrors,
  loadDemo,
  openItem,
  query,
  results,
  searchFocusTick,
  selectedItem,
  setQuery,
  setSortBy,
  sortBy,
  sources,
} from "../store";
import { Button } from "../ui/Button";
import { SearchField } from "../ui/SearchField";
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
      {/* Search + toolbar header */}
      <View class="gap-2 border-b border-border bg-card px-3.5 py-2.5">
        <SearchField
          testID="main-search-input"
          value={query()}
          placeholder={t("search.placeholder")}
          shortcutHint="⌘K"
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
                    class="rounded-md border px-2 py-0.5 transition-colors"
                    classList={{
                      "border-primary/40 bg-accent": active(),
                      "border-border bg-secondary hover:bg-muted": !active(),
                    }}
                  >
                    <Text
                      class="text-xs"
                      classList={{
                        "font-medium text-accent-foreground": active(),
                        "text-muted-foreground": !active(),
                      }}
                    >
                      {chip().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>

          {/* Sort switcher */}
          <View class="flex-row items-center gap-1">
            <Each of={SORT_OPTIONS}>
              {(opt) => {
                const active = () => sortBy() === opt().field;
                return (
                  <View
                    role="button"
                    onPress={() => setSortBy(opt().field)}
                    class="rounded px-1.5 py-0.5 transition-colors"
                    classList={{
                      "bg-accent": active(),
                      "hover:bg-muted": !active(),
                    }}
                  >
                    <Text
                      class="text-xs"
                      classList={{
                        "font-medium text-accent-foreground": active(),
                        "text-muted-foreground": !active(),
                      }}
                    >
                      {opt().label}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>
      </View>

      {/* Permission banner or virtualized list */}
      <If when={showPermissionBanner()}>
        <PermissionNotice />
      </If>

      <List
        testID="bookmark-list"
        class="flex-1"
        each={results()}
        estimatedItemSize={76}
        keyExtractor={(hit) => hit.item.id}
        empty={
          <View class="flex-1 items-center justify-center gap-3 p-8">
            <Text class="text-sm font-medium text-foreground">
              {t("search.empty")}
            </Text>
            <If when={sources().length === 0}>
              <Button
                testID="empty-load-demo-btn"
                variant="primary"
                size="sm"
                label={t("actions.useDemo")}
                onPress={() => loadDemo()}
              />
            </If>
          </View>
        }
      >
        {(hit) => <BookmarkRow hit={hit} />}
      </List>
    </View>
  );
}
