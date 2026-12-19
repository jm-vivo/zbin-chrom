import { fnv1aHex } from "./hash";
import { normalizeUrl } from "./normalize";
import type { NormalizeOptions, RawBookmark } from "./types";

export interface NetscapeImportResult {
  bookmarks: RawBookmark[];
  tagsByCanonicalUrl: Record<string, string[]>;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/**
 * Decodes common named and numeric HTML entities in a single pass
 * (avoids double-decoding sequences such as `&amp;lt;`).
 */
export function decodeHtmlEntities(input: string): string {
  if (!input || !input.includes("&")) return input;
  return input.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g,
    (
      match,
      hex: string | undefined,
      dec: string | undefined,
      named: string | undefined,
    ) => {
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
          try {
            return String.fromCodePoint(code);
          } catch {
            return match;
          }
        }
        return match;
      }

      if (dec !== undefined) {
        const code = Number.parseInt(dec, 10);
        if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
          try {
            return String.fromCodePoint(code);
          } catch {
            return match;
          }
        }
        return match;
      }

      if (named !== undefined) {
        const replacement = NAMED_ENTITIES[named.toLowerCase()];
        if (replacement !== undefined) return replacement;
      }

      return match;
    },
  );
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex =
    /([a-zA-Z0-9_-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(rawAttrs)) !== null) {
    const name = match[1]?.toLowerCase();
    if (!name) continue;
    const rawValue = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[name] = decodeHtmlEntities(rawValue);
  }
  return attrs;
}

function parseTimestampMs(raw?: string): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) return 0;
  // Standard Netscape Bookmark HTML stores Unix timestamps in seconds.
  return num >= 1e12 ? Math.round(num) : Math.round(num * 1000);
}

function extractPlainText(innerHtml: string): string {
  return decodeHtmlEntities(innerHtml.replace(/<[^>]+>/g, "")).trim();
}

const TOKEN_REGEX =
  /<!--[\s\S]*?-->|<\/dl\b[^>]*>|<dl\b[^>]*>|<h3\b(?:[^>"']|"[^"]*"|'[^']*')*>([\s\S]*?)<\/h3\s*>|<a\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/a\s*>/gi;

/**
 * Parses a standard Netscape Bookmark HTML export (`<!DOCTYPE NETSCAPE-Bookmark-file-1>`)
 * from Chrome, Edge, Firefox, Safari, or `toNetscapeHtml`, preserving nested folder paths,
 * timestamps (`ADD_DATE`, `LAST_MODIFIED`), and per-URL tags (`TAGS`).
 */
export function parseNetscapeHtml(
  html: string,
  sourceId: string,
  normalizeOpts?: Partial<NormalizeOptions>,
): NetscapeImportResult {
  const bookmarks: RawBookmark[] = [];
  const tagsByCanonicalUrl: Record<string, string[]> = {};

  if (!html || !html.trim()) {
    return { bookmarks, tagsByCanonicalUrl };
  }

  const folderStack: string[] = [];
  const dlPushedFolder: boolean[] = [];
  let pendingFolder: string | null = null;
  const seenBaseKeys = new Map<string, number>();

  TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = TOKEN_REGEX.exec(html)) !== null) {
    const full = match[0];

    // Skip HTML comments
    if (full.startsWith("<!--")) {
      continue;
    }

    const prefix = full.slice(0, 4).toLowerCase();

    // Closing </DL>
    if (prefix === "</dl") {
      const pushed = dlPushedFolder.pop();
      if (pushed) {
        folderStack.pop();
      }
      pendingFolder = null;
      continue;
    }

    // Opening <DL ...>
    if (prefix.startsWith("<dl")) {
      if (pendingFolder !== null && pendingFolder.length > 0) {
        folderStack.push(pendingFolder);
        dlPushedFolder.push(true);
      } else {
        dlPushedFolder.push(false);
      }
      pendingFolder = null;
      continue;
    }

    // Folder heading <H3 ...>Name</H3>
    if (prefix.startsWith("<h3")) {
      const folderName = extractPlainText(match[1] ?? "");
      pendingFolder = folderName;
      continue;
    }

    // Bookmark link <A ...>Title</A>
    if (prefix.startsWith("<a")) {
      pendingFolder = null;
      const attrs = parseAttributes(match[2] ?? "");
      const url = (attrs.href ?? "").trim();
      if (!url) continue;

      const title = extractPlainText(match[3] ?? "") || url;
      const dateAdded = parseTimestampMs(attrs.add_date);
      const lastModified =
        parseTimestampMs(attrs.last_modified) ||
        parseTimestampMs(attrs.last_visit);
      const dateLastUsed = lastModified > 0 ? lastModified : undefined;

      const folderPath = [...folderStack];
      const baseKey = `${sourceId}\0${folderPath.join("/")}\0${url}\0${title}`;
      const dupIndex = seenBaseKeys.get(baseKey) ?? 0;
      seenBaseKeys.set(baseKey, dupIndex + 1);
      const guidSeed = dupIndex === 0 ? baseKey : `${baseKey}\0#${dupIndex}`;
      const guid = `html:${fnv1aHex(guidSeed)}`;

      bookmarks.push({
        sourceId,
        guid,
        title,
        url,
        folderPath,
        dateAdded,
        dateLastUsed,
      });

      const rawTags = attrs.tags;
      if (rawTags && rawTags.trim()) {
        const parsedTags = rawTags
          .split(",")
          .map((t) => t.trim())
          .filter((t) => t.length > 0);
        if (parsedTags.length > 0) {
          const canonical = normalizeUrl(url, normalizeOpts) || url;
          const existing = tagsByCanonicalUrl[canonical] ?? [];
          const seen = new Set(existing);
          for (const tag of parsedTags) {
            if (!seen.has(tag)) {
              seen.add(tag);
              existing.push(tag);
            }
          }
          tagsByCanonicalUrl[canonical] = existing;
        }
      }
    }
  }

  return { bookmarks, tagsByCanonicalUrl };
}
