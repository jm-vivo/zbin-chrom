import { computed, effect, Scroll, signal, Text, token, View, type ScrollRef } from "nsh";
import { Input, Menu, MenuItem } from "nsh/base";
import { t } from "nsh/i18n";
import { launchCapability, planLaunch } from "../core/launcher";
import { getBrowserMeta } from "../core/browsers";
import {
  compareOccurrences,
  extractUrlFragment,
  occurrenceKey,
  resolveItemOccurrence,
} from "../core/library";
import type { LibraryItem, Occurrence, Source } from "../core/types";
import {
  addTag,
  copyLink,
  formatDistinctSourceLabel,
  hideItem,
  openItem,
  removeTag,
  resolveLibraryItem,
  selectedItem,
  setActiveView,
  setNote,
  setSelectedOccurrence,
  sourceById,
  sourceFilter,
  sources,
  toggleStar,
  describePersistenceError, isItemUnsaved, retrySaveUserData, saveError, saveState,
  activeView, filterByTag, xSources, preferredSourceId,
} from "../store";
import { Hint } from "../ui/Hint";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { SourceDot } from "../ui/SourceDot";
import { TagPill } from "../ui/TagPill";
import { compactUrl, formatRelativeTime } from "./format";
import { ExtensionGuide } from "./PermissionNotice";
import { syncLabel } from "./StatusBar";
import { XPostDetail } from "./XBookmarks";

function capabilityBadgeLabel(cap: ReturnType<typeof launchCapability>): string {
  if (cap === "profile") return t("launch.badgeProfile");
  if (cap === "browser") return t("launch.badgeBrowserOnly");
  return t("launch.badgeUnsupported");
}

interface OpenMenuOption {
  key: string;
  source: Source;
  label: string;
  occurrence?: Occurrence;
}

