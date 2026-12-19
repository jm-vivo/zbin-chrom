import { Text, View } from "nsh";
import { ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { BookmarkList } from "../components/BookmarkList";
import { Inspector } from "../components/Inspector";
import { Sidebar } from "../components/Sidebar";
import { StatusBar } from "../components/StatusBar";
import { activePage, toastMessage } from "../store";
import { SettingsPage } from "./SettingsPage";
import { SourcesPage } from "./SourcesPage";

export function LibraryPage() {
  return (
    <View class="relative flex-1 bg-background">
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
                  when={activePage() === "sources"}
                  else={<SettingsPage />}
                >
                  <SourcesPage />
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
