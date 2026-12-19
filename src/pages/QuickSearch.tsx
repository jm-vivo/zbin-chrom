import { computed, Text, View } from "nsh";
import { Command, type CommandItem } from "nsh/base";
import { t } from "nsh/i18n";
import { compactUrl } from "../components/format";
import {
  formatSourceLabel,
  openItem,
  quickQuery,
  quickResults,
  setQuickOpen,
  setQuickQuery,
  sourceById,
} from "../store";
import { Badge, Kbd } from "../ui/Badge";

export function QuickSearch() {
  const commandItems = computed<CommandItem[]>(() => {
    const empty = quickQuery().trim().length === 0;
    const groupLabel = empty ? t("search.recentOpened") : undefined;
    return quickResults().map((hit) => ({
      id: hit.item.id,
      label: hit.item.title,
      group: groupLabel,
    }));
  });

  const itemById = (id: string) =>
    quickResults().find((h) => h.item.id === id)?.item;

  return (
    <View
      testID="quick-search-panel"
      class="flex-1 overflow-hidden rounded-xl border border-border bg-popover shadow-xl"
    >
      <Command
        items={commandItems()}
        query={quickQuery()}
        filterable={false}
        autoFocus
        placeholder={t("search.quickPlaceholder")}
        accessibilityLabel={t("actions.quickSearch")}
        onQueryChange={(e) => setQuickQuery(e.query)}
        onSelect={(e) => {
          setQuickOpen(false);
          void openItem(e.id);
        }}
        onCancel={() => setQuickOpen(false)}
        class="flex-1"
        searchBarClass="flex-row items-center gap-2 border-b border-border px-4 py-3"
        searchClass="flex-1 text-base text-popover-foreground placeholder:text-muted-foreground"
        listClass="flex-1 p-2"
        groupClass="px-2.5 py-1 text-xs font-medium text-muted-foreground"
        itemClass="rounded-md px-3 py-2 focus:bg-accent hover:bg-muted/60"
        searchPrefix={
          <Text class="text-sm font-semibold text-muted-foreground">⌕</Text>
        }
        empty={
          <View class="items-center justify-center py-10">
            <Text class="text-sm text-muted-foreground">
              {t("search.empty")}
            </Text>
          </View>
        }
        renderItem={(entry) => {
          const item = () => itemById(entry.id);
          const primarySourceId = () => item()?.occurrences[0]?.sourceId;
          const primarySource = () => {
            const sid = primarySourceId();
            return sid ? sourceById(sid) : undefined;
          };

          return (
            <View class="flex-1 flex-row items-center justify-between gap-3">
              <View class="min-w-0 flex-1 gap-0.5">
                <Text class="line-clamp-1 text-sm font-medium text-popover-foreground">
                  {entry.label}
                </Text>
                <If when={item()}>
                  {(it) => (
                    <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                      {compactUrl(it().url)}
                    </Text>
                  )}
                </If>
              </View>
              <If when={primarySourceId()}>
                {(sid) => (
                  <Badge
                    browser={primarySource()?.browser}
                    label={formatSourceLabel(sid())}
                  />
                )}
              </If>
            </View>
          );
        }}
        footer={
          <View class="flex-row items-center justify-between border-t border-border bg-card px-4 py-2">
            <View class="flex-row items-center gap-3">
              <View class="flex-row items-center gap-1">
                <Kbd>↵</Kbd>
                <Text class="text-xs text-muted-foreground">打开</Text>
              </View>
              <View class="flex-row items-center gap-1">
                <Kbd>↑↓</Kbd>
                <Text class="text-xs text-muted-foreground">选择</Text>
              </View>
              <View class="flex-row items-center gap-1">
                <Kbd>Esc</Kbd>
                <Text class="text-xs text-muted-foreground">关闭</Text>
              </View>
            </View>
            <Text class="text-xs text-muted-foreground">
              {quickResults().length} 条匹配
            </Text>
          </View>
        }
      />
    </View>
  );
}
