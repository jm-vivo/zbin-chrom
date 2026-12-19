import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import {
  bridgePort,
  bridgeStatus,
  discoveryErrors,
  loadDemo,
  openSystemPrivacySettings,
  pickAndImportFiles,
  prepareExtensionInstall,
  setActivePage,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";

export function PermissionNotice() {
  return (
    <View
      testID="permission-notice"
      class="m-4 gap-3.5 rounded-(--radius) border border-primary/35 bg-card p-4"
    >
      <View class="flex-row items-start justify-between gap-3">
        <View class="flex-1 gap-1.5">
          <Text class="font-(family-name:--font-serif) text-sm font-semibold text-foreground">
            ✦ {t("permission.title")}
          </Text>
          <View class="h-px w-6 bg-primary/55" />
          <Text class="text-xs leading-5 text-muted-foreground">
            {t("permission.desc")}
          </Text>
        </View>
        <Badge
          label={
            bridgeStatus() === "running"
              ? `● 同步服务就绪 :${bridgePort()}`
              : "○ 同步服务待启动"
          }
          variant={bridgeStatus() === "running" ? "accent" : "default"}
        />
      </View>

      {/* Beginner-friendly 3-step strip */}
      <View class="flex-row flex-wrap gap-2 rounded-(--radius) border border-border bg-background p-3">
        <View class="min-w-44 flex-1 gap-0.5">
          <Text class="font-mono text-xs font-semibold text-primary">
            01 · 准备插件
          </Text>
          <Text class="text-xs text-muted-foreground">
            点下方蓝色按钮打开插件目录并自动复制安装地址
          </Text>
        </View>
        <View class="min-w-44 flex-1 gap-0.5">
          <Text class="font-mono text-xs font-semibold text-primary">
            02 · 拖进浏览器
          </Text>
          <Text class="text-xs text-muted-foreground">
            地址栏粘贴 chrome://extensions，开开发者模式后拖入
          </Text>
        </View>
        <View class="min-w-44 flex-1 gap-0.5">
          <Text class="font-mono text-xs font-semibold text-primary">
            03 · 账号一键注入
          </Text>
          <Text class="text-xs text-muted-foreground">
            每个 Google 账号窗口点 ✦ 图标 → 一键注入即实时同步
          </Text>
        </View>
      </View>

      <View class="flex-row flex-wrap items-center gap-2">
        <Button
          testID="prepare-extension-btn"
          variant="primary"
          size="sm"
          label="✦ ① 打开同步插件文件夹（免权限 · 推荐） →"
          onPress={() => {
            void prepareExtensionInstall();
          }}
        />
        <Button
          testID="pick-import-btn"
          variant="secondary"
          size="sm"
          label="选择 / 拖入书签文件"
          onPress={() => {
            void pickAndImportFiles();
          }}
        />
        <Button
          testID="open-privacy-btn"
          variant="secondary"
          size="sm"
          label="开启系统磁盘权限"
          onPress={() => {
            void openSystemPrivacySettings();
          }}
        />
        <Button
          testID="load-demo-btn"
          variant="ghost"
          size="sm"
          label={`${t("actions.useDemo")} →`}
          onPress={() => loadDemo()}
        />
        <Button
          variant="ghost"
          size="sm"
          label="详细接入向导"
          onPress={() => setActivePage("sources")}
        />
      </View>

      <If when={discoveryErrors().length > 0}>
        <Text class="text-xs italic text-muted-foreground">
          提示：当前检测到 {discoveryErrors().length} 个本机浏览器目录受系统隐私保护（EPERM）；也可以直接把浏览器导出的 .html 书签或 Bookmarks 文件拖到窗口内导入。
        </Text>
      </If>
    </View>
  );
}
