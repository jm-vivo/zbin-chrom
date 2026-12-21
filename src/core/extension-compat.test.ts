import { describe, expect, test } from "nsh/test";
import {
  compareVersions,
  DESKTOP_APP_VERSION,
  evaluateExtensionCompatibility,
  MIN_COMPATIBLE_EXTENSION_VERSION,
  parseSemver,
  resolveExtensionLocale,
} from "./extension-compat";

describe("extension-compat", () => {
  test("parses and compares semantic versions accurately", () => {
    expect(parseSemver("0.2.3")).toEqual([0, 2, 3]);
    expect(parseSemver("v1.10.2")).toEqual([1, 10, 2]);
    expect(parseSemver("invalid")).toBeNull();
    expect(parseSemver("")).toBeNull();

    expect(compareVersions("0.2.0", "0.2.3")).toBeLessThan(0);
    expect(compareVersions("0.2.3", "0.2.3")).toBe(0);
    expect(compareVersions("0.10.0", "0.2.9")).toBeGreaterThan(0);
  });

  test("allows independent desktop and extension version numbers when compatible", () => {
    const result = evaluateExtensionCompatibility({
      desktopVersion: "0.1.0",
      diskVersion: "0.2.3",
      loadedVersion: "0.2.3",
      minVersion: MIN_COMPATIBLE_EXTENSION_VERSION,
    });
    expect(result).toEqual({
      state: "current",
      diskVersion: "0.2.3",
      loadedVersion: "0.2.3",
      minVersion: "0.2.0",
      desktopVersion: "0.1.0",
      schemaVersion: 1,
      needsReload: false,
    });
    expect(DESKTOP_APP_VERSION).toBe("0.1.0");
  });

  test("flags outdated, incompatible, and unreported legacy extensions for reload", () => {
    const outdated = evaluateExtensionCompatibility({
      diskVersion: "0.2.3",
      loadedVersion: "0.2.0",
      minVersion: "0.2.0",
    });
    expect(outdated.state).toBe("update_available");
    expect(outdated.needsReload).toBe(true);

    const incompatible = evaluateExtensionCompatibility({
      diskVersion: "0.2.3",
      loadedVersion: "0.1.9",
      minVersion: "0.2.0",
    });
    expect(incompatible.state).toBe("incompatible");
    expect(incompatible.needsReload).toBe(true);

    const legacy = evaluateExtensionCompatibility({
      diskVersion: "0.2.3",
      loadedVersion: null,
      minVersion: "0.2.0",
    });
    expect(legacy.state).toBe("unknown");
    expect(legacy.needsReload).toBe(true);
  });

  test("resolves popup locale from desktop bridge first, then browser fallback", () => {
    expect(resolveExtensionLocale("en", "zh-CN")).toBe("en");
    expect(resolveExtensionLocale("zh-CN", "en-US")).toBe("zh-CN");
    expect(resolveExtensionLocale(null, "zh-TW")).toBe("zh-CN");
    expect(resolveExtensionLocale(undefined, "zh")).toBe("zh-CN");
    expect(resolveExtensionLocale(undefined, "en-US")).toBe("en");
    expect(resolveExtensionLocale(undefined, "ja-JP")).toBe("en");
    expect(resolveExtensionLocale(null, null)).toBe("en");
  });
});
