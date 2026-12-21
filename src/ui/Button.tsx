import { Text, View } from "nsh";
import type { JSX } from "nsh";

export interface ButtonProps {
  label?: string;
  variant?: "primary" | "secondary" | "ghost" | "destructive";
  size?: "sm" | "md";
  disabled?: boolean;
  expanded?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  onPress?: () => void;
  children?: JSX.Element;
}

export function Button(props: ButtonProps) {
  const variant = () => props.variant ?? "secondary";
  const size = () => props.size ?? "md";

  return (
    <View
      testID={props.testID}
      role="button"
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityHint={props.accessibilityHint}
      accessibilityState={
        props.expanded !== undefined ? { expanded: props.expanded } : undefined
      }
      onPress={props.onPress}
      class="flex-row items-center justify-center gap-1.5 rounded-(--radius) border transition-colors focus-visible:border-ring disabled:opacity-45"
      classList={{
        "px-2.5 py-1": size() === "sm",
        "px-3.5 py-1.5": size() === "md",
        "border-primary bg-primary active:bg-primary/90":
          variant() === "primary",
        "border-border bg-secondary hover:bg-accent active:bg-accent/80":
          variant() === "secondary",
        "border-transparent bg-transparent hover:bg-muted active:bg-muted/80":
          variant() === "ghost",
        "border-destructive/40 bg-destructive/10 hover:bg-destructive/15 active:bg-destructive/20":
          variant() === "destructive",
      }}
    >
      {props.children}
      <If when={props.label !== undefined}>
        <Text
          class="font-medium"
          classList={{
            "text-xs": size() === "sm",
            "text-sm": size() === "md",
            "text-primary-foreground": variant() === "primary",
            "text-secondary-foreground": variant() === "secondary",
            "text-foreground": variant() === "ghost",
            "text-destructive": variant() === "destructive",
          }}
        >
          {props.label}
        </Text>
      </If>
    </View>
  );
}
