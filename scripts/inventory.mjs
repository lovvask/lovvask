#!/usr/bin/env node
/**
 * Exact mutually-exclusive corpus inventory over Lovdata public archives.
 * Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.
 */
import fs from "node:fs";
import path from "node:path";

const UNPACKED = path.resolve("data/unpacked");
const REPORTS = path.resolve("reports");
fs.mkdirSync(REPORTS, { recursive: true });

function walkXml(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkXml(p));
    else if (entry.name.endsWith(".xml")) out.push(p);
  }
  return out.sort();
}

function getField(xml, cls) {
  const m = xml.match(new RegExp(`<dd class="${cls}"[^>]*>([\\s\\S]*?)</dd>`));
  if (!m) return null;
  return m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function inspectCorpus(dir, label) {
  const files = walkXml(dir);
  const byLegacyPrefix = {};
  const byDokidPrefix = {};
  const byLang = {};
  let pre2001Count = 0;
  let pre2001Bytes = 0;
  let post2001Count = 0;
  let post2001Bytes = 0;
  let totalBytes = 0;
  let legalArticleCount = 0;
  let chapterSectionCount = 0;
  let domIdMismatchCount = 0;
  let directLegalPCount = 0;
  let totalLegalPCount = 0;
  let numberedLegalPCount = 0;
  let leddfortsettelseCount = 0;
  let futureLegalArticleCount = 0;
  let endresVedCount = 0;
  let headerInkurieCount = 0;
  let bodyInkurieCount = 0;

  for (const file of files) {
    const xml = fs.readFileSync(file, "utf8");
    const bytes = Buffer.byteLength(xml, "utf8");
    totalBytes += bytes;

    const legacyID = getField(xml, "legacyID") || "UNKNOWN";
    const dokid = getField(xml, "dokid") || "UNKNOWN";
    const langM = xml.match(/<html[^>]*lang="([^"]+)"/);
    const lang = langM ? langM[1] : "unknown";

    const legacyPrefix = legacyID.split("-")[0] || "UNKNOWN";
    const dokidPrefix = dokid.split("/").slice(0, 2).join("/") || "UNKNOWN";

    byLegacyPrefix[legacyPrefix] = (byLegacyPrefix[legacyPrefix] || 0) + 1;
    byDokidPrefix[dokidPrefix] = (byDokidPrefix[dokidPrefix] || 0) + 1;
    byLang[lang] = (byLang[lang] || 0) + 1;

    // Extract enactment year from legacyID (e.g. LOV-2005-06-17-62 or FOR-2013-...)
    const yearM = legacyID.match(/-(\d{4})-/);
    const year = yearM ? Number(yearM[1]) : 0;
    if (year > 0 && year < 2001) {
      pre2001Count++;
      pre2001Bytes += bytes;
    } else {
      post2001Count++;
      post2001Bytes += bytes;
    }

    // Count legalArticle & check DOM id vs data-name mismatch for chapter-numbered sections (§ K-P)
    for (const m of xml.matchAll(/<article\b([^>]*)class="([^"]*)"([^>]*)>/g)) {
      const attrs = m[1] + " " + m[3];
      const cls = m[2];
      const classes = cls.split(/\s+/);
      if (classes.includes("futureLegalArticle")) {
        futureLegalArticleCount++;
      } else if (classes.includes("legalArticle")) {
        legalArticleCount++;
        const idM = attrs.match(/\bid="([^"]+)"/);
        const nameM = attrs.match(/\bdata-name="([^"]+)"/);
        if (idM && nameM) {
          const dn = nameM[1].replace(/\s+/g, "");
          const secM = dn.match(/^§(\d+)-(\d+)$/);
          const idSecM = idM[1].match(/^kapittel-(\d+)-paragraf-(\d+)$/);
          if (secM && idSecM) {
            chapterSectionCount++;
            if (secM[1] !== idSecM[1] || secM[2] !== idSecM[2]) {
              domIdMismatchCount++;
            }
          }
        }
      }
      if (classes.includes("legalP")) {
        totalLegalPCount++;
        const idM = attrs.match(/\bid="([^"]+)"/);
        if (idM && !idM[1].includes("-punkt-")) directLegalPCount++;
      }
      if (classes.includes("numberedLegalP")) numberedLegalPCount++;
      if (classes.includes("leddfortsettelse")) leddfortsettelseCount++;
    }

    const endresMatches = xml.match(/Endres ved\b/gi);
    if (endresMatches) endresVedCount += endresMatches.length;

    const lastUpdated = getField(xml, "lastupdated") || "";
    if (/inkurie/i.test(lastUpdated)) headerInkurieCount++;

    const bodyIdx = xml.indexOf("</header>");
    const body = bodyIdx >= 0 ? xml.slice(bodyIdx) : xml;
    const inkMatches = body.match(/inkurie/gi);
    if (inkMatches) bodyInkurieCount += inkMatches.length;
  }

  return {
    label,
    totalFiles: files.length,
    totalBytes,
    byLegacyPrefix,
    byDokidPrefix,
    byLang,
    enactmentSplit: {
      pre2001Count,
      pre2001Bytes,
      pre2001BytePct: Number(((pre2001Bytes / totalBytes) * 100).toFixed(1)),
      post2001Count,
      post2001Bytes,
    },
    markup: {
      legalArticleCount,
      chapterSectionCount,
      domIdMismatchCount,
      totalLegalPCount,
      directLegalPCount,
      nestedListLegalPCount: totalLegalPCount - directLegalPCount,
      numberedLegalPCount,
      leddfortsettelseCount,
      futureLegalArticleCount,
      endresVedCount,
      headerInkurieCount,
      bodyInkurieOccurrences: bodyInkurieCount,
    },
  };
}

