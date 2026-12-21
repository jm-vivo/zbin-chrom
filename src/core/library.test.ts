import { describe, expect, test } from "nsh/test";
import { exportBackupJson, parseBackupJson } from "./backup";
import { fnv1aHex } from "./hash";
import {
  buildHiddenLibrary,
  buildLibrary,
  extractUrlFragment,
  findDuplicates,
  partitionLibrary,
  resolveExportEntries,
  resolveItemOccurrence,
} from "./library";
import { normalizeUrl } from "./normalize";
import { createIndex, search } from "./search";
import type { RawBookmark, Source, UserData } from "./types";

describe("library aggregation", () => {
  const raw: RawBookmark[] = [
    {
      sourceId: "chrome:Profile 1",
      guid: "g1",
      title: "Native Shell · Project structure",
      url: "https://nsh.dev/docs/project-structure/",
      folderPath: ["书签栏", "开发"],
      dateAdded: 2000,
      dateLastUsed: 5000,
    },
    {
      sourceId: "edge:Default",
      guid: "g2",
      title: "NSH 项目结构旧标题",
      url: "https://www.nsh.dev/docs/project-structure?utm_source=hn#top",
      folderPath: ["书签栏", "前端"],
      dateAdded: 1000,
      dateLastUsed: 8000,
    },
    {
      sourceId: "chrome:Default",
      guid: "g3",
      title: "GitHub",
      url: "https://github.com",
      folderPath: ["书签栏"],
      dateAdded: 3000,
    },
  ];

  test("merges duplicates by canonical URL with earliest dateAdded and latest dateLastUsed", () => {
    const items = buildLibrary(raw);
    expect(items).toHaveLength(2);

    const nshItem = items.find((i) => i.host === "nsh.dev");
    expect(nshItem).toBeDefined();
    expect(nshItem?.occurrences).toHaveLength(2);
    // Latest added non-empty title wins when user hasn't customized
    expect(nshItem?.title).toBe("Native Shell · Project structure");
    // Earliest dateAdded across occurrences
    expect(nshItem?.dateAdded).toBe(1000);
    // Latest dateLastUsed across occurrences
    expect(nshItem?.dateLastUsed).toBe(8000);

    const dups = findDuplicates(items);
    expect(dups).toHaveLength(1);
    expect(dups[0]?.id).toBe(nshItem?.id);
  });

  test("overlays local userData (custom title, tags, note, star, hidden)", () => {
    const nshId = fnv1aHex(
      normalizeUrl("https://nsh.dev/docs/project-structure/"),
    );
    const ghId = fnv1aHex(normalizeUrl("https://github.com"));
    const userData: UserData = {
      [nshId]: {
        title: "自定义标题 · NSH",
        tags: ["dev", "docs", "dev"],
        note: "桌面框架文档",
        starred: true,
      },
      [ghId]: {
        hidden: true,
      },
    };

    const items = buildLibrary(raw, userData);
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("自定义标题 · NSH");
    expect(items[0]?.tags).toEqual(["dev", "docs"]);
    expect(items[0]?.note).toBe("桌面框架文档");
    expect(items[0]?.starred).toBe(true);
  });
});

