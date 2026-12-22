import { computed, effect, platform, Scroll, signal, Text, untracked, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { formatDateTime, formatRelativeTime } from "../components/format";
import { MetadataImportBanner } from "../components/MetadataImportBanner";
import {
  DEFAULT_QUICK_SHORTCUT,
  formatShortcut,
  QUICK_SHORTCUT_PRESETS,
  shortcutFromKeyEvent,
} from "../core/shortcut";
import {
  AI_PROVIDER_KIND_META,
  AI_PROVIDER_KINDS,
  buildLoginCommand,
  formatCheckedAgo,
  formatProviderRowSubtitle,
  providerText,
  googleConfigIssue,
  type AiProviderInstance,
} from "../core/ai-providers";
import {
  summarizeMetaFields,
  type DedupeConflict,
  type DedupeConflictField,
  type DedupeConflictResolution,
} from "../core/dedupe-migration";
import {
  addAiProviderInstance,
  aiProbing,
  aiProviderInstances,
  aiProvidersCheckedAt,
  aiProviderStatuses,
  appLocale,
  applyNormalizeRuleChange,
  autoTagError,
  backupExportPreview,
  backupRecords,
  backupRecordsLoading,
  batchApplying,
  cancelNormalizeRuleChange,
  copyProviderLoginCommand,
  dedupeConflictChoices,
  dedupeRollbackHistory,
  describePersistenceError,
  dismissAutoTagError,
  dismissRestoreError,
  clearCredentialSaveError,
  credentialAvailability,
  credentialSaveError,
  credentialSaving,
  deleteProviderApiKey,
  effectivePreviewNormalizeOptions,
  exportBackup,
  formatBackupKindLabel,
  inAppSearchDisplay,
  latestDedupeRollback,
  loginGoogleProvider,
  openExportDialog,
  pendingLegacyMigrationProviders,
  pendingNormalizePreview,
  pickAndImportFiles,
  proposeNormalizeOptions,
  providerCredentialState,
  quickShortcut,
  quickShortcutDisplay,
  quickShortcutError,
  quickShortcutRegistered,
  quickShortcutStatus,
  rebindQuickShortcut,
  refreshAiProviders,
  refreshBackupRecords,
  removeAiProviderInstance,
  resetAiProviderInstance,
  resetQuickShortcut,
  restoreBackupRecord,
  restoreError,
  retryAutoTagRules,
  retryRestoreBackup,
  retryMigrateProviderApiKey,
  rollbackNormalizeRuleChange,
  runAutoTagRules,
  saveProviderApiKey,
  selectedProviderId,
  setActivePage,
  setAppLocale,
  setDedupeConflictChoice,
  setSelectedProviderId,
  setSettingsSection,
  setSyncIntervalSec,
  settingsSection,
  syncIntervalSec,
  toggleAiProviderEnabled,
  updateAiProviderInstance,
  usePendingLegacyKeyForSession,
  type SettingsSection,
} from "../store";
import type { CredentialBackendKind } from "../core/credential-store";
import { Badge, Kbd } from "../ui/Badge";
import { Button } from "../ui/Button";
import { ProviderLogo } from "../ui/ProviderLogo";

const INTERVALS = [30, 60, 180, 300] as const;

const SECTION_LABELS = {
  providers: "settings.providers",
  sync: "settings.sync",
  general: "settings.general",
} as const;

function credentialBackendLabel(backend: CredentialBackendKind): string {
  if (backend === "macos-keychain") return t("settings.backendMacos");
  if (backend === "windows-credential-manager") {
    return t("settings.backendWindows");
  }
  if (backend === "linux-secret-service") return t("settings.backendLinux");
  return t("settings.backendGeneric");
}

function credentialBadgeLabel(
  mode: ReturnType<typeof providerCredentialState>["mode"],
  backend: CredentialBackendKind,
): string {
  if (mode === "keychain") return credentialBackendLabel(backend);
  if (mode === "session") return t("settings.keyBadgeSession");
  if (mode === "keychain-missing") return t("settings.keyBadgeMissing");
  if (mode === "legacy-failed") return t("settings.keyBadgeMigrationFailed");
  return t("settings.keyBadgeNone");
}

function credentialBadgeVariant(
  mode: ReturnType<typeof providerCredentialState>["mode"],
): "default" | "accent" | "warning" | "destructive" {
  if (mode === "keychain") return "accent";
  if (mode === "session") return "warning";
  if (mode === "keychain-missing" || mode === "legacy-failed") {
    return "destructive";
  }
  return "default";
}

export function SettingsPage() {
  const showAddPicker = signal(false);
  const confirmingRestoreId = signal<string | null>(null);
  const apiKeyDraft = signal("");
  const editingApiKey = signal(false);
  const revealApiKeyDraft = signal(false);
  const shortcutEditing = signal(false);
  const shortcutDraft = signal("");
  const shortcutCaptureError = signal<string | null>(null);

  const applyCustomShortcut = async (raw: string) => {
    shortcutCaptureError.set(null);
    const ok = await rebindQuickShortcut(raw);
    if (ok) {
      shortcutDraft.set("");
      shortcutEditing.set(false);
    }
  };

  effect(() => {
    untracked(() => {
      if (aiProvidersCheckedAt() === null) {
        void refreshAiProviders();
      }
    });
  });

  effect(() => {
    if (settingsSection() === "general") {
      untracked(() => {
        void refreshBackupRecords();
      });
    }
  });

  const selectedProvider = computed<AiProviderInstance | null>(() => {
    const list = aiProviderInstances();
    const sel = selectedProviderId();
    return list.find((p) => p.id === sel) ?? list[0] ?? null;
  });

  // Always clear unsaved secret drafts and reset masking when switching providers.
  effect(() => {
    selectedProvider()?.id;
    untracked(() => {
      apiKeyDraft.set("");
      editingApiKey.set(false);
      revealApiKeyDraft.set(false);
      clearCredentialSaveError();
    });
  });

  const handleSaveApiKey = async (
    providerId: string,
    mode: "keychain" | "session",
  ) => {
    const raw = apiKeyDraft().trim();
    if (!raw) return;
    const res = await saveProviderApiKey(providerId, raw, mode);
    if (res.ok) {
      apiKeyDraft.set("");
      editingApiKey.set(false);
      revealApiKeyDraft.set(false);
    }
  };

  const readyProviderCount = computed<number>(() => {
    const statuses = aiProviderStatuses();
    return aiProviderInstances().filter((i) => i.enabled && statuses[i.id]?.ready)
      .length;
  });

  const switchRow = (
    title: string,
    desc: string,
    checked: () => boolean,
    onChange: (next: boolean) => void,
    testID?: string,
  ) => (
    <View class="flex-row items-center justify-between gap-4 border-b border-border py-3">
      <View class="flex-1 gap-0.5">
        <Text class="text-sm font-medium text-foreground">{title}</Text>
        <Text class="text-xs text-muted-foreground">{desc}</Text>
      </View>
      <Switch
        testID={testID}
        checked={checked()}
        onChange={(e) => onChange(e.checked)}
        trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
        thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
      />
    </View>
  );

  const conflictFieldLabel = (field: DedupeConflictField): string => {
    if (field === "tags") return t("dedupe.fieldTags");
    if (field === "note") return t("dedupe.fieldNote");
    if (field === "starred") return t("dedupe.fieldStarred");
    if (field === "title") return t("dedupe.fieldTitle");
    return t("dedupe.fieldHidden");
  };

  const formatMetaSummary = (meta?: import("../core/types").UserItemMeta): string => {
    const s = summarizeMetaFields(meta);
    if (!s.hasAny) return t("dedupe.metaEmpty");
    const parts: string[] = [];
    if (s.starred) parts.push(`★ ${t("dedupe.metaStarred")}`);
    if (s.tags.length > 0) parts.push(s.tags.map((tag) => `#${tag}`).join(" "));
    if (s.note) parts.push(t("dedupe.metaNote", { note: s.note }));
    if (s.title) parts.push(t("dedupe.metaTitle", { title: s.title }));
    if (s.hidden) parts.push(t("dedupe.metaHidden"));
    return parts.join(" · ");
  };

  const activeResolutionFor = (c: DedupeConflict): DedupeConflictResolution =>
    dedupeConflictChoices()[c.id] ?? c.defaultResolution;

  const navItem = (
    section: SettingsSection,
    icon: string,
    badgeCount?: () => number,
  ) => {
    const active = () => settingsSection() === section;
    return (
      <View
        testID={`settings-tab-${section}`}
        role="button"
        onPress={() => setSettingsSection(section)}
        class="flex-row items-center justify-between rounded-(--radius) border-l-2 px-2.5 py-2 transition-colors"
        classList={{
          "border-primary bg-accent": active(),
          "border-transparent hover:bg-muted/80": !active(),
        }}
      >
        <View class="flex-row items-center gap-2">
          <Text
            class="w-4 text-center text-xs"
            classList={{
              "text-primary": active(),
              "text-muted-foreground": !active(),
            }}
          >
            {icon}
          </Text>
          <Text
            class="text-xs"
            classList={{
              "font-semibold text-accent-foreground": active(),
              "font-medium text-foreground": !active(),
            }}
          >
            {t(SECTION_LABELS[section])}
          </Text>
        </View>
        <If when={badgeCount && badgeCount() > 0}>
          <Text class="font-mono text-xs text-muted-foreground">
            {badgeCount ? badgeCount() : 0}
          </Text>
        </If>
      </View>
    );
  };

  return (
    <View testID="settings-page" class="flex-1 bg-mist">
      {/* Header breadcrumb (matches T3 Code `设置 / 模型提供方`) */}
      <View class="flex-row flex-wrap items-center justify-between border-b border-border bg-card px-5 py-4">
        <View class="gap-1">
          <View class="flex-row items-center gap-2">
            <Text class="text-lg font-semibold text-foreground">
              {t("nav.settings")}
            </Text>
            <Text class="text-sm text-muted-foreground">/</Text>
            <Text class="text-base font-semibold text-primary">
              {t(SECTION_LABELS[settingsSection()])}
            </Text>
          </View>
          <Text class="text-xs text-muted-foreground">
            {t("settings.description")}
          </Text>
        </View>
        <Button
          size="sm"
          variant="ghost"
          label={t("actions.back")}
          onPress={() => setActivePage("library")}
        />
      </View>

      {/* 2-Column T3-style Settings workspace */}
      <View class="min-h-0 flex-1 flex-row">
        {/* Left Settings Sub-Nav */}
        <View class="w-44 shrink-0 gap-4 border-r border-border bg-card/55 p-3">
          <View class="gap-1">
            <Text class="px-2 pb-0.5 text-xs font-medium text-muted-foreground">
              {t("settings.models")}
            </Text>
            {navItem("providers", "✦", () => readyProviderCount())}
          </View>
          <View class="gap-1">
            <Text class="px-2 pb-0.5 text-xs font-medium text-muted-foreground">
              {t("settings.library")}
            </Text>
            {navItem("sync", "⟳")}
            {navItem("general", "⚙")}
          </View>
        </View>

        {/* Right Settings Content */}
        <Scroll class="min-w-0 flex-1" contentClass="gap-5 p-5">
          {/* === Section 1: AI Model Providers (T3 Code Style) === */}
          <If when={settingsSection() === "providers"}>
            <View testID="settings-providers-section" class="gap-4">
              {/* Top Section Title + Quick Add + Last Checked Refresh */}
              <View class="flex-row items-center justify-between gap-2">
                <View class="flex-row items-center gap-2">
                  <Text class="text-sm font-semibold text-foreground">
                    {t("settings.providers")}
                  </Text>
                  <View
                    testID="add-provider-top-btn"
                    role="button"
                    onPress={() => showAddPicker.set(!showAddPicker())}
                    class="h-6 w-6 items-center justify-center rounded-(--radius) border border-border bg-card hover:bg-accent"
                  >
                    <Text class="text-xs font-semibold text-foreground">＋</Text>
                  </View>
                </View>

                <View
                  testID="refresh-providers-btn"
                  role="button"
                  onPress={() => {
                    void refreshAiProviders();
                  }}
                  class="flex-row items-center gap-1.5 rounded-(--radius) px-2 py-1 hover:bg-muted"
                >
                  <Text class="text-xs text-muted-foreground">
                    {aiProbing()
                      ? t("settings.checkingProviders")
                      : `⟳ ${formatCheckedAgo(aiProvidersCheckedAt())}`}
                  </Text>
                </View>
              </View>

              {/* Global warning when legacy plaintext API keys could not migrate on startup */}
              <If when={pendingLegacyMigrationProviders().length > 0}>
                <View
                  testID="credential-migration-warning"
                  class="gap-2 rounded-(--radius) border border-destructive/40 bg-destructive/10 px-4 py-3"
                >
                  <Text class="text-xs font-semibold text-destructive">
                    {t("settings.keyMigrationBannerTitle", {
                      count: pendingLegacyMigrationProviders().length,
                    })}
                  </Text>
                  <Text class="text-xs text-foreground/85">
                    {t("settings.keyMigrationBannerBody")}
                  </Text>
                  <View class="flex-row flex-wrap gap-1.5">
                    <Each of={pendingLegacyMigrationProviders()} key={(inst) => inst.id}>
                      {(failedInst) => (
                        <Button
                          testID={`jump-failed-migration-${failedInst().id}`}
                          size="sm"
                          variant="secondary"
                          label={t("settings.keyReviewProvider", {
                            name: failedInst().displayName,
                          })}
                          onPress={() => setSelectedProviderId(failedInst().id)}
                        />
                      )}
                    </Each>
                  </View>
                </View>
              </If>

              {/* Unified Provider Instance List Card */}
              <View class="overflow-hidden rounded-(--radius) border border-border bg-card">
                <Each of={aiProviderInstances()} key={(inst) => inst.id}>
                  {(inst) => {
                    const status = () => aiProviderStatuses()[inst().id];
                    const selected = () => selectedProvider()?.id === inst().id;

                    return (
                      <View
                        testID={`provider-row-${inst().id}`}
                        class="flex-row items-center justify-between gap-3 border-b border-border px-4 py-3 transition-colors"
                        classList={{
                          "bg-accent/70": selected(),
                          "hover:bg-muted/55": !selected(),
                        }}
                      >
                        <View
                          role="button"
                          onPress={() => setSelectedProviderId(inst().id)}
                          class="min-w-0 flex-1 flex-row items-center gap-3"
                        >
                          <ProviderLogo
                            testID={`provider-logo-${inst().id}`}
                            kind={inst().kind}
                            model={inst().defaultModel}
                          />

                          <View class="min-w-0 flex-1 gap-0.5">
                            <View class="flex-row items-center gap-2">
                              <Text
                                class="line-clamp-1 text-sm font-semibold"
                                classList={{
                                  "text-foreground": inst().enabled,
                                  "text-muted-foreground": !inst().enabled,
                                }}
                              >
                                {inst().displayName}
                              </Text>
                              <If when={status()?.version}>
                                {(ver) => (
                                  <Text class="font-mono text-xs text-muted-foreground">
                                    {ver()}
                                  </Text>
                                )}
                              </If>
                              <If when={inst().enabled && status()?.ready}>
                                <View class="h-1.5 w-1.5 rounded-full bg-success" />
                              </If>
                            </View>
                            <Text class="line-clamp-1 text-xs text-muted-foreground">
                              {formatProviderRowSubtitle(inst(), status())}
                            </Text>
                          </View>
                        </View>

                        <Switch
                          testID={`provider-switch-${inst().id}`}
                          checked={inst().enabled}
                          onChange={(e) =>
                            toggleAiProviderEnabled(inst().id, e.checked)
                          }
                          trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                          thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
                        />
                      </View>
                    );
                  }}
                </Each>

                {/* Bottom "+ 添加提供方" row (matches T3 Code card footer) */}
                <View
                  testID="add-provider-btn"
                  role="button"
                  onPress={() => showAddPicker.set(!showAddPicker())}
                  class="flex-row items-center justify-between px-4 py-2.5 hover:bg-muted/60"
                >
                  <Text class="text-xs font-medium text-primary">
                    {t("settings.addProvider")}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {showAddPicker() ? t("settings.collapse") : t("settings.chooseType")}
                  </Text>
                </View>

                {/* Inline Add Provider Type Picker */}
                <If when={showAddPicker()}>
                  <View
                    testID="add-provider-picker"
                    class="gap-2 border-t border-border bg-background/80 p-3.5"
                  >
                    <Text class="text-xs font-medium text-muted-foreground">
                      {t("settings.chooseProvider")}
                    </Text>
                    <View class="flex-row flex-wrap gap-2">
                      <Each of={AI_PROVIDER_KINDS}>
                        {(kind) => {
                          const meta = () => AI_PROVIDER_KIND_META[kind()];
                          return (
                            <View
                              testID={`add-provider-kind-${kind()}`}
                              role="button"
                              onPress={() => {
                                addAiProviderInstance(kind());
                                showAddPicker.set(false);
                              }}
                              class="min-w-52 flex-1 gap-1 rounded-(--radius) border border-border bg-card p-2.5 hover:border-primary hover:bg-accent/50"
                            >
                              <View class="flex-row items-center gap-2">
                                <ProviderLogo
                                  testID={`add-provider-logo-${kind()}`}
                                  kind={kind()}
                                  compact
                                />
                                <Text class="text-xs font-semibold text-foreground">
                                  {meta().label}
                                </Text>
                              </View>
                              <Text class="text-xs text-muted-foreground">
                                {meta().description}
                              </Text>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  </View>
                </If>
              </View>

              {/* Selected Provider Detail Configuration Card */}
              <If when={selectedProvider()}>
                {(prov) => {
                  const status = () => aiProviderStatuses()[prov().id];
                  const meta = () => AI_PROVIDER_KIND_META[prov().kind];
                  const configIssue = () => googleConfigIssue(prov(), aiProviderInstances());
                  const loginCmd = () => configIssue() || status()?.authStatus === "not_installed"
                    ? undefined : buildLoginCommand(prov(), status()?.path);

                  return (
                    <View
                      testID="provider-detail-card"
                      class="overflow-hidden rounded-(--radius) border border-border bg-card"
                    >
                      {/* Detail header */}
                      <View class="flex-row items-center justify-between gap-3 border-b border-border px-4 py-3">
                        <View class="flex-row items-center gap-2.5">
                          <ProviderLogo
                            testID="provider-detail-logo"
                            kind={prov().kind}
                            model={prov().defaultModel}
                          />
                          <View class="gap-0.5">
                            <Text class="text-sm font-semibold text-foreground">
                              {prov().displayName}
                            </Text>
                            <Text class="text-xs text-muted-foreground">
                              {meta().label}
                            </Text>
                          </View>
                        </View>

                        <View class="flex-row items-center gap-1.5">
                          <If when={status()?.version}>
                            {(ver) => (
                              <Badge label={ver()} variant="default" />
                            )}
                          </If>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={aiProbing()}
                            testID="provider-check-btn"
                            label={aiProbing() ? t("settings.checking") : t("settings.check")}
                            onPress={() => {
                              void refreshAiProviders(prov().id);
                            }}
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            label={t("settings.reset")}
                            onPress={() => {
                              apiKeyDraft.set("");
                              editingApiKey.set(false);
                              revealApiKeyDraft.set(false);
                              clearCredentialSaveError();
                              resetAiProviderInstance(prov().id);
                            }}
                          />
                          <If
                            when={
                              !prov().builtIn ||
                              aiProviderInstances().length > 1
                            }
                          >
                            <Button
                              testID="remove-provider-btn"
                              size="sm"
                              variant="ghost"
                              label={t("actions.remove")}
                              onPress={() =>
                                removeAiProviderInstance(prov().id)
                              }
                            />
                          </If>
                        </View>
                      </View>

                      <View class="gap-4 p-4">
                        {/* Status & Auth Identity */}
                        <View class="gap-1.5 border-b border-border pb-3.5">
                          <Text class="text-xs font-semibold text-foreground">
                            {t("settings.status")}
                          </Text>
                          <If
                            when={prov().enabled}
                            else={
                              <Text class="text-xs text-muted-foreground">
                                {t("settings.disabled")}
                              </Text>
                            }
                          >
                            <If
                              when={status()?.ready}
                              else={
                                <View class="gap-2">
                                  <Text class="text-xs text-warning">
                                    {configIssue() || providerText(status()?.hint ?? "") ||
                                      (aiProbing() ? t("settings.checkingLong") : t("settings.checkHint"))}
                                  </Text>
                                  <If when={prov().kind === "google" && loginCmd()}>
                                    <View class="gap-2">
                                      <Text class="text-xs text-muted-foreground">
                                        {t("settings.loginHelp")}
                                      </Text>
                                      <View class="flex-row">
                                        <Button
                                          testID="google-login-btn"
                                          label={t("settings.login")}
                                          size="sm"
                                          variant="primary"
                                          disabled={!status()?.path || aiProbing()}
                                          onPress={() => { void loginGoogleProvider(prov().id); }}
                                        />
                                      </View>
                                    </View>
                                  </If>
                                  <If when={loginCmd()}>
                                    {(cmd) => (
                                      <View class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-background px-3 py-1.5">
                                        <Text class="flex-1 font-mono text-xs text-foreground">
                                          {prov().kind === "google" ? t("settings.accountDir", { path: prov().configDir || "~" }) : cmd()}
                                        </Text>
                                        <Button
                                          size="sm"
                                          variant="secondary"
                                          testID="copy-provider-login-btn"
                                          label={t("settings.copyLogin")}
                                          onPress={() => {
                                            void copyProviderLoginCommand(
                                              cmd(),
                                            );
                                          }}
                                        />
                                      </View>
                                    )}
                                  </If>
                                </View>
                              }
                            >
                              <View class="gap-1">
                                <View class="flex-row flex-wrap items-center gap-1.5">
                                  <Text class="text-xs text-muted-foreground">
                                    {t("settings.identity")}
                                  </Text>
                                  <If when={status()?.identity}>
                                    {(ident) => (
                                      <Text class="font-mono text-xs font-semibold text-foreground">
                                        {ident()}
                                      </Text>
                                    )}
                                  </If>
                                  <If
                                    when={
                                      status()?.identity &&
                                      status()?.authMethodLabel
                                    }
                                  >
                                    <Text class="text-xs text-muted-foreground">
                                      ·
                                    </Text>
                                  </If>
                                  <Text class="text-xs font-medium text-success">
                                    {providerText(status()?.authMethodLabel ?? "") || t("settings.ready")}
                                  </Text>
                                </View>
                                <If when={status()?.path}>
                                  {(p) => (
                                    <Text class="font-mono text-xs text-muted-foreground">
                                      {t("settings.path", { path: p() })}
                                    </Text>
                                  )}
                                </If>
                              </View>
                            </If>
                          </If>
                        </View>

                        {/* Display Name */}
                        <View class="flex-row items-center justify-between gap-4 border-b border-border pb-3.5">
                          <View class="w-44 shrink-0 gap-0.5">
                            <Text class="text-xs font-semibold text-foreground">
                              {t("settings.displayName")}
                            </Text>
                            <Text class="text-xs text-muted-foreground">
                              {t("settings.nameHint")}
                            </Text>
                          </View>
                          <Input
                            testID="provider-display-name-input"
                            value={prov().displayName}
                            placeholder={meta().defaultName}
                            onChange={(e) =>
                              updateAiProviderInstance(prov().id, {
                                displayName: e.value,
                              })
                            }
                            class="flex-1 rounded-(--radius) border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                          />
                        </View>

                        {/* Default Model */}
                        <View class="flex-row items-center justify-between gap-4 border-b border-border pb-3.5">
                          <View class="w-44 shrink-0 gap-0.5">
                            <Text class="text-xs font-semibold text-foreground">
                              {t("settings.model")}
                            </Text>
                            <Text class="text-xs text-muted-foreground">
                              {t("settings.modelHint")}
                            </Text>
                          </View>
                          <Input
                            testID="provider-model-input"
                            value={prov().defaultModel ?? ""}
                            placeholder={meta().modelPlaceholder}
                            onChange={(e) =>
                              updateAiProviderInstance(prov().id, {
                                defaultModel: e.value.trim() || undefined,
                              })
                            }
                            class="flex-1 rounded-(--radius) border border-border bg-background px-2.5 py-1.5 text-xs text-foreground"
                          />
                        </View>

                        {/* CLI-specific multi-account isolation & binary override */}
                        <If
                          when={prov().kind !== "openai-compatible"}
                          else={
                            <View class="gap-3.5">
                              <View class="flex-row items-center justify-between gap-4 border-b border-border pb-3.5">
                                <View class="w-44 shrink-0 gap-0.5">
                                  <Text class="text-xs font-semibold text-foreground">
                                    {t("settings.apiBase")}
                                  </Text>
                                  <Text class="text-xs text-muted-foreground">
                                    {t("settings.apiHint")}
                                  </Text>
                                </View>
                                <Input
                                  testID="provider-api-url-input"
                                  value={prov().apiBaseUrl ?? ""}
                                  placeholder={t("settings.apiExample")}
                                  onChange={(e) =>
                                    updateAiProviderInstance(prov().id, {
                                      apiBaseUrl: e.value.trim() || undefined,
                                    })
                                  }
                                  class="flex-1 rounded-(--radius) border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
                                />
                              </View>
                              <View
                                testID="provider-api-key-section"
                                class="flex-row items-start justify-between gap-4"
                              >
                                <View class="w-44 shrink-0 gap-1">
                                  <Text class="text-xs font-semibold text-foreground">
                                    {t("settings.apiKey")}
                                  </Text>
                                  <View
                                    testID="provider-api-key-status"
                                    class="flex-row flex-wrap items-center gap-1"
                                  >
                                    <Badge
                                      label={credentialBadgeLabel(
                                        providerCredentialState(prov().id).mode,
                                        providerCredentialState(prov().id)
                                          .backend,
                                      )}
                                      variant={credentialBadgeVariant(
                                        providerCredentialState(prov().id).mode,
                                      )}
                                    />
                                  </View>
                                  <Text class="text-xs text-muted-foreground">
                                    {t("settings.keyHint")}
                                  </Text>
                                </View>

                                <View class="min-w-0 flex-1 gap-2">
                                  {/* Case 1: Legacy plaintext key failed migration */}
                                  <If
                                    when={
                                      providerCredentialState(prov().id).mode ===
                                        "legacy-failed" && !editingApiKey()
                                    }
                                  >
                                    <View
                                      testID="provider-key-migration-banner"
                                      class="gap-2 rounded-(--radius) border border-destructive/40 bg-destructive/10 p-3"
                                    >
                                      <Text class="text-xs font-medium text-destructive">
                                        {t("settings.keyMigrationFailedDesc")}
                                      </Text>
                                      <View class="flex-row flex-wrap items-center gap-1.5">
                                        <View class="rounded-(--radius) border border-border bg-background px-2.5 py-1">
                                          <Text class="font-mono text-xs text-muted-foreground">
                                            ••••••••••••
                                          </Text>
                                        </View>
                                        <Button
                                          testID="retry-migrate-api-key-btn"
                                          size="sm"
                                          variant="primary"
                                          disabled={credentialSaving()}
                                          label={t("settings.keyRetryMigrate")}
                                          onPress={() => {
                                            void retryMigrateProviderApiKey(
                                              prov().id,
                                            );
                                          }}
                                        />
                                        <Button
                                          testID="use-legacy-session-btn"
                                          size="sm"
                                          variant="secondary"
                                          disabled={credentialSaving()}
                                          label={t("settings.keyUseSessionOnly")}
                                          onPress={() => {
                                            void usePendingLegacyKeyForSession(
                                              prov().id,
                                            );
                                          }}
                                        />
                                        <Button
                                          testID="replace-api-key-btn"
                                          size="sm"
                                          variant="secondary"
                                          disabled={credentialSaving()}
                                          label={t("settings.keyReplace")}
                                          onPress={() => {
                                            apiKeyDraft.set("");
                                            revealApiKeyDraft.set(false);
                                            editingApiKey.set(true);
                                          }}
                                        />
                                        <Button
                                          testID="delete-api-key-btn"
                                          size="sm"
                                          variant="destructive"
                                          disabled={credentialSaving()}
                                          label={t("settings.keyDelete")}
                                          onPress={() => {
                                            void deleteProviderApiKey(prov().id);
                                          }}
                                        />
                                      </View>
                                    </View>
                                  </If>

                                  {/* Case 2: Key stored in OS credential store or session memory (masked summary) */}
                                  <If
                                    when={
                                      (providerCredentialState(prov().id).mode ===
                                        "keychain" ||
                                        providerCredentialState(prov().id)
                                          .mode === "session") &&
                                      !editingApiKey()
                                    }
                                  >
                                    <View class="gap-1.5">
                                      <View
                                        testID="provider-api-key-masked"
                                        class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border bg-background px-2.5 py-1.5"
                                      >
                                        <Text class="font-mono text-xs text-foreground">
                                          ••••••••••••
                                        </Text>
                                        <View class="flex-row items-center gap-1.5">
                                          <Button
                                            testID="replace-api-key-btn"
                                            size="sm"
                                            variant="secondary"
                                            disabled={credentialSaving()}
                                            label={t("settings.keyReplace")}
                                            onPress={() => {
                                              apiKeyDraft.set("");
                                              revealApiKeyDraft.set(false);
                                              clearCredentialSaveError();
                                              editingApiKey.set(true);
                                            }}
                                          />
                                          <Button
                                            testID="delete-api-key-btn"
                                            size="sm"
                                            variant="destructive"
                                            disabled={credentialSaving()}
                                            label={t("settings.keyDelete")}
                                            onPress={() => {
                                              void deleteProviderApiKey(
                                                prov().id,
                                              );
                                            }}
                                          />
                                        </View>
                                      </View>
                                      <Text class="text-xs text-muted-foreground">
                                        {providerCredentialState(prov().id)
                                          .mode === "keychain"
                                          ? t("settings.keyDescKeychain", {
                                              backend: credentialBackendLabel(
                                                providerCredentialState(
                                                  prov().id,
                                                ).backend,
                                              ),
                                            })
                                          : t("settings.keyDescSession")}
                                      </Text>
                                    </View>
                                  </If>

                                  {/* Case 3: Enter or replace API key (default masked, never prefilled with saved secret) */}
                                  <If
                                    when={
                                      providerCredentialState(prov().id).mode ===
                                        "none" ||
                                      providerCredentialState(prov().id).mode ===
                                        "keychain-missing" ||
                                      editingApiKey()
                                    }
                                  >
                                    <View class="gap-2">
                                      <If
                                        when={
                                          providerCredentialState(prov().id)
                                            .mode === "keychain-missing" &&
                                          !editingApiKey()
                                        }
                                      >
                                        <Text class="text-xs text-destructive">
                                          {t("settings.keyMissingDesc")}
                                        </Text>
                                      </If>

                                      <View class="flex-row items-center gap-1.5">
                                        <Input
                                          testID="provider-api-key-input"
                                          masked={!revealApiKeyDraft()}
                                          autoComplete="off"
                                          autoCorrect={false}
                                          value={apiKeyDraft()}
                                          placeholder={t(
                                            "settings.keyPlaceholder",
                                          )}
                                          onChange={(e) => {
                                            apiKeyDraft.set(e.value);
                                            clearCredentialSaveError();
                                          }}
                                          onSubmit={() => {
                                            const targetMode =
                                              credentialAvailability().available
                                                ? "keychain"
                                                : "session";
                                            void handleSaveApiKey(
                                              prov().id,
                                              targetMode,
                                            );
                                          }}
                                          class="min-w-0 flex-1 rounded-(--radius) border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
                                        />
                                        <Button
                                          testID="toggle-api-key-visibility-btn"
                                          size="sm"
                                          variant="ghost"
                                          label={
                                            revealApiKeyDraft()
                                              ? t("settings.keyHide")
                                              : t("settings.keyShow")
                                          }
                                          onPress={() =>
                                            revealApiKeyDraft.set(
                                              !revealApiKeyDraft(),
                                            )
                                          }
                                        />
                                      </View>

                                      <If
                                        when={
                                          Boolean(credentialSaveError()) ||
                                          !credentialAvailability().available
                                        }
                                      >
                                        <Text
                                          testID="provider-api-key-unavailable-notice"
                                          class="text-xs text-warning"
                                        >
                                          {credentialSaveError()
                                            ? t("settings.keySaveFallbackHint")
                                            : t(
                                                "settings.keyUnavailableHint",
                                              )}
                                        </Text>
                                      </If>

                                      <View class="flex-row flex-wrap items-center gap-1.5">
                                        <If
                                          when={
                                            credentialAvailability().available
                                          }
                                          else={
                                            <View class="flex-row flex-wrap items-center gap-1.5">
                                              <Button
                                                testID="save-api-key-session-btn"
                                                size="sm"
                                                variant="primary"
                                                disabled={
                                                  !apiKeyDraft().trim() ||
                                                  credentialSaving()
                                                }
                                                label={t(
                                                  "settings.keySaveSession",
                                                )}
                                                onPress={() => {
                                                  void handleSaveApiKey(
                                                    prov().id,
                                                    "session",
                                                  );
                                                }}
                                              />
                                              <Button
                                                testID="save-api-key-btn"
                                                size="sm"
                                                variant="secondary"
                                                disabled={
                                                  !apiKeyDraft().trim() ||
                                                  credentialSaving()
                                                }
                                                label={t(
                                                  "settings.keyRetrySystem",
                                                )}
                                                onPress={() => {
                                                  void handleSaveApiKey(
                                                    prov().id,
                                                    "keychain",
                                                  );
                                                }}
                                              />
                                            </View>
                                          }
                                        >
                                          <View class="flex-row flex-wrap items-center gap-1.5">
                                            <Button
                                              testID="save-api-key-btn"
                                              size="sm"
                                              variant="primary"
                                              disabled={
                                                !apiKeyDraft().trim() ||
                                                credentialSaving()
                                              }
                                              label={t("settings.keySaveSystem")}
                                              onPress={() => {
                                                void handleSaveApiKey(
                                                  prov().id,
                                                  "keychain",
                                                );
                                              }}
                                            />
                                            <Button
                                              testID="save-api-key-session-btn"
                                              size="sm"
                                              variant="secondary"
                                              disabled={
                                                !apiKeyDraft().trim() ||
                                                credentialSaving()
                                              }
                                              label={t(
                                                "settings.keySaveSession",
                                              )}
                                              onPress={() => {
                                                void handleSaveApiKey(
                                                  prov().id,
                                                  "session",
                                                );
                                              }}
                                            />
                                          </View>
                                        </If>

                                        <If when={editingApiKey()}>
                                          <Button
                                            testID="cancel-api-key-btn"
                                            size="sm"
                                            variant="ghost"
                                            label={t("tags.cancel")}
                                            onPress={() => {
                                              apiKeyDraft.set("");
                                              revealApiKeyDraft.set(false);
                                              editingApiKey.set(false);
                                              clearCredentialSaveError();
                                            }}
                                          />
                                        </If>

                                        <If
                                          when={
                                            providerCredentialState(prov().id)
                                              .mode === "keychain-missing" &&
                                            !editingApiKey()
                                          }
                                        >
                                          <Button
                                            testID="delete-api-key-btn"
                                            size="sm"
                                            variant="destructive"
                                            disabled={credentialSaving()}
                                            label={t("settings.keyDeleteRef")}
                                            onPress={() => {
                                              void deleteProviderApiKey(
                                                prov().id,
                                              );
                                            }}
                                          />
                                        </If>
                                      </View>

                                      <Text class="text-xs text-muted-foreground">
                                        {t("settings.keyStorageExplain", {
                                          backend: credentialBackendLabel(
                                            credentialAvailability().backend,
                                          ),
                                        })}
                                      </Text>
                                    </View>
                                  </If>
                                </View>
                              </View>
                            </View>
                          }
                        >
                          <View class="gap-3.5">
                            <View class="flex-row items-center justify-between gap-4 border-b border-border pb-3.5">
                              <View class="w-44 shrink-0 gap-0.5">
                                <Text class="text-xs font-semibold text-foreground">
                                  {t("settings.configDir")}
                                </Text>
                                <Text class="text-xs text-muted-foreground">
                                  {prov().kind === "google" ? t("settings.googleDir") : meta().configEnvVar + t("settings.isolated")}
                                </Text>
                              </View>
                              <Input
                                testID="provider-config-dir-input"
                                value={prov().configDir ?? ""}
                                placeholder={
                                  meta().configDirPlaceholder ??
                                  t("settings.defaultDir")
                                }
                                onChange={(e) =>
                                  updateAiProviderInstance(prov().id, {
                                    configDir: e.value.trim() || undefined,
                                  })
                                }
                                onSubmit={() => {
                                  void refreshAiProviders(prov().id);
                                }}
                                class="flex-1 rounded-(--radius) border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
                              />
                            </View>

                            <View class="flex-row items-center justify-between gap-4">
                              <View class="w-44 shrink-0 gap-0.5">
                                <Text class="text-xs font-semibold text-foreground">
                                  {t("settings.cliPath")}
                                </Text>
                                <Text class="text-xs text-muted-foreground">
                                  {t("settings.cliHint")}
                                </Text>
                              </View>
                              <Input
                                testID="provider-binary-path-input"
                                value={prov().binaryPath ?? ""}
                                placeholder={
                                  status()?.path
                                    ? t("settings.detected", { path: status()!.path! })
                                    : t("settings.detect")
                                }
                                onChange={(e) =>
                                  updateAiProviderInstance(prov().id, {
                                    binaryPath: e.value.trim() || undefined,
                                  })
                                }
                                onSubmit={() => {
                                  void refreshAiProviders(prov().id);
                                }}
                                class="flex-1 rounded-(--radius) border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
                              />
                            </View>
                          </View>
                        </If>
                      </View>
                    </View>
                  );
                }}
              </If>
            </View>
          </If>

          {/* === Section 2: Sync & URL Deduplication === */}
          <If when={settingsSection() === "sync"}>
            <View class="gap-5">
              <View class="gap-2.5 rounded-(--radius) border border-border bg-card p-4">
                <View class="gap-1">
                  <Text class="text-xs font-semibold text-primary">
                    {t("settings.interval")}
                  </Text>
                  <View class="h-px w-5 bg-primary/45" />
                </View>
                <Text class="text-xs text-muted-foreground">
                  {t("settings.intervalHint")}
                </Text>
                <View class="flex-row gap-2 pt-1">
                  <Each of={INTERVALS}>
                    {(sec) => (
                      <Button
                        size="sm"
                        variant={
                          syncIntervalSec() === sec() ? "primary" : "secondary"
                        }
                        label={t("settings.seconds", { count: sec() })}
                        onPress={() => setSyncIntervalSec(sec())}
                      />
                    )}
                  </Each>
                </View>
              </View>

              <View class="rounded-(--radius) border border-border bg-card px-4 py-3">
                <View class="gap-1 pb-2">
                  <Text class="text-xs font-semibold text-primary">
                    {t("settings.rules")}
                  </Text>
                  <View class="h-px w-5 bg-primary/45" />
                </View>
                {switchRow(
                  t("settings.tracking"),
                  t("settings.trackingHint"),
                  () => effectivePreviewNormalizeOptions().stripTrackingParams,
                  (v) => proposeNormalizeOptions({ stripTrackingParams: v }),
                  "dedupe-switch-tracking",
                )}
                {switchRow(
                  t("settings.www"),
                  t("settings.wwwHint"),
                  () => effectivePreviewNormalizeOptions().stripWww,
                  (v) => proposeNormalizeOptions({ stripWww: v }),
                  "dedupe-switch-www",
                )}
                {switchRow(
                  t("settings.fragment"),
                  t("settings.fragmentHint"),
                  () => effectivePreviewNormalizeOptions().stripFragment,
                  (v) =>
                    proposeNormalizeOptions({
                      stripFragment: v,
                      stripTrailingSlash: v,
                    }),
                  "dedupe-switch-fragment",
                )}
                {switchRow(
                  t("settings.query"),
                  t("settings.queryHint"),
                  () => effectivePreviewNormalizeOptions().sortQueryParams,
                  (v) => proposeNormalizeOptions({ sortQueryParams: v }),
                  "dedupe-switch-query",
                )}

                <If when={pendingNormalizePreview()}>
                  {(plan) => (
                    <View
                      testID="dedupe-preview-panel"
                      class="mt-3 gap-3 rounded-(--radius) border border-primary/40 bg-accent/40 p-3.5"
                    >
                      <View class="flex-row flex-wrap items-center justify-between gap-2">
                        <View class="gap-0.5">
                          <Text class="text-xs font-semibold text-foreground">
                            {t("dedupe.previewTitle")}
                          </Text>
                          <Text class="text-xs text-muted-foreground">
                            {t("dedupe.previewHint")}
                          </Text>
                        </View>
                        <View class="flex-row flex-wrap gap-1.5">
                          <Badge
                            testID="dedupe-stat-splits"
                            variant="default"
                            label={t("dedupe.statSplits", {
                              count: plan().summary.splitCount,
                            })}
                          />
                          <Badge
                            testID="dedupe-stat-merges"
                            variant="default"
                            label={t("dedupe.statMerges", {
                              count: plan().summary.mergeCount,
                            })}
                          />
                          <Badge
                            testID="dedupe-stat-migrated"
                            variant="accent"
                            label={t("dedupe.statMigrated", {
                              count: plan().summary.autoMigratedCount,
                            })}
                          />
                          <Badge
                            testID="dedupe-stat-conflicts"
                            variant={
                              plan().summary.conflictCount > 0
                                ? "warning"
                                : "default"
                            }
                            label={t("dedupe.statConflicts", {
                              count: plan().summary.conflictCount,
                            })}
                          />
                        </View>
                      </View>

                      <If when={plan().summary.conflictCount === 0}>
                        <Text class="text-xs text-success">
                          {plan().summary.autoMigratedCount > 0
                            ? t("dedupe.safeAutoMigrate", {
                                count: plan().summary.autoMigratedCount,
                              })
                            : t("dedupe.noMetaImpact")}
                        </Text>
                      </If>

                      <If when={plan().conflicts.length > 0}>
                        <View class="gap-2.5">
                          <Text class="text-xs font-medium text-warning">
                            {t("dedupe.conflictWarning", {
                              count: plan().conflicts.length,
                            })}
                          </Text>
                          <Each of={plan().conflicts} key={(conflict) => conflict.id}>
                            {(conflict) => {
                              const currentChoice = () =>
                                activeResolutionFor(conflict());
                              return (
                                <View
                                  testID={`dedupe-conflict-${conflict().id}`}
                                  class="gap-2 rounded-(--radius) border border-warning/40 bg-card p-3"
                                >
                                  <View class="flex-row flex-wrap items-center gap-1.5">
                                    <Badge
                                      variant="warning"
                                      label={
                                        conflict().kind === "one-to-many"
                                          ? t("dedupe.kindSplit")
                                          : t("dedupe.kindMerge")
                                      }
                                    />
                                    <Each of={conflict().fields}>
                                      {(field) => (
                                        <Badge
                                          variant="default"
                                          label={conflictFieldLabel(field())}
                                        />
                                      )}
                                    </Each>
                                  </View>

                                  <If
                                    when={conflict().kind === "one-to-many"}
                                    else={
                                      <View class="gap-1.5">
                                        <Text class="font-mono text-xs text-muted-foreground">
                                          {t("dedupe.targetUrl", {
                                            url:
                                              conflict().targets[0]
                                                ?.canonicalUrl ?? "",
                                          })}
                                        </Text>
                                        <Each of={conflict().sources}>
                                          {(src, idx) => (
                                            <View class="gap-0.5 rounded-(--radius) border border-border bg-secondary/50 px-2.5 py-1.5">
                                              <Text class="font-mono text-xs text-foreground">
                                                {`#${idx() + 1} · ${src().canonicalUrl}`}
                                              </Text>
                                              <Text class="text-xs text-muted-foreground">
                                                {formatMetaSummary(src().meta)}
                                              </Text>
                                            </View>
                                          )}
                                        </Each>
                                        <View class="flex-row flex-wrap gap-1.5 pt-1">
                                          <Button
                                            size="sm"
                                            testID={`dedupe-resolve-${conflict().id}-merge`}
                                            variant={
                                              currentChoice() === "merge"
                                                ? "primary"
                                                : "secondary"
                                            }
                                            label={t("dedupe.resolveMerge")}
                                            onPress={() =>
                                              setDedupeConflictChoice(
                                                conflict().id,
                                                "merge",
                                              )
                                            }
                                          />
                                          <Each of={conflict().sources}>
                                            {(src, idx) => (
                                              <Button
                                                size="sm"
                                                testID={`dedupe-resolve-${conflict().id}-pick-${src().id}`}
                                                variant={
                                                  currentChoice() ===
                                                  `pick:${src().id}`
                                                    ? "primary"
                                                    : "secondary"
                                                }
                                                label={t("dedupe.resolvePick", {
                                                  index: idx() + 1,
                                                })}
                                                onPress={() =>
                                                  setDedupeConflictChoice(
                                                    conflict().id,
                                                    `pick:${src().id}`,
                                                  )
                                                }
                                              />
                                            )}
                                          </Each>
                                          <Button
                                            size="sm"
                                            testID={`dedupe-resolve-${conflict().id}-skip`}
                                            variant={
                                              currentChoice() === "skip"
                                                ? "primary"
                                                : "ghost"
                                            }
                                            label={t("dedupe.resolveSkip")}
                                            onPress={() =>
                                              setDedupeConflictChoice(
                                                conflict().id,
                                                "skip",
                                              )
                                            }
                                          />
                                        </View>
                                      </View>
                                    }
                                  >
                                    <View class="gap-1.5">
                                      <View class="gap-0.5 rounded-(--radius) border border-border bg-secondary/50 px-2.5 py-1.5">
                                        <Text class="font-mono text-xs text-foreground">
                                          {t("dedupe.sourceUrl", {
                                            url:
                                              conflict().sources[0]
                                                ?.canonicalUrl ?? "",
                                          })}
                                        </Text>
                                        <Text class="text-xs text-muted-foreground">
                                          {formatMetaSummary(
                                            conflict().sources[0]?.meta,
                                          )}
                                        </Text>
                                      </View>
                                      <Each of={conflict().targets}>
                                        {(tgt, idx) => (
                                          <View class="gap-0.5 rounded-(--radius) border border-border bg-background px-2.5 py-1.5">
                                            <Text class="font-mono text-xs text-foreground">
                                              {`→ #${idx() + 1} · ${tgt().canonicalUrl}`}
                                            </Text>
                                            <Text class="text-xs text-muted-foreground">
                                              {formatMetaSummary(tgt().meta)}
                                            </Text>
                                          </View>
                                        )}
                                      </Each>
                                      <View class="flex-row flex-wrap gap-1.5 pt-1">
                                        <Button
                                          size="sm"
                                          testID={`dedupe-resolve-${conflict().id}-copy-all`}
                                          variant={
                                            currentChoice() === "copy-all"
                                              ? "primary"
                                              : "secondary"
                                          }
                                          label={t("dedupe.resolveCopyAll")}
                                          onPress={() =>
                                            setDedupeConflictChoice(
                                              conflict().id,
                                              "copy-all",
                                            )
                                          }
                                        />
                                        <Each of={conflict().targets}>
                                          {(tgt, idx) => (
                                            <Button
                                              size="sm"
                                              testID={`dedupe-resolve-${conflict().id}-target-${tgt().id}`}
                                              variant={
                                                currentChoice() ===
                                                `target:${tgt().id}`
                                                  ? "primary"
                                                  : "secondary"
                                              }
                                              label={t("dedupe.resolveTarget", {
                                                index: idx() + 1,
                                              })}
                                              onPress={() =>
                                                setDedupeConflictChoice(
                                                  conflict().id,
                                                  `target:${tgt().id}`,
                                                )
                                              }
                                            />
                                          )}
                                        </Each>
                                        <Button
                                          size="sm"
                                          testID={`dedupe-resolve-${conflict().id}-keep-source`}
                                          variant={
                                            currentChoice() === "keep-source"
                                              ? "primary"
                                              : "ghost"
                                          }
                                          label={t("dedupe.resolveKeepSource")}
                                          onPress={() =>
                                            setDedupeConflictChoice(
                                              conflict().id,
                                              "keep-source",
                                            )
                                          }
                                        />
                                      </View>
                                    </View>
                                  </If>
                                </View>
                              );
                            }}
                          </Each>
                        </View>
                      </If>

                      <View class="flex-row flex-wrap items-center justify-end gap-2 border-t border-border pt-2.5">
                        <Button
                          size="sm"
                          variant="secondary"
                          testID="dedupe-cancel-btn"
                          label={t("dedupe.cancel")}
                          onPress={() => cancelNormalizeRuleChange()}
                        />
                        <Button
                          size="sm"
                          variant="primary"
                          testID="dedupe-apply-btn"
                          label={
                            plan().summary.conflictCount > 0
                              ? t("dedupe.confirmApply")
                              : t("dedupe.apply")
                          }
                          onPress={() => {
                            void applyNormalizeRuleChange();
                          }}
                        />
                      </View>
                    </View>
                  )}
                </If>

                <If when={latestDedupeRollback()}>
                  {(snap) => (
                    <View
                      testID="dedupe-rollback-banner"
                      class="mt-3 flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border bg-secondary/60 px-3 py-2.5"
                    >
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="text-xs font-medium text-foreground">
                          {t("dedupe.rollbackTitle", {
                            time: formatRelativeTime(snap().appliedAt),
                          })}
                        </Text>
                        <Text class="text-xs text-muted-foreground">
                          {t("dedupe.rollbackSummary", {
                            migrated: snap().summary.autoMigratedCount,
                            resolved: snap().summary.resolvedConflictCount,
                            steps: dedupeRollbackHistory().length,
                          })}
                        </Text>
                      </View>
                      <Button
                        size="sm"
                        variant="secondary"
                        testID="dedupe-rollback-btn"
                        label={t("dedupe.rollbackBtn")}
                        onPress={() => {
                          void rollbackNormalizeRuleChange();
                        }}
                      />
                    </View>
                  )}
                </If>
              </View>
            </View>
          </If>

          {/* === Section 3: General, Shortcuts & Backup === */}
          <If when={settingsSection() === "general"}>
            <View class="gap-5">
              <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
                <View class="gap-1">
                  <Text class="text-xs font-semibold text-primary">
                    {t("settings.shortcuts")}
                  </Text>
                  <View class="h-px w-5 bg-primary/45" />
                </View>
                <View class="gap-2.5">
                  <View class="flex-row flex-wrap items-center justify-between gap-2">
                    <View class="flex-row items-center gap-2">
                      <Text class="text-xs text-muted-foreground">
                        {t("settings.quick")}
                      </Text>
                      <If when={quickShortcutStatus() === "registered"}>
                        <Badge
                          variant="accent"
                          label={t("shortcut.statusActive")}
                        />
                      </If>
                      <If
                        when={
                          quickShortcutStatus() === "conflict" ||
                          quickShortcutStatus() === "error"
                        }
                      >
                        <Badge
                          variant="warning"
                          label={t("shortcut.statusConflict")}
                        />
                      </If>
                    </View>
                    <View class="flex-row items-center gap-2">
                      <Kbd testID="settings-quick-shortcut-kbd">
                        {quickShortcutDisplay()}
                      </Kbd>
                      <Button
                        testID="rebind-shortcut-btn"
                        size="sm"
                        variant={shortcutEditing() ? "primary" : "secondary"}
                        label={
                          shortcutEditing()
                            ? t("shortcut.cancel")
                            : t("shortcut.rebind")
                        }
                        onPress={() => {
                          shortcutCaptureError.set(null);
                          shortcutEditing.update((open) => {
                            const next = !open;
                            if (next) shortcutDraft.set(quickShortcut());
                            return next;
                          });
                        }}
                      />
                      <If when={quickShortcut() !== DEFAULT_QUICK_SHORTCUT}>
                        <Button
                          testID="reset-shortcut-btn"
                          size="sm"
                          variant="ghost"
                          label={t("shortcut.reset")}
                          onPress={() => {
                            shortcutCaptureError.set(null);
                            void resetQuickShortcut();
                          }}
                        />
                      </If>
                    </View>
                  </View>

                  <If when={quickShortcutError()}>
                    {(msg) => (
                      <View
                        testID="shortcut-error-banner"
                        class="gap-1 rounded-(--radius) border border-warning/40 bg-warning/10 px-3 py-2"
                      >
                        <Text class="text-xs leading-4 text-warning">
                          {msg()}
                        </Text>
                      </View>
                    )}
                  </If>

                  <If when={shortcutEditing()}>
                    <View
                      testID="shortcut-rebind-panel"
                      class="gap-3 rounded-(--radius) border border-border bg-secondary/70 p-3"
                    >
                      <View class="gap-1.5">
                        <Text class="text-xs font-medium text-foreground">
                          {t("shortcut.presetsLabel")}
                        </Text>
                        <View class="flex-row flex-wrap gap-1.5">
                          <Each of={QUICK_SHORTCUT_PRESETS}>
                            {(preset) => {
                              const isCurrent = () =>
                                quickShortcutRegistered() === preset();
                              return (
                                <Button
                                  testID={`shortcut-preset-${preset()}`}
                                  size="sm"
                                  variant={isCurrent() ? "primary" : "secondary"}
                                  label={formatShortcut(preset(), platform.os)}
                                  onPress={() => {
                                    void applyCustomShortcut(preset());
                                  }}
                                />
                              );
                            }}
                          </Each>
                        </View>
                      </View>

                      <View class="gap-1.5 border-t border-border pt-2.5">
                        <Text class="text-xs font-medium text-foreground">
                          {t("shortcut.customLabel")}
                        </Text>
                        <View
                          testID="shortcut-capture-box"
                          focusable
                          role="button"
                          onKeyDown={(e) => {
                            const parsed = shortcutFromKeyEvent(e, platform.os);
                            if (!parsed) return;
                            if (!parsed.ok) {
                              shortcutCaptureError.set(
                                parsed.reason === "noModifier"
                                  ? t("shortcut.errorNoModifier")
                                  : parsed.reason === "reserved"
                                    ? t("shortcut.errorReserved", {
                                        focus: inAppSearchDisplay(),
                                      })
                                    : t("shortcut.errorInvalid"),
                              );
                              return;
                            }
                            shortcutDraft.set(parsed.value);
                            void applyCustomShortcut(parsed.value);
                          }}
                          class="rounded-(--radius) border border-dashed border-primary/45 bg-card px-3 py-2"
                        >
                          <Text class="text-xs text-muted-foreground">
                            {t("shortcut.captureHint")}
                          </Text>
                        </View>
                        <If when={shortcutCaptureError()}>
                          {(msg) => (
                            <Text class="text-xs text-warning">{msg()}</Text>
                          )}
                        </If>
                        <View class="flex-row items-center gap-2">
                          <Input
                            testID="shortcut-custom-input"
                            value={shortcutDraft()}
                            placeholder={t("shortcut.customPlaceholder")}
                            onChange={(e) => {
                              shortcutCaptureError.set(null);
                              shortcutDraft.set(e.value);
                            }}
                            onSubmit={() => {
                              void applyCustomShortcut(shortcutDraft());
                            }}
                            class="min-w-0 flex-1 rounded-(--radius) border border-input bg-card px-2.5 py-1.5 font-mono text-xs text-foreground"
                          />
                          <Button
                            testID="shortcut-apply-btn"
                            size="sm"
                            variant="primary"
                            label={t("shortcut.apply")}
                            onPress={() => {
                              void applyCustomShortcut(shortcutDraft());
                            }}
                          />
                        </View>
                      </View>
                    </View>
                  </If>
                </View>
                <View class="flex-row items-center justify-between">
                  <Text class="text-xs text-muted-foreground">
                    {t("settings.focus")}
                  </Text>
                  <Kbd>{inAppSearchDisplay()}</Kbd>
                </View>
                <View class="flex-row flex-wrap items-center justify-between border-t border-border pt-3">
                  <Text class="text-xs text-muted-foreground">{t("settings.language")}</Text>
                  <View class="flex-row gap-2">
                    <Button
                      size="sm"
                      variant={appLocale() === "zh-CN" ? "primary" : "secondary"}
                      testID="locale-zh"
                      label="简体中文"
                      onPress={() => setAppLocale("zh-CN")}
                    />
                    <Button
                      size="sm"
                      variant={appLocale() === "en" ? "primary" : "secondary"}
                      testID="locale-en"
                      label="English"
                      onPress={() => setAppLocale("en")}
                    />
                  </View>
                </View>
              </View>

              <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
                <View class="gap-1">
                  <Text class="text-xs font-semibold text-primary">
                    {t("settings.backup")}
                  </Text>
                  <View class="h-px w-5 bg-primary/45" />
                </View>
                <Text class="text-xs leading-5 text-muted-foreground">
                  {t("settings.backupHint")}
                </Text>

                <View class="flex-row flex-wrap gap-3">
                  <View
                    testID="backup-json-disclosure"
                    class="min-w-60 flex-1 gap-2 rounded-(--radius) border border-primary/35 bg-background p-3"
                  >
                    <View class="flex-row flex-wrap items-center justify-between gap-2">
                      <Text class="text-xs font-semibold text-foreground">
                        {t("migration.jsonTitle")}
                      </Text>
                      <Badge label={t("migration.jsonBadge")} variant="warning" />
                    </View>
                    <View class="gap-1">
                      <Text class="text-xs font-semibold text-foreground">
                        {t("migration.jsonIncludesLabel")}
                      </Text>
                      <Text class="text-xs leading-5 text-muted-foreground">
                        {t("migration.jsonIncludes")}
                      </Text>
                    </View>
                    <View class="gap-1">
                      <Text class="text-xs font-semibold text-foreground">
                        {t("migration.jsonExcludesLabel")}
                      </Text>
                      <Text class="text-xs leading-5 text-muted-foreground">
                        {t("migration.jsonExcludes")}
                      </Text>
                    </View>
                    <View
                      testID="backup-export-preview"
                      class="gap-1 border-t border-border pt-2"
                    >
                      <Text class="text-xs font-semibold text-primary">
                        {t("migration.previewTitle")}
                      </Text>
                      <Text class="text-xs leading-5 text-muted-foreground">
                        {t("migration.previewStats", {
                          records: backupExportPreview().metadataRecordCount,
                          starred: backupExportPreview().starredCount,
                          noted: backupExportPreview().notedCount,
                          tagged: backupExportPreview().taggedCount,
                          sources: backupExportPreview().sourceCount,
                        })}
                      </Text>
                      <If
                        when={backupExportPreview().containsSensitiveSourceInfo}
                        else={
                          <Text class="text-xs text-muted-foreground">
                            {t("migration.previewNoSensitive")}
                          </Text>
                        }
                      >
                        <View class="gap-1">
                          <If when={backupExportPreview().accounts.length > 0}>
                            <Text class="text-xs leading-5 text-foreground">
                              {t("migration.previewAccounts", {
                                accounts: backupExportPreview().accounts.join(", "),
                              })}
                            </Text>
                          </If>
                          <If when={backupExportPreview().paths.length > 0}>
                            <View class="gap-0.5">
                              <Text class="text-xs text-foreground">
                                {t("migration.previewPaths", {
                                  count: backupExportPreview().paths.length,
                                })}
                              </Text>
                              <Each of={backupExportPreview().paths.slice(0, 3)}>
                                {(p) => (
                                  <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                                    {p()}
                                  </Text>
                                )}
                              </Each>
                              <If when={backupExportPreview().paths.length > 3}>
                                <Text class="text-xs text-muted-foreground">
                                  {t("migration.previewPathsMore", {
                                    count: backupExportPreview().paths.length - 3,
                                  })}
                                </Text>
                              </If>
                            </View>
                          </If>
                          <Text class="text-xs text-muted-foreground">
                            {t("migration.previewPrivacyTip")}
                          </Text>
                        </View>
                      </If>
                    </View>
                  </View>

                  <View
                    testID="backup-html-disclosure"
                    class="min-w-60 flex-1 gap-2 rounded-(--radius) border border-border bg-background p-3"
                  >
                    <View class="flex-row flex-wrap items-center justify-between gap-2">
                      <Text class="text-xs font-semibold text-foreground">
                        {t("migration.htmlTitle")}
                      </Text>
                      <Badge label={t("migration.htmlBadge")} variant="accent" />
                    </View>
                    <View class="gap-1">
                      <Text class="text-xs font-semibold text-foreground">
                        {t("migration.htmlIncludesLabel")}
                      </Text>
                      <Text class="text-xs leading-5 text-muted-foreground">
                        {t("migration.htmlIncludes")}
                      </Text>
                    </View>
                    <View class="gap-1">
                      <Text class="text-xs font-semibold text-foreground">
                        {t("migration.htmlExcludesLabel")}
                      </Text>
                      <Text class="text-xs leading-5 text-muted-foreground">
                        {t("migration.htmlExcludes")}
                      </Text>
                    </View>
                  </View>
                </View>

                <View class="gap-2 rounded-(--radius) border border-border bg-secondary/40 p-3">
                  <Text class="text-xs font-semibold text-foreground">
                    {t("migration.guideTitle")}
                  </Text>
                  <View class="flex-row flex-wrap gap-2.5">
                    <View class="min-w-44 flex-1 gap-0.5">
                      <Text class="font-mono text-xs font-semibold text-primary">
                        {t("migration.step1Title")}
                      </Text>
                      <Text class="text-xs leading-4 text-muted-foreground">
                        {t("migration.step1Desc")}
                      </Text>
                    </View>
                    <View class="min-w-44 flex-1 gap-0.5">
                      <Text class="font-mono text-xs font-semibold text-primary">
                        {t("migration.step2Title")}
                      </Text>
                      <Text class="text-xs leading-4 text-muted-foreground">
                        {t("migration.step2Desc")}
                      </Text>
                    </View>
                    <View class="min-w-44 flex-1 gap-0.5">
                      <Text class="font-mono text-xs font-semibold text-primary">
                        {t("migration.step3Title")}
                      </Text>
                      <Text class="text-xs leading-4 text-muted-foreground">
                        {t("migration.step3Desc")}
                      </Text>
                    </View>
                  </View>
                </View>

                <MetadataImportBanner />

                <View class="flex-row flex-wrap gap-2 pt-1">
                  <Button
                    testID="settings-import-btn"
                    size="sm"
                    variant="secondary"
                    label={t("migration.importBtn")}
                    onPress={() => {
                      void pickAndImportFiles();
                    }}
                  />
                  <Button
                    testID="settings-apply-tags-btn"
                    size="sm"
                    variant="primary"
                    disabled={batchApplying()}
                    label={t("settings.applyTags")}
                    onPress={() => {
                      void runAutoTagRules();
                    }}
                  />
                  <Button
                    testID="settings-export-json-btn"
                    size="sm"
                    variant="secondary"
                    label={t("settings.exportJson")}
                    onPress={() => {
                      void exportBackup();
                    }}
                  />
                  <Button
                    testID="settings-export-html-btn"
                    size="sm"
                    variant="secondary"
                    label={t("settings.exportHtml")}
                    onPress={() => {
                      openExportDialog();
                    }}
                  />
                </View>

                <If when={autoTagError()}>
                  {(err) => (
                    <View
                      testID="auto-tag-error-banner"
                      class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-destructive/45 bg-background p-3"
                    >
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="text-xs font-semibold text-destructive">
                          ⚠ {t("settings.autoTagAbortedTitle")}
                        </Text>
                        <Text class="text-xs text-muted-foreground">
                          {t("settings.autoTagAbortedHint", {
                            reason: describePersistenceError(err().error),
                          })}
                        </Text>
                      </View>
                      <View class="flex-row items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          label={t("organize.dismiss")}
                          onPress={() => dismissAutoTagError()}
                        />
                        <Button
                          testID="retry-auto-tag-btn"
                          size="sm"
                          variant="destructive"
                          disabled={batchApplying()}
                          label={t("settings.retryAutoTag")}
                          onPress={() => {
                            void retryAutoTagRules();
                          }}
                        />
                      </View>
                    </View>
                  )}
                </If>
              </View>

              {/* Time-Ordered Backup Recovery Points */}
              <View
                testID="backup-records-section"
                class="gap-3 rounded-(--radius) border border-border bg-card p-4"
              >
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <View class="min-w-0 flex-1 gap-1">
                    <View class="flex-row items-center gap-2">
                      <Text class="text-xs font-semibold text-primary">
                        {t("backup.heading")}
                      </Text>
                      <Badge
                        label={String(backupRecords().length)}
                        variant={backupRecords().length > 0 ? "accent" : "default"}
                      />
                    </View>
                    <View class="h-px w-5 bg-primary/45" />
                  </View>
                  <Button
                    testID="refresh-backups-btn"
                    size="sm"
                    variant="ghost"
                    disabled={backupRecordsLoading()}
                    label={
                      backupRecordsLoading()
                        ? t("backup.loading")
                        : t("backup.refresh")
                    }
                    onPress={() => {
                      void refreshBackupRecords();
                    }}
                  />
                </View>

                <Text class="text-xs text-muted-foreground">
                  {t("backup.hint")}
                </Text>

                <If when={restoreError()}>
                  {(err) => (
                    <View
                      testID="restore-error-banner"
                      class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-destructive/45 bg-background p-3"
                    >
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="text-xs font-semibold text-destructive">
                          ⚠ {t("backup.restoreFailedTitle")}
                        </Text>
                        <Text class="text-xs text-muted-foreground">
                          {describePersistenceError(err().error)}
                        </Text>
                      </View>
                      <View class="flex-row items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          label={t("organize.dismiss")}
                          onPress={() => dismissRestoreError()}
                        />
                        <Button
                          testID="retry-restore-btn"
                          size="sm"
                          variant="destructive"
                          disabled={batchApplying()}
                          label={t("backup.retryRestore")}
                          onPress={() => {
                            void retryRestoreBackup();
                          }}
                        />
                      </View>
                    </View>
                  )}
                </If>

                <If
                  when={backupRecords().length > 0}
                  else={
                    <Text class="text-xs text-muted-foreground">
                      {t("backup.empty")}
                    </Text>
                  }
                >
                  <View class="gap-2">
                    <Each of={backupRecords()} key={(rec) => rec.id}>
                      {(rec) => {
                        const isConfirming = () =>
                          confirmingRestoreId() === rec().id;
                        const kindVariant = () =>
                          rec().kind === "manual"
                            ? "accent"
                            : rec().kind === "pre-restore"
                              ? "warning"
                              : "default";

                        return (
                          <View
                            testID={`backup-record-${rec().id}`}
                            class="gap-2 rounded-(--radius) border border-border bg-background p-3"
                          >
                            <View class="flex-row flex-wrap items-center justify-between gap-2">
                              <View class="min-w-0 flex-1 gap-1">
                                <View class="flex-row flex-wrap items-center gap-1.5">
                                  <Badge
                                    label={formatBackupKindLabel(rec().kind)}
                                    variant={kindVariant()}
                                  />
                                  <Text class="font-mono text-xs font-medium text-foreground">
                                    {formatDateTime(rec().createdAt)}
                                  </Text>
                                  <Text class="text-xs text-muted-foreground">
                                    · {formatRelativeTime(rec().createdAt)}
                                  </Text>
                                  <Text class="text-xs text-muted-foreground">
                                    · {t("backup.itemsCount", { count: rec().itemCount })}
                                  </Text>
                                </View>
                                <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                                  {rec().label
                                    ? `${rec().label} · ${rec().fileName}`
                                    : rec().fileName}
                                </Text>
                              </View>

                              <If
                                when={isConfirming()}
                                else={
                                  <Button
                                    testID={`restore-backup-btn-${rec().id}`}
                                    size="sm"
                                    variant="secondary"
                                    disabled={batchApplying()}
                                    label={t("backup.restore")}
                                    onPress={() =>
                                      confirmingRestoreId.set(rec().id)
                                    }
                                  />
                                }
                              >
                                <View class="flex-row flex-wrap items-center gap-1.5">
                                  <Text class="text-xs text-muted-foreground">
                                    {t("backup.confirmHint")}
                                  </Text>
                                  <Button
                                    testID={`cancel-restore-btn-${rec().id}`}
                                    size="sm"
                                    variant="ghost"
                                    label={t("backup.cancelRestore")}
                                    onPress={() => confirmingRestoreId.set(null)}
                                  />
                                  <Button
                                    testID={`confirm-restore-btn-${rec().id}`}
                                    size="sm"
                                    variant="primary"
                                    disabled={batchApplying()}
                                    label={t("backup.confirmRestore")}
                                    onPress={() => {
                                      confirmingRestoreId.set(null);
                                      void restoreBackupRecord(rec().id);
                                    }}
                                  />
                                </View>
                              </If>
                            </View>
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                </If>
              </View>
            </View>
          </If>
        </Scroll>
      </View>
    </View>
  );
}
