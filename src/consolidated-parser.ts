/**
 * Consolidated Lovdata XHTML/XML parser (`gjeldende-lover` & `gjeldende-sentrale-forskrifter`).
 *
 * Enforces every verified Phase-0 XML rule:
 * 1. Key sections strictly by `data-name` / `data-lovdata-URL` — NEVER by DOM `id`
 *    (2,919 chapter-numbered sections have positional DOM id mismatches).
 * 2. Count ONLY direct statutory ledd (`legalP`, `numberedLegalP`, `leddfortsettelse`)
 *    under `legalArticle` — NEVER inner `legalP` nested inside `<article class="listArticle">`.
 * 3. Separate `futureLegalArticle` into `pendingSections` so future versions never duplicate live sections.
 *
 * Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.
 */
import type {
  DocKind,
  DocumentAst,
  ExtractedCitation,
  LeddAst,
  PendingSectionAst,
  SectionAst,
} from "./types.ts";
import {
  ORDINAL_WORD_PATTERN,
  displaySection,
  normalizeSection,
  parseBokstavList,
  parseOrdinalList,
} from "./ordinals.ts";

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function getHeaderField(xml: string, cls: string): string {
  const m = xml.match(new RegExp(`<dd class="${cls}"[^>]*>([\\s\\S]*?)</dd>`));
  return m ? stripTags(m[1]!) : "";
}

function inferKind(dokid: string): DocKind {
  if (dokid.startsWith("NL/lov")) return "lov";
  if (dokid.startsWith("SF/forskrift")) return "forskrift";
  if (dokid.startsWith("DEL/forskrift")) return "delegasjon";
  if (dokid.startsWith("INS/forskrift")) return "instruks";
  if (dokid.startsWith("STV/forskrift")) return "stortingsvedtak";
  return "unknown";
}

/**
 * Find the matching closing `</article>` index for an `<article ...>` starting at `openStart`.
 * Uses a fast depth counter so nested `<article>` elements (like `listArticle` or inner `legalP`)
 * are balanced accurately.
 */
function findMatchingArticleEnd(xml: string, openStart: number): number {
  const tagRe = /<(\/?)article\b[^>]*>/g;
  tagRe.lastIndex = openStart;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(xml)) !== null) {
    if (m[1] === "/") {
      depth--;
      if (depth === 0) return m.index + m[0].length;
    } else {
      depth++;
    }
  }
  return xml.length;
}

/**
 * Extract direct statutory ledd blocks from inside one `<article class="legalArticle">` HTML chunk.
 * Skips any nested `<article class="legalP">` inside `<article class="listArticle">` or `<footer>`.
 */
function parseDirectLedd(articleInnerHtml: string) {
  // Remove footer (amendment notes & footnotes) before counting statutory ledd
  const withoutFooter = articleInnerHtml.replace(/<footer\b[\s\S]*?<\/footer>/gi, "");

  const ledd: LeddAst[] = [];
  const standaloneListItems: string[] = [];
  const standaloneTableRows: string[] = [];
  const standaloneParagraphs: string[] = [];
  const tagRe = /<(\/?)article\b([^>]*)>/gi;
  let depth = 0;
  let inDefaultParagraph = false;
  let currentLeddStart = -1;
  let currentLeddOpenEnd = -1;
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(withoutFooter)) !== null) {
    const isClose = m[1] === "/";
    const attrs = m[2] ?? "";

    if (!isClose) {
      if (depth === 0 || (depth === 1 && inDefaultParagraph)) {
        const clsM = attrs.match(/\bclass="([^"]*)"/i);
        const classes = (clsM?.[1] ?? "").split(/\s+/);
        if (depth === 0) {
          inDefaultParagraph = classes.includes("defaultP");
          if (inDefaultParagraph) {
            const end = findMatchingArticleEnd(withoutFooter, m.index);
            const paragraph = withoutFooter.slice(tagRe.lastIndex, end);
            if (!/<(?:article|table|tr|ol|ul|li)\b/i.test(paragraph)) {
              const text = stripTags(paragraph);
              if (text) standaloneParagraphs.push(text);
            }
            for (const row of paragraph.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
              standaloneTableRows.push(stripTags(row[1]!));
            }
          }
        }
        if (classes.includes("listArticle")) {
          const end = findMatchingArticleEnd(withoutFooter, m.index);
          standaloneListItems.push(stripTags(withoutFooter.slice(m.index, end)));
          tagRe.lastIndex = end;
          continue;
        }
        if (depth === 0 && (
          classes.includes("legalP") ||
          classes.includes("numberedLegalP") ||
          classes.includes("leddfortsettelse")
        )) {
          currentLeddStart = m.index;
          currentLeddOpenEnd = m.index + m[0].length;
        }
      }
      depth++;
    } else {
      depth--;
      if (depth === 0 && currentLeddStart >= 0) {
        const inner = withoutFooter.slice(currentLeddOpenEnd, m.index);
        const bokstaver: string[] = [];
        const numre: string[] = [];
        for (const li of inner.matchAll(/<li\b[^>]*data-name="([^"]+)"[^>]*>/gi)) {
          const raw = li[1]!.replace(/[.)\s]+$/g, "").trim().toLowerCase();
          if (/^[a-zæøå]$/.test(raw) && !bokstaver.includes(raw)) bokstaver.push(raw);
          else if (/^\d+$/.test(raw) && !numre.includes(raw)) numre.push(raw);
        }
        ledd.push({
          index: ledd.length + 1,
          text: stripTags(inner),
          bokstaver,
          numre,
        });
        currentLeddStart = -1;
        currentLeddOpenEnd = -1;
      }
    }
  }

  return { ledd, standaloneListItems, standaloneTableRows, standaloneParagraphs };
}

