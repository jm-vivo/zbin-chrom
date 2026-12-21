import { Scroll, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { formatRelativeTime } from "../components/format";
import { getBrowserMeta } from "../core/browsers";
import {
  INSTALL_BROWSER_CHOICES,
  VERIFIED_BROWSER_PATHS,
  onboardingElapsedMs,
  type InstallBrowserChoice,
  type StageState,
} from "../core/install-guide";
import type { SourceOrigin } from "../core/types";
import {
  bridgePort,
  bridgeStatus,
  browserInstallGuide,
  checkFirstBatchStatus,
  copyExtensionPath,
  copyExtensionsUrl,
  discoveryErrors,
  ensureBridgeStarted,
  extensionDir,
  installBrowser,
  installChecks,
  installProgress,
  onboardingSession,
  openExtensionFolder,
  openSystemPrivacySettings,
  pickAndImportFiles,
  prepareExtensionInstall,
  removeSavedSource,
  setActivePage,
  setInstallBrowser,
  sources,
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

function stageSymbol(state: StageState): string {
  if (state === "done") return "✓";
  if (state === "failed") return "✕";
  if (state === "warning") return "!";
  if (state === "active") return "●";
  return "○";
}

function stageBadgeVariant(
  state: StageState,
): "accent" | "default" | "warning" | "destructive" {
  if (state === "done" || state === "active") return "accent";
  if (state === "failed") return "destructive";
  if (state === "warning") return "warning";
  return "default";
}

function stageStateLabel(state: StageState): string {
  if (state === "done") return t("sources.stageDone");
  if (state === "active") return t("sources.stageActive");
  if (state === "warning") return t("sources.stageWarning");
  if (state === "failed") return t("sources.stageFailed");
  return t("sources.stagePending");
}

function browserChoiceLabel(choice: InstallBrowserChoice): string {
  if (choice === "chrome") return "Chrome";
  if (choice === "edge") return "Edge";
  return t("sources.browserOther");
}

function formatDurationText(ms: number): string {
  const totalSec = Math.max(1, Math.round(ms / 1000));
  if (totalSec < 60) {
    return t("sources.elapsedSeconds", { sec: totalSec });
  }
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return t("sources.elapsedMinutes", { min, sec });
}

function firstBatchReasonText(): string {
  const reason = installProgress().firstBatchReason;
  if (reason === "zero_bookmarks") return t("sources.firstBatchZero");
  if (reason === "connected_no_inject") return t("sources.firstBatchConnectedNoData");
  return t("sources.firstBatchNoConn");
}

export function SourcesPage() {
  const guide = () => browserInstallGuide();
  const progress = () => installProgress();
  const checks = () => installChecks();
  const session = () => onboardingSession();
  const elapsed = () => onboardingElapsedMs(session(), Date.now());
  const verifiedUrl = () => {
    const g = guide();
    return g.verified ? g.extensionsUrl : null;
  };
  const showCopyError = () => checks().copyUrl.status === "failed";
  const showOpenError = () => checks().openFolder.status === "failed";
  const showPrepareError = () => checks().prepareFolder.status === "failed";
  const showBridgeError = () =>
    checks().bridge.status === "failed" && bridgeStatus() !== "running";
  const showFirstBatchError = () => progress().firstBatchMissing;
  const showMetrics = () =>
    session().startedAt !== null ||
    session().completedAt !== null ||
    session().stuckPoints.length > 0;

  return (
    <View testID="sources-page" class="flex-1 bg-mist">
      {/* Header */}
      <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-5 py-4">
        <View class="min-w-0 flex-1 gap-1">
          <View class="flex-row flex-wrap items-center gap-2.5">
            <Text class="text-lg font-semibold text-foreground">
              {t("sources.heading", { section: t("nav.manageSources") })}
            </Text>
            <Badge
              label={
                bridgeStatus() === "running"
                  ? t("sources.ready", { port: bridgePort() })
                  : t("sources.waiting")
              }
              variant={bridgeStatus() === "running" ? "accent" : "default"}
            />
          </View>
          <Text class="text-xs text-muted-foreground">
            {t("sources.description")}
          </Text>
        </View>
        <View class="flex-row items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            label={
              syncStatus() === "syncing"
                ? t("actions.syncing")
                : `${t("actions.syncNow")} →`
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

      <Scroll class="flex-1" contentClass="gap-4 p-5">
        {/* Hero Card: Browser-aware guided install with per-step verification */}
        <View
          testID="account-connect-wizard"
          class="gap-3.5 rounded-(--radius) border border-primary/40 bg-card p-4"
        >
          <View class="flex-row flex-wrap items-start justify-between gap-2">
            <View class="min-w-0 flex-1 gap-1">
              <Text class="text-xs font-semibold text-primary">
                {t("sources.guide")}
              </Text>
              <View class="h-px w-6 bg-primary/55" />
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("sources.guideHint")}
              </Text>
            </View>
            <If when={progress().hasTrialImport}>
              <Badge label={t("sources.trialImported")} variant="accent" />
            </If>
          </View>

          {/* 3-Stage Progress Indicator */}
          <View
            testID="install-progress-bar"
            class="flex-row flex-wrap gap-2"
          >
            <Each of={progress().stages}>
              {(stage, idx) => (
                <View
                  testID={`install-stage-${stage().id}`}
                  class="min-w-44 flex-1 gap-1.5 rounded-(--radius) border bg-background px-3 py-2.5"
                  classList={{
                    "border-primary/45":
                      stage().state === "done" || stage().state === "active",
                    "border-warning/50": stage().state === "warning",
                    "border-destructive/50": stage().state === "failed",
                    "border-border": stage().state === "pending",
                  }}
                >
                  <View class="flex-row items-center justify-between gap-2">
                    <Text
                      class="font-mono text-xs font-semibold"
                      classList={{
                        "text-success": stage().state === "done",
                        "text-primary": stage().state === "active",
                        "text-warning": stage().state === "warning",
                        "text-destructive": stage().state === "failed",
                        "text-muted-foreground": stage().state === "pending",
                      }}
                    >
                      {`${idx() + 1}. ${stageSymbol(stage().state)}`}
                    </Text>
                    <Badge
                      label={stageStateLabel(stage().state)}
                      variant={stageBadgeVariant(stage().state)}
                    />
                  </View>
                  <Text class="text-xs font-medium text-foreground">
                    {stage().id === "prepare"
                      ? t("sources.stagePrepare")
                      : stage().id === "connect"
                        ? t("sources.stageConnect")
                        : t("sources.stageFirstBatch")}
                  </Text>
                </View>
              )}
            </Each>
          </View>

          {/* Step 0: Select Browser */}
          <View class="gap-2 rounded-(--radius) border border-border bg-background p-3">
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-xs font-semibold text-foreground">
                {t("sources.selectBrowser")}
              </Text>
              <View
                testID="install-browser-picker"
                class="flex-row flex-wrap items-center gap-1.5"
              >
                <Each of={INSTALL_BROWSER_CHOICES}>
                  {(choice) => (
                    <Button
                      testID={`install-browser-${choice()}`}
                      size="sm"
                      variant={
                        installBrowser() === choice() ? "primary" : "secondary"
                      }
                      label={browserChoiceLabel(choice())}
                      onPress={() => setInstallBrowser(choice())}
                    />
                  )}
                </Each>
              </View>
            </View>

            {/* Verified Browser Instructions (Chrome / Edge) */}
            <If
              when={guide().verified}
              else={
                <View
                  testID="install-unverified-notice"
                  class="gap-2.5 rounded-(--radius) border border-warning/40 bg-warning/10 p-3"
                >
                  <Text class="text-xs font-semibold text-warning">
                    {t("sources.unverifiedTitle")}
                  </Text>
                  <Text class="text-xs leading-5 text-foreground">
                    {t("sources.unverifiedHint")}
                  </Text>
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Text class="text-xs text-muted-foreground">
                      {t("sources.verifiedOnlyLabel")}
                    </Text>
                    <Each of={VERIFIED_BROWSER_PATHS}>
                      {(item) => (
                        <Button
                          testID={`switch-verified-${item().id}`}
                          size="sm"
                          variant="secondary"
                          label={`${item().shortName}: ${item().extensionsUrl}`}
                          onPress={() => setInstallBrowser(item().id)}
                        />
                      )}
                    </Each>
                  </View>
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Button
                      testID="sources-unverified-import-btn"
                      size="sm"
                      variant="primary"
                      label={t("sources.importTrial")}
                      onPress={() => {
                        void pickAndImportFiles();
                      }}
                    />
                  </View>
                </View>
              }
            >
              <View class="gap-2.5">
                <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border bg-card px-3 py-2">
                  <View class="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
                    <Badge label={t("sources.verifiedBadge")} variant="accent" />
                    <View selectable>
                      <Text
                        testID="install-target-url"
                        class="font-mono text-xs font-semibold text-primary"
                      >
                        {verifiedUrl() ?? ""}
                      </Text>
                    </View>
                  </View>
                  <Button
                    testID="sources-copy-ext-url-btn"
                    size="sm"
                    variant="secondary"
                    label={t("sources.copyUrlShort")}
                    onPress={() => {
                      void copyExtensionsUrl();
                    }}
                  />
                </View>

                <View class="flex-row flex-wrap gap-2.5">
                  <View class="min-w-44 flex-1 gap-1 rounded-(--radius) border border-border bg-card p-2.5">
                    <Text class="font-mono text-xs font-semibold text-primary">
                      {t("sources.folderStep")}
                    </Text>
                    <Text class="text-xs leading-5 text-muted-foreground">
                      {t("sources.folderHint")}
                    </Text>
                  </View>

                  <View class="min-w-44 flex-1 gap-1 rounded-(--radius) border border-border bg-card p-2.5">
                    <Text class="font-mono text-xs font-semibold text-primary">
                      {t("sources.installStep")}
                    </Text>
                    <Text class="text-xs leading-5 text-muted-foreground">
                      {installBrowser() === "edge"
                        ? t("sources.installHintEdge", {
                            url: "edge://extensions",
                          })
                        : t("sources.installHintChrome", {
                            url: "chrome://extensions",
                          })}
                    </Text>
                  </View>

                  <View class="min-w-44 flex-1 gap-1 rounded-(--radius) border border-border bg-card p-2.5">
                    <Text class="font-mono text-xs font-semibold text-primary">
                      {t("sources.syncStep")}
                    </Text>
                    <Text class="text-xs leading-5 text-muted-foreground">
                      {t("sources.syncHint")}
                    </Text>
                  </View>
                </View>
              </View>
            </If>
          </View>

          {/* Action Buttons */}
          <View class="flex-row flex-wrap items-center gap-2 pt-0.5">
            <If when={guide().verified}>
              <Button
                testID="sources-install-ext-btn"
                size="sm"
                variant="primary"
                label={t("sources.openFolderFor", {
                  browser: guide().verified ? guide().id === "edge" ? "Edge" : "Chrome" : "",
                })}
                onPress={() => {
                  void prepareExtensionInstall();
                }}
              />
            </If>
            <If when={Boolean(extensionDir())}>
              <Button
                testID="sources-open-folder-btn"
                size="sm"
                variant="secondary"
                label={t("sources.reopenFolder")}
                onPress={() => {
                  void openExtensionFolder();
                }}
              />
            </If>
            <Button
              testID="sources-pick-file-btn"
              size="sm"
              variant={guide().verified ? "secondary" : "primary"}
              label={t("sources.importTrial")}
              onPress={() => {
                void pickAndImportFiles();
              }}
            />
            <Button
              testID="sources-check-batch-btn"
              size="sm"
              variant="secondary"
              label={t("sources.checkFirstBatch")}
              onPress={() => {
                void checkFirstBatchStatus();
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

          {/* Real Step Error & Recovery Banners */}
          <If when={showBridgeError()}>
            <View
              testID="install-error-bridge"
              class="gap-2 rounded-(--radius) border border-destructive/40 bg-destructive/10 p-3"
            >
              <Text class="text-xs font-semibold text-destructive">
                {t("sources.errBridgeTitle")}
              </Text>
              <Text class="text-xs leading-5 text-foreground">
                {t("sources.errBridgeHint", { port: bridgePort() })}
              </Text>
              <View class="flex-row flex-wrap items-center gap-2">
                <Button
                  testID="retry-bridge-btn"
                  size="sm"
                  variant="secondary"
                  label={t("sources.retryBridge")}
                  onPress={() => {
                    void ensureBridgeStarted();
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  label={t("sources.importTrial")}
                  onPress={() => {
                    void pickAndImportFiles();
                  }}
                />
              </View>
            </View>
          </If>

          <If when={showPrepareError()}>
            <View
              testID="install-error-prepare"
              class="gap-2 rounded-(--radius) border border-destructive/40 bg-destructive/10 p-3"
            >
              <Text class="text-xs font-semibold text-destructive">
                {t("sources.errPrepareTitle")}
              </Text>
              <Text class="text-xs leading-5 text-foreground">
                {checks().prepareFolder.code === "no_data_dir"
                  ? t("toast.noFolder")
                  : t("sources.errPrepareHint")}
              </Text>
              <If when={Boolean(checks().prepareFolder.detail)}>
                <Text class="font-mono text-xs text-muted-foreground">
                  {checks().prepareFolder.detail ?? ""}
                </Text>
              </If>
              <View class="flex-row flex-wrap items-center gap-2">
                <Button
                  testID="retry-prepare-btn"
                  size="sm"
                  variant="secondary"
                  label={t("sources.retryPrepare")}
                  onPress={() => {
                    void prepareExtensionInstall();
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  label={t("sources.importTrial")}
                  onPress={() => {
                    void pickAndImportFiles();
                  }}
                />
              </View>
            </View>
          </If>

          <If when={showCopyError()}>
            <View
              testID="install-error-copy-url"
              class="gap-2 rounded-(--radius) border border-warning/40 bg-warning/10 p-3"
            >
              <Text class="text-xs font-semibold text-warning">
                {t("sources.errCopyTitle")}
              </Text>
              <Text class="text-xs leading-5 text-foreground">
                {t("sources.errCopyHint", {
                  url: verifiedUrl() ?? "chrome://extensions",
                })}
              </Text>
              <View class="flex-row flex-wrap items-center gap-2">
                <Button
                  testID="retry-copy-url-btn"
                  size="sm"
                  variant="secondary"
                  label={t("sources.retryCopy")}
                  onPress={() => {
                    void copyExtensionsUrl();
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  label={t("sources.importTrial")}
                  onPress={() => {
                    void pickAndImportFiles();
                  }}
                />
              </View>
            </View>
          </If>

          <If when={showOpenError()}>
            <View
              testID="install-error-open-folder"
              class="gap-2 rounded-(--radius) border border-warning/40 bg-warning/10 p-3"
            >
              <Text class="text-xs font-semibold text-warning">
                {t("sources.errOpenTitle")}
              </Text>
              <Text class="text-xs leading-5 text-foreground">
                {t("sources.errOpenHint")}
              </Text>
              <View class="flex-row flex-wrap items-center gap-2">
                <Button
                  testID="retry-open-folder-btn"
                  size="sm"
                  variant="secondary"
                  label={t("sources.retryOpen")}
                  onPress={() => {
                    void openExtensionFolder();
                  }}
                />
                <Button
                  testID="copy-ext-path-btn"
                  size="sm"
                  variant="secondary"
                  label={t("sources.copyPath")}
                  onPress={() => {
                    void copyExtensionPath();
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  label={t("sources.importTrial")}
                  onPress={() => {
                    void pickAndImportFiles();
                  }}
                />
              </View>
            </View>
          </If>

          <If when={showFirstBatchError()}>
            <View
              testID="install-error-first-batch"
              class="gap-2 rounded-(--radius) border border-warning/40 bg-warning/10 p-3"
            >
              <Text class="text-xs font-semibold text-warning">
                {t("sources.errFirstBatchTitle")}
              </Text>
              <Text class="text-xs leading-5 text-foreground">
                {firstBatchReasonText()}
              </Text>
              <View class="flex-row flex-wrap items-center gap-2">
                <Button
                  testID="retry-first-batch-btn"
                  size="sm"
                  variant="secondary"
                  label={t("sources.retryCheckBatch")}
                  onPress={() => {
                    void checkFirstBatchStatus();
                  }}
                />
                <Button
                  testID="fallback-import-first-batch-btn"
                  size="sm"
                  variant="primary"
                  label={t("sources.importTrial")}
                  onPress={() => {
                    void pickAndImportFiles();
                  }}
                />
              </View>
            </View>
          </If>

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

          {/* Onboarding Elapsed Time & Stuck-point Tracker */}
          <If when={showMetrics()}>
            <View
              testID="onboarding-metrics-bar"
              class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border bg-background px-3 py-2"
            >
              <Text class="text-xs text-muted-foreground">
                {session().completedAt !== null
                  ? t("sources.metricsCompleted", {
                      duration: formatDurationText(elapsed() ?? 0),
                      method:
                        session().completionMethod === "extension"
                          ? t("sources.methodExtension")
                          : t("sources.methodImport"),
                    })
                  : t("sources.metricsInProgress", {
                      duration: formatDurationText(elapsed() ?? 0),
                    })}
              </Text>
              <Text class="font-mono text-xs text-muted-foreground">
                {t("sources.metricsStuckCount", {
                  count: session().stuckPoints.length,
                })}
              </Text>
            </View>
          </If>

          <Text class="text-xs text-muted-foreground">
            {t("sources.drop")}
          </Text>
        </View>

        {/* Subtle permission hint if local scan had EPERM */}
        <If when={discoveryErrors().length > 0}>
          <View class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border bg-card px-4 py-2.5">
            <Text class="flex-1 text-xs text-muted-foreground">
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

        {/* Connected sources list */}
        <View class="gap-2.5">
          <View class="flex-row items-center justify-between">
            <View class="gap-1">
              <Text class="text-xs font-semibold text-primary">
                {t("sources.connected", { count: sources().length })}
              </Text>
              <View class="h-px w-5 bg-primary/45" />
            </View>
          </View>

          <If
            when={sources().length > 0}
            else={
              <View class="items-center justify-center gap-2 rounded-(--radius) border border-border bg-card p-8">
                <Text class="text-base text-primary/55">✦</Text>
                <Text class="text-sm font-medium text-foreground">
                  {t("sources.empty")}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {t("sources.emptyHint")}
                </Text>
              </View>
            }
          >
            <View class="gap-3">
              <Each of={sources()}>
                {(src) => {
                  const meta = () => getBrowserMeta(src().browser);
                  const count = () => viewCounts().bySource[src().id] ?? 0;
                  const canRemove = () =>
                    src().origin === "extension" || src().origin === "imported";
                  return (
                    <View class="overflow-hidden rounded-(--radius) border border-border bg-card">
                      {/* Archival pigment top accent line */}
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

                      <View class="gap-2.5 p-4">
                        <View class="flex-row items-center justify-between gap-3">
                          <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                            <SourceDot browser={src().browser} size="md" />
                            <View class="min-w-0 flex-1 gap-1">
                              <View class="flex-row flex-wrap items-center gap-2">
                                <Text class="text-sm font-semibold text-foreground">
                                  {src().channel ?? meta().label} · {src().name}
                                </Text>
                                <Badge
                                  label={originBadgeLabel(src().origin)}
                                  variant={originBadgeVariant(src().origin)}
                                />
                              </View>
                              <Text class="line-clamp-1 text-xs text-muted-foreground">
                                {src().account
                                  ? `${src().account} | ${src().profileDir}`
                                  : src().profileDir}
                              </Text>
                            </View>
                          </View>

                          <View class="flex-row items-center gap-3">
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

                        <View class="flex-row items-center justify-between gap-2 border-t border-border pt-2">
                          <Text class="line-clamp-1 flex-1 font-mono text-xs text-muted-foreground">
                            {src().bookmarksPath}
                          </Text>
                          <Text class="shrink-0 text-xs text-muted-foreground">
                            {src().lastSyncedAt
                              ? t("sources.synced", {
                                  time: formatRelativeTime(src().lastSyncedAt!),
                                })
                              : t("status.neverSynced")}
                          </Text>
                        </View>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
