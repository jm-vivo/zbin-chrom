const BROWSER_NAMES = {
  chrome: "Google Chrome",
  edge: "Microsoft Edge",
  brave: "Brave Browser",
  arc: "Arc",
  vivaldi: "Vivaldi",
  chromium: "Chromium",
};

const connDot = document.getElementById("connDot");
const connText = document.getElementById("connText");
const accountEmailEl = document.getElementById("accountEmail");
const browserLabelEl = document.getElementById("browserLabel");
const bookmarkCountEl = document.getElementById("bookmarkCount");
const profileInput = document.getElementById("profileInput");
const syncBtn = document.getElementById("syncBtn");
const autoSyncCheck = document.getElementById("autoSyncCheck");
const statusMsg = document.getElementById("statusMsg");
const syncedList = document.getElementById("syncedList");
const librarySummaryBox = document.getElementById("librarySummaryBox");

let isConnected = false;
let retryTimer = null;

function formatBatchTime(ts) {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return "";
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  const sec = String(d.getSeconds()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${min}:${sec}`;
}

function renderAccounts(accounts, librarySummary) {
  syncedList.textContent = "";
  if (librarySummaryBox) {
    librarySummaryBox.style.display = "none";
    librarySummaryBox.textContent = "";
  }
  if (!Array.isArray(accounts) || accounts.length === 0) {
    const empty = document.createElement("div");
    empty.className = "hint";
    empty.textContent = "尚未同步账号，点击上方按钮即可一键注入。";
    syncedList.appendChild(empty);
    return;
  }
  for (const a of accounts) {
    const row = document.createElement("div");
    row.className = "synced-item";

    const top = document.createElement("div");
    top.className = "synced-row";

    const left = document.createElement("span");
    left.className = "synced-label";
    const label = a.accountEmail || a.profileName || "默认账号";
    const b = BROWSER_NAMES[a.browser] || a.browser || "Chrome";
    left.textContent = `✓ ${label}（${b}）`;

    const rawCount =
      typeof a.rawCount === "number" ? a.rawCount : a.bookmarkCount || 0;
    const dc = a.desktopCounts;

    const right = document.createElement("span");
    right.className = "synced-counts mono";
    if (dc && typeof dc.visibleCount === "number") {
      right.textContent = `收到 ${rawCount} 条 · 可见 ${dc.visibleCount} 条`;
    } else {
      right.textContent = `收到 ${rawCount} 条 · 待桌面核算`;
    }

    top.appendChild(left);
    top.appendChild(right);
    row.appendChild(top);

    const details = document.createElement("details");
    details.className = "synced-details";
    const summaryEl = document.createElement("summary");
    summaryEl.textContent = dc
      ? dc.enabled === false
        ? "查看明细（来源已停用）"
        : "查看同批明细（合并 / 隐藏）"
      : "口径说明";
    const body = document.createElement("div");
    body.className = "synced-details-body mono";

    if (dc) {
      const line1 = document.createElement("div");
      line1.textContent = `原始 ${dc.rawCount} · 去重减少 ${dc.dedupReducedCount} · 隐藏 ${dc.hiddenCount} · 可见 ${dc.visibleCount}`;
      body.appendChild(line1);
      if (dc.enabled === false) {
        const lineDisabled = document.createElement("div");
        lineDisabled.textContent = `已停用：保留上次收到 ${dc.rawCount} 条，重新启用后恢复可见 ${dc.enabledVisibleCount} 条。`;
        body.appendChild(lineDisabled);
      }
      const batchStr = formatBatchTime(dc.batchSyncedAt || a.syncedAt);
      if (batchStr) {
        const lineBatch = document.createElement("div");
        lineBatch.textContent = `接收批次：${batchStr}`;
        body.appendChild(lineBatch);
      }
    } else {
      const linePending = document.createElement("div");
      linePending.textContent = `本批已收到原始 ${rawCount} 条，等待桌面端按相同批次完成去重与隐藏统计。`;
      body.appendChild(linePending);
      const batchStr = formatBatchTime(a.syncedAt);
      if (batchStr) {
        const lineBatch = document.createElement("div");
        lineBatch.textContent = `发送批次：${batchStr}`;
        body.appendChild(lineBatch);
      }
    }

    details.appendChild(summaryEl);
    details.appendChild(body);
    row.appendChild(details);
    syncedList.appendChild(row);
  }

  if (
    librarySummaryBox &&
    librarySummary &&
    typeof librarySummary.libraryVisibleCount === "number"
  ) {
    librarySummaryBox.style.display = "block";
    const head = document.createElement("div");
    head.className = "mono";
    const strong = document.createElement("strong");
    strong.textContent = `全库去重可见：${librarySummary.libraryVisibleCount} 条`;
    head.appendChild(strong);
    head.appendChild(
      document.createTextNode(` · 各来源可见相加：${librarySummary.sourceVisibleSum} 条`),
    );
    const note = document.createElement("div");
    if (librarySummary.crossSourceDedupReducedCount > 0) {
      note.textContent = `跨来源重合减少 ${librarySummary.crossSourceDedupReducedCount} 条（涉及 ${librarySummary.sharedVisibleItemCount} 个共享链接）。同一链接在多个来源均存在时，各来源单独计数，全库只计一次，因此来源数字不能直接相加。`;
    } else {
      note.textContent =
        "同一链接若在多个来源均存在，各来源单独计数，全库只计一次，因此各来源总数不能直接相加。";
    }
    librarySummaryBox.appendChild(head);
    librarySummaryBox.appendChild(note);
  }
}

function showMsg(kind, text) {
  statusMsg.className = `status-msg ${kind}`;
  statusMsg.textContent = text;
}

function clearMsg() {
  statusMsg.className = "status-msg";
  statusMsg.textContent = "";
}

function formatSyncTime(ts) {
  if (!ts) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return `${Math.floor(diffSec / 86400)} 天前`;
}

function scheduleReconnectPoll() {
  if (retryTimer) return;
  retryTimer = setInterval(() => {
    if (isConnected) {
      clearInterval(retryTimer);
      retryTimer = null;
      return;
    }
    refreshStatus(true);
  }, 2500);
}

function refreshStatus(silent) {
  chrome.runtime.sendMessage({ type: "GET_STATUS" }, (res) => {
    if (!res || !res.ok) {
      if (!silent) showMsg("err", "读取浏览器书签失败，请重试。");
      return;
    }

    const email = res.accountEmail || "";
    accountEmailEl.textContent = email || "当前浏览器配置（未读取到邮箱）";
    browserLabelEl.textContent = BROWSER_NAMES[res.browser] || "Google Chrome";
    const rawCount =
      typeof res.rawCount === "number" ? res.rawCount : res.bookmarkCount || 0;
    bookmarkCountEl.textContent = `原始 ${rawCount} 条`;

    if (res.prefs) {
      if (res.prefs.customLabel && !profileInput.value) {
        profileInput.value = res.prefs.customLabel;
      } else if (email && !profileInput.value) {
        profileInput.value = email.split("@")[0] || "";
      }
      autoSyncCheck.checked = res.prefs.autoSync !== false;
    }

    if (res.bridge && res.bridge.ok) {
      const wasDisconnected = !isConnected;
      isConnected = true;
      connDot.classList.add("on");
      connText.textContent = "已连接书签中枢";
      syncBtn.disabled = false;
      renderAccounts(res.bridge.accounts || [], res.bridge.librarySummary || null);
      if (wasDisconnected && silent) {
        clearMsg();
      } else if (!silent && res.prefs && res.prefs.lastSyncAt) {
        showMsg(
          "ok",
          `已同步过本账号（上次同步：${formatSyncTime(res.prefs.lastSyncAt)}），可随时再次点击一键更新。`,
        );
      }
    } else {
      isConnected = false;
      connDot.classList.remove("on");
      connText.textContent = "未检测到桌面端";
      syncBtn.disabled = true;
      showMsg("err", "请先打开桌面上的「书签中枢.app」，打开后本按钮会自动激活。");
      scheduleReconnectPoll();
    }
  });
}

syncBtn.addEventListener("click", () => {
  syncBtn.disabled = true;
  syncBtn.textContent = "正在注入书签…";
  chrome.runtime.sendMessage(
    { type: "SYNC_NOW", customLabel: profileInput.value.trim() },
    (res) => {
      syncBtn.disabled = false;
      syncBtn.textContent = "✦ 一键注入当前账号书签 →";
      if (res && res.ok) {
        const who = res.accountEmail || res.profileName;
        const sentRaw =
          typeof res.rawCount === "number" ? res.rawCount : res.bookmarkCount;
        showMsg(
          "ok",
          `✓ 已发送原始 ${sentRaw} 条链接（${who}），等待桌面端核算同批去重与可见数。`,
        );
        refreshStatus(true);
      } else {
        showMsg(
          "err",
          `注入失败：${(res && res.error) || "请确认「书签中枢.app」正在运行"}`,
        );
      }
    },
  );
});

autoSyncCheck.addEventListener("change", () => {
  chrome.runtime.sendMessage({
    type: "SET_AUTO_SYNC",
    enabled: autoSyncCheck.checked,
  });
});

refreshStatus(false);
