import { computed, Text, View } from "nsh";
import { Command, type CommandItem } from "nsh/base";
import { t } from "nsh/i18n";
import { compactUrl } from "../components/format";
import {
  formatSourceLabel,
  openItem,
  openShortcutSettings,
  preferredSourceId,
  quickQuery,
  quickResults,
  quickShortcutBoundDisplay,
  quickShortcutError,
  quickShortcutStatus,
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
  const shortcutBroken = () => {
    const st = quickShortcutStatus();
    return st === "conflict" || st === "error";
  };

  return (
    <View
      testID="quick-search-panel"
      class="flex-1 overflow-hidden rounded-(--radius) border border-border bg-popover shadow-md"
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
          const item = itemById(e.id);
          setQuickOpen(false);
          if (item) void openItem(e.id, preferredSourceId(item, null));
        }}
        onCancel={() => setQuickOpen(false)}
        class="flex-1"
        searchBarClass="flex-row items-center gap-2.5 border-b border-popover-foreground/25 px-4 py-3"
        searchClass="flex-1 text-base text-popover-foreground placeholder:text-popover-foreground/60"
        listClass="flex-1 p-2"
        groupClass="px-2.5 py-1.5 text-xs tracking-widest text-popover-foreground/70"
        itemClass="rounded-(--radius) border-l-2 border-transparent px-3 py-2 focus:border-primary focus:bg-accent hover:bg-secondary"
        searchPrefix={
          <Text class="text-sm font-semibold text-popover-foreground">✦</Text>
        }
        searchSuffix={
          <If
            when={quickShortcutBoundDisplay()}
            else={
              <View
                testID="quick-shortcut-unbound-btn"
                role="button"
                onPress={() => openShortcutSettings()}
                class="rounded-(--radius) border border-warning/40 bg-warning/10 px-1.5 py-0.5 hover:bg-warning/20"
              >
                <Text class="font-mono text-xs text-warning">
                  {t("shortcut.rebindShort")}
                </Text>
              </View>
            }
          >
            {(label) => <Kbd testID="quick-search-shortcut-kbd" tone="popover">{label()}</Kbd>}
          </If>
        }
        empty={
          <View class="items-center justify-center gap-1.5 py-10">
            <Text class="text-base text-popover-foreground/60">✦</Text>
            <Text class="text-sm text-popover-foreground/75">
              {t("search.empty")}
            </Text>
          </View>
        }
        renderItem={(entry) => {
          const item = () => itemById(entry.id);
          const primarySourceId = () => {
            const current = item();
            return current ? preferredSourceId(current, null) : undefined;
          };
          const primarySource = () => {
            const sid = primarySourceId();
            return sid ? sourceById(sid) : undefined;
          };

          return (
            <View class="flex-1 flex-row items-center justify-between gap-3">
              <View class="min-w-0 flex-1 gap-0.5">
                <Text class="line-clamp-1 text-sm font-semibold text-popover-foreground">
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
          <View>
            <If when={shortcutBroken()}>
              <View
                testID="quick-shortcut-conflict-banner"
                class="flex-row items-center justify-between gap-2 border-t border-warning/30 bg-warning/10 px-4 py-1.5"
              >
                <Text class="min-w-0 flex-1 line-clamp-1 text-xs text-warning">
                  {quickShortcutError() ?? t("shortcut.unboundHint")}
                </Text>
                <View
                  testID="quick-rebind-shortcut-btn"
                  role="button"
                  onPress={() => openShortcutSettings()}
                  class="shrink-0 rounded-(--radius) px-2 py-0.5 hover:bg-warning/15"
                >
                  <Text class="text-xs font-medium text-warning">
                    {t("shortcut.goToSettings")}
                  </Text>
                </View>
              </View>
            </If>
            <View class="flex-row items-center justify-between border-t border-popover-foreground/20 bg-sidebar px-4 py-2">
              <View class="flex-row items-center gap-2">
                <View class="flex-row items-center gap-1">
                  <Kbd tone="popover">↵</Kbd>
                  <Text class="text-xs text-popover-foreground/80">{t("quick.open")}</Text>
                </View>
                <Text class="text-xs text-popover-foreground/35">|</Text>
                <View class="flex-row items-center gap-1">
                  <Kbd tone="popover">↑↓</Kbd>
                  <Text class="text-xs text-popover-foreground/80">{t("quick.select")}</Text>
                </View>
                <Text class="text-xs text-popover-foreground/35">|</Text>
                <View class="flex-row items-center gap-1">
                  <Kbd tone="popover">Esc</Kbd>
                  <Text class="text-xs text-popover-foreground/80">{t("quick.close")}</Text>
                </View>
              </View>
              <Text class="font-mono text-xs text-popover-foreground/75">
                {t("quick.matches", { count: quickResults().length })}
              </Text>
            </View>
          </View>
        }
      />
    </View>
  );
}
