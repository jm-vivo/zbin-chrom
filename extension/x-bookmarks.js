// Loaded by the MV3 worker. Manual and scheduled runs share a single lock. Each
// sample runs in the isolated world of the original tab, even if the popup closes.
let xRun = null;

// X redirects /i/bookmarks to History. Keep both checks on the same allowlist:
// /i/history/likes and unrelated history feeds must never be collected.
const bookmarkPath = /^\/i\/(?:history(?:\/bookmarks(?:\/(?:all|\d+))?)?|bookmarks(?:\/(?:all|\d+))?)\/?$/;

function isXBookmarks(url) {
  if (!url?.startsWith("https://x.com/")) return false;
  return bookmarkPath.test(new URL(url).pathname);
}

async function getXStatus() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { xAuto, xLast, xTargets } = await chrome.storage.local.get(["xAuto", "xLast", "xTargets"]);
  const { xSync = xLast } = await chrome.storage.session.get("xSync");
  const allowed = await chrome.permissions.contains({ origins: ["https://x.com/*"] });
  const tabId = isXBookmarks(tab?.url) || isXBookmarks(tab?.pendingUrl) ? tab.id : null;
  if (!xRun && xSync?.running) {
    xSync.running = false;
    xSync.error = "上次同步中断，可重新同步。";
  }
  // Old workers persisted navigation errors even after the user returned to Bookmarks.
  const recovered = tabId !== null && !xSync?.running &&
    (xSync?.leftPage || xSync?.error === "已离开 X 书签页，请登录并重新打开书签。");
  return { incremental: true, tabId, status: recovered ? null : xSync,
    auto: xAuto !== false, allowed, linked: !!xTargets?.length };
}

// chrome.scripting serializes this function. It cannot reference worker globals.
function readXPage(expected, reset, allowedPath, folder, boundary, resume) {
  if (location.origin !== "https://x.com") return { leftPage: true };
  if (/^\/(?:i\/flow\/login|login)(?:\/|$)/.test(location.pathname)) {
    return { error: "请登录 X 后重新同步。" };
  }
  if (!new RegExp(allowedPath).test(location.pathname)) return { leftPage: true };
  if (location.pathname.startsWith("/i/history")) {
    const selected = document.querySelector('[data-testid="primaryColumn"] [role="tab"][aria-selected="true"]');
    const href = selected?.closest("a")?.pathname || selected?.querySelector("a")?.pathname;
    if (href === "/i/history/likes" || /^(likes?|喜欢|点赞|讚好|喜歡)$/i.test(selected?.textContent.trim()) ||
        /^likes?$/i.test(new URLSearchParams(location.search).get("tab"))) {
      return { error: "当前是点赞页，请切换到「书签」后再同步。" };
    }
  }

  const profile = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
  const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
  const handle = (profile?.pathname.match(/^\/(\w{1,15})\/?$/)?.[1] ||
    switcher?.innerText.match(/(?:^|\s)@(\w{1,15})(?:$|\s)/)?.[1])?.toLowerCase();
  if (!handle) {
    return { waiting: "无法识别 X 账号，请先登录并等待书签页加载。" };
  }
  if (expected && handle !== expected) return { error: "X 账号已切换，请重新同步。" };
  const scope = location.pathname.match(/\/(\d+)\/?$/)?.[1] || "all";
  if (folder && scope !== folder) return { error: "书签文件夹已切换，请重新同步。" };
  if (reset) {
    window.scrollTo({ top: 0, behavior: "instant" });
    return { handle, scope };
  }

  const column = document.querySelector('[data-testid="primaryColumn"]');
  if (!column) return { waiting: "X 书签页加载超时，请刷新后重试。" };
  const bookmarks = [];
  for (const article of column.querySelectorAll('article[data-testid="tweet"]')) {
    if (article.closest('[data-testid="placementTracking"]') ||
        article.querySelector('[data-testid="promotedIndicator"], [data-testid="bookmark"]')) continue;
    // Ignore the author, timestamp and text inside a quoted post.
    const own = (node) => node.closest("article") === article &&
      !node.parentElement.closest('[role="link"]');
    const link = [...article.querySelectorAll('a[href*="/status/"]')]
      .find((a) => own(a) && a.querySelector("time"));
    const post = link?.pathname.match(/^\/(\w{1,15})\/status\/([1-9]\d{0,19})\/?$/);
    if (!post || link.origin !== location.origin) continue;
    const body = [...article.querySelectorAll('[data-testid="tweetText"]')].find(own);
    let text = "";
    if (body) {
      const copy = body.cloneNode(true);
      for (const img of copy.querySelectorAll("img[alt]")) img.replaceWith(img.alt);
      for (const br of copy.querySelectorAll("br")) br.replaceWith("\n");
      text = [...copy.textContent.trim()].slice(0, 30000).join("");
    }
    bookmarks.push({
      id: post[2], author: post[1], text,
      publishedAt: Math.max(0, Date.parse(link.querySelector("time").dateTime) || 0),
    });
  }
  const bottom = scrollY + innerHeight >= document.documentElement.scrollHeight - 3;
  const y = scrollY;
  const overlap = bookmarks.filter(item => boundary.includes(item.id)).length;
  const reached = overlap > 0 && (overlap >= Math.min(3, boundary.length) || bottom);
  const loading = !!column.querySelector('[role="progressbar"]');
  const failed = !!column.querySelector('[data-testid="error-detail"], [data-testid="retry"]');
  if (!bottom && !reached && !failed) {
    // Only jump across an already acknowledged prefix on the same timeline.
    const resumeAt = resume && resume.first === bookmarks[0]?.id ? resume.y - innerHeight : 0;
    if (resumeAt > y + innerHeight) window.scrollTo({top: resumeAt, behavior: "instant"});
    else window.scrollBy({ top: Math.floor(innerHeight * 0.8), behavior: "instant" });
  }
  return {
    handle, bookmarks, bottom, reached, loading, failed, y,
    empty: !!column.querySelector('[data-testid="emptyState"]'),
  };
}

