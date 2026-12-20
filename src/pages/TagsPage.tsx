import { computed, Scroll, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { toPinyinInitials } from "../core/pinyin";
import { TAG_TONE_LABELS, type TagTone } from "../core/tag-tone";
import {
  parseTagPath,
  type TagTreeChild,
  type TagTreeGroup,
  type TagTreeSortMode,
} from "../core/tag-tree";
import {
  deleteTagGlobal,
  items,
  renameTagGlobal,
  renameTagGroupGlobal,
  setActivePage,
  setActiveView,
  setSelectedId,
  setTagTreeSort,
  tagTree,
  tagTreeSort,
} from "../store";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { TagPill } from "../ui/TagPill";

const OVERVIEW_CHILD_LIMIT = 6;

function toneBgClasses(tone: TagTone): Record<string, boolean> {
  return {
    "bg-tag-ai": tone === "ai",
    "bg-tag-dev": tone === "dev",
    "bg-tag-docs": tone === "docs",
    "bg-tag-design": tone === "design",
    "bg-tag-work": tone === "work",
    "bg-tag-read": tone === "read",
    "bg-tag-media": tone === "media",
    "bg-tag-cleanup": tone === "cleanup",
  };
}

function matchesSearch(text: string, q: string): boolean {
  if (!q) return true;
  if (text.toLowerCase().includes(q)) return true;
  if (/^[a-z]{2,}$/.test(q)) {
    const py = toPinyinInitials(text);
    if (py.includes(q)) return true;
  }
  return false;
}

function openGroupBookmarks(group: TagTreeGroup): void {
  if (group.kind === "category") {
    setActiveView(`tag-group:${group.filterKey}`);
  } else {
    setActiveView(`tag-tone:${group.filterKey}`);
  }
}

export function TagsPage() {
  const searchDraft = signal("");
  const selectedGroupId = signal<string | null>(null);
  const selectedTag = signal<string | null>(null);
  const expandedMap = signal<Record<string, boolean>>({});
  const expandAllDefault = signal(false);
  const overviewExpandedGroups = signal<Record<string, boolean>>({});

  // Inline tag rename / categorize state
  const editingTag = signal<string | null>(null);
  const renameDraft = signal("");

  // Inline 1st-level directory rename state
  const editingGroupKey = signal<string | null>(null);
  const renameGroupDraft = signal("");

  const filteredGroups = computed<{
    categories: TagTreeGroup[];
    domainGroups: TagTreeGroup[];
    allGroups: TagTreeGroup[];
    totalMatchedTags: number;
  }>(() => {
    const tree = tagTree();
    const q = searchDraft().trim().toLowerCase();
    if (!q) {
      return {
        categories: tree.categories,
        domainGroups: tree.domainGroups,
        allGroups: tree.allGroups,
        totalMatchedTags: tree.totalTags,
      };
    }

    const filterGroupList = (groups: TagTreeGroup[]): TagTreeGroup[] => {
      const out: TagTreeGroup[] = [];
      for (const g of groups) {
        const groupMatched = matchesSearch(g.label, q);
        const children = groupMatched
          ? g.children
          : g.children.filter(
              (c) => matchesSearch(c.fullTag, q) || matchesSearch(c.label, q),
            );
        if (children.length > 0) {
          out.push({
            ...g,
            children,
            tagCount: children.length,
          });
        }
      }
      return out;
    };

    const categories = filterGroupList(tree.categories);
    const domainGroups = filterGroupList(tree.domainGroups);
    const allGroups = [...categories, ...domainGroups];
    const totalMatchedTags = allGroups.reduce(
      (sum, g) => sum + g.children.length,
      0,
    );
    return { categories, domainGroups, allGroups, totalMatchedTags };
  });

  const activeGroup = computed<TagTreeGroup | null>(() => {
    const gid = selectedGroupId();
    if (!gid) return null;
    return filteredGroups().allGroups.find((g) => g.id === gid) ?? null;
  });

  const activeChildEntry = computed<{
    group: TagTreeGroup;
    child: TagTreeChild;
  } | null>(() => {
    const tag = selectedTag();
    if (!tag) return null;
    const lower = tag.toLowerCase();
    for (const g of filteredGroups().allGroups) {
      const child = g.children.find((c) => c.fullTag.toLowerCase() === lower);
      if (child) return { group: g, child };
    }
    return null;
  });

  const focusedChildBookmarks = computed(() => {
    const entry = activeChildEntry();
    if (!entry) return [];
    const target = entry.child.fullTag.toLowerCase();
    return items()
      .filter((item) => item.tags.some((t) => t.toLowerCase() === target))
      .slice(0, 20);
  });

  const existingCategoryNames = computed<string[]>(() =>
    tagTree().categories.map((c) => c.filterKey).slice(0, 8),
  );

  const isGroupExpanded = (groupId: string, defaultOpen: boolean): boolean => {
    if (searchDraft().trim().length > 0) return true;
    const map = expandedMap();
    if (groupId in map) return Boolean(map[groupId]);
    return expandAllDefault() || defaultOpen;
  };

  const toggleGroupExpanded = (groupId: string, current: boolean) => {
    expandedMap.update((prev) => ({ ...prev, [groupId]: !current }));
  };

  const expandAllTree = () => {
    expandAllDefault.set(true);
    expandedMap.set({});
  };

  const collapseAllTree = () => {
    expandAllDefault.set(false);
    const closed: Record<string, boolean> = {};
    for (const g of tagTree().allGroups) {
      closed[g.id] = false;
    }
    expandedMap.set(closed);
  };

  const selectGroup = (group: TagTreeGroup) => {
    selectedGroupId.set(group.id);
    selectedTag.set(null);
    editingTag.set(null);
    editingGroupKey.set(null);
    expandedMap.update((prev) => ({ ...prev, [group.id]: true }));
  };

  const selectChild = (group: TagTreeGroup, child: TagTreeChild) => {
    selectedGroupId.set(group.id);
    selectedTag.set(child.fullTag);
    editingTag.set(null);
    editingGroupKey.set(null);
    expandedMap.update((prev) => ({ ...prev, [group.id]: true }));
  };

  const startRenameTag = (fullTag: string) => {
    editingTag.set(fullTag);
    renameDraft.set(fullTag);
  };

  const commitRenameTag = (oldTag: string) => {
    const next = renameDraft().trim();
    if (!next || next === oldTag) {
      editingTag.set(null);
      return;
    }
    const touched = renameTagGlobal(oldTag, next);
    editingTag.set(null);
    if (touched > 0 && selectedTag()?.toLowerCase() === oldTag.toLowerCase()) {
      const normalized = next
        .replace(/^#/, "")
        .split("/")
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .join("/");
      selectedTag.set(normalized);
      const parsed = parseTagPath(normalized);
      if (parsed.isHierarchical) {
        selectedGroupId.set(`cat:${parsed.primaryLower}`);
      }
    }
  };

  const startRenameGroup = (group: TagTreeGroup) => {
    editingGroupKey.set(group.filterKey);
    renameGroupDraft.set(group.filterKey);
  };

  const commitRenameGroup = (oldPrimary: string) => {
    const next = renameGroupDraft().trim().replace(/\//g, "").trim();
    if (!next || next === oldPrimary) {
      editingGroupKey.set(null);
      return;
    }
    const touched = renameTagGroupGlobal(oldPrimary, next);
    editingGroupKey.set(null);
    if (touched > 0) {
      const nextId = `cat:${next.toLowerCase()}`;
      selectedGroupId.set(nextId);
      expandedMap.update((prev) => ({ ...prev, [nextId]: true }));
    }
  };

  const renderTreeGroup = (
    group: () => TagTreeGroup,
    defaultOpen: () => boolean,
  ) => {
    const expanded = () => isGroupExpanded(group().id, defaultOpen());
    const isGroupSelected = () =>
      selectedGroupId() === group().id && selectedTag() === null;

    return (
      <View class="gap-0.5">
        <View
          testID={`tag-dir-${group().id}`}
          class="flex-row items-center rounded-(--radius) border-l-2 pr-2 transition-colors"
          classList={{
            "border-primary bg-accent": isGroupSelected(),
            "border-transparent hover:bg-muted/80": !isGroupSelected(),
          }}
        >
          <View
            testID={`tag-dir-toggle-${group().id}`}
            role="button"
            onPress={() => toggleGroupExpanded(group().id, expanded())}
            class="w-6 items-center justify-center py-1.5"
          >
            <Text class="text-xs text-muted-foreground">
              {expanded() ? "▾" : "▸"}
            </Text>
          </View>
          <View
            role="button"
            onPress={() => selectGroup(group())}
            class="min-w-0 flex-1 flex-row items-center justify-between gap-1.5 py-1.5"
          >
            <View class="min-w-0 flex-1 flex-row items-center gap-1.5">
              <View
                class="h-2 w-2 shrink-0 rounded-full"
                classList={toneBgClasses(group().tone)}
              />
              <Text
                class="line-clamp-1 flex-1 text-xs"
                classList={{
                  "font-semibold text-accent-foreground": isGroupSelected(),
                  "font-medium text-foreground": !isGroupSelected(),
                }}
              >
                {group().label}
              </Text>
            </View>
            <Text class="shrink-0 font-mono text-xs text-muted-foreground">
              {group().bookmarkCount}
            </Text>
          </View>
        </View>

        <If when={expanded()}>
          <View class="ml-3 gap-0.5 border-l border-border/80 pl-2">
            <Each of={group().children}>
              {(child) => {
                const isChildSelected = () =>
                  selectedTag()?.toLowerCase() ===
                  child().fullTag.toLowerCase();
                return (
                  <View
                    testID={`tag-tree-child-${child().fullTag}`}
                    role="button"
                    onPress={() => selectChild(group(), child())}
                    class="flex-row items-center justify-between gap-1.5 rounded-(--radius) px-2 py-1 transition-colors"
                    classList={{
                      "bg-primary": isChildSelected(),
                      "hover:bg-muted/80": !isChildSelected(),
                    }}
                  >
                    <Text
                      class="line-clamp-1 flex-1 text-xs"
                      classList={{
                        "font-semibold text-primary-foreground":
                          isChildSelected(),
                        "text-foreground/90": !isChildSelected(),
                      }}
                    >
                      {child().label}
                    </Text>
                    <Text
                      class="shrink-0 font-mono text-xs"
                      classList={{
                        "text-primary-foreground/85": isChildSelected(),
                        "text-muted-foreground": !isChildSelected(),
                      }}
                    >
                      {child().count}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
        </If>
      </View>
    );
  };

  const renderChildCard = (
    group: () => TagTreeGroup,
    child: () => TagTreeChild,
  ) => {
    const isEditing = () => editingTag() === child().fullTag;
    const leafName = () => {
      const parsed = parseTagPath(child().fullTag);
      return parsed.secondary ?? parsed.primary;
    };

    return (
      <View
        testID={`tag-card-${child().fullTag}`}
        class="min-w-64 flex-1 overflow-hidden rounded-(--radius) border border-border bg-card"
      >
        <View class="h-1 w-full" classList={toneBgClasses(child().tone)} />

        <View class="gap-2.5 p-3.5">
          <View class="flex-row items-center justify-between gap-2">
            <TagPill
              testID={`tag-pill-${child().fullTag}`}
              tag={child().fullTag}
              label={
                group().kind === "category" && !child().isDirect
                  ? child().label
                  : undefined
              }
              count={child().count}
              emphasis="solid"
              onPress={() => setActiveView(`tag:${child().fullTag}`)}
            />
            <Text class="line-clamp-1 text-xs text-muted-foreground">
              {group().kind === "category"
                ? `#${child().fullTag}`
                : TAG_TONE_LABELS[child().tone]}
            </Text>
          </View>

          {/* Colored proportion bar */}
          <View class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <View
              style={{ width: `${child().pct}%` }}
              class="h-full rounded-full"
              classList={toneBgClasses(child().tone)}
            />
          </View>

          {/* Sample bookmarks in this tag */}
          <View class="gap-1 pt-0.5">
            <Each of={child().samples}>
              {(sample) => (
                <View
                  role="button"
                  onPress={() => {
                    setSelectedId(sample().id);
                    setActiveView(`tag:${child().fullTag}`);
                  }}
                  class="flex-row items-center justify-between gap-2 rounded-(--radius) px-1.5 py-0.5 hover:bg-muted/70"
                >
                  <Text class="line-clamp-1 flex-1 text-xs text-foreground">
                    · {sample().title}
                  </Text>
                  <Text class="shrink-0 font-mono text-xs text-muted-foreground">
                    {sample().host}
                  </Text>
                </View>
              )}
            </Each>
          </View>

          {/* Inline rename / categorize drawer */}
          <If when={isEditing()}>
            <View
              testID={`tag-rename-box-${child().fullTag}`}
              class="gap-2 rounded-(--radius) border border-primary/35 bg-background p-2.5"
            >
              <Text class="text-xs font-medium text-foreground">
                重命名或归入一级/二级目录（同名标签将自动合并）
              </Text>
              <View class="flex-row items-center gap-1.5">
                <Input
                  testID={`tag-rename-input-${child().fullTag}`}
                  value={renameDraft()}
                  placeholder="例如：AI/智能体 或 开发/前端"
                  onChange={(e) => renameDraft.set(e.value)}
                  onSubmit={() => commitRenameTag(child().fullTag)}
                  class="flex-1 rounded-(--radius) border border-border bg-card px-2 py-1 text-xs text-foreground"
                />
                <Button
                  testID={`tag-rename-save-${child().fullTag}`}
                  size="sm"
                  variant="primary"
                  label="保存"
                  onPress={() => commitRenameTag(child().fullTag)}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  label="取消"
                  onPress={() => editingTag.set(null)}
                />
              </View>
              <If when={existingCategoryNames().length > 0}>
                <View class="flex-row flex-wrap items-center gap-1">
                  <Text class="text-xs text-muted-foreground">快捷归入：</Text>
                  <Each of={existingCategoryNames()}>
                    {(catName) => (
                      <View
                        role="button"
                        onPress={() =>
                          renameDraft.set(`${catName()}/${leafName()}`)
                        }
                        class="rounded-(--radius) border border-border bg-secondary px-1.5 py-0.5 hover:bg-accent"
                      >
                        <Text class="text-xs text-secondary-foreground">
                          {catName()}/
                        </Text>
                      </View>
                    )}
                  </Each>
                </View>
              </If>
            </View>
          </If>

          {/* Card footer actions */}
          <View class="flex-row items-center justify-between gap-1 border-t border-border pt-2">
            <Button
              size="sm"
              variant="secondary"
              label={`查看 ${child().count} 条 →`}
              onPress={() => setActiveView(`tag:${child().fullTag}`)}
            />
            <View class="flex-row items-center gap-1">
              <Button
                testID={`tag-edit-btn-${child().fullTag}`}
                size="sm"
                variant="ghost"
                label="重命名/归类"
                onPress={() => startRenameTag(child().fullTag)}
              />
              <Button
                size="sm"
                variant="ghost"
                label="移除"
                onPress={() => {
                  deleteTagGlobal(child().fullTag);
                  if (
                    selectedTag()?.toLowerCase() ===
                    child().fullTag.toLowerCase()
                  ) {
                    selectedTag.set(null);
                  }
                }}
              />
            </View>
          </View>
        </View>
      </View>
    );
  };

  return (
    <View testID="tags-page" class="flex-1 bg-background">
      {/* Header */}
      <View class="flex-row items-center justify-between border-b border-border bg-card px-5 py-4">
        <View class="gap-1">
          <View class="flex-row items-center gap-2.5">
            <Text class="font-(family-name:--font-serif) text-lg font-semibold text-foreground">
              ✦ 标签目录与分类管理
            </Text>
            <Badge
              label={`${tagTree().allGroups.length} 个一级目录 · ${tagTree().totalTags} 个标签 · ${items().length} 条书签`}
              variant="accent"
            />
          </View>
          <View class="h-px w-6 bg-primary/50" />
          <Text class="text-xs italic text-muted-foreground">
            按一级分类目录与二级子标签有序呈现，点击目录即可聚合筛选书签，或直接重命名、归类与合并标签
          </Text>
        </View>
        <View class="flex-row items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            label="✦ AI 细化分类 →"
            onPress={() => setActivePage("organize")}
          />
          <Button
            size="sm"
            variant="ghost"
            label="返回书签"
            onPress={() => setActivePage("library")}
          />
        </View>
      </View>

      {/* Search + Sort + Tree controls toolbar */}
      <View class="flex-row items-center justify-between gap-3 border-b border-border bg-card/80 px-5 py-2.5">
        <View class="flex-1 flex-row items-center overflow-hidden rounded-(--radius) border border-primary/45 bg-background px-2.5">
          <Text class="text-xs text-primary">✦</Text>
          <Input
            testID="tags-search-input"
            value={searchDraft()}
            placeholder="搜索一级目录、二级子分类或标签名称（支持拼音首字母，如 AI、kf、设计）…"
            onChange={(e) => searchDraft.set(e.value)}
            class="flex-1 px-2 py-1.5 text-xs text-foreground placeholder:text-muted-foreground"
          />
          <If when={searchDraft().length > 0}>
            <View
              role="button"
              onPress={() => searchDraft.set("")}
              class="px-1.5 py-0.5"
            >
              <Text class="text-xs text-muted-foreground">×</Text>
            </View>
          </If>
        </View>

        {/* Sort mode switcher */}
        <View class="flex-row items-center gap-1 rounded-(--radius) border border-border bg-background p-0.5">
          {(
            [
              { mode: "count" as TagTreeSortMode, label: "按书签数" },
              { mode: "name" as TagTreeSortMode, label: "按名称" },
            ] as const
          ).map((opt) => {
            const active = () => tagTreeSort() === opt.mode;
            return (
              <View
                testID={`tags-sort-${opt.mode}`}
                role="button"
                onPress={() => setTagTreeSort(opt.mode)}
                class="rounded-(--radius) px-2 py-1 transition-colors"
                classList={{
                  "bg-primary": active(),
                  "hover:bg-muted": !active(),
                }}
              >
                <Text
                  class="text-xs font-medium"
                  classList={{
                    "text-primary-foreground": active(),
                    "text-muted-foreground": !active(),
                  }}
                >
                  {opt.label}
                </Text>
              </View>
            );
          })}
        </View>

        {/* Expand / collapse directory tree */}
        <View class="flex-row items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            label="全部展开"
            onPress={expandAllTree}
          />
          <Button
            size="sm"
            variant="ghost"
            label="全部收起"
            onPress={collapseAllTree}
          />
        </View>
      </View>

      {/* Main 2-column directory workspace */}
      <If
        when={filteredGroups().allGroups.length > 0}
        else={
          <View class="flex-1 items-center justify-center p-8">
            <View class="items-center justify-center gap-2.5 rounded-(--radius) border border-border bg-card p-10">
              <Text class="text-lg text-primary/60">✦</Text>
              <Text class="font-(family-name:--font-serif) text-sm font-medium text-foreground">
                暂无匹配的标签目录
              </Text>
              <Text class="text-xs italic text-muted-foreground">
                前往「✦ 一键整理」可自动按网站内容生成标准一级/二级分类目录与彩色标签
              </Text>
              <Button
                size="sm"
                variant="primary"
                label="前往一键整理 →"
                onPress={() => setActivePage("organize")}
              />
            </View>
          </View>
        }
      >
        <View class="min-h-0 flex-1 flex-row">
          {/* Left: 1st-level / 2nd-level Directory Tree */}
          <Scroll
            testID="tags-directory-tree"
            class="w-60 shrink-0 border-r border-border bg-card/55"
            contentClass="gap-4 p-3"
          >
            {/* All directories overview node */}
            <View
              testID="tag-dir-all"
              role="button"
              onPress={() => {
                selectedGroupId.set(null);
                selectedTag.set(null);
                editingTag.set(null);
                editingGroupKey.set(null);
              }}
              class="flex-row items-center justify-between rounded-(--radius) border-l-2 px-2.5 py-2 transition-colors"
              classList={{
                "border-primary bg-accent":
                  selectedGroupId() === null && selectedTag() === null,
                "border-transparent hover:bg-muted/80":
                  selectedGroupId() !== null || selectedTag() !== null,
              }}
            >
              <View class="flex-row items-center gap-2">
                <Text class="text-xs text-primary">✦</Text>
                <Text
                  class="text-xs font-semibold"
                  classList={{
                    "text-accent-foreground":
                      selectedGroupId() === null && selectedTag() === null,
                    "text-foreground":
                      selectedGroupId() !== null || selectedTag() !== null,
                  }}
                >
                  全部目录
                </Text>
              </View>
              <Text class="font-mono text-xs text-muted-foreground">
                {filteredGroups().totalMatchedTags}
              </Text>
            </View>

            {/* Section 1: Explicit 1st/2nd-level Category Directories */}
            <If when={filteredGroups().categories.length > 0}>
              <View class="gap-1.5">
                <View class="gap-1 px-1.5">
                  <Text class="font-(family-name:--font-serif) text-xs tracking-wider text-muted-foreground">
                    一级分类目录 ({filteredGroups().categories.length})
                  </Text>
                  <View class="h-px w-5 bg-border" />
                </View>
                <View class="gap-1">
                  <Each of={filteredGroups().categories}>
                    {(group, idx) => renderTreeGroup(group, () => idx() === 0)}
                  </Each>
                </View>
              </View>
            </If>

            {/* Section 2: Standalone flat tags grouped cleanly by semantic domain */}
            <If when={filteredGroups().domainGroups.length > 0}>
              <View class="gap-1.5">
                <View class="gap-1 px-1.5">
                  <Text class="font-(family-name:--font-serif) text-xs tracking-wider text-muted-foreground">
                    独立标签 · 按领域 ({filteredGroups().domainGroups.length})
                  </Text>
                  <View class="h-px w-5 bg-border" />
                </View>
                <View class="gap-1">
                  <Each of={filteredGroups().domainGroups}>
                    {(group, idx) =>
                      renderTreeGroup(
                        group,
                        () =>
                          filteredGroups().categories.length === 0 &&
                          idx() === 0,
                      )
                    }
                  </Each>
                </View>
              </View>
            </If>
          </Scroll>

          {/* Right: Directory Detail / Grouped Overview */}
          <Scroll
            testID="tags-directory-detail"
            class="min-w-0 flex-1"
            contentClass="gap-4 p-5"
          >
            {/* Mode A: Focused on a single 2nd-level tag */}
            <If
              when={activeChildEntry()}
              else={
                /* Mode B: Focused on a single 1st-level directory */
                <If
                  when={activeGroup()}
                  else={
                    /* Mode C: All Directories grouped cleanly by 1st-level directory */
                    <View class="gap-5">
                      <Each of={filteredGroups().allGroups}>
                        {(group) => {
                          const isExpandedInOverview = () =>
                            searchDraft().trim().length > 0 ||
                            Boolean(overviewExpandedGroups()[group().id]);
                          const visibleChildren = () =>
                            isExpandedInOverview()
                              ? group().children
                              : group().children.slice(0, OVERVIEW_CHILD_LIMIT);
                          const hiddenCount = () =>
                            Math.max(
                              0,
                              group().children.length - visibleChildren().length,
                            );

                          return (
                            <View
                              testID={`tag-section-${group().id}`}
                              class="gap-3"
                            >
                              {/* 1st-level section header */}
                              <View class="flex-row items-center justify-between gap-3 border-b border-border pb-2">
                                <View class="min-w-0 flex-1 flex-row items-center gap-2.5">
                                  <View
                                    class="h-4 w-1.5 shrink-0 rounded-full"
                                    classList={toneBgClasses(group().tone)}
                                  />
                                  <Text class="font-(family-name:--font-serif) text-base font-semibold text-foreground">
                                    {group().label}
                                  </Text>
                                  <Badge
                                    label={
                                      group().kind === "category"
                                        ? "一级目录"
                                        : "领域标签"
                                    }
                                    variant="default"
                                  />
                                  <Text class="text-xs text-muted-foreground">
                                    {group().tagCount} 个子标签 ·{" "}
                                    {group().bookmarkCount} 条书签
                                  </Text>
                                </View>
                                <View class="flex-row items-center gap-1.5">
                                  <Button
                                    testID={`overview-open-dir-${group().id}`}
                                    size="sm"
                                    variant="ghost"
                                    label="仅看此目录"
                                    onPress={() => selectGroup(group())}
                                  />
                                  <Button
                                    testID={`overview-view-group-${group().id}`}
                                    size="sm"
                                    variant="secondary"
                                    label={`查看全部 ${group().bookmarkCount} 条书签 →`}
                                    onPress={() => openGroupBookmarks(group())}
                                  />
                                </View>
                              </View>

                              {/* Ordered 2nd-level cards */}
                              <View class="flex-row flex-wrap gap-3">
                                <Each of={visibleChildren()}>
                                  {(child) => renderChildCard(group, child)}
                                </Each>
                              </View>

                              <If when={hiddenCount() > 0}>
                                <View class="flex-row justify-start">
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    label={`展开「${group().label}」其余 ${hiddenCount()} 个子标签 →`}
                                    onPress={() =>
                                      overviewExpandedGroups.update((prev) => ({
                                        ...prev,
                                        [group().id]: true,
                                      }))
                                    }
                                  />
                                </View>
                              </If>
                            </View>
                          );
                        }}
                      </Each>
                    </View>
                  }
                >
                  {(group) => (
                    <View class="gap-4">
                      {/* 1st-level directory banner card */}
                      <View class="overflow-hidden rounded-(--radius) border border-border bg-card">
                        <View
                          class="h-1.5 w-full"
                          classList={toneBgClasses(group().tone)}
                        />
                        <View class="gap-3 p-4">
                          <View class="flex-row items-center justify-between gap-3">
                            <View class="min-w-0 flex-1 gap-1">
                              <View class="flex-row items-center gap-2">
                                <View
                                  role="button"
                                  onPress={() => {
                                    selectedGroupId.set(null);
                                    selectedTag.set(null);
                                  }}
                                  class="rounded-(--radius) px-1.5 py-0.5 hover:bg-muted"
                                >
                                  <Text class="text-xs text-muted-foreground">
                                    全部目录
                                  </Text>
                                </View>
                                <Text class="text-xs text-muted-foreground">
                                  /
                                </Text>
                                <Text class="font-(family-name:--font-serif) text-base font-semibold text-foreground">
                                  {group().label}
                                </Text>
                                <Badge
                                  label={
                                    group().kind === "category"
                                      ? "一级分类目录"
                                      : "领域独立标签"
                                  }
                                  variant="accent"
                                />
                              </View>
                              <Text class="text-xs text-muted-foreground">
                                共 {group().tagCount} 个二级子标签，聚合覆盖{" "}
                                {group().bookmarkCount} 条去重书签
                              </Text>
                            </View>

                            <View class="flex-row items-center gap-2">
                              <If when={group().kind === "category"}>
                                <Button
                                  testID={`rename-group-btn-${group().id}`}
                                  size="sm"
                                  variant="ghost"
                                  label="重命名目录"
                                  onPress={() => startRenameGroup(group())}
                                />
                              </If>
                              <Button
                                testID={`view-group-bookmarks-${group().id}`}
                                size="sm"
                                variant="primary"
                                label={`查看全部 ${group().bookmarkCount} 条书签 →`}
                                onPress={() => openGroupBookmarks(group())}
                              />
                            </View>
                          </View>

                          {/* Inline 1st-level directory rename input */}
                          <If when={editingGroupKey() === group().filterKey}>
                            <View class="flex-row items-center gap-2 rounded-(--radius) border border-primary/35 bg-background p-2.5">
                              <Text class="text-xs font-medium text-foreground">
                                一级目录新名称：
                              </Text>
                              <Input
                                testID="rename-group-input"
                                value={renameGroupDraft()}
                                placeholder="输入新的一级目录名…"
                                onChange={(e) => renameGroupDraft.set(e.value)}
                                onSubmit={() =>
                                  commitRenameGroup(group().filterKey)
                                }
                                class="flex-1 rounded-(--radius) border border-border bg-card px-2 py-1 text-xs text-foreground"
                              />
                              <Button
                                testID="rename-group-save"
                                size="sm"
                                variant="primary"
                                label="保存"
                                onPress={() =>
                                  commitRenameGroup(group().filterKey)
                                }
                              />
                              <Button
                                size="sm"
                                variant="ghost"
                                label="取消"
                                onPress={() => editingGroupKey.set(null)}
                              />
                            </View>
                          </If>
                        </View>
                      </View>

                      {/* All 2nd-level children inside this 1st-level directory */}
                      <View class="flex-row flex-wrap gap-3">
                        <Each of={group().children}>
                          {(child) => renderChildCard(group, child)}
                        </Each>
                      </View>
                    </View>
                  )}
                </If>
              }
            >
              {(entry) => (
                <View class="gap-4">
                  {/* Breadcrumb bar */}
                  <View class="flex-row items-center justify-between gap-2 border-b border-border pb-2.5">
                    <View class="flex-row items-center gap-1.5">
                      <View
                        role="button"
                        onPress={() => {
                          selectedGroupId.set(null);
                          selectedTag.set(null);
                        }}
                        class="rounded-(--radius) px-1.5 py-0.5 hover:bg-muted"
                      >
                        <Text class="text-xs text-muted-foreground">
                          全部目录
                        </Text>
                      </View>
                      <Text class="text-xs text-muted-foreground">/</Text>
                      <View
                        role="button"
                        onPress={() => selectGroup(entry().group)}
                        class="rounded-(--radius) px-1.5 py-0.5 hover:bg-muted"
                      >
                        <Text class="text-xs font-medium text-foreground">
                          {entry().group.label}
                        </Text>
                      </View>
                      <Text class="text-xs text-muted-foreground">/</Text>
                      <TagPill
                        tag={entry().child.fullTag}
                        label={entry().child.label}
                        count={entry().child.count}
                        emphasis="solid"
                      />
                    </View>
                    <Button
                      size="sm"
                      variant="primary"
                      label={`在书签库中查看 ${entry().child.count} 条 →`}
                      onPress={() =>
                        setActiveView(`tag:${entry().child.fullTag}`)
                      }
                    />
                  </View>

                  {renderChildCard(
                    () => entry().group,
                    () => entry().child,
                  )}

                  {/* Full preview list of bookmarks under this 2nd-level tag */}
                  <View class="gap-2 rounded-(--radius) border border-border bg-card p-4">
                    <Text class="font-(family-name:--font-serif) text-xs font-semibold tracking-wider text-muted-foreground">
                      该标签下的书签（显示前 {focusedChildBookmarks().length}{" "}
                      / {entry().child.count} 条）
                    </Text>
                    <View class="gap-1">
                      <Each of={focusedChildBookmarks()}>
                        {(bm) => (
                          <View
                            role="button"
                            onPress={() => {
                              setSelectedId(bm().id);
                              setActiveView(`tag:${entry().child.fullTag}`);
                            }}
                            class="flex-row items-center justify-between gap-3 rounded-(--radius) px-2 py-1.5 hover:bg-muted/80"
                          >
                            <Text class="line-clamp-1 flex-1 text-xs font-medium text-foreground">
                              {bm().title}
                            </Text>
                            <Text class="shrink-0 font-mono text-xs text-muted-foreground">
                              {bm().host}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                </View>
              )}
            </If>
          </Scroll>
        </View>
      </If>
    </View>
  );
}
