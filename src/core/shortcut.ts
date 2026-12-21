export const DEFAULT_QUICK_SHORTCUT = "alt+space";
export const IN_APP_SEARCH_SHORTCUT = "mod+k";
export const SHORTCUT_STORAGE_KEY = "quickSearchShortcut";

export const QUICK_SHORTCUT_PRESETS = [
  "alt+space",
  "mod+shift+space",
  "ctrl+space",
  "alt+shift+space",
  "mod+shift+k",
  "mod+alt+space",
] as const;

export type ShortcutValidationError = "invalid" | "noModifier" | "reserved";

export type ShortcutValidationResult =
  | { ok: true; value: string }
  | { ok: false; reason: ShortcutValidationError };

const MODIFIER_ORDER = ["ctrl", "alt", "shift", "mod"] as const;
type CanonicalModifier = (typeof MODIFIER_ORDER)[number];

const MODIFIER_ALIASES: Record<string, CanonicalModifier> = {
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  opt: "alt",
  option: "alt",
  shift: "shift",
  mod: "mod",
  cmdorctrl: "mod",
  cmd: "mod",
  command: "mod",
  meta: "mod",
  super: "mod",
  win: "mod",
};

const KEY_ALIASES: Record<string, string> = {
  " ": "space",
  spacebar: "space",
  space: "space",
  esc: "escape",
  escape: "escape",
  return: "enter",
  enter: "enter",
  tab: "tab",
  backspace: "backspace",
  del: "delete",
  delete: "delete",
  ins: "insert",
  insert: "insert",
  arrowup: "up",
  up: "up",
  arrowdown: "down",
  down: "down",
  arrowleft: "left",
  left: "left",
  arrowright: "right",
  right: "right",
  home: "home",
  end: "end",
  pageup: "pageup",
  pagedown: "pagedown",
  "=": "plus",
  equal: "plus",
  plus: "plus",
  "-": "minus",
  minus: "minus",
};

const NAMED_KEYS = new Set([
  "space",
  "enter",
  "escape",
  "tab",
  "backspace",
  "delete",
  "insert",
  "up",
  "down",
  "left",
  "right",
  "home",
  "end",
  "pageup",
  "pagedown",
  "plus",
  "minus",
]);

const PUNCTUATION_KEYS = new Set([",", ".", "/", ";", "'", "[", "]", "\\", "`"]);

const CODE_TO_KEY: Record<string, string> = {
  Space: "space",
  Enter: "enter",
  Escape: "escape",
  Tab: "tab",
  Backspace: "backspace",
  Delete: "delete",
  Insert: "insert",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
  Equal: "plus",
  Minus: "minus",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Backquote: "`",
};

const PURE_MODIFIER_KEYS = new Set([
  "shift",
  "control",
  "ctrl",
  "alt",
  "option",
  "meta",
  "command",
  "os",
  "super",
  "capslock",
  "dead",
  "unidentified",
]);

const MAC_MODIFIER_LABELS: Record<CanonicalModifier, string> = {
  ctrl: "⌃",
  alt: "⌥",
  shift: "⇧",
  mod: "⌘",
};

const OTHER_MODIFIER_LABELS: Record<CanonicalModifier, string> = {
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  mod: "Ctrl",
};

const KEY_LABELS: Record<string, string> = {
  space: "Space",
  enter: "↵",
  escape: "Esc",
  tab: "Tab",
  backspace: "⌫",
  delete: "Del",
  insert: "Ins",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
  home: "Home",
  end: "End",
  pageup: "PgUp",
  pagedown: "PgDn",
  plus: "+",
  minus: "-",
};

function isValidKeyToken(token: string): boolean {
  if (NAMED_KEYS.has(token) || PUNCTUATION_KEYS.has(token)) return true;
  if (/^[a-z0-9]$/.test(token)) return true;
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(token)) return true;
  return false;
}

function parseCanonicalShortcut(raw: string):
  | { ok: true; value: string }
  | { ok: false; reason: "invalid" | "noModifier" } {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return { ok: false, reason: "invalid" };

  const parts = trimmed.split("+").map((p) => p.trim());
  if (parts.some((p) => p.length === 0)) {
    return { ok: false, reason: "invalid" };
  }

  const mods = new Set<CanonicalModifier>();
  let key: string | null = null;

  for (const part of parts) {
    const mod = MODIFIER_ALIASES[part];
    if (mod) {
      mods.add(mod);
      continue;
    }

    const mapped = KEY_ALIASES[part] ?? part;
    if (!isValidKeyToken(mapped) || key !== null) {
      return { ok: false, reason: "invalid" };
    }
    key = mapped;
  }

  if (!key) return { ok: false, reason: "invalid" };
  if (mods.size === 0) return { ok: false, reason: "noModifier" };

  const orderedMods = MODIFIER_ORDER.filter((m) => mods.has(m));
  return { ok: true, value: [...orderedMods, key].join("+") };
}

