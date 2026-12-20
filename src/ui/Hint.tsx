import { Text } from "nsh";
import { Tooltip } from "nsh/base";

export function Hint(props: { text: string }) {
  return (
    <Tooltip class="max-w-80 rounded-lg border border-border bg-popover px-2.5 py-1.5 shadow-sm">
      <Text class="text-xs text-popover-foreground">{props.text}</Text>
    </Tooltip>
  );
}