// storage.local is isolated by browser profile. Share acknowledged content between
// folders of one X account, but never use one folder's stopping point in another.
function xSignature(item) {
  const bytes = new TextEncoder().encode(JSON.stringify([item.author, item.publishedAt, item.text]));
  let hash = 0x811c9dc5;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

async function xGet(path) {
  const response = await fetch(BRIDGE_BASE + path, {
    redirect: "error", credentials: "omit", signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (!response?.ok) throw new Error("无法连接桌面端，已保留进度，连接后可继续。");
  return response.json();
}

async function collectXBookmarks(run) {
  const seen = new Set();
  const head = [];
  const rejected = new Set();
  const acknowledged = new Set();
  let indexDirty = false;
  let state, index, stateKey, indexKey;
  const status = { running: true, count: 0, added: 0, updated: 0, skipped: 0, failed: 0, auto: !!run.auto };
  const publish = () => chrome.storage.session.set({ xSync: status });
  async function checkpoint() {
    const patch = { [stateKey]: state };
    if (indexDirty) patch[indexKey] = index;
    await chrome.storage.local.set(patch);
    indexDirty = false;
  }
  async function connect(page) {
    const { handle, scope } = page;
    const target = handle + ":" + scope;
    stateKey = "xScope:" + target;
    indexKey = "xIndex:" + handle;
    const data = await chrome.storage.local.get([stateKey, indexKey, "xTargets"]);
    const targets = data.xTargets || [];
    if (!targets.includes(target)) {
      if (run.auto) {
        status.unlinked = true;
        throw new Error("当前 X 账号或文件夹尚未接入，请先手动同步。");
      }
      await chrome.storage.local.set({ xTargets: [...targets, target] });
      await scheduleXSync();
    }
    status.handle = handle;
    status.scope = scope;
    state = data[stateKey] || { head: [], pending: {} };
    index = data[indexKey] || { signatures: {} };
    status.lastSuccess = state.lastSuccess;
    const health = run.health || await xGet("/health");
    const saved = health.xAccounts?.find(a => a.handle.toLowerCase() === handle);
    if (health.xIncremental && (!index.syncedAt || index.syncedAt !== saved?.syncedAt ||
        Object.keys(state.pending).length)) {
      // Recover a lost acknowledgement or bootstrap an existing desktop library.
      index = await xGet("/api/x-index/" + handle);
      if (!index.ok || !index.signatures) throw new Error("无法读取本地同步记录。");
      indexDirty = true;
      if (!state.head.every(id => index.signatures[id] || state.pending["post:" + id])) {
        state.head = [];
        delete state.resume;
      }
    }
    status.total = saved?.bookmarkCount ?? Object.keys(index.signatures).length;
    for (const item of Object.values(state.pending)) {
      if (index.signatures[item.id] === xSignature(item)) delete state.pending["post:" + item.id];
    }
    if (indexDirty) await checkpoint();
    if (Object.keys(state.pending).length) await flush();
  }
  const delay = () => new Promise((resolve) => setTimeout(resolve, 700));
  let lastSent = 0;
  let stalled = 0;
  let waiting = 0;
  let idle = 0;
  let finished = false;
  await publish();
  try {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!run.auto && run.tabId === null && isXBookmarks(active?.url)) run.tabId = active.id;
    if (run.tabId === null) {
      if (!await chrome.permissions.contains({ origins: ["https://x.com/*"] })) {
        throw new Error("请在 X 书签页打开插件，重新同步。");
      }
      // The popup closes when a new tab becomes active. Keep the entire job in the worker.
      const url = run.folder && run.folder !== "all"
        ? "https://x.com/i/history/bookmarks/" + run.folder : "https://x.com/i/bookmarks";
      const created = await chrome.tabs.create({ url, active: !run.auto });
      if (run.auto) run.ownedTab = created.id;
      run.tabId = created.id;
    } else if (active?.id !== run.tabId || !(isXBookmarks(active.url) || isXBookmarks(active.pendingUrl))) {
      throw new Error("请在当前 X 书签页重新启动同步。");
    }
    if (active?.id !== run.tabId || !isXBookmarks(active.url) || active.status === "loading") {
      for (let attempt = 0; !run.stop; attempt++) {
        const tab = await chrome.tabs.get(run.tabId).catch(() => null);
        if (!tab) throw new Error("书签页已关闭，请重新同步。");
        if (isXBookmarks(tab.url) && tab.status !== "loading") break;
        if (/^https:\/\/x\.com\/(?:i\/flow\/login|login)(?:[/?#]|$)/.test(tab.url)) {
          throw new Error("请登录 X 后重新同步。");
        }
        if (tab.status === "complete" && tab.url?.startsWith("https://x.com/")) {
          status.leftPage = true;
          throw new Error("已离开 X 书签页，请返回书签后重试。");
        }
        if (attempt >= 42) throw new Error("X 书签页加载超时，请检查网络后重试。");
        await delay();
      }
    }
    while (!finished && !run.stop) {
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: run.tabId },
        func: readXPage,
        args: [status.handle || "", !status.handle, bookmarkPath.source,
          status.scope || run.folder || null, state?.head || [], seen.size ? null : state?.resume ?? null],
      }).catch(() => []);
      const page = frame?.result;
      if (!page) {
        const tab = await chrome.tabs.get(run.tabId).catch(() => null);
        if (!tab) throw new Error("书签页已关闭，请重新同步。");
        if (++waiting < 5 && (tab.status === "loading" || isXBookmarks(tab.url))) {
          await delay();
          continue;
        }
        throw new Error("无法读取书签页，请在 X 书签页点开插件并允许访问后重试。");
      }
      if (page.leftPage) {
        status.leftPage = true;
        throw new Error("已离开 X 书签页，请返回书签后重试。");
      }
      if (page.error) throw new Error(page.error);
      if (page.waiting) {
        if (++waiting >= 16) throw new Error(page.waiting);
        await delay();
        continue;
      }
      waiting = 0;
      if (!status.handle) {
        await connect(page);
        await publish();
      } else {
        const before = seen.size;
        for (const item of page.bookmarks) {
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          if (head.length < 24) head.push(item.id);
          if (acknowledged.has(item.id) || rejected.has(item.id)) continue;
          if (index.signatures[item.id] === xSignature(item)) status.skipped++;
          else state.pending["post:" + item.id] = item;
        }
        status.read = seen.size;
        stalled = seen.size === before ? stalled + 1 : 0;
        idle = stalled && page.bottom && !page.loading && !page.failed ? idle + 1 : 0;
        const pending = Object.keys(state.pending).length - rejected.size;
        if (pending && (!status.count || pending >= 40 || Date.now() - lastSent >= 20000 || page.reached || run.stop)) {
          await flush();
        }
        if (before !== seen.size && !page.reached) {
          state.resume = { first: head[0], y: page.y };
          // Include unacknowledged items before advancing the resume position.
          await chrome.storage.local.set({ [stateKey]: state });
          await publish();
        }
        if (page.failed) throw new Error("X 加载失败，已保存进度，请稍后继续。");
        if (page.reached || (!seen.size && page.empty && !page.loading)) {
          finished = true;
        } else if (idle >= 16) {
          if (!seen.size) throw new Error("未读到书签，请检查登录状态或刷新 X 页面。");
          finished = true;
        } else if (stalled >= 40) {
          throw new Error("X 加载超时，已保留进度，稍后继续。");
        }
      }
      if (!finished && !run.stop) await delay();
    }
    if (state) {
      await flush();
      if (finished && !run.stop) {
        state.head = head;
        delete state.resume;
        if (!Object.keys(state.pending).length) {
          status.lastSuccess = state.lastSuccess = Date.now();
          if (!status.count) status.note = !seen.size ? "此账号暂无书签，已保留本地历史。" : "已是最新";
        }
      }
      await checkpoint();
    }
  } catch (err) {
    status.error = err.message;
  }
  if (state) {
    status.failed = Object.keys(state.pending).length;
    if (status.failed && !status.error) status.error = "部分记录未保存，下次仅重试失败项。";
  }
  if (run.stop) status.note = "已停止，可再次同步。";
  status.running = false;
  await publish();
  await chrome.storage.local.set({ xLast: status });
  return status;

  async function flush() {
    const queue = Object.values(state.pending).filter(item => !rejected.has(item.id));
    if (!queue.length) return;
    await checkpoint();
    while (queue.length) {
      const bookmarks = queue.splice(0, 100);
      const response = await fetch(BRIDGE_BASE + "/api/x-bookmarks", {
        method: "POST", redirect: "error", credentials: "omit",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schemaVersion: 1, incremental: true, browser: detectBrowserKind(), handle: status.handle, bookmarks,
        }),
        signal: AbortSignal.timeout(15000),
      }).catch(() => null);
      const result = response && await response.json().catch(() => null);
      if (!response?.ok || !result?.ok) {
        if (result?.error === "snapshot_too_large") throw new Error("本地历史已达容量上限，已保留之前的记录。");
        if (result?.error === "invalid_snapshot") throw new Error("本地历史无法读取，请先从备份恢复。");
        throw new Error("发送失败，已保存待重试记录，请检查桌面端。");
      }
      for (const item of bookmarks) {
        if (result.failedIds?.includes(item.id)) {
          rejected.add(item.id);
          continue;
        }
        if (index.signatures[item.id]) status.updated++;
        else status.added++;
        acknowledged.add(item.id);
        index.signatures[item.id] = xSignature(item);
        indexDirty = true;
        delete state.pending["post:" + item.id];
        status.count++;
      }
      index.syncedAt = result.syncedAt;
      status.total = result.bookmarkCount;
      lastSent = Date.now();
      await checkpoint();
      await publish();
    }
  }
}

