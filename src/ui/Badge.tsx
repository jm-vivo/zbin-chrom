import { Text, View } from "nsh";
import type { BrowserKind } from "../core/types";
import { SourceDot } from "./SourceDot";

export function Badge(props: {
  label: string;
  browser?: BrowserKind;
  variant?: "default" | "accent" | "warning" | "destructive";
  onPress?: () => void;
}) {
  const variant = () => props.variant ?? "default";
  return (
    <View
      role={props.onPress ? "button" : undefined}
      onPress={props.onPress}
      class="flex-row items-center gap-1.5 rounded-md border px-1.5 py-0.5"
      classList={{
        "border-border bg-muted": variant() === "default",
        "border-primary/25 bg-accent": variant() === "accent",
        "border-warning/30 bg-warning/10": variant() === "warning",
        "border-destructive/30 bg-destructive/10": variant() === "destructive",
      }}
    >
      <If when={props.browser}>
        {(b) => <SourceDot browser={b()} />}
      </If>
      <Text
        class="text-xs font-medium"
        classList={{
          "text-muted-foreground": variant() === "default",
          "text-accent-foreground": variant() === "accent",
          "text-warning": variant() === "warning",
          "text-destructive": variant() === "destructive",
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

export function Kbd(props: { children: string }) {
  return (
    <View class="rounded border border-border bg-muted px-1.5 py-0.5">
      <Text class="font-mono text-xs text-muted-foreground">
        {props.children}
      </Text>
    </View>
  );
}
