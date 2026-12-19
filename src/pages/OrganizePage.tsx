import { Scroll, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { formatRelativeTime } from "../components/format";
import {
  canUndoOrganize,
  formatSourceLabel,
  items,
  lastOrganizeReport,
  organizeOptions,
  organizePlan,
  runAutoOrganize,
  setActivePage,
  setDuplicateTitleChoice,
  setOrganizeOption,
  undoLastOrganize,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";

const MAX_PREVIEW = 8;

export function OrganizePage() {
  const plan = () => organizePlan();
  const summary = () => plan().summary;
  const opts = () => organizeOptions();
  const hasChanges = () => summary().totalAffectedItems > 0;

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
                  ? `${summary().totalAffectedItems} 项可自动优化`
                  : "书签库已整洁"
              }
              variant={hasChanges() ? "accent" : "default"}
            />
          </View>
          <View class="h-px w-6 bg-primary/50" />
          <Text class="text-xs italic text-muted-foreground">
            自动分类打标 · 重复项合并 · 噪声标题清洗 · 临时/失效链接归档（整理前自动备份，支持随时一键撤销）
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
            variant="primary"
            disabled={!hasChanges()}
            label={
              hasChanges()
                ? `✦ 一键自动整理（${summary().totalAffectedItems} 条） →`
                : "✦ 书签库已整洁"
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
                  ✦ 已自动整理 {report().summary.totalAffectedItems} 条书签（
                  {formatRelativeTime(report().appliedAt)}）
                </Text>
                <Text class="text-xs text-muted-foreground">
                  补充 {report().summary.tagsAddedCount} 个标签 · 合并{" "}
                  {report().summary.duplicateMergeCount} 组重复 · 清洗{" "}
                  {report().summary.titleCleanCount} 个标题 · 归档{" "}
                  {report().summary.staleCount} 条临时/失效链接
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

        {/* Health Dashboard Hero */}
        <View class="gap-4 rounded-(--radius) border border-primary/35 bg-card p-4">
          <View class="flex-row items-center justify-between gap-4">
            <View class="gap-1">
              <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                ARCHIVE HEALTH · 书签库整洁度评估（共 {items().length} 条）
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
              variant="primary"
              disabled={!hasChanges()}
              label={
                hasChanges()
                  ? `✦ 立即执行一键整理 →`
                  : "✓ 当前无需整理"
              }
              onPress={() => {
                void runAutoOrganize();
              }}
            />
          </View>

          {/* 4 Metric Tiles */}
          <View class="flex-row flex-wrap gap-2.5">
            <View class="min-w-40 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="text-xs text-muted-foreground">自动分类打标签</Text>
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
                  01 · 智能自动分类与打标签
                </Text>
                <Badge
                  label={`${plan().autoTags.length} 条待补充`}
                  variant={plan().autoTags.length > 0 ? "accent" : "default"}
                />
              </View>
              <Text class="text-xs italic text-muted-foreground">
                内置 45+ 主流开发/AI/设计/云服务/效率站点规则 + URL 路径特征 + 原浏览器文件夹语义归类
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
                  ✓ 所有可识别书签均已完成分类打标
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
                            <Badge label={`+#${tag()}`} variant="accent" />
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
