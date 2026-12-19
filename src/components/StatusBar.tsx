import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import {
  exportHtml,
  isDemoMode,
  lastSyncedAt,
  results,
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
        <If when={isDemoMode()}>
          <Text class="text-xs text-muted-foreground/45">|</Text>
          <Badge label={t("status.demoMode")} variant="accent" />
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
