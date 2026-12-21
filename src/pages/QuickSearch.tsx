import { cleanup, keymap, computed, effect, signal, Text, View } from "nsh";
import { Command, type CommandItem } from "nsh/base";
import { t } from "nsh/i18n";
import { LaunchDialog } from "../components/LaunchDialog";
import { planLaunch } from "../core/launcher";
import { SourceDot } from "../ui/SourceDot";
import { compactUrl } from "../components/format";
import { extractUrlFragment, type ResolvedOccurrence } from "../core/library";
import type { LibraryItem, Occurrence } from "../core/types";
import {
  copyLink,
  formatSourceLabel, formatDistinctSourceLabel, formatLaunchTarget, itemSourceIds, launchDialog, recentOpenedIds,
  openItem,
  openShortcutSettings,
  quickOpen,
  quickQuery,
  quickResults,
  quickShortcutBoundDisplay,
  quickShortcutError,
  quickShortcutStatus,
  resolveQuickItem,
  setQuickOpen,
  setQuickQuery,
  sourceById,
} from "../store";
import { Badge, Kbd } from "../ui/Badge";
import { Hint } from "../ui/Hint";

type QuickEntry =
  | {
      id: string;
      kind: "item";
      item: LibraryItem;
      resolved: ResolvedOccurrence;
      expanded: boolean;
      group?: string;
    }
  | {
      id: string;
      kind: "variant";
      item: LibraryItem;
      occurrence: Occurrence;
      group?: string;
    };

