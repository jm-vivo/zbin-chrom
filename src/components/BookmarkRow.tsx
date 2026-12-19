import { Text, View } from "nsh";
import type { SearchHit } from "../core/types";
import {
  formatSourceLabel,
  openItem,
  selectedItem,
  setSelectedId,
  sourceById,
  toggleStar,
} from "../store";
import { Badge } from "../ui/Badge";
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
      class="flex-row items-start gap-2.5 border-b border-border px-3.5 py-2.5 transition-colors"
      classList={{
        "bg-accent": isSelected(),
        "bg-background hover:bg-muted/60": !isSelected(),
      }}
    >
      {/* Domain letter badge */}
      <View class="mt-0.5 h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border bg-card">
        <Text class="text-xs font-semibold text-primary">{monogram()}</Text>
      </View>

      {/* Main content */}
      <View class="min-w-0 flex-1 gap-1">
        <View class="flex-row items-center justify-between gap-2">
          <HighlightedText
            text={item().title}
            ranges={props.hit().titleRanges}
            class="line-clamp-1 flex-1 text-sm font-medium text-foreground"
          />
          <View class="flex-row items-center gap-2">
            <If when={item().health === "dead"}>
              <Badge label="失效" variant="destructive" />
            </If>
            <View
              role="button"
              onPress={() => toggleStar(item().id)}
              class="rounded px-1 py-0.5 hover:bg-muted"
            >
              <Text
                class="text-sm"
                classList={{
                  "text-star": item().starred,
                  "text-muted-foreground/40": !item().starred,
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
            <Each of={item().tags.slice(0, 3)}>
              {(tag) => <Badge label={`#${tag()}`} variant="accent" />}
            </Each>
          </View>
          <Text class="shrink-0 text-xs text-muted-foreground">
            {formatRelativeTime(item().dateAdded)}
          </Text>
        </View>
      </View>
    </View>
  );
}
