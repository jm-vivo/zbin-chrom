import { cleanup, computed, effect, keymap, signal, Text, View } from "nsh";
import { Command, type CommandItem } from "nsh/base";
import { t } from "nsh/i18n";
import { compactUrl } from "../components/format";
import { LaunchDialog } from "../components/LaunchDialog";
import { planLaunch } from "../core/launcher";
import type { LibraryItem } from "../core/types";
import {
  formatDistinctSourceLabel,
  itemSourceIds,
  launchDialog,
  openItem,
  preferredSourceId,
  quickOpen,
  quickQuery,
  quickResults,
  recentOpenedIds,
  setQuickOpen,
  setQuickQuery,
  sourceById,
} from "../store";
import { Badge, Kbd } from "../ui/Badge";
import { SourceDot } from "../ui/SourceDot";

export function QuickSearch() {
  const highlightedId = signal<string | null>(null);
  const selectedSources = signal<Record<string, string>>({});

  effect(() => {
    quickQuery();
    quickOpen();
    selectedSources.set({});
    highlightedId.set(null);
  });

  const commandItems = computed<CommandItem[]>(() => {
    const empty = quickQuery().trim().length === 0;
    const recentSet = new Set(recentOpenedIds());
    return quickResults().map((hit) => ({
      id: hit.item.id,
      label: hit.item.title,
      group: empty
        ? recentSet.has(hit.item.id)
          ? t("search.recentOpened")
          : t("search.suggested")
        : undefined,
    }));
  });

  const itemById = (id: string) =>
    quickResults().find((h) => h.item.id === id)?.item;

  const sourcesFor = (item: LibraryItem): string[] => {
    const preferred = preferredSourceId(item, null, quickQuery());
    return itemSourceIds(item, preferred);
  };

  const targetSourceIdFor = (item: LibraryItem): string | undefined => {
    const ids = sourcesFor(item);
    const chosen = selectedSources()[item.id];
    if (chosen && ids.includes(chosen)) return chosen;
    return ids[0];
  };

  const setTargetSource = (itemId: string, sourceId: string) => {
    selectedSources.update((prev) => ({ ...prev, [itemId]: sourceId }));
  };

  const activeItem = computed<LibraryItem | undefined>(() => {
    const list = quickResults();
    const hid = highlightedId();
    if (hid) {
      const match = list.find((h) => h.item.id === hid);
      if (match) return match.item;
    }
    return list[0]?.item;
  });

  const activeSourceIds = computed<string[]>(() => {
    const item = activeItem();
    return item ? sourcesFor(item) : [];
  });

  const cycleActiveSource = () => {
    const item = activeItem();
    if (!item) return;
    const ids = sourcesFor(item);
    if (ids.length <= 1) return;
    const curr = targetSourceIdFor(item);
    const idx = curr ? ids.indexOf(curr) : -1;
    const next = ids[(idx + 1) % ids.length]!;
    setTargetSource(item.id, next);
  };

  effect(() => {
    if (!quickOpen() || launchDialog() || activeSourceIds().length <= 1) return;
    const unbindTab = keymap.bind(
      "tab",
      () => {
        cycleActiveSource();
      },
      { when: "always", overFocused: true, scope: "app" },
    );
    cleanup(() => unbindTab());
  });

  const activeTargetSummary = computed(() => {
    const item = activeItem();
    if (!item) return null;
    const sid = targetSourceIdFor(item);
    const src = sid ? sourceById(sid) : undefined;
    const plan = planLaunch(src, item.url);
    if (!src || !sid) {
      return {
        warning: false,
        text: t("quick.enterOpensDefault"),
        source: undefined,
      };
    }
    const label = formatDistinctSourceLabel(sid);
    if (plan.capability === "profile") {
      return {
        warning: false,
        text: t("quick.enterOpensProfile", {
          target: label,
          profile: plan.profileDir ?? src.profileDir,
        }),
        source: src,
      };
    }
    if (plan.capability === "browser") {
      return {
        warning: true,
        text: t("quick.enterConfirmBrowser", {
          source: label,
          browser: plan.browserLabel ?? label,
        }),
        source: src,
      };
    }
    return {
      warning: true,
      text: t("quick.enterConfirmUnsupported", { source: label }),
      source: src,
    };
  });

  return (
    <View
      testID="quick-search-panel"
      class="relative flex-1 overflow-hidden rounded-(--radius) border border-border bg-popover shadow-md"
    >
      <Command
        items={commandItems()}
        query={quickQuery()}
        filterable={false}
        autoFocus
        placeholder={t("search.quickPlaceholder")}
        accessibilityLabel={t("actions.quickSearch")}
        onQueryChange={(e) => setQuickQuery(e.query)}
        onHighlightChange={(e) => highlightedId.set(e.highlighted)}
        onSelect={(e) => {
          if (launchDialog()?.surface === "quick") return;
          const item = itemById(e.id);
          if (!item) return;
          const sid = targetSourceIdFor(item);
          void openItem(e.id, sid, { surface: "quick" });
        }}
        onCancel={() => {
          if (launchDialog()?.surface === "quick") return;
          setQuickOpen(false);
        }}
        class="flex-1"
        searchBarClass="flex-row items-center gap-2.5 border-b border-popover-foreground/25 px-4 py-3"
        searchClass="flex-1 text-base text-popover-foreground placeholder:text-popover-foreground/60"
        listClass="flex-1 p-2"
        groupClass="px-2.5 py-1.5 text-xs tracking-widest text-popover-foreground/70"
        itemClass="rounded-(--radius) border-l-2 border-transparent px-3 py-2 focus:border-primary focus:bg-accent hover:bg-secondary"
        searchPrefix={
          <Text class="text-sm font-semibold text-popover-foreground">✦</Text>
        }
        searchSuffix={<Kbd tone="popover">⌥Space</Kbd>}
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
          const allIds = () => {
            const current = item();
            return current ? sourcesFor(current) : [];
          };
          const targetSid = () => {
            const current = item();
            return current ? targetSourceIdFor(current) : undefined;
          };
          const targetSource = () => {
            const sid = targetSid();
            return sid ? sourceById(sid) : undefined;
          };
          const plan = () => {
            const current = item();
            return planLaunch(targetSource(), current?.url ?? "");
          };
          const badgeLabel = () => {
            const sid = targetSid();
            const p = plan();
            if (!sid) return t("actions.openDefault");
            if (p.capability === "profile") return formatDistinctSourceLabel(sid);
            if (p.capability === "browser") {
              return t("quick.browserOnlyTarget", {
                browser: p.browserLabel ?? formatDistinctSourceLabel(sid),
              });
            }
            return t("quick.confirmTarget");
          };
          const badgeVariant = () =>
            plan().capability === "profile" ? "popover" : "warning";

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
              <View class="shrink-0 flex-row items-center gap-1.5">
                <If when={targetSid()}>
                  {() => (
                    <Badge
                      variant={badgeVariant()}
                      browser={targetSource()?.browser}
                      label={badgeLabel()}
                    />
                  )}
                </If>
                <If when={allIds().length > 1}>
                  <Badge
                    variant="popover"
                    label={`+${allIds().length - 1}`}
                  />
                </If>
              </View>
            </View>
          );
        }}
        footer={
          <View class="border-t border-popover-foreground/20 bg-sidebar">
            <If when={activeItem() && activeTargetSummary()}>
              {() => {
                const item = () => activeItem()!;
                const summary = () => activeTargetSummary()!;
                const ids = () => activeSourceIds();
                return (
                  <View
                    testID="quick-target-bar"
                    class="gap-1.5 border-b border-popover-foreground/15 px-4 py-2"
                  >
                    <View class="flex-row items-center gap-1.5">
                      <If when={summary().source}>
                        {(src) => <SourceDot browser={src().browser} />}
                      </If>
                      <Text
                        testID="quick-target-summary"
                        class="min-w-0 flex-1 line-clamp-1 text-xs font-medium"
                        classList={{
                          "text-warning": summary().warning,
                          "text-popover-foreground/85": !summary().warning,
                        }}
                      >
                        {summary().text}
                      </Text>
                    </View>
                    <If when={ids().length > 1}>
                      <View
                        testID="quick-source-choices"
                        class="flex-row flex-wrap items-center gap-1.5"
                      >
                        <Each of={ids()}>
                          {(sid) => {
                            const src = () => sourceById(sid());
                            const selected = () =>
                              targetSourceIdFor(item()) === sid();
                            const cap = () =>
                              planLaunch(src(), item().url).capability;
                            return (
                              <View
                                testID={`quick-source-choice-${sid()}`}
                                role="button"
                                accessibilityState={{ selected: selected() }}
                                onPress={() => setTargetSource(item().id, sid())}
                                class="flex-row items-center gap-1 rounded-full border px-2 py-0.5 transition-colors"
                                classList={{
                                  "border-primary bg-accent": selected(),
                                  "border-border bg-card/80 hover:bg-card":
                                    !selected(),
                                }}
                              >
                                <If when={src()}>
                                  {(s) => <SourceDot browser={s().browser} />}
                                </If>
                                <Text
                                  class="text-xs"
                                  classList={{
                                    "font-semibold text-accent-foreground":
                                      selected(),
                                    "text-muted-foreground": !selected(),
                                  }}
                                >
                                  {formatDistinctSourceLabel(sid())}
                                </Text>
                                <If when={cap() !== "profile"}>
                                  <Text class="text-xs text-warning">
                                    ·{" "}
                                    {cap() === "browser"
                                      ? t("launch.badgeBrowserOnly")
                                      : t("launch.badgeUnsupported")}
                                  </Text>
                                </If>
                              </View>
                            );
                          }}
                        </Each>
                      </View>
                    </If>
                  </View>
                );
              }}
            </If>
            <View class="flex-row items-center justify-between px-4 py-2">
              <View class="flex-row items-center gap-2">
                <View class="flex-row items-center gap-1">
                  <Kbd tone="popover">↵</Kbd>
                  <Text class="text-xs text-popover-foreground/80">
                    {t("quick.open")}
                  </Text>
                </View>
                <Text class="text-xs text-popover-foreground/35">|</Text>
                <View class="flex-row items-center gap-1">
                  <Kbd tone="popover">↑↓</Kbd>
                  <Text class="text-xs text-popover-foreground/80">
                    {t("quick.select")}
                  </Text>
                </View>
                <If when={activeSourceIds().length > 1}>
                  <Text class="text-xs text-popover-foreground/35">|</Text>
                  <View class="flex-row items-center gap-1">
                    <Kbd tone="popover">Tab</Kbd>
                    <Text class="text-xs text-popover-foreground/80">
                      {t("quick.switchTarget")}
                    </Text>
                  </View>
                </If>
                <Text class="text-xs text-popover-foreground/35">|</Text>
                <View class="flex-row items-center gap-1">
                  <Kbd tone="popover">Esc</Kbd>
                  <Text class="text-xs text-popover-foreground/80">
                    {t("quick.close")}
                  </Text>
                </View>
              </View>
              <Text class="font-mono text-xs text-popover-foreground/75">
                {t("quick.matches", { count: quickResults().length })}
              </Text>
            </View>
          </View>
        }
      />

      <LaunchDialog surface="quick" />
    </View>
  );
}
