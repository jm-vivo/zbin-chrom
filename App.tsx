import { t } from "nsh/i18n";
import { cleanup, effect, keymap, mount, untracked } from "nsh";
import { Application, GlobalShortcut, Tray, Window } from "nsh/desktop";
import { refreshInstalledExtension } from "./src/core/extension-bundle";
import { LibraryPage } from "./src/pages/LibraryPage";
import { QuickSearch } from "./src/pages/QuickSearch";
import {
  activePage,
  cancelAiOrganize,
  dismissLaunchDialog,
  ensureBridgeStarted,
  launchDialog,
  exportDialogOpen,
  mainOpen,
  moveSelection,
  openItem,
  pollInjectedChanges,
  pollSourceChanges,
  quickOpen,
  requestSearchFocus,
  selectedItem,
  setMainOpen,
  setQuickOpen,
  showMainWindow,
  shutdownBridge,
  syncAll,
  syncIntervalSec,
  toggleQuickOpen,
  toggleStar,
  xAssistant,
} from "./src/store";

function AppRoot() {
  effect(() => {
    untracked(() => {
      void ensureBridgeStarted();
      void refreshInstalledExtension().catch((err) => console.warn("Extension update failed", err));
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

    // Global shortcut for Quick Search floating panel
    let shortcutRegistered = false;
    void GlobalShortcut.register("alt+space", () => {
      toggleQuickOpen();
    }).then((ok) => {
      shortcutRegistered = ok;
    });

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

    cleanup(() => {
      cancelAiOrganize();
      xAssistant.stop();
      offReopen();
      offSecondInstance();
      clearInterval(injectPollTimer);
      shutdownBridge();
      unbindSearch();
      unbindNav();
      if (shortcutRegistered) {
        GlobalShortcut.unregister("alt+space");
      }
    });
  });

  // Only the tray depends on language. Keep shortcuts and sync subscriptions mounted.
  effect(() => {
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
          shortcut: "alt+space",
          onSelect: () => setQuickOpen(true),
        },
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
