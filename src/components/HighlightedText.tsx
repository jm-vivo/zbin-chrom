import { Text } from "nsh";
import type { HighlightRange } from "../core/types";

interface TextSegment {
  text: string;
  hit: boolean;
}

function splitByRanges(
  text: string,
  ranges: readonly HighlightRange[],
): TextSegment[] {
  if (!ranges.length) return [{ text, hit: false }];
  const segs: TextSegment[] = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    const s = Math.max(cursor, Math.min(text.length, start));
    const e = Math.max(s, Math.min(text.length, end));
    if (s > cursor) {
      segs.push({ text: text.slice(cursor, s), hit: false });
    }
    if (e > s) {
      segs.push({ text: text.slice(s, e), hit: true });
    }
    cursor = e;
  }
  if (cursor < text.length) {
    segs.push({ text: text.slice(cursor), hit: false });
  }
  return segs;
}

export function HighlightedText(props: {
  text: string;
  ranges: readonly HighlightRange[];
  class?: string;
}) {
  const segments = () => splitByRanges(props.text, props.ranges);

  return (
    <Text class={props.class}>
      <Each of={segments()} key="index">
        {(seg) => (
          <If when={seg().hit} else={<Text>{seg().text}</Text>}>
            <Text class="font-semibold text-primary">{seg().text}</Text>
          </If>
        )}
      </Each>
    </Text>
  );
}
