import { Scroll, signal, Text, View } from "nsh";
import { Dialog, Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { formatRelativeTime } from "../components/format";
import { getBrowserMeta } from "../core/browsers";
import type { Source, SourceOrigin } from "../core/types";
import {
  bridgePort,
  bridgeStatus,
  copyExtensionsUrl,
  disconnectedSources,
  disconnectSavedSource,
  discoveryErrors,
  extensionDir,
  openSystemPrivacySettings,
  pickAndImportFiles,
  prepareExtensionInstall,
  reconnectDisconnectedSource,
  removeSavedSource,
  setActivePage,
  sourceRawBookmarkCount,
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

export function SourcesPage() {
  const pendingSourceId = signal<string | null>(null);
  const pendingSource = (): Source | undefined => {
    const id = pendingSourceId();
    if (!id) return undefined;
    return sources().find((s) => s.id === id);
  };
  const closeDialog = () => {
    pendingSourceId.set(null);
    dialogError.set(null);
  };
  const busyAction = signal(false);
  const dialogError = signal<string | null>(null);

  const runDialogAction = async (
    action: "hide" | "removeCopy" | "disconnect",
  ) => {
    const src = pendingSource();
    if (!src || busyAction()) return;
    if (action === "hide") {
      if (src.enabled) {
        toggleSource(src.id);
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

  return (
    <View testID="sources-page" class="flex-1 bg-mist">
      {/* Header */}
      <View class="flex-row flex-wrap items-center justify-between border-b border-border bg-card px-5 py-4">
        <View class="gap-1">
          <View class="flex-row items-center gap-2.5">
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
                            <View class="flex-row items-center gap-1.5">
                              <Switch
                                testID={`source-enabled-${src().id}`}
                                checked={src().enabled}
                                onChange={() => toggleSource(src().id)}
                                trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                                thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
                              />
                              <Text class="text-xs text-muted-foreground">
                                {src().enabled
                                  ? t("sources.visibleState")
                                  : t("sources.hiddenState")}
                              </Text>
                            </View>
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

                        <View class="flex-row items-center justify-between gap-2 border-t border-border pt-2">
                          <Text class="line-clamp-1 flex-1 font-mono text-xs text-muted-foreground">
                            {src().bookmarksPath}
                          </Text>
                          <Text class="shrink-0 text-xs text-muted-foreground">
                            {src().lastSyncedAt
                              ? t("sources.synced", { time: formatRelativeTime(src().lastSyncedAt!) })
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

        {/* Disconnected extension sources list */}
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
              <Each of={disconnectedSources()}>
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
      </Scroll>

      {/* Confirmation dialog separating temporary hide, remove local copy, and disconnect */}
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

                {/* Consequence summary */}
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

                {/* Distinct options explanation */}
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

                {/* Inline retry hint if removal/disconnect failed */}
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

                {/* Action buttons */}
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
