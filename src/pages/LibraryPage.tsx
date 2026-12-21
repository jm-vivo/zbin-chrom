import { t } from "nsh/i18n";
import { Text, token, View } from "nsh";
import { ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { BookmarkList } from "../components/BookmarkList";
import { ExportDialog } from "../components/ExportDialog";
import {
  ImportConflictDialog,
  ImportReportOverlay,
} from "../components/ImportConflictModal";
import { Inspector } from "../components/Inspector";
import { LaunchDialog } from "../components/LaunchDialog";
import { Sidebar } from "../components/Sidebar";
import { StatusBar } from "../components/StatusBar";
import {
  activePage,
  describePersistenceError,
  importDroppedFiles,
  isDragOver,
  retrySaveUserData,
  saveError,
  saveState,
  setDragOver,
  toastNotice,
} from "../store";
import { Button } from "../ui/Button";
import { OrganizePage } from "./OrganizePage";
import { SettingsPage } from "./SettingsPage";
import { SourcesPage } from "./SourcesPage";
import { TagsPage } from "./TagsPage";

export function LibraryPage() {
  return (
    <View
      class="relative flex-1 bg-background"
      style={{
        backgroundImage: `linear-gradient(148deg, ${token("background")}, ${token("mist")} 52%, ${token("sky")})`,
      }}
      onFileDragEnter={() => setDragOver(true)}
      onFileDragLeave={() => setDragOver(false)}
      onFileDrop={(e) => {
        void importDroppedFiles({ uris: e.uris, files: e.files });
      }}
    >
      <StatusBar />
      <If when={saveError()}>
        {(err) => (
          <View
            testID="unsaved-changes-banner"
            class="mx-3 mb-2 flex-row flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/45 bg-card px-3.5 py-2"
          >
            <View class="min-w-0 flex-1 gap-0.5">
              <Text class="text-xs font-semibold text-destructive">
                ⚠ {t("persistence.unsavedTitle")}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {t("persistence.unsavedHint", {
                  reason: describePersistenceError(err()),
                })}
              </Text>
            </View>
            <Button
              testID="retry-save-btn"
              size="sm"
              variant="destructive"
              disabled={saveState() === "saving"}
              label={
                saveState() === "saving"
                  ? t("persistence.retrying")
                  : t("persistence.retrySave")
              }
              onPress={() => {
                void retrySaveUserData();
              }}
            />
          </View>
        )}
      </If>
      <View class="min-h-0 flex-1 flex-row gap-3 px-3 pb-3">
        <Sidebar />
        <If
          when={activePage() === "library"}
          else={
            <View class="min-w-0 flex-1 overflow-hidden rounded-2xl border border-card bg-card/90">
              <If when={activePage() === "tags"}><TagsPage /></If>
              <If when={activePage() === "organize"}><OrganizePage /></If>
              <If when={activePage() === "sources"}><SourcesPage /></If>
              <If when={activePage() === "settings"}><SettingsPage /></If>
            </View>
          }
        >
          <ResizablePanelGroup
            axis="horizontal"
            class="min-w-0 flex-1"
            handleClass="group bg-transparent"
            handleThumbClass="h-9 w-1 rounded-full bg-primary/30 opacity-0 group-hover:opacity-100"
          >
            <ResizablePanel minSize={420}>
              <View class="flex-1 pr-1.5"><BookmarkList /></View>
            </ResizablePanel>
            <ResizablePanel size={338} minSize={282} maxSize={446}>
              <View class="flex-1 pl-1.5"><Inspector /></View>
            </ResizablePanel>
          </ResizablePanelGroup>
        </If>
      </View>

      {/* Drag-and-drop file import overlay */}
      <If when={isDragOver()}>
        <View
          testID="file-drop-overlay"
          class="absolute inset-0 items-center justify-center bg-popover/90 p-8"
        >
          <View class="items-center gap-2.5 rounded-(--radius) border-2 border-popover-foreground/60 bg-popover px-10 py-8">
            <Text class="text-2xl text-popover-foreground">✦</Text>
            <Text class="text-base font-semibold text-popover-foreground">
              {t("drop.title")}
            </Text>
            <Text class="text-xs text-popover-foreground/80">
              {t("drop.hint")}
            </Text>
          </View>
        </View>
      </If>

      <ExportDialog />
      <ImportConflictDialog />
      <ImportReportOverlay />

      <If when={toastNotice()}>
        {(notice) => (
          <View
            testID="toast-banner"
            style={{
              pointerEvents: notice().action ? "auto" : "none",
              maxWidth: "60%",
            }}
            class="absolute left-20 bottom-4 flex-row items-center gap-2.5 rounded-(--radius) border border-border bg-popover px-3.5 py-2 shadow-lg"
          >
            <Text class="text-xs text-popover-foreground">✦</Text>
            <Text class="shrink text-xs font-medium text-popover-foreground">
              {notice().message}
            </Text>
            <If when={notice().action}>
              {(action) => (
                <Button
                  testID={action().testID ?? "toast-action-btn"}
                  size="sm"
                  variant="secondary"
                  label={action().label}
                  onPress={() => action().onPress()}
                />
              )}
            </If>
          </View>
        )}
      </If>

      <LaunchDialog surface="main" />
    </View>
  );
}
