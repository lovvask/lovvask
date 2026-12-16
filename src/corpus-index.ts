/**
 * Full-corpus loader, cross-act / forskrift citation extractor, and deterministic structural scanner.
 *
 * Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.
 */
import fs from "node:fs";
import path from "node:path";
import { extractIntraActCitations, parseConsolidatedXml } from "./consolidated-parser.ts";
import { ORDINAL_WORD_PATTERN, normalizeSection, parseBokstavList, parseOrdinalList } from "./ordinals.ts";
import type { DocKind, DocumentAst, ExtractedCitation } from "./types.ts";

export interface CorpusLoadResult {
  docsByLegacyId: Map<string, DocumentAst>;
  docsByDokid: Map<string, DocumentAst>;
  /** Maps Lovdata relative href (e.g. "lov/2005-06-17-62") -> legacyID ("LOV-2005-06-17-62"). */
  hrefToLegacyId: Map<string, string>;
}

function walkXml(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkXml(p));
    else if (entry.name.endsWith(".xml")) out.push(p);
  }
  return out.sort();
}

export function loadUnpackedCorpus(unpackedRoot: string): CorpusLoadResult {
  const docsByLegacyId = new Map<string, DocumentAst>();
  const docsByDokid = new Map<string, DocumentAst>();
  const hrefToLegacyId = new Map<string, string>();

  const dirs = [
    path.join(unpackedRoot, "gjeldende-lover"),
    path.join(unpackedRoot, "gjeldende-sentrale-forskrifter"),
  ];

  for (const dir of dirs) {
    for (const file of walkXml(dir)) {
      const xml = fs.readFileSync(file, "utf8");
      const doc = parseConsolidatedXml(xml);
      const id = doc.legacyID || doc.dokid;
      docsByLegacyId.set(id, doc);
      if (doc.dokid) {
        docsByDokid.set(doc.dokid, doc);
        // Strip leading "NL/", "SF/", "DEL/", "INS/", "STV/" to match Lovdata <a href="lov/...">
        const stripped = doc.dokid.replace(/^(?:NL|SF|DEL|INS|STV)\//, "");
        hrefToLegacyId.set(stripped, id);
      }
    }
  }

  return { docsByLegacyId, docsByDokid, hrefToLegacyId };
}

/**
 * Extract cross-document citations directly from Lovdata's structured `<a href="lov/...">` and
 * `<a href="forskrift/...">` links inside each direct statutory ledd of an XML document.
 *
 * Handles patterns like:
 *   `<a href="lov/2005-06-17-62/§14-15">arbeidsmiljøloven § 14-15</a> andre ledd`
 *   `<a href="lov/2005-06-17-62">arbeidsmiljøloven</a> § 14-15 tredje ledd bokstav c`
 */
export function extractCrossDocCitationsFromXml(
  xml: string,
  citingDoc: DocumentAst,
  hrefToLegacyId: Map<string, string>,
): ExtractedCitation[] {
  const citations: ExtractedCitation[] = [];
  const citingId = citingDoc.legacyID || citingDoc.dokid;

  const bodyStart = xml.indexOf("</header>");
  const body = bodyStart >= 0 ? xml.slice(bodyStart) : xml;

  const afterOrdRe = new RegExp(
    `^\\s*(?:§\\s*(\\d+(?:\\s*-\\s*\\d+)?(?:\\s*[a-zA-Z])?)\\s+)?((?:${ORDINAL_WORD_PATTERN})(?:(?:\\s*,\\s*|\\s+og\\s+|\\s+eller\\s+|\\s+til\\s+)(?:${ORDINAL_WORD_PATTERN}))*)\\s+ledd(?:\\s+bokstav(?:ene|ane|er)?\\s+([a-zæøå]\\b(?:(?:\\s*,\\s*|\\s+og\\s+|\\s+eller\\s+|\\s+til\\s+)[a-zæøå]\\b)*))?`,
    "i",
  );

  // Scan each legalArticle in body
  const openRe = /<article\b([^>]*)class="([^"]*)"([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(body)) !== null) {
    const classes = m[2]!.split(/\s+/);
    if (!classes.includes("legalArticle") || classes.includes("futureLegalArticle")) continue;
    const attrs = `${m[1]} ${m[3]}`;
    const nameM = attrs.match(/\bdata-name="([^"]+)"/i);
    if (!nameM) continue;
    const citingSection = nameM[1]!.startsWith("§") ? normalizeSection(nameM[1]!) : nameM[1]!;

    // Find end of this legalArticle
    const tagRe = /<(\/?)article\b[^>]*>/gi;
    tagRe.lastIndex = m.index;
    let depth = 0;
    let artEnd = body.length;
    let tm: RegExpExecArray | null;
    while ((tm = tagRe.exec(body)) !== null) {
      if (tm[1] === "/") {
        depth--;
        if (depth === 0) {
          artEnd = tm.index + tm[0].length;
          break;
        }
      } else {
        depth++;
      }
    }

    const inner = body
      .slice(m.index + m[0].length, artEnd - "</article>".length)
      .replace(/<footer\b[\s\S]*?<\/footer>/gi, "");

    // Walk direct ledd blocks
    const pRe = /<(\/?)article\b([^>]*)>/gi;
    let pDepth = 0;
    let leddIdx = 0;
    let openEnd = -1;
    let pm: RegExpExecArray | null;
    while ((pm = pRe.exec(inner)) !== null) {
      if (pm[1] !== "/") {
        if (pDepth === 0) {
          const clsM = (pm[2] ?? "").match(/\bclass="([^"]*)"/i);
          const pClasses = (clsM?.[1] ?? "").split(/\s+/);
          if (
            pClasses.includes("legalP") ||
            pClasses.includes("numberedLegalP") ||
            pClasses.includes("leddfortsettelse")
          ) {
            leddIdx++;
            openEnd = pm.index + pm[0].length;
          }
        }
        pDepth++;
      } else {
        pDepth--;
        if (pDepth === 0 && openEnd >= 0) {
          const leddHtml = inner.slice(openEnd, pm.index);
          const leddPlain = leddHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

          // Match Lovdata links pointing to lov/... or forskrift/...
          for (const am of leddHtml.matchAll(/<a\b[^>]*href="((?:lov|forskrift)\/[^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
            const rawHref = decodeURIComponent(am[1]!);
            const anchorText = am[2]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
            const parts = rawHref.split("/");
            if (parts.length < 2) continue;
            const docHref = `${parts[0]}/${parts[1]}`;
            const targetLegacyId = hrefToLegacyId.get(docHref);
            if (!targetLegacyId) continue;

            // Optional section in href (e.g. lov/2005-06-17-62/§14-15)
            let targetSection =
              parts[2] && parts[2].startsWith("§") ? normalizeSection(parts[2]) : "";

            // Look immediately after </a> for optional § and ordinal ledd
            const afterHtml = leddHtml.slice(am.index! + am[0].length, am.index! + am[0].length + 200);
            const afterPlain = afterHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
            const om = afterPlain.match(afterOrdRe);

            if (!targetSection && om?.[1]) {
              targetSection = normalizeSection(om[1]);
            }
            if (!targetSection) continue;

            const ordList = om?.[2] ? parseOrdinalList(om[2]) : [];
            const bokstaver = om?.[3] ? parseBokstavList(om[3]) : [];

            const literal = om ? `${anchorText} ${om[0].trim()}`.trim() : anchorText;
            citations.push({
              citingDocId: citingId,
              citingDocKind: citingDoc.kind,
              citingSection,
              citingLedd: leddIdx,
              literal,
              context: leddPlain,
              target: {
                targetDocId: targetLegacyId,
                section: targetSection,
                ledd: ordList,
                bokstaver,
                numre: [],
              },
            });
          }

          openEnd = -1;
        }
      }
    }

    openRe.lastIndex = artEnd;
  }

  return citations;
}

