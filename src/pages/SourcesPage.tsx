import { Scroll, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { formatRelativeTime } from "../components/format";
import { getBrowserMeta } from "../core/browsers";
import type { SourceOrigin } from "../core/types";
import {
  bridgePort,
  bridgeStatus,
  copyExtensionsUrl,
  discoveryErrors,
  extensionDir,
  isDemoMode,
  loadDemo,
  openSystemPrivacySettings,
  pickAndImportFiles,
  prepareExtensionInstall,
  removeSavedSource,
  setActivePage,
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
  if (origin === "extension") return "✦ 联网实时同步";
  if (origin === "imported") return "文件导入";
  return "本机直读";
}

function originBadgeVariant(
  origin?: SourceOrigin,
): "accent" | "default" | "warning" {
  if (origin === "extension") return "accent";
  if (origin === "imported") return "warning";
  return "default";
}

export function SourcesPage() {
  return (
    <View testID="sources-page" class="flex-1 bg-background">
      {/* Header */}
      <View class="flex-row items-center justify-between border-b border-border bg-card px-5 py-4">
        <View class="gap-1">
          <View class="flex-row items-center gap-2.5">
            <Text class="font-(family-name:--font-serif) text-lg font-semibold text-foreground">
              多账号一键同步 · {t("nav.manageSources")}
            </Text>
            <Badge
              label={
                bridgeStatus() === "running"
                  ? `● 本地同步桥已就绪 :${bridgePort()}`
                  : "○ 本地同步桥待启动"
              }
              variant={bridgeStatus() === "running" ? "accent" : "default"}
            />
          </View>
          <View class="h-px w-6 bg-primary/50" />
          <Text class="text-xs italic text-muted-foreground">
            汇总本机所有 Chrome / Edge / Brave / Arc 登录的 Google 账号书签（只读聚合，不改动原书签）
          </Text>
        </View>
        <View class="flex-row items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            label={t("actions.useDemo")}
            onPress={() => loadDemo()}
          />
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
              void syncAll({ forceReal: true });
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
        {/* Hero Card: Zero-jargon 3-step multi-Google-account live injection */}
        <View
          testID="account-connect-wizard"
          class="gap-3.5 rounded-(--radius) border border-primary/40 bg-card p-4"
        >
          <View class="flex-row items-start justify-between gap-3">
            <View class="flex-1 gap-1">
              <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                ONE-CLICK MULTI-ACCOUNT SYNC · 小白 3 步一键注入所有 Google 账号
              </Text>
              <View class="h-px w-6 bg-primary/55" />
              <Text class="text-xs leading-5 text-muted-foreground">
                免配置系统权限：在每个登录了不同 Google 账号的 Chrome / Edge / Brave / Arc 窗口安装一次配套插件，点一下「一键注入」即可把全部联网书签自动汇总到此处，后续新增或修改书签还会自动同步。
              </Text>
            </View>
          </View>

          <View class="flex-row flex-wrap gap-2.5">
            <View class="min-w-52 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="font-mono text-xs font-semibold text-primary">
                STEP 01 · 打开插件文件夹
              </Text>
              <Text class="text-xs leading-5 text-muted-foreground">
                点击下方蓝色按钮，自动生成「chrome-extension」文件夹并打开，同时复制扩展安装页地址。
              </Text>
            </View>

            <View class="min-w-52 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="font-mono text-xs font-semibold text-primary">
                STEP 02 · 拖进浏览器安装
              </Text>
              <Text class="text-xs leading-5 text-muted-foreground">
                在浏览器地址栏按 ⌘V 粘贴 chrome://extensions 回车，打开右上角「开发者模式」，把文件夹直接拖进页面即可。
              </Text>
            </View>

            <View class="min-w-52 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="font-mono text-xs font-semibold text-primary">
                STEP 03 · 按账号一键注入
              </Text>
              <Text class="text-xs leading-5 text-muted-foreground">
                切换到每个 Google 账号窗口，点击右上角蓝晒 ✦ 图标 →「一键注入当前账号书签」，2 秒内自动出现在下方列表。
              </Text>
            </View>
          </View>

          <View class="flex-row flex-wrap items-center gap-2 pt-0.5">
            <Button
              testID="sources-install-ext-btn"
              size="sm"
              variant="primary"
              label="✦ ① 打开同步插件文件夹（并复制安装地址） →"
              onPress={() => {
                void prepareExtensionInstall();
              }}
            />
            <Button
              testID="sources-copy-ext-url-btn"
              size="sm"
              variant="secondary"
              label="复制 chrome://extensions"
              onPress={() => {
                void copyExtensionsUrl();
              }}
            />
            <Button
              testID="sources-pick-file-btn"
              size="sm"
              variant="secondary"
              label="选择 / 拖入书签文件（Bookmarks / HTML）"
              onPress={() => {
                void pickAndImportFiles();
              }}
            />
            <Button
              testID="sources-open-privacy-btn"
              size="sm"
              variant="ghost"
              label="开启 macOS 完全磁盘访问权限（直读本机）"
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
                  插件文件夹路径：{dir()}
                </Text>
              </View>
            )}
          </If>

          <Text class="text-xs italic text-muted-foreground">
            快捷提示：也可以直接把浏览器导出的 .html 书签文件、Chrome 的 Bookmarks 文件或 JSON 备份拖进应用窗口任意位置，自动识别并导入。
          </Text>
        </View>

        {/* Demo mode exit bar */}
        <If when={isDemoMode()}>
          <View class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-warning/45 bg-card px-4 py-3">
            <Text class="text-xs text-foreground">
              当前处于演示数据模式。点击浏览器插件「一键注入」或导入文件后会自动切回真实书签库。
            </Text>
            <Button
              size="sm"
              variant="secondary"
              label="切回真实同步来源"
              onPress={() => {
                void syncAll({ forceReal: true });
              }}
            />
          </View>
        </If>

        {/* Subtle permission hint if local scan had EPERM */}
        <If when={discoveryErrors().length > 0}>
          <View class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border bg-card px-4 py-2.5">
            <Text class="flex-1 text-xs text-muted-foreground">
              本机自动扫描有 {discoveryErrors().length} 个浏览器目录受 macOS 隐私保护拦截（EPERM）。使用上方「同步插件一键注入」无需授予磁盘权限；若希望直读本机目录，请点击右侧授权。
            </Text>
            <Button
              size="sm"
              variant="ghost"
              label="打开系统设置 →"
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
              <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                CONNECTED ACCOUNTS · 已接入的浏览器与 Google 账号（{sources().length}）
              </Text>
              <View class="h-px w-5 bg-primary/45" />
            </View>
          </View>

          <If
            when={sources().length > 0}
            else={
              <View class="items-center justify-center gap-2 rounded-(--radius) border border-border bg-card p-8">
                <Text class="text-base text-primary/55">✦</Text>
                <Text class="font-(family-name:--font-serif) text-sm font-medium text-foreground">
                  尚未接入浏览器账号
                </Text>
                <Text class="text-xs italic text-muted-foreground">
                  点击上方「① 打开同步插件文件夹」即可 30 秒接入全部 Google 账号，或拖入导出的 .html 书签文件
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
                                <Text class="font-(family-name:--font-serif) text-sm font-semibold text-foreground">
                                  {src().channel ?? meta().label} · {src().name}
                                </Text>
                                <Badge
                                  label={originBadgeLabel(src().origin)}
                                  variant={originBadgeVariant(src().origin)}
                                />
                              </View>
                              <Text class="line-clamp-1 text-xs italic text-muted-foreground">
                                {src().account
                                  ? `${src().account} | ${src().profileDir}`
                                  : src().profileDir}
                              </Text>
                            </View>
                          </View>

                          <View class="flex-row items-center gap-3">
                            <Text class="font-mono text-xs font-semibold text-foreground">
                              {count()} 条
                            </Text>
                            <Switch
                              checked={src().enabled}
                              onChange={() => toggleSource(src().id)}
                              trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                              thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
                            />
                            <If when={canRemove()}>
                              <Button
                                size="sm"
                                variant="ghost"
                                label="移除"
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
                          <Text class="shrink-0 text-xs italic text-muted-foreground">
                            {src().lastSyncedAt
                              ? `同步于 ${formatRelativeTime(src().lastSyncedAt!)}`
                              : "未同步"}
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
