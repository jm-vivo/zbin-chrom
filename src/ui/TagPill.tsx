import { Text, View } from "nsh";
import { resolveTagTone, type TagTone } from "../core/tag-tone";

export interface TagPillProps {
  tag: string;
  /** Display label override (defaults to `#${tag}`). */
  label?: string;
  /** Optional numeric badge shown inside the pill (e.g. bookmark count). */
  count?: number;
  /** `"canvas"` for cream/midnight main surfaces; `"sidebar"` for the deep Prussian blue sidebar. */
  surface?: "canvas" | "sidebar";
  /** `"solid"` fills the pill with full saturated color; `"tinted"` uses vivid border + tinted fill + colored dot. */
  emphasis?: "solid" | "tinted";
  /** Highlights as currently active/selected. */
  active?: boolean;
  /** Renders a clickable `×` remove action. */
  onRemove?: () => void;
  onPress?: () => void;
  testID?: string;
}

/**
 * High-contrast domain-colored tag pill strictly powered by semantic `theme.json` tokens.
 * Ensures tags stay vividly legible across cream parchment, selected accent rows,
 * dark midnight mode, and the deep Prussian blue sidebar.
 */
export function TagPill(props: TagPillProps) {
  const tone = (): TagTone => resolveTagTone(props.tag);
  const surface = () => props.surface ?? "canvas";
  const isSidebar = () => surface() === "sidebar";
  const isSolid = () =>
    props.emphasis === "solid" || Boolean(props.active);
  const textLabel = () => props.label ?? `#${props.tag}`;

  return (
    <View
      testID={props.testID}
      role={props.onPress ? "button" : undefined}
      onPress={props.onPress}
      class="flex-row items-center gap-1.5 rounded-(--radius) border px-2 py-0.5 transition-colors"
      classList={{
        // === Sidebar surface (deep Prussian blue background) ===
        "border-tag-ai-vivid bg-tag-ai-vivid":
          isSidebar() && isSolid() && tone() === "ai",
        "border-tag-dev-vivid bg-tag-dev-vivid":
          isSidebar() && isSolid() && tone() === "dev",
        "border-tag-docs-vivid bg-tag-docs-vivid":
          isSidebar() && isSolid() && tone() === "docs",
        "border-tag-design-vivid bg-tag-design-vivid":
          isSidebar() && isSolid() && tone() === "design",
        "border-tag-work-vivid bg-tag-work-vivid":
          isSidebar() && isSolid() && tone() === "work",
        "border-tag-read-vivid bg-tag-read-vivid":
          isSidebar() && isSolid() && tone() === "read",
        "border-tag-media-vivid bg-tag-media-vivid":
          isSidebar() && isSolid() && tone() === "media",
        "border-tag-cleanup-vivid bg-tag-cleanup-vivid":
          isSidebar() && isSolid() && tone() === "cleanup",

        "border-tag-ai-vivid/80 bg-tag-ai-vivid/20 hover:bg-tag-ai-vivid/35":
          isSidebar() && !isSolid() && tone() === "ai",
        "border-tag-dev-vivid/80 bg-tag-dev-vivid/20 hover:bg-tag-dev-vivid/35":
          isSidebar() && !isSolid() && tone() === "dev",
        "border-tag-docs-vivid/80 bg-tag-docs-vivid/20 hover:bg-tag-docs-vivid/35":
          isSidebar() && !isSolid() && tone() === "docs",
        "border-tag-design-vivid/80 bg-tag-design-vivid/20 hover:bg-tag-design-vivid/35":
          isSidebar() && !isSolid() && tone() === "design",
        "border-tag-work-vivid/80 bg-tag-work-vivid/20 hover:bg-tag-work-vivid/35":
          isSidebar() && !isSolid() && tone() === "work",
        "border-tag-read-vivid/80 bg-tag-read-vivid/20 hover:bg-tag-read-vivid/35":
          isSidebar() && !isSolid() && tone() === "read",
        "border-tag-media-vivid/80 bg-tag-media-vivid/20 hover:bg-tag-media-vivid/35":
          isSidebar() && !isSolid() && tone() === "media",
        "border-tag-cleanup-vivid/80 bg-tag-cleanup-vivid/20 hover:bg-tag-cleanup-vivid/35":
          isSidebar() && !isSolid() && tone() === "cleanup",

        // === Canvas surface (parchment / dark card / selected rows) ===
        "border-tag-ai bg-tag-ai":
          !isSidebar() && isSolid() && tone() === "ai",
        "border-tag-dev bg-tag-dev":
          !isSidebar() && isSolid() && tone() === "dev",
        "border-tag-docs bg-tag-docs":
          !isSidebar() && isSolid() && tone() === "docs",
        "border-tag-design bg-tag-design":
          !isSidebar() && isSolid() && tone() === "design",
        "border-tag-work bg-tag-work":
          !isSidebar() && isSolid() && tone() === "work",
        "border-tag-read bg-tag-read":
          !isSidebar() && isSolid() && tone() === "read",
        "border-tag-media bg-tag-media":
          !isSidebar() && isSolid() && tone() === "media",
        "border-tag-cleanup bg-tag-cleanup":
          !isSidebar() && isSolid() && tone() === "cleanup",

        "border-tag-ai/65 bg-tag-ai/15 hover:bg-tag-ai/25":
          !isSidebar() && !isSolid() && tone() === "ai",
        "border-tag-dev/65 bg-tag-dev/15 hover:bg-tag-dev/25":
          !isSidebar() && !isSolid() && tone() === "dev",
        "border-tag-docs/65 bg-tag-docs/15 hover:bg-tag-docs/25":
          !isSidebar() && !isSolid() && tone() === "docs",
        "border-tag-design/65 bg-tag-design/15 hover:bg-tag-design/25":
          !isSidebar() && !isSolid() && tone() === "design",
        "border-tag-work/65 bg-tag-work/15 hover:bg-tag-work/25":
          !isSidebar() && !isSolid() && tone() === "work",
        "border-tag-read/65 bg-tag-read/15 hover:bg-tag-read/25":
          !isSidebar() && !isSolid() && tone() === "read",
        "border-tag-media/65 bg-tag-media/15 hover:bg-tag-media/25":
          !isSidebar() && !isSolid() && tone() === "media",
        "border-tag-cleanup/65 bg-tag-cleanup/15 hover:bg-tag-cleanup/25":
          !isSidebar() && !isSolid() && tone() === "cleanup",
      }}
    >
      {/* Saturated color indicator dot on tinted pills */}
      <If when={!isSolid()}>
        <View
          class="h-1.5 w-1.5 shrink-0 rounded-full"
          classList={{
            "bg-tag-ai-vivid": isSidebar() && tone() === "ai",
            "bg-tag-dev-vivid": isSidebar() && tone() === "dev",
            "bg-tag-docs-vivid": isSidebar() && tone() === "docs",
            "bg-tag-design-vivid": isSidebar() && tone() === "design",
            "bg-tag-work-vivid": isSidebar() && tone() === "work",
            "bg-tag-read-vivid": isSidebar() && tone() === "read",
            "bg-tag-media-vivid": isSidebar() && tone() === "media",
            "bg-tag-cleanup-vivid": isSidebar() && tone() === "cleanup",
            "bg-tag-ai": !isSidebar() && tone() === "ai",
            "bg-tag-dev": !isSidebar() && tone() === "dev",
            "bg-tag-docs": !isSidebar() && tone() === "docs",
            "bg-tag-design": !isSidebar() && tone() === "design",
            "bg-tag-work": !isSidebar() && tone() === "work",
            "bg-tag-read": !isSidebar() && tone() === "read",
            "bg-tag-media": !isSidebar() && tone() === "media",
            "bg-tag-cleanup": !isSidebar() && tone() === "cleanup",
          }}
        />
      </If>

      <Text
        class="text-xs font-semibold"
        classList={{
          "text-sidebar": isSidebar() && isSolid(),
          "text-tag-foreground": !isSidebar() && isSolid(),

          "text-tag-ai-vivid": isSidebar() && !isSolid() && tone() === "ai",
          "text-tag-dev-vivid": isSidebar() && !isSolid() && tone() === "dev",
          "text-tag-docs-vivid": isSidebar() && !isSolid() && tone() === "docs",
          "text-tag-design-vivid":
            isSidebar() && !isSolid() && tone() === "design",
          "text-tag-work-vivid": isSidebar() && !isSolid() && tone() === "work",
          "text-tag-read-vivid": isSidebar() && !isSolid() && tone() === "read",
          "text-tag-media-vivid":
            isSidebar() && !isSolid() && tone() === "media",
          "text-tag-cleanup-vivid":
            isSidebar() && !isSolid() && tone() === "cleanup",

          "text-tag-ai": !isSidebar() && !isSolid() && tone() === "ai",
          "text-tag-dev": !isSidebar() && !isSolid() && tone() === "dev",
          "text-tag-docs": !isSidebar() && !isSolid() && tone() === "docs",
          "text-tag-design": !isSidebar() && !isSolid() && tone() === "design",
          "text-tag-work": !isSidebar() && !isSolid() && tone() === "work",
          "text-tag-read": !isSidebar() && !isSolid() && tone() === "read",
          "text-tag-media": !isSidebar() && !isSolid() && tone() === "media",
          "text-tag-cleanup": !isSidebar() && !isSolid() && tone() === "cleanup",
        }}
      >
        {textLabel()}
      </Text>

      <If when={props.count !== undefined}>
        <Text
          class="font-mono text-xs font-semibold"
          classList={{
            "text-sidebar/80": isSidebar() && isSolid(),
            "text-tag-foreground/85": !isSidebar() && isSolid(),
            "text-sidebar-foreground/95": isSidebar() && !isSolid(),
            "text-foreground/75": !isSidebar() && !isSolid(),
          }}
        >
          {props.count}
        </Text>
      </If>

      <If when={props.onRemove}>
        {(remove) => (
          <View
            role="button"
            onPress={() => remove()()}
            class="pl-0.5"
          >
            <Text
              class="text-xs font-bold"
              classList={{
                "text-tag-foreground/85": isSolid() && !isSidebar(),
                "text-sidebar/85": isSolid() && isSidebar(),
                "text-foreground/70": !isSolid() && !isSidebar(),
                "text-sidebar-foreground/85": !isSolid() && isSidebar(),
              }}
            >
              ×
            </Text>
          </View>
        )}
      </If>
    </View>
  );
}