export interface StructuralFault {
  id: string;
  tier: "MASKINELT_PAVIST";
  kind: "ledd_out_of_bounds" | "dangling_section" | "ref_to_repealed_section" | "dangling_bokstav";
  citingDocId: string;
  citingDocKind: DocKind;
  citingTitle: string;
  citingSection: string;
  citingLedd: number;
  literal: string;
  targetDocId: string;
  targetTitle: string;
  targetSection: string;
  targetLedd?: number;
  targetActualLeddCount?: number;
  missingBokstaver?: string[];
  excerpt: string;
  lovdataUrl: string;
}

export interface CorpusIndexSummary {
  generatedAt: string;
  attribution: string;
  documentsParsed: number;
  actsCount: number;
  regulationsCount: number;
  sectionsIndexed: number;
  pendingFutureSections: number;
  intraActCitations: number;
  crossDocCitations: number;
  reverseIndexTargets: number;
  structuralFaultsTotal: number;
  structuralFaultsByKind: Record<string, number>;
}

/**
 * Build the reverse citation index and run deterministic structural checks across the full corpus.
 */
export function buildIndexAndScan(unpackedRoot: string): {
  summary: CorpusIndexSummary;
  faults: StructuralFault[];
  reverseIndex: Record<
    string,
    Array<{
      cDoc: string;
      cKind: DocKind;
      cSec: string;
      cLedd: number;
      tLedd: number[];
      tBok: string[];
      lit: string;
    }>
  >;
} {
  const { docsByLegacyId, hrefToLegacyId } = loadUnpackedCorpus(unpackedRoot);

  let sectionsIndexed = 0;
  let pendingFutureSections = 0;
  let actsCount = 0;
  let regulationsCount = 0;
  for (const doc of docsByLegacyId.values()) {
    sectionsIndexed += doc.sections.size;
    pendingFutureSections += doc.pendingSections.length;
    if (doc.kind === "lov") actsCount++;
    else if (doc.kind === "forskrift") regulationsCount++;
  }

  const reverseIndex: Record<
    string,
    Array<{
      cDoc: string;
      cKind: DocKind;
      cSec: string;
      cLedd: number;
      tLedd: number[];
      tBok: string[];
      lit: string;
    }>
  > = {};
  const faults: StructuralFault[] = [];
  const seenFaults = new Set<string>();
  let intraActCitations = 0;
  let crossDocCitations = 0;

  const dirs = [
    path.join(unpackedRoot, "gjeldende-lover"),
    path.join(unpackedRoot, "gjeldende-sentrale-forskrifter"),
  ];

  const pushCite = (c: ExtractedCitation, citingDoc: DocumentAst) => {
    const key = `${c.target.targetDocId}|${c.target.section}`;
    (reverseIndex[key] ??= []).push({
      cDoc: c.citingDocId,
      cKind: c.citingDocKind,
      cSec: c.citingSection,
      cLedd: c.citingLedd,
      tLedd: c.target.ledd,
      tBok: c.target.bokstaver,
      lit: c.literal,
    });

    // Skip transitional / historical self-mention context
    if (/\b(?:tidligere|opphevede|oppheva|før\s+ikrafttredelsen|eldre\s+lov)\b/i.test(c.context)) {
      return;
    }

    const targetDoc = docsByLegacyId.get(c.target.targetDocId);
    if (!targetDoc) return;
    const targetSec = targetDoc.sections.get(c.target.section);

    const makeLovdataUrl = () => {
      const dok = citingDoc.dokid || "";
      return dok ? `https://lovdata.no/dokument/${dok}` : "https://lovdata.no";
    };

    if (!targetSec) {
      // Only flag missing section if target document actually uses §-numbered sections
      if (targetDoc.sections.size > 0 && c.target.section.startsWith("§")) {
        const fid = `dangling_section|${c.citingDocId}|${c.citingSection}|${c.citingLedd}|${key}`;
        if (!seenFaults.has(fid)) {
          seenFaults.add(fid);
          faults.push({
            id: fid,
            tier: "MASKINELT_PAVIST",
            kind: "dangling_section",
            citingDocId: c.citingDocId,
            citingDocKind: c.citingDocKind,
            citingTitle: citingDoc.titleShort,
            citingSection: c.citingSection,
            citingLedd: c.citingLedd,
            literal: c.literal,
            targetDocId: c.target.targetDocId,
            targetTitle: targetDoc.titleShort,
            targetSection: c.target.section,
            excerpt: c.context.slice(0, 260),
            lovdataUrl: makeLovdataUrl(),
          });
        }
      }
      return;
    }

    if (targetSec.isRepealed) {
      const fid = `ref_to_repealed_section|${c.citingDocId}|${c.citingSection}|${c.citingLedd}|${key}`;
      if (!seenFaults.has(fid)) {
        seenFaults.add(fid);
        faults.push({
          id: fid,
          tier: "MASKINELT_PAVIST",
          kind: "ref_to_repealed_section",
          citingDocId: c.citingDocId,
          citingDocKind: c.citingDocKind,
          citingTitle: citingDoc.titleShort,
          citingSection: c.citingSection,
          citingLedd: c.citingLedd,
          literal: c.literal,
          targetDocId: c.target.targetDocId,
          targetTitle: targetDoc.titleShort,
          targetSection: c.target.section,
          excerpt: c.context.slice(0, 260),
          lovdataUrl: makeLovdataUrl(),
        });
      }
      return;
    }

    for (const rawOrd of c.target.ledd) {
      if (rawOrd <= 0) continue; // relative ordinal (siste / nest siste)
      if (rawOrd > targetSec.ledd.length) {
        const fid = `ledd_oob|${c.citingDocId}|${c.citingSection}|${c.citingLedd}|${key}|${rawOrd}`;
        if (!seenFaults.has(fid)) {
          seenFaults.add(fid);
          faults.push({
            id: fid,
            tier: "MASKINELT_PAVIST",
            kind: "ledd_out_of_bounds",
            citingDocId: c.citingDocId,
            citingDocKind: c.citingDocKind,
            citingTitle: citingDoc.titleShort,
            citingSection: c.citingSection,
            citingLedd: c.citingLedd,
            literal: c.literal,
            targetDocId: c.target.targetDocId,
            targetTitle: targetDoc.titleShort,
            targetSection: c.target.section,
            targetLedd: rawOrd,
            targetActualLeddCount: targetSec.ledd.length,
            excerpt: c.context.slice(0, 260),
            lovdataUrl: makeLovdataUrl(),
          });
        }
        continue;
      }

      if (c.target.bokstaver.length > 0) {
        const tLedd = targetSec.ledd[rawOrd - 1]!;
        const missing = c.target.bokstaver.filter((b) => !tLedd.bokstaver.includes(b));
        if (missing.length > 0) {
          const fid = `dangling_bokstav|${c.citingDocId}|${c.citingSection}|${c.citingLedd}|${key}|${rawOrd}|${missing.join(",")}`;
          if (!seenFaults.has(fid)) {
            seenFaults.add(fid);
            faults.push({
              id: fid,
              tier: "MASKINELT_PAVIST",
              kind: "dangling_bokstav",
              citingDocId: c.citingDocId,
              citingDocKind: c.citingDocKind,
              citingTitle: citingDoc.titleShort,
              citingSection: c.citingSection,
              citingLedd: c.citingLedd,
              literal: c.literal,
              targetDocId: c.target.targetDocId,
              targetTitle: targetDoc.titleShort,
              targetSection: c.target.section,
              targetLedd: rawOrd,
              missingBokstaver: missing,
              excerpt: c.context.slice(0, 260),
              lovdataUrl: makeLovdataUrl(),
            });
          }
        }
      }
    }
  };

  for (const dir of dirs) {
    for (const file of walkXml(dir)) {
      const xml = fs.readFileSync(file, "utf8");
      const doc = parseConsolidatedXml(xml);
      const id = doc.legacyID || doc.dokid;
      const stored = docsByLegacyId.get(id) ?? doc;
      const selfDocHref = doc.dokid ? doc.dokid.replace(/^(?:NL|SF|DEL|INS|STV)\//, "") : "";

      // Mask external <a href="lov/..."> / <a href="forskrift/..."> anchors (pointing to OTHER docs)
      // before running intra-act text extraction so "straffeprosessloven §§ 216 i og 216 m" is never misread as intra-act!
      const xmlForIntra = xml.replace(
        /<a\b[^>]*href="((?:lov|forskrift)\/[^"#]+)"[^>]*>[\s\S]*?<\/a>/gi,
        (full, href: string) => {
          const docHref = decodeURIComponent(href).split("/").slice(0, 2).join("/");
          if (selfDocHref && docHref === selfDocHref) return full;
          return " [EXT_REF] ";
        },
      );
      const intraDoc = parseConsolidatedXml(xmlForIntra);
      const intra = extractIntraActCitations(intraDoc);
      intraActCitations += intra.length;
      for (const c of intra) pushCite(c, stored);

      const cross = extractCrossDocCitationsFromXml(xml, stored, hrefToLegacyId);
      crossDocCitations += cross.length;
      for (const c of cross) pushCite(c, stored);
    }
  }

  const byKind: Record<string, number> = {};
  for (const f of faults) byKind[f.kind] = (byKind[f.kind] || 0) + 1;

  return {
    summary: {
      generatedAt: new Date().toISOString(),
      attribution: "Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
      documentsParsed: docsByLegacyId.size,
      actsCount,
      regulationsCount,
      sectionsIndexed,
      pendingFutureSections,
      intraActCitations,
      crossDocCitations,
      reverseIndexTargets: Object.keys(reverseIndex).length,
      structuralFaultsTotal: faults.length,
      structuralFaultsByKind: byKind,
    },
    faults,
    reverseIndex,
  };
}
