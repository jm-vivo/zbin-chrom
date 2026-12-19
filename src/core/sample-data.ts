import sampleJson from "../../fixtures/sample-library.json";
import { fnv1aHex } from "./hash";
import { normalizeUrl } from "./normalize";
import type {
  HealthState,
  RawBookmark,
  Source,
  UserData,
  UserItemMeta,
} from "./types";

interface SampleLibraryShape {
  sources: Source[];
  rawBookmarks: RawBookmark[];
  initialMeta: Record<string, UserItemMeta>;
  healthByCanonicalUrl: Record<string, HealthState>;
}

const data = sampleJson as SampleLibraryShape;

export interface DemoDataset {
  sources: Source[];
  rawBookmarks: RawBookmark[];
  userData: UserData;
  healthByCanonicalUrl: Record<string, HealthState>;
}

/**
 * Returns a fresh copy of the bundled multi-browser demo dataset for exploration & testing.
 */
export function loadDemoDataset(): DemoDataset {
  const userData: UserData = {};
  for (const [url, meta] of Object.entries(data.initialMeta)) {
    const canonical = normalizeUrl(url);
    const id = fnv1aHex(canonical);
    userData[id] = {
      tags: meta.tags ? [...meta.tags] : undefined,
      note: meta.note,
      starred: meta.starred,
      title: meta.title,
    };
  }

  return {
    sources: data.sources.map((s) => ({ ...s })),
    rawBookmarks: data.rawBookmarks.map((b) => ({
      ...b,
      folderPath: [...b.folderPath],
    })),
    userData,
    healthByCanonicalUrl: { ...data.healthByCanonicalUrl },
  };
}