/**
 * Validates and canonicalizes a shortcut string into NSH's lowercase format,
 * e.g. `"Option+Space"` -> `{ ok: true, value: "alt+space" }`.
 */
export function validateShortcut(raw: string): ShortcutValidationResult {
  const parsed = parseCanonicalShortcut(raw);
  if (!parsed.ok) return parsed;
  if (parsed.value === IN_APP_SEARCH_SHORTCUT) {
    return { ok: false, reason: "reserved" };
  }
  return parsed;
}

/**
 * Normalizes a shortcut string, or returns `null` if invalid/unsupported.
 */
export function normalizeShortcut(raw: string): string | null {
  const res = validateShortcut(raw);
  return res.ok ? res.value : null;
}

const OTHER_MODIFIER_ORDER: readonly CanonicalModifier[] = [
  "mod",
  "ctrl",
  "alt",
  "shift",
];

/**
 * Returns a human-friendly display label for a shortcut on the given OS.
 * macOS uses symbol notation (`⌥Space`, `⌘⇧Space`); other OSes use `Alt+Space`, `Ctrl+Shift+Space`.
 */
export function formatShortcut(shortcut: string, os: string = "macos"): string {
  const parsed = parseCanonicalShortcut(shortcut);
  if (!parsed.ok) return shortcut;
  const canonical = parsed.value;

  const parts = canonical.split("+");
  const key = parts[parts.length - 1]!;
  const mods = parts.slice(0, -1) as CanonicalModifier[];

  const isMac = os === "macos";
  const orderedMods = isMac
    ? mods
    : OTHER_MODIFIER_ORDER.filter((m) => mods.includes(m));
  const modLabels = orderedMods.map((m) =>
    isMac ? MAC_MODIFIER_LABELS[m] : OTHER_MODIFIER_LABELS[m],
  );
  // Deduplicate "Ctrl+Ctrl" when both ctrl and mod are present on non-macOS
  const uniqueModLabels = isMac ? modLabels : Array.from(new Set(modLabels));

  const keyLabel =
    KEY_LABELS[key] ??
    (/^f\d+$/.test(key) ? key.toUpperCase() : key.length === 1 ? key.toUpperCase() : key);

  return isMac
    ? `${uniqueModLabels.join("")}${keyLabel}`
    : [...uniqueModLabels, keyLabel].join("+");
}

function keyTokenFromEvent(key: string, code?: string): string | null {
  if (code) {
    if (CODE_TO_KEY[code]) return CODE_TO_KEY[code]!;
    if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code.toLowerCase();
  }

  const lower = key.toLowerCase();
  if (PURE_MODIFIER_KEYS.has(lower)) return null;
  if (key === " ") return "space";
  const mapped = KEY_ALIASES[lower] ?? lower;
  return isValidKeyToken(mapped) ? mapped : null;
}

/**
 * Converts a hardware `KeyEvent` into a canonical shortcut string,
 * or returns `null` for bare keys / modifier-only presses.
 */
export function shortcutFromKeyEvent(
  event: {
    key: string;
    code?: string;
    modifiers: {
      meta?: boolean;
      ctrl?: boolean;
      alt?: boolean;
      shift?: boolean;
    };
  },
  os: string = "macos",
): ShortcutValidationResult | null {
  const token = keyTokenFromEvent(event.key, event.code);
  if (!token) return null;

  const mods: string[] = [];
  if (os === "macos") {
    if (event.modifiers.ctrl) mods.push("ctrl");
    if (event.modifiers.alt) mods.push("alt");
    if (event.modifiers.shift) mods.push("shift");
    if (event.modifiers.meta) mods.push("mod");
  } else {
    if (event.modifiers.ctrl) mods.push("mod");
    if (event.modifiers.alt) mods.push("alt");
    if (event.modifiers.shift) mods.push("shift");
    if (event.modifiers.meta && !event.modifiers.ctrl) mods.push("mod");
  }

  if (mods.length === 0) {
    return { ok: false, reason: "noModifier" };
  }

  return validateShortcut([...mods, token].join("+"));
}
