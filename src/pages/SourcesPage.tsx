import { Clipboard, computed, Scroll, signal, Text, View } from "nsh";
import { Input, Menu, MenuItem, MenuSeparator, Switch } from "nsh/base";
import { t } from "nsh/i18n";
import { formatRelativeTime } from "../components/format";
import {
  buildSourceDisplayMap,
  type AccountTone,
  type SourceDisplayInfo,
} from "../core/source-display";
import type { SourceOrigin } from "../core/types";
import {
  bridgePort,
  bridgeStatus,
  copyExtensionsUrl,
  discoveryErrors,
  extensionDir,
  openSystemPrivacySettings,
  pickAndImportFiles,
  prepareExtensionInstall,
  removeSavedSource,
  setActivePage,
  setSourceAlias,
  showToast,
  sourceAliases,
  sources,
  syncAll,
  syncStatus,
  toggleSource,
  viewCounts,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";

function originLabel(origin?: SourceOrigin): string {
  if (origin === "extension") return t("sources.live");
  if (origin === "imported") return t("sources.file");
  return t("sources.local");
}

function originTextClean(origin?: SourceOrigin): string {
  return originLabel(origin).replace(/^✦\s*/, "");
}

function toneBgClass(tone: AccountTone): Record<string, boolean> {
  return {
    "bg-tag-dev": tone === "dev",
    "bg-tag-read": tone === "read",
    "bg-tag-ai": tone === "ai",
    "bg-tag-work": tone === "work",
    "bg-tag-docs": tone === "docs",
    "bg-tag-design": tone === "design",
    "bg-tag-media": tone === "media",
  };
}

async function copyField(value: string, label: string): Promise<void> {
  try {
    await Clipboard.writeText(value);
    showToast(t("sources.copySuccess", { label }));
  } catch {
    showToast(t("sources.copyFailed"));
  }
}

function DetailRow(props: {
  label: string;
  value: string;
  copyable?: boolean;
  copyTestID?: string;
}) {
  return (
    <View class="flex-row items-center justify-between gap-2 py-1">
      <Text class="w-24 shrink-0 text-xs text-muted-foreground">
        {props.label}
      </Text>
      <View selectable class="min-w-0 flex-1">
        <Text class="font-mono text-xs text-foreground">{props.value}</Text>
      </View>
      <If when={props.copyable}>
        <Button
          testID={props.copyTestID}
          size="sm"
          variant="ghost"
          label={t("sources.copy")}
          accessibilityLabel={`${t("sources.copy")} ${props.label}`}
          onPress={() => {
            void copyField(props.value, props.label);
          }}
        />
      </If>
    </View>
  );
}

export function SourcesPage() {
  const expandedIds = signal<string[]>([]);
  const editingId = signal<string | null>(null);
  const aliasDraft = signal("");

  const displayMap = computed(() =>
    buildSourceDisplayMap(sources(), sourceAliases(), {
      originLabel: originTextClean,
      noEmailLabel: t("sources.noEmail"),
      accountIndexLabel: (index) => t("sources.accountIndex", { index }),
      unnamedLabel: t("sources.unnamed"),
    }),
  );

  const isExpanded = (id: string) => expandedIds().includes(id);

  const toggleDetails = (id: string) => {
    expandedIds.update((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const beginEditAlias = (id: string, info: SourceDisplayInfo) => {
    editingId.set(id);
    aliasDraft.set(info.hasCustomAlias ? info.displayName : "");
  };

  const cancelEditAlias = () => {
    editingId.set(null);
    aliasDraft.set("");
  };

  const submitAlias = (id: string) => {
    setSourceAlias(id, aliasDraft());
    cancelEditAlias();
  };

  const resetAlias = (id: string) => {
    setSourceAlias(id, "");
    cancelEditAlias();
  };

  return (
    <View testID="sources-page" class="flex-1 bg-mist">
      {/* Header */}
      <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-5 py-4">
        <View class="min-w-0 flex-1 gap-1">
          <View class="flex-row flex-wrap items-center gap-2.5">
            <Text class="text-lg font-semibold text-foreground">
              {t("sources.heading", { section: t("nav.manageSources") })}
            </Text>
            <Badge
              label={
                bridgeStatus() === "running"
                  ? t("sources.ready")
                  : t("sources.waiting")
              }
              variant={bridgeStatus() === "running" ? "accent" : "default"}
            />
          </View>
          <Text class="text-xs text-muted-foreground">
            {t("sources.description")}
          </Text>
        </View>
        <View class="shrink-0 flex-row items-center gap-2">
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
            label={t("actions.back")}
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
              <Text class="text-xs font-semibold text-primary">
                {t("sources.guide")}
              </Text>
              <View class="h-px w-6 bg-primary/55" />
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("sources.guideHint")}
              </Text>
            </View>
          </View>

          <View class="flex-row flex-wrap gap-2.5">
            <View class="min-w-52 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="font-mono text-xs font-semibold text-primary">
                {t("sources.folderStep")}
              </Text>
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("sources.folderHint")}
              </Text>
            </View>

            <View class="min-w-52 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="font-mono text-xs font-semibold text-primary">
                {t("sources.installStep")}
              </Text>
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("sources.installHint")}
              </Text>
            </View>

            <View class="min-w-52 flex-1 gap-1 rounded-(--radius) border border-border bg-background p-3">
              <Text class="font-mono text-xs font-semibold text-primary">
                {t("sources.syncStep")}
              </Text>
              <Text class="text-xs leading-5 text-muted-foreground">
                {t("sources.syncHint")}
              </Text>
            </View>
          </View>

          <View class="flex-row flex-wrap items-center gap-2 pt-0.5">
            <Button
              testID="sources-install-ext-btn"
              size="sm"
              variant="primary"
              label={t("sources.openFolder")}
              onPress={() => {
                void prepareExtensionInstall();
              }}
            />
            <Button
              testID="sources-copy-ext-url-btn"
              size="sm"
              variant="secondary"
              label={t("sources.copyUrl")}
              onPress={() => {
                void copyExtensionsUrl();
              }}
            />
            <Button
              testID="sources-pick-file-btn"
              size="sm"
              variant="secondary"
              label={t("sources.import")}
              onPress={() => {
                void pickAndImportFiles();
              }}
            />
            <Button
              testID="sources-open-privacy-btn"
              size="sm"
              variant="ghost"
              label={t("sources.diskAccess")}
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
                  {t("sources.path", { path: dir() })}
                </Text>
              </View>
            )}
          </If>

          <Text class="text-xs text-muted-foreground">
            {t("sources.drop")}
          </Text>
        </View>

        {/* Subtle permission hint if local scan had EPERM */}
        <If when={discoveryErrors().length > 0}>
          <View class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border bg-card px-4 py-2.5">
            <Text class="flex-1 text-xs text-muted-foreground">
              {t("sources.blocked", { count: discoveryErrors().length })}
            </Text>
            <Button
              size="sm"
              variant="ghost"
              label={t("sources.openSettings")}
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
              <Text class="text-xs font-semibold text-primary">
                {t("sources.connected", { count: sources().length })}
              </Text>
              <View class="h-px w-5 bg-primary/45" />
            </View>
          </View>

          <If
            when={sources().length > 0}
            else={
              <View class="items-center justify-center gap-2 rounded-(--radius) border border-border bg-card p-8">
                <Text class="text-base text-primary/55">✦</Text>
                <Text class="text-sm font-medium text-foreground">
                  {t("sources.empty")}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {t("sources.emptyHint")}
                </Text>
              </View>
            }
          >
            <View class="gap-3">
              <Each of={sources()}>
                {(src) => {
                  const info = () => displayMap().get(src().id)!;
                  const count = () => viewCounts().bySource[src().id] ?? 0;
                  const expanded = () => isExpanded(src().id);
                  const editing = () => editingId() === src().id;
                  const canRemove = () =>
                    src().origin === "extension" || src().origin === "imported";
                  const statusText = () =>
                    src().enabled
                      ? t("sources.statusEnabled")
                      : t("sources.statusDisabled");
                  const syncEndpoint = () => `http://127.0.0.1:${bridgePort()}`;

                  return (
                    <View
                      testID={`source-card-${src().id}`}
                      class="overflow-hidden rounded-(--radius) border border-border bg-card"
                    >
                      {/* Distinct per-account color accent stripe */}
                      <View
                        class="h-0.5 w-full"
                        classList={toneBgClass(info().tone)}
                      />

                      <View class="gap-2.5 p-4">
                        <View class="flex-row items-center justify-between gap-3">
                          <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                            {/* Distinct text + color badge instead of identical browser dot */}
                            <View
                              testID={`source-badge-${src().id}`}
                              accessibilityLabel={info().accessibilityLabel}
                              class="h-8 min-w-8 shrink-0 items-center justify-center rounded-lg px-1.5"
                              classList={toneBgClass(info().tone)}
                            >
                              <Text class="font-mono text-xs font-semibold text-tag-foreground">
                                {info().badgeText}
                              </Text>
                            </View>

                            <View class="min-w-0 flex-1 gap-0.5">
                              <View class="min-w-0 flex-row items-center gap-1.5">
                                <Text
                                  testID={`source-title-${src().id}`}
                                  class="min-w-0 shrink line-clamp-1 text-sm font-semibold text-foreground"
                                >
                                  {info().displayName}
                                </Text>
                                <If when={info().disambiguator}>
                                  {(dis) => (
                                    <Badge label={dis()} variant="default" />
                                  )}
                                </If>
                              </View>
                              <Text
                                testID={`source-subtitle-${src().id}`}
                                class="min-w-0 line-clamp-1 text-xs text-muted-foreground"
                              >
                                {info().subtitle}
                              </Text>
                            </View>
                          </View>

                          <View class="shrink-0 flex-row items-center gap-2.5">
                            <Text
                              testID={`source-count-${src().id}`}
                              class="shrink-0 font-mono text-xs font-semibold text-foreground"
                            >
                              {t("status.total", { count: count() })}
                            </Text>
                            <View class="shrink-0 flex-row items-center gap-1.5">
                              <Text
                                testID={`source-status-${src().id}`}
                                class="shrink-0 text-xs"
                                classList={{
                                  "font-medium text-success": src().enabled,
                                  "text-muted-foreground": !src().enabled,
                                }}
                              >
                                {statusText()}
                              </Text>
                              <Switch
                                testID={`source-enabled-${src().id}`}
                                checked={src().enabled}
                                accessibilityLabel={t("sources.toggleStatus", {
                                  name: info().displayName,
                                  status: statusText(),
                                })}
                                onChange={() => toggleSource(src().id)}
                                class="focus-visible:rounded-full focus-visible:border-ring"
                                trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                                thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
                              />
                            </View>
                            <Menu
                              align="end"
                              popupClass="min-w-44 rounded-xl border border-border bg-popover p-1 shadow-md"
                              trigger={
                                <View
                                  testID={`source-menu-${src().id}`}
                                  role="button"
                                  accessibilityLabel={`${info().displayName} · ${t("sources.moreActions")}`}
                                  class="h-7 w-7 shrink-0 items-center justify-center rounded-(--radius) border border-transparent hover:bg-muted focus-visible:border-ring focus-visible:bg-accent"
                                >
                                  <Text class="text-sm font-semibold text-muted-foreground">
                                    ⋯
                                  </Text>
                                </View>
                              }
                            >
                              <MenuItem
                                testID={`source-edit-alias-${src().id}`}
                                class="rounded-lg px-3 py-1.5 hover:bg-accent focus:bg-accent"
                                onSelect={() => beginEditAlias(src().id, info())}
                              >
                                <Text class="text-xs text-popover-foreground">
                                  {t("sources.editAlias")}
                                </Text>
                              </MenuItem>
                              <MenuItem
                                testID={`source-menu-details-${src().id}`}
                                class="rounded-lg px-3 py-1.5 hover:bg-accent focus:bg-accent"
                                onSelect={() => toggleDetails(src().id)}
                              >
                                <Text class="text-xs text-popover-foreground">
                                  {expanded()
                                    ? t("sources.hideDetails")
                                    : t("sources.showDetails")}
                                </Text>
                              </MenuItem>
                              <MenuSeparator class="my-1 h-px bg-border" />
                              <If when={src().account}>
                                {(acc) => (
                                  <MenuItem
                                    testID={`source-menu-copy-account-${src().id}`}
                                    class="rounded-lg px-3 py-1.5 hover:bg-accent focus:bg-accent"
                                    onSelect={() => {
                                      void copyField(
                                        acc(),
                                        t("sources.detailAccount"),
                                      );
                                    }}
                                  >
                                    <Text class="text-xs text-popover-foreground">
                                      {t("sources.copyAccount")}
                                    </Text>
                                  </MenuItem>
                                )}
                              </If>
                              <MenuItem
                                testID={`source-menu-copy-path-${src().id}`}
                                class="rounded-lg px-3 py-1.5 hover:bg-accent focus:bg-accent"
                                onSelect={() => {
                                  void copyField(
                                    src().bookmarksPath,
                                    t("sources.detailPath"),
                                  );
                                }}
                              >
                                <Text class="text-xs text-popover-foreground">
                                  {t("sources.copyPath")}
                                </Text>
                              </MenuItem>
                              <If when={src().origin === "extension"}>
                                <MenuItem
                                  testID={`source-menu-copy-endpoint-${src().id}`}
                                  class="rounded-lg px-3 py-1.5 hover:bg-accent focus:bg-accent"
                                  onSelect={() => {
                                    void copyField(
                                      syncEndpoint(),
                                      t("sources.detailEndpoint"),
                                    );
                                  }}
                                >
                                  <Text class="text-xs text-popover-foreground">
                                    {t("sources.copyEndpoint")}
                                  </Text>
                                </MenuItem>
                              </If>
                              <If when={canRemove()}>
                                <MenuSeparator class="my-1 h-px bg-border" />
                                <MenuItem
                                  testID={`source-menu-remove-${src().id}`}
                                  destructive
                                  class="rounded-lg px-3 py-1.5 hover:bg-destructive/10 focus:bg-destructive/10"
                                  onSelect={() => {
                                    void removeSavedSource(src().id);
                                  }}
                                >
                                  <Text class="text-xs text-destructive">
                                    {t("actions.remove")}
                                  </Text>
                                </MenuItem>
                              </If>
                            </Menu>
                          </View>
                        </View>

                        {/* Inline alias editor */}
                        <If when={editing()}>
                          <View
                            testID={`source-alias-editor-${src().id}`}
                            class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-primary/35 bg-background px-3 py-2"
                            onKeyDown={(e) => {
                              if (e.key === "Escape") cancelEditAlias();
                            }}
                          >
                            <Input
                              testID={`source-alias-input-${src().id}`}
                              autoFocus
                              value={aliasDraft()}
                              placeholder={t("sources.aliasPlaceholder")}
                              submitBehavior="submit"
                              onChange={(e) => aliasDraft.set(e.value)}
                              onSubmit={() => submitAlias(src().id)}
                              class="min-w-44 flex-1 rounded-(--radius) border border-input bg-card px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary"
                            />
                            <Button
                              testID={`source-alias-save-${src().id}`}
                              size="sm"
                              variant="primary"
                              label={t("sources.aliasSave")}
                              onPress={() => submitAlias(src().id)}
                            />
                            <If when={info().hasCustomAlias}>
                              <Button
                                testID={`source-alias-reset-${src().id}`}
                                size="sm"
                                variant="secondary"
                                label={t("sources.aliasReset")}
                                onPress={() => resetAlias(src().id)}
                              />
                            </If>
                            <Button
                              testID={`source-alias-cancel-${src().id}`}
                              size="sm"
                              variant="ghost"
                              label={t("sources.aliasCancel")}
                              onPress={cancelEditAlias}
                            />
                          </View>
                        </If>

                        {/* Bottom compact status row: sync time + disclosure toggle (no internal path or port) */}
                        <View class="flex-row items-center justify-between gap-2 border-t border-border pt-2">
                          <Text
                            testID={`source-synced-${src().id}`}
                            class="min-w-0 flex-1 line-clamp-1 text-xs text-muted-foreground"
                          >
                            {src().lastSyncedAt
                              ? t("sources.synced", {
                                  time: formatRelativeTime(src().lastSyncedAt!),
                                })
                              : t("status.neverSynced")}
                          </Text>
                          <Button
                            testID={`source-details-toggle-${src().id}`}
                            size="sm"
                            variant="ghost"
                            expanded={expanded()}
                            label={
                              expanded()
                                ? t("sources.hideDetails")
                                : t("sources.showDetails")
                            }
                            accessibilityLabel={`${info().displayName} · ${expanded() ? t("sources.hideDetails") : t("sources.showDetails")}`}
                            onPress={() => toggleDetails(src().id)}
                          />
                        </View>

                        {/* Expandable technical details panel */}
                        <If when={expanded()}>
                          <View
                            testID={`source-details-panel-${src().id}`}
                            class="gap-1 rounded-(--radius) border border-border bg-background px-3 py-2.5"
                          >
                            <Text class="pb-1 text-xs font-semibold text-primary">
                              {t("sources.detailsTitle")}
                            </Text>
                            <DetailRow
                              label={t("sources.detailAccount")}
                              value={src().account ?? t("sources.noEmail")}
                              copyable={Boolean(src().account)}
                              copyTestID={`source-copy-account-${src().id}`}
                            />
                            <DetailRow
                              label={t("sources.detailProfile")}
                              value={src().profileDir}
                              copyable
                              copyTestID={`source-copy-profile-${src().id}`}
                            />
                            <DetailRow
                              label={t("sources.detailSourceId")}
                              value={src().id}
                              copyable
                              copyTestID={`source-copy-id-${src().id}`}
                            />
                            <DetailRow
                              label={t("sources.detailPath")}
                              value={src().bookmarksPath}
                              copyable
                              copyTestID={`source-copy-path-${src().id}`}
                            />
                            <If when={src().origin === "extension"}>
                              <DetailRow
                                label={t("sources.detailEndpoint")}
                                value={syncEndpoint()}
                                copyable
                                copyTestID={`source-copy-endpoint-${src().id}`}
                              />
                            </If>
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
      </Scroll>
    </View>
  );
}
