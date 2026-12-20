import { t } from "nsh/i18n";
import type { AiOrganizeScope, AiProviderChoice } from "./ai-organize";
import {
  describeOfflineRulesDisclosure,
  describeProviderService,
  resolveAuthorizedInstances,
  type AiProviderDisclosure,
  type AiProviderInstance,
  type AiProviderProbeStatus,
} from "./ai-providers";
import { getBrowserMeta } from "./browsers";
import { parseQuery } from "./query";
import type { LibraryItem, Occurrence, Source } from "./types";

export interface AiScopeResolutionInput {
  scope: AiOrganizeScope;
  allItems: readonly LibraryItem[];
  filteredItems: readonly LibraryItem[];
  sources: readonly Source[];
  /** Active source filter selected in the Library (e.g. work profile). */
  librarySourceFilter: string | null;
  /** Active Library search query (may contain `in:<source>` tokens). */
  libraryQuery: string;
  /** X view must not fall back to a web copy of the same URL. */
  xOnly?: boolean;
  /** Explicit source IDs excluded by the user prior to execution. */
  excludedSourceIds?: readonly string[];
  /** Explicit domains excluded by the user prior to execution. */
  excludedDomains?: readonly string[];
}

export interface AiScopeSourceSummary {
  sourceId: string;
  label: string;
  account?: string;
  itemCount: number;
  excluded: boolean;
}

export interface AiScopeDomainSummary {
  host: string;
  count: number;
  excluded: boolean;
}

export interface AiScopeResolution {
  /** Projected, leak-free LibraryItems ready for processing (AI or offline rules). */
  items: LibraryItem[];
  /** Source IDs actively included in `items`. */
  includedSourceIds: string[];
  /** All sources present in the scope before user source exclusions. */
  availableSources: AiScopeSourceSummary[];
  /** Domains present after source filtering (before user domain exclusions). */
  availableDomains: AiScopeDomainSummary[];
  /** Number of mixed cross-account items whose non-selected occurrences were stripped. */
  isolatedMixedCount: number;
  /** Number of candidate items excluded due to `excludedSourceIds`. */
  excludedBySourceCount: number;
  /** Number of candidate items excluded due to `excludedDomains`. */
  excludedByDomainCount: number;
  /** Number of candidate items before user source/domain exclusions. */
  baseCount: number;
  /** True when the scope is narrowed to specific library-filtered source(s). */
  restrictedToLibrarySources: boolean;
}

export interface AiFallbackCandidateOption {
  instance: AiProviderInstance;
  disclosure: AiProviderDisclosure;
  authorized: boolean;
}

export interface AiExecutionConsentPlan {
  mode: "ai" | "offline-rules";
  scope: AiOrganizeScope;
  widenedFromFilter: boolean;
  scopeResolution: AiScopeResolution;
  fetchSiteInfo: boolean;
  webCount: number;
  websiteAccessLabel: string;
  outboundFields: string[];
  primaryProvider?: AiProviderInstance;
  primaryDisclosure?: AiProviderDisclosure;
  authorizedInstances: AiProviderInstance[];
  optionalFallbackCandidates: AiFallbackCandidateOption[];
  allowFallback: boolean;
}

/**
 * Parses comma-, semicolon-, or whitespace-separated domain exclusion rules.
 * Accepts bare domains (`bank.com`), wildcards (`*.internal.corp`), or full URLs.
 */
