import { effect, Text, View, type InputRef } from "nsh";
import { Input } from "nsh/base";
import { Kbd } from "./Badge";

export interface SearchFieldProps {
  value: string;
  placeholder: string;
  shortcutHint?: string;
  actionLabel?: string;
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
    <View class="flex-row items-stretch overflow-hidden rounded-(--radius) border border-primary/65 bg-card">
      <View class="flex-1 flex-row items-center gap-2 px-2.5 py-1.5">
        <Text class="text-xs font-semibold text-primary">✦</Text>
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
          role="button"
          onPress={() => props.onAction?.()}
          class="items-center justify-center border-l border-primary bg-primary px-3 py-1.5 active:bg-primary/90"
        >
          <Text class="text-xs font-semibold text-primary-foreground">
            {props.actionLabel}
          </Text>
        </View>
      </If>
    </View>
  );
}
