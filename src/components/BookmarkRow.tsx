import { computed, Text, token, View } from "nsh";
import { t } from "nsh/i18n";
import { extractUrlFragment, occurrenceKey } from "../core/library";
import { highlightTextRanges } from "../core/search";
import type { LibraryItem, Occurrence, SearchHit } from "../core/types";
import {
  filterByTag,
  copyLink,
  formatSourceLabel, formatDistinctSourceLabel, formatLaunchTarget,
  openItem,
  queryTerms,
  resolveLibraryItem,
  restoreItem,
  selectedItem,
  setActiveView,
  setSelectedId,
  setSelectedOccurrence,
  sourceById,
  toggleStar,
} from "../store";
import { Hint } from "../ui/Hint";
import { SourceDot } from "../ui/SourceDot";
import { compactUrl, formatRelativeTime } from "./format";
import { HighlightedText } from "./HighlightedText";

export const ROW_HEIGHT = 72;
export const VARIANT_ROW_HEIGHT = 42;

export function BookmarkRow(props: {
  hit: () => SearchHit;
  expanded?: () => boolean;
  onToggleExpand?: (id: string) => void;
}) {
  const item = () => props.hit().item;
  const isSelected = () => selectedItem()?.id === item().id;
  const resolved = computed(() => resolveLibraryItem(item()));
  const sourceIds = computed(() => Array.from(new Set(item().occurrences.map((o) => o.sourceId))));
  const sourceSummary = () => sourceIds().length > 1
    ? t("rail.sourceCount", { count: sourceIds().length })
    : formatDistinctSourceLabel(sourceIds()[0] ?? "");
  const open = () => {
    setSelectedId(item().id);
    void openItem(item().id, { surface: "main" });
  };
  const displayUrl = () => compactUrl(resolved().url);
  const urlRanges = computed(() => highlightTextRanges(displayUrl(), queryTerms()));
  const variantCount = () =>
    resolved().hasMultipleVariants ? resolved().variants.length : 0;
  const isExpanded = () => Boolean(props.expanded?.());

  return (
    <View style={{ height: ROW_HEIGHT }} class="pb-2">
      <View
        testID={`bookmark-row-${item().id}`}
        role="button"
        accessibilityState={{ selected: isSelected() }}
        tooltip={<Hint text={`${item().title}\n${resolved().url}`} />}
        onPress={(e) => {
          if (e.clickCount === 2) open();
          else setSelectedId(item().id);
        }}
        class="flex-1 flex-row items-center gap-2.5 rounded-xl border pr-3 pl-4 transition-colors"
        classList={{
          "border-primary/35 bg-card": isSelected(),
          "border-card/90 bg-card/65 hover:bg-card/95": !isSelected(),
        }}
        style={{ boxShadow: isSelected() ? `0 4px 14px ${token("selection-shadow")}` : undefined }}
      >
        <If when={isSelected()}>
          <View testID="selection-stripe" class="absolute left-1 h-8 rounded-full bg-primary" style={{ width: 3 }} />
        </If>
        <View class="min-w-0 flex-1 gap-1">
          <View class="flex-row items-center gap-1">
            <View
              role="button"
              accessibilityLabel={t("rail.toggleStar")}
              onPress={() => toggleStar(item().id)}
              class="rounded-md hover:bg-secondary"
            >
              <Text class="text-sm" classList={{
                "text-star": item().starred,
                "text-muted-foreground/55": !item().starred,
              }}>{item().starred ? "★" : "☆"}</Text>
            </View>
            <HighlightedText
              text={item().title} ranges={props.hit().titleRanges}
              class={isSelected()
                ? "min-w-0 flex-1 line-clamp-1 text-sm font-bold text-foreground"
                : "min-w-0 flex-1 line-clamp-1 text-sm font-medium text-foreground"}
            />
            <If when={item().health === "dead"}>
              <Text class="text-xs font-medium text-destructive">{t("row.dead")}</Text>
            </If>
          </View>
          <View class="min-w-0 flex-row items-center gap-1.5">
            <If when={item().xPost} else={
              <HighlightedText text={displayUrl()} ranges={urlRanges()}
                class="min-w-0 shrink line-clamp-1 font-mono text-xs text-muted-foreground" />
            }>
              <Text class="min-w-0 line-clamp-1 text-xs text-muted-foreground"
                classList={{ "flex-1": !!item().translation, "shrink": !item().translation }}>
                {item().translation || formatRelativeTime(item().xPost?.publishedAt ?? 0) || displayUrl()}
              </Text>
            </If>
            <If when={variantCount() >= 2 && props.onToggleExpand}>
              <View
                testID={`bookmark-variants-toggle-${item().id}`}
                role="button"
                accessibilityLabel={
                  isExpanded()
                    ? t("rail.collapseVariants")
                    : t("rail.expandVariants", { count: variantCount() })
                }
                accessibilityState={{ expanded: isExpanded() }}
                tooltip={
                  <Hint
                    text={
                      isExpanded()
                        ? t("rail.collapseVariants")
                        : t("rail.expandVariants", { count: variantCount() })
                    }
                  />
                }
                onPress={() => props.onToggleExpand?.(item().id)}
                class="shrink-0 rounded-md bg-accent/80 px-1.5 py-0.5 hover:bg-primary/15"
              >
                <Text class="text-[11px] font-medium text-accent-foreground">
                  {t("rail.urlVariants", { count: variantCount() })} {isExpanded() ? "▴" : "▾"}
                </Text>
              </View>
            </If>
            <If when={item().tags.length > 0}>
              <Text class="text-xs text-muted-foreground/60">·</Text>
              <Each of={item().tags.slice(0, item().translation ? 1 : 2)}>
                {(tag) => (
                  <View role="button" tooltip={<Hint text={tag()} />} class="min-w-0 shrink"
                    style={{ maxWidth: item().xPost ? 114 : 80 }} onPress={() => filterByTag(tag())}>
                    <Text class="line-clamp-1 text-xs hover:text-primary"
                      classList={{ "text-primary": !!item().xPost, "text-muted-foreground": !item().xPost }}>#{tag()}</Text>
                  </View>
                )}
              </Each>
            </If>
          </View>
        </View>
        <View class="max-w-36 items-end gap-0.5"
          tooltip={<Hint text={sourceIds().map(formatDistinctSourceLabel).join(" · ")} />}>
          <View class="flex-row items-center gap-1">
            <Each of={sourceIds().slice(0, 3)}>
              {(id) => <If when={sourceById(id())}>{(s) => <SourceDot browser={s().browser} />}</If>}
            </Each>
            <Text class="ml-0.5 shrink line-clamp-1 text-xs" classList={{
              "font-semibold text-primary": isSelected(),
              "text-muted-foreground": !isSelected(),
            }}>{sourceSummary()}</Text>
          </View>
          <View
            testID={`bookmark-open-${item().id}`}
            role="button"
            accessibilityLabel={t("rail.openWith", { browser: formatLaunchTarget(resolved().sourceId) })}
            tooltip={<Hint text={resolved().url} />}
            onPress={open}
            class="min-w-0 shrink flex-row items-center rounded-md px-1 hover:bg-accent"
          >
            <Text testID={`bookmark-row-target-${item().id}`} class="shrink line-clamp-1 text-xs font-medium text-primary">
              {sourceIds().length > 1
                ? `↵ ${formatLaunchTarget(resolved().sourceId)}`
                : item().xPost ? t("x.openPost") : `${t("quick.open")} ↗`}
            </Text>
          </View>
        </View>
        <If when={item().hidden}>
          <View
            testID={`restore-row-btn-${item().id}`}
            role="button"
            accessibilityLabel={t("actions.restore")}
            onPress={() => {
              restoreItem(item().id);
            }}
            class="shrink-0 rounded-lg border border-primary/35 bg-accent px-2.5 py-1 hover:bg-primary/15"
          >
            <Text class="text-xs font-semibold text-accent-foreground">
              {t("actions.restore")}
            </Text>
          </View>
        </If>
      </View>
    </View>
  );
}

