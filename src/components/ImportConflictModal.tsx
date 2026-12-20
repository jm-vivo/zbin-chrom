import { Scroll, Text, View } from "nsh";
import { t } from "nsh/i18n";
import type {
  ImportErrorCode,
  ImportFileReportItem,
  ImportReplacePreview,
  PlannedImportItem,
} from "../core/import-conflict";
import {
  cancelPendingImport,
  closeImportReportOverlay,
  confirmPendingImport,
  deleteRecoveryPoint,
  dismissImportReport,
  importRecoveryPoints,
  importReportOpen,
  lastImportReport,
  pendingImportPlan,
  restoreRecoveryPoint,
  setImportItemAction,
  setImportItemReplaceTarget,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { formatRelativeTime } from "./format";

function describeImportError(
  code?: ImportErrorCode,
  fallback?: string,
): string {
  switch (code) {
    case "tooLarge":
      return t("toast.tooLarge");
    case "invalidBackup":
      return t("importFile.invalidBackup");
    case "noBookmarks":
      return t("importFile.noBookmarks");
    case "updateBackupUnsupported":
      return t("importFile.updateBackupUnsupported");
    case "targetChanged":
      return t("importFile.targetChanged");
    case "targetMissing":
      return t("importFile.targetMissing");
    case "recoveryFailed":
      return t("importFile.recoveryFailed");
    case "unreadable":
      return fallback || t("importFile.unreadable");
    default:
      return fallback || t("toast.parseFailed");
  }
}

function describeReportItem(item: ImportFileReportItem): string {
  switch (item.detail) {
    case "imported":
      return t("importReport.detailImported", {
        source: item.sourceName ?? item.fileName,
        count: item.bookmarkCount ?? 0,
      });
    case "kept-separate":
      return t("importReport.detailKeptSeparate", {
        source: item.sourceName ?? item.fileName,
        count: item.bookmarkCount ?? 0,
      });
    case "replaced":
      return t("importReport.detailReplaced", {
        source: item.sourceName ?? item.fileName,
        count: item.bookmarkCount ?? 0,
        added: item.diff?.addedCount ?? 0,
        removed: item.diff?.removedCount ?? 0,
      });
    case "backup-restored":
      return t("importReport.detailBackupRestored", {
        count: item.restoredMetaCount ?? 0,
      });
    case "exact-duplicate":
      return t("importReport.detailDuplicate", {
        source: item.sourceName ?? item.fileName,
      });
    case "user-skipped":
      return t("importReport.detailUserSkipped");
    case "cancelled":
      return t("importReport.detailCancelled");
    case "error":
      return describeImportError(item.errorCode, item.errorMessage);
  }
}

function reportBadgeVariant(
  status: ImportFileReportItem["status"],
): "accent" | "warning" | "destructive" | "default" {
  if (status === "success") return "accent";
  if (status === "skipped") return "warning";
  if (status === "failed") return "destructive";
  return "default";
}

function reportBadgeLabel(status: ImportFileReportItem["status"]): string {
  if (status === "success") return t("importReport.success");
  if (status === "skipped") return t("importReport.skipped");
  if (status === "failed") return t("importReport.failed");
  return t("importReport.cancelled");
}

function planBadgeVariant(
  kind: PlannedImportItem["kind"],
): "accent" | "warning" | "destructive" | "default" {
  if (kind === "new") return "accent";
  if (kind === "invalid") return "destructive";
  return "warning";
}

function planBadgeLabel(kind: PlannedImportItem["kind"]): string {
  if (kind === "new") return t("importConflict.badgeNew");
  if (kind === "exact-duplicate") return t("importConflict.badgeDuplicate");
  if (kind === "name-conflict") return t("importConflict.badgeConflict");
  return t("importConflict.badgeFailed");
}

function activePreviewOf(
  item: PlannedImportItem,
): ImportReplacePreview | undefined {
  if (item.conflictCandidates.length === 0) return undefined;
  return (
    item.conflictCandidates.find(
      (c) => c.targetSourceId === item.replaceTargetSourceId,
    ) ?? item.conflictCandidates[0]
  );
}

/**
 * Modal dialog displayed BEFORE committing an import when a same-name conflict
 * or explicit source update is detected. Defaults different content to an
 * independent source, previews +/- counts before replacing, and supports cancel.
 */
export function ImportConflictDialog() {
  return (
    <If when={pendingImportPlan()}>
      {(plan) => {
        const counts = () => {
          let importCount = 0;
          let replaceCount = 0;
          let skipCount = 0;
          for (const item of plan().items) {
            if (item.kind === "invalid" || item.kind === "exact-duplicate" || item.action === "skip") {
              skipCount += 1;
            } else if (item.action === "replace") {
              replaceCount += 1;
            } else {
              importCount += 1;
            }
          }
          return { importCount, replaceCount, skipCount };
        };

        return (
          <View
            testID="import-conflict-dialog"
            class="absolute inset-0 items-center justify-center bg-foreground/35 p-6"
          >
            <View class="w-full max-w-2xl max-h-full overflow-hidden rounded-2xl border border-border bg-card shadow-lg">
              {/* Header */}
              <View class="gap-1.5 border-b border-border bg-mist px-5 py-4">
                <Text class="text-base font-semibold text-foreground">
                  {plan().mode === "update-source"
                    ? t("importConflict.updateTitle")
                    : t("importConflict.title")}
                </Text>
                <Text class="text-xs leading-5 text-muted-foreground">
                  {t("importConflict.subtitle")}
                </Text>
              </View>

              {/* Per-file decision rows */}
              <Scroll class="max-h-80" contentClass="gap-3 p-4">
                <Each of={plan().items} key={(item) => item.id}>
                  {(item, index) => {
                    const preview = () => activePreviewOf(item());
                    return (
                      <View
                        testID={`import-plan-item-${index()}`}
                        class="gap-2.5 rounded-(--radius) border border-border bg-background p-3.5"
                      >
                        <View class="flex-row flex-wrap items-center justify-between gap-2">
                          <View class="min-w-0 flex-1 gap-0.5">
                            <Text class="text-xs font-semibold text-foreground">
                              {item().fileName}
                            </Text>
                            <If when={item().filePath}>
                              {(fp) => (
                                <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                                  {fp()}
                                </Text>
                              )}
                            </If>
                          </View>
                          <Badge
                            label={planBadgeLabel(item().kind)}
                            variant={planBadgeVariant(item().kind)}
                          />
                        </View>

                        {/* New file ready */}
                        <If when={item().kind === "new" && item().parsed}>
                          <Text class="text-xs text-muted-foreground">
                            {item().parsed!.summary}
                          </Text>
                        </If>

                        {/* Exact content duplicate */}
                        <If when={item().kind === "exact-duplicate"}>
                          <Text class="text-xs text-warning">
                            {t("importConflict.duplicateDetail", {
                              source: item().matchedSourceName ?? item().fileName,
                            })}
                          </Text>
                        </If>

                        {/* Parse / read failure */}
                        <If when={item().kind === "invalid"}>
                          <Text class="text-xs text-destructive">
                            {describeImportError(item().errorCode, item().errorMessage)}
                          </Text>
                        </If>

                        {/* Same-name conflict controls */}
                        <If when={item().kind === "name-conflict"}>
                          <View class="gap-2.5">
                            <View class="flex-row flex-wrap items-center gap-2">
                              <Button
                                testID={`import-action-keep-${item().id}`}
                                size="sm"
                                variant={
                                  item().action === "keep-separate"
                                    ? "primary"
                                    : "secondary"
                                }
                                label={t("importConflict.keepSeparate")}
                                onPress={() =>
                                  setImportItemAction(item().id, "keep-separate")
                                }
                              />
                              <Button
                                testID={`import-action-replace-${item().id}`}
                                size="sm"
                                variant={
                                  item().action === "replace"
                                    ? "destructive"
                                    : "secondary"
                                }
                                label={t("importConflict.replaceExisting")}
                                onPress={() =>
                                  setImportItemAction(item().id, "replace")
                                }
                              />
                              <Button
                                testID={`import-action-skip-${item().id}`}
                                size="sm"
                                variant={
                                  item().action === "skip" ? "primary" : "ghost"
                                }
                                label={t("importConflict.skipFile")}
                                onPress={() =>
                                  setImportItemAction(item().id, "skip")
                                }
                              />
                            </View>

                            {/* Preview: Keep as independent source */}
                            <If when={item().action === "keep-separate"}>
                              <View class="rounded-(--radius) border border-primary/25 bg-accent/60 px-3 py-2">
                                <Text class="text-xs text-accent-foreground">
                                  {t("importConflict.keepPreview", {
                                    name:
                                      item().separateSourceName ??
                                      item().parsed?.source?.name ??
                                      item().fileName,
                                    count: item().parsed?.bookmarks.length ?? 0,
                                  })}
                                </Text>
                              </View>
                            </If>

                            {/* Preview: Replace existing source with +/- counts and recovery point */}
                            <If when={item().action === "replace" && preview()}>
                              <View
                                testID={`import-replace-preview-${item().id}`}
                                class="gap-2 rounded-(--radius) border border-warning/40 bg-warning/10 px-3 py-2.5"
                              >
                                <If when={item().conflictCandidates.length > 1}>
                                  <View class="flex-row flex-wrap items-center gap-1.5">
                                    <Text class="text-xs font-medium text-foreground">
                                      {t("importConflict.replaceTargetLabel")}
                                    </Text>
                                    <Each
                                      of={item().conflictCandidates}
                                      key={(c) => c.targetSourceId}
                                    >
                                      {(cand) => (
                                        <Button
                                          testID={`import-target-${item().id}-${cand().targetSourceId}`}
                                          size="sm"
                                          variant={
                                            cand().targetSourceId ===
                                            preview()!.targetSourceId
                                              ? "primary"
                                              : "secondary"
                                          }
                                          label={cand().targetSourceName}
                                          onPress={() =>
                                            setImportItemReplaceTarget(
                                              item().id,
                                              cand().targetSourceId,
                                            )
                                          }
                                        />
                                      )}
                                    </Each>
                                  </View>
                                </If>

                                <Text class="text-xs font-semibold text-foreground">
                                  {t("importConflict.replaceHeader", {
                                    source: preview()!.targetSourceName,
                                    before: preview()!.targetBookmarkCount,
                                    after: preview()!.incomingBookmarkCount,
                                  })}
                                </Text>

                                <View class="flex-row flex-wrap items-center gap-2">
                                  <Badge
                                    variant="accent"
                                    label={t("importConflict.diffAdded", {
                                      count: preview()!.addedCount,
                                    })}
                                  />
                                  <Badge
                                    variant="destructive"
                                    label={t("importConflict.diffRemoved", {
                                      count: preview()!.removedCount,
                                    })}
                                  />
                                  <If when={preview()!.updatedCount > 0}>
                                    <Badge
                                      variant="warning"
                                      label={t("importConflict.diffUpdated", {
                                        count: preview()!.updatedCount,
                                      })}
                                    />
                                  </If>
                                  <Badge
                                    variant="default"
                                    label={t("importConflict.diffUnchanged", {
                                      count: preview()!.unchangedCount,
                                    })}
                                  />
                                </View>

                                <Text class="text-xs text-muted-foreground">
                                  {t("importConflict.recoveryNotice")}
                                </Text>
                              </View>
                            </If>

                            {/* Preview: Skip */}
                            <If when={item().action === "skip"}>
                              <Text class="text-xs text-muted-foreground">
                                {t("importConflict.skipPreview")}
                              </Text>
                            </If>
                          </View>
                        </If>
                      </View>
                    );
                  }}
                </Each>
              </Scroll>

              {/* Footer */}
              <View class="flex-row flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-5 py-3">
                <Text class="text-xs text-muted-foreground">
                  {t("importConflict.footerSummary", counts())}
                </Text>
                <View class="flex-row items-center gap-2">
                  <Button
                    testID="import-conflict-cancel-btn"
                    size="sm"
                    variant="ghost"
                    label={t("importConflict.cancel")}
                    onPress={() => {
                      cancelPendingImport();
                    }}
                  />
                  <Button
                    testID="import-conflict-confirm-btn"
                    size="sm"
                    variant={counts().replaceCount > 0 ? "destructive" : "primary"}
                    label={
                      counts().replaceCount > 0
                        ? t("importConflict.confirmReplace")
                        : t("importConflict.confirm")
                    }
                    onPress={() => {
                      void confirmPendingImport();
                    }}
                  />
                </View>
              </View>
            </View>
          </View>
        );
      }}
    </If>
  );
}

function ReportItemRow(props: {
  item: ImportFileReportItem;
  testIdPrefix: string;
  index: number;
}) {
  const activeRecoveryIds = () =>
    new Set(importRecoveryPoints().map((p) => p.id));
  const canRestore = () =>
    Boolean(
      props.item.recoveryPointId &&
        activeRecoveryIds().has(props.item.recoveryPointId),
    );

  return (
    <View
      testID={`${props.testIdPrefix}-item-${props.index}`}
      class="gap-1.5 rounded-(--radius) border border-border bg-background px-3 py-2.5"
    >
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="min-w-0 flex-1 gap-0.5">
          <Text class="text-xs font-semibold text-foreground">
            {props.item.fileName}
          </Text>
          <If when={props.item.filePath}>
            {(fp) => (
              <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                {fp()}
              </Text>
            )}
          </If>
        </View>
        <View class="flex-row items-center gap-2">
          <View testID={`${props.testIdPrefix}-status-${props.index}`}>
            <Badge
              label={reportBadgeLabel(props.item.status)}
              variant={reportBadgeVariant(props.item.status)}
            />
          </View>
          <If when={canRestore()}>
            <Button
              testID={`import-report-restore-${props.item.recoveryPointId}`}
              size="sm"
              variant="secondary"
              label={t("importReport.restoreSnapshot")}
              onPress={() => {
                if (props.item.recoveryPointId) {
                  void restoreRecoveryPoint(props.item.recoveryPointId);
                }
              }}
            />
          </If>
        </View>
      </View>
      <Text class="text-xs text-muted-foreground">
        {describeReportItem(props.item)}
      </Text>
    </View>
  );
}

/**
 * Dismissible modal overlay displayed immediately when an import produces
 * exact-duplicate skips, failures, or replacements with recovery points,
 * showing every file's individual outcome.
 */
export function ImportReportOverlay() {
  return (
    <If when={importReportOpen() && !pendingImportPlan() && lastImportReport()}>
      {() => {
        const report = () => lastImportReport()!;
        return (
          <View
            testID="import-report-overlay"
            class="absolute inset-0 items-center justify-center bg-foreground/30 p-6"
          >
            <View class="w-full max-w-xl max-h-full overflow-hidden rounded-2xl border border-border bg-card shadow-lg">
              <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border bg-mist px-5 py-3.5">
                <View class="gap-0.5">
                  <Text class="text-base font-semibold text-foreground">
                    {t("importReport.title")}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {report().cancelledCount > 0
                      ? t("importReport.summaryWithCancelled", {
                          success: report().successCount,
                          skipped: report().skippedCount,
                          failed: report().failedCount,
                          cancelled: report().cancelledCount,
                        })
                      : t("importReport.summary", {
                          success: report().successCount,
                          skipped: report().skippedCount,
                          failed: report().failedCount,
                        })}
                  </Text>
                </View>
                <Button
                  testID="import-report-close-btn"
                  size="sm"
                  variant="secondary"
                  label={t("importReport.close")}
                  onPress={() => closeImportReportOverlay()}
                />
              </View>

              <Scroll class="max-h-80" contentClass="gap-2.5 p-4">
                <Each of={report().items} key={(item) => item.id}>
                  {(item, index) => (
                    <ReportItemRow
                      item={item()}
                      testIdPrefix="import-report"
                      index={index()}
                    />
                  )}
                </Each>
              </Scroll>
            </View>
          </View>
        );
      }}
    </If>
  );
}

/**
 * Inline section on SourcesPage displaying the most recent per-file import report
 * and any saved pre-replacement recovery points with one-click restore.
 */
export function ImportReportSection() {
  return (
    <View class="gap-3">
      <If when={lastImportReport()}>
        {(report) => (
          <View
            testID="sources-import-report"
            class="gap-3 rounded-(--radius) border border-border bg-card p-4"
          >
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <View class="gap-0.5">
                <Text class="text-xs font-semibold text-primary">
                  {t("importReport.title")}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {report().cancelledCount > 0
                    ? t("importReport.summaryWithCancelled", {
                        success: report().successCount,
                        skipped: report().skippedCount,
                        failed: report().failedCount,
                        cancelled: report().cancelledCount,
                      })
                    : t("importReport.summary", {
                        success: report().successCount,
                        skipped: report().skippedCount,
                        failed: report().failedCount,
                      })}
                </Text>
              </View>
              <Button
                testID="sources-import-report-dismiss-btn"
                size="sm"
                variant="ghost"
                label={t("importReport.dismiss")}
                onPress={() => dismissImportReport()}
              />
            </View>

            <View class="gap-2">
              <Each of={report().items} key={(item) => item.id}>
                {(item, index) => (
                  <ReportItemRow
                    item={item()}
                    testIdPrefix="sources-import-report"
                    index={index()}
                  />
                )}
              </Each>
            </View>
          </View>
        )}
      </If>

      <If when={importRecoveryPoints().length > 0}>
        <View
          testID="sources-recovery-points"
          class="gap-3 rounded-(--radius) border border-primary/30 bg-card p-4"
        >
          <View class="gap-1">
            <Text class="text-xs font-semibold text-primary">
              {t("importReport.recoveryHeading", {
                count: importRecoveryPoints().length,
              })}
            </Text>
            <View class="h-px w-6 bg-primary/50" />
            <Text class="text-xs text-muted-foreground">
              {t("importReport.recoveryHint")}
            </Text>
          </View>

          <View class="gap-2">
            <Each of={importRecoveryPoints()} key={(pt) => pt.id}>
              {(pt) => (
                <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border bg-background px-3 py-2.5">
                  <View class="min-w-0 flex-1 gap-0.5">
                    <Text class="text-xs font-semibold text-foreground">
                      {pt().replacedSource.name}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {t("importReport.recoveryMeta", {
                        count: pt().replacedBookmarks.length,
                        added: pt().addedCount,
                        removed: pt().removedCount,
                        time: formatRelativeTime(pt().createdAt),
                      })}
                    </Text>
                  </View>
                  <View class="flex-row items-center gap-2">
                    <Button
                      testID={`restore-recovery-btn-${pt().id}`}
                      size="sm"
                      variant="secondary"
                      label={t("importReport.restoreSnapshot")}
                      onPress={() => {
                        void restoreRecoveryPoint(pt().id);
                      }}
                    />
                    <Button
                      testID={`delete-recovery-btn-${pt().id}`}
                      size="sm"
                      variant="ghost"
                      label={t("importReport.deleteSnapshot")}
                      onPress={() => {
                        void deleteRecoveryPoint(pt().id);
                      }}
                    />
                  </View>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>
    </View>
  );
}
