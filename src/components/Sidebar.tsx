import { Image, Text, token, View } from "nsh";
import { t } from "nsh/i18n";
import brandLogo from "../../assets/icon.svg";
import { activePage, activeView, setActivePage, setActiveView, viewCounts } from "../store";
import { Hint } from "../ui/Hint";

function RailButton(props: {
  id: string;
  icon: string;
  label: string;
  hint: string;
  active: boolean;
  badge?: number;
  onPress: () => void;
}) {
  return (
    <View
      testID={`nav-${props.id}`}
      role="button"
      accessibilityLabel={props.hint}
      accessibilityState={{ selected: props.active }}
      tooltip={<Hint text={props.hint} />}
      onPress={props.onPress}
      class="relative h-11 w-12 items-center justify-center rounded-(--radius) transition-colors focus-visible:bg-accent"
      classList={{
        "bg-primary/12": props.active,
        "hover:bg-accent/70": !props.active,
      }}
    >
      <Text
        class="text-base font-medium"
        classList={{
          "text-accent-foreground": props.active || props.id === "organize-page",
          "text-muted-foreground": !props.active && props.id !== "organize-page",
        }}
      >
        {props.icon}
      </Text>
      <Text
        style={{ fontSize: 10.5 }}
        classList={{
          "font-semibold text-accent-foreground": props.active,
          "font-medium text-sidebar-foreground": !props.active,
        }}
      >
        {props.label}
      </Text>
      <If when={(props.badge ?? 0) > 0}>
        <View
          testID={`nav-${props.id}-badge`}
          class="absolute top-0.5 right-0.5 min-w-4 items-center justify-center rounded-full px-1"
          classList={{
            "bg-primary": props.active,
            "bg-warning/20": !props.active,
          }}
        >
          <Text
            style={{ fontSize: 9 }}
            class="font-mono font-semibold"
            classList={{
              "text-primary-foreground": props.active,
              "text-warning": !props.active,
            }}
          >
            {props.badge! > 99 ? "99+" : String(props.badge)}
          </Text>
        </View>
      </If>
    </View>
  );
}

export function Sidebar() {
  const library = () => activePage() === "library";
  const inTags = () => activePage() === "tags" || (library() && activeView().startsWith("tag"));
  return (
    <View
      testID="navigation-rail"
      class="shrink-0 items-center justify-between rounded-2xl border border-card bg-card/75 py-2.5"
      style={{ width: 60, boxShadow: `0 3px 12px ${token("soft-shadow")}` }}
    >
      <View
        testID="sidebar-brand-logo"
        desktop={{ windowDrag: true }}
        accessibilityLabel={t("app.name")}
        tooltip={<Hint text={t("app.name")} />}
        class="h-9 w-9 items-center justify-center rounded-lg"
        style={{
          boxShadow: `0 3px 8px ${token("button-shadow")}`,
        }}
      >
        <Image
          testID="sidebar-brand-logo-image"
          src={brandLogo}
          accessibilityLabel={t("app.name")}
          class="h-9 w-9"
          style={{ objectFit: "contain" }}
        />
      </View>
      <View class="items-center gap-1">
        <RailButton id="all" icon="◎" label={t("rail.all")}
          hint={`${t("nav.all")} · ${viewCounts().all}`}
          active={library() && activeView() === "all"} onPress={() => setActiveView("all")} />
        <RailButton id="x" icon="X" label={t("x.nav")}
          hint={`${t("x.heading")} · ${viewCounts().x}`}
          active={library() && activeView() === "x"} onPress={() => setActiveView("x")} />
        <RailButton id="starred" icon="★" label={t("rail.starred")}
          hint={`${t("nav.starred")} · ${viewCounts().starred}`}
          active={library() && activeView() === "starred"} onPress={() => setActiveView("starred")} />
        <RailButton id="dup" icon="⧉" label={t("rail.duplicates")}
          hint={`${t("nav.duplicates")} · ${viewCounts().dup}`}
          active={library() && activeView() === "dup"} onPress={() => setActiveView("dup")} />
        <RailButton id="hidden" icon="⊘" label={t("rail.hidden")}
          hint={`${t("nav.hidden")} · ${viewCounts().hidden}`}
          badge={viewCounts().hidden}
          active={library() && activeView() === "hidden"} onPress={() => setActiveView("hidden")} />
        <RailButton id="tags-page" icon="#" label={library() ? t("nav.tags") : t("sidebar.allTags")}
          hint={`${t("sidebar.allTags")} · ${viewCounts().byTag.length}`}
          active={inTags()} onPress={() => setActivePage("tags")} />
        <RailButton id="organize-page" icon="✦" label={t("rail.organize")}
          hint={t("nav.organize")} active={activePage() === "organize"} onPress={() => setActivePage("organize")} />
      </View>
      <View class="items-center gap-1">
        <RailButton id="sources-page" icon="◉" label={t("rail.sources")}
          hint={t("nav.manageSources")} active={activePage() === "sources"} onPress={() => setActivePage("sources")} />
        <RailButton id="settings-page" icon="⚙" label={t("rail.settings")}
          hint={t("nav.settings")} active={activePage() === "settings"} onPress={() => setActivePage("settings")} />
      </View>
    </View>
  );
}
