import { computed, Scroll, signal, Text, View } from "nsh";
import { Tree, type TreeItem } from "nsh/base";
import { titleBar } from "nsh/desktop";
import { t } from "nsh/i18n";
import { BROWSERS, getBrowserMeta } from "../core/browsers";
import type { BrowserKind, SmartView } from "../core/types";
import {
  activePage,
  activeView,
  organizePlan,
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
  { id: "all", icon: "✦", labelKey: "nav.all" },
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
      const prefix = src.origin === "extension" ? "✦ " : "";
      const accountPrefix = src.account?.split("@")[0]?.trim();
      const displayLabel =
        accountPrefix && accountPrefix.toLowerCase() !== src.name.toLowerCase()
          ? `${prefix}${src.name} (${accountPrefix})`
          : `${prefix}${src.name}`;
      list.push({
        id: `source:${src.id}`,
        label: displayLabel,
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

  const topPadding = () => Math.max(titleBar().height, 40);

  return (
    <View class="flex-1 border-r border-sidebar-border bg-sidebar">
      {/* Window drag area with Cyanotype Archive brand mark */}
      <View
        desktop={{ windowDrag: true }}
        style={{
          height: topPadding(),
          paddingLeft: Math.max(titleBar().left, 14),
        }}
        class="flex-row items-center justify-between border-b border-sidebar-border pr-3"
      >
        <View class="flex-row items-center gap-1.5">
          <Text class="text-sm text-sidebar-primary">✦</Text>
          <Text class="font-(family-name:--font-serif) text-sm font-semibold tracking-wide text-sidebar-foreground">
            {t("app.name")}
          </Text>
        </View>
      </View>

      <Scroll class="flex-1" contentClass="gap-5 px-3 py-3.5">
        {/* Smart views */}
        <View class="gap-1">
          <View class="gap-1 px-1.5 pb-1">
            <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-sidebar-foreground/75">
              {t("nav.smartViews")}
            </Text>
            <View class="h-px w-5 bg-sidebar-foreground/45" />
          </View>
          <Each of={SMART_VIEWS}>
            {(item) => {
              const isActive = () =>
                activePage() === "library" && activeView() === item().id;
              return (
                <View
                  testID={`nav-${item().id}`}
                  role="button"
                  onPress={() => setActiveView(item().id)}
                  class="flex-row items-center justify-between rounded-(--radius) border-l-2 px-2 py-1.5 transition-colors"
                  classList={{
                    "border-sidebar-primary bg-sidebar-accent": isActive(),
                    "border-transparent hover:bg-sidebar-accent/55": !isActive(),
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
                        "text-sidebar-foreground/70":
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
                        "font-semibold text-sidebar-accent-foreground":
                          isActive(),
                        "text-sidebar-foreground/90": !isActive(),
                      }}
                    >
                      {t(item().labelKey)}
                    </Text>
                  </View>
                  <Text
                    class="font-mono text-xs"
                    classList={{
                      "text-sidebar-accent-foreground": isActive(),
                      "text-sidebar-foreground/65": !isActive(),
                    }}
                  >
                    {countForSmart(item().id)}
                  </Text>
                </View>
              );
            }}
          </Each>

          {/* One-click automated organizer entry */}
          <View
            testID="nav-organize-page"
            role="button"
            onPress={() => setActivePage("organize")}
            class="mt-1.5 flex-row items-center justify-between rounded-(--radius) border px-2 py-1.5 transition-colors"
            classList={{
              "border-sidebar-primary bg-sidebar-primary":
                activePage() === "organize",
              "border-sidebar-foreground/30 bg-sidebar-accent/45 hover:bg-sidebar-accent":
                activePage() !== "organize",
            }}
          >
            <View class="flex-row items-center gap-2">
              <Text
                class="w-4 text-center text-xs"
                classList={{
                  "text-sidebar-primary-foreground":
                    activePage() === "organize",
                  "text-sidebar-primary": activePage() !== "organize",
                }}
              >
                ✦
              </Text>
              <Text
                class="text-sm font-semibold"
                classList={{
                  "text-sidebar-primary-foreground":
                    activePage() === "organize",
                  "text-sidebar-foreground": activePage() !== "organize",
                }}
              >
                {t("nav.organize")}
              </Text>
            </View>
            <If when={organizePlan().summary.totalAffectedItems > 0}>
              <Text
                class="font-mono text-xs font-semibold"
                classList={{
                  "text-sidebar-primary-foreground":
                    activePage() === "organize",
                  "text-sidebar-primary": activePage() !== "organize",
                }}
              >
                {organizePlan().summary.totalAffectedItems}
              </Text>
            </If>
          </View>
        </View>

        {/* Sources tree */}
        <View class="gap-1.5">
          <View class="flex-row items-end justify-between px-1.5">
            <View class="gap-1">
              <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-sidebar-foreground/75">
                {t("nav.sources")}
              </Text>
              <View class="h-px w-5 bg-sidebar-foreground/45" />
            </View>
            <View
              testID="sidebar-connect-accounts-btn"
              role="button"
              onPress={() => setActivePage("sources")}
              class="rounded-(--radius) px-1.5 py-0.5 hover:bg-sidebar-accent"
            >
              <Text class="text-xs text-sidebar-primary/90">＋ 接入账号</Text>
            </View>
          </View>

          <If
            when={sourceTreeItems().length > 0}
            else={
              <Text class="px-1.5 py-1 text-xs italic text-sidebar-foreground/60">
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
              itemClass="group rounded-(--radius) px-2 py-1 hover:bg-sidebar-accent/55 selected:bg-sidebar-accent"
              renderItem={(entry) => {
                const isBrowser = entry.id.startsWith("browser:");
                const browserKind = isBrowser
                  ? (entry.id.slice("browser:".length) as BrowserKind)
                  : (sources().find((s) => `source:${s.id}` === entry.id)
                      ?.browser ?? "chrome");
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
                        class="min-w-0 flex-1 line-clamp-1 text-sm"
                        classList={{
                          "font-medium text-sidebar-foreground": isBrowser,
                          "text-sidebar-foreground/90":
                            !isBrowser && srcEnabled(),
                          "text-sidebar-foreground/45":
                            !isBrowser && !srcEnabled(),
                        }}
                      >
                        {isBrowser
                          ? getBrowserMeta(browserKind).shortLabel
                          : entry.label}
                      </Text>
                    </View>
                    <Text class="shrink-0 font-mono text-xs text-sidebar-foreground/65">
                      {count()}
                    </Text>
                  </View>
                );
              }}
            />
          </If>
        </View>

        {/* Tags */}
        <View class="gap-1.5">
          <View class="gap-1 px-1.5">
            <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-sidebar-foreground/75">
              {t("nav.tags")}
            </Text>
            <View class="h-px w-5 bg-sidebar-foreground/45" />
          </View>
          <If
            when={viewCounts().byTag.length > 0}
            else={
              <Text class="px-1.5 py-1 text-xs italic text-sidebar-foreground/60">
                暂无标签
              </Text>
            }
          >
            <View class="flex-row flex-wrap gap-1.5 px-1">
              <Each of={viewCounts().byTag}>
                {(entry) => {
                  const tagView = () => `tag:${entry().tag}` as const;
                  const active = () =>
                    activePage() === "library" && activeView() === tagView();
                  return (
                    <View
                      role="button"
                      onPress={() => setActiveView(tagView())}
                      class="flex-row items-center gap-1 rounded-(--radius) border px-2 py-0.5 transition-colors"
                      classList={{
                        "border-sidebar-primary bg-sidebar-primary": active(),
                        "border-sidebar-foreground/25 bg-sidebar-accent/40 hover:bg-sidebar-accent":
                          !active(),
                      }}
                    >
                      <Text
                        class="text-xs"
                        classList={{
                          "font-semibold text-sidebar-primary-foreground":
                            active(),
                          "text-sidebar-foreground/90": !active(),
                        }}
                      >
                        #{entry().tag}
                      </Text>
                      <Text
                        class="font-mono text-xs"
                        classList={{
                          "text-sidebar-primary-foreground/80": active(),
                          "text-sidebar-foreground/60": !active(),
                        }}
                      >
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

      {/* Bottom archival bar */}
      <View class="flex-row items-center gap-1 border-t border-sidebar-border px-2.5 py-2">
        <View
          testID="nav-sources-page"
          role="button"
          onPress={() => setActivePage("sources")}
          class="flex-1 items-center rounded-(--radius) py-1.5 transition-colors"
          classList={{
            "bg-sidebar-accent": activePage() === "sources",
            "hover:bg-sidebar-accent/55": activePage() !== "sources",
          }}
        >
          <Text class="text-xs font-medium text-sidebar-foreground">
            {t("nav.manageSources")}
          </Text>
        </View>
        <Text class="text-xs text-sidebar-foreground/30">|</Text>
        <View
          testID="nav-settings-page"
          role="button"
          onPress={() => setActivePage("settings")}
          class="flex-1 items-center rounded-(--radius) py-1.5 transition-colors"
          classList={{
            "bg-sidebar-accent": activePage() === "settings",
            "hover:bg-sidebar-accent/55": activePage() !== "settings",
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
