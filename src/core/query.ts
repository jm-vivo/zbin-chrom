import type { IsFlag, ParsedQuery } from "./types";

const VALID_IS_FLAGS = new Set<string>(["starred", "dup", "dead"]);

interface RawToken {
  text: string;
  quoted: boolean;
}

function tokenize(input: string): RawToken[] {
  const tokens: RawToken[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    while (i < n && /\s/.test(input[i]!)) i += 1;
    if (i >= n) break;

    if (input[i] === '"') {
      i += 1;
      let buf = "";
      while (i < n && input[i] !== '"') {
        buf += input[i];
        i += 1;
      }
      if (i < n && input[i] === '"') i += 1;
      if (buf.trim()) tokens.push({ text: buf.trim(), quoted: true });
      continue;
    }

    // Handle -"quoted phrase" or key:"quoted value"
    let buf = "";
    let quoted = false;
    while (i < n && !/\s/.test(input[i]!)) {
      if (input[i] === '"') {
        quoted = true;
        i += 1;
        while (i < n && input[i] !== '"') {
          buf += input[i];
          i += 1;
        }
        if (i < n && input[i] === '"') i += 1;
      } else {
        buf += input[i];
        i += 1;
      }
    }
    if (buf) tokens.push({ text: buf, quoted });
  }

  return tokens;
}

/**
 * Parses bookmark search syntax:
 * `site:`, `tag:`, `in:`, `folder:`, `is:starred|dup|dead`, `-exclude`, and `"quoted phrase"`.
 * Unknown prefixes (e.g. `http://...`, `foo:bar`) stay as regular search terms.
 */
export function parseQuery(input: string): ParsedQuery {
  const result: ParsedQuery = {
    raw: input,
    terms: [],
    excludes: [],
    sites: [],
    excludeSites: [],
    tags: [],
    excludeTags: [],
    sources: [],
    folders: [],
    flags: [],
  };

  const tokens = tokenize(input);

  for (const token of tokens) {
    const raw = token.text;
    if (!raw) continue;

    // Pure quoted phrase is always a positive literal term
    if (token.quoted && !raw.startsWith("-") && !raw.includes(":")) {
      result.terms.push(raw.toLowerCase());
      continue;
    }

    const negated = raw.startsWith("-") && raw.length > 1;
    const body = negated ? raw.slice(1) : raw;

    const colonIdx = body.indexOf(":");
    if (colonIdx > 0 && colonIdx < body.length - 1) {
      const prefix = body.slice(0, colonIdx).toLowerCase();
      const val = body.slice(colonIdx + 1).trim().toLowerCase();

      if (val) {
        if (prefix === "site") {
          const cleanHost = val.replace(/^www\./, "");
          if (negated) result.excludeSites.push(cleanHost);
          else result.sites.push(cleanHost);
          continue;
        }
        if (prefix === "tag") {
          const cleanTag = val.replace(/^#/, "");
          if (negated) result.excludeTags.push(cleanTag);
          else result.tags.push(cleanTag);
          continue;
        }
        if (prefix === "in" && !negated) {
          result.sources.push(val);
          continue;
        }
        if (prefix === "folder" && !negated) {
          result.folders.push(val);
          continue;
        }
        if (prefix === "is" && !negated && VALID_IS_FLAGS.has(val)) {
          const flag = val as IsFlag;
          if (!result.flags.includes(flag)) {
            result.flags.push(flag);
          }
          continue;
        }
      }
    }

    if (negated) {
      result.excludes.push(body.toLowerCase());
    } else {
      result.terms.push(body.toLowerCase());
    }
  }

  return result;
}
