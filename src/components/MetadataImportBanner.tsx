import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import {
  activePage,
  dismissMetadataImportReport,
  metadataImportReport,
  pickAndImportFiles,
  setActivePage,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";

/**
 * Displays the live matched vs pending count after importing a JSON organization metadata backup,
 * along with concrete next steps to reconnect browser sources or import HTML bookmarks.
 */
export function MetadataImportBanner() {
  return (
    <If when={metadataImportReport()}>
      {(report) => {
        const isPending = () => report().pendingCount > 0;
        const isEmpty = () => report().totalCount === 0;
        const title = () =>
          isEmpty()
            ? t("migration.importResultEmptyTitle")
            : isPending()
              ? t("migration.importResultTitle")
              : t("migration.importResultCompleteTitle");
        const nextStep = () =>
          isEmpty()
            ? t("migration.nextStepEmpty")
            : isPending()
              ? t("migration.nextStepPending")
              : t("migration.nextStepComplete");

        return (
          <If
            when={isPending() || isEmpty()}
            else={
              <View
                testID="metadata-import-banner"
                class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border bg-card px-3 py-1.5"
              >
                <View class="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
                  <Text class="text-xs font-semibold text-primary">
                    {title()}
                  </Text>
                  <View testID="metadata-match-counts" class="flex-row items-center gap-1.5">
                    <Badge
                      label={t("migration.matchedCount", {
                        count: report().matchedCount,
                      })}
                      variant="accent"
                    />
                  </View>
                </View>
                <Button
                  testID="metadata-dismiss-banner-btn"
                  size="sm"
                  variant="ghost"
                  label={t("migration.dismiss")}
                  onPress={() => dismissMetadataImportReport()}
                />
              </View>
            }
          >
          <View
            testID="metadata-import-banner"
            class="gap-2.5 rounded-(--radius) border p-3.5"
            classList={{
              "border-primary/45 bg-card": isPending(),
              "border-border bg-card": !isPending(),
            }}
          >
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-xs font-semibold text-primary">
                {title()}
              </Text>
              <View
                testID="metadata-match-counts"
                class="flex-row flex-wrap items-center gap-1.5"
              >
                <Badge
                  label={t("migration.matchedCount", {
                    count: report().matchedCount,
                  })}
                  variant={report().matchedCount > 0 ? "accent" : "default"}
                />
                <Badge
                  label={t("migration.pendingCount", {
                    count: report().pendingCount,
                  })}
                  variant={isPending() ? "warning" : "default"}
                />
              </View>
            </View>

            <If when={!isEmpty()}>
              <Text class="text-xs text-muted-foreground">
                {t("migration.recordBreakdown", {
                  starred: report().starredCount,
                  noted: report().notedCount,
                  tagged: report().taggedCount,
                  hidden: report().hiddenCount,
                })}
              </Text>
            </If>

            <If when={report().backupSourceCount > 0 && isPending()}>
              <Text class="text-xs text-muted-foreground">
                {t("migration.backupSourcesNote", {
                  count: report().backupSourceCount,
                })}
              </Text>
            </If>

            <Text class="text-xs leading-5 text-foreground">{nextStep()}</Text>

            <View class="flex-row flex-wrap items-center gap-2">
              <If when={isPending() && activePage() !== "sources"}>
                <Button
                  testID="metadata-reconnect-sources-btn"
                  size="sm"
                  variant="primary"
                  label={t("migration.goSources")}
                  onPress={() => setActivePage("sources")}
                />
              </If>
              <If when={isPending() || isEmpty()}>
                <Button
                  testID="metadata-import-files-btn"
                  size="sm"
                  variant={
                    isPending() && activePage() === "sources"
                      ? "primary"
                      : "secondary"
                  }
                  label={t("migration.importBookmarksBtn")}
                  onPress={() => {
                    void pickAndImportFiles();
                  }}
                />
              </If>
              <Button
                testID="metadata-dismiss-banner-btn"
                size="sm"
                variant="ghost"
                label={t("migration.dismiss")}
                onPress={() => dismissMetadataImportReport()}
              />
            </View>
          </View>
          </If>
        );
      }}
    </If>
  );
}
