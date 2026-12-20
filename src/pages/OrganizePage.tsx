import { effect, Scroll, Text, untracked, View } from "nsh";
import { Input, Switch } from "nsh/base";
import { formatRelativeTime } from "../components/format";
import {
  AI_ORGANIZE_PRESETS,
  type AiOrganizeScope,
} from "../core/ai-organize";
import { formatProviderRowSubtitle } from "../core/ai-providers";
import {
  aiError,
  aiFetchSiteInfo,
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
  aiTargetCount,
  applyPendingAiPlan,
  cancelAiOrganize,
  canUndoOrganize,
  discardPendingAiPlan,
  formatSourceLabel,
  items,
  lastOrganizeReport,
  openProviderSettings,
  organizeOptions,
  organizePlan,
  refreshAiProviders,
  runAutoOrganize,
  setActivePage,
  setAiFetchSiteInfo,
  setAiInstruction,
  setAiProviderChoice,
  setAiScope,
  setDuplicateTitleChoice,
  setOrganizeOption,
  startAiOrganize,
  undoLastOrganize,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { TagPill } from "../ui/TagPill";

const MAX_PREVIEW = 8;
const MAX_AI_PREVIEW = 16;

const SCOPE_CHOICES: readonly { id: AiOrganizeScope; label: string }[] = [
  { id: "all", label: "全部书签" },
  { id: "inbox", label: "仅未分类" },
  { id: "filtered", label: "当前列表" },
];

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
  const anyAiReady = () =>
    enabledProviders().some((p) => aiProviderStatuses()[p.id]?.ready);

  return (
    <View testID="organize-page" class="flex-1 bg-background">
      {/* Header */}
      <View class="flex-row items-center justify-between border-b border-border bg-card px-5 py-4">
        <View class="gap-1">
          <View class="flex-row items-center gap-2.5">
            <Text class="font-(family-name:--font-serif) text-lg font-semibold text-foreground">
              ✦ 一键自动化整理书签
            </Text>
            <Badge
              label={
                hasChanges()
                  ? `${summary().totalAffectedItems} 项可规则优化`
                  : "基础规则已整洁"
              }
              variant={hasChanges() ? "accent" : "default"}
            />
          </View>
          <View class="h-px w-6 bg-primary/50" />
          <Text class="text-xs italic text-muted-foreground">
            直连本机 OpenAI / Google 本地账号模型读取网页内容并按自然语言精准归类总结 · 同步支持离线极速规则整理（均可一键撤销）
          </Text>
        </View>

        <View class="flex-row items-center gap-2">
          <If when={canUndoOrganize()}>
            <Button
              testID="undo-auto-organize-btn"
              size="sm"
              variant="secondary"
              label="↩ 撤销上次整理"
              onPress={() => {
                undoLastOrganize();
              }}
            />
          </If>
          <Button
            testID="run-auto-organize-btn"
            size="sm"
            variant="secondary"
            disabled={!hasChanges()}
            label={
              hasChanges()
                ? `极速规则整理（${summary().totalAffectedItems} 条）`
                : "规则整理已完成"
            }
            onPress={() => {
              void runAutoOrganize();
            }}
          />
          <Button
            size="sm"
            variant="ghost"
            label="返回书签"
            onPress={() => setActivePage("library")}
          />
        </View>
      </View>

      <Scroll class="flex-1" contentClass="gap-4 p-5">
        {/* Completion Report Banner */}
        <If when={lastOrganizeReport()}>
          {(report) => (
            <View
              testID="organize-report-banner"
              class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-primary/45 bg-accent px-4 py-3"
            >
              <View class="flex-1 gap-0.5">
                <Text class="font-(family-name:--font-serif) text-sm font-semibold text-accent-foreground">
                  ✦{" "}
                  {report().mode === "ai"
                    ? `AI 已精准整理 ${report().summary.totalAffectedItems} 条书签（${report().providerLabel ?? "本地模型"} · ${formatRelativeTime(report().appliedAt)}）`
                    : `已自动整理 ${report().summary.totalAffectedItems} 条书签（${formatRelativeTime(report().appliedAt)}）`}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {report().mode === "ai"
                    ? `已更新标准化二级分类与中文网站摘要 · 清洗 ${report().summary.titleCleanCount} 个标题${report().summary.staleCount > 0 ? ` · 识别 ${report().summary.staleCount} 条失效链接` : ""}`
                    : `补充 ${report().summary.tagsAddedCount} 个标签 · 合并 ${report().summary.duplicateMergeCount} 组重复 · 清洗 ${report().summary.titleCleanCount} 个标题 · 归档 ${report().summary.staleCount} 条临时/失效链接`}
                  {report().backupPath ? " · 已自动生成安全备份" : ""}
                </Text>
              </View>
              <Button
                size="sm"
                variant="secondary"
                label="↩ 撤销本次整理"
                onPress={() => {
                  undoLastOrganize();
                }}
              />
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
              <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                LOCAL AI ARCHIVIST · 免登录接入本机 OpenAI + Google 本地账号模型
              </Text>
              <View class="h-px w-6 bg-primary/55" />
              <Text class="text-xs leading-5 text-muted-foreground">
                直接复用本机已登录的 OpenAI（Codex CLI）与 Google（Gemini CLI）账号，无需填写 API Key。自动抓取每个网站的真实标题与内容简介，按你的自然语言要求生成标准二级分类、精准标签与中文摘要备注。
              </Text>
            </View>
            <View class="flex-row items-center gap-1.5">
              <Button
                testID="organize-manage-providers-btn"
                size="sm"
                variant="secondary"
                label="⚙ 管理模型提供方 →"
                onPress={() => openProviderSettings()}
              />
              <Button
                size="sm"
                variant="ghost"
                disabled={aiProbing()}
                label={aiProbing() ? "检测中…" : "⟳ 重新检测"}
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
              <View class="flex-row items-center justify-between rounded-(--radius) border border-warning/45 bg-background px-3 py-2">
                <Text class="text-xs text-warning">
                  当前未启用任何模型提供方，请在「设置 → 模型提供方」中开启至少一个实例
                </Text>
                <Button
                  size="sm"
                  variant="primary"
                  label="前往启用 →"
                  onPress={() => openProviderSettings()}
                />
              </View>
            }
          >
            <View class="flex-row flex-wrap gap-2">
              <Each of={enabledProviders()}>
                {(inst) => {
                  const st = () => aiProviderStatuses()[inst().id];
                  return (
                    <View
                      role="button"
                      onPress={() => openProviderSettings()}
                      class="flex-row items-center gap-2 rounded-(--radius) border border-border bg-background px-3 py-1.5 hover:bg-muted/60"
                    >
                      <Badge
                        label={
                          st()?.ready
                            ? "● 已就绪"
                            : st()?.installed
                              ? "⚠ 需授权"
                              : "○ 未就绪"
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
                模型引擎：
              </Text>
              <Button
                testID="organize-provider-btn-auto"
                size="sm"
                variant={aiProviderChoice() === "auto" ? "primary" : "secondary"}
                label="自动协同（推荐）"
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
                  />
                )}
              </Each>
            </View>

            <View class="flex-row flex-wrap items-center gap-1.5">
              <Text class="text-xs font-medium text-muted-foreground">
                整理范围：
              </Text>
              <Each of={SCOPE_CHOICES}>
                {(sc) => (
                  <Button
                    size="sm"
                    variant={aiScope() === sc().id ? "primary" : "secondary"}
                    label={sc().label}
                    onPress={() => setAiScope(sc().id)}
                  />
                )}
              </Each>
            </View>
          </View>

          {/* Natural Language Instruction Box */}
          <View class="gap-2">
            <View class="flex-row items-center justify-between">
              <Text class="text-xs font-medium text-foreground">
                自然语言整理指令（可直接修改或点下方模板）
              </Text>
              <Text class="font-mono text-xs text-muted-foreground">
                待处理：{aiTargetCount()} 条书签
              </Text>
            </View>

            <Input
              testID="ai-instruction-input"
              multiline
              value={aiInstruction()}
              placeholder="例如：帮我读取网站内容，按「开发/前端」「AI/Agent」「设计/灵感」等二级分类归类，并为每条书签生成一句中文用途摘要…"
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
                      onPress={() => setAiInstruction(preset().instruction)}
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

          {/* Fetch real website info toggle + Run button */}
          <View class="flex-row flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <View class="flex-row items-center gap-2.5">
              <Switch
                checked={aiFetchSiteInfo()}
                onChange={(e) => setAiFetchSiteInfo(e.checked)}
                trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
              />
              <View class="gap-0.5">
                <Text class="text-xs font-medium text-foreground">
                  读取网站真实标题与简介（推荐）
                </Text>
                <Text class="text-xs italic text-muted-foreground">
                  并发抓取网页元信息并本地缓存 7 天，大幅提升分类准确度并顺带检测 404 死链
                </Text>
              </View>
            </View>

            <View class="flex-row items-center gap-2">
              <If when={aiRunning()}>
                <Button
                  size="sm"
                  variant="destructive"
                  label="停止"
                  onPress={() => cancelAiOrganize()}
                />
              </If>
              <Button
                testID="start-ai-organize-btn"
                size="md"
                variant="primary"
                disabled={aiRunning() || aiTargetCount() === 0}
                label={
                  aiRunning()
                    ? "AI 正在读取网页与归类…"
                    : `✦ AI 读取网页并整理（${aiTargetCount()} 条） →`
                }
                onPress={() => {
                  void startAiOrganize();
                }}
              />
            </View>
          </View>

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
                <If when={aiProviderChoice() === "google" && anyAiReady()}>
                  <View class="flex-row gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      label="改用 OpenAI (Codex) 本地账号立即整理 →"
                      onPress={() => {
                        setAiProviderChoice("openai");
                        void startAiOrganize();
                      }}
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
                    <Text class="font-(family-name:--font-serif) text-sm font-semibold text-foreground">
                      ✦ AI 整理方案预览（{pending().items.length} 条 · 由{" "}
                      {pending().providerDisplayName ||
                        (pending().providerUsed === "google"
                          ? "Google Gemini"
                          : pending().providerUsed === "claude"
                            ? "Claude"
                            : "Codex (OpenAI)")}{" "}
                      生成
                      {aiRunning() ? " · 实时流式更新中…" : ""}）
                    </Text>
                    <Text class="text-xs italic text-muted-foreground">
                      已读取 {pending().fetchedSiteCount} 个网站内容
                      {pending().elapsedMs > 0
                        ? ` · 耗时 ${(pending().elapsedMs / 1000).toFixed(1)}s`
                        : ""}
                      {pending().cachedHitCount > 0
                        ? ` · 缓存秒读 ${pending().cachedHitCount} 条`
                        : ""}
                      {pending().deadCanonicalUrls.length > 0
                        ? ` · 检测到 ${pending().deadCanonicalUrls.length} 条真实失效死链`
                        : ""}
                      {pending().fallbackNotice
                        ? ` · ${pending().fallbackNotice}`
                        : ""}
                    </Text>
                  </View>
                  <View class="flex-row items-center gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      label="放弃"
                      onPress={() => discardPendingAiPlan()}
                    />
                    <Button
                      testID="apply-ai-plan-btn"
                      size="sm"
                      variant="primary"
                      label={`✦ 一键应用 AI 方案（${pending().items.length} 条） →`}
                      onPress={() => {
                        void applyPendingAiPlan();
                      }}
                    />
                  </View>
                </View>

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
                                原标题：{row().beforeTitle}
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
                                label={`HTTP ${row().siteStatus ?? "失效"}`}
                                variant="destructive"
                              />
                            </If>
                          </View>
                        </View>

                        <If when={row().summary}>
                          <Text class="text-xs italic text-muted-foreground">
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
                    <Text class="text-xs italic text-muted-foreground">
                      另有 {pending().items.length - MAX_AI_PREVIEW} 条精准分类与摘要将在点击「一键应用」时同步写入…
                    </Text>
                  </If>
                </View>
              </View>
            )}
          </If>
        </View>

        {/* Offline Fast Rule Health Dashboard Hero */}
        <View class="gap-4 rounded-(--radius) border border-border bg-card p-4">
          <View class="flex-row items-center justify-between gap-4">
            <View class="gap-1">
              <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                OFFLINE FAST CLEANUP · 本地极速规则体检（共 {items().length} 条 · 零网络等待）
              </Text>
              <View class="h-px w-6 bg-primary/50" />
              <View class="flex-row items-baseline gap-2 pt-1">
                <Text class="font-mono text-2xl font-semibold text-foreground">
                  {summary().healthBefore}
                </Text>
                <If when={summary().healthAfter > summary().healthBefore}>
                  <Text class="font-mono text-sm text-primary">
                    → {summary().healthAfter} 分（预估提升 +
                    {summary().healthAfter - summary().healthBefore}）
                  </Text>
                </If>
                <If when={summary().healthAfter <= summary().healthBefore}>
                  <Text class="font-mono text-sm text-muted-foreground">
                    / 100 分
                  </Text>
                </If>
              </View>
            </View>

            <Button
              testID="hero-run-organize-btn"
              size="md"
              variant="secondary"
              disabled={!hasChanges()}
              label={
                hasChanges()
                  ? `执行本地极速整理 →`
                  : "✓ 基础规则已整洁"
              }
              onPress={() => {
                void runAutoOrganize();
              }}
            />
          </View>

          {/* 4 Metric Tiles */}
          <View class="flex-row flex-wrap gap-2.5">
            <View class="min-w-40 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="text-xs text-muted-foreground">规则自动打标签</Text>
              <Text class="font-mono text-lg font-semibold text-foreground">
                {summary().autoTagCount} 条
              </Text>
              <Text class="text-xs italic text-muted-foreground">
                预计补充 +{summary().tagsAddedCount} 个标签
              </Text>
            </View>

            <View class="min-w-40 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="text-xs text-muted-foreground">重复项规范合并</Text>
              <Text class="font-mono text-lg font-semibold text-foreground">
                {summary().duplicateMergeCount} 组
              </Text>
              <Text class="text-xs italic text-muted-foreground">
                统一跨账号与 utm 重复标题
              </Text>
            </View>

            <View class="min-w-40 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="text-xs text-muted-foreground">噪声标题清洗</Text>
              <Text class="font-mono text-lg font-semibold text-foreground">
                {summary().titleCleanCount} 条
              </Text>
              <Text class="text-xs italic text-muted-foreground">
                去除未读数、副本与裸 URL
              </Text>
            </View>

            <View class="min-w-40 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="text-xs text-muted-foreground">临时与失效链接</Text>
              <Text class="font-mono text-lg font-semibold text-foreground">
                {summary().staleCount} 条
              </Text>
              <Text class="text-xs italic text-muted-foreground">
                {opts().staleAction === "hide"
                  ? "安全隐藏（可撤销）"
                  : "标记 #待清理 标签"}
              </Text>
            </View>
          </View>
        </View>

        {/* Module 1: Auto-Categorize & Tagging */}
        <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-1 gap-1">
              <View class="flex-row items-center gap-2">
                <Text class="font-(family-name:--font-serif) text-sm font-semibold text-foreground">
                  01 · 本地规则分类与打标签
                </Text>
                <Badge
                  label={`${plan().autoTags.length} 条待补充`}
                  variant={plan().autoTags.length > 0 ? "accent" : "default"}
                />
              </View>
              <Text class="text-xs italic text-muted-foreground">
                内置 50+ 常见站点规则 + URL 路径特征 + 原浏览器文件夹语义归类（更精细的语义二级分类请使用上方 AI 整理）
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
              <Text class="text-xs text-muted-foreground">
                同时从原浏览器文件夹路径自动推导语义标签（忽略「书签栏 / 其他书签」等通用目录）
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
                <Text class="text-xs italic text-muted-foreground">
                  ✓ 所有可识别书签均已完成基础规则打标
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
                  <Text class="text-xs italic text-muted-foreground">
                    另有 {plan().autoTags.length - MAX_PREVIEW} 条将在一键整理时自动打标…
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
                <Text class="font-(family-name:--font-serif) text-sm font-semibold text-foreground">
                  02 · 重复书签智能合并
                </Text>
                <Badge
                  label={`${plan().duplicateMerges.length} 组重复`}
                  variant={
                    plan().duplicateMerges.length > 0 ? "warning" : "default"
                  }
                />
              </View>
              <Text class="text-xs italic text-muted-foreground">
                跨浏览器/跨账号或带 utm 追踪参数的重复链接，自动挑选最干净的标题统一保留（点击下方候选可切换保留标题）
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
                <Text class="text-xs italic text-muted-foreground">
                  ✓ 暂无待规范合并的重复书签组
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
                          label={`${merge().group.variants.length} 处出现`}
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
                <Text class="font-(family-name:--font-serif) text-sm font-semibold text-foreground">
                  03 · 噪声标题自动清洗
                </Text>
                <Badge
                  label={`${plan().titleCleanups.length} 条可清洗`}
                  variant={
                    plan().titleCleanups.length > 0 ? "accent" : "default"
                  }
                />
              </View>
              <Text class="text-xs italic text-muted-foreground">
                自动剥离未读消息计数（如 (12)）、浏览器后缀（- Google Chrome）、副本标记，并将裸 URL 转为可读标题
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
                <Text class="text-xs italic text-muted-foreground">
                  ✓ 所有书签标题均干净规范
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
                <Text class="font-(family-name:--font-serif) text-sm font-semibold text-foreground">
                  04 · 临时与失效链接归档
                </Text>
                <Badge
                  label={`${plan().staleItems.length} 条待处理`}
                  variant={
                    plan().staleItems.length > 0 ? "destructive" : "default"
                  }
                />
              </View>
              <Text class="text-xs italic text-muted-foreground">
                识别 localhost 临时开发地址、搜索引擎结果页与已标记失效链接，默认仅打上 #待清理 标签，绝不破坏原浏览器文件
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
              <Text class="text-xs text-muted-foreground">处理策略</Text>
              <View class="flex-row gap-2">
                <Button
                  size="sm"
                  variant={opts().staleAction === "tag" ? "primary" : "secondary"}
                  label="标记 #待清理（推荐）"
                  onPress={() => setOrganizeOption("staleAction", "tag")}
                />
                <Button
                  size="sm"
                  variant={opts().staleAction === "hide" ? "primary" : "secondary"}
                  label="从书签库隐藏（可撤销）"
                  onPress={() => setOrganizeOption("staleAction", "hide")}
                />
              </View>
            </View>

            <If
              when={plan().staleItems.length > 0}
              else={
                <Text class="text-xs italic text-muted-foreground">
                  ✓ 未发现临时开发链接或待归档失效书签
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