describe("Issue #19 (F02): original URL & occurrence resolution", () => {
  const crossSourceRaw: RawBookmark[] = [
    {
      sourceId: "chrome:work",
      guid: "work-doc",
      title: "Team Spec",
      url: "https://docs.example.com/document#work",
      folderPath: ["书签栏", "工作"],
      dateAdded: 1000,
      dateLastUsed: 2000,
    },
    {
      sourceId: "chrome:personal",
      guid: "personal-doc",
      title: "Team Spec (Personal)",
      url: "https://docs.example.com/document#personal",
      folderPath: ["书签栏", "个人"],
      dateAdded: 3000,
      dateLastUsed: 4000,
    },
  ];

  const multiAnchorSameSourceRaw: RawBookmark[] = [
    {
      sourceId: "chrome:work",
      guid: "work-alpha",
      title: "API Guide · Alpha",
      url: "https://docs.example.com/guide#alpha",
      folderPath: ["书签栏", "研发"],
      dateAdded: 1000,
      dateLastUsed: 2000,
    },
    {
      sourceId: "chrome:work",
      guid: "work-beta",
      title: "API Guide · Beta",
      url: "https://docs.example.com/guide#beta",
      folderPath: ["书签栏", "研发"],
      dateAdded: 3000,
      dateLastUsed: 4000,
    },
  ];

  test("resolves verbatim original URL per selected source even when another source is newer", () => {
    const [item] = buildLibrary(crossSourceRaw);
    expect(item).toBeDefined();
    // Aggregated item.url took the newer personal entry, while canonical URL strips #fragment
    expect(item!.canonicalUrl).toBe("https://docs.example.com/document");
    expect(item!.url).toBe("https://docs.example.com/document#personal");

    // Selecting work source resolves work's verbatim /document#work
    const workResolved = resolveItemOccurrence(item!, { sourceId: "chrome:work" });
    expect(workResolved.url).toBe("https://docs.example.com/document#work");
    expect(workResolved.sourceId).toBe("chrome:work");
    expect(workResolved.occurrence?.guid).toBe("work-doc");
    expect(workResolved.hasMultipleVariants).toBe(false);
    expect(workResolved.variants).toHaveLength(1);

    // Selecting personal source resolves personal's verbatim /document#personal
    const personalResolved = resolveItemOccurrence(item!, {
      sourceId: "chrome:personal",
    });
    expect(personalResolved.url).toBe("https://docs.example.com/document#personal");
    expect(personalResolved.sourceId).toBe("chrome:personal");
    expect(personalResolved.occurrence?.guid).toBe("personal-doc");
    expect(personalResolved.hasMultipleVariants).toBe(false);

    // Narrowing via `in:` allowedSourceIds also resolves the matching source's verbatim URL
    const inWorkResolved = resolveItemOccurrence(item!, {
      allowedSourceIds: ["chrome:work"],
    });
    expect(inWorkResolved.url).toBe("https://docs.example.com/document#work");
    expect(inWorkResolved.sourceId).toBe("chrome:work");

    // Unfiltered global view exposes both distinct-URL variants for expansion
    const allResolved = resolveItemOccurrence(item!);
    expect(allResolved.hasMultipleVariants).toBe(true);
    expect(allResolved.variants.map((v) => v.url)).toEqual([
      "https://docs.example.com/document#personal",
      "https://docs.example.com/document#work",
    ]);
  });

  test("preserves each anchor verbatim when one source saves multiple fragments", () => {
    const [item] = buildLibrary(multiAnchorSameSourceRaw);
    expect(item).toBeDefined();
    expect(item!.occurrences).toHaveLength(2);

    const workDefault = resolveItemOccurrence(item!, { sourceId: "chrome:work" });
    expect(workDefault.hasMultipleVariants).toBe(true);
    expect(workDefault.variants.map((v) => v.url)).toEqual([
      "https://docs.example.com/guide#beta",
      "https://docs.example.com/guide#alpha",
    ]);
    expect(workDefault.url).toBe("https://docs.example.com/guide#beta");

    // Explicit occurrence pick for #alpha preserves #alpha verbatim
    const pickAlpha = resolveItemOccurrence(item!, {
      sourceId: "chrome:work",
      occurrence: { sourceId: "chrome:work", guid: "work-alpha" },
    });
    expect(pickAlpha.url).toBe("https://docs.example.com/guide#alpha");
    expect(pickAlpha.occurrence?.guid).toBe("work-alpha");

    // Explicit occurrence pick for #beta preserves #beta verbatim
    const pickBeta = resolveItemOccurrence(item!, {
      sourceId: "chrome:work",
      occurrence: { sourceId: "chrome:work", guid: "work-beta" },
    });
    expect(pickBeta.url).toBe("https://docs.example.com/guide#beta");
    expect(pickBeta.occurrence?.guid).toBe("work-beta");

    // Query term matching #alpha ranks #alpha first without losing #beta variant
    const queryAlpha = resolveItemOccurrence(item!, {
      sourceId: "chrome:work",
      queryTerms: ["#alpha"],
    });
    expect(queryAlpha.url).toBe("https://docs.example.com/guide#alpha");
    expect(queryAlpha.variants.map((v) => v.url)).toEqual([
      "https://docs.example.com/guide#alpha",
      "https://docs.example.com/guide#beta",
    ]);
  });

  test("ignores stale explicit occurrence from another source when target source has its own copy, but keeps fallback for unsaved target browsers", () => {
    const [item] = buildLibrary(crossSourceRaw);

    // Switching explicit source to personal overrides a stale work occurrence
    const switched = resolveItemOccurrence(item!, {
      sourceId: "chrome:personal",
      occurrence: { sourceId: "chrome:work", guid: "work-doc" },
    });
    expect(switched.url).toBe("https://docs.example.com/document#personal");
    expect(switched.sourceId).toBe("chrome:personal");

    // Opening in a browser source that does NOT have this bookmark preserves the active work fallback URL
    const unsavedBrowser = resolveItemOccurrence(item!, {
      sourceId: "arc:design",
      fallbackSourceId: "chrome:work",
      fallbackOccurrence: { sourceId: "chrome:work", guid: "work-doc" },
    });
    expect(unsavedBrowser.url).toBe("https://docs.example.com/document#work");
  });

  test("extractUrlFragment extracts #fragments cleanly", () => {
    expect(extractUrlFragment("https://docs.example.com/document#work")).toBe("#work");
    expect(extractUrlFragment("https://docs.example.com/document#")).toBeNull();
    expect(extractUrlFragment("https://docs.example.com/document")).toBeNull();
  });

  test("resolveExportEntries shares original-URL rules and preserves distinct anchors per source", () => {
    const items = buildLibrary([...crossSourceRaw, ...multiAnchorSameSourceRaw]);

    const workEntries = resolveExportEntries(items, { sourceId: "chrome:work" });
    expect(workEntries.map((e) => e.url).sort()).toEqual([
      "https://docs.example.com/document#work",
      "https://docs.example.com/guide#alpha",
      "https://docs.example.com/guide#beta",
    ]);

    const personalEntries = resolveExportEntries(items, {
      sourceId: "chrome:personal",
    });
    expect(personalEntries.map((e) => e.url)).toEqual([
      "https://docs.example.com/document#personal",
    ]);
    expect(personalEntries[0]?.folderPath).toEqual(["书签栏", "个人"]);
  });

  test("Issue #35: partitions hidden cross-source bookmarks, preserves metadata across serialization/restart, and searches hidden items by title/URL/source", () => {
    const raw: RawBookmark[] = [
      {
        sourceId: "chrome:Profile 1",
        guid: "g1",
        title: "GitHub · longbridge/nsh",
        url: "https://github.com/longbridge/nsh",
        folderPath: ["开发"],
        dateAdded: 1700000000000,
      },
      {
        sourceId: "chrome:Profile 1",
        guid: "g2",
        title: "NSH Docs",
        url: "https://nsh.dev/docs/project-structure/",
        folderPath: ["开发"],
        dateAdded: 1700000001000,
      },
      {
        sourceId: "edge:Default",
        guid: "g3",
        title: "NSH Docs Edge",
        url: "https://nsh.dev/docs/project-structure/",
        folderPath: ["文档"],
        dateAdded: 1700000002000,
      },
    ];
    const nshId = fnv1aHex(normalizeUrl("https://nsh.dev/docs/project-structure/"));
    const sources: Source[] = [
      {
        id: "chrome:Profile 1",
        browser: "chrome",
        profileDir: "Profile 1",
        name: "工作",
        account: "zbin@company.dev",
        bookmarksPath: "/tmp/chrome-bookmarks",
        enabled: true,
      },
      {
        id: "edge:Default",
        browser: "edge",
        profileDir: "Default",
        name: "默认",
        account: "zbin@outlook.com",
        bookmarksPath: "/tmp/edge-bookmarks",
        enabled: true,
      },
    ];
    const initialUserData: UserData = {
      [nshId]: {
        title: "自定义标题 · NSH",
        tags: ["dev", "docs"],
        note: "桌面框架官方文档",
        starred: true,
        hidden: true,
      },
    };
    const reloadedUserData = JSON.parse(JSON.stringify(initialUserData)) as UserData;
    expect(parseBackupJson(exportBackupJson({ userData: initialUserData })).userData[nshId]?.hidden).toBe(true);

    const { visible, hidden } = partitionLibrary(raw, reloadedUserData);
    expect(visible).toHaveLength(1);
    expect(visible[0]?.host).toBe("github.com");
    expect(hidden).toHaveLength(1);
    expect(buildHiddenLibrary(raw, reloadedUserData)).toHaveLength(1);
    expect(hidden[0]?.occurrences).toHaveLength(2);

    const hiddenIndex = createIndex(hidden, sources);
    expect(search(hiddenIndex, "自定义标题")).toHaveLength(1);
    expect(search(hiddenIndex, "https://nsh.dev/docs/project-structure")).toHaveLength(1);
    expect(search(hiddenIndex, "in:edge")).toHaveLength(1);
    expect(search(hiddenIndex, "in:zbin@company.dev")).toHaveLength(1);

    const { hidden: _removed, ...restMeta } = reloadedUserData[nshId]!;
    const afterPartition = partitionLibrary(raw, { ...reloadedUserData, [nshId]: restMeta });
    expect(afterPartition.hidden).toHaveLength(0);
    expect(afterPartition.visible).toHaveLength(2);
  });
});
