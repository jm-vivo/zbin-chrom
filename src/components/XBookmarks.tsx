import { computed, effect, Scroll, signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import type { LibraryItem } from "../core/types";
import {
  aiProviderInstances, filterByTag, items, openProviderSettings, openX, prepareExtensionInstall, query,
  setActivePage, setQuery, xAccount, xAssistant, xSources,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Hint } from "../ui/Hint";
import { TagPill } from "../ui/TagPill";

export function XFilters() {
  const tags = computed(() => {
    const source = xAccount()?.id;
    const counts = new Map<string, number>();
    for (const item of items()) {
      if (!item.xPost || (source && !item.occurrences.some(o => o.sourceId === source))) continue;
      for (const tag of item.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts].sort(([a, n], [b, m]) => m - n || a.localeCompare(b)).slice(0, 32);
  });
  return (
    <Scroll testID="x-filters" horizontal class="h-9 shrink-0 rounded-xl bg-card/75"
      contentClass="flex-row items-center gap-1.5 px-2">
      <Button size="sm" variant="ghost" label={t("list.clear")} onPress={() => setQuery("")} />
      <Button size="sm" variant="ghost" label={t("nav.starred")} onPress={() => setQuery("is:starred")} />
      <Each of={tags()} key={(pair) => pair[0]}>
        {(pair) => (
          <TagPill testID={`x-filter-${pair()[0]}`} tag={pair()[0]} count={pair()[1]}
            active={query() === `tag:"${pair()[0]}"`} onPress={() => filterByTag(pair()[0])} />
        )}
      </Each>
    </Scroll>
  );
}

export function XGuide() {
  return (
    <View testID="x-guide" class="gap-3 rounded-2xl border border-card bg-card/90 p-5">
      <Text class="text-base font-semibold text-foreground">{t("x.heading")}</Text>
      <Text class="text-sm leading-5 text-foreground">{t("x.how")}</Text>
      <Text class="text-xs leading-5 text-muted-foreground">{t("x.local")}</Text>
      <View class="flex-row flex-wrap items-center gap-2">
        <Button testID="x-start" variant="primary" size="sm" label={t("x.open")} onPress={() => void openX()} />
        <If when={query().trim()}>
          <Button testID="x-search" size="sm" label={t("x.searchOnX")} onPress={() => void openX(query())} />
        </If>
        <Button testID="x-install" size="sm" label={t("permission.folder")} onPress={() => void prepareExtensionInstall()} />
        <Button variant="ghost" size="sm" label={t("nav.manageSources")} onPress={() => setActivePage("sources")} />
      </View>
      <Text class="text-xs leading-5 text-muted-foreground">{t("x.reload")}</Text>
    </View>
  );
}

function ProviderButtons(props: { task: "tag" | "translate"; choose: (id: string) => void }) {
  return (
    <View class="flex-row flex-wrap items-center gap-1.5">
      <Each of={aiProviderInstances().filter(p => p.enabled)} key={(p) => p.id}>
        {(p) => (
          <View role="button" testID={`x-${props.task}-${p().id}`}
            class="max-w-full shrink rounded-lg bg-accent px-2.5 py-1.5 hover:bg-primary/15"
            onPress={() => props.choose(p().id)}>
            <Text class="line-clamp-1 text-xs font-medium text-accent-foreground">
              {props.task === "tag" ? t("x.enable", { name: p().displayName }) : p().displayName}
              {p().defaultModel ? ` · ${p().defaultModel}` : ""}
            </Text>
          </View>
        )}
      </Each>
      <Button size="sm" variant="ghost" label={t("x.models")} onPress={() => openProviderSettings()} />
    </View>
  );
}

export function XToolbar() {
  const expanded = signal(false);
  const source = () => xAccount()?.id ?? "";
  const provider = () => xAssistant.bindings()[source()];
  const pending = computed(() => source() ? xAssistant.pending(source()).length : 0);
  const failure = () => xAssistant.failures()[source()];
  const title = () => {
    if (failure()) return t("x.failed");
    if (source() === xAssistant.tagging()) return t("x.tagging", { count: pending() });
    return provider() ? t("x.enabled") : t("x.auto");
  };
  return (
    <View testID="x-toolbar" class="gap-1.5 rounded-xl bg-card/80 p-1.5">
      <View class="flex-row flex-wrap items-center gap-1">
        <Button testID="x-open-history" size="sm" variant="ghost" label={t("x.open")} onPress={() => void openX()} />
        <If when={query().trim()}>
          <Button testID="x-search" size="sm" variant="ghost" label={t("x.searchOnX")} onPress={() => void openX(query())} />
        </If>
        <View class="flex-1" />
        <If when={xSources().length > 0}>
          <Button testID="x-auto" size="sm" variant={failure() ? "destructive" : "secondary"}
            label={`${title()} ${expanded() ? "▴" : "▾"}`} onPress={() => expanded.update(v => !v)} />
        </If>
      </View>
      <If when={expanded()}>
        <Scroll style={{ maxHeight: 134 }} contentClass="gap-1.5 px-2 pb-1">
          <If when={xAccount()} else={<Text class="text-xs text-muted-foreground">{t("x.choose")}</Text>}>
            {(account) => (
              <If when={provider()} else={
                <View class="gap-1.5">
                  <Text class="text-xs leading-5 text-sidebar-foreground">
                    {t("x.consent", { account: account().account ?? account().name, count: pending() })}
                  </Text>
                  <ProviderButtons task="tag" choose={id => xAssistant.configure(account().id, id)} />
                </View>
              }>
                <View class="gap-1">
                  <Text class="text-xs font-medium text-foreground">
                    {t("x.progress", { account: account().account ?? account().name, count: pending(),
                      name: aiProviderInstances().find(p => p.id === provider())?.displayName ?? provider() })}
                  </Text>
                  <If when={failure()}><Text class="text-xs text-destructive">{failure()}</Text></If>
                  <View class="flex-row flex-wrap gap-1.5">
                    <If when={failure()}>
                      <Button testID="x-retry" size="sm" label={t("x.retry")} onPress={() => xAssistant.retry(source())} />
                    </If>
                    <Button testID="x-stop" size="sm" label={t("x.pause")} onPress={() => xAssistant.configure(source())} />
                    <Button size="sm" variant="ghost" label={t("x.models")} onPress={() => openProviderSettings(provider())} />
                  </View>
                </View>
              </If>
            )}
          </If>
        </Scroll>
      </If>
    </View>
  );
}

export function XPostDetail(props: {
  item: LibraryItem;
  onEditTitle?: () => void;
  titleManual?: boolean;
  onResetTitle?: () => void;
}) {
  const choosing = signal(false);
  const original = signal(false);
  const id = () => props.item.id;
  const selection = computed(() => `${id()}/${xAccount()?.id ?? ""}`);
  const post = () => props.item.xPost!;
  const error = () => xAssistant.translationError();
  const showChinese = () => !!props.item.translation && !original();
  effect(() => {
    selection();
    choosing.set(false);
    original.set(false);
  });
  const date = () => {
    const d = new Date(post().publishedAt);
    return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  };
  return (
    <View testID="x-detail" class="gap-2">
      <View class="gap-1">
        <View
          role={props.onEditTitle ? "button" : undefined}
          tooltip={props.onEditTitle ? <Hint text={t("inspector.editTitleHint")} /> : undefined}
          onPress={props.onEditTitle}
          class="rounded-lg px-1 py-0.5 -mx-1 hover:bg-mist"
        >
          <Text testID="x-post-title" class="line-clamp-2 text-base font-bold leading-snug text-foreground">
            {props.item.title}
          </Text>
        </View>
        <If when={props.titleManual}>
          <View class="flex-row flex-wrap items-center gap-1.5">
            <Badge testID="inspector-title-manual-badge" label={t("inspector.manualBadge")} variant="accent" />
            <If when={props.onResetTitle}>
              <View
                testID="inspector-title-reset"
                role="button"
                onPress={props.onResetTitle}
                class="rounded-md px-1.5 py-0.5 hover:bg-secondary"
              >
                <Text class="text-[11px] text-muted-foreground">{t("inspector.resetTitle")}</Text>
              </View>
            </If>
          </View>
        </If>
      </View>
      <View class="flex-row flex-wrap items-center justify-between gap-1">
        <Text testID="inspector-title" class="text-sm font-medium text-muted-foreground">@{post().author}</Text>
        <If when={post().publishedAt > 0}>
          <Text class="text-xs text-muted-foreground">{t("x.published", { date: date() })}</Text>
        </If>
      </View>
      <If when={props.item.translation} else={
        <If when={post().text}>
          <View class="items-start gap-1.5">
            <Button testID="x-translate" size="sm" disabled={!!xAssistant.translating()}
              label={xAssistant.translating() === id() ? t("x.translating") : t("x.translate")}
              onPress={() => choosing.update(v => !v)} />
            <If when={choosing()}>
              <Text class="text-xs leading-5 text-muted-foreground">{t("x.send")}</Text>
              <ProviderButtons task="translate" choose={providerId => {
                choosing.set(false);
                void xAssistant.translate(id(), providerId);
              }} />
            </If>
            <If when={error()?.id === id()}>
              <Text class="text-xs text-destructive">{error()?.message}</Text>
            </If>
          </View>
        </If>
      }>
        <View class="flex-row flex-wrap items-center justify-between gap-1">
          <If when={showChinese()}><Text class="text-xs font-semibold text-primary">{t("x.translated")}</Text></If>
          <Button testID="x-toggle-language" size="sm" label={showChinese() ? t("x.showPost") : t("x.showChinese")}
            onPress={() => original.update(v => !v)} />
        </View>
      </If>
      <View selectable>
        <Text testID="x-body" class="text-sm leading-6 text-foreground">
          {showChinese() ? props.item.translation : post().text || t("x.noText")}
        </Text>
      </View>
    </View>
  );
}
