import { Scroll, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { FirstSyncBanner } from "../components/FirstSyncBanner";
import { formatRelativeTime } from "../components/format";
import { getBrowserMeta } from "../core/browsers";
import type { SourceOrigin } from "../core/types";
import {
  addSourceOpen,
  bridgePort,
  bridgeStatus,
  copyExtensionsUrl,
  discoveryErrors,
  extensionDir,
  firstSyncNotice,
  openSystemPrivacySettings,
  pickAndImportFiles,
  prepareExtensionInstall,
  removeSavedSource,
  setActivePage,
  setAddSourceOpen,
  sources,
  startSearchingFromNotice,
  syncAll,
  syncStatus,
  toggleSource,
  viewCounts,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { SourceDot } from "../ui/SourceDot";

function originBadgeLabel(origin?: SourceOrigin): string {
  if (origin === "extension") return t("sources.live");
  if (origin === "imported") return t("sources.file");
  return t("sources.local");
}

function originBadgeVariant(
  origin?: SourceOrigin,
): "accent" | "default" | "warning" {
  if (origin === "extension") return "accent";
  if (origin === "imported") return "warning";
  return "default";
}

export function SourcesPage() {
  const hasSources = () => sources().length > 0;
  const showWizard = () => !hasSources() || addSourceOpen();
  const enabledCount = () => sources().filter((s) => s.enabled).length;

  return (
    <View testID="sources-page" class="flex-1 bg-mist">
      {/* Compact Header: single add entry (when collapsed & no banner) + single refresh entry */}
      <View class="flex-row items-center justify-between gap-3 border-b border-border bg-card px-5 py-3">
        <View class="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
          <Text class="text-base font-semibold text-foreground">
            {t("nav.manageSources")}
          </Text>
          <Badge
            label={
              bridgeStatus() === "running"
                ? t("sources.readyShort", { port: bridgePort() })
                : t("sources.waitingShort")
            }
            variant={bridgeStatus() === "running" ? "accent" : "default"}
          />
        </View>
        <View class="shrink-0 flex-row items-center gap-2">
          <If when={hasSources() && addSourceOpen()}>
            <Button
              testID="sources-close-add-btn"
              size="sm"
              variant="ghost"
              label={t("sources.closeAdd")}
              onPress={() => setAddSourceOpen(false)}
            />
          </If>
          <If when={hasSources() && !addSourceOpen() && !firstSyncNotice()}>
            <Button
              testID="sources-add-source-btn"
              size="sm"
              variant="primary"
              label={t("sources.addSource")}
              onPress={() => setAddSourceOpen(true)}
            />
          </If>
          <Button
            testID="sources-sync-btn"
            size="sm"
            variant="secondary"
            label={
              syncStatus() === "syncing"
                ? t("actions.syncing")
                : t("actions.syncNow")
            }
            disabled={syncStatus() === "syncing"}
            onPress={() => {
              void syncAll();
            }}
          />
          <Button
            size="sm"
            variant="ghost"
            label={t("actions.back")}
            onPress={() => setActivePage("library")}
          />
        </View>
      </View>

      <Scroll
        testID="sources-scroll"
        class="flex-1"
        contentClass="gap-3 p-4"
      >
        <FirstSyncBanner />

        {/* Add-source wizard: shown automatically when 0 sources, otherwise tucked behind Add Source */}
        <If when={showWizard()}>
          <View
            testID="account-connect-wizard"
            class="gap-3 rounded-(--radius) border border-primary/35 bg-card p-4"
          >
            <View class="gap-1">
              <Text class="text-sm font-semibold text-foreground">
                {t("sources.guide")}
              </Text>
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("sources.guideHint")}
              </Text>
            </View>

            <View class="flex-row flex-wrap gap-2">
              <View class="min-w-44 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-2.5">
                <Text class="font-mono text-xs font-semibold text-primary">
                  {t("sources.folderStep")}
                </Text>
                <Text class="text-xs leading-5 text-muted-foreground">
                  {t("sources.folderHint")}
                </Text>
              </View>

              <View class="min-w-44 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-2.5">
                <Text class="font-mono text-xs font-semibold text-primary">
                  {t("sources.installStep")}
                </Text>
                <Text class="text-xs leading-5 text-muted-foreground">
                  {t("sources.installHint")}
                </Text>
              </View>

              <View class="min-w-44 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-2.5">
                <Text class="font-mono text-xs font-semibold text-primary">
                  {t("sources.syncStep")}
                </Text>
                <Text class="text-xs leading-5 text-muted-foreground">
                  {t("sources.syncHint")}
                </Text>
              </View>
            </View>

            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                testID="sources-install-ext-btn"
                size="sm"
                variant="primary"
                label={t("sources.openFolder")}
                onPress={() => {
                  void prepareExtensionInstall();
                }}
              />
              <Button
                testID="sources-copy-ext-url-btn"
                size="sm"
                variant="secondary"
                label={t("sources.copyUrl")}
                onPress={() => {
                  void copyExtensionsUrl();
                }}
              />
            </View>

            <If when={extensionDir()}>
              {(dir) => (
                <View
                  selectable
                  class="rounded-(--radius) border border-border bg-background px-3 py-2"
                >
                  <Text class="font-mono text-xs text-muted-foreground">
                    {t("sources.path", { path: dir() })}
                  </Text>
                </View>
              )}
            </If>

            {/* Secondary alternatives: file import & local disk access */}
            <View class="gap-1.5 border-t border-border pt-2.5">
              <View class="flex-row flex-wrap items-center gap-2">
                <Text class="text-xs text-muted-foreground">
                  {t("sources.orAlternative")}
                </Text>
                <Button
                  testID="sources-pick-file-btn"
                  size="sm"
                  variant="ghost"
                  label={t("sources.import")}
                  onPress={() => {
                    void pickAndImportFiles();
                  }}
                />
                <Button
                  testID="sources-open-privacy-btn"
                  size="sm"
                  variant="ghost"
                  label={t("sources.diskAccess")}
                  onPress={() => {
                    void openSystemPrivacySettings();
                  }}
                />
              </View>
              <Text class="text-xs text-muted-foreground">
                {t("sources.drop")}
              </Text>
            </View>
          </View>
        </If>

        {/* Subtle permission hint if local scan had EPERM */}
        <If when={discoveryErrors().length > 0}>
          <View class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border bg-card px-3.5 py-2">
            <Text class="min-w-0 flex-1 line-clamp-1 text-xs text-muted-foreground">
              {t("sources.blocked", { count: discoveryErrors().length })}
            </Text>
            <Button
              size="sm"
              variant="ghost"
              label={t("sources.openSettings")}
              onPress={() => {
                void openSystemPrivacySettings();
              }}
            />
          </View>
        </If>

        {/* Connected accounts list: primary first-screen content when 1+ sources exist */}
        <If when={hasSources()}>
          <View testID="sources-list-section" class="gap-2.5">
            <View class="flex-row items-center justify-between">
              <View class="flex-row items-center gap-2">
                <Text class="text-xs font-semibold text-primary">
                  {t("sources.connected", { count: sources().length })}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  · {t("sources.enabledSummary", { enabled: enabledCount() })}
                </Text>
              </View>
            </View>

            <View class="gap-2.5">
              <Each of={sources()}>
                {(src) => {
                  const meta = () => getBrowserMeta(src().browser);
                  const count = () => viewCounts().bySource[src().id] ?? 0;
                  const canRemove = () =>
                    src().origin === "extension" || src().origin === "imported";
                  const statusText = () => {
                    if (!src().enabled) return t("sources.disabled");
                    const ts = src().lastSyncedAt;
                    return ts
                      ? t("sources.synced", { time: formatRelativeTime(ts) })
                      : t("status.neverSynced");
                  };
                  return (
                    <View
                      testID={`source-card-${src().id}`}
                      class="overflow-hidden rounded-(--radius) border border-border bg-card"
                    >
                      <View
                        class="h-0.5 w-full"
                        classList={{
                          "bg-chrome": src().browser === "chrome",
                          "bg-edge": src().browser === "edge",
                          "bg-brave": src().browser === "brave",
                          "bg-arc": src().browser === "arc",
                          "bg-vivaldi": src().browser === "vivaldi",
                          "bg-chromium": src().browser === "chromium",
                        }}
                      />

                      <View class="gap-1.5 px-4 py-2.5">
                        <View class="flex-row items-center justify-between gap-3">
                          <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                            <SourceDot browser={src().browser} size="md" />
                            <View class="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
                              <Text class="text-sm font-semibold text-foreground">
                                {src().channel ?? meta().label} · {src().name}
                              </Text>
                              <Badge
                                label={originBadgeLabel(src().origin)}
                                variant={originBadgeVariant(src().origin)}
                              />
                              <If when={!src().enabled}>
                                <Badge
                                  label={t("sources.disabled")}
                                  variant="warning"
                                />
                              </If>
                            </View>
                          </View>

                          <View class="shrink-0 flex-row items-center gap-2.5">
                            <Text class="font-mono text-xs font-semibold text-foreground">
                              {t("status.total", { count: count() })}
                            </Text>
                            <Switch
                              testID={`source-enabled-${src().id}`}
                              checked={src().enabled}
                              onChange={() => toggleSource(src().id)}
                              trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                              thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
                            />
                            <If when={canRemove()}>
                              <Button
                                size="sm"
                                variant="ghost"
                                label={t("actions.remove")}
                                onPress={() => {
                                  void removeSavedSource(src().id);
                                }}
                              />
                            </If>
                          </View>
                        </View>

                        <View class="flex-row items-center justify-between gap-3">
                          <Text class="min-w-0 flex-1 line-clamp-1 text-xs text-muted-foreground">
                            {src().account && src().account !== src().profileDir
                              ? `${src().account} | ${src().profileDir}`
                              : src().account ?? src().profileDir}
                          </Text>
                          <Text
                            testID={`source-status-${src().id}`}
                            class="shrink-0 text-xs"
                            classList={{
                              "font-medium text-warning": !src().enabled,
                              "text-muted-foreground": src().enabled,
                            }}
                          >
                            {statusText()}
                          </Text>
                        </View>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>

            {/* Clear next-step guidance for 1 source vs multiple sources (no duplicate add/refresh buttons) */}
            <View
              testID="sources-next-step"
              class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border bg-card/70 px-3.5 py-2"
            >
              <Text class="min-w-0 flex-1 text-xs text-muted-foreground">
                {sources().length === 1
                  ? t("sources.nextSingle")
                  : t("sources.nextMulti", { count: sources().length })}
              </Text>
              <If when={!firstSyncNotice()}>
                <Button
                  testID="sources-search-btn"
                  size="sm"
                  variant="ghost"
                  label={t("sources.searchBookmarks")}
                  onPress={startSearchingFromNotice}
                />
              </If>
            </View>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
