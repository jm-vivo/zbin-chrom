package core

import (
	"fmt"
	"html"
	"strings"
)

type folderNode struct {
	name     string
	children []*folderNode
	byName   map[string]*folderNode
	items    []LibraryItem
}

func newFolderNode(name string) *folderNode {
	return &folderNode{name: name, byName: map[string]*folderNode{}}
}

func (f *folderNode) child(name string) *folderNode {
	if c, ok := f.byName[name]; ok {
		return c
	}
	c := newFolderNode(name)
	f.byName[name] = c
	f.children = append(f.children, c)
	return c
}

// ToNetscapeHTML exports LibraryItems into a standard Netscape Bookmark HTML file importable by all browsers.
func ToNetscapeHTML(items []LibraryItem) string {
	root := newFolderNode("书签中枢")
	for _, it := range items {
		node := root
		if len(it.Occurrences) > 0 {
			for _, seg := range it.Occurrences[0].FolderPath {
				s := strings.TrimSpace(seg)
				if s != "" {
					node = node.child(s)
				}
			}
		}
		node.items = append(node.items, it)
	}

	var b strings.Builder
	b.WriteString("<!DOCTYPE NETSCAPE-Bookmark-file-1>\n")
	b.WriteString("<META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">\n")
	b.WriteString("<TITLE>书签中枢导出</TITLE>\n")
	b.WriteString("<H1>书签中枢</H1>\n")
	b.WriteString("<DL><p>\n")
	writeFolderHTML(&b, root, 1)
	b.WriteString("</DL><p>\n")
	return b.String()
}

func writeFolderHTML(b *strings.Builder, node *folderNode, depth int) {
	indent := strings.Repeat("    ", depth)
	for _, it := range node.items {
		attrs := fmt.Sprintf(`HREF="%s"`, html.EscapeString(it.URL))
		if it.DateAdded > 0 {
			attrs += fmt.Sprintf(` ADD_DATE="%d"`, it.DateAdded/1000)
		}
		if len(it.Tags) > 0 {
			attrs += fmt.Sprintf(` TAGS="%s"`, html.EscapeString(strings.Join(it.Tags, ",")))
		}
		fmt.Fprintf(b, "%s<DT><A %s>%s</A>\n", indent, attrs, html.EscapeString(it.Title))
	}
	for _, ch := range node.children {
		fmt.Fprintf(b, "%s<DT><H3>%s</H3>\n", indent, html.EscapeString(ch.name))
		fmt.Fprintf(b, "%s<DL><p>\n", indent)
		writeFolderHTML(b, ch, depth+1)
		fmt.Fprintf(b, "%s</DL><p>\n", indent)
	}
}
