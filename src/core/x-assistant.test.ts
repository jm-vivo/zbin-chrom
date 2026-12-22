import { expect, test } from "nsh/test";
import { buildXSource } from "./account-bridge";
import { exportBackupJson, mergeUserData, parseBackupJson } from "./backup";
import { fnv1aHex } from "./hash";
import { launchCommand } from "./launcher";
import { buildLibrary } from "./library";
import { createIndex, search } from "./search";
import type { UserData } from "./types";
import { createXAssistant, pendingXPosts } from "./x-assistant";
import type { startXAi } from "./ai-runner";

function records(handle: string, ...texts: string[]) {
  return buildXSource(JSON.stringify({
    schemaVersion: 1, browser: "chrome", handle, syncedAt: 10000,
    bookmarks: texts.map((text, i) => ({ id: String(i+1), author: "research", text, publishedAt: 1200-i })),
  }));
}
const team = records("Team", "New research…", "");
const work = records("Work", "New research about mobile devices.");
const raw = [...work.bookmarks, ...team.bookmarks];
const sources = [work.source, team.source];
const id = fnv1aHex(work.bookmarks[0].url);
const text = team.bookmarks[0].xPost!.text;

test("same X status keeps account-specific text, translations, search and processing state", () => {
  const key = fnv1aHex(text);
  const data: UserData = { [id]: { xTranslations: { [key]: "最新研究…" }, xTaggedHashes: [key] } };
  const merged = mergeUserData({ [id]: { note: "Review" } }, parseBackupJson(exportBackupJson({ userData: data })).userData);
  const a = buildLibrary(raw, merged, undefined, {}, team.source.id);
  const b = buildLibrary(raw, merged, undefined, {}, work.source.id);
  expect(a).toHaveLength(2);
  expect(a[0].translation).toBe("最新研究…");
  expect(b[0].translation).toBe(undefined);
  expect(a[0].title.includes("mobile")).toBe(false);
  expect(search(createIndex(a, sources), "最新研究 -mobile")).toHaveLength(1);
  expect(search(createIndex(b, sources), "mobile -最新研究")).toHaveLength(1);
  expect(pendingXPosts(b, merged, team.source.id)).toEqual([]);
  expect(pendingXPosts(a, merged, work.source.id)).toEqual([{ id, text: work.bookmarks[0].xPost!.text }]);
  expect(launchCommand(team.source, a[0].url, "macos")?.args).toEqual(["-a","Google Chrome",a[0].url]);
});

function simulation(run: typeof startXAi, rows = raw, pendingWrite?: () => Promise<void>) {
  let data: UserData = { [id]: { tags: ["手动"], note: "Keep this", starred: true } };
  const assistant = createXAssistant({
    items: () => buildLibrary(rows, data, undefined, {}, team.source.id),
    providers: () => [{ enabled: true, kind: "codex", id: "offline", displayName: "Test" }],
    data: () => data, save: next => { data = next; }, notify: () => {}, run, pendingWrite,
  });
  return { assistant, get data() { return data; } };
}

test("opt-in AI reads only this account, adds tags once and caches translation separately", async () => {
  const calls: string[] = [];
  const s = simulation(({task, items}) => {
    calls.push(task + "/" + items.map(i => i.text).join("|"));
    const result = task === "tag" ? { id, title: "移动设备研究进展", tags: ["科技/研究"] } : { id, translation: "最新研究…" };
    return { promise: Promise.resolve([result]), cancel() {} };
  });
  await s.assistant.refresh();
  expect(calls).toEqual([]);
  s.assistant.configure(team.source.id, "offline");
  await s.assistant.translate(id, "offline");
  await s.assistant.translate(id, "offline");
  expect(s.data[id].tags).toEqual(["手动", "科技/研究"]);
  expect(s.data[id].note).toBe("Keep this");
  expect(s.data[id].starred).toBe(true);
  expect(s.data[id].xTranslations?.[fnv1aHex(text)]).toBe("最新研究…");
  const restored = parseBackupJson(exportBackupJson({ userData: s.data })).userData;
  expect(buildLibrary(raw, restored, undefined, {}, team.source.id)[0].title).toBe("移动设备研究进展");
  expect(buildLibrary(raw, restored, undefined, {}, work.source.id)[0].title).not.toBe("移动设备研究进展");
  s.data[id].tags = ["手动"];
  await s.assistant.refresh();
  expect(calls).toEqual(["tag/" + text, "translate/" + text]);
  expect(s.data[id].tags).toEqual(["手动"]);
});

