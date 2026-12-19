import { Scroll, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { t } from "nsh/i18n";
import {
  appLocale,
  exportBackup,
  exportHtml,
  normalizeOptions,
  runAutoTagRules,
  setActivePage,
  setAppLocale,
  setNormalizeOption,
  setSyncIntervalSec,
  syncIntervalSec,
} from "../store";
import { Kbd } from "../ui/Badge";
import { Button } from "../ui/Button";

const INTERVALS = [30, 60, 180, 300] as const;

export function SettingsPage() {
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

  return (
    <View testID="settings-page" class="flex-1 bg-background">
      <View class="flex-row items-center justify-between border-b border-border bg-card px-5 py-4">
        <View class="gap-1">
          <Text class="font-(family-name:--font-serif) text-lg font-semibold text-foreground">
            {t("nav.settings")}
          </Text>
          <View class="h-px w-6 bg-primary/50" />
          <Text class="text-xs italic text-muted-foreground">
            同步频率、URL 规范化聚合规则、快捷键与蓝晒藏书馆语言偏好
          </Text>
        </View>
        <Button
          size="sm"
          variant="ghost"
          label="返回书签"
          onPress={() => setActivePage("library")}
        />
      </View>

      <Scroll class="flex-1" contentClass="gap-5 p-5">
        {/* Sync interval */}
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
                  variant={syncIntervalSec() === sec() ? "primary" : "secondary"}
                  label={`${sec()} 秒`}
                  onPress={() => setSyncIntervalSec(sec())}
                />
              )}
            </Each>
          </View>
        </View>

        {/* URL normalization */}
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

        {/* Shortcuts & Language */}
        <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
          <View class="gap-1">
            <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
              快捷键与语言
            </Text>
            <View class="h-px w-5 bg-primary/45" />
          </View>
          <View class="flex-row items-center justify-between">
            <Text class="text-xs text-muted-foreground">全局快速搜索面板</Text>
            <Kbd>⌥Space</Kbd>
          </View>
          <View class="flex-row items-center justify-between">
            <Text class="text-xs text-muted-foreground">主窗口聚焦搜索</Text>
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

        {/* Automation & Backup */}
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
      </Scroll>
    </View>
  );
}
