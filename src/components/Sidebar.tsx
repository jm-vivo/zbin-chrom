import { computed, Scroll, signal, Text, View } from "nsh";
import { Tree, type TreeItem } from "nsh/base";
import { titleBar } from "nsh/desktop";
import { t } from "nsh/i18n";
import { BROWSERS, getBrowserMeta } from "../core/browsers";
import type { BrowserKind, SmartView } from "../core/types";
import {
  activePage,
  activeView,
  setActivePage,
  setActiveView,
  sources,
  viewCounts,
} from "../store";
import { SourceDot } from "../ui/SourceDot";

interface SmartViewDef {
  id: SmartView;
  icon: string;
  labelKey:
    | "nav.all"
    | "nav.starred"
    | "nav.recent"
    | "nav.inbox"
    | "nav.duplicates"
    | "nav.dead";
}

const SMART_VIEWS: readonly SmartViewDef[] = [
  { id: "all", icon: "◎", labelKey: "nav.all" },
  { id: "starred", icon: "★", labelKey: "nav.starred" },
  { id: "recent", icon: "◷", labelKey: "nav.recent" },
  { id: "inbox", icon: "▢", labelKey: "nav.inbox" },
  { id: "dup", icon: "⧉", labelKey: "nav.duplicates" },
  { id: "dead", icon: "⚠", labelKey: "nav.dead" },
];

