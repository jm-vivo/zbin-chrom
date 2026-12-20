import { Text, View } from "nsh";
import { ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { BookmarkList } from "../components/BookmarkList";
import { Inspector } from "../components/Inspector";
import { Sidebar } from "../components/Sidebar";
import { StatusBar } from "../components/StatusBar";
import {
  activePage,
  importDroppedFiles,
  isDragOver,
  setDragOver,
  toastMessage,
} from "../store";
import { OrganizePage } from "./OrganizePage";
import { SettingsPage } from "./SettingsPage";
import { SourcesPage } from "./SourcesPage";
import { TagsPage } from "./TagsPage";

export function LibraryPage() {
  return (
    <View
      class="relative flex-1 bg-background"
      onFileDragEnter={() => setDragOver(true)}
      onFileDragLeave={() => setDragOver(false)}
      onFileDrop={(e) => {
        void importDroppedFiles({ uris: e.uris, files: e.files });
      }}
    >
      <View class="min-h-0 flex-1">
        <If
          when={activePage() === "library"}
          else={
            <ResizablePanelGroup
              axis="horizontal"
              class="flex-1"
              handleClass="group w-1 bg-transparent hover:bg-primary/25"
              handleThumbClass="h-8 w-0.5 rounded-full bg-border opacity-0 group-hover:opacity-100"
            >
              <ResizablePanel size={226} minSize={185} maxSize={300}>
                <Sidebar />
              </ResizablePanel>
              <ResizablePanel minSize={480}>
                <If
                  when={activePage() === "tags"}
                  else={
                    <If
                      when={activePage() === "organize"}
                      else={
                        <If
                          when={activePage() === "sources"}
                          else={<SettingsPage />}
                        >
                          <SourcesPage />
                        </If>
                      }
                    >
                      <OrganizePage />
                    </If>
                  }
                >
                  <TagsPage />
                </If>
              </ResizablePanel>
            </ResizablePanelGroup>
          }
        >
          <ResizablePanelGroup
            axis="horizontal"
            class="flex-1"
            handleClass="group w-1 bg-transparent hover:bg-primary/25"
            handleThumbClass="h-8 w-0.5 rounded-full bg-border opacity-0 group-hover:opacity-100"
          >
            <ResizablePanel size={226} minSize={185} maxSize={300}>
              <Sidebar />
            </ResizablePanel>
            <ResizablePanel minSize={340}>
              <BookmarkList />
            </ResizablePanel>
            <ResizablePanel size={330} minSize={260} maxSize={440}>
              <Inspector />
            </ResizablePanel>
          </ResizablePanelGroup>
        </If>
      </View>

      <StatusBar />

      {/* Drag-and-drop file import overlay */}
      <If when={isDragOver()}>
        <View
          testID="file-drop-overlay"
          class="absolute inset-0 items-center justify-center bg-popover/90 p-8"
        >
          <View class="items-center gap-2.5 rounded-(--radius) border-2 border-popover-foreground/60 bg-popover px-10 py-8">
            <Text class="text-2xl text-popover-foreground">✦</Text>
            <Text class="font-(family-name:--font-serif) text-base font-semibold text-popover-foreground">
              松开鼠标即可一键导入书签
            </Text>
            <Text class="text-xs italic text-popover-foreground/80">
              自动识别 Chrome Bookmarks、浏览器导出的 .html 书签或 JSON 备份文件
            </Text>
          </View>
        </View>
      </If>

      {/* Prussian blue archival toast */}
      <If when={toastMessage()}>
        {(msg) => (
          <View
            testID="toast-banner"
            class="absolute right-4 bottom-12 flex-row items-center gap-2 rounded-(--radius) border border-popover-foreground/35 bg-popover px-3.5 py-2 shadow-lg"
          >
            <Text class="text-xs text-popover-foreground">✦</Text>
            <Text class="text-xs font-medium text-popover-foreground">
              {msg()}
            </Text>
          </View>
        )}
      </If>
    </View>
  );
}
