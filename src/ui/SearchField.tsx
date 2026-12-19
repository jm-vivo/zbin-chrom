import { effect, Text, View, type InputRef } from "nsh";
import { Input } from "nsh/base";
import { Kbd } from "./Badge";

export interface SearchFieldProps {
  value: string;
  placeholder: string;
  shortcutHint?: string;
  testID?: string;
  focusTick?: number;
  onChange: (value: string) => void;
  onSubmit?: () => void;
}

export function SearchField(props: SearchFieldProps) {
  let inputRef: InputRef | undefined;

  effect(() => {
    const tick = props.focusTick ?? 0;
    if (tick > 0) {
      inputRef?.focus();
    }
  });

  return (
    <View class="flex-row items-center gap-2 rounded-(--radius) border border-input bg-card px-2.5 py-1.5">
      <Text class="text-xs font-semibold text-muted-foreground">⌕</Text>
      <Input
        ref={(el) => {
          inputRef = el;
        }}
        testID={props.testID}
        value={props.value}
        placeholder={props.placeholder}
        submitBehavior="submit"
        onChange={(e) => props.onChange(e.value)}
        onSubmit={() => props.onSubmit?.()}
        class="flex-1 text-sm text-foreground placeholder:text-muted-foreground"
      />
      <If when={props.value.length > 0}>
        <View
          role="button"
          onPress={() => props.onChange("")}
          class="rounded px-1.5 py-0.5 hover:bg-muted"
        >
          <Text class="text-xs text-muted-foreground">✕</Text>
        </View>
      </If>
      <If when={props.shortcutHint && props.value.length === 0}>
        <Kbd>{props.shortcutHint ?? ""}</Kbd>
      </If>
    </View>
  );
}
