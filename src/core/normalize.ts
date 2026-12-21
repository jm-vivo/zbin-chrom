import type { NormalizeOptions } from "./types";

export const DEFAULT_TRACKING_PARAMS: readonly string[] = [
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "yclid",
  "igshid",
  "spm",
  "from",
  "ref",
  "mc_cid",
  "mc_eid",
  "vd_source",
];

export const DEFAULT_NORMALIZE_OPTIONS: NormalizeOptions = {
  stripWww: true,
  stripDefaultPort: true,
  stripTrailingSlash: true,
  stripFragment: true,
  stripTrackingParams: true,
  sortQueryParams: true,
  trackingParams: DEFAULT_TRACKING_PARAMS,
};

const DEFAULT_TRACKING_SET: ReadonlySet<string> = new Set(
  DEFAULT_TRACKING_PARAMS.map((p) => p.toLowerCase()),
);

/**
 * Validates and fills missing fields in a persisted `NormalizeOptions` object.
 */
export function sanitizeNormalizeOptions(raw: unknown): NormalizeOptions {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ...DEFAULT_NORMALIZE_OPTIONS,
      trackingParams: [...DEFAULT_TRACKING_PARAMS],
    };
  }
  const obj = raw as Record<string, unknown>;
  const bool = (key: keyof NormalizeOptions, fallback: boolean): boolean =>
    typeof obj[key] === "boolean" ? (obj[key] as boolean) : fallback;

  let trackingParams: string[] = [...DEFAULT_TRACKING_PARAMS];
  if (Array.isArray(obj.trackingParams)) {
    const cleaned = obj.trackingParams
      .filter((p): p is string => typeof p === "string")
      .map((p) => p.trim().toLowerCase())
      .filter((p) => p.length > 0);
    trackingParams = Array.from(new Set(cleaned));
  }

  return {
    stripWww: bool("stripWww", DEFAULT_NORMALIZE_OPTIONS.stripWww),
    stripDefaultPort: bool(
      "stripDefaultPort",
      DEFAULT_NORMALIZE_OPTIONS.stripDefaultPort,
    ),
    stripTrailingSlash: bool(
      "stripTrailingSlash",
      DEFAULT_NORMALIZE_OPTIONS.stripTrailingSlash,
    ),
    stripFragment: bool(
      "stripFragment",
      DEFAULT_NORMALIZE_OPTIONS.stripFragment,
    ),
    stripTrackingParams: bool(
      "stripTrackingParams",
      DEFAULT_NORMALIZE_OPTIONS.stripTrackingParams,
    ),
    sortQueryParams: bool(
      "sortQueryParams",
      DEFAULT_NORMALIZE_OPTIONS.sortQueryParams,
    ),
    trackingParams,
  };
}

/**
 * Compares two `NormalizeOptions` values for effective equality.
 */
export function normalizeOptionsEqual(
  a: NormalizeOptions,
  b: NormalizeOptions,
): boolean {
  if (
    a.stripWww !== b.stripWww ||
    a.stripDefaultPort !== b.stripDefaultPort ||
    a.stripTrailingSlash !== b.stripTrailingSlash ||
    a.stripFragment !== b.stripFragment ||
    a.stripTrackingParams !== b.stripTrackingParams ||
    a.sortQueryParams !== b.sortQueryParams
  ) {
    return false;
  }
  if (a.trackingParams.length !== b.trackingParams.length) return false;
  for (let i = 0; i < a.trackingParams.length; i += 1) {
    if (a.trackingParams[i] !== b.trackingParams[i]) return false;
  }
  return true;
}

function isTrackingParam(key: string, trackingSet: ReadonlySet<string>): boolean {
  const lower = key.toLowerCase();
  if (lower.startsWith("utm_")) return true;
  return trackingSet.has(lower);
}

/**
 * Normalizes an HTTP(S) URL for canonical deduplication.
 * Non-HTTP(S) URLs (javascript:, chrome://, mailto:, file:, etc.) are returned trimmed as-is.
 */
export function normalizeUrl(
  input: string,
  overrides?: Partial<NormalizeOptions>,
): string {
  const trimmed = input.trim();
  if (!trimmed) return "";

  const opts: NormalizeOptions = overrides
    ? { ...DEFAULT_NORMALIZE_OPTIONS, ...overrides }
    : DEFAULT_NORMALIZE_OPTIONS;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return trimmed;
  }

  const scheme = parsed.protocol.toLowerCase();
  if (scheme !== "http:" && scheme !== "https:") {
    return trimmed;
  }

  let host = parsed.hostname.toLowerCase();
  if (opts.stripWww && host.startsWith("www.") && host.length > 4) {
    host = host.slice(4);
  }

  let port = parsed.port;
  if (opts.stripDefaultPort) {
    if (
      (scheme === "http:" && port === "80") ||
      (scheme === "https:" && port === "443")
    ) {
      port = "";
    }
  }

  let pathname = parsed.pathname || "/";
  if (opts.stripTrailingSlash) {
    pathname = pathname.replace(/\/+$/, "");
  }

  let search = "";
  if (parsed.search.length > 1) {
    const trackingSet =
      opts.trackingParams === DEFAULT_TRACKING_PARAMS
        ? DEFAULT_TRACKING_SET
        : new Set(opts.trackingParams.map((p) => p.toLowerCase()));
    const entries: [string, string][] = [];
    parsed.searchParams.forEach((value, key) => {
      if (opts.stripTrackingParams && isTrackingParam(key, trackingSet)) {
        return;
      }
      entries.push([key, value]);
    });

    if (entries.length > 0) {
      if (opts.sortQueryParams && entries.length > 1) {
        entries.sort((a, b) => {
          if (a[0] < b[0]) return -1;
          if (a[0] > b[0]) return 1;
          if (a[1] < b[1]) return -1;
          if (a[1] > b[1]) return 1;
          return 0;
        });
      }
      search = `?${new URLSearchParams(entries).toString()}`;
    }
  }

  const hash = opts.stripFragment ? "" : parsed.hash;
  const auth = parsed.username
    ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ""}@`
    : "";
  const portPart = port ? `:${port}` : "";

  return `${scheme}//${auth}${host}${portPart}${pathname}${search}${hash}`;
}

/**
 * Extracts a clean lowercase hostname (without leading www.) from a URL.
 */
export function hostOf(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";

  const schemeEnd = trimmed.indexOf("://");
  if (schemeEnd > 0) {
    const scheme = trimmed.slice(0, schemeEnd).toLowerCase();
    if (scheme === "http" || scheme === "https") {
      const restStart = schemeEnd + 3;
      let authorityEnd = trimmed.length;
      for (let i = restStart; i < trimmed.length; i += 1) {
        const ch = trimmed.charCodeAt(i);
        if (ch === 47 || ch === 63 || ch === 35) {
          // '/', '?', '#'
          authorityEnd = i;
          break;
        }
      }
      let authority = trimmed.slice(restStart, authorityEnd);
      const atIdx = authority.lastIndexOf("@");
      if (atIdx !== -1) authority = authority.slice(atIdx + 1);
      if (authority && !authority.startsWith("[")) {
        const colonIdx = authority.indexOf(":");
        if (colonIdx !== -1) authority = authority.slice(0, colonIdx);
        let host = authority.toLowerCase();
        if (host.startsWith("www.") && host.length > 4) {
          host = host.slice(4);
        }
        return host;
      }
    }
  }

  try {
    const parsed = new URL(trimmed);
    let host = parsed.hostname.toLowerCase();
    if (host.startsWith("www.") && host.length > 4) {
      host = host.slice(4);
    }
    return host;
  } catch {
    return "";
  }
}
