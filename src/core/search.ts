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
  titleTokens: string[];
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

function urlSearchPath(rawUrl: string): string {
  const lower = rawUrl.toLowerCase();
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`.toLowerCase();
  } catch {
    return lower;
  }
}

function splitWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s/\-_.:?#&=,·|()[\]{}]+/)
    .filter((w) => w.length > 0);
}

/**
 * Computes a normalized match score for a single query term against a field.
 * Exact token match (4) > prefix (3) > substring (2) > subsequence fuzzy (1) > no match (0).
 */
function scoreTermInText(
  term: string,
  textLower: string,
  tokens?: string[],
): number {
  if (!textLower || !term) return 0;

  if (textLower === term) return 4;

  const words = tokens ?? splitWords(textLower);
  for (const w of words) {
    if (w === term) return 4;
  }

  if (textLower.startsWith(term)) return 3;
  for (const w of words) {
    if (w.startsWith(term)) return 3;
  }

  if (textLower.includes(term)) return 2;

  // Subsequence fuzzy match (only for terms >= 2 chars to avoid noise)
  if (term.length >= 2) {
    let ti = 0;
    let consecutive = 0;
    let maxConsecutive = 0;
    for (let i = 0; i < textLower.length && ti < term.length; i += 1) {
      if (textLower[i] === term[ti]) {
        ti += 1;
        consecutive += 1;
        if (consecutive > maxConsecutive) maxConsecutive = consecutive;
      } else {
        consecutive = 0;
      }
    }
    if (ti === term.length) {
      return maxConsecutive >= 2 ? 1.2 : 0.8;
    }
  }

  return 0;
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
    const urlPathsSet = new Set<string>([urlSearchPath(item.url)]);
    const occTitlesSet = new Set<string>();
    const occUrlsSet = new Set<string>([urlLower]);

    const tagsLower = item.tags.map((t) => t.toLowerCase());
    const foldersSet = new Set<string>();
    const sourceLabelsSet = new Set<string>();

    for (const occ of item.occurrences) {
      urlPathsSet.add(urlSearchPath(occ.url));
      occUrlsSet.add(occ.url.toLowerCase());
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
    const noteLower = (item.note ?? "").toLowerCase();
    const postLower = item.xPost
      ? `@${item.xPost.author}\n${item.xPost.text}\n${item.translation ?? ""}`.toLowerCase()
      : "";
    const urlPathsLower = Array.from(urlPathsSet);
    const occTitlesLower = Array.from(occTitlesSet);

    return {
      item,
      titleLower,
      titleTokens: splitWords(titleLower),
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
      allSearchText: [
        titleLower,
        titlePinyin,
        occTitlesLower.join(" "),
        hostLower,
        Array.from(occUrlsSet).join(" "),
        tagsLower.join(" "),
        foldersLower.join(" "),
        noteLower,
        postLower,
      ].join(" "),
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

  const hits: SearchHit[] = [];

  for (const entry of index.entries) {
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
      for (const term of q.terms) {
        let sTitle =
          scoreTermInText(term, entry.titleLower, entry.titleTokens) *
          WEIGHT_TITLE;
        if (sTitle === 0 && /^[a-z]{2,}$/.test(term) && entry.titlePinyin) {
          if (entry.titlePinyin.startsWith(term)) {
            sTitle = 2.6 * WEIGHT_TITLE;
          } else if (entry.titlePinyin.includes(term)) {
            sTitle = 1.8 * WEIGHT_TITLE;
          }
        }
        let sTag = 0;
        for (const t of entry.tagsLower) {
          const st = scoreTermInText(term, t) * WEIGHT_TAGS;
          if (st > sTag) sTag = st;
        }
        const sHost = scoreTermInText(term, entry.hostLower) * WEIGHT_HOST;
        let sFolder = 0;
        for (const f of entry.foldersLower) {
          const sf = scoreTermInText(term, f) * WEIGHT_FOLDER;
          if (sf > sFolder) sFolder = sf;
        }
        if (sFolder === 0 && /^[a-z]{2,}$/.test(term)) {
          for (const fp of entry.foldersPinyin) {
            if (fp.startsWith(term) || fp.includes(term)) {
              sFolder = 1.5 * WEIGHT_FOLDER;
              break;
            }
          }
        }
        let sOccTitle = 0;
        for (const ot of entry.occTitlesLower) {
          const sot = scoreTermInText(term, ot) * (WEIGHT_TITLE * 0.85);
          if (sot > sOccTitle) sOccTitle = sot;
        }
        let sUrl = 0;
        for (const up of entry.urlPathsLower) {
          const su = scoreTermInText(term, up);
          if (su > sUrl) sUrl = su;
        }
        const sUrlNote =
          Math.max(sUrl, scoreTermInText(term, entry.noteLower)) *
          WEIGHT_URL_NOTE;

        // Subsequence matching across a long post would match almost any short word.
        const sPost = entry.postLower.includes(term) ? 2 * WEIGHT_TAGS : 0;
        const best = Math.max(sTitle, sOccTitle, sTag, sHost, sFolder, sUrlNote, sPost);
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

    hits.push({
      item,
      score,
      titleRanges: hasTerms
        ? findHighlightRanges(entry.titleLower, q.terms)
        : [],
      urlRanges: hasTerms
        ? findHighlightRanges(entry.urlLower, q.terms)
        : [],
    });
  }

  if (hasTerms) {
    hits.sort(
      (a, b) =>
        b.score - a.score ||
        b.item.dateAdded - a.item.dateAdded ||
        a.item.title.localeCompare(b.item.title),
    );
  } else {
    hits.sort(
      (a, b) =>
        b.item.dateAdded - a.item.dateAdded ||
        a.item.title.localeCompare(b.item.title),
    );
  }

  if (options.limit && options.limit > 0 && hits.length > options.limit) {
    return hits.slice(0, options.limit);
  }
  return hits;
}
