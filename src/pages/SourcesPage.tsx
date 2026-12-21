import { Scroll, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { FirstSyncBanner } from "../components/FirstSyncBanner";
import { formatRelativeTime } from "../components/format";
import {
  formatShortProfileId,
  type LegacyMatchReason,
} from "../core/account-bridge";
import { ImportReportSection } from "../components/ImportConflictModal";
import { MetadataImportBanner } from "../components/MetadataImportBanner";
import { getBrowserMeta } from "../core/browsers";
import type { Source, SourceOrigin } from "../core/types";
import { launchCapability } from "../core/launcher";
import {
  addSourceOpen,
  bridgePort,
  bridgeStatus,
  copyExtensionsUrl,
  discoveryErrors,
  extensionDir,
  firstSyncNotice,
  openSystemPrivacySettings,
  openX,
  pendingMigrations,
  pickAndImportFiles,
  pickAndUpdateImportedSource,
  prepareExtensionInstall,
  removeSavedSource,
  resolveLegacyMigration,
  setActivePage,
  setActiveView,
  setAddSourceOpen,
  setSourceFilter,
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
        <MetadataImportBanner />

        {/* Add-source wizard: shown automatically when 0 sources, otherwise tucked behind Add Source */}
        <If when={showWizard()}>
          <View
            testID="account-connect-wizard"
            class="gap-3 rounded-(--radius) border border-primary/35 bg-card p-4"
          >
            <View class="flex-row items-start justify-between gap-3">
              <View class="flex-1 gap-1">
                <Text class="text-sm font-semibold text-foreground">
                  {t("sources.guide")}
                </Text>
                <Text class="text-xs leading-5 text-muted-foreground">
                  {t("sources.guideHint")}
                </Text>
              </View>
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
              <Text class="text-xs text-muted-foreground">
                {t("sources.orAlternative")}
              </Text>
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
              <Each of={pendingMigrations()}>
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
                        <Each of={review().candidates}>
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

        {/* Connected sources list */}
        <View class="gap-2.5">
          <View class="flex-row items-center justify-between">
            <View class="gap-1">
              <Text class="text-xs font-semibold text-primary">
                {t("sources.connected", { count: sources().length })}
              </Text>
              <View class="h-px w-5 bg-primary/45" />
            </View>
            <If when={hasSources()}>
              <Text class="text-xs text-muted-foreground">
                {t("sources.enabledSummary", { enabled: enabledCount() })}
              </Text>
            </If>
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
                    src().origin === "extension" || src().origin === "imported" || src().origin === "x";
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

                          <View class="flex-row items-center gap-3">
                            <If when={src().origin === "x" && src().enabled}>
                              <Button size="sm" variant="ghost" label={t("x.view")} onPress={() => {
                                setSourceFilter(src().id);
                                setActiveView("x");
                              }} />
                            </If>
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
          </If>
        </View>

        <ImportReportSection />
      </Scroll>
    </View>
  );
}