const lover = inspectCorpus(path.join(UNPACKED, "gjeldende-lover"), "gjeldende-lover");
const forskrifter = inspectCorpus(path.join(UNPACKED, "gjeldende-sentrale-forskrifter"), "gjeldende-sentrale-forskrifter");

const report = {
  generatedAt: new Date().toISOString(),
  attribution: "Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
  corpora: { lover, forskrifter },
};

fs.writeFileSync(path.join(REPORTS, "corpus-inventory.json"), JSON.stringify(report, null, 2) + "\n");

function fmtMap(obj) {
  return Object.entries(obj)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `| \`${k}\` | ${v.toLocaleString("en-US")} |`)
    .join("\n");
}

const md = [
  "# Exact Programmatic Corpus Inventory (Lovdata Public Data)",
  "",
  "> Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
  "",
  `Generated: \`${report.generatedAt}\``,
  "",
  "## 1. `gjeldende-lover.tar.bz2`",
  `- **Total XML files:** **${lover.totalFiles.toLocaleString("en-US")}** (${(lover.totalBytes / 1e6).toFixed(1)} MB)`,
  `- **Pre-2001 enacted:** ${lover.enactmentSplit.pre2001Count} acts (${lover.enactmentSplit.pre2001BytePct}% of bytes); **2001+ enacted:** ${lover.enactmentSplit.post2001Count} acts`,
  "",
  "### Mutually Exclusive Breakdown by `dokid` Prefix",
  "| Prefix | Files |",
  "|---|---:|",
  fmtMap(lover.byDokidPrefix),
  "",
  "### Mutually Exclusive Breakdown by `legacyID` Prefix",
  "| Prefix | Files |",
  "|---|---:|",
  fmtMap(lover.byLegacyPrefix),
  "",
  "### Verified XML Markup Counts (`gjeldende-lover`)",
  `- \`legalArticle\`: ${lover.markup.legalArticleCount.toLocaleString("en-US")} (chapter-numbered: ${lover.markup.chapterSectionCount.toLocaleString("en-US")}, **DOM \`id\` mismatches: ${lover.markup.domIdMismatchCount.toLocaleString("en-US")}**)`,
  `- \`legalP\` total: ${lover.markup.totalLegalPCount.toLocaleString("en-US")} (direct: ${lover.markup.directLegalPCount.toLocaleString("en-US")}, nested inside list items: ${lover.markup.nestedListLegalPCount.toLocaleString("en-US")})`,
  `- \`numberedLegalP\`: ${lover.markup.numberedLegalPCount.toLocaleString("en-US")}`,
  `- \`leddfortsettelse\`: ${lover.markup.leddfortsettelseCount.toLocaleString("en-US")}`,
  `- \`futureLegalArticle\`: ${lover.markup.futureLegalArticleCount.toLocaleString("en-US")}`,
  `- \`Endres ved\` markers: ${lover.markup.endresVedCount.toLocaleString("en-US")}`,
  `- Header \`inkurie\` notes: ${lover.markup.headerInkurieCount}; body \`inkurie\` mentions: ${lover.markup.bodyInkurieOccurrences}`,
  "",
  "## 2. `gjeldende-sentrale-forskrifter.tar.bz2`",
  `- **Total XML files:** **${forskrifter.totalFiles.toLocaleString("en-US")}** (${(forskrifter.totalBytes / 1e6).toFixed(1)} MB)`,
  `- **Pre-2001 enacted:** ${forskrifter.enactmentSplit.pre2001Count} files (${forskrifter.enactmentSplit.pre2001BytePct}% of bytes); **2001+ enacted:** ${forskrifter.enactmentSplit.post2001Count} files`,
  "",
  "### Mutually Exclusive Breakdown by `dokid` Prefix (Sums Exactly to Total)",
  "| Prefix | Files |",
  "|---|---:|",
  fmtMap(forskrifter.byDokidPrefix),
  "",
  "### Mutually Exclusive Breakdown by `legacyID` Prefix (Sums Exactly to Total)",
  "| Prefix | Files |",
  "|---|---:|",
  fmtMap(forskrifter.byLegacyPrefix),
  "",
  "### Verified XML Markup Counts (`gjeldende-sentrale-forskrifter`)",
  `- \`legalArticle\`: ${forskrifter.markup.legalArticleCount.toLocaleString("en-US")} (chapter-numbered: ${forskrifter.markup.chapterSectionCount.toLocaleString("en-US")}, **DOM \`id\` mismatches: ${forskrifter.markup.domIdMismatchCount.toLocaleString("en-US")}**)`,
  `- \`legalP\` total: ${forskrifter.markup.totalLegalPCount.toLocaleString("en-US")} (direct: ${forskrifter.markup.directLegalPCount.toLocaleString("en-US")}, nested inside list items: ${forskrifter.markup.nestedListLegalPCount.toLocaleString("en-US")})`,
  `- \`numberedLegalP\`: ${forskrifter.markup.numberedLegalPCount.toLocaleString("en-US")}`,
  `- \`leddfortsettelse\`: ${forskrifter.markup.leddfortsettelseCount.toLocaleString("en-US")}`,
  `- \`futureLegalArticle\`: ${forskrifter.markup.futureLegalArticleCount.toLocaleString("en-US")}`,
  `- \`Endres ved\` markers: ${forskrifter.markup.endresVedCount.toLocaleString("en-US")}`,
  `- Header \`inkurie\` notes: ${forskrifter.markup.headerInkurieCount}; body \`inkurie\` mentions: ${forskrifter.markup.bodyInkurieOccurrences}`,
  "",
].join("\n");

fs.writeFileSync(path.join(REPORTS, "corpus-inventory.md"), md);
console.log(md);
