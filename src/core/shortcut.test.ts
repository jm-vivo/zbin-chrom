import { describe, expect, test } from "nsh/test";
import {
  DEFAULT_QUICK_SHORTCUT,
  formatShortcut,
  IN_APP_SEARCH_SHORTCUT,
  normalizeShortcut,
  shortcutFromKeyEvent,
  validateShortcut,
} from "./shortcut";

describe("shortcut helpers", () => {
  test("validates and canonicalizes modifier aliases and ordering", () => {
    expect(validateShortcut("Option+Space")).toEqual({
      ok: true,
      value: "alt+space",
    });
    expect(validateShortcut("Cmd+Shift+Space")).toEqual({
      ok: true,
      value: "shift+mod+space",
    });
    expect(validateShortcut("Control+Alt+Shift+k")).toEqual({
      ok: true,
      value: "ctrl+alt+shift+k",
    });
    expect(normalizeShortcut("command+opt+space")).toBe("alt+mod+space");
    expect(normalizeShortcut("F9")).toBeNull();
    expect(normalizeShortcut("ctrl+f9")).toBe("ctrl+f9");
  });

  test("rejects bare keys, malformed strings, and reserved in-app search shortcut", () => {
    expect(validateShortcut("space")).toEqual({ ok: false, reason: "noModifier" });
    expect(validateShortcut("k")).toEqual({ ok: false, reason: "noModifier" });
    expect(validateShortcut("")).toEqual({ ok: false, reason: "invalid" });
    expect(validateShortcut("alt+")).toEqual({ ok: false, reason: "invalid" });
    expect(validateShortcut("alt+space+k")).toEqual({ ok: false, reason: "invalid" });
    expect(validateShortcut("mod+k")).toEqual({ ok: false, reason: "reserved" });
    expect(validateShortcut("cmd+k")).toEqual({ ok: false, reason: "reserved" });
  });

  test("formats shortcuts for macOS symbols and Windows/Linux text", () => {
    expect(formatShortcut(DEFAULT_QUICK_SHORTCUT, "macos")).toBe("⌥Space");
    expect(formatShortcut("mod+shift+space", "macos")).toBe("⇧⌘Space");
    expect(formatShortcut("ctrl+space", "macos")).toBe("⌃Space");
    expect(formatShortcut(IN_APP_SEARCH_SHORTCUT, "macos")).toBe("⌘K");
    expect(formatShortcut("cmd+k", "macos")).toBe("⌘K");

    expect(formatShortcut(DEFAULT_QUICK_SHORTCUT, "windows")).toBe("Alt+Space");
    expect(formatShortcut("mod+shift+space", "windows")).toBe("Ctrl+Shift+Space");
    expect(formatShortcut("mod+alt+space", "linux")).toBe("Ctrl+Alt+Space");
    expect(formatShortcut(IN_APP_SEARCH_SHORTCUT, "windows")).toBe("Ctrl+K");
    expect(formatShortcut("cmd+k", "windows")).toBe("Ctrl+K");
  });

  test("extracts canonical shortcuts from KeyEvent using physical code when Option alters key", () => {
    // macOS turns Option+Space into non-breaking space; physical code remains "Space"
    expect(
      shortcutFromKeyEvent(
        {
          key: "\u00a0",
          code: "Space",
          modifiers: { alt: true },
        },
        "macos",
      ),
    ).toEqual({ ok: true, value: "alt+space" });

    // Modifier-only press is ignored
    expect(
      shortcutFromKeyEvent(
        { key: "Meta", code: "MetaLeft", modifiers: { meta: true } },
        "macos",
      ),
    ).toBeNull();

    // Bare key returns noModifier
    expect(
      shortcutFromKeyEvent(
        { key: "k", code: "KeyK", modifiers: {} },
        "macos",
      ),
    ).toEqual({ ok: false, reason: "noModifier" });

    // Reserved in-app shortcut is flagged
    expect(
      shortcutFromKeyEvent(
        { key: "k", code: "KeyK", modifiers: { meta: true } },
        "macos",
      ),
    ).toEqual({ ok: false, reason: "reserved" });

    // Empty code falls back to logical key
    expect(
      shortcutFromKeyEvent(
        { key: " ", code: "", modifiers: { ctrl: true, shift: true } },
        "windows",
      ),
    ).toEqual({ ok: true, value: "shift+mod+space" });
  });
});
