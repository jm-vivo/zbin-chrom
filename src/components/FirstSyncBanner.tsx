import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import {
  dismissFirstSyncNotice,
  firstSyncNotice,
  openAddSourceFlow,
  startSearchingFromNotice,
} from "../store";
import { Button } from "../ui/Button";

export function FirstSyncBanner() {
  return (
    <If when={firstSyncNotice()}>
      {(notice) => (
        <View
          testID="first-sync-banner"
          class="flex-row flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/30 bg-accent/80 px-3 py-2"
        >
          <View class="min-w-0 flex-1 flex-row items-center gap-2">
            <Text class="text-xs text-primary">✦</Text>
            <Text class="min-w-0 shrink text-xs font-medium text-foreground">
              {t("sources.firstSync", { count: notice().addedCount })}
            </Text>
          </View>
          <View class="shrink-0 flex-row items-center gap-1.5">
            <Button
              testID="first-sync-search-btn"
              size="sm"
              variant="primary"
              label={t("sources.searchBookmarks")}
              onPress={startSearchingFromNotice}
            />
            <Button
              testID="first-sync-add-btn"
              size="sm"
              variant="secondary"
              label={t("sources.addAnother")}
              onPress={openAddSourceFlow}
            />
            <View
              testID="first-sync-dismiss-btn"
              role="button"
              accessibilityLabel={t("quick.close")}
              onPress={dismissFirstSyncNotice}
              class="h-6 w-6 items-center justify-center rounded-lg hover:bg-card/80"
            >
              <Text class="text-xs text-muted-foreground">×</Text>
            </View>
          </View>
        </View>
      )}
    </If>
  );
}
