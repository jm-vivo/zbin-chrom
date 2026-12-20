import { computed, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import {
  resolveTagTone,
  TAG_TONE_LABELS,
  type TagTone,
} from "../core/tag-tone";
import {
  deleteTagGlobal,
  items,
  setActivePage,
  setActiveView,
  setSelectedId,
  viewCounts,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { TagPill } from "../ui/TagPill";

const TONE_ORDER: readonly TagTone[] = [
  "ai",
  "dev",
  "docs",
  "design",
  "work",
  "read",
  "media",
  "cleanup",
];

interface TagCardData {
  tag: string;
  count: number;
  tone: TagTone;
  pct: number;
  samples: { id: string; title: string; host: string }[];
}

export function TagsPage() {
  const searchDraft = signal("");
  const toneFilter = signal<TagTone | "all">("all");

  const allTagCards = computed<TagCardData[]>(() => {
    const allItems = items();
    const total = Math.max(1, allItems.length);
    const byTag = viewCounts().byTag;
    const samplesMap = new Map<string, { id: string; title: string; host: string }[]>();

    for (const item of allItems) {
      for (const tg of item.tags) {
        const list = samplesMap.get(tg) ?? [];
        if (list.length < 3) {
          list.push({ id: item.id, title: item.title, host: item.host });
          samplesMap.set(tg, list);
        }
      }
    }

    return byTag.map(({ tag, count }) => ({
      tag,
      count,
      tone: resolveTagTone(tag),
      pct: Math.max(4, Math.min(100, Math.round((count / total) * 100))),
      samples: samplesMap.get(tag) ?? [],
    }));
  });

  const toneCounts = computed<Record<TagTone, number>>(() => {
    const acc: Record<TagTone, number> = {
      ai: 0,
      dev: 0,
      docs: 0,
      design: 0,
      work: 0,
      read: 0,
      media: 0,
      cleanup: 0,
    };
    for (const c of allTagCards()) {
      acc[c.tone] += 1;
    }
    return acc;
  });

  const visibleCards = computed<TagCardData[]>(() => {
    const q = searchDraft().trim().toLowerCase();
    const tf = toneFilter();
    return allTagCards().filter((c) => {
      if (tf !== "all" && c.tone !== tf) return false;
      if (q && !c.tag.toLowerCase().includes(q)) return false;
      return true;
    });
  });

  return (
    <View testID="tags-page" class="flex-1 bg-background">
      {/* Header */}
      <View class="flex-row items-center justify-between border-b border-border bg-card px-5 py-4">
        <View class="gap-1">
          <View class="flex-row items-center gap-2.5">
            <Text class="font-(family-name:--font-serif) text-lg font-semibold text-foreground">
              ✦ 标签与分类色彩总览
            </Text>
            <Badge
              label={`${allTagCards().length} 个标签 · ${items().length} 条书签`}
              variant="accent"
            />
          </View>
          <View class="h-px w-6 bg-primary/50" />
          <Text class="text-xs italic text-muted-foreground">
            按领域色彩高对比度呈现全部标签与二级分类，点击任意标签卡片即可立刻筛选对应书签
          </Text>
        </View>
        <View class="flex-row items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            label="✦ AI 细化分类 →"
            onPress={() => setActivePage("organize")}
          />
          <Button
            size="sm"
            variant="ghost"
            label="返回书签"
            onPress={() => setActivePage("library")}
          />
        </View>
      </View>

      {/* Filter & Domain Color Legend Strip */}
      <View class="gap-3 border-b border-border bg-card/80 px-5 py-3">
        <View class="flex-row items-center gap-2.5">
          <View class="flex-1 flex-row items-center overflow-hidden rounded-(--radius) border border-primary/45 bg-background px-2.5">
            <Text class="text-xs text-primary">✦</Text>
            <Input
              testID="tags-search-input"
              value={searchDraft()}
              placeholder="筛选标签或二级分类名称（如 AI、开发/前端、设计）…"
              onChange={(e) => searchDraft.set(e.value)}
              class="flex-1 px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground"
            />
            <If when={searchDraft().length > 0}>
              <View
                role="button"
                onPress={() => searchDraft.set("")}
                class="px-1.5 py-0.5"
              >
                <Text class="text-xs text-muted-foreground">×</Text>
              </View>
            </If>
          </View>
        </View>

        <View class="flex-row flex-wrap items-center gap-1.5">
          <View
            role="button"
            onPress={() => toneFilter.set("all")}
            class="rounded-(--radius) border px-2.5 py-0.5 transition-colors"
            classList={{
              "border-primary bg-primary": toneFilter() === "all",
              "border-border bg-secondary hover:bg-accent":
                toneFilter() !== "all",
            }}
          >
            <Text
              class="text-xs font-semibold"
              classList={{
                "text-primary-foreground": toneFilter() === "all",
                "text-secondary-foreground": toneFilter() !== "all",
              }}
            >
              全部色系 ({allTagCards().length})
            </Text>
          </View>

          <Each of={TONE_ORDER}>
            {(tone) => (
              <If when={toneCounts()[tone()] > 0}>
                <TagPill
                  tag={tone()}
                  label={TAG_TONE_LABELS[tone()]}
                  count={toneCounts()[tone()]}
                  emphasis={toneFilter() === tone() ? "solid" : "tinted"}
                  onPress={() =>
                    toneFilter.set(toneFilter() === tone() ? "all" : tone())
                  }
                />
              </If>
            )}
          </Each>
        </View>
      </View>

      {/* Color-Coded Tag Cards */}
      <Scroll class="flex-1" contentClass="gap-3.5 p-5">
        <If
          when={visibleCards().length > 0}
          else={
            <View class="items-center justify-center gap-2.5 rounded-(--radius) border border-border bg-card p-10">
              <Text class="text-lg text-primary/60">✦</Text>
              <Text class="font-(family-name:--font-serif) text-sm font-medium text-foreground">
                暂无匹配的标签
              </Text>
              <Text class="text-xs italic text-muted-foreground">
                前往「✦ 一键整理」可自动按网站内容生成精准二级分类与彩色标签
              </Text>
              <Button
                size="sm"
                variant="primary"
                label="前往一键整理 →"
                onPress={() => setActivePage("organize")}
              />
            </View>
          }
        >
          <View class="flex-row flex-wrap gap-3">
            <Each of={visibleCards()}>
              {(card) => (
                <View
                  testID={`tag-card-${card().tag}`}
                  class="min-w-72 flex-1 overflow-hidden rounded-(--radius) border border-border bg-card"
                >
                  {/* Vivid 4px top color band */}
                  <View
                    class="h-1 w-full"
                    classList={{
                      "bg-tag-ai": card().tone === "ai",
                      "bg-tag-dev": card().tone === "dev",
                      "bg-tag-docs": card().tone === "docs",
                      "bg-tag-design": card().tone === "design",
                      "bg-tag-work": card().tone === "work",
                      "bg-tag-read": card().tone === "read",
                      "bg-tag-media": card().tone === "media",
                      "bg-tag-cleanup": card().tone === "cleanup",
                    }}
                  />

                  <View class="gap-2.5 p-3.5">
                    <View class="flex-row items-center justify-between gap-2">
                      <TagPill
                        testID={`tag-pill-${card().tag}`}
                        tag={card().tag}
                        count={card().count}
                        emphasis="solid"
                        onPress={() => setActiveView(`tag:${card().tag}`)}
                      />
                      <Text class="text-xs font-medium text-muted-foreground">
                        {TAG_TONE_LABELS[card().tone]}
                      </Text>
                    </View>

                    {/* Colored proportion bar */}
                    <View class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <View
                        style={{ width: `${card().pct}%` }}
                        class="h-full rounded-full"
                        classList={{
                          "bg-tag-ai": card().tone === "ai",
                          "bg-tag-dev": card().tone === "dev",
                          "bg-tag-docs": card().tone === "docs",
                          "bg-tag-design": card().tone === "design",
                          "bg-tag-work": card().tone === "work",
                          "bg-tag-read": card().tone === "read",
                          "bg-tag-media": card().tone === "media",
                          "bg-tag-cleanup": card().tone === "cleanup",
                        }}
                      />
                    </View>

                    {/* Sample bookmarks in this tag */}
                    <View class="gap-1 pt-0.5">
                      <Each of={card().samples}>
                        {(sample) => (
                          <View
                            role="button"
                            onPress={() => {
                              setSelectedId(sample().id);
                              setActiveView(`tag:${card().tag}`);
                            }}
                            class="flex-row items-center justify-between gap-2 rounded-(--radius) px-1.5 py-0.5 hover:bg-muted/70"
                          >
                            <Text class="line-clamp-1 flex-1 text-xs text-foreground">
                              · {sample().title}
                            </Text>
                            <Text class="shrink-0 font-mono text-xs text-muted-foreground">
                              {sample().host}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>

                    {/* Card footer actions */}
                    <View class="flex-row items-center justify-between border-t border-border pt-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        label={`查看 ${card().count} 条书签 →`}
                        onPress={() => setActiveView(`tag:${card().tag}`)}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        label="移除标签"
                        onPress={() => {
                          deleteTagGlobal(card().tag);
                        }}
                      />
                    </View>
                  </View>
                </View>
              )}
            </Each>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
