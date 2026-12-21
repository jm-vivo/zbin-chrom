import { computed, effect, Scroll, signal, Text, token, View, type ScrollRef } from "nsh";
import { Dialog, Input, Menu, MenuItem } from "nsh/base";
import { t } from "nsh/i18n";
import { getBrowserMeta } from "../core/browsers";
import type { LibraryItem, Source } from "../core/types";
import {
  addTag, copyLink, formatSourceLabel, hideItem, openItem, preferredSourceId, removeTag,
  restoreItem, selectedItem, setActiveView, setNote, sourceById, sources, toggleStar,
} from "../store";
import { Hint } from "../ui/Hint";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { SourceDot } from "../ui/SourceDot";
import { TagPill } from "../ui/TagPill";
import { formatRelativeTime } from "./format";
import { ExtensionGuide } from "./PermissionNotice";
import { syncLabel } from "./StatusBar";

// Imported and extension bookmarks can target the app, but have no local profile directory.
function launchLabel(src: Source) {
  return src.origin === "extension" || src.origin === "imported"
    ? getBrowserMeta(src.browser).shortLabel
    : formatSourceLabel(src.id);
}

function OpenActions(props: { item: LibraryItem }) {
  const target = computed(() => {
    const id = preferredSourceId(props.item);
    return id ? sourceById(id) : undefined;
  });
  const action = () => {
    const src = target();
    return src ? t("rail.openWith", { browser: launchLabel(src) }) : t("actions.openDefault");
  };
  return (
    <View testID="inspector-actions" class="shrink-0 flex-row items-center gap-2 px-3.5 pb-4 pt-2">
      <View class="h-10 min-w-0 flex-1 flex-row items-center rounded-xl bg-primary"
        style={{ boxShadow: `0 3px 10px ${token("button-shadow")}` }}>
        <View testID="inspector-open-btn" role="button" tooltip={<Hint text={action()} />} accessibilityLabel={action()}
          class="h-full min-w-0 flex-1 items-center justify-center rounded-l-xl px-2 hover:bg-card/10"
          onPress={() => void openItem(props.item.id, target()?.id)}>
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
          <Each of={sources().filter((s) => s.enabled)}>
            {(src) => (
              <MenuItem class="flex-row items-center gap-2 rounded-lg px-3 py-2 hover:bg-accent focus:bg-accent"
                onSelect={() => void openItem(props.item.id, src().id)}>
                <SourceDot browser={src().browser} />
                <Text class="max-w-64 text-xs text-popover-foreground">{formatSourceLabel(src().id)}</Text>
              </MenuItem>
            )}
          </Each>
        </Menu>
      </View>
      <View testID="inspector-copy-btn" role="button" class="h-10 items-center justify-center rounded-xl bg-secondary px-3 hover:bg-muted"
        onPress={() => void copyLink(props.item.id, "url")}>
        <Text class="text-xs font-semibold text-secondary-foreground">{t("actions.copyUrl")}</Text>
      </View>
    </View>
  );
}

