import { computed, effect, Scroll, signal, Text, token, View, type ScrollRef } from "nsh";
import { Dialog, Input, Menu, MenuItem } from "nsh/base";
import { t } from "nsh/i18n";
import { fnv1aHex } from "../core/hash";
import { canOpenInDefaultBrowser, launchCapability, planLaunch } from "../core/launcher";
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
  formatLaunchTarget,
  hideItem,
  isItemSummaryManual,
  isItemTitleManual,
  openItem,
  removeTag,
  resetCustomTitle,
  resolveLibraryItem,
  restoreItem,
  selectedId,
  selectedItem,
  setActiveView,
  setCustomTitle,
  setManualSummary,
  setNote,
  setSelectedId,
  setSelectedOccurrence,
  unlockSummary,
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
import { refreshLabel } from "./StatusBar";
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
  const plan = computed(() => planLaunch(target(), resolved().url));
  const action = () => {
    if (props.item.xPost) return t("x.openPost");
    if (plan().capability === "default") return t("actions.openDefault");
    return t("rail.openWith", { browser: formatLaunchTarget(resolved().sourceId) });
  };
  const hint = () => {
    const src = target();
    const p = plan();
    if (!src || p.capability === "default") return t("launch.hintDefault");
    if (p.capability === "browser") {
      return t("launch.hintBrowserOnly", { browser: formatLaunchTarget(src.id) });
    }
    return t("launch.hintProfile", {
      target: formatDistinctSourceLabel(src.id),
      profile: p.profileDir ?? src.profileDir,
    });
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
        tooltip={<Hint text={hint()} />}
        class="flex-row items-center gap-1.5 px-0.5"
      >
        <If when={target()}>{(s) => <SourceDot browser={s().browser} />}</If>
        <Text class="min-w-0 flex-1 line-clamp-1 text-xs text-muted-foreground">
          {hint()}
        </Text>
      </View>
      <View class="flex-row items-center gap-2">
      <View class="h-10 min-w-0 flex-1 flex-row items-center rounded-xl bg-primary"
        style={{ boxShadow: `0 3px 10px ${token("button-shadow")}` }}>
        <View testID="inspector-open-btn" role="button" tooltip={<Hint text={`${action()}\n${resolved().url}`} />} accessibilityLabel={action()}
          class="h-full min-w-0 flex-1 items-center justify-center rounded-l-xl px-2 hover:bg-card/10"
          onPress={() => void openItem(props.item.id, { surface: "main" })}>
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
          <Each of={menuOptions()} key={(opt) => opt.key}>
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
          <If when={canOpenInDefaultBrowser(resolved().url)}>
            <MenuItem
              testID="inspector-open-default-item"
              class="mt-0.5 flex-row items-center gap-2 border-t border-border px-3 py-2 hover:bg-accent focus:bg-accent"
              onSelect={() => void openItem(props.item.id, undefined, { surface: "main", mode: "default" })}
            >
              <Text class="text-xs text-muted-foreground">↗</Text>
              <Text class="text-xs text-popover-foreground">{t("inspector.openDefaultBrowser")}</Text>
            </MenuItem>
          </If>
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
  const confirmHideOpen = signal(false);
  const tagDraft = signal("");
  const editingTitle = signal(false);
  const titleDraft = signal("");
  const editingSummary = signal(false);
  const summaryDraft = signal("");
  let lastItemId: string | undefined;
  const currentId = computed(() => selectedItem()?.id);
  const lastSync = () => {
    const item = selectedItem();
    if (item?.xPost) {
      const source = sourceById(preferredSourceId(item) ?? "");
      if (source?.origin === "x" && source.lastSyncedAt) {
        return t("status.synced", { time: formatRelativeTime(source.lastSyncedAt) });
      }
    }
    return refreshLabel();
  };
  let content: ScrollRef | undefined;
  effect(() => {
    const item = selectedItem();
    const id = item?.id;
    if (id !== lastItemId) {
      lastItemId = id;
      if (id) content?.scrollTo({ y: 0, animated: false });
      tagDraft.set("");
      editingTitle.set(false);
      titleDraft.set("");
      editingSummary.set(false);
      summaryDraft.set("");
    }
  });
  const pinSelection = (id: string) => {
    if (selectedId() !== id) {
      setSelectedId(id);
    }
  };
  const submitTag = () => {
    const item = selectedItem();
    const value = tagDraft().trim();
    if (!item || !value) return;
    pinSelection(item.id);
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
                onPress={() => {
                  pinSelection(item().id);
                  toggleStar(item().id);
                }} class="h-7 w-7 items-center justify-center rounded-lg hover:bg-secondary">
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
                {(() => {
                  const postHash = () => item().xPost ? fnv1aHex(item().xPost!.text) : undefined;
                  const titleManual = () => isItemTitleManual(item().id, postHash());
                  const beginEditTitle = () => {
                    pinSelection(item().id);
                    titleDraft.set(item().title);
                    editingTitle.set(true);
                  };
                  const commitTitle = () => {
                    setCustomTitle(item().id, titleDraft(), { postHash: postHash() });
                    editingTitle.set(false);
                  };
                  return (
                    <View class="gap-1.5">
                      <If when={editingTitle()} else={
                        <View class="gap-1.5">
                          <If when={item().xPost} else={
                            <View class="gap-1">
                              <View
                                role="button"
                                tooltip={<Hint text={t("inspector.editTitleHint")} />}
                                onPress={beginEditTitle}
                                class="rounded-lg px-1 py-0.5 -mx-1 hover:bg-mist"
                              >
                                <Text testID="inspector-title" class="text-lg font-bold leading-snug text-foreground">
                                  {item().title}
                                </Text>
                              </View>
                              <If when={titleManual()}>
                                <View class="flex-row flex-wrap items-center gap-1.5">
                                  <Badge testID="inspector-title-manual-badge" label={t("inspector.manualBadge")} variant="accent" />
                                  <View
                                    testID="inspector-title-reset"
                                    role="button"
                                    onPress={() => resetCustomTitle(item().id, { postHash: postHash() })}
                                    class="rounded-md px-1.5 py-0.5 hover:bg-secondary"
                                  >
                                    <Text class="text-[11px] text-muted-foreground">
                                      {t("inspector.resetTitle")}
                                    </Text>
                                  </View>
                                </View>
                              </If>
                            </View>
                          }>
                            <XPostDetail
                              item={item()}
                              onEditTitle={beginEditTitle}
                              titleManual={titleManual()}
                              onResetTitle={() => resetCustomTitle(item().id, { postHash: postHash() })}
                            />
                          </If>
                        </View>
                      }>
                        <View class="gap-1.5">
                          <Input
                            testID="inspector-title-input"
                            value={titleDraft()}
                            placeholder={t("inspector.titlePlaceholder")}
                            submitBehavior="submit"
                            onChange={(e) => titleDraft.set(e.value)}
                            onSubmit={commitTitle}
                            class="rounded-xl border border-primary/40 bg-mist px-2.5 py-1.5 text-sm font-medium text-foreground placeholder:text-muted-foreground"
                          />
                          <View class="flex-row items-center gap-1.5">
                            <Button testID="inspector-title-save" size="sm" variant="primary" label={t("inspector.saveTitle")} onPress={commitTitle} />
                            <Button testID="inspector-title-cancel" size="sm" variant="ghost" label={t("inspector.cancelEdit")} onPress={() => editingTitle.set(false)} />
                          </View>
                        </View>
                      </If>
                    </View>
                  );
                })()}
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
                  <Each of={orderedOccurrences()} key={(occ) => occurrenceKey(occ)}>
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

                {(() => {
                  const postHash = () => item().xPost ? fnv1aHex(item().xPost!.text) : undefined;
                  const summaryManual = () => isItemSummaryManual(item().id, postHash());
                  const beginEditSummary = () => {
                    pinSelection(item().id);
                    summaryDraft.set(item().aiSummary ?? "");
                    editingSummary.set(true);
                  };
                  const commitSummary = () => {
                    setManualSummary(item().id, summaryDraft(), { postHash: postHash() });
                    editingSummary.set(false);
                  };
                  return (
                    <View class="gap-3">
                      <If when={editingSummary()} else={
                        <If when={item().aiSummary}>
                          {(summaryText) => (
                            <View class="gap-1 rounded-xl bg-accent/55 px-3 py-2">
                              <View class="flex-row flex-wrap items-center justify-between gap-1">
                                <Text class="text-[11px] font-semibold text-accent-foreground">
                                  {t("inspector.summary")}
                                </Text>
                                <If when={summaryManual()}>
                                  <View class="flex-row items-center gap-1.5">
                                    <Badge testID="inspector-summary-manual-badge" label={t("inspector.manualBadge")} variant="accent" />
                                    <View
                                      testID="inspector-summary-unlock"
                                      role="button"
                                      onPress={() => unlockSummary(item().id, { postHash: postHash() })}
                                      class="rounded-md px-1 py-0.5 hover:bg-secondary"
                                    >
                                      <Text class="text-[11px] text-primary">
                                        {t("inspector.unlockSummary")}
                                      </Text>
                                    </View>
                                  </View>
                                </If>
                              </View>
                              <View
                                role="button"
                                tooltip={<Hint text={t("inspector.editSummaryHint")} />}
                                onPress={beginEditSummary}
                                class="rounded-md px-1 py-0.5 -mx-1 hover:bg-card/60"
                              >
                                <Text testID="inspector-summary-text" class="text-xs leading-5 text-foreground">
                                  {summaryText()}
                                </Text>
                              </View>
                            </View>
                          )}
                        </If>
                      }>
                        <View class="gap-1.5">
                          <Text class="text-xs font-semibold text-sidebar-foreground">{t("inspector.summary")}</Text>
                          <Input
                            testID="inspector-summary-input"
                            multiline
                            value={summaryDraft()}
                            placeholder={t("inspector.summaryPlaceholder")}
                            onChange={(e) => summaryDraft.set(e.value)}
                            class="h-16 rounded-xl border border-primary/40 bg-mist px-2.5 py-2 text-xs leading-5 text-foreground placeholder:text-muted-foreground"
                          />
                          <View class="flex-row items-center gap-1.5">
                            <Button testID="inspector-summary-save" size="sm" variant="primary" label={t("inspector.saveTitle")} onPress={commitSummary} />
                            <Button testID="inspector-summary-cancel" size="sm" variant="ghost" label={t("inspector.cancelEdit")} onPress={() => editingSummary.set(false)} />
                          </View>
                        </View>
                      </If>

                      <View class="gap-1.5">
                        <View class="flex-row items-center justify-between gap-1">
                          <Text class="text-xs font-semibold text-sidebar-foreground">{t("inspector.note")}</Text>
                          <If when={!item().aiSummary && !editingSummary()}>
                            <View
                              testID="inspector-summary-add"
                              role="button"
                              onPress={beginEditSummary}
                              class="rounded-md px-1 py-0.5 hover:bg-secondary"
                            >
                              <Text class="text-[11px] text-muted-foreground">{t("inspector.addSummary")}</Text>
                            </View>
                          </If>
                        </View>
                        <Input testID="inspector-note" multiline value={item().note ?? ""}
                          placeholder={t("inspector.notePlaceholder")}
                          onChange={(e) => {
                            pinSelection(item().id);
                            setNote(item().id, e.value);
                          }}
                          class="h-16 rounded-xl border border-transparent bg-mist px-2.5 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary/40" />
                      </View>
                    </View>
                  );
                })()}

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
                      onChange={(e) => {
                        pinSelection(item().id);
                        tagDraft.set(e.value);
                      }} onSubmit={submitTag}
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
                  <If
                    when={item().hidden}
                    else={
                      <Button
                        testID="inspector-hide-btn"
                        size="sm"
                        variant="ghost"
                        label={t("inspector.hide")}
                        onPress={() => confirmHideOpen.set(true)}
                      />
                    }
                  >
                    <Button
                      testID="inspector-restore-btn"
                      size="sm"
                      variant="primary"
                      label={t("inspector.restore")}
                      onPress={() => {
                        restoreItem(item().id);
                      }}
                    />
                  </If>
                </View>
              </Scroll>
              <OpenActions item={item()} />

              <Dialog
                testID="hide-confirm-dialog"
                open={confirmHideOpen() && !item().hidden}
                role="alertdialog"
                animation="fade"
                accessibilityLabel={t("hideDialog.title")}
                accessibilityDescription={t("hideDialog.safeNote")}
                closeOnEscape
                closeOnBackdropPress
                onOpenChange={(e) => {
                  if (!e.open) confirmHideOpen.set(false);
                }}
                backdropClass="bg-foreground/30"
                class="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-xl"
              >
                <View class="gap-3.5">
                  <View class="gap-1">
                    <Text class="text-base font-bold text-foreground">
                      {t("hideDialog.title")}
                    </Text>
                    <Text class="line-clamp-2 text-sm font-medium text-foreground">
                      {item().title}
                    </Text>
                    <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                      {item().url}
                    </Text>
                  </View>

                  <View
                    testID="hide-confirm-scope"
                    class="gap-2 rounded-xl border p-3"
                    classList={{
                      "border-warning/40 bg-warning/10": Array.from(new Set(item().occurrences.map((o) => o.sourceId))).length >= 2,
                      "border-border bg-mist": Array.from(new Set(item().occurrences.map((o) => o.sourceId))).length < 2,
                    }}
                  >
                    <Text
                      class="text-xs font-semibold leading-5"
                      classList={{
                        "text-warning": Array.from(new Set(item().occurrences.map((o) => o.sourceId))).length >= 2,
                        "text-foreground": Array.from(new Set(item().occurrences.map((o) => o.sourceId))).length < 2,
                      }}
                    >
                      {Array.from(new Set(item().occurrences.map((o) => o.sourceId))).length >= 2
                        ? t("hideDialog.multiSourceScope", { count: Array.from(new Set(item().occurrences.map((o) => o.sourceId))).length })
                        : t("hideDialog.singleSourceScope", {
                            source: formatDistinctSourceLabel(Array.from(new Set(item().occurrences.map((o) => o.sourceId)))[0] ?? ""),
                          })}
                    </Text>
                    <View class="flex-row flex-wrap gap-1.5">
                      <Each of={Array.from(new Set(item().occurrences.map((o) => o.sourceId)))}>
                        {(srcId) => (
                          <View class="flex-row items-center gap-1.5 rounded-lg border border-border bg-card px-2 py-1">
                            <If when={sourceById(srcId())}>
                              {(s) => <SourceDot browser={s().browser} />}
                            </If>
                            <Text class="text-xs font-medium text-foreground">
                              {formatDistinctSourceLabel(srcId())}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>

                  <Text class="text-xs leading-5 text-muted-foreground">
                    {t("hideDialog.safeNote")}
                  </Text>

                  <View class="flex-row items-center justify-end gap-2 pt-1">
                    <Button
                      testID="hide-confirm-cancel"
                      size="sm"
                      variant="ghost"
                      label={t("hideDialog.cancel")}
                      onPress={() => confirmHideOpen.set(false)}
                    />
                    <Button
                      testID="hide-confirm-submit"
                      size="sm"
                      variant="primary"
                      label={t("hideDialog.confirm")}
                      onPress={() => {
                        const targetId = item().id;
                        confirmHideOpen.set(false);
                        hideItem(targetId);
                      }}
                    />
                  </View>
                </View>
              </Dialog>
            </View>
          );
        }}
      </If>
    </View>
  );
}
