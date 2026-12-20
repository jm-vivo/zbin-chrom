import { computed, Text, token, View } from "nsh";
import { t } from "nsh/i18n";
import { planLaunch } from "../core/launcher";
import type { HighlightRange, SearchHit } from "../core/types";
import {
  formatDistinctSourceLabel, openItem, preferredSourceId, selectedItem, setActiveView, setSelectedId, sourceById, toggleStar,
} from "../store";
import { Hint } from "../ui/Hint";
import { SourceDot } from "../ui/SourceDot";
import { compactUrl } from "./format";
import { HighlightedText } from "./HighlightedText";

export const ROW_HEIGHT = 72;

export function BookmarkRow(props: { hit: () => SearchHit }) {
  const item = () => props.hit().item;
  const isSelected = () => selectedItem()?.id === item().id;
  const sourceIds = computed(() => Array.from(new Set(item().occurrences.map((o) => o.sourceId))));
  const targetSourceId = computed(() => preferredSourceId(item()));
  const targetSource = computed(() => {
    const id = targetSourceId();
    return id ? sourceById(id) : undefined;
  });
  const targetPlan = computed(() => planLaunch(targetSource(), item().url));
  const sourceSummary = () => sourceIds().length > 1
    ? t("rail.sourceCount", { count: sourceIds().length })
    : formatDistinctSourceLabel(sourceIds()[0] ?? "");
  const multiSourceTargetLabel = () => {
    const sid = targetSourceId();
    const p = targetPlan();
    if (!sid) return t("actions.openDefault");
    if (p.capability === "profile") return formatDistinctSourceLabel(sid);
    if (p.capability === "browser") {
      return t("quick.browserOnlyTarget", {
        browser: p.browserLabel ?? formatDistinctSourceLabel(sid),
      });
    }
    return t("quick.confirmTarget");
  };
  const displayUrl = () => compactUrl(item().url);
  const urlRanges = computed(() => {
    const offset = item().url.indexOf(displayUrl());
    return props.hit().urlRanges.map(([start, end]): HighlightRange => [start - offset, end - offset]);
  });

  return (
    <View style={{ height: ROW_HEIGHT }} class="pb-2">
      <View
        testID={`bookmark-row-${item().id}`}
        role="button"
        accessibilityState={{ selected: isSelected() }}
        tooltip={<Hint text={item().title} />}
        onPress={(e) => {
          setSelectedId(item().id);
          if (e.clickCount >= 2) void openItem(item().id, undefined, { surface: "main" });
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
            <HighlightedText text={displayUrl()} ranges={urlRanges()}
              class="min-w-0 shrink line-clamp-1 font-mono text-xs text-muted-foreground" />
            <If when={item().tags.length > 0}>
              <Text class="text-xs text-muted-foreground/60">·</Text>
              <Each of={item().tags.slice(0, 2)}>
                {(tag) => (
                  <View role="button" tooltip={<Hint text={tag()} />} class="max-w-20" onPress={() => setActiveView(`tag:${tag()}`)}>
                    <Text class="line-clamp-1 text-xs text-muted-foreground hover:text-primary">#{tag()}</Text>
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
          <If when={sourceIds().length > 1}>
            <Text
              testID={`bookmark-row-target-${item().id}`}
              class="line-clamp-1 text-xs"
              classList={{
                "text-warning": targetPlan().capability !== "profile",
                "text-muted-foreground": targetPlan().capability === "profile",
              }}
            >
              ↵ {multiSourceTargetLabel()}
            </Text>
          </If>
        </View>
      </View>
    </View>
  );
}
