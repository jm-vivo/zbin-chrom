import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import {
  bridgeStatus,
  exportHtml,
  isDemoMode,
  lastSyncedAt,
  organizePlan,
  results,
  setActivePage,
  setQuickOpen,
  syncAll,
  syncStatus,
} from "../store";
import { Badge, Kbd } from "../ui/Badge";
import { Button } from "../ui/Button";
import { formatRelativeTime } from "./format";

export function StatusBar() {
  const syncLabel = () => {
    if (syncStatus() === "syncing") return t("actions.syncing");
    const ts = lastSyncedAt();
    if (!ts) return t("status.neverSynced");
    return `上次同步 ${formatRelativeTime(ts)}`;
  };

  return (
    <View class="flex-row items-center justify-between border-t border-border bg-card px-3.5 py-1.5">
      <View class="flex-row items-center gap-2">
        <Text class="font-mono text-xs font-semibold text-foreground">
          {t("status.total", { count: results().length })}
        </Text>
        <Text class="text-xs text-muted-foreground/45">|</Text>
        <Text class="text-xs italic text-muted-foreground">{syncLabel()}</Text>
        <Text class="text-xs text-muted-foreground/45">|</Text>
        <Badge
          label={
            bridgeStatus() === "running"
              ? "● 多账号同步就绪"
              : "＋ 接入浏览器账号"
          }
          variant={bridgeStatus() === "running" ? "accent" : "default"}
          onPress={() => setActivePage("sources")}
        />
        <If when={isDemoMode()}>
          <Text class="text-xs text-muted-foreground/45">|</Text>
          <Badge label={t("status.demoMode")} variant="warning" />
        </If>
      </View>

      <View class="flex-row items-center gap-1.5">
        <View
          testID="open-quick-search-btn"
          role="button"
          onPress={() => setQuickOpen(true)}
          class="flex-row items-center gap-1.5 rounded-(--radius) border border-border bg-secondary px-2 py-1 hover:bg-accent"
        >
          <Text class="text-xs font-medium text-secondary-foreground">
            ✦ {t("actions.quickSearch")}
          </Text>
          <Kbd>⌥Space</Kbd>
        </View>
        <Button
          testID="statusbar-organize-btn"
          size="sm"
          variant="ghost"
          label={
            organizePlan().summary.totalAffectedItems > 0
              ? `✦ 一键整理 (${organizePlan().summary.totalAffectedItems})`
              : "✦ 智能整理"
          }
          onPress={() => setActivePage("organize")}
        />
        <Button
          size="sm"
          variant="ghost"
          label="＋ 接入/导入"
          onPress={() => setActivePage("sources")}
        />
        <Button
          size="sm"
          variant="ghost"
          label={t("actions.exportHtml")}
          onPress={() => {
            void exportHtml();
          }}
        />
        <Button
          size="sm"
          variant="ghost"
          label={syncStatus() === "syncing" ? t("actions.syncing") : "⟳ 同步"}
          disabled={syncStatus() === "syncing"}
          onPress={() => {
            void syncAll();
          }}
        />
      </View>
    </View>
  );
}
