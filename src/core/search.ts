import { getBrowserMeta } from "./browsers";
import { toPinyinInitials } from "./pinyin";
import { parseQuery } from "./query";
import type {
  HighlightRange,
  LibraryItem,
  ParsedQuery,
  SearchHit,
  Source,
} from "./types";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

const WEIGHT_TITLE = 5;
const WEIGHT_TAGS = 4;
const WEIGHT_HOST = 3;
const WEIGHT_FOLDER = 2;
const WEIGHT_URL_NOTE = 1;

interface IndexedEntry {
  item: LibraryItem;
  titleLower: string;
  titlePinyin: string;
  occTitlesLower: string[];
  hostLower: string;
  urlLower: string;
  urlPathsLower: string[];
  tagsLower: string[];
  foldersLower: string[];
  foldersPinyin: string[];
  noteLower: string;
  postLower: string;
  sourceLabelsLower: string[];
  allSearchText: string;
  /** Compact concat of fields excluding pinyin, for fast exact/subsequence rejection. */
  matchBlob: string;
}

export interface SearchIndex {
  entries: IndexedEntry[];
  sourceMap: Map<string, Source>;
}

/**
 * Collects all searchable lowercase labels associated with a source (browser, profile name, email, etc.).
 */
export function sourceSearchLabels(sourceId: string, src?: Source): string[] {
  return sourceSearchTokens(sourceId, src);
}

/**
 * Returns the IDs of sources matching `in:` tokens in a query, or `null` if the query has no `in:` filter.
 */
export function matchSourceIdsForQuery(
  queryInput: string | ParsedQuery,
  sources: readonly Source[],
): string[] | null {
  const q = typeof queryInput === "string" ? parseQuery(queryInput) : queryInput;
  if (q.sources.length === 0) return null;

  const active = sources.filter((s) => s.enabled);
  const candidates = active.length > 0 ? active : sources;
  const withLabels = candidates.map((src) => ({
    id: src.id,
    labels: sourceSearchLabels(src.id, src),
  }));

  const exactMatches = withLabels
    .filter((entry) =>
      q.sources.every((token) =>
        entry.labels.some((label) => label.includes(token)),
      ),
    )
    .map((entry) => entry.id);

  if (exactMatches.length > 0 || q.sources.length <= 1) {
    return exactMatches;
  }

  return withLabels
    .filter((entry) =>
      q.sources.some((token) =>
        entry.labels.some((label) => label.includes(token)),
      ),
    )
    .map((entry) => entry.id);
}

/**
 * Matches the same separator characters as /[\s/\-_.:?#&=,·|()[\]{}]+/.
 */
function isWordSepCode(ch: number): boolean {
  if (ch <= 32) {
    return ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 11 || ch === 12;
  }
  switch (ch) {
    case 47: // /
    case 45: // -
    case 95: // _
    case 46: // .
    case 58: // :
    case 63: // ?
    case 35: // #
    case 38: // &
    case 61: // =
    case 44: // ,
    case 183: // ·
    case 124: // |
    case 40: // (
    case 41: // )
    case 91: // [
    case 93: // ]
    case 123: // {
    case 125: // }
    case 160: // NBSP
    case 12288: // ideographic space
      return true;
    default:
      return false;
  }
}

