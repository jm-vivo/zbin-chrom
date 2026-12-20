/** Shared by one-click organization and account-scoped X auto-tagging. */
export const CHINESE_TITLE_RULE =
  "每条单独拟一个简体中文标题（建议 8 至 24 字），点明具体主题，保留产品名、专有名词和关键数字。不要只写站点名、作者、分类或链接，不要编造细节。";

export function chineseTitle(value: unknown): string {
  if (typeof value !== "string" || /[\r\n|<>]|https?:\/\//i.test(value)) return "";
  const title = value.trim().replace(/\s+/g, " ").replace(/[。！；]+$/, "");
  return /[\u3400-\u9fff]/.test(title) && Array.from(title).length <= 60 ? title : "";
}
