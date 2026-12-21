import { getBrowserMeta } from "./browsers";
import { fnv1aHex } from "./hash";
import type { BrowserKind, Source, SourceOrigin } from "./types";

export type AccountTone =
  | "dev"
  | "read"
  | "ai"
  | "work"
  | "docs"
  | "design"
  | "media";

const ACCOUNT_TONE_ORDER: readonly AccountTone[] = [
  "dev",
  "read",
  "ai",
  "work",
  "docs",
  "design",
  "media",
];

const BROWSER_TONE_OFFSET: Record<BrowserKind, number> = {
  chrome: 0, // dev (blue)
  edge: 4, // docs (teal)
  brave: 6, // media (orange)
  arc: 2, // ai (purple)
  vivaldi: 5, // design (pink)
  chromium: 3, // work (amber)
};

const BROWSER_BADGE_PREFIX: Record<BrowserKind, string> = {
  chrome: "C",
  edge: "E",
  brave: "B",
  arc: "A",
  vivaldi: "V",
  chromium: "Cr",
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function looksLikeEmail(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}

/**
 * Masks an email address so default source rows remain distinguishable during screen sharing
 * without exposing the full address or blowing out narrow layouts.
 */
export function maskEmail(rawEmail: string): string {
  const email = rawEmail.trim();
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) {
    return maskIdentifier(email);
  }

  const local = email.slice(0, at);
  const domain = email.slice(at + 1);

  let maskedLocal: string;
  if (local.length <= 3) {
    maskedLocal = `${local[0]}***`;
  } else if (local.length <= 5) {
    maskedLocal = `${local.slice(0, 2)}***`;
  } else {
    maskedLocal = `${local.slice(0, 3)}***${local.slice(-2)}`;
  }

  const maskedDomain =
    domain.length <= 24 ? domain : `${domain.slice(0, 10)}…${domain.slice(-10)}`;

  return `${maskedLocal}@${maskedDomain}`;
}

/**
 * Shortens an opaque identifier (such as an account ID or very long folder name) for compact display.
 */
export function maskIdentifier(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 16) return trimmed;
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}

/**
 * Returns a stable 4-character lowercase hex code derived from `sourceId` for fallback disambiguation.
 */
export function shortSourceCode(sourceId: string): string {
  return fnv1aHex(sourceId).slice(0, 4);
}

/**
 * Resolves the editable display alias for a source, falling back to `source.name`.
 * If the fallback name is itself an email address, it is masked so the raw email is not leaked in default rows.
 */
export function resolveSourceTitle(
  source: Pick<Source, "name" | "account" | "alias">,
  aliasOverride?: string,
  unnamedLabel: string = "未命名账号",
): { title: string; hasCustomAlias: boolean } {
  const custom = (aliasOverride ?? source.alias ?? "").trim();
  if (custom.length > 0) {
    return { title: custom, hasCustomAlias: true };
  }

  const rawName = source.name.trim();
  if (!rawName) {
    return {
      title: source.account ? maskEmail(source.account) : unnamedLabel,
      hasCustomAlias: false,
    };
  }

  if (
    looksLikeEmail(rawName) ||
    (source.account &&
      rawName.toLowerCase() === source.account.trim().toLowerCase())
  ) {
    return {
      title: maskEmail(source.account ?? rawName),
      hasCustomAlias: false,
    };
  }

  return { title: rawName, hasCustomAlias: false };
}

export interface SourceDisplayLabels {
  originLabel: (origin?: SourceOrigin) => string;
  noEmailLabel: string;
  accountIndexLabel: (index: number) => string;
  unnamedLabel?: string;
}

export interface SourceDisplayInfo {
  id: string;
  displayName: string;
  hasCustomAlias: boolean;
  browserLabel: string;
  originText: string;
  badgeText: string;
  tone: AccountTone;
  /** Explicit text disambiguator shown when display names collide (e.g. "账号 1", "Profile 1"). */
  disambiguator?: string;
  /** Concise masked identifier shown in the subtitle when distinct from the title. */
  maskedIdentifier?: string;
  missingEmail: boolean;
  /** Single-line subtitle: browser · connection mode · masked identifier (without duplicates, sync:// or port). */
  subtitle: string;
  /** Descriptive screen-reader label for the row/badge. */
  accessibilityLabel: string;
}

function defaultLabels(): SourceDisplayLabels {
  return {
    originLabel: (origin?: SourceOrigin) =>
      origin === "extension"
        ? "联网实时同步"
        : origin === "imported"
          ? "文件导入"
          : "本机直读",
    noEmailLabel: "未绑定邮箱",
    accountIndexLabel: (index: number) => `账号 ${index}`,
  };
}

function isGenericProfileDir(
  source: Source,
  resolvedTitle: string,
): boolean {
  const dir = source.profileDir.trim();
  if (!dir) return true;
  const lower = dir.toLowerCase();
  if (lower === "extension" || lower === "imported" || lower === "default") {
    return source.origin === "extension";
  }
  if (lower === resolvedTitle.trim().toLowerCase()) return true;
  if (source.account && lower === source.account.trim().toLowerCase()) return true;
  return false;
}

/**
 * Computes clean, screen-share-safe display metadata for a list of sources.
 * Guarantees:
 * - No duplicate email between title, subtitle, and profileDir.
 * - No internal `sync://` / `imported://` URIs or port numbers in default display fields.
 * - Distinct badge text & color tone for sibling accounts within the same browser.
 * - Explicit disambiguation for long emails, same-name accounts, and accounts with no email.
 */
