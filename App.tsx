import { t } from "nsh/i18n";
import { cleanup, effect, keymap, mount, untracked } from "nsh";
import { Application, Tray, Window } from "nsh/desktop";
import { refreshInstalledExtension } from "./src/core/extension-bundle";
import { tickRelativeTimeClock } from "./src/components/format";
import { LibraryPage } from "./src/pages/LibraryPage";
import { QuickSearch } from "./src/pages/QuickSearch";
import {
  activePage,
  cancelAiOrganize,
  dismissLaunchDialog,
  ensureBridgeStarted,
  initQuickShortcut,
  launchDialog,
  exportDialogOpen,
  mainOpen,
  moveSelection,
  openItem,
  openShortcutSettings,
  pollInjectedChanges,
  pollSourceChanges,
  quickOpen,
  quickShortcutRegistered,
  quickShortcutStatus,
  requestSearchFocus,
  selectedItem,
  setMainOpen,
  setQuickOpen,
  showMainWindow,
  shutdownBridge,
  refreshLibrary,
  syncIntervalSec,
  teardownQuickShortcut,
  toggleQuickOpen,
  toggleStar,
  xAssistant,
} from "./src/store";

function AppRoot() {
  effect(() => {
    untracked(() => {
      void ensureBridgeStarted();
      void refreshInstalledExtension().catch((err) => console.warn("Extension update failed", err));
      void refreshLibrary({ reason: "startup" });
    });

    // macOS Dock / Finder reopen & Windows/Linux second-instance relaunch:
    // always reopen or restore+focus the main window so clicking the app icon never shows nothing.
    const offReopen = Application.on("reopen", () => {
      showMainWindow();
    });
    const offSecondInstance = Application.on("secondInstance", () => {
      showMainWindow();
    });

    // Global shortcut for Quick Search floating panel (persisted + conflict-aware)
    void initQuickShortcut();

    // In-app keyboard bindings
    const unbindSearch = keymap.bind("mod+k", () => {
      if (launchDialog()) return;
      requestSearchFocus();
    });
    const inLibrary = () =>
      mainOpen() && !quickOpen() && activePage() === "library" && !launchDialog() && !exportDialogOpen();
    const unbindNav = keymap.bind(
      {
        down: () => { if (inLibrary()) moveSelection(1); },
        up: () => { if (inLibrary()) moveSelection(-1); },
        enter: () => {
          if (!inLibrary()) return;
          const cur = selectedItem();
          if (cur) void openItem(cur.id, undefined, { surface: "main" });
        },
        "mod+d": () => {
          if (!inLibrary()) return;
          const cur = selectedItem();
          if (cur) toggleStar(cur.id);
        },
      },
      { when: "notEditing" },
    );

    // Check browser and X account snapshots from the companion extension.
    const injectPollTimer = setInterval(() => {
      void pollInjectedChanges();
    }, 2500);

    // Lightweight 30s clock tick so relative time labels ("刚刚" -> "1 分钟前")
    // stay fresh without triggering any data refresh or list recomputation.
    const relativeTimeTimer = setInterval(() => {
      tickRelativeTimeClock();
    }, 30_000);

    cleanup(() => {
      cancelAiOrganize();
      xAssistant.stop();
      offReopen();
      offSecondInstance();
      clearInterval(injectPollTimer);
      clearInterval(relativeTimeTimer);
      shutdownBridge();
      unbindSearch();
      unbindNav();
      teardownQuickShortcut();
    });
  });

  // Tray tracks language and live global shortcut binding so menus never show a dead key.
  effect(() => {
    const activeShortcut = quickShortcutRegistered();
    const shortcutStatus = quickShortcutStatus();
    const shortcutFailed =
      shortcutStatus === "conflict" || shortcutStatus === "error";
    Tray.set({
      tooltip: t("app.name"),
      onClick: () => toggleQuickOpen(),
      menu: [
        {
          label: t("tray.open"),
          onSelect: () => showMainWindow(),
        },
        {
          label: t("actions.quickSearch"),
          shortcut: activeShortcut ?? undefined,
          onSelect: () => setQuickOpen(true),
        },
        ...(shortcutFailed
          ? [
              {
                label: t("tray.rebindShortcut"),
                onSelect: () => openShortcutSettings(),
              },
            ]
          : []),
        { type: "separator" },
        {
          label: t("tray.organize"),
          onSelect: () => showMainWindow("organize"),
        },
        {
          label: t("tray.sources"),
          onSelect: () => showMainWindow("sources"),
        },
        {
          label: t("actions.syncNow"),
          onSelect: () => {
            void refreshLibrary({ reason: "manual" });
          },
        },
        { type: "separator" },
        {
          label: t("tray.quit"),
          role: "quit",
          onSelect: () => Application.quit(),
        },
      ],
    });
    cleanup(() => Tray.set(null));
  });

  // Periodic mtime polling (default 60s)
  effect(() => {
    const ms = syncIntervalSec() * 1000;
    const timer = setInterval(() => {
      void pollSourceChanges();
    }, ms);
    cleanup(() => clearInterval(timer));
  });

  // Only intercept Escape while a launch dialog is open so normal Escape flows stay intact.
  effect(() => {
    if (!launchDialog()) return;
    const unbindEscape = keymap.bind(
      "escape",
      () => {
        dismissLaunchDialog();
      },
      { when: "always", overFocused: true },
    );
    cleanup(() => unbindEscape());
  });

  return (
    <>
      <Window
        id="main"
        title={t("app.name")}
        defaultSize={{ width: 1200, height: 760 }}
        minSize={{ width: 860, height: 520 }}
        titleBar={{ style: "hidden" }}
        backdrop="sidebar"
        activate
        restoreBounds
        open={mainOpen()}
        onOpenChange={(e) => setMainOpen(e.open)}
      >
        <LibraryPage />
      </Window>

      <Window
        id="quick"
        kind="panel"
        activate
        title={t("actions.quickSearch")}
        level="floating"
        closeOnBlur={launchDialog()?.surface !== "quick"}
        closeOnEscape={launchDialog()?.surface !== "quick"}
        defaultSize={{ width: 640, height: 420 }}
        defaultPosition="center"
        open={quickOpen()}
        onOpenChange={(e) => setQuickOpen(e.open)}
      >
        <QuickSearch />
      </Window>
    </>
  );
}

mount(AppRoot);
