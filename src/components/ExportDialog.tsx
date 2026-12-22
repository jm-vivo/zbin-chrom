import { computed, Scroll, Text, View } from "nsh";
import { Dialog, Switch } from "nsh/base";
import { t } from "nsh/i18n";
import type { ExportScopeMode } from "../core/exporter";
import { TAG_TONE_LABELS, type TagTone } from "../core/tag-tone";
import type { ActiveView } from "../core/types";
import {
  activeView,
  closeExportDialog,
  confirmExportHtml,
  exportDialogOpen,
  exportError,
  exportIncludeNotes,
  exportIncludeTags,
  exportPlan,
  exportScopeMode,
  exportSelectedSourceId,
  formatSourceLabel,
  items,
  query,
  results,
  setExportIncludeNotes,
  setExportIncludeTags,
  setExportScopeMode,
  setExportSelectedSourceId,
  sourceFilter,
  sources,
  viewCounts,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { SourceDot } from "../ui/SourceDot";

function formatViewLabel(view: ActiveView): string | null {
  if (view === "all") return null;
  if (view === "starred") return t("nav.starred");
  if (view === "recent") return t("nav.recent");
  if (view === "inbox") return t("nav.inbox");
  if (view === "dup") return t("nav.duplicates");
  if (view === "dead") return t("nav.dead");
  if (view.startsWith("tag:")) return `#${view.slice("tag:".length)}`;
  if (view.startsWith("tag-group:")) return view.slice("tag-group:".length);
  if (view.startsWith("tag-tone:")) {
    const tone = view.slice("tag-tone:".length) as TagTone;
    return TAG_TONE_LABELS[tone] ?? tone;
  }
  return null;
}

export function ExportDialog() {
  const plan = computed(() => exportPlan());
  const enabledSources = computed(() => sources().filter((s) => s.enabled));

  const selectedSourceCount = computed(() => {
    const id = exportSelectedSourceId();
    if (!id) return 0;
    return viewCounts().bySource[id] ?? 0;
  });

  const currentFilterSummary = computed(() => {
    const parts: string[] = [];
    const sf = sourceFilter();
    if (sf) parts.push(formatSourceLabel(sf));
    const viewLabel = formatViewLabel(activeView());
    if (viewLabel) parts.push(viewLabel);
    const q = query().trim();
    if (q) parts.push(t("exportDialog.filterQuery", { query: q }));
    return parts.length > 0 ? parts.join(" · ") : t("exportDialog.filterNone");
  });

  const scopeBadgeText = computed(() => {
    const mode = exportScopeMode();
    if (mode === "current") {
      return `${t("exportDialog.scopeCurrent")} · ${currentFilterSummary()}`;
    }
    if (mode === "source") {
      const target = plan().targetSource;
      return target
        ? `${t("exportDialog.scopeSource")} · ${formatSourceLabel(target.id)}`
        : t("exportDialog.scopeSource");
    }
    return t("exportDialog.scopeAll");
  });

  const scopeOptions: readonly {
    mode: ExportScopeMode;
    testID: string;
    label: () => string;
    count: () => number;
  }[] = [
    {
      mode: "current",
      testID: "export-scope-current",
      label: () => t("exportDialog.scopeCurrent"),
      count: () => results().length,
    },
    {
      mode: "source",
      testID: "export-scope-source",
      label: () => t("exportDialog.scopeSource"),
      count: () => selectedSourceCount(),
    },
    {
      mode: "all",
      testID: "export-scope-all",
      label: () => t("exportDialog.scopeAll"),
      count: () => items().length,
    },
  ];

  return (
    <Dialog
      testID="export-confirm-dialog"
      open={exportDialogOpen()}
      role="dialog"
      accessibilityLabel={t("exportDialog.title")}
      animation="fade"
      closeOnEscape
      closeOnBackdropPress
      onOpenChange={(e) => {
        if (!e.open) closeExportDialog();
      }}
      backdropTestID="export-dialog-backdrop"
      backdropClass="bg-foreground/35"
      class="overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
      style={{ width: 560, maxWidth: "92%", height: 472, maxHeight: "92%" }}
    >
      {/* Header */}
      <View class="flex-row items-start justify-between gap-3 border-b border-border px-5 py-3.5">
        <View class="min-w-0 flex-1 gap-0.5">
          <Text testID="export-dialog-title" class="text-base font-semibold text-foreground">
            {t("exportDialog.title")}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {t("exportDialog.subtitle")}
          </Text>
        </View>
        <View
          testID="export-dialog-close"
          role="button"
          accessibilityLabel={t("exportDialog.close")}
          onPress={() => closeExportDialog()}
          class="h-7 w-7 items-center justify-center rounded-lg hover:bg-muted"
        >
          <Text class="text-sm text-muted-foreground">✕</Text>
        </View>
      </View>

      {/* Scrollable Body */}
      <Scroll class="min-h-0 flex-1" contentClass="gap-3.5 px-5 py-3.5">
        {/* 1. Scope selector */}
        <View class="gap-2">
          <Text class="text-xs font-semibold text-primary">
            {t("exportDialog.scopeHeading")}
          </Text>
          <View class="flex-row gap-2">
            <Each of={scopeOptions}>
              {(opt) => {
                const selected = () => exportScopeMode() === opt().mode;
                return (
                  <View
                    testID={opt().testID}
                    role="button"
                    accessibilityState={{ selected: selected() }}
                    onPress={() => setExportScopeMode(opt().mode)}
                    class="min-w-0 flex-1 flex-row items-center justify-between gap-1.5 rounded-xl border px-3 py-2 transition-colors"
                    classList={{
                      "border-primary bg-accent": selected(),
                      "border-border bg-secondary/60 hover:bg-secondary": !selected(),
                    }}
                  >
                    <Text
                      class="min-w-0 shrink line-clamp-1 text-xs font-semibold"
                      classList={{
                        "text-accent-foreground": selected(),
                        "text-foreground": !selected(),
                      }}
                    >
                      {opt().label()}
                    </Text>
                    <Text
                      class="font-mono text-xs"
                      classList={{
                        "font-semibold text-primary": selected(),
                        "text-muted-foreground": !selected(),
                      }}
                    >
                      {opt().count()}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </View>

        {/* 2. Specific Source picker (only in "source" mode) */}
        <If when={exportScopeMode() === "source"}>
          <View testID="export-source-picker" class="gap-2">
            <Text class="text-xs font-semibold text-sidebar-foreground">
              {t("exportDialog.sourcePickerHeading")}
            </Text>
            <If
              when={enabledSources().length > 0}
              else={
                <View class="rounded-xl border border-border bg-mist px-3 py-2.5">
                  <Text class="text-xs text-muted-foreground">
                    {t("exportDialog.noSources")}
                  </Text>
                </View>
              }
            >
              <View class="gap-1.5">
                <Each of={enabledSources()} key={(src) => src.id}>
                  {(src) => {
                    const selected = () => exportSelectedSourceId() === src().id;
                    const count = () => viewCounts().bySource[src().id] ?? 0;
                    return (
                      <View
                        testID={`export-source-option-${src().id}`}
                        role="button"
                        accessibilityState={{ selected: selected() }}
                        onPress={() => setExportSelectedSourceId(src().id)}
                        class="flex-row items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-colors"
                        classList={{
                          "border-primary bg-accent": selected(),
                          "border-border bg-card hover:bg-secondary/60": !selected(),
                        }}
                      >
                        <View class="min-w-0 flex-1 flex-row items-center gap-2">
                          <SourceDot browser={src().browser} />
                          <View class="min-w-0 flex-1">
                            <Text
                              class="line-clamp-1 text-xs font-medium"
                              classList={{
                                "text-accent-foreground": selected(),
                                "text-foreground": !selected(),
                              }}
                            >
                              {formatSourceLabel(src().id)}
                            </Text>
                            <If when={src().account}>
                              {(acc) => (
                                <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                                  {acc()}
                                </Text>
                              )}
                            </If>
                          </View>
                        </View>
                        <View class="flex-row items-center gap-2">
                          <Text class="font-mono text-xs text-muted-foreground">
                            {t("exportDialog.accountsCount", { count: count() })}
                          </Text>
                          <If when={selected()}>
                            <Text class="text-xs font-semibold text-primary">✓</Text>
                          </If>
                        </View>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </View>
        </If>

        {/* 3. Confirmation Preview Summary */}
        <View
          testID="export-preview-summary"
          class="gap-2.5 rounded-xl border border-border bg-mist p-3.5"
        >
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <Text class="text-xs font-semibold text-sidebar-foreground">
              {t("exportDialog.previewHeading")}
            </Text>
            <Text
              testID="export-preview-count"
              class="text-xs font-semibold"
              classList={{
                "text-primary": plan().count > 0,
                "text-destructive": plan().count === 0,
              }}
            >
              {plan().count > 0
                ? t("exportDialog.countSummary", { count: plan().count })
                : t("exportDialog.countEmpty")}
            </Text>
          </View>

          {/* Scope summary */}
          <View class="flex-row items-center gap-2">
            <Text class="shrink-0 text-xs text-muted-foreground">
              {t("exportDialog.scopeLabel")}
            </Text>
            <Text
              testID="export-preview-scope"
              class="min-w-0 flex-1 line-clamp-1 text-xs font-medium text-foreground"
            >
              {scopeBadgeText()}
            </Text>
          </View>

          {/* Accounts / Sources represented */}
          <View testID="export-preview-sources" class="gap-1.5">
            <Text class="text-xs text-muted-foreground">
              {t("exportDialog.accountsLabel")}
            </Text>
            <If
              when={plan().includedSources.length > 0}
              else={
                <View class="flex-row flex-wrap gap-1.5">
                  <If
                    when={plan().targetSource}
                    else={
                      <Text class="text-xs text-muted-foreground">
                        {t("exportDialog.accountsEmpty")}
                      </Text>
                    }
                  >
                    {(src) => (
                      <Badge
                        browser={src().browser}
                        label={
                          src().account
                            ? `${formatSourceLabel(src().id)} · ${src().account} (0)`
                            : `${formatSourceLabel(src().id)} (0)`
                        }
                      />
                    )}
                  </If>
                </View>
              }
            >
              <View class="flex-row flex-wrap gap-1.5">
                <Each of={plan().includedSources} key={(src) => src.id}>
                  {(src) => (
                    <View
                      testID={`export-preview-source-${src().id}`}
                      accessibilityLabel={
                        src().account
                          ? `${formatSourceLabel(src().id)} · ${src().account} (${t("exportDialog.accountsCount", { count: src().itemCount })})`
                          : `${formatSourceLabel(src().id)} (${t("exportDialog.accountsCount", { count: src().itemCount })})`
                      }
                    >
                      <Badge
                        browser={src().browser}
                        label={
                          src().account
                            ? `${formatSourceLabel(src().id)} · ${src().account} (${t("exportDialog.accountsCount", { count: src().itemCount })})`
                            : `${formatSourceLabel(src().id)} (${t("exportDialog.accountsCount", { count: src().itemCount })})`
                        }
                      />
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>

          {/* Included fields */}
          <View testID="export-preview-fields" class="gap-1.5">
            <Text class="text-xs text-muted-foreground">
              {t("exportDialog.fieldsLabel")}
            </Text>
            <View class="flex-row flex-wrap gap-1.5">
              <Badge
                label={
                  plan().isSourceScoped
                    ? t("exportDialog.fieldOriginalTitle")
                    : t("exportDialog.fieldTitle")
                }
              />
              <Badge
                label={
                  plan().isSourceScoped
                    ? t("exportDialog.fieldOriginalUrl")
                    : t("exportDialog.fieldUrl")
                }
              />
              <Badge
                label={
                  plan().isSourceScoped
                    ? t("exportDialog.fieldOriginalFolder")
                    : t("exportDialog.fieldFolder")
                }
              />
              <If when={plan().fields.includeTags}>
                <Badge variant="accent" label={t("exportDialog.fieldTags")} />
              </If>
              <If when={plan().fields.includeNotes}>
                <Badge variant="accent" label={t("exportDialog.fieldNotes")} />
              </If>
            </View>
          </View>

          {/* Empty protection notice or boundary hint */}
          <If
            when={plan().count === 0}
            else={
              <Text
                testID="export-preview-boundary"
                class="text-xs leading-relaxed text-muted-foreground"
              >
                {plan().isSourceScoped
                  ? t("exportDialog.boundarySource")
                  : t("exportDialog.boundaryAll")}
              </Text>
            }
          >
            <View
              testID="export-empty-warning"
              class="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-2"
            >
              <Text class="text-xs font-medium text-destructive">
                {t("exportDialog.emptyWarning")}
              </Text>
            </View>
          </If>
        </View>

        {/* 4. Optional Metadata Toggles */}
        <View class="gap-2">
          <Text class="text-xs font-semibold text-sidebar-foreground">
            {t("exportDialog.optionsHeading")}
          </Text>
          <View class="rounded-xl border border-border bg-card px-3.5 py-1">
            <View class="flex-row items-center justify-between gap-4 border-b border-border py-2.5">
              <View class="min-w-0 flex-1 gap-0.5">
                <Text class="text-xs font-medium text-foreground">
                  {t("exportDialog.includeTags")}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {plan().taggedItemCount > 0
                    ? t("exportDialog.includeTagsHintWithCount", {
                        count: plan().taggedItemCount,
                      })
                    : t("exportDialog.includeTagsHintEmpty")}
                </Text>
              </View>
              <Switch
                testID="export-include-tags-switch"
                checked={exportIncludeTags()}
                accessibilityLabel={t("exportDialog.includeTags")}
                onChange={(e) => setExportIncludeTags(e.checked)}
                trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
              />
            </View>
            <View class="flex-row items-center justify-between gap-4 py-2.5">
              <View class="min-w-0 flex-1 gap-0.5">
                <Text class="text-xs font-medium text-foreground">
                  {t("exportDialog.includeNotes")}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {plan().notedItemCount > 0
                    ? t("exportDialog.includeNotesHintWithCount", {
                        count: plan().notedItemCount,
                      })
                    : t("exportDialog.includeNotesHintEmpty")}
                </Text>
              </View>
              <Switch
                testID="export-include-notes-switch"
                checked={exportIncludeNotes()}
                accessibilityLabel={t("exportDialog.includeNotes")}
                onChange={(e) => setExportIncludeNotes(e.checked)}
                trackClass="h-5 w-9 rounded-full border border-border bg-muted p-0.5 checked:border-primary checked:bg-primary"
                thumbClass="h-3.5 w-3.5 rounded-full bg-card transition-transform checked:translate-x-4 checked:bg-primary-foreground"
              />
            </View>
          </View>
        </View>
      </Scroll>

      {/* Footer Actions */}
      <View class="gap-2 border-t border-border px-5 py-3">
        <If when={exportError()}>
          {(err) => (
            <View
              testID="export-error-banner"
              class="rounded-lg border border-destructive/35 bg-destructive/10 px-3 py-1.5"
            >
              <Text class="text-xs font-medium text-destructive">{err()}</Text>
            </View>
          )}
        </If>
        <View class="flex-row items-center justify-end gap-2">
          <Button
            testID="export-cancel-btn"
            size="md"
            variant="secondary"
            label={t("exportDialog.cancel")}
            onPress={() => closeExportDialog()}
          />
          <Button
            testID="export-confirm-btn"
            size="md"
            variant="primary"
            disabled={plan().count === 0}
            label={
              plan().count > 0
                ? t("exportDialog.confirmCount", { count: plan().count })
                : t("exportDialog.confirmEmpty")
            }
            onPress={() => void confirmExportHtml()}
          />
        </View>
      </View>
    </Dialog>
  );
}
