import { Scroll, signal, Text, View } from "nsh";
import { Input, Menu, MenuItem } from "nsh/base";
import { t } from "nsh/i18n";
import {
  addTag,
  copyLink,
  formatSourceLabel,
  hideItem,
  openItem,
  removeTag,
  selectedItem,
  setNote,
  sourceById,
  sources,
  toggleStar,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { SourceDot } from "../ui/SourceDot";
import { formatRelativeTime } from "./format";

export function Inspector() {
  const tagDraft = signal("");

  const submitTag = () => {
    const item = selectedItem();
    const val = tagDraft().trim();
    if (!item || !val) return;
    addTag(item.id, val);
    tagDraft.set("");
  };

  return (
    <View
      testID="inspector-panel"
      class="flex-1 border-l border-border bg-card"
    >
      <If
        when={selectedItem()}
        else={
          <View class="flex-1 items-center justify-center gap-2 p-6">
            <Text class="text-base text-primary/50">✦</Text>
            <Text class="font-(family-name:--font-serif) text-sm italic text-muted-foreground">
              {t("inspector.empty")}
            </Text>
          </View>
        }
      >
        {(item) => (
          <View class="flex-1">
            <Scroll class="flex-1" contentClass="gap-5 p-4">
              {/* Header: serif title & star */}
              <View class="gap-2">
                <View class="flex-row items-start justify-between gap-2">
                  <Text
                    testID="inspector-title"
                    class="flex-1 font-(family-name:--font-serif) text-base font-semibold leading-snug text-foreground"
                  >
                    {item().title}
                  </Text>
                  <View
                    role="button"
                    onPress={() => toggleStar(item().id)}
                    class="rounded-(--radius) border border-border bg-secondary px-2 py-1 hover:bg-accent"
                  >
                    <Text
                      class="text-sm"
                      classList={{
                        "text-star": item().starred,
                        "text-muted-foreground": !item().starred,
                      }}
                    >
                      {item().starred ? "★" : "☆"}
                    </Text>
                  </View>
                </View>

                <View
                  selectable
                  class="rounded-(--radius) border border-border bg-background px-2.5 py-1.5"
                >
                  <Text
                    testID="inspector-url"
                    class="font-mono text-xs leading-5 text-primary"
                  >
                    {item().url}
                  </Text>
                </View>

                <View class="flex-row flex-wrap items-center gap-1.5">
                  <Text class="text-xs italic text-muted-foreground">
                    添加于 {formatRelativeTime(item().dateAdded)}
                  </Text>
                  <If when={item().dateLastUsed}>
                    {(used) => (
                      <View class="flex-row items-center gap-1.5">
                        <Text class="text-xs text-muted-foreground/45">|</Text>
                        <Text class="text-xs italic text-muted-foreground">
                          最近访问 {formatRelativeTime(used())}
                        </Text>
                      </View>
                    )}
                  </If>
                  <If when={item().health === "dead"}>
                    <Badge label="疑似失效" variant="destructive" />
                  </If>
                </View>
              </View>

              {/* Primary archival actions */}
              <View class="flex-row flex-wrap gap-2">
                <Button
                  testID="inspector-open-btn"
                  variant="primary"
                  size="sm"
                  label={`${t("actions.openDefault")} →`}
                  onPress={() => {
                    void openItem(item().id);
                  }}
                />

                <Menu
                  popupClass="min-w-44 rounded-(--radius) border border-popover-foreground/30 bg-popover p-1 shadow-md"
                  trigger={
                    <View
                      role="button"
                      class="flex-row items-center gap-1 rounded-(--radius) border border-border bg-secondary px-2.5 py-1 hover:bg-accent"
                    >
                      <Text class="text-xs font-medium text-secondary-foreground">
                        {t("actions.openIn")} ▾
                      </Text>
                    </View>
                  }
                >
                  <Each of={sources().filter((s) => s.enabled)}>
                    {(src) => (
                      <MenuItem
                        class="flex-row items-center gap-2 rounded-(--radius) px-2.5 py-1.5 hover:bg-popover-foreground/15 focus:bg-popover-foreground/15"
                        onSelect={() => {
                          void openItem(item().id, src().id);
                        }}
                      >
                        <View class="flex-row items-center gap-2">
                          <SourceDot browser={src().browser} />
                          <Text class="text-xs text-popover-foreground">
                            {formatSourceLabel(src().id)}
                          </Text>
                        </View>
                      </MenuItem>
                    )}
                  </Each>
                </Menu>

                <Button
                  size="sm"
                  variant="secondary"
                  label={t("actions.copyUrl")}
                  onPress={() => {
                    void copyLink(item().id, "url");
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  label="Markdown"
                  onPress={() => {
                    void copyLink(item().id, "markdown");
                  }}
                />
              </View>

              {/* Occurrences across browsers */}
              <View class="gap-2.5 border-t border-border pt-3.5">
                <View class="gap-1">
                  <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                    {t("inspector.occurrences", {
                      count: item().occurrences.length,
                    })}
                  </Text>
                  <View class="h-px w-5 bg-primary/45" />
                </View>
                <View class="gap-1.5">
                  <Each of={item().occurrences}>
                    {(occ) => {
                      const src = () => sourceById(occ().sourceId);
                      return (
                        <View class="gap-1 rounded-(--radius) border border-border bg-background p-2.5">
                          <View class="flex-row items-center justify-between gap-2">
                            <View class="flex-row items-center gap-1.5">
                              <If when={src()}>
                                {(s) => <SourceDot browser={s().browser} />}
                              </If>
                              <Text class="text-xs font-semibold text-foreground">
                                {formatSourceLabel(occ().sourceId)}
                              </Text>
                            </View>
                            <View
                              role="button"
                              onPress={() => {
                                void openItem(item().id, occ().sourceId);
                              }}
                              class="rounded-(--radius) px-1.5 py-0.5 hover:bg-accent"
                            >
                              <Text class="text-xs font-medium text-primary">
                                打开 →
                              </Text>
                            </View>
                          </View>
                          <Text class="line-clamp-1 font-mono text-xs text-muted-foreground">
                            /{occ().folderPath.join(" / ")}
                          </Text>
                          <If when={occ().title !== item().title}>
                            <Text class="line-clamp-1 text-xs italic text-muted-foreground">
                              原标题：{occ().title}
                            </Text>
                          </If>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </View>

              {/* Tags editor with signature combined input */}
              <View class="gap-2.5 border-t border-border pt-3.5">
                <View class="gap-1">
                  <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                    {t("inspector.tags")}
                  </Text>
                  <View class="h-px w-5 bg-primary/45" />
                </View>
                <View class="flex-row flex-wrap gap-1.5">
                  <Each of={item().tags}>
                    {(tag) => (
                      <View class="flex-row items-center gap-1 rounded-(--radius) border border-primary/30 bg-accent px-2 py-0.5">
                        <Text class="text-xs font-medium text-accent-foreground">
                          #{tag()}
                        </Text>
                        <View
                          role="button"
                          onPress={() => removeTag(item().id, tag())}
                          class="px-0.5"
                        >
                          <Text class="text-xs text-muted-foreground">×</Text>
                        </View>
                      </View>
                    )}
                  </Each>
                </View>
                <View class="flex-row items-stretch overflow-hidden rounded-(--radius) border border-primary/55 bg-background">
                  <Input
                    value={tagDraft()}
                    placeholder={t("inspector.addTagPlaceholder")}
                    submitBehavior="submit"
                    onChange={(e) => tagDraft.set(e.value)}
                    onSubmit={submitTag}
                    class="flex-1 px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground"
                  />
                  <View
                    role="button"
                    onPress={submitTag}
                    class="items-center justify-center border-l border-primary bg-primary px-3 py-1 active:bg-primary/90"
                  >
                    <Text class="text-xs font-semibold text-primary-foreground">
                      添加
                    </Text>
                  </View>
                </View>
              </View>

              {/* Note editor */}
              <View class="gap-2.5 border-t border-border pt-3.5">
                <View class="gap-1">
                  <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-primary">
                    {t("inspector.note")}
                  </Text>
                  <View class="h-px w-5 bg-primary/45" />
                </View>
                <Input
                  multiline
                  value={item().note ?? ""}
                  placeholder={t("inspector.notePlaceholder")}
                  onChange={(e) => setNote(item().id, e.value)}
                  class="min-h-20 rounded-(--radius) border border-border bg-background p-2.5 text-xs text-foreground placeholder:text-muted-foreground"
                />
              </View>

              {/* Canonical URL info */}
              <View class="gap-1.5 border-t border-border pt-3.5">
                <Text class="font-(family-name:--font-serif) text-xs tracking-widest text-muted-foreground">
                  {t("inspector.canonicalUrl")}
                </Text>
                <View selectable>
                  <Text class="font-mono text-xs text-muted-foreground">
                    {item().canonicalUrl}
                  </Text>
                </View>
              </View>
            </Scroll>

            {/* Footer action */}
            <View class="flex-row items-center justify-end border-t border-border px-4 py-2">
              <Button
                size="sm"
                variant="destructive"
                label="从库中隐藏"
                onPress={() => hideItem(item().id)}
              />
            </View>
          </View>
        )}
      </If>
    </View>
  );
}