async function startXSync(options) {
  if (xRun) return;
  const run = xRun = { stop: false, ...options };
  try {
    return await collectXBookmarks(run);
  } catch {
    await chrome.storage.session.set({ xSync: { running: false, error: "无法保存同步进度，请检查插件存储空间。" } });
  } finally {
    if (run.ownedTab != null) {
      const tab = await chrome.tabs.get(run.ownedTab).catch(() => null);
      if (tab && !tab.active && (isXBookmarks(tab.url) || tab.url?.startsWith("https://x.com/i/flow/login"))) {
        await chrome.tabs.remove(tab.id).catch(() => {});
      }
    }
    xRun = null;
  }
}

const xAlarm = "x-bookmarks-incremental";
async function scheduleXSync() {
  const { xAuto, xTargets } = await chrome.storage.local.get(["xAuto", "xTargets"]);
  if (xAuto === false || !xTargets?.length) await chrome.alarms.clear(xAlarm);
  else if (!await chrome.alarms.get(xAlarm)) await chrome.alarms.create(xAlarm, { periodInMinutes: 15 });
}

async function autoSyncX() {
  const { xAuto, xTargets } = await chrome.storage.local.get(["xAuto", "xTargets"]);
  if (xAuto === false || !xTargets?.length || xRun) return;
  try {
    if (!await chrome.permissions.contains({ origins: ["https://x.com/*"] })) {
      throw new Error("自动同步已暂停，请允许访问 x.com。");
    }
    const health = await xGet("/health");
    if (!health.xBookmarks) throw new Error("请更新桌面端后再同步。");
    // Only use folders linked by the currently signed-in account.
    const scopes = new Set(xTargets.map(key => key.split(":")[1]).sort((a, b) =>
      Number(b === "all") - Number(a === "all")));
    let handle;
    for (const folder of scopes) {
      if (xRun || (await chrome.storage.local.get("xAuto")).xAuto === false) return;
      if (handle && !xTargets.includes(handle + ":" + folder)) continue;
      const result = await startXSync({ auto: true, tabId: null, folder, health });
      if (result?.unlinked) continue;
      if (!result || result.error || result.note?.startsWith("已停止")) return;
      handle = result.handle;
    }
  } catch (err) {
    await chrome.storage.session.set({ xSync: { running: false, error: err.message } });
  }
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === xAlarm) void autoSyncX();
});
chrome.runtime.onStartup.addListener(scheduleXSync);
chrome.runtime.onInstalled.addListener(scheduleXSync);
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.url !== chrome.runtime.getURL("popup.html")) return;
  if (message?.type === "START_X_SYNC") {
    if (!xRun) void startXSync({ tabId: message.tabId }).finally(scheduleXSync);
    respond({ ok: true });
  } else if (message?.type === "STOP_X_SYNC") {
    if (xRun) xRun.stop = true;
    respond({ ok: true });
  } else if (message?.type === "SET_X_AUTO") {
    if (!message.enabled && xRun?.auto) xRun.stop = true;
    chrome.storage.local.set({ xAuto: !!message.enabled }).then(scheduleXSync)
      .then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  }
});