export function buildSourceDisplayList(
  sources: readonly Source[],
  aliases: Readonly<Record<string, string>> = {},
  labels: SourceDisplayLabels = defaultLabels(),
): SourceDisplayInfo[] {
  const browserCounts = new Map<BrowserKind, number>();
  const draft = sources.map((source) => {
    const idxInBrowser = browserCounts.get(source.browser) ?? 0;
    browserCounts.set(source.browser, idxInBrowser + 1);

    const meta = getBrowserMeta(source.browser);
    const browserLabel = source.channel ?? meta.label;
    const originText = labels.originLabel(source.origin);
    const { title, hasCustomAlias } = resolveSourceTitle(
      source,
      aliases[source.id],
      labels.unnamedLabel,
    );

    const offset = BROWSER_TONE_OFFSET[source.browser] ?? 0;
    const tone =
      ACCOUNT_TONE_ORDER[(offset + idxInBrowser) % ACCOUNT_TONE_ORDER.length]!;
    const badgeText = `${BROWSER_BADGE_PREFIX[source.browser]}${idxInBrowser + 1}`;

    const accountTrim = source.account?.trim();
    const missingEmail = !accountTrim;
    const maskedEmail = accountTrim ? maskEmail(accountTrim) : undefined;
    const titleIsMaskedEmail =
      Boolean(maskedEmail) && title.toLowerCase() === maskedEmail!.toLowerCase();

    let baseIdentifier: string | undefined;
    if (maskedEmail) {
      baseIdentifier = titleIsMaskedEmail ? undefined : maskedEmail;
    } else if (source.origin === "local" && source.profileDir.trim()) {
      const dir = source.profileDir.trim();
      baseIdentifier =
        dir.toLowerCase() === title.toLowerCase()
          ? labels.noEmailLabel
          : `${labels.noEmailLabel} · ${maskIdentifier(dir)}`;
    } else if (!isGenericProfileDir(source, title)) {
      baseIdentifier = `${labels.noEmailLabel} · ${maskIdentifier(source.profileDir)}`;
    } else {
      baseIdentifier = labels.noEmailLabel;
    }

    return {
      source,
      browserLabel,
      originText,
      displayName: title,
      hasCustomAlias,
      badgeText,
      tone,
      missingEmail,
      maskedEmail,
      titleIsMaskedEmail,
      baseIdentifier,
    };
  });

  // Detect collisions on displayName (same-name accounts) and on (browserLabel + displayName + baseIdentifier)
  const titleGroupCount = new Map<string, number>();
  const titleGroupSeen = new Map<string, number>();
  const fullKeyCount = new Map<string, number>();

  for (const entry of draft) {
    const tKey = `${entry.source.browser}::${entry.displayName.toLowerCase()}`;
    titleGroupCount.set(tKey, (titleGroupCount.get(tKey) ?? 0) + 1);

    const fKey = `${tKey}::${(entry.baseIdentifier ?? "").toLowerCase()}`;
    fullKeyCount.set(fKey, (fullKeyCount.get(fKey) ?? 0) + 1);
  }

  return draft.map((entry) => {
    const tKey = `${entry.source.browser}::${entry.displayName.toLowerCase()}`;
    const sameNameTotal = titleGroupCount.get(tKey) ?? 1;
    const sameNameIdx = (titleGroupSeen.get(tKey) ?? 0) + 1;
    titleGroupSeen.set(tKey, sameNameIdx);

    const fKey = `${tKey}::${(entry.baseIdentifier ?? "").toLowerCase()}`;
    const fullCollision = (fullKeyCount.get(fKey) ?? 1) > 1;

    let maskedIdentifier = entry.baseIdentifier;
    let disambiguator: string | undefined;

    if (sameNameTotal > 1) {
      const code = shortSourceCode(entry.source.id);
      if (
        entry.source.origin === "local" &&
        entry.source.profileDir.trim() &&
        entry.source.profileDir.trim().toLowerCase() !==
          entry.displayName.toLowerCase()
      ) {
        disambiguator = maskIdentifier(entry.source.profileDir);
      } else {
        disambiguator = labels.accountIndexLabel(sameNameIdx);
      }

      if (fullCollision) {
        const tag = `#${code}`;
        maskedIdentifier = maskedIdentifier
          ? `${maskedIdentifier} · ${tag}`
          : tag;
      }
    }

    const subtitleParts = [entry.browserLabel, entry.originText];
    if (maskedIdentifier) {
      subtitleParts.push(maskedIdentifier);
    }
    const subtitle = subtitleParts.join(" · ");

    const accessParts = [
      entry.badgeText,
      entry.displayName,
      disambiguator,
      entry.browserLabel,
      entry.originText,
      maskedIdentifier,
    ].filter((p): p is string => Boolean(p && p.trim()));

    return {
      id: entry.source.id,
      displayName: entry.displayName,
      hasCustomAlias: entry.hasCustomAlias,
      browserLabel: entry.browserLabel,
      originText: entry.originText,
      badgeText: entry.badgeText,
      tone: entry.tone,
      disambiguator,
      maskedIdentifier,
      missingEmail: entry.missingEmail,
      subtitle,
      accessibilityLabel: accessParts.join(" · "),
    };
  });
}

export function buildSourceDisplayMap(
  sources: readonly Source[],
  aliases: Readonly<Record<string, string>> = {},
  labels?: SourceDisplayLabels,
): Map<string, SourceDisplayInfo> {
  const list = buildSourceDisplayList(sources, aliases, labels);
  return new Map(list.map((info) => [info.id, info]));
}
