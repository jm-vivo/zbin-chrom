import { computed, Scroll, signal, Text, View } from "nsh";
import { Dialog, Input, Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { FirstSyncBanner } from "../components/FirstSyncBanner";
import { formatBatchTimestamp, formatRelativeTime } from "../components/format";
import {
  formatShortProfileId,
  type LegacyMatchReason,
} from "../core/account-bridge";
import { ImportReportSection } from "../components/ImportConflictModal";
import { MetadataImportBanner } from "../components/MetadataImportBanner";
import { getBrowserMeta } from "../core/browsers";
import {
  INSTALL_BROWSER_CHOICES,
  VERIFIED_BROWSER_PATHS,
  onboardingElapsedMs,
  type InstallBrowserChoice,
  type StageState,
} from "../core/install-guide";
import { describeSourceStatus, type DescribedSourceStatus } from "../core/source-sync";
import {
  buildSourceDisplayMap,
  type SourceDisplayInfo,
} from "../core/source-display";
import type { Source, SourceOrigin } from "../core/types";
import { launchCapability } from "../core/launcher";
import {
  addSourceOpen,
  bridgeDiagnostics,
  bridgePort,
  bridgeStatus,
  browserInstallGuide,
  checkFirstBatchStatus,
  copyExtensionPath,
  copyExtensionsUrl,
  countSummary,
  disconnectSavedSource,
  disconnectedSources,
  discoveryErrors,
  ensureBridgeStarted,
  extensionCompatibility,
  extensionDir,
  extensionDiskVersion,
  extensionLoadedVersion,
  firstSyncNotice,
  hasConnectedExtension,
  installBrowser,
  installChecks,
  installProgress,
  isExtensionSourceOutdated,
  isRetryingSource,
  lastRefreshedAt,
  onboardingSession,
  openExtensionFolder,
  openSystemPrivacySettings,
  openX,
  pendingMigrations,
  pickAndImportFiles,
  pickAndUpdateImportedSource,
  prepareExtensionInstall,
  reconnectDisconnectedSource,
  refreshLibrary,
  refreshStatus,
  removeSavedSource,
  resolveLegacyMigration,
  retrySource,
  setActivePage,
  setActiveView,
  setAddSourceOpen,
  setInstallBrowser,
  setSourceAlias,
  setSourceEnabled,
  setSourceFilter,
  sourceAliases,
  sourceCountBreakdown,
  sourceRawBookmarkCount,
  sourceToggleError,
  sources,
  startSearchingFromNotice,
  syncSummary,
  viewCounts,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { SourceDot } from "../ui/SourceDot";

function sourceTimestampLabel(src: Source): string {
  if (src.origin === "imported") {
    const ts = src.importedAt ?? src.lastSyncedAt;
    return ts
      ? t("sources.imported", { time: formatRelativeTime(ts) })
      : t("sources.neverImported");
  }
  if (src.origin === "extension" || src.origin === "x") {
    const ts = src.receivedAt ?? src.syncedAt ?? src.lastSyncedAt;
    return ts
      ? t("sources.synced", { time: formatRelativeTime(ts) })
      : t("sources.neverReceived");
  }
  const ts = src.lastReadAt ?? src.lastSyncedAt;
  return ts
    ? t("sources.readAt", { time: formatRelativeTime(ts) })
    : t("sources.neverRead");
}

function sourceOriginHint(origin?: SourceOrigin): string {
  if (origin === "extension") return t("sources.extensionManualHint");
  if (origin === "imported") return t("sources.fileStaticHint");
  return t("sources.localReadOnlyHint");
}

function originTextClean(origin?: SourceOrigin): string {
  return originBadgeLabel(origin).replace(/^✦\s*/, "");
}

function originBadgeLabel(origin?: SourceOrigin): string {
  if (origin === "x") return t("x.nav");
  if (origin === "extension") return t("sources.live");
  if (origin === "imported") return t("sources.file");
  return t("sources.local");
}

function originBadgeVariant(
  origin?: SourceOrigin,
): "accent" | "default" | "warning" {
  if (origin === "extension" || origin === "x") return "accent";
  if (origin === "imported") return "warning";
  return "default";
}

function migrationReasonText(reason: LegacyMatchReason): string {
  switch (reason) {
    case "multiple_account_id":
      return t("sources.migrationReasonMultipleId");
    case "multiple_account_email":
      return t("sources.migrationReasonMultipleEmail");
    case "account_id_conflict":
      return t("sources.migrationReasonAccountConflict");
    case "existing_profile_account_match":
      return t("sources.migrationReasonExistingProfile");
    case "legacy_label_ambiguous":
    default:
      return t("sources.migrationReasonLegacyLabel");
  }
}

function sourceSubtitle(src: Source): string {
  if (src.origin === "extension") {
    const shortId = formatShortProfileId(src.profileId);
    if (shortId) {
      const idTag = t("sources.profileIdTag", { id: shortId });
      return src.account ? `${src.account} · ${idTag}` : `${t("sources.noEmail")} · ${idTag}`;
    }
    return src.account
      ? `${src.account} · ${t("sources.legacyHint")}`
      : `${src.profileDir} · ${t("sources.legacyHint")}`;
  }
  return src.account ? `${src.account} | ${src.profileDir}` : src.profileDir;
}

function launchCapabilityBadgeLabel(
  cap: ReturnType<typeof launchCapability>,
): string {
  if (cap === "profile") return t("sources.capProfile");
  if (cap === "browser") return t("sources.capBrowser");
  return t("sources.capDefault");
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

function bridgeBadgeLabel(status: ReturnType<typeof bridgeStatus>): string {
  if (status === "ready") return t("sources.ready");
  if (status === "starting") return t("sources.starting");
  if (status === "unavailable") return t("sources.unavailable");
  return t("sources.waiting");
}

function bridgeBadgeVariant(
  status: ReturnType<typeof bridgeStatus>,
): "accent" | "default" | "warning" {
  if (status === "ready") return "accent";
  if (status === "unavailable") return "warning";
  return "default";
}

function bridgeReasonLabel(reason?: string): string {
  if (!reason) return t("sources.diagNoError");
  if (reason === "port_occupied" || reason === "unexpected_service") {
    return t("sources.diagPortOccupied");
  }
  if (reason === "startup_timeout" || reason === "health_timeout") {
    return t("sources.diagTimeout");
  }
  if (reason === "missing_data_dir" || reason === "no_data_dir") {
    return t("sources.diagNoDataDir");
  }
  return reason;
}

function sourceTimeLabel(info: DescribedSourceStatus): string {
  if (!info.lastSuccessAt) {
    return info.origin === "extension"
      ? t("sources.neverReceived")
      : t("status.neverSynced");
  }
  const time = formatRelativeTime(info.lastSuccessAt);
  if (info.retainingSnapshot) {
    if (info.origin === "extension") return t("sources.retainedReceived", { time });
    if (info.origin === "imported") return t("sources.retainedImported", { time });
    return t("sources.retainedRead", { time });
  }
  if (info.origin === "extension") return t("sources.lastReceived", { time });
  if (info.origin === "imported") return t("sources.importedAt", { time });
  return t("sources.lastRead", { time });
}

export function SourcesPage() {
  const showDiagnostics = signal(false);
  const expandedMap = signal<Record<string, boolean>>({});
  const editingAliasId = signal<string | null>(null);
  const aliasDraft = signal("");
  const displayMap = computed(() =>
    buildSourceDisplayMap(sources(), sourceAliases(), {
      originLabel: originTextClean,
      noEmailLabel: t("sources.noEmail"),
      accountIndexLabel: (index) => t("sources.accountIndex", { index }),
      unnamedLabel: t("sources.unnamed"),
    }),
  );
  const beginEditAlias = (id: string, info: SourceDisplayInfo) => {
    editingAliasId.set(id);
    aliasDraft.set(info.hasCustomAlias ? info.displayName : "");
  };
  const cancelEditAlias = () => {
    editingAliasId.set(null);
    aliasDraft.set("");
  };
  const submitAlias = (id: string) => {
    setSourceAlias(id, aliasDraft());
    cancelEditAlias();
  };
  const resetAlias = (id: string) => {
    setSourceAlias(id, "");
    cancelEditAlias();
  };
  const pendingSourceId = signal<string | null>(null);
  const busyAction = signal(false);
  const dialogError = signal<string | null>(null);
  const pendingSource = (): Source | undefined => {
    const id = pendingSourceId();
    if (!id) return undefined;
    return sources().find((s) => s.id === id);
  };
  const closeDialog = () => {
    pendingSourceId.set(null);
    dialogError.set(null);
  };
  const runDialogAction = async (
    action: "hide" | "removeCopy" | "disconnect",
  ) => {
    const src = pendingSource();
    if (!src || busyAction()) return;
    if (action === "hide") {
      if (src.enabled) {
        await setSourceEnabled(src.id, false);
      }
      closeDialog();
      return;
    }
    busyAction.set(true);
    dialogError.set(null);
    try {
      const ok =
        action === "disconnect"
          ? await disconnectSavedSource(src.id)
          : await removeSavedSource(src.id);
      if (ok) {
        closeDialog();
      } else {
        const label = src.account ?? src.name;
        dialogError.set(
          action === "disconnect"
            ? t("toast.disconnectFailed", { source: label })
            : t("toast.removeFailed", { source: label }),
        );
      }
    } finally {
      busyAction.set(false);
    }
  };
  const summary = () => countSummary();
  const isExpanded = (id: string) => Boolean(expandedMap()[id]);
  const toggleExpanded = (id: string) => {
    expandedMap.update((prev) => ({ ...prev, [id]: !prev[id] }));
  };
  const hasSources = () => sources().length > 0;
  const showWizard = () => !hasSources() || addSourceOpen();
  const enabledCount = () => sources().filter((s) => s.enabled).length;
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
    checks().bridge.status === "failed" && bridgeStatus() !== "ready";
  const showFirstBatchError = () => progress().firstBatchMissing;
  const showMetrics = () =>
    session().startedAt !== null ||
    session().completedAt !== null ||
    session().stuckPoints.length > 0;

  return (
    <View testID="sources-page" class="flex-1 bg-mist">
      {/* Compact Header: single add entry (when collapsed & no banner) + single refresh entry */}
      <View class="flex-row items-center justify-between gap-2 border-b border-border bg-card px-4 py-2">
        <View class="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
          <Text class="text-base font-semibold text-foreground">
            {t("nav.manageSources")}
          </Text>
          <Badge
            label={bridgeBadgeLabel(bridgeStatus())}
            variant={bridgeBadgeVariant(bridgeStatus())}
          />
        </View>
        <View class="shrink-0 flex-row items-center gap-2">
          <Button
            testID="bridge-diagnostics-toggle"
            size="sm"
            variant="ghost"
            label={
              showDiagnostics()
                ? t("sources.hideDiagnostics")
                : t("sources.showDiagnostics")
            }
            onPress={() => showDiagnostics.update((v) => !v)}
          />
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
              refreshStatus() === "refreshing"
                ? t("actions.syncing")
                : t("actions.syncNow")
            }
            disabled={refreshStatus() === "refreshing"}
            onPress={() => {
              void refreshLibrary({ reason: "manual" });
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
        contentClass="gap-2 px-3 py-2"
      >
        <FirstSyncBanner />
        <MetadataImportBanner />
        <If when={showDiagnostics()}>
          <View
            testID="bridge-diagnostics-panel"
            class="gap-1.5 rounded-(--radius) border border-border bg-card px-4 py-3"
          >
            <Text class="text-xs font-semibold text-foreground">
              {t("sources.diagTitle")}
            </Text>
            <Text class="font-mono text-xs text-muted-foreground">
              {t("sources.diagStatus", { status: bridgeBadgeLabel(bridgeStatus()) })}
            </Text>
            <Text class="font-mono text-xs text-muted-foreground">
              {t("sources.diagEndpoint", {
                endpoint: bridgeDiagnostics().endpoint,
                port: bridgeDiagnostics().port,
              })}
            </Text>
            <If when={bridgeDiagnostics().checkedAt}>
              {(ts) => (
                <Text class="font-mono text-xs text-muted-foreground">
                  {t("sources.diagCheckedAt", {
                    time: formatRelativeTime(ts()),
                  })}
                </Text>
              )}
            </If>
            <If when={bridgeDiagnostics().reason}>
              {(reason) => (
                <Text class="text-xs text-warning">
                  {t("sources.diagReason", { reason: bridgeReasonLabel(reason()) })}
                </Text>
              )}
            </If>
          </View>
        </If>
        <If when={syncSummary() && syncSummary()!.failedCount > 0}>
          <View
            testID="sources-sync-summary"
            class="gap-1 rounded-(--radius) border border-warning/40 bg-warning/10 px-4 py-2.5"
          >
            <Text class="text-xs font-semibold text-warning">
              {t("sources.summaryPartial", {
                succeeded: syncSummary()!.succeededCount,
                failed: syncSummary()!.failedCount,
              })}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {t("sources.retainedHint")}
            </Text>
            <If when={syncSummary()!.unmappedErrors.length > 0}>
              <Text class="font-mono text-xs text-warning">
                {syncSummary()!.unmappedErrors.map((e) => e.message).join(" · ")}
              </Text>
            </If>
          </View>
        </If>

        {/* Add-source wizard: shown automatically when 0 sources, otherwise tucked behind Add Source */}
        <If when={showWizard()}>
          <View
            testID="account-connect-wizard"
            class="gap-3.5 rounded-(--radius) border border-primary/35 bg-card p-4"
          >
            <View class="flex-row flex-wrap items-start justify-between gap-2">
              <View class="min-w-0 flex-1 gap-1">
                <Text class="text-sm font-semibold text-foreground">
                  {t("sources.guide")}
                </Text>
                <Text class="text-xs leading-5 text-muted-foreground">
                  {t("sources.guideHint")}
                </Text>
              </View>
              <If when={progress().hasTrialImport}>
                <Badge label={t("sources.trialImported")} variant="accent" />
              </If>
            </View>

            {/* 3-Stage Progress Indicator */}
            <View testID="install-progress-bar" class="flex-row flex-wrap gap-2">
              <Each of={progress().stages} key={(stage) => stage.id}>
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
                    browser: guide().verified ? (guide().id === "edge" ? "Edge" : "Chrome") : "",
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

            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="font-mono text-xs text-muted-foreground">
                {t("sources.extVersionFile", { version: extensionDiskVersion() })}
              </Text>
              <If when={hasConnectedExtension()}>
                <Text class="text-xs text-muted-foreground">·</Text>
                <Text class="font-mono text-xs text-muted-foreground">
                  {extensionLoadedVersion()
                    ? t("sources.extVersionLoaded", {
                        version: extensionLoadedVersion()!,
                      })
                    : t("sources.extVersionUnknown")}
                </Text>
              </If>
              <Text class="text-xs text-muted-foreground">·</Text>
              <Text class="text-xs text-muted-foreground">
                {t("sources.extLangPolicy")}
              </Text>
            </View>

            <If when={hasConnectedExtension() && extensionCompatibility().needsReload}>
              <View
                testID="extension-reload-guide"
                class="gap-1 rounded-(--radius) border border-warning/40 bg-warning/10 px-3 py-2.5"
              >
                <Text class="text-xs font-semibold text-warning">
                  {t("sources.extReloadTitle")}
                </Text>
                <Text class="text-xs leading-5 text-foreground">
                  {t("sources.extReloadHint")}
                </Text>
              </View>
            </If>

            <Text class="text-xs text-muted-foreground">
              {t("sources.drop")}
            </Text>
          </View>
        </If>

        {/* Connected sources list (only rendered when >=1 source, keeping zero-source screen clean) */}
        <If when={hasSources()}>
        <View testID="sources-list-section" class="gap-2">
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="flex-row items-center gap-2">
              <Text class="text-xs font-semibold text-primary">
                {t("sources.connected", { count: sources().length })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                · {t("sources.enabledSummary", { enabled: enabledCount() })}
              </Text>
            </View>
            <Text
              testID="library-refreshed-at"
              class="text-xs text-muted-foreground"
            >
              {lastRefreshedAt()
                ? t("sources.libraryRefreshed", {
                    time: formatRelativeTime(lastRefreshedAt()!),
                  })
                : t("sources.libraryNeverRefreshed")}
            </Text>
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
            <View class="gap-1.5">
              <Each of={sources()} key={(src) => src.id}>
                {(src) => {
                  const meta = () => getBrowserMeta(src().browser);
                  const display = () => displayMap().get(src().id);
                  const breakdown = () => sourceCountBreakdown(src().id);
                  const rawCount = () =>
                    breakdown()?.rawCount ?? src().lastRawCount ?? 0;
                  const visibleCount = () => breakdown()?.visibleCount ?? 0;
                  const enabledVisibleCount = () =>
                    breakdown()?.enabledVisibleCount ?? 0;
                  const dedupReducedCount = () =>
                    breakdown()?.dedupReducedCount ?? 0;
                  const hiddenCount = () => breakdown()?.hiddenCount ?? 0;
                  const batchTime = () => {
                    const ts = breakdown()?.batchSyncedAt ?? src().lastSyncedAt;
                    return ts ? formatBatchTimestamp(ts) : "";
                  };
                  const info = () => describeSourceStatus(src());
                  const failed = () => info().state === "error";
                  const retrying = () => isRetryingSource(src().id);
                  const canRemove = () =>
                    src().origin === "extension" || src().origin === "imported" || src().origin === "x";
                  return (
                    <View
                      testID={`source-card-${src().id}`}
                      class="overflow-hidden rounded-(--radius) border bg-card"
                      classList={{
                        "border-destructive/40": failed(),
                        "border-border": !failed(),
                      }}
                    >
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

                      <View class="gap-1 px-3 py-2">
                        <View class="flex-row flex-wrap items-center justify-between gap-1.5">
                          <View class="min-w-0 flex-1 flex-row items-center gap-2">
                            <SourceDot browser={src().browser} size="md" />
                            <View class="min-w-0 flex-1 gap-0.5">
                              <View class="flex-row flex-wrap items-center gap-1.5">
                                <Text
                                  testID={`source-title-${src().id}`}
                                  class="text-sm font-semibold text-foreground"
                                >
                                  {display()?.displayName ?? `${src().channel ?? meta().label} · ${src().name}`}
                                </Text>
                                <Button
                                  testID={`source-edit-alias-${src().id}`}
                                  size="sm"
                                  variant="ghost"
                                  label={t("sources.editAlias")}
                                  onPress={() => {
                                    const d = display();
                                    if (d) beginEditAlias(src().id, d);
                                  }}
                                />
                                <Badge
                                  label={originBadgeLabel(src().origin)}
                                  variant={originBadgeVariant(src().origin)}
                                />
                                <If when={isExtensionSourceOutdated(src())}>
                                  <Badge
                                    label={t("sources.extOutdated")}
                                    variant="warning"
                                  />
                                </If>
                                <If when={failed()}>
                                  <Badge
                                    label={t("sources.statusFailed")}
                                    variant="destructive"
                                  />
                                </If>
                                <If when={!failed() && info().state === "ok" && info().autoSync === true}>
                                  <Badge
                                    label={t("sources.autoSyncOn")}
                                    variant="accent"
                                  />
                                </If>
                                <If when={!failed() && info().state === "ok" && info().autoSync === false}>
                                  <Badge
                                    label={t("sources.manualOnly")}
                                    variant="default"
                                  />
                                </If>
                                <If when={!src().enabled}>
                                  <Badge
                                    label={t("sources.disabled")}
                                    variant="warning"
                                  />
                                </If>
                                <If when={src().origin === "extension" && !src().profileId}>
                                  <Badge
                                    label={t("sources.legacySnapshot")}
                                    variant="warning"
                                  />
                                </If>
                                <Badge
                                  label={launchCapabilityBadgeLabel(launchCapability(src()))}
                                  variant={launchCapability(src()) === "profile" ? "accent" : "warning"}
                                />
                              </View>
                              <Text class="line-clamp-1 text-xs text-muted-foreground">
                                {src().origin === "x" ? t("x.local") : sourceSubtitle(src())}
                              </Text>
                            </View>
                          </View>

                          <View class="flex-row flex-wrap items-center gap-1.5">
                            <If when={src().origin === "x" && src().enabled}>
                              <Button size="sm" variant="ghost" label={t("x.view")} onPress={() => {
                                setSourceFilter(src().id);
                                setActiveView("x");
                              }} />
                            </If>
                            <Text
                              testID={`source-count-summary-${src().id}`}
                              class="font-mono text-xs font-semibold text-foreground"
                            >
                              {t("sources.batchSummary", {
                                raw: rawCount(),
                                visible: visibleCount(),
                              })}
                            </Text>
                            <Button
                              testID={`source-breakdown-toggle-${src().id}`}
                              size="sm"
                              variant="ghost"
                              label={
                                isExpanded(src().id)
                                  ? t("sources.hideBreakdown")
                                  : t("sources.showBreakdown")
                              }
                              onPress={() => toggleExpanded(src().id)}
                            />
                            <If when={failed()}>
                              <Button
                                testID={`source-retry-${src().id}`}
                                size="sm"
                                variant="secondary"
                                label={
                                  retrying()
                                    ? t("sources.retrying")
                                    : t("sources.retry")
                                }
                                disabled={retrying()}
                                onPress={() => {
                                  void retrySource(src().id);
                                }}
                              />
                            </If>
                            <View class="flex-row items-center gap-2">
                              <Text
                                testID={`source-enabled-label-${src().id}`}
                                class="text-xs text-muted-foreground"
                              >
                                {t("sources.showInLibrary")}
                              </Text>
                              <Switch
                                testID={`source-enabled-${src().id}`}
                                checked={src().enabled}
                                accessibilityLabel={t("sources.showInLibrary")}
                                accessibilityHint={t("sources.showInLibraryHint")}
                                onChange={(e) => {
                                  void setSourceEnabled(src().id, e.checked);
                                }}
                                trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                                thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
                              />
                            </View>
                            <If when={src().origin === "imported"}>
                              <Button
                                testID={`source-update-${src().id}`}
                                size="sm"
                                variant="secondary"
                                label={t("sources.updateFile")}
                                onPress={() => {
                                  void pickAndUpdateImportedSource(src().id);
                                }}
                              />
                            </If>
                            <If when={canRemove()}>
                              <Button
                                testID={`source-remove-${src().id}`}
                                size="sm"
                                variant="ghost"
                                label={
                                  src().origin === "extension"
                                    ? t("sources.manageAction")
                                    : t("actions.remove")
                                }
                                onPress={() => {
                                  dialogError.set(null);
                                  pendingSourceId.set(src().id);
                                }}
                              />
                            </If>
                          </View>
                        </View>

                        <If when={!src().enabled}>
                          <View
                            testID={`source-hidden-note-${src().id}`}
                            class="rounded-(--radius) border border-border bg-background px-3 py-2"
                          >
                            <Text class="text-xs leading-5 text-muted-foreground">
                              {t("sources.hiddenNote")}
                            </Text>
                          </View>
                        </If>

                        <If when={sourceToggleError(src().id)}>
                          {(code) => (
                            <View
                              testID={`source-toggle-error-${src().id}`}
                              class="rounded-(--radius) border border-destructive/40 bg-destructive/10 px-3 py-2"
                            >
                              <Text class="text-xs leading-5 text-destructive">
                                {t("sources.toggleFailed", {
                                  reason:
                                    code() === "no-data-dir"
                                      ? t("sources.noDataDir")
                                      : code(),
                                })}
                              </Text>
                            </View>
                          )}
                        </If>

                        <If when={editingAliasId() === src().id}>
                          <View
                            testID={`source-alias-editor-${src().id}`}
                            class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-border bg-background px-3 py-2"
                          >
                            <Input
                              testID={`source-alias-input-${src().id}`}
                              value={aliasDraft()}
                              placeholder={t("sources.aliasPlaceholder")}
                              onChange={(e) => aliasDraft.set(e.value)}
                              onSubmit={() => submitAlias(src().id)}
                              class="min-w-44 flex-1 rounded-(--radius) border border-input bg-card px-2.5 py-1 text-xs text-foreground"
                            />
                            <Button
                              testID={`source-alias-save-${src().id}`}
                              size="sm"
                              variant="primary"
                              label={t("sources.aliasSave")}
                              onPress={() => submitAlias(src().id)}
                            />
                            <If when={display()?.hasCustomAlias}>
                              <Button
                                testID={`source-alias-reset-${src().id}`}
                                size="sm"
                                variant="secondary"
                                label={t("sources.aliasReset")}
                                onPress={() => resetAlias(src().id)}
                              />
                            </If>
                            <Button
                              testID={`source-alias-cancel-${src().id}`}
                              size="sm"
                              variant="ghost"
                              label={t("sources.aliasCancel")}
                              onPress={cancelEditAlias}
                            />
                          </View>
                        </If>

                        <If when={isExpanded(src().id)}>
                          <View
                            testID={`source-breakdown-${src().id}`}
                            class="gap-1.5 rounded-(--radius) border border-border bg-background px-3 py-2.5"
                          >
                            <View class="flex-row flex-wrap items-center gap-x-4 gap-y-1">
                              <Text class="font-mono text-xs text-foreground">
                                {t("sources.rawCount", { count: rawCount() })}
                              </Text>
                              <Text class="font-mono text-xs text-muted-foreground">
                                {t("sources.dedupReduced", {
                                  count: dedupReducedCount(),
                                })}
                              </Text>
                              <Text class="font-mono text-xs text-muted-foreground">
                                {t("sources.hiddenCount", {
                                  count: hiddenCount(),
                                })}
                              </Text>
                              <Text class="font-mono text-xs font-semibold text-primary">
                                {t("sources.visibleCount", {
                                  count: visibleCount(),
                                })}
                              </Text>
                            </View>
                            <Text class="text-xs leading-5 text-muted-foreground">
                              {src().enabled
                                ? t("sources.formula", {
                                    raw: rawCount(),
                                    dedup: dedupReducedCount(),
                                    hidden: hiddenCount(),
                                    visible: visibleCount(),
                                  })
                                : t("sources.disabledNote", {
                                    raw: rawCount(),
                                    restore: enabledVisibleCount(),
                                  })}
                            </Text>
                            <If when={batchTime()}>
                              <Text class="font-mono text-xs text-muted-foreground">
                                {t("sources.batchTime", { time: batchTime() })}
                              </Text>
                            </If>
                            <If when={src().origin !== "x"}>
                              <Text class="text-xs text-muted-foreground">
                                {sourceOriginHint(src().origin)}
                              </Text>
                            </If>
                          </View>
                        </If>

                        <View class="gap-0.5 border-t border-border pt-1">
                          <View class="flex-row items-center justify-between gap-2">
                            <Text class="line-clamp-1 flex-1 font-mono text-xs text-muted-foreground">
                              {src().bookmarksPath}
                            </Text>
                            <Text
                              testID={`source-status-${src().id}`}
                              class="shrink-0 text-xs"
                              classList={{
                                "text-warning": info().retainingSnapshot,
                                "text-muted-foreground": !info().retainingSnapshot,
                              }}
                            >
                              {failed() || info().retainingSnapshot
                                ? sourceTimeLabel(info())
                                : sourceTimestampLabel(src())}
                            </Text>
                          </View>
                          <If when={failed() ? info().lastError : null}>
                            {(err) => (
                              <Text
                                testID={`source-error-${src().id}`}
                                class="text-xs text-destructive"
                              >
                                {t("sources.errorDetail", { message: err().message })}
                              </Text>
                            )}
                          </If>
                        </View>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
            <View
              testID="sources-next-step"
              class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border bg-card/70 px-3 py-1.5"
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
            <Text class="text-xs text-muted-foreground">
              {t("sources.refreshHint")}
            </Text>
            <View
              testID="library-count-summary"
              class="gap-2 rounded-(--radius) border border-border bg-card px-4 py-3"
            >
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <Text class="text-xs font-semibold text-primary">
                  {t("sources.summaryTitle")}
                </Text>
                <Text class="font-mono text-xs font-semibold text-foreground">
                  {t("sources.libraryTotal", {
                    count: summary().libraryVisibleCount,
                  })}
                </Text>
              </View>
              <View class="flex-row flex-wrap items-center gap-x-4 gap-y-1">
                <Text class="font-mono text-xs text-muted-foreground">
                  {t("sources.summaryRaw", { count: summary().totalRawCount })}
                </Text>
                <Text class="font-mono text-xs text-muted-foreground">
                  {t("sources.summarySourceSum", {
                    count: summary().sourceVisibleSum,
                  })}
                </Text>
                <If when={summary().crossSourceDedupReducedCount > 0}>
                  <Text class="font-mono text-xs text-primary">
                    {t("sources.summaryCrossDedup", {
                      count: summary().crossSourceDedupReducedCount,
                      shared: summary().sharedVisibleItemCount,
                    })}
                  </Text>
                </If>
                <If when={summary().disabledSourceCount > 0}>
                  <Text class="font-mono text-xs text-muted-foreground">
                    {t("sources.summaryDisabled", {
                      count: summary().disabledSourceCount,
                    })}
                  </Text>
                </If>
              </View>
              <Text class="text-xs leading-5 text-muted-foreground">
                {summary().crossSourceDedupReducedCount > 0
                  ? t("sources.summaryExplainShared", {
                      sum: summary().sourceVisibleSum,
                      total: summary().libraryVisibleCount,
                      reduced: summary().crossSourceDedupReducedCount,
                    })
                  : t("sources.summaryExplain")}
              </Text>
            </View>
          </If>
        </View>
        </If>

        <View testID="sources-x-guide" class="gap-2 rounded-(--radius) border border-border bg-card p-4">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="flex-1 text-sm font-semibold text-foreground">{t("x.heading")}</Text>
            <Button size="sm" variant="ghost" label={t("x.view")} onPress={() => setActiveView("x")} />
            <Button size="sm" label={t("x.open")} onPress={() => void openX()} />
          </View>
          <Text class="text-xs leading-5 text-sidebar-foreground">{t("x.how")}</Text>
          <Text class="text-xs leading-5 text-muted-foreground">{t("x.reload")}</Text>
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

        {/* Pending legacy snapshot migration review (only shown when ambiguous matches exist) */}
        <If when={pendingMigrations().length > 0}>
          <View
            testID="legacy-migration-panel"
            class="gap-3 rounded-(--radius) border border-warning/50 bg-card p-4"
          >
            <View class="gap-1">
              <View class="flex-row flex-wrap items-center gap-2">
                <Text class="text-xs font-semibold text-foreground">
                  {t("sources.migrationHeading", { count: pendingMigrations().length })}
                </Text>
                <Badge label={t("sources.migrationBadge")} variant="warning" />
              </View>
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("sources.migrationDesc")}
              </Text>
            </View>

            <View class="gap-2.5">
              <Each of={pendingMigrations()} key={(review) => review.id}>
                {(review) => {
                  const meta = () => getBrowserMeta(review().browser);
                  const shortId = () => formatShortProfileId(review().targetProfileId);
                  return (
                    <View
                      testID={`migration-review-${review().id}`}
                      class="gap-2.5 rounded-(--radius) border border-border bg-background p-3"
                    >
                      <View class="flex-row flex-wrap items-center justify-between gap-2">
                        <View class="min-w-0 flex-1 flex-row items-center gap-2">
                          <SourceDot browser={review().browser} size="sm" />
                          <Text class="text-xs font-semibold text-foreground">
                            {meta().label} · {review().targetProfileName}
                          </Text>
                          <If when={shortId().length > 0}>
                            <Badge
                              label={t("sources.profileIdTag", { id: shortId() })}
                              variant="accent"
                            />
                          </If>
                        </View>
                        <Text class="font-mono text-xs text-muted-foreground">
                          {t("status.total", { count: review().targetBookmarkCount })}
                        </Text>
                      </View>

                      <Text class="text-xs leading-5 text-muted-foreground">
                        {migrationReasonText(review().reason)}
                      </Text>

                      <View class="gap-2">
                        <Each of={review().candidates} key={(cand) => cand.sourceId}>
                          {(cand) => (
                            <View
                              testID={`migration-candidate-${cand().storageKey}`}
                              class="gap-2 rounded-(--radius) border border-border bg-card p-2.5"
                            >
                              <View class="flex-row flex-wrap items-center justify-between gap-2">
                                <View class="min-w-0 flex-1 gap-0.5">
                                  <Text class="text-xs font-medium text-foreground">
                                    {t("sources.migrationCandidate", { name: cand().profileName })}
                                  </Text>
                                  <Text class="text-xs text-muted-foreground">
                                    {cand().accountEmail
                                      ? `${cand().accountEmail} · ${t("sources.migrationBackupSaved")}`
                                      : t("sources.migrationBackupSaved")}
                                  </Text>
                                </View>
                                <Text class="font-mono text-xs text-muted-foreground">
                                  {t("status.total", { count: cand().bookmarkCount })}
                                </Text>
                              </View>
                              <View class="flex-row flex-wrap items-center gap-2">
                                <Button
                                  testID={`migration-claim-${review().id}-${cand().storageKey}`}
                                  size="sm"
                                  variant="primary"
                                  label={t("sources.migrationClaim")}
                                  onPress={() => {
                                    void resolveLegacyMigration(
                                      review().id,
                                      cand().sourceId,
                                      "claim",
                                    );
                                  }}
                                />
                                <Button
                                  testID={`migration-keep-${review().id}-${cand().storageKey}`}
                                  size="sm"
                                  variant="secondary"
                                  label={t("sources.migrationKeep")}
                                  onPress={() => {
                                    void resolveLegacyMigration(
                                      review().id,
                                      cand().sourceId,
                                      "keep_separate",
                                    );
                                  }}
                                />
                              </View>
                            </View>
                          )}
                        </Each>
                      </View>
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>
        </If>

        <If when={disconnectedSources().length > 0}>
          <View testID="disconnected-sources-section" class="gap-2.5">
            <View class="gap-1">
              <Text class="text-xs font-semibold text-muted-foreground">
                {t("sources.disconnectedHeading", {
                  count: disconnectedSources().length,
                })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {t("sources.disconnectedHint")}
              </Text>
            </View>
            <View class="gap-2">
              <Each of={disconnectedSources()} key={(rec) => rec.sourceId}>
                {(rec) => {
                  const meta = () => getBrowserMeta(rec().browser ?? "chrome");
                  const label = () =>
                    rec().accountEmail || rec().profileName || rec().sourceId;
                  return (
                    <View
                      testID={`disconnected-source-${rec().sourceId}`}
                      class="flex-row flex-wrap items-center justify-between gap-3 rounded-(--radius) border border-border bg-card/75 px-4 py-3"
                    >
                      <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                        <SourceDot browser={rec().browser ?? "chrome"} size="sm" />
                        <View class="min-w-0 flex-1 gap-0.5">
                          <Text class="line-clamp-1 text-xs font-semibold text-foreground">
                            {meta().label} · {label()}
                          </Text>
                          <Text class="text-xs text-muted-foreground">
                            {t("sources.disconnectedAt", {
                              time: formatRelativeTime(rec().disconnectedAt),
                            })}
                          </Text>
                        </View>
                      </View>
                      <Button
                        testID={`source-reconnect-${rec().sourceId}`}
                        size="sm"
                        variant="secondary"
                        label={t("sources.reconnect")}
                        onPress={() => {
                          void reconnectDisconnectedSource(rec().sourceId);
                        }}
                      />
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>
        </If>

        <ImportReportSection />
      </Scroll>

      <Dialog
        open={Boolean(pendingSource())}
        role="alertdialog"
        animation="fade"
        closeOnEscape
        closeOnBackdropPress
        accessibilityLabel={
          pendingSource()?.origin === "extension"
            ? t("sources.dialogTitleExt")
            : t("sources.dialogTitleFile")
        }
        onOpenChange={(e) => {
          if (!e.open && !busyAction()) closeDialog();
        }}
        backdropClass="bg-foreground/35"
        class="w-full max-w-lg self-center rounded-(--radius) border border-border bg-card p-5 shadow-xl"
      >
        <If when={pendingSource()}>
          {(src) => {
            const meta = () => getBrowserMeta(src().browser);
            const isExt = () => src().origin === "extension";
            const affectedCount = () => sourceRawBookmarkCount(src().id);
            const accountLabel = () =>
              src().account ? `${src().account} (${src().name})` : src().name;
            return (
              <View testID="source-action-dialog" class="gap-3.5">
                <View class="gap-1">
                  <View class="flex-row flex-wrap items-center gap-2">
                    <SourceDot browser={src().browser} size="sm" />
                    <Text class="text-sm font-semibold text-foreground">
                      {isExt()
                        ? t("sources.dialogTitleExt")
                        : t("sources.dialogTitleFile")}
                    </Text>
                    <Badge
                      label={originBadgeLabel(src().origin)}
                      variant={originBadgeVariant(src().origin)}
                    />
                  </View>
                  <Text class="text-xs text-muted-foreground">
                    {meta().label} · {accountLabel()}
                  </Text>
                </View>

                <View class="gap-1.5 rounded-(--radius) border border-border bg-background p-3">
                  <Text class="text-xs text-foreground">
                    {t("sources.dialogAffected", { count: affectedCount() })}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {isExt()
                      ? t("sources.dialogKeptExt")
                      : t("sources.dialogKeptFile")}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {isExt()
                      ? t("sources.dialogReconnectExt")
                      : t("sources.dialogReconnectFile")}
                  </Text>
                  <Text class="text-xs font-medium text-primary">
                    {t("sources.dialogBrowserSafe")}
                  </Text>
                </View>

                <View class="gap-2">
                  <View class="gap-1 rounded-(--radius) border border-border bg-card px-3 py-2">
                    <Text class="text-xs font-semibold text-foreground">
                      {t("sources.optionHideTitle")}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {t("sources.optionHideDesc")}
                    </Text>
                  </View>
                  <View class="gap-1 rounded-(--radius) border border-border bg-card px-3 py-2">
                    <Text class="text-xs font-semibold text-foreground">
                      {t("sources.optionRemoveTitle")}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {isExt()
                        ? t("sources.optionRemoveExtDesc")
                        : t("sources.optionRemoveFileDesc")}
                    </Text>
                  </View>
                  <If when={isExt()}>
                    <View class="gap-1 rounded-(--radius) border border-destructive/30 bg-destructive/5 px-3 py-2">
                      <Text class="text-xs font-semibold text-destructive">
                        {t("sources.optionDisconnectTitle")}
                      </Text>
                      <Text class="text-xs text-muted-foreground">
                        {t("sources.optionDisconnectDesc")}
                      </Text>
                    </View>
                  </If>
                </View>

                <If when={dialogError()}>
                  {(err) => (
                    <View
                      testID="source-dialog-error"
                      class="rounded-(--radius) border border-destructive/40 bg-destructive/10 px-3 py-2"
                    >
                      <Text class="text-xs font-medium text-destructive">
                        {err()}
                      </Text>
                    </View>
                  )}
                </If>

                <View class="flex-row flex-wrap items-center justify-end gap-2 pt-1">
                  <Button
                    testID="source-dialog-cancel"
                    size="sm"
                    variant="ghost"
                    label={t("tags.cancel")}
                    disabled={busyAction()}
                    onPress={closeDialog}
                  />
                  <If when={src().enabled}>
                    <Button
                      testID="source-dialog-hide"
                      size="sm"
                      variant="secondary"
                      label={t("sources.dialogHideBtn")}
                      disabled={busyAction()}
                      onPress={() => {
                        void runDialogAction("hide");
                      }}
                    />
                  </If>
                  <Button
                    testID="source-dialog-remove-copy"
                    size="sm"
                    variant={isExt() ? "secondary" : "destructive"}
                    label={t("sources.dialogRemoveBtn")}
                    disabled={busyAction()}
                    onPress={() => {
                      void runDialogAction("removeCopy");
                    }}
                  />
                  <If when={isExt()}>
                    <Button
                      testID="source-dialog-disconnect"
                      size="sm"
                      variant="destructive"
                      label={t("sources.dialogDisconnectBtn")}
                      disabled={busyAction()}
                      onPress={() => {
                        void runDialogAction("disconnect");
                      }}
                    />
                  </If>
                </View>
              </View>
            );
          }}
        </If>
      </Dialog>
    </View>
  );
}