export function QuickSearch() {
  const highlightedId = signal<string | null>(null);
  const selectedSources = signal<Record<string, string>>({});

  effect(() => {
    quickQuery();
    quickOpen();
    selectedSources.set({});
    highlightedId.set(null);
  });

  const expandedIds = signal<ReadonlySet<string>>(new Set());

  effect(() => {
    if (!quickOpen()) {
      expandedIds.set(new Set());
    }
  });

  const toggleExpanded = (itemId: string) => {
    expandedIds.update((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  };

  const quickEntries = computed<QuickEntry[]>(() => {
    const empty = quickQuery().trim().length === 0;
    const recent = new Set(recentOpenedIds());
    const expanded = expandedIds();
    const out: QuickEntry[] = [];

    for (const hit of quickResults()) {
      const groupLabel = empty ? t(recent.has(hit.item.id) ? "search.recentOpened" : "search.suggested") : undefined;
      const chosen = selectedSources()[hit.item.id];
      const resolved = resolveQuickItem(hit.item, chosen ? { sourceId: chosen, allowedSourceIds: null } : {});
      const isExpanded =
        resolved.hasMultipleVariants && expanded.has(hit.item.id);
      out.push({
        id: `item:${hit.item.id}`,
        kind: "item",
        item: hit.item,
        resolved,
        expanded: isExpanded,
        group: groupLabel,
      });

      if (isExpanded) {
        for (const occ of resolved.variants) {
          out.push({
            id: `variant:${hit.item.id}:${occ.sourceId}:${occ.guid}`,
            kind: "variant",
            item: hit.item,
            occurrence: occ,
            group: groupLabel,
          });
        }
      }
    }

    return out;
  });

  const commandItems = computed<CommandItem[]>(() =>
    quickEntries().map((entry) => ({
      id: entry.id,
      label:
        entry.kind === "item"
          ? entry.item.title
          : entry.occurrence.title || entry.item.title,
      group: entry.group,
    })),
  );

  const entryById = (id: string) => quickEntries().find((e) => e.id === id);

  const sourcesFor = (item: LibraryItem): string[] => {
    const preferred = resolveQuickItem(item).sourceId;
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
      const match = entryById(hid);
      if (match) return match.item;
    }
    return list[0]?.item;
  });

  const activeSourceIds = computed<string[]>(() => {
    const item = activeItem();
    if (!item) return [];
    const ids = sourcesFor(item);
    if (ids.length < 2 || item.occurrences.some((o) => o.url !== item.url)) return ids;

    // Multiple synced copies need no switcher if both the URL and the
    // actual browser destination are identical. Keep distinct profiles.
    const targets = new Set(ids.map((id) => {
      const plan = planLaunch(sourceById(id), item.url);
      if (plan.capability === "profile") return `profile:${id}`;
      return plan.capability === "browser" ? plan.appName : "default";
    }));
    return targets.size === 1 ? ids.slice(0, 1) : ids;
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
    const highlighted = entryById(highlightedId() ?? "");
    const sid = highlighted?.kind === "variant" ? highlighted.occurrence.sourceId : targetSourceIdFor(item);
    const src = sid ? sourceById(sid) : undefined;
    const plan = planLaunch(src, item.url);
    if (!src || plan.capability === "default") {
      return { text: t("quick.enterOpensDefault"), source: undefined };
    }
    return {
      text: plan.capability === "profile"
        ? t("quick.enterOpensProfile", {
            target: formatDistinctSourceLabel(src.id),
            profile: plan.profileDir ?? src.profileDir,
          })
        : t("quick.enterOpensBrowser", { browser: formatLaunchTarget(src.id) }),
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
          if (launchDialog()) return;
          const entry = entryById(e.id);
          if (!entry) return;

          if (entry.kind === "variant") {
            void openItem(entry.item.id, {
              sourceId: entry.occurrence.sourceId,
              occurrence: entry.occurrence,
            });
          } else {
            void openItem(entry.item.id, {
              sourceId: entry.resolved.sourceId,
              occurrence: entry.resolved.occurrence,
            });
          }
        }}
        onCancel={() => { if (!launchDialog()) setQuickOpen(false); }}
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
        renderItem={(cmdEntry) => {
          const current = () => entryById(cmdEntry.id);

          return (
            <If when={current()}>
              {(entry) => (
                <If
                  when={entry().kind === "variant"}
                  else={
                    <View
                      testID={`quick-item-${entry().item.id}`}
                      class="flex-1 flex-row items-center justify-between gap-2.5"
                    >
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="line-clamp-1 text-sm font-semibold text-popover-foreground">
                          {entry().item.title}
                        </Text>
                        <Text class="line-clamp-1 font-mono text-xs text-popover-foreground/70">
                          {compactUrl(
                            entry().kind === "item"
                              ? (entry() as Extract<QuickEntry, { kind: "item" }>).resolved.url
                              : entry().item.url,
                          )}
                        </Text>
                      </View>
                      <View class="shrink-0 flex-row items-center gap-1.5">
                        <If
                          when={
                            entry().kind === "item" &&
                            (entry() as Extract<QuickEntry, { kind: "item" }>).resolved
                              .hasMultipleVariants
                          }
                        >
                          {() => {
                            const itemEntry = () =>
                              entry() as Extract<QuickEntry, { kind: "item" }>;
                            const count = () => itemEntry().resolved.variants.length;
                            const isExp = () => itemEntry().expanded;
                            return (
                              <View
                                testID={`quick-variants-toggle-${itemEntry().item.id}`}
                                role="button"
                                accessibilityState={{ expanded: isExp() }}
                                accessibilityLabel={
                                  isExp()
                                    ? t("rail.collapseVariants")
                                    : t("rail.expandVariants", { count: count() })
                                }
                                tooltip={
                                  <Hint
                                    text={
                                      isExp()
                                        ? t("rail.collapseVariants")
                                        : t("rail.expandVariants", { count: count() })
                                    }
                                  />
                                }
                                onPress={() => toggleExpanded(itemEntry().item.id)}
                                class="rounded-md bg-popover-foreground/15 px-1.5 py-0.5 hover:bg-popover-foreground/25"
                              >
                                <Text class="text-[11px] font-medium text-popover-foreground">
                                  {t("rail.urlVariants", { count: count() })} {isExp() ? "▴" : "▾"}
                                </Text>
                              </View>
                            );
                          }}
                        </If>
                        <If
                          when={
                            entry().kind === "item"
                              ? (entry() as Extract<QuickEntry, { kind: "item" }>).resolved
                                  .sourceId
                              : undefined
                          }
                        >
                          {(sid) => (
                            <Badge
                              variant="popover"
                              browser={sourceById(sid())?.browser}
                              label={formatLaunchTarget(sid())}
                            />
                          )}
                        </If>
                      </View>
                    </View>
                  }
                >
                  {() => {
                    const variantEntry = () =>
                      entry() as Extract<QuickEntry, { kind: "variant" }>;
                    const occ = () => variantEntry().occurrence;
                    const frag = () => extractUrlFragment(occ().url);
                    return (
                      <View
                        testID={`quick-variant-${variantEntry().item.id}-${occ().sourceId}-${occ().guid}`}
                        class="flex-1 flex-row items-center justify-between gap-2 pl-4"
                      >
                        <View class="min-w-0 flex-1 flex-row items-center gap-1.5">
                          <If when={frag()}>
                            {(f) => (
                              <Text class="shrink-0 rounded bg-primary/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
                                {f()}
                              </Text>
                            )}
                          </If>
                          <Text class="min-w-0 flex-1 line-clamp-1 font-mono text-xs text-popover-foreground/85">
                            {compactUrl(occ().url)}
                          </Text>
                        </View>
                        <View class="shrink-0 flex-row items-center gap-1.5">
                          <View
                            testID={`quick-variant-copy-${variantEntry().item.id}-${occ().sourceId}-${occ().guid}`}
                            role="button"
                            accessibilityLabel={t("inspector.copyOccurrence")}
                            tooltip={<Hint text={t("inspector.copyOccurrence")} />}
                            onPress={() =>
                              void copyLink(variantEntry().item.id, "url", {
                                sourceId: occ().sourceId,
                                occurrence: occ(),
                              })
                            }
                            class="h-6 w-6 items-center justify-center rounded-md hover:bg-popover-foreground/15"
                          >
                            <Text class="text-xs text-popover-foreground/80">⧉</Text>
                          </View>
                          <Badge
                            variant="popover"
                            browser={sourceById(occ().sourceId)?.browser}
                            label={formatSourceLabel(occ().sourceId)}
                          />
                        </View>
                      </View>
                    );
                  }}
                </If>
              )}
            </If>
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
                        class="min-w-0 flex-1 line-clamp-1 text-xs font-medium text-popover-foreground/85"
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
                                  <Text class="text-xs text-muted-foreground">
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
            <If when={quickShortcutStatus() === "conflict" || quickShortcutStatus() === "error"}>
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
