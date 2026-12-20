import { computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { t } from "nsh/i18n";
import {
  AI_PROVIDER_KIND_META,
  AI_PROVIDER_KINDS,
  buildLoginCommand,
  formatCheckedAgo,
  formatProviderRowSubtitle,
  type AiProviderInstance,
  type AiProviderKind,
} from "../core/ai-providers";
import {
  addAiProviderInstance,
  aiProbing,
  aiProviderInstances,
  aiProvidersCheckedAt,
  aiProviderStatuses,
  appLocale,
  copyProviderLoginCommand,
  exportBackup,
  exportHtml,
  normalizeOptions,
  refreshAiProviders,
  removeAiProviderInstance,
  resetAiProviderInstance,
  runAutoTagRules,
  selectedProviderId,
  setActivePage,
  setAppLocale,
  setNormalizeOption,
  setSelectedProviderId,
  setSettingsSection,
  setSyncIntervalSec,
  settingsSection,
  syncIntervalSec,
  toggleAiProviderEnabled,
  updateAiProviderInstance,
  type SettingsSection,
} from "../store";
import { Badge, Kbd } from "../ui/Badge";
import { Button } from "../ui/Button";

const INTERVALS = [30, 60, 180, 300] as const;

const SECTION_LABELS: Record<SettingsSection, string> = {
  providers: "模型提供方",
  sync: "同步与去重",
  general: "常规与备份",
};

function providerGlyphBoxClass(kind: AiProviderKind): Record<string, boolean> {
  return {
    "border-tag-dev/45 bg-tag-dev/15": kind === "codex",
    "border-tag-work/45 bg-tag-work/15": kind === "claude",
    "border-tag-ai/45 bg-tag-ai/15": kind === "google",
    "border-tag-docs/45 bg-tag-docs/15": kind === "openai-compatible",
  };
}

function providerGlyphTextClass(kind: AiProviderKind): Record<string, boolean> {
  return {
    "text-tag-dev": kind === "codex",
    "text-tag-work": kind === "claude",
    "text-tag-ai": kind === "google",
    "text-tag-docs": kind === "openai-compatible",
  };
}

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
  ) => (
    <View class="flex-row items-center justify-between gap-4 border-b border-border py-3">
      <View class="flex-1 gap-0.5">
        <Text class="text-sm font-medium text-foreground">{title}</Text>
        <Text class="text-xs italic text-muted-foreground">{desc}</Text>
      </View>
      <Switch
        checked={checked()}
        onChange={(e) => onChange(e.checked)}
        trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
        thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
      />
    </View>
  );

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
            {SECTION_LABELS[section]}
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
    <View testID="settings-page" class="flex-1 bg-background">
      {/* Header breadcrumb (matches T3 Code `设置 / 模型提供方`) */}
      <View class="flex-row items-center justify-between border-b border-border bg-card px-5 py-4">
        <View class="gap-1">
          <View class="flex-row items-center gap-2">
            <Text class="font-(family-name:--font-serif) text-lg font-semibold text-foreground">
              {t("nav.settings")}
            </Text>
            <Text class="text-sm text-muted-foreground">/</Text>
            <Text class="font-(family-name:--font-serif) text-base font-semibold text-primary">
              {SECTION_LABELS[settingsSection()]}
            </Text>
          </View>
          <View class="h-px w-6 bg-primary/50" />
          <Text class="text-xs italic text-muted-foreground">
            集中管理本地模型提供方与多账号实例、同步去重规则与数据备份偏好
          </Text>
        </View>
        <Button
          size="sm"
          variant="ghost"
          label="返回书签"
          onPress={() => setActivePage("library")}
        />
      </View>

      {/* 2-Column T3-style Settings workspace */}
      <View class="min-h-0 flex-1 flex-row">
        {/* Left Settings Sub-Nav */}
        <View class="w-44 shrink-0 gap-4 border-r border-border bg-card/55 p-3">
          <View class="gap-1">
            <Text class="px-2 pb-0.5 font-(family-name:--font-serif) text-xs tracking-wider text-muted-foreground">
              智能体与模型
            </Text>
            {navItem("providers", "✦", () => readyProviderCount())}
          </View>
          <View class="gap-1">
            <Text class="px-2 pb-0.5 font-(family-name:--font-serif) text-xs tracking-wider text-muted-foreground">
              书签库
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
                  <Text class="font-(family-name:--font-serif) text-sm font-semibold text-foreground">
                    模型提供方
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
                      ? "⟳ 正在检测提供方…"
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
                    const meta = () => AI_PROVIDER_KIND_META[inst().kind];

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
                          <View
                            class="h-7 w-7 shrink-0 items-center justify-center rounded-(--radius) border"
                            classList={providerGlyphBoxClass(inst().kind)}
                          >
                            <Text
                              class="text-xs font-bold"
                              classList={providerGlyphTextClass(inst().kind)}
                            >
                              {meta().shortGlyph}
                            </Text>
                          </View>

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
                    ＋ 添加提供方（支持同提供方多账号实例）
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {showAddPicker() ? "收起 ▴" : "选择类型 ▾"}
                  </Text>
                </View>

                {/* Inline Add Provider Type Picker */}
                <If when={showAddPicker()}>
                  <View
                    testID="add-provider-picker"
                    class="gap-2 border-t border-border bg-background/80 p-3.5"
                  >
                    <Text class="text-xs font-medium text-muted-foreground">
                      选择要新增的模型提供方类型（例如可添加多个 Google / Codex 账号实例）：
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
                                <Text
                                  class="text-xs font-bold"
                                  classList={providerGlyphTextClass(kind())}
                                >
                                  {meta().shortGlyph}
                                </Text>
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
                  const loginCmd = () => buildLoginCommand(prov());

                  return (
                    <View
                      testID="provider-detail-card"
                      class="overflow-hidden rounded-(--radius) border border-border bg-card"
                    >
                      {/* Detail header */}
                      <View class="flex-row items-center justify-between gap-3 border-b border-border px-4 py-3">
                        <View class="flex-row items-center gap-2.5">
                          <View
                            class="h-7 w-7 items-center justify-center rounded-(--radius) border"
                            classList={providerGlyphBoxClass(prov().kind)}
                          >
                            <Text
                              class="text-xs font-bold"
                              classList={providerGlyphTextClass(prov().kind)}
                            >
                              {meta().shortGlyph}
                            </Text>
                          </View>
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
                            label="⟳ 检测"
                            onPress={() => {
                              void refreshAiProviders(prov().id);
                            }}
                          />
                          <Button
                            size="sm"
                            variant="ghost"
                            label="↺ 重置"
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
                              label="移除"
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
                            状态
                          </Text>
                          <If
                            when={prov().enabled}
                            else={
                              <Text class="text-xs text-muted-foreground">
                                已停用 · 打开上方开关即可在「一键整理」中使用该提供方
                              </Text>
                            }
                          >
                            <If
                              when={status()?.ready}
                              else={
                                <View class="gap-2">
                                  <Text class="text-xs text-warning">
                                    {status()?.hint ||
                                      "尚未完成本地授权或未检测到 CLI"}
                                  </Text>
                                  <If when={loginCmd()}>
                                    {(cmd) => (
                                      <View class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-border bg-background px-3 py-1.5">
                                        <Text class="flex-1 font-mono text-xs text-foreground">
                                          {cmd()}
                                        </Text>
                                        <Button
                                          size="sm"
                                          variant="secondary"
                                          label="复制登录命令"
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
                                    已认证身份：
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
                                    {status()?.authMethodLabel || "已就绪"}
                                  </Text>
                                </View>
                                <If when={status()?.path}>
                                  {(p) => (
                                    <Text class="font-mono text-xs text-muted-foreground">
                                      路径：{p()}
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
                              显示名称
                            </Text>
                            <Text class="text-xs text-muted-foreground">
                              区分多账号，如 google one-jm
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
                              默认模型
                            </Text>
                            <Text class="text-xs text-muted-foreground">
                              可选指定推理模型名称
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
                                    API Base URL
                                  </Text>
                                  <Text class="text-xs text-muted-foreground">
                                    OpenAI 兼容接口根地址
                                  </Text>
                                </View>
                                <Input
                                  testID="provider-api-url-input"
                                  value={prov().apiBaseUrl ?? ""}
                                  placeholder="例如 http://127.0.0.1:11434/v1"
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
                                    API Key（可选）
                                  </Text>
                                  <Text class="text-xs text-muted-foreground">
                                    本地 Ollama 等免鉴权端点可留空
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
                                  隔离配置目录
                                </Text>
                                <Text class="text-xs text-muted-foreground">
                                  {meta().configEnvVar} · 多账号隔离登录态
                                </Text>
                              </View>
                              <Input
                                testID="provider-config-dir-input"
                                value={prov().configDir ?? ""}
                                placeholder={
                                  meta().configDirPlaceholder ??
                                  "留空使用默认配置目录"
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
                                  自定义 CLI 路径
                                </Text>
                                <Text class="text-xs text-muted-foreground">
                                  留空自动从本机 PATH 探测
                                </Text>
                              </View>
                              <Input
                                testID="provider-binary-path-input"
                                value={prov().binaryPath ?? ""}
                                placeholder={
                                  status()?.path
                                    ? `自动探测：${status()!.path}`
                                    : "留空自动探测"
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
                  <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                    增量同步间隔
                  </Text>
                  <View class="h-px w-5 bg-primary/45" />
                </View>
                <Text class="text-xs italic text-muted-foreground">
                  定时检查各浏览器 Bookmarks 文件修改时间（mtime），有变动时自动增量刷新
                </Text>
                <View class="flex-row gap-2 pt-1">
                  <Each of={INTERVALS}>
                    {(sec) => (
                      <Button
                        size="sm"
                        variant={
                          syncIntervalSec() === sec() ? "primary" : "secondary"
                        }
                        label={`${sec()} 秒`}
                        onPress={() => setSyncIntervalSec(sec())}
                      />
                    )}
                  </Each>
                </View>
              </View>

              <View class="rounded-(--radius) border border-border bg-card px-4 py-3">
                <View class="gap-1 pb-2">
                  <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                    URL 规范化与去重规则
                  </Text>
                  <View class="h-px w-5 bg-primary/45" />
                </View>
                {switchRow(
                  "去除追踪参数（utm_*、fbclid、gclid、spm 等）",
                  "将带不同渠道追踪参数的相同链接合并为一条统一书签",
                  () => normalizeOptions().stripTrackingParams,
                  (v) => setNormalizeOption("stripTrackingParams", v),
                )}
                {switchRow(
                  "忽略 www. 前缀",
                  "把 www.github.com 与 github.com 归并为同一链接",
                  () => normalizeOptions().stripWww,
                  (v) => setNormalizeOption("stripWww", v),
                )}
                {switchRow(
                  "忽略末尾斜杠与 #fragment",
                  "忽略页面锚点与末尾 / 差异，提升重复识别率",
                  () => normalizeOptions().stripFragment,
                  (v) => {
                    setNormalizeOption("stripFragment", v);
                    setNormalizeOption("stripTrailingSlash", v);
                  },
                )}
                {switchRow(
                  "查询参数按字母排序",
                  "不同参数顺序（?b=2&a=1 与 ?a=1&b=2）视为同一链接",
                  () => normalizeOptions().sortQueryParams,
                  (v) => setNormalizeOption("sortQueryParams", v),
                )}
              </View>
            </View>
          </If>

          {/* === Section 3: General, Shortcuts & Backup === */}
          <If when={settingsSection() === "general"}>
            <View class="gap-5">
              <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
                <View class="gap-1">
                  <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                    快捷键与语言
                  </Text>
                  <View class="h-px w-5 bg-primary/45" />
                </View>
                <View class="flex-row items-center justify-between">
                  <Text class="text-xs text-muted-foreground">
                    全局快速搜索面板
                  </Text>
                  <Kbd>⌥Space</Kbd>
                </View>
                <View class="flex-row items-center justify-between">
                  <Text class="text-xs text-muted-foreground">
                    主窗口聚焦搜索
                  </Text>
                  <Kbd>⌘K</Kbd>
                </View>
                <View class="flex-row items-center justify-between border-t border-border pt-3">
                  <Text class="text-xs text-muted-foreground">界面语言</Text>
                  <View class="flex-row gap-2">
                    <Button
                      size="sm"
                      variant={appLocale() === "zh-CN" ? "primary" : "secondary"}
                      label="简体中文"
                      onPress={() => setAppLocale("zh-CN")}
                    />
                    <Button
                      size="sm"
                      variant={appLocale() === "en" ? "primary" : "secondary"}
                      label="English"
                      onPress={() => setAppLocale("en")}
                    />
                  </View>
                </View>
              </View>

              <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
                <View class="gap-1">
                  <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                    自动整理与数据备份
                  </Text>
                  <View class="h-px w-5 bg-primary/45" />
                </View>
                <Text class="text-xs italic text-muted-foreground">
                  根据域名与路径规则（如 github.com → #dev、figma.com → #design）批量补充标签，或导出可跨浏览器恢复的备份文件
                </Text>
                <View class="flex-row flex-wrap gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="primary"
                    label="✦ 一键应用自动标签规则"
                    onPress={() => {
                      runAutoTagRules();
                    }}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label="导出 JSON 备份"
                    onPress={() => {
                      void exportBackup();
                    }}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    label="导出 Netscape HTML"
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
