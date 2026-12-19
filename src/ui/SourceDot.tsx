import { View } from "nsh";
import type { BrowserKind } from "../core/types";

export function SourceDot(props: { browser: BrowserKind; size?: "sm" | "md" }) {
  const isMd = () => props.size === "md";
  return (
    <View
      class="shrink-0 rounded-full"
      classList={{
        "h-2 w-2": !isMd(),
        "h-2.5 w-2.5": isMd(),
        "bg-chrome": props.browser === "chrome",
        "bg-edge": props.browser === "edge",
        "bg-brave": props.browser === "brave",
        "bg-arc": props.browser === "arc",
        "bg-vivaldi": props.browser === "vivaldi",
        "bg-chromium": props.browser === "chromium",
      }}
    />
  );
}
