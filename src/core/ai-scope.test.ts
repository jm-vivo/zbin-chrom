import { setLocale } from "nsh/i18n";
import { beforeEach, describe, expect, test } from "nsh/test";
import { buildAiOrganizePrompt } from "./ai-organize";
import {
  createDefaultProviderInstances,
  createProviderInstance,
  describeProviderService,
  isLocalLoopbackUrl,
  type AiProviderInstance,
  type AiProviderProbeStatus,
} from "./ai-providers";
import {
  buildAiConsentPlan,
  buildOfflineConsentPlan,
  parseExcludedDomains,
  projectItemToAllowedSources,
  resolveAiScope,
} from "./ai-scope";
import { buildLibrary } from "./library";
import { analyzeOrganizePlan, DEFAULT_ORGANIZE_OPTIONS } from "./organizer";
import { createIndex, search } from "./search";
import type { RawBookmark, Source, UserData } from "./types";

const SOURCES: Source[] = [
  {
    id: "chrome:work",
    browser: "chrome",
    profileDir: "Profile 1",
    name: "工作",
    account: "zbin@company.dev",
    bookmarksPath: "/work/Bookmarks",
    enabled: true,
  },
  {
    id: "chrome:personal",
    browser: "chrome",
    profileDir: "Default",
    name: "个人",
    account: "zbin.personal@gmail.com",
    bookmarksPath: "/personal/Bookmarks",
    enabled: true,
  },
];

// Mixed record where personal occurrence has a NEWER dateAdded so buildLibrary()
// chooses personal title and personal URL (with private query params & fragment).
const RAW_BOOKMARKS: RawBookmark[] = [
  {
    sourceId: "chrome:work",
    guid: "w1",
    title: "公司内部架构 RFC",
    url: "https://internal.company.dev/rfc/2026",
    folderPath: ["书签栏", "工作研发"],
    dateAdded: 1797600000000,
  },
  {
    sourceId: "chrome:work",
    guid: "w2",
    title: "GitHub · longbridge/nsh",
    url: "https://github.com/longbridge/nsh",
    folderPath: ["书签栏", "工作研发", "开源"],
    dateAdded: 1797500000000,
  },
  {
    sourceId: "chrome:personal",
    guid: "p-mixed",
    title: "私人副业秘密计划 - 别泄露",
    url: "https://www.github.com/longbridge/nsh?utm_source=personal_secret#private-plan",
    folderPath: ["书签栏", "私人机密"],
    dateAdded: 1797700000000, // newer than work!
  },
  {
    sourceId: "chrome:personal",
    guid: "p-only",
    title: "私人健康体检报告",
    url: "https://health.personal.example/report/42",
    folderPath: ["书签栏", "私人生活"],
    dateAdded: 1797650000000,
  },
];

beforeEach(() => setLocale("zh-CN"));

