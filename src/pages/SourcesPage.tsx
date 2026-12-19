import { Scroll, Text, View } from "nsh";
import { Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { formatRelativeTime } from "../components/format";
import { PermissionNotice } from "../components/PermissionNotice";
import { getBrowserMeta } from "../core/browsers";
import {
  discoveryErrors,
  loadDemo,
  setActivePage,
  sources,
  syncAll,
  syncStatus,
  toggleSource,
  viewCounts,
} from "../store";
import { Button } from "../ui/Button";
import { SourceDot } from "../ui/SourceDot";

export function SourcesPage() {
  return (
    <View testID="sources-page" class="flex-1 bg-background">
      {/* Header */}
      <View class="flex-row items-center justify-between border-b border-border bg-card px-5 py-3.5">
        <View class="gap-0.5">
          <Text class="text-base font-semibold text-foreground">
            {t("nav.manageSources")}
          </Text>
          <Text class="text-xs text-muted-foreground">
            管理已发现的 Chromium 系浏览器 Profile（本地只读同步，不修改原书签文件）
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
            label={syncStatus() === "syncing" ? t("actions.syncing") : t("actions.syncNow")}
            disabled={syncStatus() === "syncing"}
            onPress={() => {
              void syncAll();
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

      <Scroll class="flex-1" contentClass="gap-3 p-5">
        <If when={discoveryErrors().length > 0}>
          <PermissionNotice />
        </If>

        <If
          when={sources().length > 0}
          else={
            <View class="items-center justify-center gap-2 rounded-(--radius) border border-border bg-card p-8">
              <Text class="text-sm font-medium text-foreground">
                未检测到可读取的浏览器来源
              </Text>
              <Text class="text-xs text-muted-foreground">
                点击右上角「使用演示数据」可立即体验跨浏览器检索与聚合效果
              </Text>
            </View>
          }
        >
          <View class="gap-2.5">
            <Each of={sources()}>
              {(src) => {
                const meta = () => getBrowserMeta(src().browser);
                const count = () => viewCounts().bySource[src().id] ?? 0;
                return (
                  <View class="gap-2 rounded-(--radius) border border-border bg-card p-4">
                    <View class="flex-row items-center justify-between gap-3">
                      <View class="flex-row items-center gap-2.5">
                        <SourceDot browser={src().browser} size="md" />
                        <View class="gap-0.5">
                          <Text class="text-sm font-semibold text-foreground">
                            {meta().label} · {src().name}
                          </Text>
                          <Text class="text-xs text-muted-foreground">
                            {src().account
                              ? `${src().account} · ${src().profileDir}`
                              : src().profileDir}
                          </Text>
                        </View>
                      </View>

                      <View class="flex-row items-center gap-3">
                        <Text class="font-mono text-xs text-muted-foreground">
                          {count()} 条
                        </Text>
                        <Switch
                          checked={src().enabled}
                          onChange={() => toggleSource(src().id)}
                          trackClass="h-5 w-9 rounded-full bg-muted p-0.5 checked:bg-primary"
                          thumbClass="h-4 w-4 rounded-full bg-card transition-transform checked:translate-x-4"
                        />
                      </View>
                    </View>

                    <View class="flex-row items-center justify-between gap-2 border-t border-border pt-2">
                      <Text class="line-clamp-1 flex-1 font-mono text-xs text-muted-foreground">
                        {src().bookmarksPath}
                      </Text>
                      <Text class="shrink-0 text-xs text-muted-foreground">
                        {src().lastSyncedAt
                          ? `同步于 ${formatRelativeTime(src().lastSyncedAt!)}`
                          : "未同步"}
                      </Text>
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </Scroll>
    </View>
  );
}
