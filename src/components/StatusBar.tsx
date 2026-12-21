import { Text, View } from "nsh";
import { titleBar } from "nsh/desktop";
import { t } from "nsh/i18n";
import {
  activePage, bridgeStatus, firstSyncNotice, lastRefreshedAt, openAddSourceFlow,
  openExportDialog, quickShortcutBoundDisplay,
  quickShortcutError, quickShortcutStatus, refreshLibrary, refreshStatus, results,
  setActivePage, setQuickOpen, syncSummary,
} from "../store";
import { Hint } from "../ui/Hint";
import { Button } from "../ui/Button";
import { formatRelativeTime } from "./format";

export function refreshLabel() {
  if (refreshStatus() === "refreshing") return t("actions.syncing");
  const summary = syncSummary();
  if (refreshStatus() === "partial" && summary) {
    return t("status.partialSync", {
      succeeded: summary.succeededCount,
      failed: summary.failedCount,
    });
  }
  if (refreshStatus() === "error" && summary && summary.failedCount > 0) {
    return t("status.syncFailed", { count: summary.failedCount });
  }
  const ts = lastRefreshedAt();
  return ts ? t("status.synced", { time: formatRelativeTime(ts) }) : t("status.neverSynced");
}

export const syncLabel = refreshLabel;

export function StatusBar() {
  const library = () => activePage() === "library";
  const sourcesPage = () => activePage() === "sources";
  const showConnectBtn = () => !sourcesPage() && !(library() && firstSyncNotice());
  return (
    <View
      testID="window-toolbar"
      class="flex-row items-center gap-1"
      style={{
        height: Math.max(titleBar().height, 38),
        paddingLeft: Math.max(titleBar().left + 10, 84),
        paddingRight: titleBar().right + 12,
      }}
    >
      <View desktop={{ windowDrag: true }} class="h-full min-w-0 flex-1 flex-row items-center gap-2">
        <Text class="line-clamp-1 text-xs text-muted-foreground">
          {library() ? t("status.total", { count: results().length }) : refreshLabel()}
        </Text>
      </View>
      <If when={showConnectBtn()}>
        <View testID="sidebar-connect-accounts-btn" role="button"
          tooltip={<Hint text={bridgeStatus() === "ready" ? t("status.ready") : t("status.connect")} />}
          onPress={openAddSourceFlow} class="rounded-lg px-2 py-1 hover:bg-card/80">
          <Text class="text-xs text-primary">{t("sidebar.connect")}</Text>
        </View>
      </If>
      <If when={!library()}>
        <Button testID="statusbar-organize-btn" size="sm" variant="ghost"
          label={t("nav.organize")} onPress={() => setActivePage("organize")} />
      </If>
      <View
        testID="open-quick-search-btn" role="button" onPress={() => setQuickOpen(true)}
        tooltip={
          quickShortcutError()
            ? <Hint text={quickShortcutError()!} />
            : undefined
        }
        class="flex-row items-center gap-1.5 rounded-lg px-2 py-1 hover:bg-card/80"
      >
        <Text class="text-xs text-secondary-foreground">{t("actions.quickSearch")}</Text>
        <If
          when={quickShortcutBoundDisplay()}
          else={
            <If when={quickShortcutStatus() === "conflict" || quickShortcutStatus() === "error"}>
              <Text testID="statusbar-shortcut-status" class="font-mono text-xs text-warning">
                {t("shortcut.unboundShort")}
              </Text>
            </If>
          }
        >
          {(label) => (
            <Text testID="statusbar-shortcut-kbd" class="font-mono text-xs text-muted-foreground">
              {label()}
            </Text>
          )}
        </If>
      </View>
      <Button testID="statusbar-export-html-btn" size="sm" variant="ghost" label={t("actions.exportHtml")} onPress={() => openExportDialog()} />
      <If when={!sourcesPage()}>
        <Button testID="statusbar-sync-btn" size="sm" variant="ghost"
          label={refreshStatus() === "refreshing" ? t("actions.syncing") : t("status.sync")}
          disabled={refreshStatus() === "refreshing"} onPress={() => void refreshLibrary({ reason: "manual" })} />
      </If>
    </View>
  );
}