function OpenActions(props: { item: LibraryItem }) {
  const resolved = computed(() => resolveLibraryItem(props.item));
  const target = computed(() => {
    const id = resolved().sourceId;
    return id ? sourceById(id) : undefined;
  });
  const plan = computed(() => planLaunch(target(), props.item.url));
  const action = () => {
    if (props.item.xPost) return t("x.openPost");
    const src = target();
    const p = plan();
    if (!src) return t("actions.openDefault");
    if (p.capability === "profile") {
      return t("rail.openWith", { browser: formatDistinctSourceLabel(src.id) });
    }
    if (p.capability === "browser") {
      return t("rail.openWith", {
        browser: p.browserLabel ?? getBrowserMeta(src.browser).shortLabel,
      });
    }
    return t("actions.openDefault");
  };
  const hint = () => {
    const src = target();
    const p = plan();
    if (!src) return { warning: false, text: t("launch.hintDefault") };
    if (p.capability === "profile") {
      return {
        warning: false,
        text: t("launch.hintProfile", {
          target: formatDistinctSourceLabel(src.id),
          profile: p.profileDir ?? src.profileDir,
        }),
      };
    }
    if (p.capability === "browser") {
      return {
        warning: true,
        text: t("launch.hintBrowserOnly", {
          browser: p.browserLabel ?? getBrowserMeta(src.browser).shortLabel,
          source: formatDistinctSourceLabel(src.id),
        }),
      };
    }
    return {
      warning: true,
      text: t("launch.hintUnsupported", {
        source: formatDistinctSourceLabel(src.id),
      }),
    };
  };
  const menuOptions = computed<OpenMenuOption[]>(() => {
    const out: OpenMenuOption[] = [];
    for (const src of sources().filter((s) => s.enabled && (s.origin !== "x" || props.item.occurrences.some(o => o.sourceId === s.id)))) {
      const srcResolved = resolveItemOccurrence(props.item, { sourceId: src.id });
      if (srcResolved.occurrence?.sourceId === src.id && srcResolved.hasMultipleVariants) {
        for (const occ of srcResolved.variants) {
          const suffix = extractUrlFragment(occ.url) ?? compactUrl(occ.url);
          out.push({
            key: `${src.id}:${occ.guid}`,
            source: src,
            label: `${formatDistinctSourceLabel(src.id)} · ${suffix}`,
            occurrence: occ,
          });
        }
      } else {
        out.push({
          key: src.id,
          source: src,
          label: formatDistinctSourceLabel(src.id),
        });
      }
    }
    return out;
  });

  return (
    <View testID="inspector-actions" class="shrink-0 gap-1.5 px-3.5 pb-4 pt-2">
      <View
        testID="inspector-launch-hint"
        tooltip={<Hint text={hint().text} />}
        class="flex-row items-center gap-1.5 px-0.5"
      >
        <If when={target()}>{(s) => <SourceDot browser={s().browser} />}</If>
        <Text
          class="min-w-0 flex-1 line-clamp-1 text-xs"
          classList={{
            "font-medium text-warning": hint().warning,
            "text-muted-foreground": !hint().warning,
          }}
        >
          {hint().text}
        </Text>
      </View>
      <View class="flex-row items-center gap-2">
      <View class="h-10 min-w-0 flex-1 flex-row items-center rounded-xl bg-primary"
        style={{ boxShadow: `0 3px 10px ${token("button-shadow")}` }}>
        <View testID="inspector-open-btn" role="button" tooltip={<Hint text={`${action()}\n${resolved().url}`} />} accessibilityLabel={action()}
          class="h-full min-w-0 flex-1 items-center justify-center rounded-l-xl px-2 hover:bg-card/10"
          onPress={() => void openItem(props.item.id, { sourceId: target()?.id, occurrence: resolved().occurrence })}>
          <Text class="line-clamp-1 text-sm font-semibold text-primary-foreground">{action()}</Text>
        </View>
        <Menu
          placement="top" align="end"
          popupClass="min-w-44 rounded-xl border border-border bg-popover p-1 shadow-md"
          trigger={
            <View testID="inspector-open-menu" role="button" accessibilityLabel={t("actions.openIn")}
              tooltip={<Hint text={t("actions.openIn")} />} class="h-7 w-8 items-center justify-center border-l border-card/35 hover:bg-card/10">
              <Text class="text-sm text-primary-foreground">▾</Text>
            </View>
          }
        >
          <Each of={menuOptions()}>
            {(opt) => (
              <MenuItem testID={`inspector-open-option-${opt().key}`} class="flex-row items-center gap-2 rounded-lg px-3 py-2 hover:bg-accent focus:bg-accent"
                onSelect={() => {
                  const occ = opt().occurrence;
                  if (occ) {
                    setSelectedOccurrence(props.item.id, occ);
                    void openItem(props.item.id, { sourceId: opt().source.id, occurrence: occ });
                  } else {
                    void openItem(props.item.id, opt().source.id);
                  }
                }}>
                <SourceDot browser={opt().source.browser} />
                <Text class="max-w-64 text-xs text-popover-foreground">{opt().label} · {capabilityBadgeLabel(launchCapability(opt().source))}</Text>
              </MenuItem>
            )}
          </Each>
            <MenuItem
              testID="inspector-open-default-item"
              class="mt-0.5 flex-row items-center gap-2 border-t border-border px-3 py-2 hover:bg-accent focus:bg-accent"
              onSelect={() => void openItem(props.item.id, undefined, { surface: "main", mode: "default", confirmed: true })}
            >
              <Text class="text-xs text-muted-foreground">↗</Text>
              <Text class="text-xs text-popover-foreground">{t("inspector.openDefaultBrowser")}</Text>
            </MenuItem>
        </Menu>
      </View>
      <View testID="inspector-copy-btn" role="button" class="h-10 items-center justify-center rounded-xl bg-secondary px-3 hover:bg-muted"
        onPress={() => void copyLink(props.item.id, "url")}>
        <Text class="text-xs font-semibold text-secondary-foreground">{t("actions.copyUrl")}</Text>
      </View>
      </View>
    </View>
  );
}

