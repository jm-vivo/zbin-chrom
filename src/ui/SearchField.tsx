import { effect, Text, token, View, type InputRef } from "nsh";
import { Input } from "nsh/base";
import { Kbd } from "./Badge";

export interface SearchFieldProps {
  value: string;
  placeholder: string;
  shortcutHint?: string;
  actionLabel?: string;
  actionActive?: boolean;
  onAction?: () => void;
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
    <View
      testID="search-shell"
      class="h-11 flex-row items-center rounded-xl border border-card bg-card/95 px-1.5 focus-within:border-primary/50"
      style={{ boxShadow: `0 2px 10px ${token("soft-shadow")}` }}
    >
      <View class="min-w-0 flex-1 flex-row items-center gap-2 px-2">
        <View class="h-4 w-4">
          <View class="h-3 w-3 rounded-full border-2 border-muted-foreground" />
          <View class="absolute bottom-0.5 right-0 h-0.5 w-1.5 rotate-45 rounded-full bg-muted-foreground" />
        </View>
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
            testID="clear-search"
            role="button"
            onPress={() => props.onChange("")}
            class="rounded-(--radius) px-1.5 py-0.5 hover:bg-muted"
          >
            <Text class="text-xs text-muted-foreground">✕</Text>
          </View>
        </If>
        <If when={props.shortcutHint && props.value.length === 0}>
          <Kbd>{props.shortcutHint ?? ""}</Kbd>
        </If>
      </View>

      <If when={props.actionLabel && props.onAction}>
        <View
          testID="filter-toggle"
          role="button"
          onPress={() => props.onAction?.()}
          class="items-center justify-center rounded-lg px-2.5 py-1.5 hover:bg-accent"
          classList={{ "bg-accent": !!props.actionActive }}
        >
          <Text class="text-xs font-medium text-accent-foreground">
            {props.actionLabel}
          </Text>
        </View>
      </If>
    </View>
  );
}