export function parseConsolidatedXml(xml: string): DocumentAst {
  const dokid = getHeaderField(xml, "dokid");
  const legacyID = getHeaderField(xml, "legacyID");
  const title = getHeaderField(xml, "title");
  const titleShort = getHeaderField(xml, "titleShort") || title;
  const dateInForce = getHeaderField(xml, "dateInForce") || undefined;
  const lastChangeInForce = getHeaderField(xml, "lastChangeInForce") || undefined;
  const langM = xml.match(/<html[^>]*lang="([^"]+)"/);
  const lang = langM ? langM[1]! : "no";

  const bodyStart = xml.indexOf("</header>");
  const body = bodyStart >= 0 ? xml.slice(bodyStart) : xml;
  const info = xml.slice(0, Math.max(0, bodyStart)).match(/<dd class="miscInformation"[^>]*>([\s\S]*?)<\/dd>/i);
  const authorityLines: string[] = [];
  for (const line of info?.[1]?.split(/<br\b[^>]*>/i) ?? []) {
    const text = stripTags(line.replace(/<\/?a\b[^>]*>/gi, ""));
    if (!text) continue;
    if (authorityLines.length ? !/^Tilføyd (?:hjemmel|heimel)\b/i.test(text) : !/\b(?:hjemmel|heimel)\b/i.test(text)) break;
    authorityLines.push(text);
  }

  const sections = new Map<string, SectionAst>();
  const duplicateSections = new Map<string, SectionAst[]>();
  const pendingSections: PendingSectionAst[] = [];

  const openRe = /<article\b([^>]*)class="([^"]*)"([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(body)) !== null) {
    const attrs = `${m[1]} ${m[3]}`;
    const classes = m[2]!.split(/\s+/);
    const isFuture = classes.includes("futureLegalArticle");
    const isLegal = classes.includes("legalArticle");
    if (!isFuture && !isLegal) continue;

    const end = findMatchingArticleEnd(body, m.index);
    const fullChunk = body.slice(m.index, end);
    const openTagEnd = m.index + m[0].length;
    const innerHtml = body.slice(openTagEnd, end - "</article>".length);

    const nameM = attrs.match(/\bdata-name="([^"]+)"/i);
    const urlM = attrs.match(/\bdata-lovdata-URL="([^"]+)"/i);
    const rawName = nameM?.[1] ?? "";

    if (isFuture) {
      pendingSections.push({
        section: rawName ? normalizeSection(rawName) : "(unknown)",
        note: getHeaderField(fullChunk, "changesToParent") || "futureLegalArticle",
        rawText: stripTags(innerHtml),
      });
      openRe.lastIndex = end;
      continue;
    }

    if (!rawName) {
      openRe.lastIndex = end;
      continue;
    }

    const canonical = rawName.startsWith("§") ? normalizeSection(rawName) : rawName;
    const headingM = innerHtml.match(/<span class="legalArticleTitle"[^>]*>([\s\S]*?)<\/span>/i);
    const heading = headingM ? stripTags(headingM[1]!) : "";
    const header = innerHtml.match(/^\s*<h[1-6]\b[^>]*class="legalArticleHeader"[^>]*>([\s\S]*?)<\/h[1-6]>/i);
    const isRepealed = /^\(?\s*(opphevet|oppheva)\s*\)?\.?$/i.test(heading) ||
      /<span class="legalArticleTitle"[^>]*>\s*\(?(?:Opphevet|Oppheva)\)?/i.test(innerHtml);

    // Extract amendment history refs from changesToParent
    const histM = innerHtml.match(/<article[^>]*class="[^"]*changesToParent[^"]*"[^>]*>([\s\S]*?)<\/article>/i);
    const amendmentHistoryRefs = histM
      ? [...histM[1]!.matchAll(/href="([^"]+)"/g)].map((x) => x[1]!)
      : [];
    const amendmentHistoryLinks = histM
      ? [...histM[1]!.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)]
          .map(link => ({ label: stripTags(link[2]!), href: link[1]! }))
      : [];
    const dates = amendmentHistoryRefs
      .map((h) => h.match(/(\d{4}-\d{2}-\d{2})/)?.[1])
      .filter((d): d is string => Boolean(d))
      .sort();
    const lastAmendedDate = dates.length > 0 ? dates[dates.length - 1] : undefined;

    const { ledd, standaloneListItems, standaloneTableRows, standaloneParagraphs } = parseDirectLedd(innerHtml);
    const footnotes: string[] = [];
    for (const note of innerHtml.matchAll(/<article\b[^>]*\bclass="footnote"[^>]*>/gi)) {
      const end = findMatchingArticleEnd(innerHtml, note.index);
      const content = innerHtml.slice(note.index + note[0].length, end);
      footnotes.push(stripTags(content.replace(/<span class="footnoteLabel"[^>]*>[^<]*<\/span>/i, "")));
    }

    const section: SectionAst = {
      section: canonical,
      displaySection: canonical.startsWith("§") ? displaySection(canonical) : canonical,
      heading,
      ...(header ? { printedHeading: stripTags(header[1]!) } : {}),
      ledd,
      ...(standaloneListItems.length ? { standaloneListItems } : {}),
      ...(standaloneTableRows.length ? { standaloneTableRows } : {}),
      ...(standaloneParagraphs.length ? { standaloneParagraphs } : {}),
      ...(footnotes.length ? { footnotes } : {}),
      lovdataUrl: urlM?.[1],
      amendmentHistoryRefs,
      ...(amendmentHistoryLinks.length ? { amendmentHistoryLinks } : {}),
      lastAmendedDate,
      isRepealed,
    };
    const previous = sections.get(canonical);
    if (previous) {
      const occurrences = duplicateSections.get(canonical) ?? [previous];
      occurrences.push(section);
      duplicateSections.set(canonical, occurrences);
    }
    sections.set(canonical, section);

    openRe.lastIndex = end;
  }

  return {
    dokid,
    legacyID,
    kind: inferKind(dokid),
    lang,
    title,
    titleShort,
    dateInForce,
    lastChangeInForce,
    ...(authorityLines.length ? { authorityHeader: authorityLines.join(" ") } : {}),
    sections,
    ...(duplicateSections.size ? { duplicateSections } : {}),
    pendingSections,
  };
}

