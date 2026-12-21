import { Text, View } from "nsh";
import { titleBar } from "nsh/desktop";
import { t } from "nsh/i18n";
import {
  activePage, bridgeStatus, exportHtml, lastRefreshedAt, refreshLibrary,
  refreshStatus, results, setActivePage, setQuickOpen,
} from "../store";
import { Hint } from "../ui/Hint";
import { Button } from "../ui/Button";
import { formatRelativeTime } from "./format";

export function refreshLabel() {
  if (refreshStatus() === "refreshing") return t("actions.syncing");
  const ts = lastRefreshedAt();
  return ts ? t("status.synced", { time: formatRelativeTime(ts) }) : t("status.neverSynced");
}

export const syncLabel = refreshLabel;

export function StatusBar() {
  const library = () => activePage() === "library";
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
      <If when={!library()}>
        <View testID="sidebar-connect-accounts-btn" role="button"
          tooltip={<Hint text={bridgeStatus() === "running" ? t("status.ready") : t("status.connect")} />}
          onPress={() => setActivePage("sources")} class="rounded-lg px-2 py-1 hover:bg-card/80">
          <Text class="text-xs text-primary">{t("sidebar.connect")}</Text>
        </View>
        <Button testID="statusbar-organize-btn" size="sm" variant="ghost"
          label={t("nav.organize")} onPress={() => setActivePage("organize")} />
      </If>
      <View
        testID="open-quick-search-btn" role="button" onPress={() => setQuickOpen(true)}
        class="flex-row items-center gap-1.5 rounded-lg px-2 py-1 hover:bg-card/80"
      >
        <Text class="text-xs text-secondary-foreground">{t("actions.quickSearch")}</Text>
        <Text class="font-mono text-xs text-muted-foreground">⌥Space</Text>
      </View>
      <Button size="sm" variant="ghost" label={t("status.import")} onPress={() => setActivePage("sources")} />
      <Button size="sm" variant="ghost" label={t("actions.exportHtml")} onPress={() => void exportHtml()} />
      <View tooltip={<Hint text={t("sources.refreshHint")} />}>
        <Button testID="statusbar-refresh-btn" size="sm" variant="ghost"
          label={refreshStatus() === "refreshing" ? t("actions.syncing") : t("status.sync")}
          disabled={refreshStatus() === "refreshing"} onPress={() => void refreshLibrary({ reason: "manual" })} />
      </View>
    </View>
  );
}