describe("Issue #23 (A01): scope isolation, mixed records, exclusions & consent disclosure", () => {
  test("AC-1: filtering by work account excludes personal-only links and strips personal content from mixed records", () => {
    const baseItems = buildLibrary(RAW_BOOKMARKS);
    const mixedBefore = baseItems.find((i) => i.host === "github.com")!;
    // Confirm the precondition: merged LibraryItem picked the newer personal title & URL.
    expect(mixedBefore.title).toBe("私人副业秘密计划 - 别泄露");
    expect(mixedBefore.url).toContain("personal_secret");

    // Also attach a personal note and merged personal custom title in UserData.
    const userData: UserData = {
      [mixedBefore.id]: {
        title: "私人副业秘密计划 - 别泄露",
        note: "私人备注：准备跳槽用",
      },
    };
    const allItems = buildLibrary(RAW_BOOKMARKS, userData);
    const filteredItems = allItems.filter((i) =>
      i.occurrences.some((o) => o.sourceId === "chrome:work"),
    );

    const res = resolveAiScope({
      scope: "filtered",
      allItems,
      filteredItems,
      sources: SOURCES,
      librarySourceFilter: "chrome:work",
      libraryQuery: "",
    });

    // Only the 2 work items enter processing; personal-only link is excluded.
    expect(res.items).toHaveLength(2);
    expect(res.items.some((i) => i.url.includes("health.personal.example"))).toBe(false);
    expect(res.availableSources.map((s) => s.sourceId)).toEqual(["chrome:work"]);
    expect(res.includedSourceIds).toEqual(["chrome:work"]);
    expect(res.isolatedMixedCount).toBe(1);
    expect(res.restrictedToLibrarySources).toBe(true);

    // Mixed record is strictly projected to work occurrence only.
    const projectedMixed = res.items.find((i) => i.host === "github.com")!;
    expect(projectedMixed.occurrences).toHaveLength(1);
    expect(projectedMixed.occurrences[0]!.sourceId).toBe("chrome:work");
    expect(projectedMixed.title).toBe("GitHub · longbridge/nsh");
    expect(projectedMixed.url).toBe("https://github.com/longbridge/nsh");
    expect(projectedMixed.note).toBeUndefined();

    // Verify AI prompt contains ZERO personal content.
    const prompt = buildAiOrganizePrompt(res.items, {}, "按二级分类整理");
    expect(prompt).toContain("GitHub · longbridge/nsh");
    expect(prompt).toContain("公司内部架构 RFC");
    expect(prompt).not.toContain("私人副业秘密计划");
    expect(prompt).not.toContain("personal_secret");
    expect(prompt).not.toContain("private-plan");
    expect(prompt).not.toContain("私人健康体检报告");
    expect(prompt).not.toContain("私人机密");
    expect(prompt).not.toContain("私人备注");

    // Verify offline rules actions on scoped items leak ZERO personal folder/title content
    // (while preserving existing userData in previousUserData for lossless undo).
    const offlinePlan = analyzeOrganizePlan(
      res.items,
      SOURCES,
      userData,
      DEFAULT_ORGANIZE_OPTIONS,
    );
    const offlineActionsJson = JSON.stringify({
      autoTags: offlinePlan.autoTags,
      duplicateMerges: offlinePlan.duplicateMerges,
      titleCleanups: offlinePlan.titleCleanups,
      staleItems: offlinePlan.staleItems,
    });
    expect(offlineActionsJson).not.toContain("私人副业秘密计划");
    expect(offlineActionsJson).not.toContain("私人机密");
    expect(offlineActionsJson).not.toContain("私人健康体检报告");
  });

  test("AC-1: filtering via search `in:<account>` also isolates mixed records, and widening to `all` is explicit", () => {
    const allItems = buildLibrary(RAW_BOOKMARKS);
    const idx = createIndex(allItems, SOURCES);
    const filteredHits = search(idx, "in:zbin@company.dev");
    const filteredItems = filteredHits.map((h) => h.item);

    const filteredRes = resolveAiScope({
      scope: "filtered",
      allItems,
      filteredItems,
      sources: SOURCES,
      librarySourceFilter: null,
      libraryQuery: "in:zbin@company.dev",
    });

    expect(filteredRes.items).toHaveLength(2);
    expect(filteredRes.isolatedMixedCount).toBe(1);
    expect(filteredRes.items.find((i) => i.host === "github.com")?.title).toBe(
      "GitHub · longbridge/nsh",
    );

    const inbox = resolveAiScope({
      scope: "inbox", allItems, filteredItems, sources: SOURCES,
      librarySourceFilter: null, libraryQuery: "in:zbin@company.dev",
    });
    expect(inbox.items).toEqual(filteredRes.items);

    // Explicitly choosing scope: "all" widens to full library and flags widenedFromFilter.
    const widenedRes = resolveAiScope({
      scope: "all",
      allItems,
      filteredItems,
      sources: SOURCES,
      librarySourceFilter: "chrome:work",
      libraryQuery: "",
    });
    expect(widenedRes.items).toHaveLength(3);
    expect(widenedRes.availableSources.map((s) => s.sourceId)).toEqual([
      "chrome:work",
      "chrome:personal",
    ]);

    const consent = buildAiConsentPlan({
      scope: "all",
      hasActiveLibraryFilter: true,
      scopeResolution: widenedRes,
      fetchSiteInfo: false,
      choice: "auto",
      runnableCandidates: createDefaultProviderInstances().filter((p) => p.enabled),
      statuses: {},
      allowFallback: false,
      authorizedFallbackIds: [],
    });
    expect(consent.widenedFromFilter).toBe(true);
  });

  test("conflicting account tokens and disabled sources never widen the scope", () => {
    const allItems = buildLibrary(RAW_BOOKMARKS);
    const input = {
      scope: "filtered" as const, allItems, filteredItems: allItems, sources: SOURCES,
      librarySourceFilter: null, libraryQuery: "in:company.dev in:gmail.com",
    };
    expect(resolveAiScope(input).items).toEqual([]);
    expect(resolveAiScope({
      ...input, libraryQuery: "", sources: SOURCES.map(s => ({ ...s, enabled: false })),
    }).items).toEqual([]);
  });

  test("supports excluding sources and domains prior to execution without leaking excluded data", () => {
    const allItems = buildLibrary(RAW_BOOKMARKS);

    expect(
      parseExcludedDomains("https://www.Company.dev/path, *.personal.example；bank.com"),
    ).toEqual(["company.dev", "personal.example", "bank.com"]);

    const res = resolveAiScope({
      scope: "all",
      allItems,
      filteredItems: allItems,
      sources: SOURCES,
      librarySourceFilter: null,
      libraryQuery: "",
      excludedSourceIds: ["chrome:personal"],
      excludedDomains: parseExcludedDomains("company.dev"),
    });

    // personal-only excluded by source (1), internal.company.dev excluded by domain (1),
    // github.com survives and has its personal occurrence stripped (isolatedMixedCount = 1).
    expect(res.excludedBySourceCount).toBe(1);
    expect(res.excludedByDomainCount).toBe(1);
    expect(res.isolatedMixedCount).toBe(1);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]!.title).toBe("GitHub · longbridge/nsh");
    expect(res.items[0]!.occurrences.map((o) => o.sourceId)).toEqual(["chrome:work"]);
  });

  test("projectItemToAllowedSources falls back to URL rather than leaking personal title when allowed title is empty", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:work",
        guid: "w-empty",
        title: "",
        url: "https://example.com/docs",
        folderPath: [],
        dateAdded: 1000,
      },
      {
        sourceId: "chrome:personal",
        guid: "p-title",
        title: "Personal Secret Title",
        url: "https://example.com/docs?ref=personal",
        folderPath: [],
        dateAdded: 2000,
      },
    ];
    const [item] = buildLibrary(raw);
    const { item: projected, wasIsolated } = projectItemToAllowedSources(
      item!,
      new Set(["chrome:work"]),
    );
    expect(wasIsolated).toBe(true);
    expect(projected.title).toBe("https://example.com/docs");
    expect(projected.title).not.toContain("Personal Secret");
  });

  test("AC-2: clearly distinguishes offline rules, local models, signed-in cloud CLI accounts, external APIs, website fetch, and unknown cost", () => {
    const allItems = buildLibrary(RAW_BOOKMARKS);
    const scopeRes = resolveAiScope({
      scope: "all",
      allItems,
      filteredItems: allItems,
      sources: SOURCES,
      librarySourceFilter: null,
      libraryQuery: "",
    });

    // 1. Offline rules
    const offline = buildOfflineConsentPlan({
      scope: "all",
      hasActiveLibraryFilter: false,
      scopeResolution: scopeRes,
    });
    expect(offline.primaryDisclosure?.category).toBe("offline-rules");
    expect(offline.primaryDisclosure?.sendsToRemoteModel).toBe(false);
    expect(offline.primaryDisclosure?.costEstimateKind).toBe("none");
    expect(offline.fetchSiteInfo).toBe(false);
    expect(offline.outboundFields).toEqual([]);
    expect(offline.websiteAccessLabel).toContain("不访问书签原网站");

    // 2. Local model (loopback Ollama)
    expect(isLocalLoopbackUrl("http://127.0.0.1:11434/v1")).toBe(true);
    expect(isLocalLoopbackUrl("http://localhost:1234/v1")).toBe(true);
    expect(isLocalLoopbackUrl("http://[::1]:11434/v1")).toBe(true);
    expect(isLocalLoopbackUrl("https://api.deepseek.com/v1")).toBe(false);
    expect(isLocalLoopbackUrl("http://192.168.1.50:11434/v1")).toBe(false);

    const localOllama = createProviderInstance("openai-compatible", [], "Ollama Local");
    const localNoFetch = buildAiConsentPlan({
      scope: "all",
      hasActiveLibraryFilter: false,
      scopeResolution: scopeRes,
      fetchSiteInfo: false,
      choice: localOllama.id,
      runnableCandidates: [localOllama],
      statuses: {},
      allowFallback: false,
      authorizedFallbackIds: [],
    });
    expect(localNoFetch.primaryDisclosure?.category).toBe("local-model");
    expect(localNoFetch.primaryDisclosure?.sendsToRemoteModel).toBe(false);
    expect(localNoFetch.primaryDisclosure?.costEstimateKind).toBe("local-compute");
    expect(localNoFetch.websiteAccessLabel).toContain("不访问书签原网站");
    expect(localNoFetch.outboundFields).not.toContain("抓回的网页标题/简介");

    const localWithFetch = buildAiConsentPlan({
      scope: "all",
      hasActiveLibraryFilter: false,
      scopeResolution: scopeRes,
      fetchSiteInfo: true,
      choice: localOllama.id,
      runnableCandidates: [localOllama],
      statuses: {},
      allowFallback: false,
      authorizedFallbackIds: [],
    });
    expect(localWithFetch.websiteAccessLabel).toContain("将联网访问");
    expect(localWithFetch.outboundFields).toContain("抓回的网页标题/简介");

    // 3. Signed-in CLI cloud account (Codex / Google) — NOT local offline, cost explicitly unknown
    const [codex, , google] = createDefaultProviderInstances();
    const statuses: Record<string, AiProviderProbeStatus> = {
      codex: {
        instanceId: "codex",
        kind: "codex",
        installed: true,
        ready: true,
        authStatus: "authenticated",
        identity: "zb***31@gmail.com",
        authMethodLabel: "ChatGPT Pro",
        checkedAt: 1,
      },
      google: {
        instanceId: "google",
        kind: "google",
        installed: true,
        ready: true,
        authStatus: "authenticated",
        identity: "zb***31@gmail.com",
        authMethodLabel: "worker.account",
        checkedAt: 1,
      },
    };
    const codexDisc = describeProviderService(codex!, statuses.codex);
    expect(codexDisc.category).toBe("cli-cloud-account");
    expect(codexDisc.sendsToRemoteModel).toBe(true);
    expect(codexDisc.serviceTarget).toContain("OpenAI 云端");
    expect(codexDisc.quotaSource).toContain("ChatGPT Pro");
    expect(codexDisc.costEstimateKind).toBe("unknown");
    expect(codexDisc.costEstimateLabel).toContain("未知");

    const googleDisc = describeProviderService(google!, statuses.google);
    expect(googleDisc.category).toBe("cli-cloud-account");
    expect(googleDisc.sendsToRemoteModel).toBe(true);
    expect(googleDisc.serviceTarget).toContain("Google Gemini 云端");
    expect(googleDisc.costEstimateKind).toBe("unknown");
    expect(googleDisc.costEstimateLabel).toContain("未知");

    // 4. External custom API — cost explicitly unknown, endpoint & API key quota identified
    const externalApi: AiProviderInstance = {
      id: "api-deepseek",
      kind: "openai-compatible",
      displayName: "DeepSeek API",
      enabled: true,
      apiBaseUrl: "https://api.deepseek.com/v1",
      defaultModel: "deepseek-chat",
      credentialRef: "test-key-reference",
    };
    const extDisc = describeProviderService(externalApi);
    expect(extDisc.category).toBe("external-api");
    expect(extDisc.sendsToRemoteModel).toBe(true);
    expect(extDisc.serviceTarget).toContain("api.deepseek.com");
    expect(extDisc.quotaSource).toContain("API Key");
    expect(extDisc.costEstimateKind).toBe("unknown");
    expect(extDisc.costEstimateLabel).toContain("未知");

    // English locale parity check (no Chinese chars, explicit Unknown cost)
    setLocale("en");
    const extDiscEn = describeProviderService(externalApi);
    expect(extDiscEn.categoryLabel).toBe("External Custom API");
    expect(extDiscEn.costEstimateLabel).toContain("Unknown");
    expect(/[\u3400-\u9fff]/.test(extDiscEn.serviceTarget + extDiscEn.quotaSource + extDiscEn.costEstimateLabel)).toBe(false);
  });

  test("AC-3: auto mode never authorizes unconfirmed fallback providers unless explicitly enabled and checked", () => {
    const allItems = buildLibrary(RAW_BOOKMARKS);
    const scopeRes = resolveAiScope({
      scope: "all",
      allItems,
      filteredItems: allItems,
      sources: SOURCES,
      librarySourceFilter: null,
      libraryQuery: "",
    });
    const localOllama = createProviderInstance("openai-compatible", [], "Ollama");
    const [codex, , google] = createDefaultProviderInstances();
    const candidates = [localOllama, codex!, google!];

    // Default: allowFallback = false -> ONLY primary provider is authorized
    const defaultPlan = buildAiConsentPlan({
      scope: "all",
      hasActiveLibraryFilter: false,
      scopeResolution: scopeRes,
      fetchSiteInfo: false,
      choice: "auto",
      runnableCandidates: candidates,
      statuses: {},
      allowFallback: false,
      authorizedFallbackIds: ["google"],
    });
    expect(defaultPlan.authorizedInstances.map((i) => i.id)).toEqual([localOllama.id]);
    expect(defaultPlan.optionalFallbackCandidates.map((c) => c.instance.id)).toEqual([
      "codex",
      "google",
    ]);

    // Explicitly allowing fallback ONLY adds checked providers (google), never unchecked (codex)
    const optInPlan = buildAiConsentPlan({
      scope: "all",
      hasActiveLibraryFilter: false,
      scopeResolution: scopeRes,
      fetchSiteInfo: false,
      choice: "auto",
      runnableCandidates: candidates,
      statuses: {},
      allowFallback: true,
      authorizedFallbackIds: ["google"],
    });
    expect(optInPlan.authorizedInstances.map((i) => i.id)).toEqual([
      localOllama.id,
      "google",
    ]);
  });
});
