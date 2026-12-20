import { basename } from "path";
import { t, type TranslationKey } from "nsh/i18n";
import { effect, Scroll, Text, untracked, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { formatRelativeTime } from "../components/format";
import {
  AI_ORGANIZE_PRESETS,
  type AiOrganizeScope,
} from "../core/ai-organize";
import {
  describeProviderService,
  formatProviderRowSubtitle,
  type AiServiceCategory,
} from "../core/ai-providers";
import {
  aiAllowFallback,
  aiConfirmOpen,
  aiConsentPlan,
  aiApplyError,
  aiError,
  aiExcludedDomainsText,
  aiExcludedSourceIds,
  aiInstruction,
  aiPendingPlan,
  aiProbing,
  aiProgress,
  aiProviderChoice,
  aiProviderInstances,
  aiProvidersCheckedAt,
  aiProviderStatuses,
  aiRunning,
  aiScope,
  aiScopeResolution,
  aiTargetCount,
  appLocale,
  applyPendingAiPlan,
  backupRecords,
  batchApplying,
  cancelAiOrganize,
  cancelAiOrganizeConfirm,
  canUndoOrganize,
  describePersistenceError,
  clearAiExclusions,
  discardPendingAiPlan,
  dismissAiApplyError,
  dismissRuleOrganizeError,
  formatSourceLabel,
  hasActiveLibraryFilter,
  lastOrganizeReport,
  openBackupRecoverySettings,
  offlineConsentPlan,
  openProviderSettings,
  organizeOptions,
  organizePlan,
  refreshAiProviders,
  retryApplyPendingAiPlan,
  retryRuleOrganize,
  ruleOrganizeError,
  requestAiOrganizeConfirm,
  runAutoOrganize,
  setActivePage,
  setActiveView,
  setAiAllowFallback,
  setAiExcludedDomainsText,
  setAiFetchSiteInfo,
  setAiInstruction,
  setAiProviderChoice,
  setAiScope,
  setDuplicateTitleChoice,
  setOrganizeOption,
  startAiOrganize,
  toggleAiAuthorizedFallback,
  toggleAiExcludedDomain,
  toggleAiExcludedSource,
  undoLastOrganize,
  xSources,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { ProviderLogo } from "../ui/ProviderLogo";
import { TagPill } from "../ui/TagPill";

const MAX_PREVIEW = 8;
const MAX_AI_PREVIEW = 16;
const MAX_DOMAIN_CHIPS = 8;

const SCOPE_CHOICES: readonly { id: AiOrganizeScope; label: TranslationKey }[] = [
  { id: "filtered", label: "organize.filtered" },
  { id: "inbox", label: "organize.inbox" },
  { id: "all", label: "nav.all" },
];

function categoryBadgeVariant(
  category: AiServiceCategory | undefined,
): "default" | "accent" | "warning" {
  if (category === "offline-rules" || category === "local-model") return "accent";
  if (category === "cli-cloud-account" || category === "external-api") return "warning";
  return "default";
}

function scopeDisplayLabel(scope: AiOrganizeScope): string {
  if (scope === "filtered") return t("consent.scopeFiltered");
  if (scope === "inbox") return t("consent.scopeInbox");
  return t("consent.scopeAll");
}

export function OrganizePage() {
  effect(() => {
    untracked(() => {
      if (aiProvidersCheckedAt() === null) {
        void refreshAiProviders();
      }
    });
  });

  const plan = () => organizePlan();
  const summary = () => plan().summary;
  const opts = () => organizeOptions();
  const hasChanges = () => summary().totalAffectedItems > 0;
  const enabledProviders = () => aiProviderInstances().filter((p) => p.enabled);
  const selectedGoogle = () => enabledProviders().find((p) => p.id === aiProviderChoice() && p.kind === "google");
  const scopeRes = () => aiScopeResolution();
  const consent = () => aiConsentPlan();
  const offlineConsent = () => offlineConsentPlan();
  const fieldSep = () => (appLocale() === "zh-CN" ? "、" : ", ");
  const hasExclusions = () =>
    aiExcludedSourceIds().length > 0 || aiExcludedDomainsText().trim().length > 0;
  const totalExcluded = () =>
    scopeRes().excludedBySourceCount + scopeRes().excludedByDomainCount;
  const activeSourceNames = (scope = scopeRes()) => {
    const names = scope
      .availableSources.filter((s) => scope.includedSourceIds.includes(s.sourceId))
      .map((s) => s.account ? `${s.label} (${s.account})` : s.label);
    return names.length > 0 ? names.join(fieldSep()) : t("consent.noSources");
  };

  return (
    <View testID="organize-page" class="flex-1 bg-mist">
      {/* Header */}
      <View class="flex-row flex-wrap items-center justify-between border-b border-border bg-card px-5 py-4">
        <View class="max-w-full gap-1">
          <View class="flex-row flex-wrap items-center gap-2.5">
            <Text class="text-lg font-semibold text-foreground">
              {t("organize.heading")}
            </Text>
            <Badge
              label={
                hasChanges()
                  ? t("organize.eligible", { count: summary().totalAffectedItems })
                  : t("organize.clean")
              }
              variant={hasChanges() ? "accent" : "default"}
            />
          </View>
          <Text class="text-xs text-muted-foreground">
            {t("organize.hint")}
          </Text>
        </View>

        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            testID="organize-open-backups-btn"
            size="sm"
            variant="ghost"
            label={
              backupRecords().length > 0
                ? t("backup.openRecords", { count: backupRecords().length })
                : t("backup.openRecordsPlain")
            }
            onPress={() => openBackupRecoverySettings()}
          />
          <If when={canUndoOrganize()}>
            <Button
              testID="undo-auto-organize-btn"
              size="sm"
              variant="secondary"
              disabled={batchApplying()}
              label={t("organize.undo")}
              onPress={() => {
                void undoLastOrganize();
              }}
            />
          </If>
          <Button
            testID="run-auto-organize-btn"
            size="sm"
            variant="secondary"
            disabled={!hasChanges() || batchApplying()}
            label={
              batchApplying()
                ? t("organize.applying")
                : hasChanges()
                  ? t("organize.runRules", { count: summary().totalAffectedItems })
                  : t("organize.done")
            }
            onPress={() => {
              void runAutoOrganize();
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
        <If when={xSources().length}>
          <View class="flex-row items-center gap-2 rounded-xl bg-card px-3 py-2">
            <Text class="flex-1 text-xs text-sidebar-foreground">{t("x.organizeHint")}</Text>
            <Button size="sm" label={t("x.view")} onPress={() => setActiveView("x")} />
          </View>
        </If>
        {/* Rule Organize / Undo Write Failure Banner */}
        <If when={ruleOrganizeError()}>
          {(err) => (
            <View
              testID="rule-organize-error-banner"
              class="flex-row flex-wrap items-center justify-between gap-3 rounded-(--radius) border border-destructive/45 bg-card px-4 py-3"
            >
              <View class="min-w-0 flex-1 gap-0.5">
                <Text class="text-sm font-semibold text-destructive">
                  ⚠{" "}
                  {err().operation === "undo-organize"
                    ? t("organize.undoAbortedTitle")
                    : t("organize.ruleAbortedTitle")}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {t("organize.ruleAbortedHint", {
                    reason: describePersistenceError(err().error),
                  })}
                </Text>
              </View>
              <View class="flex-row items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  label={t("organize.dismiss")}
                  onPress={() => dismissRuleOrganizeError()}
                />
                <Button
                  testID="retry-rule-organize-btn"
                  size="sm"
                  variant="destructive"
                  disabled={batchApplying()}
                  label={
                    batchApplying()
                      ? t("organize.applying")
                      : err().operation === "undo-organize"
                        ? t("organize.retryUndo")
                        : t("organize.retryRules")
                  }
                  onPress={() => {
                    if (err().operation === "undo-organize") {
                      void undoLastOrganize();
                    } else {
                      void retryRuleOrganize();
                    }
                  }}
                />
              </View>
            </View>
          )}
        </If>

        {/* Completion Report Banner */}
        <If when={lastOrganizeReport()}>
          {(report) => (
            <View
              testID="organize-report-banner"
              class="flex-row flex-wrap items-center justify-between gap-3 rounded-(--radius) border border-primary/45 bg-accent px-4 py-3"
            >
              <View class="min-w-0 flex-1 gap-0.5">
                <Text class="text-sm font-semibold text-accent-foreground">
                  ✦{" "}
                  {report().mode === "ai"
                    ? t("organize.aiResult", { count: report().summary.totalAffectedItems, provider: report().providerLabel ?? t("organize.local"), time: formatRelativeTime(report().appliedAt) })
                    : t("organize.result", { count: report().summary.totalAffectedItems, time: formatRelativeTime(report().appliedAt) })}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {report().mode === "ai"
                    ? t("organize.aiDetails", { titles: report().summary.titleCleanCount }) +
                      (report().summary.staleCount ? t("organize.dead", { count: report().summary.staleCount }) : "")
                    : t("organize.stats", { tags: report().summary.tagsAddedCount, groups: report().summary.duplicateMergeCount, titles: report().summary.titleCleanCount, archived: report().summary.staleCount })}
                  {report().backupPath
                    ? t("backup.savedFile", { file: basename(report().backupPath!) })
                    : ""}
                </Text>
              </View>
              <View class="flex-row items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  label={t("backup.openRecordsPlain")}
                  onPress={() => openBackupRecoverySettings()}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={batchApplying()}
                  label={t("organize.undoThis")}
                  onPress={() => {
                    void undoLastOrganize();
                  }}
                />
              </View>
            </View>
          )}
        </If>

        {/* AI Natural-Language Semantic Organize Workspace */}
        <View
          testID="ai-organize-section"
          class="gap-3.5 rounded-(--radius) border border-primary/45 bg-card p-4"
        >
          <View class="flex-row items-start justify-between gap-3">
            <View class="flex-1 gap-1">
              <Text class="text-xs font-semibold text-primary">
                {t("organize.aiHeading")}
              </Text>
              <View class="h-px w-6 bg-primary/55" />
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("organize.aiHint")}
              </Text>
            </View>
            <View class="flex-row items-center gap-1.5">
              <Button
                testID="organize-manage-providers-btn"
                size="sm"
                variant="secondary"
                label={t("organize.manage")}
                onPress={() => openProviderSettings()}
              />
              <Button
                size="sm"
                variant="ghost"
                disabled={aiProbing()}
                label={aiProbing() ? t("settings.checking") : t("organize.recheck")}
                onPress={() => {
                  void refreshAiProviders();
                }}
              />
            </View>
          </View>

          {/* Active Provider Instance Probes (driven by Settings → 模型提供方) */}
          <If
            when={enabledProviders().length > 0}
            else={
              <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-warning/45 bg-background px-3 py-2">
                <Text class="min-w-0 flex-1 text-xs text-warning">
                  {t("organize.noProvider")}
                </Text>
                <Button
                  size="sm"
                  variant="primary"
                  label={t("organize.enable")}
                  onPress={() => openProviderSettings()}
                />
              </View>
            }
          >
            <View class="flex-row flex-wrap gap-2">
              <Each of={enabledProviders()}>
                {(inst) => {
                  const st = () => aiProviderStatuses()[inst().id];
                  const disc = () => describeProviderService(inst(), st());
                  return (
                    <View
                      role="button"
                      testID={`provider-status-${inst().id}`}
                      onPress={() => openProviderSettings(inst().id)}
                      class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-border bg-background px-3 py-1.5 hover:bg-muted/60"
                    >
                      <Badge
                        label={
                          st()?.ready
                            ? t("organize.ready")
                            : st()?.authStatus === "check_failed"
                              ? t("organize.failed")
                              : st()?.authStatus === "configured"
                                ? t("organize.pending")
                                : st()?.installed ? t("organize.auth") : t("organize.unavailable")
                        }
                        variant={
                          st()?.ready
                            ? "accent"
                            : st()?.installed
                              ? "warning"
                              : "default"
                        }
                      />
                      <Text class="text-xs font-semibold text-foreground">
                        {inst().displayName}
                      </Text>
                      <Badge
                        label={disc().categoryLabel}
                        variant={categoryBadgeVariant(disc().category)}
                      />
                      <If when={st()?.version}>
                        {(ver) => (
                          <Text class="font-mono text-xs text-muted-foreground">
                            {ver()}
                          </Text>
                        )}
                      </If>
                      <Text class="text-xs text-muted-foreground">
                        · {formatProviderRowSubtitle(inst(), st())}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </If>

          {/* Engine & Scope Row */}
          <View class="flex-row flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <View class="flex-row flex-wrap items-center gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">
                {t("organize.engine")}
              </Text>
              <Button
                testID="organize-provider-btn-auto"
                size="sm"
                variant={aiProviderChoice() === "auto" ? "primary" : "secondary"}
                label={t("organize.auto")}
                onPress={() => setAiProviderChoice("auto")}
              />
              <Each of={enabledProviders()}>
                {(inst) => (
                  <Button
                    testID={`organize-provider-btn-${inst().id}`}
                    size="sm"
                    variant={
                      aiProviderChoice() === inst().id ? "primary" : "secondary"
                    }
                    label={inst().displayName}
                    onPress={() => setAiProviderChoice(inst().id)}
                  >
                    <ProviderLogo
                      testID={`organize-provider-logo-${inst().id}`}
                      kind={inst().kind}
                      model={inst().defaultModel}
                      compact
                    />
                  </Button>
                )}
              </Each>
            </View>

            <View class="flex-row flex-wrap items-center gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">
                {t("organize.scope")}
              </Text>
              <Each of={SCOPE_CHOICES}>
                {(sc) => (
                  <Button
                    testID={`organize-scope-btn-${sc().id}`}
                    size="sm"
                    variant={aiScope() === sc().id ? "primary" : "secondary"}
                    label={t(sc().label)}
                    onPress={() => setAiScope(sc().id)}
                  />
                )}
              </Each>
            </View>
          </View>

          {/* Active library filter & mixed-record isolation notice */}
          <If when={hasActiveLibraryFilter() || scopeRes().isolatedMixedCount > 0}>
            <View
              testID="ai-scope-filter-banner"
              class="gap-1 rounded-(--radius) border border-border bg-background px-3 py-2"
            >
              <If when={hasActiveLibraryFilter() && aiScope() === "filtered"}>
                <Text class="text-xs text-foreground">
                  {t("consent.filterDefaultNotice", {
                    count: aiTargetCount(),
                    sources: activeSourceNames(),
                  })}
                </Text>
              </If>
              <If when={consent().widenedFromFilter}>
                <Text class="text-xs font-medium text-warning">
                  ⚠ {t("consent.widenedWarning")}
                </Text>
              </If>
              <If when={scopeRes().isolatedMixedCount > 0}>
                <Text class="text-xs text-primary">
                  ✓ {t("consent.isolatedMixed", { count: scopeRes().isolatedMixedCount })}
                </Text>
              </If>
            </View>
          </If>

          {/* Natural Language Instruction Box */}
          <View class="gap-2">
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-xs font-medium text-foreground">
                {t("organize.instruction")}
              </Text>
              <Text class="font-mono text-xs text-muted-foreground">
                {t("organize.target", { count: aiTargetCount() })}
              </Text>
            </View>

            <Input
              testID="ai-instruction-input"
              multiline
              value={aiInstruction()}
              placeholder={t("organize.example")}
              onChange={(e) => setAiInstruction(e.value)}
              class="min-h-20 rounded-(--radius) border border-primary/45 bg-background p-2.5 text-xs leading-5 text-foreground placeholder:text-muted-foreground"
            />

            {/* Quick NL Preset Chips */}
            <View class="flex-row flex-wrap gap-1.5">
              <Each of={AI_ORGANIZE_PRESETS}>
                {(preset) => {
                  const active = () => aiInstruction() === preset().instruction;
                  return (
                    <View
                      role="button"
                      onPress={() => setAiInstruction(preset())}
                      class="rounded-(--radius) border px-2 py-1 transition-colors"
                      classList={{
                        "border-primary bg-primary": active(),
                        "border-border bg-secondary hover:bg-accent": !active(),
                      }}
                    >
                      <Text
                        class="text-xs"
                        classList={{
                          "font-semibold text-primary-foreground": active(),
                          "text-secondary-foreground": !active(),
                        }}
                      >
                        {preset().label}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>

          {/* Pre-Run Live Disclosure Summary */}
          <View
            testID="ai-disclosure-summary"
            class="gap-1.5 rounded-(--radius) border border-border bg-background p-3"
          >
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-xs font-semibold text-foreground">
                {t("consent.summaryTitle")}
              </Text>
              <If when={consent().primaryDisclosure}>
                {(disc) => (
                  <Badge
                    label={disc().categoryLabel}
                    variant={categoryBadgeVariant(disc().category)}
                  />
                )}
              </If>
            </View>
            <View class="flex-row flex-wrap gap-1">
              <Text class="text-xs font-medium text-muted-foreground">
                {t("consent.serviceLabel")}
              </Text>
              <Text class="min-w-0 flex-1 text-xs text-foreground">
                {consent().primaryDisclosure?.serviceTarget ?? t("consent.noProviderSelected")}
              </Text>
            </View>
            <View class="flex-row flex-wrap gap-1">
              <Text class="text-xs font-medium text-muted-foreground">
                {t("consent.websiteLabel")}
              </Text>
              <Text class="min-w-0 flex-1 text-xs text-foreground">
                {consent().websiteAccessLabel}
              </Text>
            </View>
            <View class="flex-row flex-wrap gap-1">
              <Text class="text-xs font-medium text-muted-foreground">
                {t("consent.fieldsLabel")}
              </Text>
              <Text class="min-w-0 flex-1 text-xs text-foreground">
                {consent().outboundFields.join(fieldSep())}
              </Text>
            </View>
            <If when={consent().primaryDisclosure}>
              {(disc) => (
                <View class="gap-1">
                  <View class="flex-row flex-wrap gap-1">
                    <Text class="text-xs font-medium text-muted-foreground">
                      {t("consent.quotaLabel")}
                    </Text>
                    <Text class="min-w-0 flex-1 text-xs text-foreground">
                      {disc().quotaSource}
                    </Text>
                  </View>
                  <View class="flex-row flex-wrap gap-1">
                    <Text class="text-xs font-medium text-muted-foreground">
                      {t("consent.costLabel")}
                    </Text>
                    <Text class="min-w-0 flex-1 text-xs font-medium text-foreground">
                      {disc().costEstimateLabel}
                    </Text>
                  </View>
                </View>
              )}
            </If>
            <View class="flex-row flex-wrap gap-1">
              <Text class="text-xs font-medium text-muted-foreground">
                {t("consent.failoverLabel")}
              </Text>
              <Text class="min-w-0 flex-1 text-xs text-muted-foreground">
                {consent().allowFallback && consent().authorizedInstances.length > 1
                  ? t("consent.failoverAuthorized", {
                      names: consent().authorizedInstances.map((i) => i.displayName).join(" → "),
                    })
                  : t("consent.failoverLocked")}
              </Text>
            </View>
          </View>

          {/* Independent website fetch toggle + Review & Confirm button */}
          <View class="flex-row flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
              <Switch
                testID="ai-fetch-site-switch"
                disabled={!consent().webCount}
                checked={consent().fetchSiteInfo}
                onChange={(e) => setAiFetchSiteInfo(e.checked)}
                trackClass="h-5 w-9 shrink-0 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
              />
              <View class="min-w-0 flex-1 gap-0.5">
                <Text class="text-xs font-medium text-foreground">
                  {t("organize.fetch")}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {t("organize.fetchHint")}
                </Text>
              </View>
            </View>

            <View class="flex-row items-center gap-2">
              <If when={aiRunning()}>
                <Button
                  size="sm"
                  variant="destructive"
                  label={t("organize.stop")}
                  onPress={() => cancelAiOrganize()}
                />
              </If>
              <Button
                testID="start-ai-organize-btn"
                size="md"
                variant="primary"
                disabled={aiRunning() || scopeRes().baseCount === 0}
                label={
                  aiRunning()
                    ? t("organize.running")
                    : t("organize.run", { count: aiTargetCount() })
                }
                onPress={() => {
                  requestAiOrganizeConfirm();
                }}
              />
            </View>
          </View>

          {/* Pre-Execution Confirmation Panel */}
          <If when={aiConfirmOpen()}>
            <View
              testID="ai-confirm-panel"
              class="gap-3 rounded-(--radius) border-2 border-primary/60 bg-background p-4"
            >
              <View class="gap-1 border-b border-border pb-2.5">
                <Text class="text-sm font-semibold text-foreground">
                  {t("consent.confirmHeading")}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {t("consent.confirmSubtitle")}
                </Text>
              </View>

              {/* 1. Scope, Involved Accounts & Exclusions */}
              <View testID="ai-confirm-scope" class="gap-2">
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <View class="flex-row flex-wrap items-center gap-1.5">
                    <Text class="text-xs font-semibold text-foreground">
                      {t("consent.scopeLabel")}
                    </Text>
                    <Badge label={scopeDisplayLabel(aiScope())} variant="accent" />
                    <Badge
                      label={t("organize.items", { count: aiTargetCount() })}
                      variant="default"
                    />
                    <If when={totalExcluded() > 0}>
                      <Badge
                        label={t("consent.excludedBadge", { count: totalExcluded() })}
                        variant="warning"
                      />
                    </If>
                  </View>
                  <If when={hasExclusions()}>
                    <Button
                      testID="confirm-reset-exclusions-btn"
                      size="sm"
                      variant="ghost"
                      label={t("consent.resetExclusions")}
                      onPress={() => clearAiExclusions()}
                    />
                  </If>
                </View>

                <If when={consent().widenedFromFilter}>
                  <Text class="text-xs font-medium text-warning">
                    ⚠ {t("consent.widenedWarning")}
                  </Text>
                </If>
                <If when={scopeRes().isolatedMixedCount > 0}>
                  <Text class="text-xs text-primary">
                    ✓ {t("consent.isolatedMixed", { count: scopeRes().isolatedMixedCount })}
                  </Text>
                </If>

                <View class="gap-1">
                  <Text class="text-xs font-medium text-foreground">
                    {t("consent.accountsSection")}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {t("consent.accountsHint")}
                  </Text>
                  <If
                    when={scopeRes().availableSources.length > 0}
                    else={
                      <Text class="text-xs text-muted-foreground">
                        {t("consent.noSources")}
                      </Text>
                    }
                  >
                    <View class="flex-row flex-wrap gap-1.5 pt-0.5">
                      <Each of={scopeRes().availableSources}>
                        {(src) => (
                          <View
                            role="button"
                            testID={`confirm-exclude-source-${src().sourceId}`}
                            onPress={() => toggleAiExcludedSource(src().sourceId)}
                            class="flex-row items-center gap-1 rounded-(--radius) border px-2 py-1 transition-colors"
                            classList={{
                              "border-primary/45 bg-accent": !src().excluded,
                              "border-border bg-muted opacity-60": src().excluded,
                            }}
                          >
                            <Text
                              class="text-xs font-medium"
                              classList={{
                                "text-accent-foreground": !src().excluded,
                                "text-muted-foreground line-through": src().excluded,
                              }}
                            >
                              {src().excluded ? "× " : "✓ "}
                              {src().label}
                              {src().account ? ` (${src().account})` : ""} · {src().itemCount}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>

                {/* Domain Exclusion Input & Quick Chips */}
                <View class="gap-1.5 pt-1">
                  <Text class="text-xs font-medium text-foreground">
                    {t("consent.excludeDomains")}
                  </Text>
                  <Input
                    testID="confirm-exclude-domains-input"
                    value={aiExcludedDomainsText()}
                    placeholder={t("consent.excludeDomainsPlaceholder")}
                    onChange={(e) => setAiExcludedDomainsText(e.value)}
                    class="rounded-(--radius) border border-border bg-card px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground"
                  />
                  <If when={scopeRes().availableDomains.length > 0}>
                    <View class="flex-row flex-wrap gap-1.5">
                      <Each of={scopeRes().availableDomains.slice(0, MAX_DOMAIN_CHIPS)}>
                        {(dom) => (
                          <View
                            role="button"
                            testID={`confirm-exclude-domain-${dom().host}`}
                            onPress={() => toggleAiExcludedDomain(dom().host)}
                            class="rounded-(--radius) border px-2 py-0.5 transition-colors"
                            classList={{
                              "border-destructive/45 bg-destructive/10": dom().excluded,
                              "border-border bg-card hover:bg-muted": !dom().excluded,
                            }}
                          >
                            <Text
                              class="font-mono text-xs"
                              classList={{
                                "text-destructive line-through": dom().excluded,
                                "text-muted-foreground": !dom().excluded,
                              }}
                            >
                              {dom().excluded ? "× " : ""}
                              {dom().host} ({dom().count})
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>
              </View>

              {/* 2. Independent Website Fetching Toggle */}
              <View
                testID="ai-confirm-fetch"
                class="flex-row flex-wrap items-center justify-between gap-2.5 border-t border-border pt-2.5"
              >
                <View class="min-w-0 flex-1 gap-0.5">
                  <Text class="text-xs font-semibold text-foreground">
                    {t("consent.websiteLabel")}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {consent().websiteAccessLabel}
                  </Text>
                </View>
                <Switch
                  testID="confirm-fetch-switch"
                  disabled={!consent().webCount}
                  checked={consent().fetchSiteInfo}
                  onChange={(e) => setAiFetchSiteInfo(e.checked)}
                  trackClass="h-5 w-9 shrink-0 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                  thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
                />
              </View>

              {/* 3. Target Model Service & Explicit Failover Policy */}
              <View
                testID="ai-confirm-service"
                class="gap-1.5 border-t border-border pt-2.5"
              >
                <View class="flex-row flex-wrap items-center gap-2">
                  <Text class="text-xs font-semibold text-foreground">
                    {t("consent.serviceLabel")}
                  </Text>
                  <If when={consent().primaryDisclosure}>
                    {(disc) => (
                      <Badge
                        label={disc().categoryLabel}
                        variant={categoryBadgeVariant(disc().category)}
                      />
                    )}
                  </If>
                </View>
                <Text class="text-xs text-foreground">
                  {consent().primaryDisclosure?.serviceTarget ?? t("consent.noProviderSelected")}
                </Text>
                <If when={consent().primaryDisclosure?.category === "cli-cloud-account"}>
                  <Text class="text-xs text-warning">
                    ⚠ {t("consent.cliCloudNotice")}
                  </Text>
                </If>
                <Text class="text-xs text-muted-foreground">
                  {t("consent.failoverLabel")}{" "}
                  {consent().allowFallback && consent().authorizedInstances.length > 1
                    ? t("consent.failoverAuthorized", {
                        names: consent().authorizedInstances.map((i) => i.displayName).join(" → "),
                      })
                    : t("consent.failoverLocked")}
                </Text>

                <If when={consent().optionalFallbackCandidates.length > 0}>
                  <View class="gap-1.5 rounded-(--radius) border border-border bg-card p-2.5">
                    <View class="flex-row items-center justify-between gap-2">
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="text-xs font-medium text-foreground">
                          {t("consent.allowFallbackToggle")}
                        </Text>
                        <Text class="text-xs text-muted-foreground">
                          {t("consent.allowFallbackHint")}
                        </Text>
                      </View>
                      <Switch
                        testID="confirm-allow-fallback-switch"
                        checked={aiAllowFallback()}
                        onChange={(e) => setAiAllowFallback(e.checked)}
                        trackClass="h-5 w-9 shrink-0 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                        thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
                      />
                    </View>
                    <If when={aiAllowFallback()}>
                      <View class="flex-row flex-wrap gap-1.5 pt-1">
                        <Each of={consent().optionalFallbackCandidates}>
                          {(cand) => (
                            <View
                              role="button"
                              testID={`confirm-fallback-${cand().instance.id}`}
                              onPress={() => toggleAiAuthorizedFallback(cand().instance.id)}
                              class="flex-row flex-wrap items-center gap-1.5 rounded-(--radius) border px-2 py-1"
                              classList={{
                                "border-primary bg-accent": cand().authorized,
                                "border-border bg-background hover:bg-muted": !cand().authorized,
                              }}
                            >
                              <Text
                                class="text-xs font-medium"
                                classList={{
                                  "text-accent-foreground": cand().authorized,
                                  "text-foreground": !cand().authorized,
                                }}
                              >
                                {cand().authorized ? "✓ " : "○ "}
                                {cand().disclosure.serviceTarget} · {cand().disclosure.quotaSource} · {cand().disclosure.costEstimateLabel}
                              </Text>
                              <Badge
                                label={cand().disclosure.categoryLabel}
                                variant={categoryBadgeVariant(cand().disclosure.category)}
                              />
                            </View>
                          )}
                        </Each>
                      </View>
                    </If>
                  </View>
                </If>
              </View>

              {/* 4. Outbound Fields */}
              <View
                testID="ai-confirm-fields"
                class="flex-row flex-wrap gap-1 border-t border-border pt-2.5"
              >
                <Text class="text-xs font-semibold text-foreground">
                  {t("consent.fieldsLabel")}
                </Text>
                <Text class="min-w-0 flex-1 text-xs text-foreground">
                  {consent().outboundFields.join(fieldSep())}
                </Text>
              </View>

              {/* 5. Quota & Cost Source */}
              <If when={consent().primaryDisclosure}>
                {(disc) => (
                  <View
                    testID="ai-confirm-cost"
                    class="gap-1 border-t border-border pt-2.5"
                  >
                    <View class="flex-row flex-wrap gap-1">
                      <Text class="text-xs font-semibold text-foreground">
                        {t("consent.quotaLabel")}
                      </Text>
                      <Text class="min-w-0 flex-1 text-xs text-foreground">
                        {disc().quotaSource}
                      </Text>
                    </View>
                    <View class="flex-row flex-wrap gap-1">
                      <Text class="text-xs font-semibold text-foreground">
                        {t("consent.costLabel")}
                      </Text>
                      <Text class="min-w-0 flex-1 text-xs font-medium text-foreground">
                        {disc().costEstimateLabel}
                      </Text>
                    </View>
                  </View>
                )}
              </If>

              {/* 6. Confirm / Cancel Actions */}
              <View class="flex-row flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
                <Button
                  testID="confirm-ai-cancel-btn"
                  size="sm"
                  variant="secondary"
                  label={t("consent.cancelConfirm")}
                  onPress={() => cancelAiOrganizeConfirm()}
                />
                <Button
                  testID="confirm-ai-execute-btn"
                  size="md"
                  variant="primary"
                  disabled={aiRunning() || aiTargetCount() === 0}
                  label={t("consent.executeConfirm", { count: aiTargetCount() })}
                  onPress={() => {
                    void startAiOrganize();
                  }}
                />
              </View>
            </View>
          </If>

          {/* Live Progress Banner */}
          <If when={aiRunning() ? aiProgress() : null}>
            {(prog) => (
              <View class="gap-1.5 rounded-(--radius) border border-primary/35 bg-background px-3.5 py-2.5">
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-xs font-medium text-primary">
                    ✦ {prog().message}
                  </Text>
                  <Text class="font-mono text-xs text-muted-foreground">
                    {prog().done} / {prog().total}
                  </Text>
                </View>
              </View>
            )}
          </If>

          {/* AI Error Alert with instant fallback button */}
          <If when={aiError()}>
            {(errMsg) => (
              <View class="gap-2 rounded-(--radius) border border-destructive/45 bg-background p-3">
                <Text class="text-xs font-medium text-destructive">
                  ⚠ {errMsg()}
                </Text>
                <If when={selectedGoogle()}>
                  <View class="flex-row">
                    <Button
                      size="sm"
                      variant="secondary"
                      label={t("organize.google")}
                      onPress={() => openProviderSettings(selectedGoogle()?.id)}
                    />
                  </View>
                </If>
              </View>
            )}
          </If>

          {/* Pending AI Preview Diff Card */}
          <If when={aiPendingPlan()}>
            {(pending) => (
              <View
                testID="ai-preview-panel"
                class="gap-3 rounded-(--radius) border border-primary/50 bg-background p-3.5"
              >
                <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                  <View class="gap-0.5">
                    <Text class="text-sm font-semibold text-foreground">
                      {t("organize.preview", { count: pending().items.length,
                        provider: pending().providerDisplayName || (pending().providerUsed === "google"
                          ? "Google Gemini" : pending().providerUsed === "claude" ? "Claude" : "Codex (OpenAI)"),
                        status: aiRunning() ? t("organize.streaming") : "" })}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {t("organize.fetched", { count: pending().fetchedSiteCount })}
                      {pending().elapsedMs > 0
                        ? t("organize.elapsed", { seconds: (pending().elapsedMs / 1000).toFixed(1) })
                        : ""}
                      {pending().cachedHitCount > 0
                        ? t("organize.cached", { count: pending().cachedHitCount })
                        : ""}
                      {pending().deadCanonicalUrls.length > 0
                        ? t("organize.dead", { count: pending().deadCanonicalUrls.length })
                        : ""}
                      {pending().fallbackNotice
                        ? ` · ${pending().fallbackNotice?.()}`
                        : ""}
                    </Text>
                  </View>
                  <View class="flex-row items-center gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      label={t("organize.discard")}
                      onPress={() => discardPendingAiPlan()}
                    />
                    <Button
                      testID="apply-ai-plan-btn"
                      size="sm"
                      variant="primary"
                      disabled={batchApplying()}
                      label={
                        batchApplying()
                          ? t("organize.applying")
                          : t("organize.apply", { count: pending().items.length })
                      }
                      onPress={() => {
                        void applyPendingAiPlan();
                      }}
                    />
                  </View>
                </View>

                <If when={!aiRunning() && pending().skippedCount > 0}>
                  <Text class="text-xs text-destructive">
                    {t("organize.skipped", { count: pending().skippedCount })}
                  </Text>
                </If>
                <If when={aiApplyError()}>
                  {(err) => (
                    <View
                      testID="ai-apply-error-banner"
                      class="flex-row flex-wrap items-center justify-between gap-2.5 rounded-(--radius) border border-destructive/45 bg-card p-3"
                    >
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="text-xs font-semibold text-destructive">
                          ⚠ {t("organize.aiAbortedTitle")}
                        </Text>
                        <Text class="text-xs text-muted-foreground">
                          {t("organize.aiAbortedHint", {
                            reason: describePersistenceError(err().error),
                          })}
                        </Text>
                      </View>
                      <View class="flex-row items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          label={t("organize.dismiss")}
                          onPress={() => dismissAiApplyError()}
                        />
                        <Button
                          testID="retry-ai-apply-btn"
                          size="sm"
                          variant="destructive"
                          disabled={batchApplying()}
                          label={
                            batchApplying()
                              ? t("organize.applying")
                              : t("organize.retryAi")
                          }
                          onPress={() => {
                            void retryApplyPendingAiPlan();
                          }}
                        />
                      </View>
                    </View>
                  )}
                </If>

                <View class="gap-2">
                  <Each of={pending().items.slice(0, MAX_AI_PREVIEW)}>
                    {(row) => (
                      <View class="gap-1.5 rounded-(--radius) border border-border bg-card p-2.5">
                        <View class="flex-row items-start justify-between gap-2">
                          <View class="min-w-0 flex-1 gap-0.5">
                            <Text class="line-clamp-1 text-xs font-semibold text-foreground">
                              {row().afterTitle}
                            </Text>
                            <If when={row().beforeTitle !== row().afterTitle}>
                              <Text class="line-clamp-1 text-xs text-muted-foreground line-through">
                                {t("inspector.original", { title: row().beforeTitle })}
                              </Text>
                            </If>
                          </View>
                          <View class="flex-row flex-wrap items-center gap-1">
                            <TagPill
                              tag={row().category}
                              label={row().category}
                              emphasis="solid"
                            />
                            <If when={row().siteDead}>
                              <Badge
                                label={row().siteStatus ? `HTTP ${row().siteStatus}` : t("row.dead")}
                                variant="destructive"
                              />
                            </If>
                          </View>
                        </View>

                        <If when={row().summary}>
                          <Text class="text-xs text-muted-foreground">
                            「{row().summary}」
                          </Text>
                        </If>

                        <View class="flex-row flex-wrap items-center gap-1">
                          <Text class="font-mono text-xs text-muted-foreground">
                            {row().host}
                          </Text>
                          <Text class="text-xs text-muted-foreground/45">|</Text>
                          <Each of={row().afterTags}>
                            {(tg) => <TagPill tag={tg()} />}
                          </Each>
                        </View>
                      </View>
                    )}
                  </Each>

                  <If when={pending().items.length > MAX_AI_PREVIEW}>
                    <Text class="text-xs text-muted-foreground">
                      {t("organize.more", { count: pending().items.length - MAX_AI_PREVIEW })}
                    </Text>
                  </If>
                </View>
              </View>
            )}
          </If>
        </View>

        {/* Offline Fast Rule Health Dashboard Hero */}
        <View
          testID="offline-organize-section"
          class="gap-4 rounded-(--radius) border border-border bg-card p-4"
        >
          <View class="flex-row flex-wrap items-center justify-between gap-4">
            <View class="min-w-0 flex-1 gap-1">
              <View class="flex-row flex-wrap items-center gap-2">
                <Text class="text-xs font-semibold text-primary">
                  {t("organize.offline", { count: offlineConsent().webCount })}
                </Text>
                <If when={offlineConsent().primaryDisclosure}>
                  {(disc) => (
                    <Badge label={disc().categoryLabel} variant="accent" />
                  )}
                </If>
              </View>
              <View class="flex-row items-baseline gap-2 pt-1">
                <Text class="font-mono text-2xl font-semibold text-foreground">
                  {summary().healthBefore}
                </Text>
                <If when={summary().healthAfter > summary().healthBefore}>
                  <Text class="font-mono text-sm text-primary">
                    {t("organize.gain", { score: summary().healthAfter, gain: summary().healthAfter - summary().healthBefore })}
                  </Text>
                </If>
                <If when={summary().healthAfter <= summary().healthBefore}>
                  <Text class="font-mono text-sm text-muted-foreground">
                    {t("organize.score")}
                  </Text>
                </If>
              </View>
            </View>

            <Button
              testID="hero-run-organize-btn"
              size="md"
              variant="secondary"
              disabled={!hasChanges() || batchApplying()}
              label={
                batchApplying()
                  ? t("organize.applying")
                  : hasChanges()
                    ? t("organize.cleanup")
                    : t("organize.complete")
              }
              onPress={() => {
                void runAutoOrganize();
              }}
            />
          </View>

          {/* Offline Rules Pre-Run Disclosure */}
          <If when={offlineConsent().primaryDisclosure}>
            {(disc) => (
              <View
                testID="offline-disclosure-card"
                class="gap-1 rounded-(--radius) border border-border bg-background p-3"
              >
                <View class="flex-row flex-wrap gap-1">
                  <Text class="text-xs font-medium text-muted-foreground">
                    {t("consent.scopeLabel")}
                  </Text>
                  <Text class="min-w-0 flex-1 text-xs text-foreground">
                    {t("consent.offlineSummary", {
                      count: offlineConsent().webCount,
                      sources: offlineConsent().scopeResolution.includedSourceIds.length,
                    })} · {activeSourceNames(offlineConsent().scopeResolution)}
                  </Text>
                </View>
                <View class="flex-row flex-wrap gap-1">
                  <Text class="text-xs font-medium text-muted-foreground">
                    {t("consent.websiteLabel")}
                  </Text>
                  <Text class="min-w-0 flex-1 text-xs text-foreground">
                    {offlineConsent().websiteAccessLabel}
                  </Text>
                </View>
                <View class="flex-row flex-wrap gap-1">
                  <Text class="text-xs font-medium text-muted-foreground">
                    {t("consent.serviceLabel")}
                  </Text>
                  <Text class="min-w-0 flex-1 text-xs text-foreground">
                    {disc().serviceTarget}
                  </Text>
                </View>
                <View class="flex-row flex-wrap gap-1">
                  <Text class="text-xs font-medium text-muted-foreground">
                    {t("consent.fieldsLabel")}
                  </Text>
                  <Text class="min-w-0 flex-1 text-xs text-foreground">
                    {t("consent.fieldsNone")}
                  </Text>
                </View>
                <View class="flex-row flex-wrap gap-1">
                  <Text class="text-xs font-medium text-muted-foreground">
                    {t("consent.costLabel")}
                  </Text>
                  <Text class="min-w-0 flex-1 text-xs text-foreground">
                    {disc().costEstimateLabel} · {disc().quotaSource}
                  </Text>
                </View>
              </View>
            )}
          </If>

          {/* 4 Metric Tiles */}
          <View class="flex-row flex-wrap gap-2.5">
            <View class="min-w-40 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="text-xs text-muted-foreground">{t("organize.autoTags")}</Text>
              <Text class="font-mono text-lg font-semibold text-foreground">
                {t("organize.items", { count: summary().autoTagCount })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {t("organize.added", { count: summary().tagsAddedCount })}
              </Text>
            </View>

            <View class="min-w-40 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="text-xs text-muted-foreground">{t("organize.duplicates")}</Text>
              <Text class="font-mono text-lg font-semibold text-foreground">
                {t("organize.groups", { count: summary().duplicateMergeCount })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {t("organize.mergeHint")}
              </Text>
            </View>

            <View class="min-w-40 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="text-xs text-muted-foreground">{t("organize.titles")}</Text>
              <Text class="font-mono text-lg font-semibold text-foreground">
                {t("organize.items", { count: summary().titleCleanCount })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {t("organize.titlesHint")}
              </Text>
            </View>

            <View class="min-w-40 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="text-xs text-muted-foreground">{t("organize.stale")}</Text>
              <Text class="font-mono text-lg font-semibold text-foreground">
                {t("organize.items", { count: summary().staleCount })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {opts().staleAction === "hide"
                  ? t("organize.hide")
                  : t("organize.mark")}
              </Text>
            </View>
          </View>
        </View>

        {/* Module 1: Auto-Categorize & Tagging */}
        <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1 gap-1">
              <View class="flex-row items-center gap-2">
                <Text class="text-sm font-semibold text-foreground">
                  {t("organize.tagSection")}
                </Text>
                <Badge
                  label={t("organize.missing", { count: plan().autoTags.length })}
                  variant={plan().autoTags.length > 0 ? "accent" : "default"}
                />
              </View>
              <Text class="text-xs text-muted-foreground">
                {t("organize.rulesHint")}
              </Text>
            </View>
            <Switch
              checked={opts().autoTag}
              onChange={(e) => setOrganizeOption("autoTag", e.checked)}
              trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
              thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
            />
          </View>

          <If when={opts().autoTag}>
            <View class="flex-row items-center justify-between border-t border-border pt-2.5">
              <Text class="flex-1 text-xs text-muted-foreground">
                {t("organize.folders")}
              </Text>
              <Switch
                checked={opts().inferFolderTags}
                onChange={(e) =>
                  setOrganizeOption("inferFolderTags", e.checked)
                }
                trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
              />
            </View>

            <If
              when={plan().autoTags.length > 0}
              else={
                <Text class="text-xs text-muted-foreground">
                  {t("organize.tagged")}
                </Text>
              }
            >
              <View class="gap-1.5">
                <Each of={plan().autoTags.slice(0, MAX_PREVIEW)}>
                  {(act) => (
                    <View class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border bg-background px-3 py-2">
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="line-clamp-1 text-xs font-medium text-foreground">
                          {act().title}
                        </Text>
                        <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                          {act().host} · {act().reason}
                        </Text>
                      </View>
                      <View class="flex-row flex-wrap items-center gap-1">
                        <Each of={act().addedTags}>
                          {(tag) => (
                            <TagPill tag={tag()} label={`+#${tag()}`} />
                          )}
                        </Each>
                      </View>
                    </View>
                  )}
                </Each>
                <If when={plan().autoTags.length > MAX_PREVIEW}>
                  <Text class="text-xs text-muted-foreground">
                    {t("organize.moreTags", { count: plan().autoTags.length - MAX_PREVIEW })}
                  </Text>
                </If>
              </View>
            </If>
          </If>
        </View>

        {/* Module 2: Duplicate Merges */}
        <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1 gap-1">
              <View class="flex-row items-center gap-2">
                <Text class="text-sm font-semibold text-foreground">
                  {t("organize.mergeSection")}
                </Text>
                <Badge
                  label={t("organize.duplicateCount", { count: plan().duplicateMerges.length })}
                  variant={
                    plan().duplicateMerges.length > 0 ? "warning" : "default"
                  }
                />
              </View>
              <Text class="text-xs text-muted-foreground">
                {t("organize.duplicatesHint")}
              </Text>
            </View>
            <Switch
              checked={opts().mergeDuplicates}
              onChange={(e) => setOrganizeOption("mergeDuplicates", e.checked)}
              trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
              thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
            />
          </View>

          <If when={opts().mergeDuplicates}>
            <If
              when={plan().duplicateMerges.length > 0}
              else={
                <Text class="text-xs text-muted-foreground">
                  {t("organize.noDuplicates")}
                </Text>
              }
            >
              <View class="gap-2">
                <Each of={plan().duplicateMerges.slice(0, MAX_PREVIEW)}>
                  {(merge) => (
                    <View class="gap-2 rounded-(--radius) border border-border bg-background p-3">
                      <View class="flex-row items-center justify-between gap-2">
                        <Text class="line-clamp-1 flex-1 font-mono text-xs text-primary">
                          {merge().group.canonicalUrl}
                        </Text>
                        <Badge
                          label={t("organize.occurrences", { count: merge().group.variants.length })}
                          variant="default"
                        />
                      </View>
                      <View class="flex-row flex-wrap gap-1.5">
                        <Each of={merge().group.variants}>
                          {(variant) => {
                            const selected = () =>
                              merge().chosenTitle === variant().title;
                            return (
                              <View
                                role="button"
                                onPress={() =>
                                  setDuplicateTitleChoice(
                                    merge().group.itemId,
                                    variant().title,
                                  )
                                }
                                class="flex-row items-center gap-1.5 rounded-(--radius) border px-2 py-1"
                                classList={{
                                  "border-primary bg-primary": selected(),
                                  "border-border bg-card hover:bg-accent":
                                    !selected(),
                                }}
                              >
                                <Text
                                  class="text-xs"
                                  classList={{
                                    "font-semibold text-primary-foreground":
                                      selected(),
                                    "text-foreground": !selected(),
                                  }}
                                >
                                  {selected() ? "✓ " : ""}
                                  {variant().title}
                                </Text>
                                <Text
                                  class="text-xs"
                                  classList={{
                                    "text-primary-foreground/75": selected(),
                                    "text-muted-foreground": !selected(),
                                  }}
                                >
                                  [{formatSourceLabel(variant().sourceId)}]
                                </Text>
                              </View>
                            );
                          }}
                        </Each>
                      </View>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </If>
        </View>

        {/* Module 3: Title Cleanup */}
        <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1 gap-1">
              <View class="flex-row items-center gap-2">
                <Text class="text-sm font-semibold text-foreground">
                  {t("organize.cleanSection")}
                </Text>
                <Badge
                  label={t("organize.toClean", { count: plan().titleCleanups.length })}
                  variant={
                    plan().titleCleanups.length > 0 ? "accent" : "default"
                  }
                />
              </View>
              <Text class="text-xs text-muted-foreground">
                {t("organize.cleanHint")}
              </Text>
            </View>
            <Switch
              checked={opts().cleanTitles}
              onChange={(e) => setOrganizeOption("cleanTitles", e.checked)}
              trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
              thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
            />
          </View>

          <If when={opts().cleanTitles}>
            <If
              when={plan().titleCleanups.length > 0}
              else={
                <Text class="text-xs text-muted-foreground">
                  {t("organize.cleaned")}
                </Text>
              }
            >
              <View class="gap-1.5">
                <Each of={plan().titleCleanups.slice(0, MAX_PREVIEW)}>
                  {(item) => (
                    <View class="gap-1 rounded-(--radius) border border-border bg-background px-3 py-2">
                      <View class="flex-row items-center justify-between gap-2">
                        <Text class="line-clamp-1 flex-1 text-xs text-muted-foreground line-through">
                          {item().before}
                        </Text>
                        <Badge label={item().reason} variant="default" />
                      </View>
                      <Text class="line-clamp-1 text-xs font-semibold text-primary">
                        → {item().after}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </If>
        </View>

        {/* Module 4: Stale / Temp / Dead Triage */}
        <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1 gap-1">
              <View class="flex-row items-center gap-2">
                <Text class="text-sm font-semibold text-foreground">
                  {t("organize.staleSection")}
                </Text>
                <Badge
                  label={t("organize.toProcess", { count: plan().staleItems.length })}
                  variant={
                    plan().staleItems.length > 0 ? "destructive" : "default"
                  }
                />
              </View>
              <Text class="text-xs text-muted-foreground">
                {t("organize.staleHint")}
              </Text>
            </View>
            <Switch
              checked={opts().handleStale}
              onChange={(e) => setOrganizeOption("handleStale", e.checked)}
              trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
              thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
            />
          </View>

          <If when={opts().handleStale}>
            <View class="flex-row items-center justify-between border-t border-border pt-2.5">
              <Text class="text-xs text-muted-foreground">{t("organize.policy")}</Text>
              <View class="flex-row gap-2">
                <Button
                  size="sm"
                  variant={opts().staleAction === "tag" ? "primary" : "secondary"}
                  label={t("organize.markChoice")}
                  onPress={() => setOrganizeOption("staleAction", "tag")}
                />
                <Button
                  size="sm"
                  variant={opts().staleAction === "hide" ? "primary" : "secondary"}
                  label={t("organize.hideChoice")}
                  onPress={() => setOrganizeOption("staleAction", "hide")}
                />
              </View>
            </View>

            <If
              when={plan().staleItems.length > 0}
              else={
                <Text class="text-xs text-muted-foreground">
                  {t("organize.noStale")}
                </Text>
              }
            >
              <View class="gap-1.5">
                <Each of={plan().staleItems.slice(0, MAX_PREVIEW)}>
                  {(stale) => (
                    <View class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border bg-background px-3 py-2">
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="line-clamp-1 text-xs font-medium text-foreground">
                          {stale().title}
                        </Text>
                        <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                          {stale().url}
                        </Text>
                      </View>
                      <Badge label={stale().reason} variant="destructive" />
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
