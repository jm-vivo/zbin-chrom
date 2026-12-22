/** Shared by one-click organization and account-scoped X auto-tagging. */
export const CHINESE_TITLE_RULE =
  "每条单独拟一个简体中文标题（建议 8 至 24 字），点明具体主题，保留产品名、专有名词和关键数字。不要只写站点名、作者、分类或链接，不要编造细节。若正文缺失或仅含链接、无法判断主题，请跳过该条或留空，禁止输出“未提供具体内容的网址记录”“待补充网址及用途”“信息缺失”等占位文案。";

const PLACEHOLDER_ATOM =
  "(?:未提供|无(?:具体|有效)?|缺乏(?:具体|有效)?|暂无|待补充|待识别|待抓取|无法(?:判断|识别|确定|获取|总结|概括)|缺失|不足|为空|未知|不详|具体|有效|相关|详细|内容|正文|信息|网址|链接|用途|标题|摘要|简介|说明|记录|页面|帖子|网页|及|和|与|或|的|该|此|此条|当前|暂时|需要|进一步|待|查看|确认|核实|补充|识别|抓取|整理)";

const PLACEHOLDER_LEAD_RE =
  /^(?:未提供|无(?:具体|有效)?(?:内容|正文|信息)|无正文|缺乏(?:具体|有效)?(?:内容|正文|信息)|暂无|待补充|待识别|待抓取|无法(?:判断|识别|确定|获取|总结|概括)|(?:内容|信息)(?:缺失|不足|为空|未知|不详)|(?:网址|链接|页面)记录|(?:网址|链接)$|@[\w.]+\s*[·•-]\s*(?:网址|链接)$)/;

const PLACEHOLDER_FULL_RE = new RegExp(
  `^(?:@[\w.]+\\s*[·•-]\\s*)?${PLACEHOLDER_ATOM}+(?:[\\s，,、；;：:。.!！]+${PLACEHOLDER_ATOM}*)*[\\s，,、；;：:。.!！]*$`,
);

export function isPlaceholderAiTitle(value: string): boolean {
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized) return true;
  if (/^@[\w.]+\s*[·•-]\s*(?:网址|链接)$/i.test(normalized)) return true;
  return PLACEHOLDER_LEAD_RE.test(normalized) && PLACEHOLDER_FULL_RE.test(normalized);
}

export function isPlaceholderAiSummary(value: string): boolean {
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized) return true;
  return PLACEHOLDER_LEAD_RE.test(normalized) && PLACEHOLDER_FULL_RE.test(normalized);
}

export function hasMeaningfulXPostText(text: string): boolean {
  const stripped = text
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/@[\w.]+/g, " ")
    .replace(/[\s·•—–\-_/|:：,，.。;；!！?？()（）[\]【】{}<>《》"'“”‘’]+/g, "");
  if (!stripped) return false;
  if (/^(?:网址|链接|url|link)$/i.test(stripped)) return false;
  return /[\u3400-\u9fff]/.test(stripped) || stripped.length >= 2;
}

export function chineseTitle(value: unknown): string {
  if (typeof value !== "string" || /[\r\n|<>]|https?:\/\//i.test(value)) return "";
  const title = value.trim().replace(/\s+/g, " ").replace(/[。！；]+$/, "");
  if (!/[\u3400-\u9fff]/.test(title) || Array.from(title).length > 60) return "";
  if (isPlaceholderAiTitle(title)) return "";
  return title;
}