export function BookmarkVariantRow(props: {
  item: () => LibraryItem;
  occurrence: () => Occurrence;
  singleSource: () => boolean;
}) {
  const resolved = computed(() => resolveLibraryItem(props.item()));
  const isActive = () =>
    selectedItem()?.id === props.item().id &&
    Boolean(resolved().occurrence) &&
    occurrenceKey(resolved().occurrence!) === occurrenceKey(props.occurrence());
  const fragment = () => extractUrlFragment(props.occurrence().url);
  const compact = () => compactUrl(props.occurrence().url);
  const label = () => formatSourceLabel(props.occurrence().sourceId);

  return (
    <View style={{ height: VARIANT_ROW_HEIGHT }} class="pb-1.5 pl-6 pr-0.5">
      <View
        testID={`bookmark-variant-${props.item().id}-${props.occurrence().sourceId}-${props.occurrence().guid}`}
        role="button"
        accessibilityState={{ selected: isActive() }}
        accessibilityLabel={`${label()} ${fragment() ?? compact()}`}
        tooltip={<Hint text={`${label()}\n${props.occurrence().title}\n${props.occurrence().url}`} />}
        onPress={(e) => {
          setSelectedId(props.item().id);
          setSelectedOccurrence(props.item().id, props.occurrence());
          if (e.clickCount >= 2) {
            void openItem(props.item().id, {
              sourceId: props.occurrence().sourceId,
              occurrence: props.occurrence(),
            });
          }
        }}
        class="flex-1 flex-row items-center gap-1.5 rounded-lg border px-2.5 transition-colors"
        classList={{
          "border-primary/40 bg-card": isActive(),
          "border-border/60 bg-card/55 hover:bg-card/90": !isActive(),
        }}
      >
        <If when={sourceById(props.occurrence().sourceId)}>
          {(s) => <SourceDot browser={s().browser} />}
        </If>
        <If when={fragment()}>
          {(frag) => (
            <Text class="shrink-0 rounded bg-accent px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
              {frag()}
            </Text>
          )}
        </If>
        <Text class="min-w-0 flex-1 line-clamp-1 font-mono text-xs text-muted-foreground">
          {compact()}
        </Text>
        <If when={!props.singleSource()}>
          <Text class="max-w-24 shrink-0 line-clamp-1 text-[11px] text-muted-foreground">
            {label()}
          </Text>
        </If>
        <View
          testID={`bookmark-variant-copy-${props.item().id}-${props.occurrence().sourceId}-${props.occurrence().guid}`}
          role="button"
          accessibilityLabel={t("inspector.copyOccurrence")}
          tooltip={<Hint text={t("inspector.copyOccurrence")} />}
          onPress={() => {
            setSelectedId(props.item().id);
            setSelectedOccurrence(props.item().id, props.occurrence());
            void copyLink(props.item().id, "url", {
              sourceId: props.occurrence().sourceId,
              occurrence: props.occurrence(),
            });
          }}
          class="h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-secondary"
        >
          <Text class="text-xs text-muted-foreground">⧉</Text>
        </View>
        <View
          testID={`bookmark-variant-open-${props.item().id}-${props.occurrence().sourceId}-${props.occurrence().guid}`}
          role="button"
          accessibilityLabel={t("inspector.openOccurrence")}
          tooltip={<Hint text={t("inspector.openOccurrence")} />}
          onPress={() => {
            setSelectedId(props.item().id);
            setSelectedOccurrence(props.item().id, props.occurrence());
            void openItem(props.item().id, {
              sourceId: props.occurrence().sourceId,
              occurrence: props.occurrence(),
            });
          }}
          class="h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-accent"
        >
          <Text class="text-xs font-semibold text-primary">↗</Text>
        </View>
      </View>
    </View>
  );
}
