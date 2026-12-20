import { Text, View } from "nsh";
import type { SearchHit } from "../core/types";
import {
  formatSourceLabel,
  openItem,
  selectedItem,
  setActiveView,
  setSelectedId,
  sourceById,
  toggleStar,
} from "../store";
import { Badge } from "../ui/Badge";
import { TagPill } from "../ui/TagPill";
import { compactUrl, formatRelativeTime } from "./format";
import { HighlightedText } from "./HighlightedText";

export function BookmarkRow(props: { hit: () => SearchHit }) {
  const item = () => props.hit().item;
  const isSelected = () => selectedItem()?.id === item().id;
  const monogram = () => {
    const h = item().host || item().title || "?";
    return h.charAt(0).toUpperCase();
  };

  const uniqueSources = () => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const occ of item().occurrences) {
      if (!seen.has(occ.sourceId)) {
        seen.add(occ.sourceId);
        out.push(occ.sourceId);
      }
    }
    return out;
  };

  const primaryFolder = () => {
    const fp = item().occurrences[0]?.folderPath ?? [];
    return fp.length > 0 ? `/${fp.join("/")}` : "";
  };

  return (
    <View
      testID={`bookmark-row-${item().id}`}
      role="button"
      onPress={(e) => {
        setSelectedId(item().id);
        if (e.clickCount >= 2) {
          void openItem(item().id);
        }
      }}
      class="flex-row items-start gap-3 border-b border-l-2 border-b-border px-4 py-3 transition-colors"
      classList={{
        "border-l-primary bg-accent": isSelected(),
        "border-l-transparent bg-background hover:bg-muted/60": !isSelected(),
      }}
    >
      {/* Archival letterpress monogram stamp */}
      <View class="mt-0.5 h-7 w-7 shrink-0 items-center justify-center rounded-(--radius) border border-primary/30 bg-card">
        <Text class="font-(family-name:--font-serif) text-xs font-semibold text-primary">
          {monogram()}
        </Text>
      </View>

      {/* Main catalog entry */}
      <View class="min-w-0 flex-1 gap-1">
        <View class="flex-row items-center justify-between gap-2">
          <HighlightedText
            text={item().title}
            ranges={props.hit().titleRanges}
            class="line-clamp-1 flex-1 font-(family-name:--font-serif) text-sm font-semibold text-foreground"
          />
          <View class="flex-row items-center gap-2">
            <If when={item().occurrences.length > 1}>
              <Badge
                label={`重复 ×${item().occurrences.length}`}
                variant="warning"
              />
            </If>
            <If when={item().health === "dead"}>
              <Badge label="失效" variant="destructive" />
            </If>
            <View
              role="button"
              onPress={() => toggleStar(item().id)}
              class="rounded-(--radius) px-1 py-0.5 hover:bg-muted"
            >
              <Text
                class="text-sm"
                classList={{
                  "text-star": item().starred,
                  "text-muted-foreground/45": !item().starred,
                }}
              >
                {item().starred ? "★" : "☆"}
              </Text>
            </View>
          </View>
        </View>

        <HighlightedText
          text={compactUrl(item().url)}
          ranges={props.hit().urlRanges}
          class="line-clamp-1 font-mono text-xs text-muted-foreground"
        />

        <View class="flex-row items-center justify-between gap-2 pt-0.5">
          <View class="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
            <Each of={uniqueSources().slice(0, 3)}>
              {(sid) => (
                <Badge
                  browser={sourceById(sid())?.browser}
                  label={formatSourceLabel(sid())}
                />
              )}
            </Each>
            <If when={primaryFolder().length > 0}>
              <Text class="text-xs text-muted-foreground/45">|</Text>
              <Text class="line-clamp-1 text-xs italic text-muted-foreground">
                {primaryFolder()}
              </Text>
            </If>
            <Each of={item().tags.slice(0, 3)}>
              {(tag) => (
                <TagPill
                  tag={tag()}
                  emphasis={isSelected() ? "solid" : "tinted"}
                  onPress={() => setActiveView(`tag:${tag()}`)}
                />
              )}
            </Each>
          </View>
          <Text class="shrink-0 font-mono text-xs text-muted-foreground">
            {formatRelativeTime(item().dateAdded)}
          </Text>
        </View>
      </View>
    </View>
  );
}