export function Inspector() {
  const tagDraft = signal("");
  const currentId = computed(() => selectedItem()?.id);
  const lastSync = () => {
    const item = selectedItem();
    if (item?.xPost) {
      const source = sourceById(preferredSourceId(item) ?? "");
      if (source?.origin === "x" && source.lastSyncedAt) {
        return t("status.synced", { time: formatRelativeTime(source.lastSyncedAt) });
      }
    }
    return syncLabel();
  };
  let content: ScrollRef | undefined;
  effect(() => {
    if (currentId()) content?.scrollTo({ y: 0, animated: false });
    tagDraft.set("");
  });
  const submitTag = () => {
    const item = selectedItem();
    const value = tagDraft().trim();
    if (!item || !value) return;
    addTag(item.id, value);
    tagDraft.set("");
  };

  return (
    <View testID="inspector-panel" class="flex-1 rounded-2xl border border-card bg-card/90"
      style={{ boxShadow: `0 6px 20px ${token("soft-shadow")}` }}>
      <View class="flex-row items-center justify-between gap-2 px-4 pt-3">
        <Text class="min-w-0 flex-1 line-clamp-1 text-xs text-muted-foreground">
          {t("app.name")} · {lastSync()}
        </Text>
        <If when={selectedItem()}>
          {(item) => (
            <View class="flex-row items-center gap-1.5">
              <If when={saveError() && isItemUnsaved(item().id)}>
                <View testID="inspector-unsaved-badge">
                  <Badge label={t("persistence.unsavedBadge")} variant="destructive" />
                </View>
              </If>
              <View testID="inspector-star" role="button" accessibilityLabel={t("rail.toggleStar")}
                accessibilityState={{ selected: item().starred }}
                onPress={() => toggleStar(item().id)} class="h-7 w-7 items-center justify-center rounded-lg hover:bg-secondary">
                <Text class="text-lg" classList={{
                  "text-star": item().starred, "text-muted-foreground": !item().starred,
                }}>{item().starred ? "★" : "☆"}</Text>
              </View>
            </View>
          )}
        </If>
      </View>
      <If when={selectedItem()} else={
        <If when={sources().length === 0 || (activeView() === "x" && xSources().length === 0)} else={
          <View class="flex-1 items-center justify-center p-5">
            <Text class="text-sm text-muted-foreground">{t("inspector.empty")}</Text>
          </View>
        }>
          <Scroll class="flex-1"><ExtensionGuide x={activeView() === "x"} /></Scroll>
        </If>
      }>
        {(item) => {
          const resolved = computed(() => resolveLibraryItem(item()));
          const hasDistinctUrls = computed(
            () => new Set(item().occurrences.map((o) => o.url)).size >= 2,
          );
          const orderedOccurrences = computed(() => {
            const activeSource = sourceFilter();
            return [...item().occurrences].sort((a, b) => {
              if (activeSource) {
                const aMatch = a.sourceId === activeSource ? 1 : 0;
                const bMatch = b.sourceId === activeSource ? 1 : 0;
                if (aMatch !== bMatch) return bMatch - aMatch;
              }
              return compareOccurrences(a, b);
            });
          });

          return (
            <View class="min-h-0 flex-1">
              <Scroll ref={(ref) => { content = ref; }} class="min-h-0 flex-1" contentClass="gap-4 px-4 py-2">
              <If when={saveError()}>
                {(err) => (
                  <View
                    testID="inspector-save-error"
                    class="gap-2 rounded-xl border border-destructive/45 bg-destructive/5 p-2.5"
                  >
                    <Text class="text-xs font-medium text-destructive">
                      ⚠ {isItemUnsaved(item().id)
                        ? t("persistence.itemUnsavedHint", {
                            reason: describePersistenceError(err()),
                          })
                        : t("persistence.unsavedHint", {
                            reason: describePersistenceError(err()),
                          })}
                    </Text>
                    <View class="flex-row">
                      <Button
                        testID="inspector-retry-save-btn"
                        size="sm"
                        variant="destructive"
                        disabled={saveState() === "saving"}
                        label={
                          saveState() === "saving"
                            ? t("persistence.retrying")
                            : t("persistence.retrySave")
                        }
                        onPress={() => {
                          void retrySaveUserData();
                        }}
                      />
                    </View>
                  </View>
                )}
              </If>
                <View class="gap-1.5">
                <If when={item().xPost} else={
                  <Text testID="inspector-title" class="text-lg font-bold leading-snug text-foreground">
                    {item().title}
                  </Text>
                }>
                  <XPostDetail item={item()} />
                </If>
                  <View selectable tooltip={<Hint text={resolved().url} />}>
                    <Text testID="inspector-url" class="line-clamp-3 font-mono text-xs leading-5 text-primary">
                      {resolved().url}
                    </Text>
                  </View>
                  <If when={item().health === "dead"}>
                    <Badge label={t("inspector.dead")} variant="destructive" />
                  </If>
                </View>

                <View testID="inspector-locations" class="gap-1 rounded-xl bg-mist p-2">
                  <Each of={orderedOccurrences()}>
                    {(occ) => {
                      const folder = () => `/${occ().folderPath.join("/")}`;
                      const label = () => formatDistinctSourceLabel(occ().sourceId);
                      const fragment = () => extractUrlFragment(occ().url);
                      const isActive = () =>
                        Boolean(resolved().occurrence) &&
                        occurrenceKey(resolved().occurrence!) === occurrenceKey(occ());
                      return (
                        <View
                          testID={`inspector-occurrence-${occ().sourceId}-${occ().guid}`}
                          role="button"
                          accessibilityState={{ selected: isActive() }}
                          accessibilityLabel={`${t("inspector.open")} ${label()} ${fragment() ?? compactUrl(occ().url)}`}
                          tooltip={<Hint text={`${label()}  ${folder()}\n${occ().title}\n${occ().url}`} />}
                          onPress={() => {
                            if (!sourceFilter() || occ().sourceId === sourceFilter()) {
                              setSelectedOccurrence(item().id, occ());
                            }
                            void openItem(item().id, {
                              sourceId: occ().sourceId,
                              occurrence: occ(),
                            });
                          }}
                          class="gap-1 rounded-lg border px-1.5 py-1.5 transition-colors"
                          classList={{
                            "border-primary/30 bg-card": isActive() && item().occurrences.length >= 2,
                            "border-transparent hover:bg-accent": !isActive() || item().occurrences.length < 2,
                          }}
                        >
                          <View class="flex-row items-center gap-1.5">
                            <If when={sourceById(occ().sourceId)}>{(s) => <SourceDot browser={s().browser} />}</If>
                            <Text class="max-w-36 shrink line-clamp-1 text-xs font-medium text-foreground">{label()}</Text>
                            <If when={isActive() && item().occurrences.length >= 2}>
                              <Text class="shrink-0 rounded bg-accent px-1 py-0.5 text-[10px] font-semibold text-primary">
                                {t("inspector.activeVariant")}
                              </Text>
                            </If>
                            <Text class="min-w-0 flex-1 line-clamp-1 text-right text-xs text-muted-foreground">{folder()}</Text>
                          </View>
                          <If when={hasDistinctUrls()}>
                            <View class="flex-row items-center gap-1.5">
                              <If when={fragment()}>
                                {(frag) => (
                                  <Text class="shrink-0 rounded bg-accent px-1 py-0.5 font-mono text-[11px] font-semibold text-primary">
                                    {frag()}
                                  </Text>
                                )}
                              </If>
                              <Text class="min-w-0 flex-1 line-clamp-1 font-mono text-[11px] text-muted-foreground">
                                {compactUrl(occ().url)}
                              </Text>
                              <View
                                testID={`inspector-occurrence-copy-${occ().sourceId}-${occ().guid}`}
                                role="button"
                                accessibilityLabel={t("inspector.copyOccurrence")}
                                tooltip={<Hint text={t("inspector.copyOccurrence")} />}
                                onPress={() => {
                                  if (!sourceFilter() || occ().sourceId === sourceFilter()) {
                                    setSelectedOccurrence(item().id, occ());
                                  }
                                  void copyLink(item().id, "url", {
                                    sourceId: occ().sourceId,
                                    occurrence: occ(),
                                  });
                                }}
                                class="h-5 w-5 shrink-0 items-center justify-center rounded hover:bg-secondary"
                              >
                                <Text class="text-[11px] text-muted-foreground">⧉</Text>
                              </View>
                            </View>
                          </If>
                          <If when={occ().title !== item().title}>
                            <Text class="line-clamp-1 text-xs text-muted-foreground">{t("inspector.original", { title: occ().title })}</Text>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>

                <View class="gap-1.5">
                  <Text class="text-xs font-semibold text-sidebar-foreground">{t("inspector.note")}</Text>
                  <Input testID="inspector-note" multiline value={item().note ?? ""}
                    placeholder={t("inspector.notePlaceholder")}
                    onChange={(e) => setNote(item().id, e.value)}
                    class="h-20 rounded-xl border border-transparent bg-mist px-2.5 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary/40" />
                </View>

                <View class="gap-2">
                  <Text class="text-xs font-semibold text-sidebar-foreground">{t("inspector.tags")}</Text>
                  <If when={item().tags.length > 0}>
                    <View class="flex-row flex-wrap gap-1.5">
                      <Each of={item().tags}>
                        {(tag) => (
                          <TagPill tag={tag()} emphasis="tinted" onPress={() => filterByTag(tag())}
                            onRemove={() => removeTag(item().id, tag())} />
                        )}
                      </Each>
                    </View>
                  </If>
                  <View class="flex-row items-center rounded-xl border border-border px-1 py-1 focus-within:border-primary/40">
                    <Input testID="inspector-tag-input" value={tagDraft()}
                      placeholder={t("inspector.addTagPlaceholder")} submitBehavior="submit"
                      onChange={(e) => tagDraft.set(e.value)} onSubmit={submitTag}
                      class="min-w-0 flex-1 px-1.5 text-xs text-foreground placeholder:text-muted-foreground" />
                    <View testID="inspector-tag-add" role="button" onPress={submitTag}
                      class="rounded-lg bg-accent px-2.5 py-1 hover:bg-primary/15">
                      <Text class="text-xs font-medium text-accent-foreground">{t("inspector.add")}</Text>
                    </View>
                  </View>
                </View>

                <View class="gap-1.5">
                  <Text class="text-xs text-muted-foreground">{t("inspector.added", { time: formatRelativeTime(item().dateAdded) })}</Text>
                  <If when={item().dateLastUsed}>
                    {(used) => <Text class="text-xs text-muted-foreground">{t("inspector.visited", { time: formatRelativeTime(used()) })}</Text>}
                  </If>
                  <If when={item().canonicalUrl !== resolved().url}>
                    <View selectable tooltip={<Hint text={item().canonicalUrl} />}>
                      <Text class="line-clamp-2 text-xs text-muted-foreground">
                        {t("inspector.canonicalUrl")} · {item().canonicalUrl}
                      </Text>
                    </View>
                  </If>
                </View>
                <View class="flex-row flex-wrap items-center justify-between">
                  <Button size="sm" variant="ghost" label={t("actions.copyMarkdown")} onPress={() => void copyLink(item().id, "markdown")} />
                  <Button size="sm" variant="ghost" label={t("inspector.hide")} onPress={() => hideItem(item().id)} />
                </View>
              </Scroll>
              <OpenActions item={item()} />
            </View>
          );
        }}
      </If>
    </View>
  );
}
