import { computed, effect, Scroll, signal, Text, untracked, View, type ScrollRef, type ViewRef } from "nsh";
import { Menu, MenuItem } from "nsh/base";
import { t } from "nsh/i18n";
import { formatShortProfileId } from "../core/account-bridge";
import type { Source } from "../core/types";
import { activeView, formatSourceLabel, setSourceFilter, sourceCountBreakdown, sourceFilter, sources, viewCounts, xSources } from "../store";
import { Hint } from "../ui/Hint";
import { SourceDot } from "../ui/SourceDot";

function SourceChip(props: { source?: Source; label: string; maxWidth?: number; fill?: boolean }) {
  let chip: ViewRef | undefined;
  const id = () => props.source?.id ?? null;
  const selected = () => sourceFilter() === id();
  const tooltipText = () => {
    if (!props.source) return props.label;
    const b = sourceCountBreakdown(props.source.id);
    const who = props.source.account ?? props.label;
    if (!b) return who;
    return `${who} · ${t("sources.batchSummary", { raw: b.rawCount, visible: b.visibleCount })}`;
  };
  let wasSelected = false;
  effect(() => {
    const isSel = selected();
    const hasMax = Boolean(props.maxWidth);
    if (isSel && !wasSelected && hasMax) {
      chip?.reveal({ horizontal: "nearest", animated: false });
    }
    wasSelected = isSel;
  });
  return (
    <View
      ref={(ref) => { chip = ref; }}
      testID={`source-chip-${id() ?? "all"}`}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: selected() }}
      tooltip={<Hint text={tooltipText()} />}
      onPress={() => setSourceFilter(id())}
      style={{ maxWidth: props.maxWidth, width: props.fill ? props.maxWidth : undefined }}
      class="h-7 shrink-0 flex-row items-center justify-center gap-1.5 rounded-full border px-2.5 transition-colors"
      classList={{
        "border-source-active bg-source-active": selected(),
        "border-input/80 bg-card/70 hover:bg-card": !selected(),
      }}
    >
      <If when={props.source}>{(src) => <SourceDot browser={src().browser} />}</If>
      <Text
        class="min-w-0 shrink line-clamp-1 text-xs"
        classList={{
          "font-semibold text-primary-foreground": selected(),
          "font-medium text-sidebar-foreground": !selected(),
        }}
      >
        {props.label}
      </Text>
      <If when={props.source}>
        {(src) => (
          <Text class="font-mono text-xs" classList={{
            "text-primary-foreground/90": selected(),
            "text-muted-foreground": !selected(),
          }}>
            {(activeView() === "hidden" ? viewCounts().hiddenBySource[src().id] : viewCounts().bySource[src().id]) ?? 0}
          </Text>
        )}
      </If>
    </View>
  );
}

export function SourceBar() {
  let scroller: ScrollRef | undefined;
  const width = signal(0);
  const profiles = computed(() => {
    const enabled = activeView() === "x" ? xSources() : sources().filter((s) => s.enabled);
    const names = enabled.map((s) => formatSourceLabel(s.id));
    const firstPass = enabled.map((source, index) => {
      const name = names[index]!;
      const shared = names.indexOf(name) !== names.lastIndexOf(name);
      const shortId = formatShortProfileId(source.profileId);
      if (!shared && (!shortId || source.account)) return { source, label: name };
      const detail =
        source.account?.split("@")[0] ||
        (shortId ? `#${shortId}` : source.profileDir);
      return { source, label: `${name} · ${detail}` };
    });
    const labels = firstPass.map((p) => p.label);
    return firstPass.map((entry, index) => {
      const label = labels[index]!;
      if (labels.indexOf(label) === labels.lastIndexOf(label)) return entry;
      const shortId = formatShortProfileId(entry.source.profileId);
      const fallbackTag = shortId || entry.source.id.slice(-6);
      return { ...entry, label: `${label} (#${fallbackTag})` };
    });
  });
  // Size complete chips to the available width, keeping the reset and menu in reach.
  const slots = () => Math.max(1, Math.floor((width() + 6) / 124));
  const overflow = () => slots() < profiles().length;
  const chipWidth = () => width() ? Math.floor((width() + 6) / slots()) - 6 : undefined;
  let prevFilter = untracked(sourceFilter);
  effect(() => {
    const nextFilter = sourceFilter();
    if (!nextFilter && prevFilter !== null) {
      scroller?.scrollTo({ x: 0, animated: false });
    }
    prevFilter = nextFilter;
  });
  return (
    <View testID="source-bar" class="h-8 flex-row items-center gap-1.5">
      <SourceChip label={activeView() === "x" ? t("x.accounts") : t("rail.allSources")} />
      <Scroll horizontal scrollbar={false} class="min-w-0 flex-1" contentClass="flex-row items-center gap-1.5"
        ref={(node) => { scroller = node; }} onLayout={(e) => width.set(e.bounds.size.width)}>
        <Each of={profiles()} key={(profile) => profile.source.id}>
          {(profile) => <SourceChip source={profile().source} label={profile().label} maxWidth={chipWidth()} fill={overflow()} />}
        </Each>
      </Scroll>
      <If when={profiles().length > 1}>
        <Menu
          align="end"
          popupClass="min-w-48 rounded-xl border border-border bg-popover p-1 shadow-md"
          trigger={
            <View testID="source-menu" role="button" accessibilityLabel={t("rail.more")} tooltip={<Hint text={t("rail.more")} />}
              class="h-7 w-7 items-center justify-center rounded-full bg-card/70 hover:bg-card">
              <Text class="text-sm text-muted-foreground">⌄</Text>
            </View>
          }
        >
          <Each of={profiles()} key={(profile) => profile.source.id}>
            {(profile) => (
              <MenuItem
                testID={`source-option-${profile().source.id}`}
                class="flex-row items-center gap-2 rounded-lg px-3 py-2 hover:bg-accent focus:bg-accent"
                onSelect={() => setSourceFilter(profile().source.id)}
              >
                <SourceDot browser={profile().source.browser} />
                <Text class="max-w-72 text-xs text-foreground">{profile().label}</Text>
                <If when={sourceFilter() === profile().source.id}>
                  <Text class="text-xs text-primary">✓</Text>
                </If>
              </MenuItem>
            )}
          </Each>
        </Menu>
      </If>
    </View>
  );
}