export function Inspector() {
  const tagDraft = signal("");
  const confirmHideOpen = signal(false);
  const currentId = computed(() => selectedItem()?.id);
  const distinctSourceIds = computed(() => {
    const item = selectedItem();
    if (!item) return [];
    return Array.from(new Set(item.occurrences.map((o) => o.sourceId)));
  });
  let content: ScrollRef | undefined;
  effect(() => {
    if (currentId()) content?.scrollTo({ y: 0, animated: false });
    tagDraft.set("");
    confirmHideOpen.set(false);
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
          {t("app.name")} · {syncLabel()}
        </Text>
        <If when={selectedItem()}>
          {(item) => (
            <View testID="inspector-star" role="button" accessibilityLabel={t("rail.toggleStar")}
              accessibilityState={{ selected: item().starred }}
              onPress={() => toggleStar(item().id)} class="h-7 w-7 items-center justify-center rounded-lg hover:bg-secondary">
              <Text class="text-lg" classList={{
                "text-star": item().starred, "text-muted-foreground": !item().starred,
              }}>{item().starred ? "★" : "☆"}</Text>
            </View>
          )}
        </If>
      </View>
      <If when={selectedItem()} else={
        <If when={sources().length === 0} else={
          <View class="flex-1 items-center justify-center p-5">
            <Text class="text-sm text-muted-foreground">{t("inspector.empty")}</Text>
          </View>
        }>
          <Scroll class="flex-1"><ExtensionGuide /></Scroll>
        </If>
      }>
        {(item) => (
          <View class="min-h-0 flex-1">
            <Scroll ref={(ref) => { content = ref; }} class="min-h-0 flex-1" contentClass="gap-4 px-4 py-2">
              <View class="gap-1.5">
                <Text testID="inspector-title" class="text-lg font-bold leading-snug text-foreground">
                  {item().title}
                </Text>
                <View selectable tooltip={<Hint text={item().url} />}>
                  <Text testID="inspector-url" class="line-clamp-3 font-mono text-xs leading-5 text-primary">
                    {item().url}
                  </Text>
                </View>
                <View class="flex-row flex-wrap items-center gap-1.5">
                  <If when={item().hidden}>
                    <Badge label={t("inspector.hiddenBadge")} variant="warning" />
                  </If>
                  <If when={item().health === "dead"}>
                    <Badge label={t("inspector.dead")} variant="destructive" />
                  </If>
                </View>
              </View>

              <View testID="inspector-locations" class="gap-1 rounded-xl bg-mist p-2">
                <Each of={item().occurrences}>
                  {(occ) => {
                    const folder = () => `/${occ().folderPath.join("/")}`;
                    const label = () => formatSourceLabel(occ().sourceId);
                    return (
                      <View role="button" accessibilityLabel={`${t("inspector.open")} ${label()}`}
                        tooltip={<Hint text={`${label()}  ${folder()}\n${occ().title}`} />}
                        onPress={() => void openItem(item().id, occ().sourceId)}
                        class="gap-1 rounded-lg px-1.5 py-1.5 hover:bg-accent">
                        <View class="flex-row items-center gap-1.5">
                          <If when={sourceById(occ().sourceId)}>{(s) => <SourceDot browser={s().browser} />}</If>
                          <Text class="max-w-36 shrink line-clamp-1 text-xs font-medium text-foreground">{label()}</Text>
                          <Text class="min-w-0 flex-1 line-clamp-1 text-right text-xs text-muted-foreground">{folder()}</Text>
                        </View>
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
                        <TagPill tag={tag()} emphasis="tinted" onPress={() => setActiveView(`tag:${tag()}`)}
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
                <If when={item().canonicalUrl !== item().url}>
                  <View selectable tooltip={<Hint text={item().canonicalUrl} />}>
                    <Text class="line-clamp-2 text-xs text-muted-foreground">
                      {t("inspector.canonicalUrl")} · {item().canonicalUrl}
                    </Text>
                  </View>
                </If>
              </View>
              <View class="flex-row flex-wrap items-center justify-between gap-2">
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
                    "border-warning/40 bg-warning/10": distinctSourceIds().length >= 2,
                    "border-border bg-mist": distinctSourceIds().length < 2,
                  }}
                >
                  <Text
                    class="text-xs font-semibold leading-5"
                    classList={{
                      "text-warning": distinctSourceIds().length >= 2,
                      "text-foreground": distinctSourceIds().length < 2,
                    }}
                  >
                    {distinctSourceIds().length >= 2
                      ? t("hideDialog.multiSourceScope", { count: distinctSourceIds().length })
                      : t("hideDialog.singleSourceScope", {
                          source: formatSourceLabel(distinctSourceIds()[0] ?? ""),
                        })}
                  </Text>
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each of={distinctSourceIds()}>
                      {(srcId) => (
                        <View class="flex-row items-center gap-1.5 rounded-lg border border-border bg-card px-2 py-1">
                          <If when={sourceById(srcId())}>
                            {(s) => <SourceDot browser={s().browser} />}
                          </If>
                          <Text class="text-xs font-medium text-foreground">
                            {formatSourceLabel(srcId())}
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
        )}
      </If>
    </View>
  );
}
