import { t } from "nsh/i18n";
import { cleanup, effect, keymap, mount, untracked } from "nsh";
import { Application, Tray, Window } from "nsh/desktop";
import { LibraryPage } from "./src/pages/LibraryPage";
import { QuickSearch } from "./src/pages/QuickSearch";
import {
  activePage,
  cancelAiOrganize,
  ensureBridgeStarted,
  initQuickShortcut,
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
  syncAll,
  syncIntervalSec,
  teardownQuickShortcut,
  toggleQuickOpen,
  toggleStar,
} from "./src/store";

function AppRoot() {
  effect(() => {
    untracked(() => {
      void ensureBridgeStarted();
      void syncAll();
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
      requestSearchFocus();
    });
    const inLibrary = () => mainOpen() && !quickOpen() && activePage() === "library";
    const unbindNav = keymap.bind(
      {
        down: () => { if (inLibrary()) moveSelection(1); },
        up: () => { if (inLibrary()) moveSelection(-1); },
        enter: () => {
          if (!inLibrary()) return;
          const cur = selectedItem();
          if (cur) void openItem(cur.id);
        },
        "mod+d": () => {
          if (!inLibrary()) return;
          const cur = selectedItem();
          if (cur) toggleStar(cur.id);
        },
      },
      { when: "notEditing" },
    );

    // Fast 2.5s check for newly injected Google accounts from companion Chrome extension
    const injectPollTimer = setInterval(() => {
      void pollInjectedChanges();
    }, 2500);

    cleanup(() => {
      cancelAiOrganize();
      offReopen();
      offSecondInstance();
      clearInterval(injectPollTimer);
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
            void syncAll();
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
        title={t("actions.quickSearch")}
        level="floating"
        closeOnBlur
        closeOnEscape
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
