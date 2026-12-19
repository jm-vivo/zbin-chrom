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
      <View class="flex-row items-center justify-between border-b border-border bg-card px-5 py-4">
        <View class="gap-1">
          <Text class="font-(family-name:--font-serif) text-lg font-semibold text-foreground">
            {t("nav.manageSources")}
          </Text>
          <View class="h-px w-6 bg-primary/50" />
          <Text class="text-xs italic text-muted-foreground">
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
            label={
              syncStatus() === "syncing"
                ? t("actions.syncing")
                : `${t("actions.syncNow")} →`
            }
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

      <Scroll class="flex-1" contentClass="gap-3.5 p-5">
        <If when={discoveryErrors().length > 0}>
          <PermissionNotice />
        </If>

        <If
          when={sources().length > 0}
          else={
            <View class="items-center justify-center gap-2 rounded-(--radius) border border-border bg-card p-8">
              <Text class="text-base text-primary/55">✦</Text>
              <Text class="font-(family-name:--font-serif) text-sm font-medium text-foreground">
                未检测到可读取的浏览器来源
              </Text>
              <Text class="text-xs italic text-muted-foreground">
                点击右上角「使用演示数据」可立即体验跨浏览器检索与聚合效果
              </Text>
            </View>
          }
        >
          <View class="gap-3">
            <Each of={sources()}>
              {(src) => {
                const meta = () => getBrowserMeta(src().browser);
                const count = () => viewCounts().bySource[src().id] ?? 0;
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
                        <View class="flex-row items-center gap-2.5">
                          <SourceDot browser={src().browser} size="md" />
                          <View class="gap-0.5">
                            <Text class="font-(family-name:--font-serif) text-sm font-semibold text-foreground">
                              {meta().label} · {src().name}
                            </Text>
                            <Text class="text-xs italic text-muted-foreground">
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
      </Scroll>
    </View>
  );
}
