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
      class="flex-1 overflow-hidden rounded-(--radius) border border-popover-foreground/40 bg-popover shadow-xl"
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
        searchBarClass="flex-row items-center gap-2.5 border-b border-popover-foreground/25 px-4 py-3"
        searchClass="flex-1 text-base text-popover-foreground placeholder:text-popover-foreground/60"
        listClass="flex-1 p-2"
        groupClass="font-(family-name:--font-serif) px-2.5 py-1.5 text-xs tracking-widest text-popover-foreground/70"
        itemClass="rounded-(--radius) border-l-2 border-transparent px-3 py-2 focus:border-popover-foreground focus:bg-popover-foreground/15 hover:bg-popover-foreground/10"
        searchPrefix={
          <Text class="text-sm font-semibold text-popover-foreground">✦</Text>
        }
        searchSuffix={<Kbd tone="popover">⌥Space</Kbd>}
        empty={
          <View class="items-center justify-center gap-1.5 py-10">
            <Text class="text-base text-popover-foreground/60">✦</Text>
            <Text class="font-(family-name:--font-serif) text-sm italic text-popover-foreground/75">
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
                <Text class="line-clamp-1 font-(family-name:--font-serif) text-sm font-semibold text-popover-foreground">
                  {entry.label}
                </Text>
                <If when={item()}>
                  {(it) => (
                    <Text class="line-clamp-1 font-mono text-xs text-popover-foreground/70">
                      {compactUrl(it().url)}
                    </Text>
                  )}
                </If>
              </View>
              <If when={primarySourceId()}>
                {(sid) => (
                  <Badge
                    variant="popover"
                    browser={primarySource()?.browser}
                    label={formatSourceLabel(sid())}
                  />
                )}
              </If>
            </View>
          );
        }}
        footer={
          <View class="flex-row items-center justify-between border-t border-popover-foreground/20 bg-sidebar px-4 py-2">
            <View class="flex-row items-center gap-2">
              <View class="flex-row items-center gap-1">
                <Kbd tone="popover">↵</Kbd>
                <Text class="text-xs text-popover-foreground/80">打开</Text>
              </View>
              <Text class="text-xs text-popover-foreground/35">|</Text>
              <View class="flex-row items-center gap-1">
                <Kbd tone="popover">↑↓</Kbd>
                <Text class="text-xs text-popover-foreground/80">选择</Text>
              </View>
              <Text class="text-xs text-popover-foreground/35">|</Text>
              <View class="flex-row items-center gap-1">
                <Kbd tone="popover">Esc</Kbd>
                <Text class="text-xs text-popover-foreground/80">关闭</Text>
              </View>
            </View>
            <Text class="font-mono text-xs text-popover-foreground/75">
              {quickResults().length} 条匹配
            </Text>
          </View>
        }
      />
    </View>
  );
}