export function parseExcludedDomains(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const token of raw.split(/[\s,，;；]+/)) {
    let v = token.trim().toLowerCase();
    if (!v) continue;
    v = v.replace(/^https?:\/\//, "");
    v = v.split(/[/?#]/)[0] ?? "";
    v = v.replace(/:\d+$/, "");
    v = v.replace(/^\*\./, "").replace(/^\.+/, "").replace(/^www\./, "");
    if (!v || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  return out;
}

export function matchesExcludedDomain(host: string, domain: string): boolean {
  const h = host.trim().toLowerCase().replace(/^www\./, "");
  const d = domain.trim().toLowerCase().replace(/^www\./, "");
  if (!h || !d) return false;
  return h === d || h.endsWith(`.${d}`);
}

function sourceSearchLabels(src: Source): string[] {
  const meta = getBrowserMeta(src.browser);
  const labels = [
    src.id.toLowerCase(),
    src.browser.toLowerCase(),
    meta.shortLabel.toLowerCase(),
    meta.label.toLowerCase(),
    src.name.toLowerCase(),
    src.profileDir.toLowerCase(),
    `${meta.shortLabel}·${src.name}`.toLowerCase(),
  ];
  if (src.account) labels.push(src.account.toLowerCase());
  if (src.gaiaName) labels.push(src.gaiaName.toLowerCase());
  return labels;
}

function formatSourceDisplay(src: Source | undefined, sourceId: string): string {
  if (!src) return sourceId;
  if (src.origin === "x") return src.account ? "X" : src.name;
  const meta = getBrowserMeta(src.browser);
  return `${meta.shortLabel}·${src.name}`;
}

function hasContent(occ: Occurrence): boolean {
  return !occ.xPost || !!occ.xPost.text.trim();
}

/**
 * Projects a potentially mixed cross-account LibraryItem strictly onto `allowedSourceIds`.
 *
 * When an item contains occurrences outside `allowedSourceIds`, all excluded occurrences are
 * stripped and `title`, `url`, `dateAdded`, `dateLastUsed` are recomputed solely from the
 * allowed occurrences (and any potentially cross-account `note` is cleared on the processing
 * copy) so personal titles, personal URL parameters/fragments, personal folders, or merged
 * personal metadata can never leak into website fetching, AI prompts, or offline rules.
 */
export function projectItemToAllowedSources(
  item: LibraryItem,
  allowedSourceIds: ReadonlySet<string>,
): { item: LibraryItem; wasIsolated: boolean } {
  const allowedOccs = item.occurrences.filter((o) =>
    allowedSourceIds.has(o.sourceId) && hasContent(o),
  );
  if (allowedOccs.length === item.occurrences.length) {
    return { item, wasIsolated: false };
  }

  let chosenTitle = "";
  let chosenUrl = "";
  let latestTitleTime = -Infinity;
  let earliestAdded = Infinity;
  let latestUsed: number | undefined;

  for (const occ of allowedOccs) {
    const clean = occ.title.trim();
    if (clean && occ.dateAdded >= latestTitleTime) {
      chosenTitle = clean;
      chosenUrl = occ.url;
      latestTitleTime = occ.dateAdded;
    } else if (!chosenUrl && occ.url.trim()) {
      chosenUrl = occ.url;
    }
    if (occ.dateAdded > 0 && occ.dateAdded < earliestAdded) {
      earliestAdded = occ.dateAdded;
    }
    if (occ.dateLastUsed && occ.dateLastUsed > 0) {
      if (!latestUsed || occ.dateLastUsed > latestUsed) {
        latestUsed = occ.dateLastUsed;
      }
    }
  }

  const finalUrl = chosenUrl || item.canonicalUrl;
  const finalTitle = chosenTitle || finalUrl;
  // The merged post may come from a different account, including a longer
  // version of the same status. Re-select solely from the allowed copies.
  let xPost: LibraryItem["xPost"];
  for (const occ of allowedOccs) {
    if (occ.xPost && (!xPost || occ.xPost.text.length > xPost.text.length)) xPost = occ.xPost;
  }

  return {
    wasIsolated: true,
    item: {
      ...item,
      xPost,
      translation: undefined,
      url: finalUrl,
      title: finalTitle,
      occurrences: allowedOccs,
      note: undefined,
      dateAdded: earliestAdded === Infinity ? 0 : earliestAdded,
      dateLastUsed: latestUsed,
    },
  };
}

/**
 * Resolves the exact, isolated set of bookmarks to process given the selected scope,
 * active library filters, and explicit source/domain exclusions.
 */
export function resolveAiScope(input: AiScopeResolutionInput): AiScopeResolution {
  const baseCandidates: readonly LibraryItem[] =
    input.scope === "filtered"
      ? input.filteredItems
      : input.scope === "inbox"
        ? input.filteredItems.filter((i) => i.tags.length === 0)
        : input.allItems;

  const sourceMap = new Map(input.sources.map((s) => [s.id, s]));
  const enabledSources = input.sources.filter((s) => s.enabled);

  // Start with all enabled sources (or all source IDs referenced by candidates when sources list is empty).
  const scopeAllowedSourceIds = new Set<string>(
    input.sources.length > 0
      ? enabledSources.map((s) => s.id)
      : baseCandidates.flatMap((i) => i.occurrences.map((o) => o.sourceId)),
  );

  let restrictedToLibrarySources = false;
  if (input.scope !== "all") {
    if (input.xOnly) {
      const xIds = new Set(baseCandidates.flatMap(i => i.occurrences.filter(o => o.xPost).map(o => o.sourceId)));
      for (const id of scopeAllowedSourceIds) {
        if (!xIds.has(id)) scopeAllowedSourceIds.delete(id);
      }
    }
    if (input.librarySourceFilter) {
      restrictedToLibrarySources = true;
      for (const id of Array.from(scopeAllowedSourceIds)) {
        if (id !== input.librarySourceFilter) {
          scopeAllowedSourceIds.delete(id);
        }
      }
    }

    const parsed = parseQuery(input.libraryQuery);
    if (parsed.sources.length > 0) {
      restrictedToLibrarySources = true;
      // Never broaden conflicting account filters to an OR across sources.
      for (const id of scopeAllowedSourceIds) {
        const src = sourceMap.get(id);
        const labels = src ? sourceSearchLabels(src) : [id.toLowerCase()];
        if (!parsed.sources.every((tok) => labels.some((label) => label.includes(tok)))) {
          scopeAllowedSourceIds.delete(id);
        }
      }
    }
  }

  // Filter base candidates to those having at least one occurrence in scopeAllowedSourceIds
  // and compute per-source counts before user source exclusions.
  const inScopeCandidates: LibraryItem[] = [];
  const sourceItemCounts = new Map<string, number>();

  for (const item of baseCandidates) {
    const scopeOccs = item.occurrences.filter((o) =>
      scopeAllowedSourceIds.has(o.sourceId) && hasContent(o),
    );
    if (scopeOccs.length === 0) continue;
    inScopeCandidates.push(item);

    const seenInItem = new Set<string>();
    for (const occ of scopeOccs) {
      if (!seenInItem.has(occ.sourceId)) {
        seenInItem.add(occ.sourceId);
        sourceItemCounts.set(
          occ.sourceId,
          (sourceItemCounts.get(occ.sourceId) ?? 0) + 1,
        );
      }
    }
  }

  const excludedSourceSet = new Set(input.excludedSourceIds ?? []);
  const finalAllowedSourceIds = new Set<string>(
    Array.from(scopeAllowedSourceIds).filter((id) => !excludedSourceSet.has(id)),
  );

  // Build availableSources in deterministic source list order (plus any synthetic source IDs).
  const orderedSourceIds: string[] = [];
  const seenSourceOrder = new Set<string>();
  for (const src of input.sources) {
    if (sourceItemCounts.has(src.id)) {
      orderedSourceIds.push(src.id);
      seenSourceOrder.add(src.id);
    }
  }
  for (const id of sourceItemCounts.keys()) {
    if (!seenSourceOrder.has(id)) orderedSourceIds.push(id);
  }

  const availableSources: AiScopeSourceSummary[] = orderedSourceIds.map((id) => {
    const src = sourceMap.get(id);
    return {
      sourceId: id,
      label: formatSourceDisplay(src, id),
      account: src?.account,
      itemCount: sourceItemCounts.get(id) ?? 0,
      excluded: excludedSourceSet.has(id),
    };
  });

  // Apply explicit source exclusions
  const afterSourceFilter: LibraryItem[] = [];
  let excludedBySourceCount = 0;
  for (const item of inScopeCandidates) {
    if (item.occurrences.some((o) => finalAllowedSourceIds.has(o.sourceId) && hasContent(o))) {
      afterSourceFilter.push(item);
    } else {
      excludedBySourceCount += 1;
    }
  }

  // Collect domain frequencies before domain exclusion so UI can offer quick toggles
  const excludedDomains = (input.excludedDomains ?? [])
    .map((d) => d.trim().toLowerCase().replace(/^www\./, ""))
    .filter((d) => d.length > 0);
  const domainCounts = new Map<string, number>();
  for (const item of afterSourceFilter) {
    const host = item.host.trim().toLowerCase().replace(/^www\./, "");
    if (!host) continue;
    domainCounts.set(host, (domainCounts.get(host) ?? 0) + 1);
  }
  const availableDomains: AiScopeDomainSummary[] = Array.from(
    domainCounts.entries(),
  )
    .map(([host, count]) => ({
      host,
      count,
      excluded: excludedDomains.some((d) => matchesExcludedDomain(host, d)),
    }))
    .sort((a, b) => b.count - a.count || a.host.localeCompare(b.host));

  // Apply explicit domain exclusions and project surviving items strictly onto finalAllowedSourceIds
  const projectedItems: LibraryItem[] = [];
  const includedSourceSet = new Set<string>();
  let excludedByDomainCount = 0;
  let isolatedMixedCount = 0;

  for (const item of afterSourceFilter) {
    if (
      excludedDomains.length > 0 &&
      excludedDomains.some((d) => matchesExcludedDomain(item.host, d))
    ) {
      excludedByDomainCount += 1;
      continue;
    }

    const { item: projected, wasIsolated } = projectItemToAllowedSources(
      item,
      finalAllowedSourceIds,
    );
    if (wasIsolated) isolatedMixedCount += 1;
    for (const occ of projected.occurrences) {
      includedSourceSet.add(occ.sourceId);
    }
    projectedItems.push(projected);
  }

  const includedSourceIds = orderedSourceIds.filter((id) =>
    includedSourceSet.has(id),
  );

  return {
    items: projectedItems,
    includedSourceIds,
    availableSources,
    availableDomains,
    isolatedMixedCount,
    excludedBySourceCount,
    excludedByDomainCount,
    baseCount: inScopeCandidates.length,
    restrictedToLibrarySources,
  };
}

/**
 * Returns the exact localized list of fields that will be transmitted to the model
 * for the given mode and website-fetch setting.
 */
export function describeOutboundFields(
  mode: "ai" | "offline-rules",
  fetchSiteInfo: boolean,
  xCount = 0,
  hasWeb = true,
): string[] {
  if (mode === "offline-rules") return [];
  const fields = hasWeb ? [
    t("consent.fieldTitle"),
    t("consent.fieldHost"),
    t("consent.fieldPath"),
  ] : [];
  if (hasWeb && fetchSiteInfo) fields.push(t("consent.fieldSiteMeta"));
  if (xCount) fields.push(t("consent.fieldX", { count: xCount }));
  fields.push(t("consent.fieldInstruction"));
  return fields;
}

export function buildOfflineConsentPlan(params: {
  scope: AiOrganizeScope;
  hasActiveLibraryFilter: boolean;
  scopeResolution: AiScopeResolution;
}): AiExecutionConsentPlan {
  return {
    mode: "offline-rules",
    scope: params.scope,
    widenedFromFilter: params.hasActiveLibraryFilter && params.scope === "all",
    scopeResolution: params.scopeResolution,
    fetchSiteInfo: false,
    webCount: params.scopeResolution.items.length,
    websiteAccessLabel: t("consent.fetchOffline"),
    outboundFields: [],
    primaryDisclosure: describeOfflineRulesDisclosure(),
    authorizedInstances: [],
    optionalFallbackCandidates: [],
    allowFallback: false,
  };
}

export function buildAiConsentPlan(params: {
  scope: AiOrganizeScope;
  hasActiveLibraryFilter: boolean;
  scopeResolution: AiScopeResolution;
  fetchSiteInfo: boolean;
  choice: AiProviderChoice;
  /** Ordered runnable provider instances for execution. */
  runnableCandidates: readonly AiProviderInstance[];
  /** Selected provider instance even if not yet ready/authenticated (for pre-run display). */
  displayProvider?: AiProviderInstance;
  statuses: Readonly<Record<string, AiProviderProbeStatus>>;
  allowFallback: boolean;
  authorizedFallbackIds: readonly string[];
}): AiExecutionConsentPlan {
  const allowFallback =
    params.choice === "auto" &&
    params.allowFallback &&
    params.runnableCandidates.length > 1;

  const authorizedInstances = resolveAuthorizedInstances(
    params.runnableCandidates,
    {
      allowFallback,
      authorizedFallbackIds: params.authorizedFallbackIds,
    },
  );

  const primaryProvider = authorizedInstances[0] ?? params.displayProvider;
  const primaryDisclosure = primaryProvider
    ? describeProviderService(primaryProvider, params.statuses[primaryProvider.id])
    : undefined;

  const authorizedSet = new Set(params.authorizedFallbackIds);
  const optionalFallbackCandidates: AiFallbackCandidateOption[] =
    params.choice === "auto" && params.runnableCandidates.length > 1
      ? params.runnableCandidates.slice(1).map((inst) => ({
          instance: inst,
          disclosure: describeProviderService(inst, params.statuses[inst.id]),
          authorized: authorizedSet.has(inst.id),
        }))
      : [];

  const xCount = params.scopeResolution.items.filter(i => i.xPost).length;
  const webCount = params.scopeResolution.items.length - xCount;
  const fetchSiteInfo = params.fetchSiteInfo && webCount > 0;
  const websiteAccessLabel = fetchSiteInfo
    ? t("consent.fetchOn", { count: webCount })
    : t("consent.fetchOff");

  return {
    mode: "ai",
    scope: params.scope,
    widenedFromFilter: params.hasActiveLibraryFilter && params.scope === "all",
    scopeResolution: params.scopeResolution,
    fetchSiteInfo,
    webCount,
    websiteAccessLabel,
    outboundFields: describeOutboundFields("ai", fetchSiteInfo, xCount, webCount > 0),
    primaryProvider,
    primaryDisclosure,
    authorizedInstances,
    optionalFallbackCandidates,
    allowFallback,
  };
}