export function Sidebar() {
  const expandedBrowsers = signal<string[]>(
    BROWSERS.map((b) => `browser:${b.kind}`),
  );

  const sourceTreeItems = computed<TreeItem[]>(() => {
    const grouped = new Map<BrowserKind, TreeItem[]>();
    for (const src of sources()) {
      const list = grouped.get(src.browser) ?? [];
      list.push({
        id: `source:${src.id}`,
        label: src.name,
      });
      grouped.set(src.browser, list);
    }

    const roots: TreeItem[] = [];
    for (const b of BROWSERS) {
      const children = grouped.get(b.kind);
      if (!children || children.length === 0) continue;
      roots.push({
        id: `browser:${b.kind}`,
        label: b.shortLabel,
        children,
      });
    }
    return roots;
  });

  const countForSmart = (id: SmartView): number => {
    const c = viewCounts();
    return c[id];
  };

  const selectedTreeId = () => {
    const v = activeView();
    return activePage() === "library" && v.startsWith("source:") ? v : null;
  };

  const topPadding = () => Math.max(titleBar().height, 36);

  return (
    <View class="flex-1 border-r border-sidebar-border bg-sidebar">
      {/* Window drag area reserving macOS traffic light inset */}
      <View
        desktop={{ windowDrag: true }}
        style={{ height: topPadding(), paddingLeft: Math.max(titleBar().left, 12) }}
        class="flex-row items-center justify-between pr-3"
      >
        <Text class="text-xs font-semibold tracking-wide text-sidebar-foreground/80">
          {t("app.name")}
        </Text>
      </View>

      <Scroll class="flex-1" contentClass="gap-4 px-2.5 pb-4">
        {/* Smart views */}
        <View class="gap-0.5">
          <Text class="px-2 pb-1 text-xs font-medium text-muted-foreground">
            {t("nav.smartViews")}
          </Text>
          <Each of={SMART_VIEWS}>
            {(item) => {
              const isActive = () =>
                activePage() === "library" && activeView() === item().id;
              return (
                <View
                  testID={`nav-${item().id}`}
                  role="button"
                  onPress={() => setActiveView(item().id)}
                  class="flex-row items-center justify-between rounded-md px-2 py-1.5 transition-colors"
                  classList={{
                    "bg-sidebar-accent": isActive(),
                    "hover:bg-sidebar-accent/60": !isActive(),
                  }}
                >
                  <View class="flex-row items-center gap-2">
                    <Text
                      class="w-4 text-center text-xs"
                      classList={{
                        "text-star": item().id === "starred",
                        "text-warning": item().id === "dead",
                        "text-sidebar-primary":
                          isActive() &&
                          item().id !== "starred" &&
                          item().id !== "dead",
                        "text-muted-foreground":
                          !isActive() &&
                          item().id !== "starred" &&
                          item().id !== "dead",
                      }}
                    >
                      {item().icon}
                    </Text>
                    <Text
                      class="text-sm"
                      classList={{
                        "font-medium text-sidebar-accent-foreground": isActive(),
                        "text-sidebar-foreground": !isActive(),
                      }}
                    >
                      {t(item().labelKey)}
                    </Text>
                  </View>
                  <Text class="font-mono text-xs text-muted-foreground">
                    {countForSmart(item().id)}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>

        {/* Sources tree */}
        <View class="gap-1">
          <View class="flex-row items-center justify-between px-2">
            <Text class="text-xs font-medium text-muted-foreground">
              {t("nav.sources")}
            </Text>
            <View
              role="button"
              onPress={() => setActivePage("sources")}
              class="rounded px-1 py-0.5 hover:bg-sidebar-accent"
            >
              <Text class="text-xs text-primary">管理</Text>
            </View>
          </View>

          <If
            when={sourceTreeItems().length > 0}
            else={
              <Text class="px-2 py-1 text-xs text-muted-foreground">
                暂无已连接来源
              </Text>
            }
          >
            <Tree
              items={sourceTreeItems()}
              expanded={expandedBrowsers()}
              onExpandedChange={(e) => expandedBrowsers.set(e.expanded)}
              selected={selectedTreeId()}
              onSelectedChange={(e) => {
                if (e.selected.startsWith("source:")) {
                  setActiveView(e.selected as `source:${string}`);
                }
              }}
              accessibilityLabel={t("nav.sources")}
              class="max-h-56"
              itemClass="group rounded-md px-2 py-1 hover:bg-sidebar-accent/60 selected:bg-sidebar-accent"
              renderItem={(entry) => {
                const isBrowser = entry.id.startsWith("browser:");
                const browserKind = isBrowser
                  ? (entry.id.slice("browser:".length) as BrowserKind)
                  : (sources().find(
                      (s) => `source:${s.id}` === entry.id,
                    )?.browser ?? "chrome");
                const sourceId = isBrowser
                  ? null
                  : entry.id.slice("source:".length);
                const count = () => {
                  const counts = viewCounts().bySource;
                  if (sourceId) return counts[sourceId] ?? 0;
                  return sources()
                    .filter((s) => s.browser === browserKind)
                    .reduce((acc, s) => acc + (counts[s.id] ?? 0), 0);
                };
                const srcEnabled = () =>
                  sourceId
                    ? (sources().find((s) => s.id === sourceId)?.enabled ?? true)
                    : true;

                return (
                  <View
                    style={{ paddingLeft: entry.depth * 14 }}
                    class="flex-1 flex-row items-center justify-between gap-2"
                  >
                    <View class="min-w-0 flex-1 flex-row items-center gap-2">
                      <SourceDot browser={browserKind} />
                      <Text
                        class="line-clamp-1 text-sm"
                        classList={{
                          "font-medium text-sidebar-foreground": isBrowser,
                          "text-sidebar-foreground": !isBrowser && srcEnabled(),
                          "text-muted-foreground": !isBrowser && !srcEnabled(),
                        }}
                      >
                        {isBrowser
                          ? getBrowserMeta(browserKind).shortLabel
                          : entry.label}
                      </Text>
                    </View>
                    <Text class="font-mono text-xs text-muted-foreground">
                      {count()}
                    </Text>
                  </View>
                );
              }}
            />
          </If>
        </View>

        {/* Tags */}
        <View class="gap-1">
          <Text class="px-2 text-xs font-medium text-muted-foreground">
            {t("nav.tags")}
          </Text>
          <If
            when={viewCounts().byTag.length > 0}
            else={
              <Text class="px-2 py-1 text-xs text-muted-foreground">
                暂无标签
              </Text>
            }
          >
            <View class="flex-row flex-wrap gap-1.5 px-1.5">
              <Each of={viewCounts().byTag}>
                {(entry) => {
                  const tagView = () => `tag:${entry().tag}` as const;
                  const active = () =>
                    activePage() === "library" && activeView() === tagView();
                  return (
                    <View
                      role="button"
                      onPress={() => setActiveView(tagView())}
                      class="flex-row items-center gap-1 rounded-md border px-2 py-0.5 transition-colors"
                      classList={{
                        "border-primary/40 bg-accent": active(),
                        "border-sidebar-border bg-card hover:bg-sidebar-accent":
                          !active(),
                      }}
                    >
                      <Text
                        class="text-xs"
                        classList={{
                          "font-medium text-accent-foreground": active(),
                          "text-sidebar-foreground": !active(),
                        }}
                      >
                        #{entry().tag}
                      </Text>
                      <Text class="font-mono text-xs text-muted-foreground">
                        {entry().count}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>
      </Scroll>

      {/* Bottom page switches */}
      <View class="flex-row gap-1 border-t border-sidebar-border p-2">
        <View
          testID="nav-sources-page"
          role="button"
          onPress={() => setActivePage("sources")}
          class="flex-1 items-center rounded-md py-1.5 transition-colors"
          classList={{
            "bg-sidebar-accent": activePage() === "sources",
            "hover:bg-sidebar-accent/60": activePage() !== "sources",
          }}
        >
          <Text class="text-xs font-medium text-sidebar-foreground">
            {t("nav.manageSources")}
          </Text>
        </View>
        <View
          testID="nav-settings-page"
          role="button"
          onPress={() => setActivePage("settings")}
          class="flex-1 items-center rounded-md py-1.5 transition-colors"
          classList={{
            "bg-sidebar-accent": activePage() === "settings",
            "hover:bg-sidebar-accent/60": activePage() !== "settings",
          }}
        >
          <Text class="text-xs font-medium text-sidebar-foreground">
            {t("nav.settings")}
          </Text>
        </View>
      </View>
    </View>
  );
}
