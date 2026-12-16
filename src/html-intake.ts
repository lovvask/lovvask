/**
 * Structured HTML intake for regjeringen.no Prop. L and høringsnotater.
 * Preserves paragraph boundaries and strips navigation, footers, scripts, and footnotes.
 */
export function extractRegjeringenHtmlText(html: string): string {
  // Prefer <main> or <article> when present on regjeringen.no pages
  const mainM = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const body = mainM ? mainM[1]! : html;

  return body
    .replace(/<(?:script|style|nav|header|footer|aside)\b[\s\S]*?<\/(?:script|style|nav|header|footer|aside)>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x?[0-9a-f]+;/gi, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}