/**
 * Extract intra-section and intra-act ordinal citations from a DocumentAst.
 * Examples handled:
 * - "etter andre ledd bokstav c, e og f" (same section)
 * - "etter andre ledd bokstav e" (same section)
 * - "§ 14-15 femte ledd" (other section in same act)
 * - "§ 14-15 andre og sjette ledd" (multiple ordinals in other section)
 */
export function extractIntraActCitations(doc: DocumentAst): ExtractedCitation[] {
  const citations: ExtractedCitation[] = [];
  const docId = doc.legacyID || doc.dokid;

  // 1. Explicit section + ledd citation: "§ 14-15 andre og sjette ledd [bokstav ...]"
  const explicitSecRe = new RegExp(
    `§\\s*(\\d+(?:\\s*-\\s*\\d+)?(?:\\s*[a-zA-Z])?)\\s+((?:${ORDINAL_WORD_PATTERN})(?:(?:\\s*,\\s*|\\s+og\\s+|\\s+eller\\s+|\\s+til\\s+)(?:${ORDINAL_WORD_PATTERN}))*)\\s+ledd(?:\\s+bokstav(?:ene|ane|er)?\\s+([a-zæøå]\\b(?:(?:\\s*,\\s*|\\s+og\\s+|\\s+eller\\s+|\\s+til\\s+)[a-zæøå]\\b)*))?`,
    "gi",
  );

  // 2. Same-section relative ledd citation (NOT preceded by "§ <num> "):
  //    e.g. "etter andre ledd bokstav c, e og f", "i tredje ledd"
  const sameSecRe = new RegExp(
    `(?:^|[^§\\d])\\b((?:${ORDINAL_WORD_PATTERN})(?:(?:\\s*,\\s*|\\s+og\\s+|\\s+eller\\s+|\\s+til\\s+)(?:${ORDINAL_WORD_PATTERN}))*)\\s+ledd(?:\\s+bokstav(?:ene|ane|er)?\\s+([a-zæøå]\\b(?:(?:\\s*,\\s*|\\s+og\\s+|\\s+eller\\s+|\\s+til\\s+)[a-zæøå]\\b)*))?`,
    "gi",
  );

  for (const sec of doc.sections.values()) {
    for (const ledd of sec.ledd) {
      const coveredSpans: Array<[number, number]> = [];

      // Pass A: explicit § X <ord> ledd
      for (const m of ledd.text.matchAll(explicitSecRe)) {
        const start = m.index!;
        const end = start + m[0].length;
        coveredSpans.push([start, end]);

        // Skip if preceded by an external act/regulation name (e.g. "straffeprosessloven § 463", "lov 17. juni 2005 nr. 62 § 14-15")
        const beforeSec = ledd.text.slice(Math.max(0, start - 60), start).trimEnd();
        if (
          /(?:loven|lova|lov|lovens|forskriften|forskrifta|forskrift|grunnloven|grunnlova|forordningen|direktivet|traktaten|konvensjonen|avtalen|nr\.\s*\d+|kapittel\s+[\dIVX]+)$/i.test(
            beforeSec,
          ) &&
          !/(?:denne\s+lov(?:en|a)?|lovens)$/i.test(beforeSec)
        ) {
          continue;
        }

        const targetSec = normalizeSection(m[1]!);
        const ordList = parseOrdinalList(m[2]!);
        const bokstaver = m[3] ? parseBokstavList(m[3]) : [];
        if (ordList.length === 0) continue;

        citations.push({
          citingDocId: docId,
          citingDocKind: doc.kind,
          citingSection: sec.section,
          citingLedd: ledd.index,
          literal: m[0].trim(),
          context: ledd.text,
          target: {
            targetDocId: docId,
            section: targetSec,
            ledd: ordList,
            bokstaver,
            numre: [],
          },
        });
      }

      // Pass B: same-section "<ord> ledd [bokstav ...]"
      for (const m of ledd.text.matchAll(sameSecRe)) {
        const matchStart = m.index!;
        const matchEnd = matchStart + m[0].length;
        // Skip if overlapping an explicit § X citation
        if (coveredSpans.some(([s, e]) => matchStart < e && matchEnd > s)) continue;

        // Skip if preceded by an external reference anchor or section/article/chapter number
        const prefix = ledd.text.slice(Math.max(0, matchStart - 45), matchStart + 1);
        if (/(?:\[EXT_REF\]|§\s*\d+(?:-\d+)?(?:\s*[a-zA-Z])?|artikkel\s+\d+|art\.\s*\d+|kapittel\s+\d+|,\s*\d+(?:-\d+)?(?:\s*[a-zA-Z])?|og\s+\d+(?:-\d+)?(?:\s*[a-zA-Z])?)\s*$/i.test(prefix)) {
          continue;
        }
        // Skip if preceded by another clause mentioning "§ X" or "[EXT_REF]" right before "og <ord> ledd" / "eller <ord> ledd"
        if (/(?:\[EXT_REF\]|§\s*\d+(?:-\d+)?(?:\s*[a-zA-Z])?)[^.]{0,35}\s+$/i.test(prefix)) {
          continue;
        }

        const ordList = parseOrdinalList(m[1]!);
        const bokstaver = m[2] ? parseBokstavList(m[2]) : [];
        if (ordList.length === 0) continue;

        // Trim leading non-word delimiter from literal
        const literal = m[0].replace(/^[^a-zA-ZæøåÆØÅ0-9]+/, "").trim();
        citations.push({
          citingDocId: docId,
          citingDocKind: doc.kind,
          citingSection: sec.section,
          citingLedd: ledd.index,
          literal,
          context: ledd.text,
          target: {
            targetDocId: docId,
            section: sec.section,
            ledd: ordList,
            bokstaver,
            numre: [],
          },
        });
      }
    }
  }

  return citations;
}
