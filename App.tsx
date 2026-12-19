import { cleanup, effect, keymap, mount, untracked } from "nsh";
import { Application, GlobalShortcut, Tray, Window } from "nsh/desktop";
import { LibraryPage } from "./src/pages/LibraryPage";
import { QuickSearch } from "./src/pages/QuickSearch";
import {
  cancelAiOrganize,
  ensureBridgeStarted,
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

    // Global shortcut for Quick Search floating panel
    let shortcutRegistered = false;
    void GlobalShortcut.register("alt+space", () => {
      toggleQuickOpen();
    }).then((ok) => {
      shortcutRegistered = ok;
    });

    // Tray menu
    Tray.set({
      tooltip: "书签中枢",
      onClick: () => toggleQuickOpen(),
      menu: [
        {
          label: "打开书签中枢主窗口",
          onSelect: () => showMainWindow(),
        },
        {
          label: "快速搜索",
          shortcut: "alt+space",
          onSelect: () => setQuickOpen(true),
        },
        { type: "separator" },
        {
          label: "✦ 一键整理书签",
          onSelect: () => showMainWindow("organize"),
        },
        {
          label: "多账号一键同步",
          onSelect: () => showMainWindow("sources"),
        },
        {
          label: "立即同步",
          onSelect: () => {
            void syncAll();
          },
        },
        { type: "separator" },
        {
          label: "退出书签中枢",
          role: "quit",
          onSelect: () => Application.quit(),
        },
      ],
    });

    // In-app keyboard bindings
    const unbindSearch = keymap.bind("mod+k", () => {
      requestSearchFocus();
    });
    const unbindNav = keymap.bind(
      {
        down: () => moveSelection(1),
        up: () => moveSelection(-1),
        enter: () => {
          const cur = selectedItem();
          if (cur) void openItem(cur.id);
        },
        "mod+d": () => {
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
      if (shortcutRegistered) {
        GlobalShortcut.unregister("alt+space");
      }
      Tray.set(null);
    });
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
        title="书签中枢"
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
        title="快速搜索"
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
