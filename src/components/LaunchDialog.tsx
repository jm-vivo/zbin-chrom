import { Scroll, Text, View } from "nsh";
import { t } from "nsh/i18n";
import {
  confirmLaunchInBrowser,
  confirmLaunchInDefault,
  confirmLaunchInProfile,
  copyLaunchDialogUrl,
  dismissLaunchDialog,
  formatDistinctSourceLabel,
  launchDialog,
  reliableLocalSources,
  retryFailedLaunch,
  sourceById,
  type LaunchDialogState,
  type LaunchSurface,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { SourceDot } from "../ui/SourceDot";

function dialogTitle(dlg: LaunchDialogState): string {
  if (dlg.kind === "failed") return t("launch.failedTitle");
  if (dlg.capability === "browser") return t("launch.confirmBrowserTitle");
  return t("launch.confirmUnsupportedTitle");
}

function dialogBody(dlg: LaunchDialogState): string {
  const source = dlg.sourceLabel ?? dlg.browserLabel ?? "";
  const browser = dlg.browserLabel ?? source;

  if (dlg.kind === "confirm") {
    if (dlg.capability === "browser") {
      if (dlg.origin === "extension") {
        return t("launch.confirmExtensionBody", { source, browser });
      }
      if (dlg.origin === "imported") {
        return t("launch.confirmImportedBody", { source, browser });
      }
      return t("launch.confirmBrowserGenericBody", { source, browser });
    }
    return t("launch.confirmUnsupportedBody", { source });
  }

  if (dlg.reason === "unsupported_platform") {
    return t("launch.failedUnsupportedBody");
  }
  if (dlg.attemptedMode === "profile") {
    return t("launch.failedProfileBody", {
      target: source,
      profile: dlg.profileDir ?? "",
    });
  }
  if (dlg.attemptedMode === "browser") {
    return t("launch.failedBrowserBody", { browser });
  }
  return t("launch.failedDefaultBody");
}

export function LaunchDialog(props: { surface: LaunchSurface }) {
  const active = () => {
    const dlg = launchDialog();
    return dlg && dlg.surface === props.surface ? dlg : null;
  };

  return (
    <If when={active()}>
      {(dlg) => {
        const source = () =>
          dlg().sourceId ? sourceById(dlg().sourceId!) : undefined;
        const alternatives = () =>
          dlg().kind === "confirm" ? reliableLocalSources(source()) : [];
        const isFailed = () => dlg().kind === "failed";

        return (
          <View
            testID="launch-dialog-overlay"
            class="absolute inset-0 items-center justify-center p-4"
          >
            <View
              testID="launch-dialog-backdrop"
              role="button"
              accessibilityLabel={t("launch.cancel")}
              onPress={() => dismissLaunchDialog()}
              class="absolute inset-0 bg-foreground/25"
            />
            <View
              testID="launch-dialog"
              role="alertdialog"
              accessibilityLabel={dialogTitle(dlg())}
              class="relative max-h-full w-full max-w-md overflow-hidden rounded-2xl border border-border bg-popover shadow-lg"
            >
              <View
                class="h-1 w-full"
                classList={{
                  "bg-warning": !isFailed(),
                  "bg-destructive": isFailed(),
                }}
              />

              {/* Header */}
              <View class="flex-row items-center justify-between gap-2 border-b border-border px-4 py-3">
                <View class="min-w-0 flex-1 flex-row items-center gap-2">
                  <Text
                    class="text-sm font-bold"
                    classList={{
                      "text-warning": !isFailed(),
                      "text-destructive": isFailed(),
                    }}
                  >
                    {isFailed() ? "✕" : "⚠"}
                  </Text>
                  <Text
                    testID="launch-dialog-title"
                    class="min-w-0 flex-1 line-clamp-1 text-sm font-semibold text-popover-foreground"
                  >
                    {dialogTitle(dlg())}
                  </Text>
                </View>
                <View
                  testID="launch-close-btn"
                  role="button"
                  accessibilityLabel={t("launch.close")}
                  onPress={() => dismissLaunchDialog()}
                  class="h-6 w-6 items-center justify-center rounded-lg hover:bg-muted"
                >
                  <Text class="text-xs text-muted-foreground">×</Text>
                </View>
              </View>

              {/* Scrollable content */}
              <Scroll class="min-h-0 shrink" contentClass="gap-3 px-4 py-3">
                <View class="gap-1.5 rounded-xl border border-border bg-mist px-3 py-2.5">
                  <Text class="line-clamp-1 text-xs font-semibold text-foreground">
                    {dlg().title}
                  </Text>
                  <View selectable>
                    <Text class="line-clamp-2 font-mono text-xs text-muted-foreground">
                      {dlg().url}
                    </Text>
                  </View>
                  <If when={dlg().sourceLabel}>
                    {(label) => (
                      <View class="flex-row flex-wrap items-center gap-1.5 pt-0.5">
                        <If when={source()}>
                          {(s) => <SourceDot browser={s().browser} />}
                        </If>
                        <Text class="text-xs font-medium text-foreground">
                          {label()}
                        </Text>
                        <Badge
                          label={
                            dlg().capability === "profile"
                              ? dlg().profileDir ?? t("launch.badgeProfile")
                              : dlg().capability === "browser"
                                ? t("launch.badgeBrowserOnly")
                                : t("launch.badgeUnsupported")
                          }
                          variant={
                            dlg().capability === "profile"
                              ? "accent"
                              : "warning"
                          }
                        />
                      </View>
                    )}
                  </If>
                </View>

                <Text
                  testID="launch-dialog-body"
                  class="text-xs leading-5 text-popover-foreground/85"
                >
                  {dialogBody(dlg())}
                </Text>

                <If when={isFailed() ? dlg().error : undefined}>
                  {(err) => (
                    <View
                      testID="launch-error-detail"
                      class="rounded-(--radius) border border-destructive/30 bg-destructive/10 px-3 py-2"
                    >
                      <Text class="font-mono text-xs text-destructive">
                        {t("launch.errorDetail", { detail: err() })}
                      </Text>
                    </View>
                  )}
                </If>

                <If when={alternatives().length > 0}>
                  <View
                    testID="launch-local-alternatives"
                    class="gap-1.5 rounded-xl border border-border bg-card p-2.5"
                  >
                    <Text class="text-xs font-semibold text-foreground">
                      {t("launch.localAlternatives")}
                    </Text>
                    <View class="gap-1">
                      <Each of={alternatives()}>
                        {(alt) => (
                          <View
                            testID={`launch-choose-profile-${alt().id}`}
                            role="button"
                            disabled={dlg().busy}
                            onPress={() => {
                              void confirmLaunchInProfile(alt().id);
                            }}
                            class="flex-row items-center justify-between gap-2 rounded-lg border border-border bg-mist px-2.5 py-2 hover:border-primary/40 hover:bg-accent"
                          >
                            <View class="min-w-0 flex-1 flex-row items-center gap-2">
                              <SourceDot browser={alt().browser} />
                              <Text class="min-w-0 flex-1 line-clamp-1 text-xs font-medium text-foreground">
                                {formatDistinctSourceLabel(alt().id)}
                              </Text>
                            </View>
                            <Badge
                              label={alt().profileDir}
                              variant="accent"
                            />
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </If>

                <If when={dlg().copied}>
                  <View
                    testID="launch-copied-badge"
                    class="flex-row items-center gap-1.5 rounded-(--radius) border border-success/35 bg-success/10 px-2.5 py-1.5"
                  >
                    <Text class="text-xs font-medium text-success">
                      {t("launch.copied")}
                    </Text>
                  </View>
                </If>
              </Scroll>

              {/* Footer Actions */}
              <View class="flex-row flex-wrap items-center justify-end gap-2 border-t border-border bg-card px-4 py-3">
                <Button
                  testID="launch-cancel-btn"
                  size="sm"
                  variant="ghost"
                  label={isFailed() ? t("launch.close") : t("launch.cancel")}
                  onPress={() => dismissLaunchDialog()}
                />
                <Button
                  testID="launch-copy-btn"
                  size="sm"
                  variant="secondary"
                  label={dlg().copied ? t("launch.copied") : t("actions.copyUrl")}
                  onPress={() => {
                    void copyLaunchDialogUrl();
                  }}
                />
                <If when={!isFailed() && dlg().capability === "browser"}>
                  <Button
                    testID="launch-browser-only-btn"
                    size="sm"
                    variant="primary"
                    disabled={dlg().busy}
                    label={t("launch.openBrowserOnly", {
                      browser: dlg().browserLabel ?? "",
                    })}
                    onPress={() => {
                      void confirmLaunchInBrowser();
                    }}
                  />
                </If>
                <If when={!isFailed() && dlg().capability === "default"}>
                  <Button
                    testID="launch-default-browser-btn"
                    size="sm"
                    variant="primary"
                    disabled={dlg().busy}
                    label={t("launch.openDefaultBrowser")}
                    onPress={() => {
                      void confirmLaunchInDefault();
                    }}
                  />
                </If>
                <If when={isFailed()}>
                  <Button
                    testID="launch-retry-btn"
                    size="sm"
                    variant="primary"
                    disabled={dlg().busy}
                    label={dlg().busy ? t("launch.retrying") : t("launch.retry")}
                    onPress={() => {
                      void retryFailedLaunch();
                    }}
                  />
                </If>
              </View>
            </View>
          </View>
        );
      }}
    </If>
  );
}
