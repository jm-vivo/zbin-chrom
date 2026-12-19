import { describe, expect, test } from "nsh/test";
import { chromeTimeToMs, msToChromeTime } from "./chrome-time";

describe("chrome-time", () => {
  test("converts Chrome microsecond timestamp string to Unix ms", () => {
    // 2026-12-01T00:00:00.000Z => 1796083200000 ms => 13440556800000000 Chrome us
    expect(chromeTimeToMs("13440556800000000")).toBe(1796083200000);
    expect(chromeTimeToMs("13350000000000000")).toBe(1705526400000);
  });

  test("round-trips Unix ms to Chrome timestamp", () => {
    const ms = 1797604200000;
    const chromeStr = msToChromeTime(ms);
    expect(chromeTimeToMs(chromeStr)).toBe(ms);
  });

  test("handles zero, empty, and invalid values gracefully", () => {
    expect(chromeTimeToMs("0")).toBe(0);
    expect(chromeTimeToMs("")).toBe(0);
    expect(chromeTimeToMs(undefined)).toBe(0);
    expect(chromeTimeToMs("invalid")).toBe(0);
    expect(msToChromeTime(0)).toBe("0");
  });
});
