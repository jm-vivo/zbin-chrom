import { Scroll, signal, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { formatRelativeTime } from "../components/format";
import { getBrowserMeta } from "../core/browsers";
import { describeSourceStatus, type DescribedSourceStatus } from "../core/source-sync";
import type { SourceOrigin } from "../core/types";
import {
  bridgeDiagnostics,
  bridgeStatus,
  copyExtensionsUrl,
  discoveryErrors,
  extensionDir,
  isRetryingSource,
  openSystemPrivacySettings,
  pickAndImportFiles,
  prepareExtensionInstall,
  removeSavedSource,
  retrySource,
  setActivePage,
  sources,
  syncAll,
  syncStatus,
  syncSummary,
  toggleSource,
  viewCounts,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { SourceDot } from "../ui/SourceDot";

function originBadgeLabel(origin?: SourceOrigin): string {
  if (origin === "extension") return t("sources.originExtension");
  if (origin === "imported") return t("sources.originImported");
  return t("sources.originLocal");
}

function originBadgeVariant(
  origin?: SourceOrigin,
): "accent" | "default" | "warning" {
  if (origin === "extension") return "accent";
  if (origin === "imported") return "warning";
  return "default";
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
  if (reason === "port_occupied") return t("sources.diagPortOccupied");
  if (reason === "unexpected_service") return t("sources.diagPortOccupied");
  if (reason === "startup_timeout" || reason === "health_timeout") {
    return t("sources.diagTimeout");
  }
  if (reason === "missing_data_dir") return t("sources.diagNoDataDir");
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

  return (
    <View testID="sources-page" class="flex-1 bg-mist">
      {/* Header */}
      <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-5 py-4">
        <View class="min-w-0 flex-1 gap-1">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-lg font-semibold text-foreground">
              {t("sources.heading", { section: t("nav.manageSources") })}
            </Text>
            <Badge
              label={bridgeBadgeLabel(bridgeStatus())}
              variant={bridgeBadgeVariant(bridgeStatus())}
            />
          </View>
          <Text class="text-xs text-muted-foreground">
            {t("sources.description")}
          </Text>
        </View>
        <View class="flex-row items-center gap-2">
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
        {/* Collapsible diagnostics panel (port & health check details live only here) */}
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
        {/* Hero Card: Zero-jargon 3-step multi-Google-account live injection */}
        <View
          testID="account-connect-wizard"
          class="gap-3.5 rounded-(--radius) border border-primary/40 bg-card p-4"
        >
          <View class="flex-row items-start justify-between gap-3">
            <View class="flex-1 gap-1">
              <Text class="text-xs font-semibold text-primary">
                {t("sources.guide")}
              </Text>
              <View class="h-px w-6 bg-primary/55" />
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("sources.guideHint")}
              </Text>
            </View>
          </View>

          <View class="flex-row flex-wrap gap-2.5">
            <View class="min-w-52 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="font-mono text-xs font-semibold text-primary">
                {t("sources.folderStep")}
              </Text>
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("sources.folderHint")}
              </Text>
            </View>

            <View class="min-w-52 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="font-mono text-xs font-semibold text-primary">
                {t("sources.installStep")}
              </Text>
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("sources.installHint")}
              </Text>
            </View>

            <View class="min-w-52 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="font-mono text-xs font-semibold text-primary">
                {t("sources.syncStep")}
              </Text>
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("sources.syncHint")}
              </Text>
            </View>
          </View>

          <View class="flex-row flex-wrap items-center gap-2 pt-0.5">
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
            <Button
              testID="sources-pick-file-btn"
              size="sm"
              variant="secondary"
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

        {/* Per-source sync summary when any source failed */}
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
                  const info = () => describeSourceStatus(src());
                  const failed = () => info().state === "error";
                  const retrying = () => isRetryingSource(src().id);
                  const canRemove = () =>
                    src().origin === "extension" || src().origin === "imported";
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
                              </View>
                              <Text class="line-clamp-1 text-xs text-muted-foreground">
                                {src().account
                                  ? `${src().account} | ${src().profileDir}`
                                  : src().profileDir}
                              </Text>
                            </View>
                          </View>

                          <View class="flex-row items-center gap-2">
                            <Text class="font-mono text-xs font-semibold text-foreground">
                              {t("status.total", { count: count() })}
                            </Text>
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

                        <If when={failed()}>
                          <If when={info().lastError}>
                            {(err) => (
                              <View
                                testID={`source-error-${src().id}`}
                                class="rounded-(--radius) border border-destructive/30 bg-destructive/5 px-3 py-1.5"
                              >
                                <Text class="text-xs text-destructive">
                                  {t("sources.errorDetail", {
                                    message: err().message,
                                  })}
                                </Text>
                              </View>
                            )}
                          </If>
                        </If>

                        <View class="flex-row items-center justify-between gap-2 border-t border-border pt-2">
                          <Text class="line-clamp-1 flex-1 font-mono text-xs text-muted-foreground">
                            {src().bookmarksPath}
                          </Text>
                          <Text
                            class="shrink-0 text-xs"
                            classList={{
                              "text-warning": info().retainingSnapshot,
                              "text-muted-foreground": !info().retainingSnapshot,
                            }}
                          >
                            {sourceTimeLabel(info())}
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