function extractUrlPathLower(url: string, urlLower: string): string {
  const schemeEnd = urlLower.indexOf("://");
  if (schemeEnd > 0) {
    const restStart = schemeEnd + 3;
    const len = urlLower.length;
    let pathStart = -1;
    for (let i = restStart; i < len; i += 1) {
      const ch = urlLower.charCodeAt(i);
      if (ch === 47 || ch === 63 || ch === 35) {
        pathStart = i;
        break;
      }
    }
    if (pathStart === -1) return "/";
    return urlLower.slice(pathStart);
  }
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`.toLowerCase();
  } catch {
    return urlLower;
  }
}

function scoreSubsequenceFast(term: string, textLower: string): number {
  const termLen = term.length;
  if (termLen < 2 || termLen > textLower.length) return 0;
  let pos = 0;
  let prevIdx = -2;
  let hasConsecutive = false;
  for (let ti = 0; ti < termLen; ti += 1) {
    const idx = textLower.indexOf(term.charAt(ti), pos);
    if (idx === -1) return 0;
    if (idx === prevIdx + 1) hasConsecutive = true;
    prevIdx = idx;
    pos = idx + 1;
  }
  return hasConsecutive ? 1.2 : 0.8;
}

function hasSubsequenceFast(term: string, textLower: string): boolean {
  const termLen = term.length;
  if (termLen === 0) return true;
  if (termLen > textLower.length) return false;
  let pos = 0;
  for (let ti = 0; ti < termLen; ti += 1) {
    const idx = textLower.indexOf(term.charAt(ti), pos);
    if (idx === -1) return false;
    pos = idx + 1;
  }
  return true;
}

/**
 * Computes a normalized match score for a single query term against a field.
 * Exact token match (4) > prefix (3) > substring (2) > subsequence fuzzy (1.2/0.8) > no match (0).
 */
function scoreTermInText(term: string, textLower: string): number {
  if (!textLower || !term) return 0;
  const termLen = term.length;
  const textLen = textLower.length;
  if (termLen > textLen) return 0;

  const firstIdx = textLower.indexOf(term);
  if (firstIdx !== -1) {
    if (termLen === textLen) return 4;
    let best = firstIdx === 0 ? 3 : 2;
    let idx = firstIdx;
    while (idx !== -1) {
      const atStart = idx === 0 || isWordSepCode(textLower.charCodeAt(idx - 1));
      if (atStart) {
        const endIdx = idx + termLen;
        if (endIdx === textLen || isWordSepCode(textLower.charCodeAt(endIdx))) {
          return 4;
        }
        best = 3;
      }
      idx = textLower.indexOf(term, idx + 1);
    }
    return best;
  }

  return scoreSubsequenceFast(term, textLower);
}

function mergeRanges(ranges: HighlightRange[]): HighlightRange[] {
  if (ranges.length <= 1) return ranges;
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [[sorted[0]![0], sorted[0]![1]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const curr = sorted[i]!;
    const last = merged[merged.length - 1]!;
    if (curr[0] <= last[1]) {
      if (curr[1] > last[1]) last[1] = curr[1];
    } else {
      merged.push([curr[0], curr[1]]);
    }
  }
  return merged;
}

function findHighlightRanges(
  textLower: string,
  terms: readonly string[],
): HighlightRange[] {
  if (!textLower || terms.length === 0) return [];
  const ranges: HighlightRange[] = [];

  for (const term of terms) {
    if (!term) continue;
    let from = 0;
    let foundExact = false;
    while (from < textLower.length) {
      const idx = textLower.indexOf(term, from);
      if (idx === -1) break;
      foundExact = true;
      ranges.push([idx, idx + term.length]);
      from = idx + term.length;
    }

    // Fallback: subsequence positions when fuzzy matched
    if (!foundExact && term.length >= 2) {
      let ti = 0;
      const positions: number[] = [];
      for (let i = 0; i < textLower.length && ti < term.length; i += 1) {
        if (textLower[i] === term[ti]) {
          positions.push(i);
          ti += 1;
        }
      }
      if (ti === term.length) {
        for (const p of positions) {
          ranges.push([p, p + 1]);
        }
      }
    }
  }

  return mergeRanges(ranges);
}

/**
 * Computes highlight ranges for query terms inside arbitrary display text (e.g. a resolved occurrence URL).
 */
export function highlightTextRanges(
  text: string,
  queryInput: string | readonly string[],
): HighlightRange[] {
  const terms =
    typeof queryInput === "string" ? parseQuery(queryInput).terms : queryInput;
  if (!text || terms.length === 0) return [];
  return findHighlightRanges(text.toLowerCase(), terms);
}

function matchesSite(hostLower: string, site: string): boolean {
  return hostLower === site || hostLower.endsWith(`.${site}`);
}

export function sourceSearchTokens(
  sourceId: string,
  src: Source | undefined,
): string[] {
  const tokens = new Set<string>([sourceId.toLowerCase()]);
  if (src) {
    const meta = getBrowserMeta(src.browser);
    tokens.add(src.browser.toLowerCase());
    tokens.add(meta.shortLabel.toLowerCase());
    tokens.add(meta.label.toLowerCase());
    tokens.add(src.name.toLowerCase());
    tokens.add(src.profileDir.toLowerCase());
    if (src.profileId) tokens.add(src.profileId.toLowerCase());
    tokens.add(`${meta.shortLabel}·${src.name}`.toLowerCase());
    if (src.account) tokens.add(src.account.toLowerCase());
    if (src.gaiaName) tokens.add(src.gaiaName.toLowerCase());
    if (src.channel) tokens.add(src.channel.toLowerCase());
  }
  return Array.from(tokens);
}

export function sourceMatchesTerms(
  sourceId: string,
  src: Source | undefined,
  terms: readonly string[],
): boolean {
  if (terms.length === 0) return true;
  const tokens = sourceSearchTokens(sourceId, src);
  return terms.every((term) => tokens.some((label) => label.includes(term)));
}

export function createIndex(
  items: readonly LibraryItem[],
  sources: readonly Source[],
): SearchIndex {
  const sourceMap = new Map<string, Source>(sources.map((s) => [s.id, s]));

  const entries: IndexedEntry[] = items.map((item) => {
    const titleLower = item.title.toLowerCase();
    const hostLower = item.host.toLowerCase();
    const urlLower = item.url.toLowerCase();
    const urlPathsSet = new Set<string>([extractUrlPathLower(item.url, urlLower)]);
    const occTitlesSet = new Set<string>();
    const occUrlsSet = new Set<string>([urlLower]);

    const tagsLower = item.tags.map((t) => t.toLowerCase());
    const foldersSet = new Set<string>();
    const sourceLabelsSet = new Set<string>();

    for (const occ of item.occurrences) {
      const occUrlLower = occ.url.toLowerCase();
      urlPathsSet.add(extractUrlPathLower(occ.url, occUrlLower));
      occUrlsSet.add(occUrlLower);
      const occTitle = occ.title.trim().toLowerCase();
      if (!occ.xPost && occTitle && occTitle !== titleLower) {
        occTitlesSet.add(occTitle);
      }

      const joined = occ.folderPath.join("/").toLowerCase();
      if (joined) foldersSet.add(joined);
      for (const seg of occ.folderPath) {
        if (seg) foldersSet.add(seg.toLowerCase());
      }

      for (const token of sourceSearchTokens(
        occ.sourceId,
        sourceMap.get(occ.sourceId),
      )) {
        sourceLabelsSet.add(token);
      }
    }

    const foldersLower = Array.from(foldersSet);
    const foldersPinyin = foldersLower.map((f) => toPinyinInitials(f));
    const titlePinyin = toPinyinInitials(item.title);
    const sourceLabelsLower = Array.from(sourceLabelsSet);
    const noteLower = `${item.aiSummary ?? ""}\n${item.note ?? ""}`.trim().toLowerCase();
    const postLower = item.xPost
      ? `@${item.xPost.author}\n${item.xPost.text}\n${item.translation ?? ""}`.toLowerCase()
      : "";
    const urlPathsLower = Array.from(urlPathsSet);
    const occTitlesLower = Array.from(occTitlesSet);
    const tagsJoined = tagsLower.join(" ");
    const foldersJoined = foldersLower.join(" ");
    const foldersPinyinJoined = foldersPinyin.join(" ");
    const occTitlesJoined = occTitlesLower.join(" ");
    const urlPathsJoined = urlPathsLower.join(" ");

    return {
      item,
      titleLower,
      titlePinyin,
      occTitlesLower,
      hostLower,
      urlLower,
      urlPathsLower,
      tagsLower,
      foldersLower,
      foldersPinyin,
      noteLower,
      postLower,
      sourceLabelsLower,
      allSearchText: `${titleLower} ${titlePinyin} ${occTitlesJoined} ${hostLower} ${Array.from(occUrlsSet).join(" ")} ${tagsJoined} ${foldersJoined} ${noteLower} ${postLower}`,
      matchBlob: `${titleLower}\0${occTitlesJoined}\0${tagsJoined}\0${hostLower}\0${foldersJoined}\0${urlLower}\0${urlPathsJoined}\0${noteLower}\0${titlePinyin}\0${foldersPinyinJoined}`,
    };
  });

  return { entries, sourceMap };
}

export interface SearchOptions {
  limit?: number;
  now?: number;
}

export function search(
  index: SearchIndex,
  queryInput: string | ParsedQuery,
  options: SearchOptions = {},
): SearchHit[] {
  const q = typeof queryInput === "string" ? parseQuery(queryInput) : queryInput;
  const now = options.now ?? Date.now();
  const hasTerms = q.terms.length > 0;
  const termIsPinyin = hasTerms
    ? q.terms.map((term) => /^[a-z]{2,}$/.test(term))
    : [];
  const rawHits: Array<{ entry: IndexedEntry; score: number }> = [];

  for (let ei = 0; ei < index.entries.length; ei += 1) {
    const entry = index.entries[ei]!;
    const { item } = entry;

    // 1. Structured filters
    if (
      q.sites.length > 0 &&
      !q.sites.every((site) => matchesSite(entry.hostLower, site))
    ) {
      continue;
    }

    if (
      q.excludeSites.length > 0 &&
      q.excludeSites.some((site) => matchesSite(entry.hostLower, site))
    ) {
      continue;
    }

    if (
      q.tags.length > 0 &&
      !q.tags.every((tag) =>
        entry.tagsLower.some((t) => t === tag || t.startsWith(tag)),
      )
    ) {
      continue;
    }

    if (
      q.excludeTags.length > 0 &&
      q.excludeTags.some((tag) => entry.tagsLower.includes(tag))
    ) {
      continue;
    }

    if (
      q.sources.length > 0 &&
      !q.sources.every((s) =>
        entry.sourceLabelsLower.some((label) => label.includes(s)),
      )
    ) {
      continue;
    }

    if (
      q.folders.length > 0 &&
      !q.folders.every((f) =>
        entry.foldersLower.some((folder) => folder.includes(f)),
      )
    ) {
      continue;
    }

    let flagsOk = true;
    for (const flag of q.flags) {
      if (flag === "starred" && !item.starred) {
        flagsOk = false;
        break;
      }
      if (flag === "dup" && item.occurrences.length < 2) {
        flagsOk = false;
        break;
      }
      if (flag === "dead" && item.health !== "dead") {
        flagsOk = false;
        break;
      }
    }
    if (!flagsOk) continue;

    // 2. Exclusions
    if (
      q.excludes.length > 0 &&
      q.excludes.some((ex) => entry.allSearchText.includes(ex))
    ) {
      continue;
    }

    // 3. Text terms (AND semantics)
    let score = 0;
    if (hasTerms) {
      let matchedAll = true;
      for (let ti = 0; ti < q.terms.length; ti += 1) {
        const term = q.terms[ti]!;
        const isPinyin = termIsPinyin[ti]!;

        // Fast reject: if term isn't a substring of postLower and isn't a substring or
        // subsequence of the combined blob, it cannot match any field.
        if (
          (entry.postLower.length === 0 || entry.postLower.indexOf(term) === -1) &&
          entry.matchBlob.indexOf(term) === -1 &&
          (term.length < 2 || !hasSubsequenceFast(term, entry.matchBlob))
        ) {
          matchedAll = false;
          break;
        }

        let best = scoreTermInText(term, entry.titleLower) * WEIGHT_TITLE;
        if (best === 0 && isPinyin && entry.titlePinyin) {
          const pIdx = entry.titlePinyin.indexOf(term);
          if (pIdx === 0) {
            best = 2.6 * WEIGHT_TITLE;
          } else if (pIdx !== -1) {
            best = 1.8 * WEIGHT_TITLE;
          }
        }

        // Only evaluate lower-weight fields if they can actually beat `best`.
        if (best < 4 * WEIGHT_TAGS && entry.tagsLower.length > 0) {
          for (let j = 0; j < entry.tagsLower.length; j += 1) {
            const st = scoreTermInText(term, entry.tagsLower[j]!) * WEIGHT_TAGS;
            if (st > best) best = st;
            if (best >= 4 * WEIGHT_TAGS) break;
          }
        }

        if (best < 4 * WEIGHT_HOST) {
          const sh = scoreTermInText(term, entry.hostLower) * WEIGHT_HOST;
          if (sh > best) best = sh;
        }

        if (best < 4 * WEIGHT_FOLDER && entry.foldersLower.length > 0) {
          for (let j = 0; j < entry.foldersLower.length; j += 1) {
            const sf =
              scoreTermInText(term, entry.foldersLower[j]!) * WEIGHT_FOLDER;
            if (sf > best) best = sf;
            if (best >= 4 * WEIGHT_FOLDER) break;
          }
          if (best < 1.5 * WEIGHT_FOLDER && isPinyin) {
            for (let j = 0; j < entry.foldersPinyin.length; j += 1) {
              if (entry.foldersPinyin[j]!.indexOf(term) !== -1) {
                best = 1.5 * WEIGHT_FOLDER;
                break;
              }
            }
          }
        }
        if (best < 4 * (WEIGHT_TITLE * 0.85) && entry.occTitlesLower.length > 0) {
          for (let j = 0; j < entry.occTitlesLower.length; j += 1) {
            const sot =
              scoreTermInText(term, entry.occTitlesLower[j]!) *
              (WEIGHT_TITLE * 0.85);
            if (sot > best) best = sot;
          }
        }
        // Subsequence matching across a long post would match almost any short word.
        if (best < 2 * WEIGHT_TAGS && entry.postLower && entry.postLower.indexOf(term) !== -1) {
          best = 2 * WEIGHT_TAGS;
        }
        if (best < 4 * WEIGHT_URL_NOTE) {
          for (let j = 0; j < entry.urlPathsLower.length; j += 1) {
            const su = scoreTermInText(term, entry.urlPathsLower[j]!) * WEIGHT_URL_NOTE;
            if (su > best) best = su;
          }
          if (best < 4 * WEIGHT_URL_NOTE) {
            const sFullUrl = scoreTermInText(term, entry.urlLower) * WEIGHT_URL_NOTE;
            if (sFullUrl > best) best = sFullUrl;
          }
          if (best < 4 * WEIGHT_URL_NOTE && entry.noteLower) {
            const sn = scoreTermInText(term, entry.noteLower) * WEIGHT_URL_NOTE;
            if (sn > best) best = sn;
          }
        }
        if (best <= 0) {
          matchedAll = false;
          break;
        }
        score += best;
      }

      if (!matchedAll) continue;

      // Boosts
      if (item.starred) score *= 1.3;
      if (item.dateLastUsed && now - item.dateLastUsed <= THIRTY_DAYS_MS) {
        score *= 1.2;
      }
      if (item.occurrences.length > 1) {
        score += Math.log2(item.occurrences.length);
      }
    }

    rawHits.push({ entry, score });
  }

  if (hasTerms) {
    rawHits.sort(
      (a, b) =>
        b.score - a.score ||
        b.entry.item.dateAdded - a.entry.item.dateAdded ||
        (a.entry.item.title < b.entry.item.title
          ? -1
          : a.entry.item.title > b.entry.item.title
            ? 1
            : 0),
    );
  } else {
    rawHits.sort(
      (a, b) =>
        b.entry.item.dateAdded - a.entry.item.dateAdded ||
        (a.entry.item.title < b.entry.item.title
          ? -1
          : a.entry.item.title > b.entry.item.title
            ? 1
            : 0),
    );
  }

  const finalCount =
    options.limit && options.limit > 0 && rawHits.length > options.limit
      ? options.limit
      : rawHits.length;

  const hits: SearchHit[] = new Array(finalCount);
  for (let i = 0; i < finalCount; i += 1) {
    const { entry, score } = rawHits[i]!;
    hits[i] = {
      item: entry.item,
      score,
      titleRanges: hasTerms
        ? findHighlightRanges(entry.titleLower, q.terms)
        : [],
      urlRanges: hasTerms
        ? findHighlightRanges(entry.urlLower, q.terms)
        : [],
    };
  }
  return hits;
}
