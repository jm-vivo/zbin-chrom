import { Scroll, signal, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { formatBatchTimestamp, formatRelativeTime } from "../components/format";
import { getBrowserMeta } from "../core/browsers";
import type { SourceOrigin } from "../core/types";
import {
  bridgePort,
  bridgeStatus,
  copyExtensionsUrl,
  countSummary,
  discoveryErrors,
  extensionDir,
  openSystemPrivacySettings,
  pickAndImportFiles,
  prepareExtensionInstall,
  removeSavedSource,
  setActivePage,
  sourceCountBreakdown,
  sources,
  syncAll,
  syncStatus,
  toggleSource,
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
  const expandedMap = signal<Record<string, boolean>>({});
  const summary = () => countSummary();
  const isExpanded = (id: string) => Boolean(expandedMap()[id]);
  const toggleExpanded = (id: string) => {
    expandedMap.update((prev) => ({ ...prev, [id]: !prev[id] }));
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

            <View class="gap-3">
              <Each of={sources()}>
                {(src) => {
                  const meta = () => getBrowserMeta(src().browser);
                  const breakdown = () => sourceCountBreakdown(src().id);
                  const rawCount = () =>
                    breakdown()?.rawCount ?? src().lastRawCount ?? 0;
                  const visibleCount = () => breakdown()?.visibleCount ?? 0;
                  const enabledVisibleCount = () =>
                    breakdown()?.enabledVisibleCount ?? 0;
                  const dedupReducedCount = () =>
                    breakdown()?.dedupReducedCount ?? 0;
                  const hiddenCount = () => breakdown()?.hiddenCount ?? 0;
                  const batchTime = () =>
                    formatBatchTimestamp(
                      breakdown()?.batchSyncedAt ?? src().lastSyncedAt,
                    );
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
                        <View class="flex-row flex-wrap items-center justify-between gap-3">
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
                                <If when={!src().enabled}>
                                  <Badge
                                    label={t("sources.disabledBadge")}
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

                          <View class="flex-row flex-wrap items-center gap-2.5">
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
                          </View>
                        </If>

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
      </Scroll>
    </View>
  );
}
