import { Text, View } from "nsh";
import type { BrowserKind } from "../core/types";
import { SourceDot } from "./SourceDot";

export function Badge(props: {
  testID?: string;
  label: string;
  browser?: BrowserKind;
  variant?: "default" | "accent" | "warning" | "destructive" | "popover";
  onPress?: () => void;
}) {
  const variant = () => props.variant ?? "default";
  return (
    <View
      testID={props.testID}
      role={props.onPress ? "button" : undefined}
      onPress={props.onPress}
      class="flex-row items-center gap-1.5 rounded-(--radius) border px-1.5 py-0.5"
      classList={{
        "border-border bg-card": variant() === "default",
        "border-primary/30 bg-accent": variant() === "accent",
        "border-warning/40 bg-warning/10": variant() === "warning",
        "border-destructive/40 bg-destructive/10": variant() === "destructive",
        "border-popover-foreground/30 bg-popover-foreground/10":
          variant() === "popover",
      }}
    >
      <If when={props.browser}>
        {(b) => <SourceDot browser={b()} />}
      </If>
      <Text
        class="text-xs font-medium"
        classList={{
          "text-foreground/85": variant() === "default",
          "text-accent-foreground": variant() === "accent",
          "text-warning": variant() === "warning",
          "text-destructive": variant() === "destructive",
          "text-popover-foreground": variant() === "popover",
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

export function Kbd(props: {
  children: string;
  tone?: "default" | "popover";
  testID?: string;
}) {
  const isPopover = () => props.tone === "popover";
  return (
    <View
      testID={props.testID}
      class="rounded-(--radius) border px-1.5 py-0.5"
      classList={{
        "border-border bg-muted": !isPopover(),
        "border-popover-foreground/35 bg-popover-foreground/10": isPopover(),
      }}
    >
      <Text
        class="font-mono text-xs"
        classList={{
          "text-muted-foreground": !isPopover(),
          "text-popover-foreground/90": isPopover(),
        }}
      >
        {props.children}
      </Text>
    </View>
  );
}
