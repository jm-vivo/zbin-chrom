import sampleJson from "../fixtures/sample-library.json";
import {
  sanitizeAccountKey,
  type AccountInjectPayload,
  type ChromeExtBookmarkNode,
} from "../src/core/account-bridge";
import { exportBackupJson } from "../src/core/backup";
import { fnv1aHex } from "../src/core/hash";
import { normalizeUrl } from "../src/core/normalize";
import type {
  HealthState,
  RawBookmark,
  Source,
  UserData,
  UserItemMeta,
} from "../src/core/types";

interface SampleLibraryShape {
  sources: Source[];
  rawBookmarks: RawBookmark[];
  initialMeta: Record<string, UserItemMeta>;
  healthByCanonicalUrl: Record<string, HealthState>;
}

const data = sampleJson as SampleLibraryShape;

export interface SampleLibraryDataset {
  sources: Source[];
  rawBookmarks: RawBookmark[];
  userData: UserData;
  healthByCanonicalUrl: Record<string, HealthState>;
}

/**
 * Returns a fresh copy of the multi-browser fixture dataset for unit and E2E tests.
 */
export function loadSampleLibraryFixture(): SampleLibraryDataset {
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

function buildExtTree(raws: readonly RawBookmark[]): ChromeExtBookmarkNode[] {
  const roots: ChromeExtBookmarkNode[] = [];
  const findOrCreateFolder = (
    list: ChromeExtBookmarkNode[],
    title: string,
  ): ChromeExtBookmarkNode => {
    let node = list.find((n) => !n.url && n.title === title);
    if (!node) {
      node = { title, children: [] };
      list.push(node);
    }
    return node;
  };

  for (const b of raws) {
    let list = roots;
    for (const seg of b.folderPath) {
      list = findOrCreateFolder(list, seg).children!;
    }
    list.push({
      id: b.guid,
      title: b.title,
      url: b.url,
      dateAdded: b.dateAdded,
      dateLastUsed: b.dateLastUsed,
    });
  }

  return [{ id: "0", title: "", children: roots }];
}

export interface PickedFixtureFile {
  name: string;
  type: string;
  data: Uint8Array;
}

/**
 * Deterministic source IDs generated when importing the fixture accounts through the real import pipeline.
 */
export const SAMPLE_IMPORTED_SOURCE_IDS: Record<string, string> = Object.fromEntries(
  data.sources.map((src) => [
    src.id,
    `ext:${sanitizeAccountKey(src.browser, src.account, undefined, src.name)}`,
  ]),
);

/**
 * Builds real account-inject + backup JSON files from fixtures/sample-library.json
 * so E2E tests exercise the production file import flow without any demo-mode code.
 */
export function buildSampleImportFiles(): PickedFixtureFile[] {
  const dataset = loadSampleLibraryFixture();
  const enc = new TextEncoder();
  const files: PickedFixtureFile[] = [];

  for (const src of dataset.sources) {
    const raws = dataset.rawBookmarks.filter((b) => b.sourceId === src.id);
    const payload: AccountInjectPayload = {
      schemaVersion: 1,
      browser: src.browser,
      profileName: src.name,
      accountEmail: src.account,
      syncedAt: src.lastSyncedAt ?? 1797673200000,
      bookmarks: buildExtTree(raws),
    };
    const safeName = src.id.replace(/[^a-z0-9_-]+/gi, "_");
    files.push({
      name: `${safeName}.json`,
      type: "application/json",
      data: enc.encode(JSON.stringify(payload)),
    });
  }

  files.push({
    name: "sample-backup.json",
    type: "application/json",
    data: enc.encode(
      exportBackupJson({
        userData: dataset.userData,
        exportedAt: 1797673200000,
      }),
    ),
  });

  return files;
}
