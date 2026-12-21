import { computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { t } from "nsh/i18n";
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
  cancelNormalizeRuleChange,
  copyProviderLoginCommand,
  dedupeConflictChoices,
  dedupeRollbackHistory,
  effectivePreviewNormalizeOptions,
  exportBackup,
  exportHtml,
  latestDedupeRollback,
  loginGoogleProvider,
  pendingNormalizePreview,
  proposeNormalizeOptions,
  refreshAiProviders,
  removeAiProviderInstance,
  resetAiProviderInstance,
  rollbackNormalizeRuleChange,
  runAutoTagRules,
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
  type SettingsSection,
} from "../store";
import { formatRelativeTime } from "../components/format";
import { Badge, Kbd } from "../ui/Badge";
import { Button } from "../ui/Button";
import { ProviderLogo } from "../ui/ProviderLogo";

const INTERVALS = [30, 60, 180, 300] as const;

const SECTION_LABELS = {
  providers: "settings.providers",
  sync: "settings.sync",
  general: "settings.general",
} as const;

export function SettingsPage() {
  const showAddPicker = signal(false);

  effect(() => {
    untracked(() => {
      if (aiProvidersCheckedAt() === null) {
        void refreshAiProviders();
      }
    });
  });

  const selectedProvider = computed<AiProviderInstance | null>(() => {
    const list = aiProviderInstances();
    const sel = selectedProviderId();
    return list.find((p) => p.id === sel) ?? list[0] ?? null;
  });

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

              {/* Unified Provider Instance List Card */}
              <View class="overflow-hidden rounded-(--radius) border border-border bg-card">
                <Each of={aiProviderInstances()}>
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
                            onPress={() => resetAiProviderInstance(prov().id)}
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
                              <View class="flex-row items-center justify-between gap-4">
                                <View class="w-44 shrink-0 gap-0.5">
                                  <Text class="text-xs font-semibold text-foreground">
                                    {t("settings.apiKey")}
                                  </Text>
                                  <Text class="text-xs text-muted-foreground">
                                    {t("settings.keyHint")}
                                  </Text>
                                </View>
                                <Input
                                  testID="provider-api-key-input"
                                  value={prov().apiKey ?? ""}
                                  placeholder="sk-…"
                                  onChange={(e) =>
                                    updateAiProviderInstance(prov().id, {
                                      apiKey: e.value.trim() || undefined,
                                    })
                                  }
                                  class="flex-1 rounded-(--radius) border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
                                />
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

                {/* Pending change preview & conflict resolution */}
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
                          <Each of={plan().conflicts}>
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

                {/* Persisted rollback snapshot banner */}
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
                <View class="flex-row items-center justify-between">
                  <Text class="text-xs text-muted-foreground">
                    {t("settings.quick")}
                  </Text>
                  <Kbd>⌥Space</Kbd>
                </View>
                <View class="flex-row items-center justify-between">
                  <Text class="text-xs text-muted-foreground">
                    {t("settings.focus")}
                  </Text>
                  <Kbd>⌘K</Kbd>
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
                <Text class="text-xs text-muted-foreground">
                  {t("settings.backupHint")}
                </Text>
                <View class="flex-row flex-wrap gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="primary"
                    label={t("settings.applyTags")}
                    onPress={() => {
                      runAutoTagRules();
                    }}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label={t("settings.exportJson")}
                    onPress={() => {
                      void exportBackup();
                    }}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label={t("settings.exportHtml")}
                    onPress={() => {
                      void exportHtml();
                    }}
                  />
                </View>
              </View>
            </View>
          </If>
        </Scroll>
      </View>
    </View>
  );
}
