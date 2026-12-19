import type { LibraryItem } from "./types";

interface ExportFolder {
  name: string;
  children: Map<string, ExportFolder>;
  items: LibraryItem[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderFolder(folder: ExportFolder, depth: number, lines: string[]): void {
  const indent = "    ".repeat(depth);

  for (const sub of folder.children.values()) {
    lines.push(`${indent}<DT><H3>${escapeHtml(sub.name)}</H3>`);
    lines.push(`${indent}<DL><p>`);
    renderFolder(sub, depth + 1, lines);
    lines.push(`${indent}</DL><p>`);
  }

  for (const item of folder.items) {
    const addDate =
      item.dateAdded > 0 ? Math.floor(item.dateAdded / 1000) : 0;
    const tagsAttr =
      item.tags.length > 0
        ? ` TAGS="${escapeHtml(item.tags.join(","))}"`
        : "";
    lines.push(
      `${indent}<DT><A HREF="${escapeHtml(item.url)}" ADD_DATE="${addDate}"${tagsAttr}>${escapeHtml(item.title)}</A>`,
    );
  }
}

/**
 * Exports library items to standard Netscape Bookmark HTML format importable by any browser.
 */
export function toNetscapeHtml(items: readonly LibraryItem[]): string {
  const root: ExportFolder = {
    name: "书签中枢",
    children: new Map(),
    items: [],
  };

  for (const item of items) {
    const folderPath = item.occurrences[0]?.folderPath ?? [];
    let current = root;
    for (const seg of folderPath) {
      const name = seg.trim();
      if (!name) continue;
      let next = current.children.get(name);
      if (!next) {
        next = { name, children: new Map(), items: [] };
        current.children.set(name, next);
      }
      current = next;
    }
    current.items.push(item);
  }

  const lines: string[] = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    "<!-- This is an automatically generated file by 书签中枢 (zbin-chrom). -->",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    "<TITLE>Bookmarks</TITLE>",
    "<H1>Bookmarks</H1>",
    "<DL><p>",
  ];

  renderFolder(root, 1, lines);
  lines.push("</DL><p>");
  return `${lines.join("\n")}\n`;
}
