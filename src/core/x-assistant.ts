import { signal, Storage } from "nsh";
import { t } from "nsh/i18n";
import { googleConfigIssue, type AiProviderInstance } from "./ai-providers";
import { AiRunError, startXAi } from "./ai-runner";
import { hasMeaningfulXPostText } from "./ai-title";
import { fnv1aHex } from "./hash";
import type { LibraryItem, UserData } from "./types";

const PREFS = "x.autoTag.providers";
type Job = ReturnType<typeof startXAi>;
type PostInput = { id: string; text: string };

export function xDestination(query = "") {
  const term = query.trim();
  return term ? `https://x.com/search?q=${encodeURIComponent(term)}&src=typed_query`
    : "https://x.com/i/bookmarks";
}

// The same status can be bookmarked by several accounts. Only send text
// actually captured for the account which opted in, never another account's copy.
export function pendingXPosts(items: readonly LibraryItem[], data: UserData, sourceId: string) {
  const pending: PostInput[] = [];
  for (const item of items) {
    if (!item.xPost) continue;
    const text = item.occurrences.find(o => o.sourceId === sourceId)?.xPost?.text;
    if (!text?.trim() || !hasMeaningfulXPostText(text) || data[item.id]?.xTaggedHashes?.includes(fnv1aHex(text))) continue;
    pending.push({ id: item.id, text });
  }
  return pending;
}

interface Dependencies {
  items: () => LibraryItem[];
  providers: () => AiProviderInstance[];
  data: () => UserData;
  save: (data: UserData) => void;
  pendingWrite?: () => Promise<void> | undefined;
  notify: (message: string) => void;
  run?: typeof startXAi;
}

function describeError(error: unknown) {
  return error instanceof AiRunError ? error.describe() : t("run.xFailed");
}

export function createXAssistant(deps: Dependencies) {
  const run = deps.run ?? startXAi;
  const bindings = signal<Record<string, string>>({});
  const failures = signal<Record<string, string>>({});
  const tagging = signal<string | null>(null);
  const translating = signal<string | null>(null);
  const translationError = signal<{ id: string; message: string } | null>(null);
  let tagJob: Job | undefined;
  let translationJob: Job | undefined;
  let stopped = false;

  async function load() {
    try {
      const raw = JSON.parse(await Storage.getItem(PREFS) ?? "{}");
      bindings.set(Object.fromEntries(Object.entries(raw).filter(
        ([id, val]) => /^ext:x_[a-z0-9_]{1,15}$/.test(id) && typeof val === "string" && val,
      )) as Record<string, string>);
    } catch {
      bindings.set({});
    }
  }

  function provider(id: string) {
    const list = deps.providers();
    const instance = list.find(p => p.id === id && p.enabled);
    if (!instance || googleConfigIssue(instance, list)) {
      throw new AiRunError(() => t("x.providerMissing"));
    }
    return instance;
  }

  const pending = (sourceId: string) => pendingXPosts(deps.items(), deps.data(), sourceId);

  // One batch at a time, including while extension batches are still arriving.
  // Failed / incomplete batches stay paused until the user explicitly retries.
  async function refresh() {
    if (stopped || tagging()) return;
    for (const [source, providerId] of Object.entries(bindings())) {
      if (failures()[source]) continue;
      const input = pending(source).slice(0, 20);
      if (!input.length) continue;
      tagging.set(source);
      try {
        const job = run({ task: "tag", items: input, instances: [provider(providerId)] });
        tagJob = job;
        const output = await job.promise;
        const writing = deps.pendingWrite?.();
        if (writing) await writing;
        if (tagJob !== job) return;
        const current = new Map(pending(source).map(p => [p.id, p.text]));
        const results = new Map(output.map(o => [o.id, o]));
        const data = { ...deps.data() };
        let changed = false;
        let missing = false;
        for (const { id, text } of input) {
          if (current.get(id) !== text) continue;
          const result = results.get(id);
          if (!result?.tags?.length || !result.title) { missing = true; continue; }
          const previous = data[id];
          const key = fnv1aHex(text);
          const titleLocked = Boolean(previous?.xManualTitleHashes?.includes(key));
          const summaryLocked = Boolean(previous?.xManualSummaryHashes?.includes(key));
          data[id] = {
            ...previous,
            tags: [...new Set([...(previous?.tags ?? []), ...result.tags])],
            xTitles: titleLocked
              ? previous?.xTitles
              : { ...previous?.xTitles, [key]: result.title },
            ...(!summaryLocked && result.summary
              ? { xSummaries: { ...previous?.xSummaries, [key]: result.summary } }
              : {}),
            xTaggedHashes: [...new Set([...(previous?.xTaggedHashes ?? []), key])],
          };
          changed = true;
        }
        if (changed) deps.save(data);
        if (missing) throw new AiRunError(() => t("run.xInvalid"));
      } catch (error) {
        if (bindings()[source] === providerId && !stopped) {
          failures.update(prev => ({ ...prev, [source]: describeError(error) }));
        }
      } finally {
        tagJob = undefined;
        tagging.set(null);
        void refresh();
      }
      return;
    }
  }

  function configure(source: string, providerId?: string) {
    if (tagging() === source) {
      tagJob?.cancel();
      tagJob = undefined;
    }
    const next = { ...bindings() };
    if (providerId) next[source] = providerId;
    else delete next[source];
    bindings.set(next);
    void Storage.setItem(PREFS, JSON.stringify(next)).catch(() => deps.notify(t("x.prefsFailed")));
    retry(source);
  }

  function retry(source: string) {
    failures.update(prev => ({ ...prev, [source]: "" }));
    void refresh();
  }

  async function translate(id: string, providerId: string) {
    const item = deps.items().find(i => i.id === id);
    const text = item?.xPost?.text;
    if (stopped || translating() || !text || item.translation) return;
    translating.set(id);
    translationError.set(null);
    try {
      const job = run({ task: "translate", items: [{ id, text }], instances: [provider(providerId)] });
      translationJob = job;
      const output = await job.promise;
      const writing = deps.pendingWrite?.();
      if (writing) await writing;
      if (translationJob !== job || !deps.items().find(i => i.id === id)?.occurrences.some(o => o.xPost?.text === text)) return;
      const translation = output.find(r => r.id === id)?.translation;
      if (!translation) throw new AiRunError(() => t("run.xInvalid"));
      const data = deps.data();
      deps.save({ ...data, [id]: {
        ...data[id], xTranslations: { ...data[id]?.xTranslations, [fnv1aHex(text)]: translation },
      } });
    } catch (error) {
      if (!stopped) translationError.set({ id, message: describeError(error) });
    } finally {
      translationJob = undefined;
      translating.set(null);
    }
  }

  function stop() {
    stopped = true;
    tagJob?.cancel();
    translationJob?.cancel();
    tagJob = translationJob = undefined;
  }

  return { bindings, tagging, translating, translationError, failures, load, pending,
    refresh, retry, configure, translate, stop };
}