test("a partial tag batch pauses and retries only missing ids, preserving later edits", async () => {
  const rows = records("team", "First", "Second").bookmarks;
  const calls: number[] = [];
  const s = simulation(({items}) => {
    calls.push(items.length);
    return { promise: Promise.resolve([{ id: items[0].id, title: "工作记录", tags: ["工作/记录"] }]), cancel() {} };
  }, rows);
  s.assistant.configure(team.source.id, "offline");
  s.data[id].note = "Edited during call";
  await Promise.resolve();
  await s.assistant.refresh();
  expect(calls).toEqual([2]);
  expect(!!s.assistant.failures()[team.source.id]).toBe(true);
  s.assistant.retry(team.source.id);
  await Promise.resolve();
  expect(calls).toEqual([2, 1]);
  expect(s.data[id].note).toBe("Edited during call");
  expect(s.assistant.pending(team.source.id)).toHaveLength(0);
});

test("auto-tagging waits for a one-click save and does not replace the approved title", async () => {
  let finish!: () => void;
  const writing = new Promise<void>(resolve => { finish = resolve; });
  const s = simulation(() => ({
    promise: Promise.resolve([{ id, title: "后台标题", tags: ["后台/任务"] }]), cancel() {},
  }), raw, () => writing);
  s.assistant.configure(team.source.id, "offline");
  await Promise.resolve();
  expect(s.data[id].xTitles).toBeUndefined();
  const hash = fnv1aHex(text);
  s.data[id] = { tags: ["手动"], xTaggedHashes: [hash], xTitles: { [hash]: "已确认的标题" } };
  finish();
  await writing;
  expect(s.data[id].xTitles?.[hash]).toBe("已确认的标题");
  expect(s.data[id].tags).toEqual(["手动"]);
});

test("disabled account and superseded content ignore late model output", async () => {
  let cancelled = false;
  const rows = records("team", "Before").bookmarks;
  const s = simulation(() => ({
    promise: Promise.resolve([{ id, tags: ["无效/结果"], translation: "旧译文" }]),
    cancel() { cancelled = true; },
  }), rows);
  s.assistant.configure(team.source.id, "offline");
  s.assistant.configure(team.source.id);
  const pending = s.assistant.translate(id, "offline");
  rows[0].xPost!.text = "After";
  await pending;
  expect(cancelled).toBe(true);
  expect(s.data[id]).toEqual({ tags: ["手动"], note: "Keep this", starred: true });
});

test("Issue #46/#48: x-assistant skips URL-only posts, saves clean xSummaries, and preserves manually locked titles/summaries", async () => {
  const urlOnly = records("Empty", "https://x.com/vista8/status/2135050350482825296");
  expect(pendingXPosts(buildLibrary(urlOnly.bookmarks, {}, undefined, {}, urlOnly.source.id), {}, urlOnly.source.id)).toEqual([]);

  const hash = fnv1aHex(text);
  let data: UserData = {
    [id]: {
      tags: ["手动"],
      xTitles: { [hash]: "人工确认的标题" },
      xManualTitleHashes: [hash],
      xSummaries: { [hash]: "人工确认的总结" },
      xManualSummaryHashes: [hash],
    },
  };
  const assistant = createXAssistant({
    items: () => buildLibrary(raw, data, undefined, {}, team.source.id),
    providers: () => [{ enabled: true, kind: "codex", id: "offline", displayName: "Test" }],
    data: () => data, save: next => { data = next; }, notify: () => {},
    run: () => ({
      promise: Promise.resolve([{ id, title: "模型重新生成的标题", summary: "模型想覆盖的总结", tags: ["科技/研究"] }]),
      cancel() {},
    }),
  });
  assistant.configure(team.source.id, "offline");
  await Promise.resolve();
  await assistant.refresh();
  expect(data[id].xTitles?.[hash]).toBe("人工确认的标题");
  expect(data[id].xSummaries?.[hash]).toBe("人工确认的总结");
  expect(data[id].tags).toEqual(["手动", "科技/研究"]);
  expect(data[id].xManualTitleHashes).toEqual([hash]);
  expect(data[id].xManualSummaryHashes).toEqual([hash]);
});
