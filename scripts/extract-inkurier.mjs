#!/usr/bin/env node
/**
 * Clean extractor & empirical classifier for Lovdata `Inkurie` footnotes and editorial notes.
 * Deduplicates by exact footnote/element span and classifies into legal defect classes.
 *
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

function stripTags(s) {
  return s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function getField(xml, cls) {
  const m = xml.match(new RegExp(`<dd class="${cls}"[^>]*>([\\s\\S]*?)</dd>`));
  return m ? stripTags(m[1]) : null;
}

function classify(note) {
  const t = note.toLowerCase();
  if (/(kunne ikke innarbeides|ikke innarbeidet|falt ut|falle ut|utelatt|overskrevet|ved en inkurie opphevet|ved ein inkurie.*opphev|opphevet ved en inkurie|tilføyelsen.*satt i kraft|dobbel|oppheva ved ein feil|opphevet ved en feil|tatt inn igjen)/.test(t)) {
    return "lost_update_or_commencement_collision";
  }
  if (/(er opphevet|er oppheva|opphevet[.,]|oppheva[.,]|opph\. ved|heter nå|heiter no|nå lov |no lov |se nå |sjå no )/.test(t)) {
    return "ref_to_repealed_or_renamed_act";
  }
  if (/(er lagt ned|nedlagt|erstattet av|endret navn|skiftet navn|nå departement|nå direktorat|nå tilsyn)/.test(t)) {
    return "stale_institution_name";
  }
  if (/(ledd|punktum|bokstav|nr\.|nummer|§|paragraf|kapittel|del\b|lov nr)/.test(t)) {
    return "wrong_ref_or_ordinal_shift";
  }
  if (/(komma|marg|skrivefeil|trykkfeil|skal vel være|skal være|skulle vært|mangler|feil ord|ordet)/.test(t)) {
    return "wording_typo_or_punctuation";
  }
  return "other";
}

function extractCorpus(dir, corpusName) {
  const footnotes = [];
  const otherMentions = [];
  const headerNotes = [];

  for (const file of walkXml(dir)) {
    const xml = fs.readFileSync(file, "utf8");
    if (!/inkurie/i.test(xml)) continue;

    const dokid = getField(xml, "dokid") || path.basename(file);
    const legacyID = getField(xml, "legacyID") || "";
    const titleShort = getField(xml, "titleShort") || getField(xml, "title") || "";
    const lastUpdated = getField(xml, "lastupdated") || "";

    if (/inkurie/i.test(lastUpdated)) {
      headerNotes.push({ corpus: corpusName, dokid, legacyID, titleShort, note: lastUpdated });
    }

    const bodyIdx = xml.indexOf("</header>");
    const body = bodyIdx >= 0 ? xml.slice(bodyIdx) : xml;

    // 1. Extract exact <article class="footnote" ...>...</article> elements mentioning inkurie
    const coveredRanges = [];
    for (const m of body.matchAll(/<article\b[^>]*class="[^"]*footnote[^"]*"[^>]*>([\s\S]*?)<\/article>/gi)) {
      if (!/inkurie/i.test(m[1])) continue;
      const idx = m.index;
      coveredRanges.push([idx, idx + m[0].length]);
      const before = body.slice(Math.max(0, idx - 30000), idx);
      const arts = [...before.matchAll(/<article[^>]*class="[^"]*legalArticle[^"]*"[^>]*data-name="([^"]+)"/g)];
      const section = arts.length ? arts[arts.length - 1][1] : "(document-level)";
      const text = stripTags(m[1]);
      footnotes.push({
        corpus: corpusName,
        kind: "footnote",
        dokid,
        legacyID,
        titleShort,
        section,
        note: text,
        category: classify(text),
      });
    }

    // 2. Catch any non-footnote body mentions (e.g. inside changesToParent / editorial notes)
    for (const m of body.matchAll(/inkurie/gi)) {
      const idx = m.index;
      if (coveredRanges.some(([s, e]) => idx >= s && idx <= e)) continue;
      const before = body.slice(Math.max(0, idx - 30000), idx);
      const arts = [...before.matchAll(/<article[^>]*class="[^"]*legalArticle[^"]*"[^>]*data-name="([^"]+)"/g)];
      const section = arts.length ? arts[arts.length - 1][1] : "(document-level)";
      const snippet = stripTags(body.slice(Math.max(0, idx - 180), Math.min(body.length, idx + 280)));
      otherMentions.push({
        corpus: corpusName,
        kind: "inline_or_history_note",
        dokid,
        legacyID,
        titleShort,
        section,
        note: snippet,
        category: classify(snippet),
      });
    }
  }
  return { footnotes, otherMentions, headerNotes };
}

const l = extractCorpus(path.join(UNPACKED, "gjeldende-lover"), "lover");
const f = extractCorpus(path.join(UNPACKED, "gjeldende-sentrale-forskrifter"), "forskrifter");

const allFootnotes = [...l.footnotes, ...f.footnotes];
const allOther = [...l.otherMentions, ...f.otherMentions];
const allHeader = [...l.headerNotes, ...f.headerNotes];
const allBody = [...allFootnotes, ...allOther];

const byCat = {};
for (const r of allBody) byCat[r.category] = (byCat[r.category] || 0) + 1;

const out = {
  generatedAt: new Date().toISOString(),
  attribution: "Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
  summary: {
    headerNotes: allHeader.length,
    distinctFootnotesLover: l.footnotes.length,
    distinctFootnotesForskrifter: f.footnotes.length,
    otherBodyNotesLover: l.otherMentions.length,
    otherBodyNotesForskrifter: f.otherMentions.length,
    totalBodyItems: allBody.length,
    byCategory: byCat,
  },
  headerNotes: allHeader,
  bodyItems: allBody,
};

fs.writeFileSync(path.join(REPORTS, "inkurier.json"), JSON.stringify(out, null, 2) + "\n");

const byCatLines = Object.entries(byCat)
  .sort((a, b) => b[1] - a[1])
  .map(([k, v]) => `| \`${k}\` | ${v} | ${((v / allBody.length) * 100).toFixed(1)}% |`);

const examplesByCat = Object.keys(byCat)
  .sort((a, b) => byCat[b] - byCat[a])
  .map((cat) => {
    const items = allBody.filter((x) => x.category === cat).slice(0, 5);
    return [
      `### \`${cat}\` (${byCat[cat]})`,
      ...items.map((r) => `- **${r.titleShort || r.dokid}** \`${r.section}\` (${r.kind}): ${r.note}`),
      "",
    ].join("\n");
  });

const md = [
  "# Empirical Classification of All Lovdata `Inkurie` Notes",
  "",
  "> Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
  "",
  `- **Distinct \`<article class="footnote">\` inkurie notes:** **${allFootnotes.length}** (${l.footnotes.length} in *lover*, ${f.footnotes.length} in *forskrifter*)`,
  `- **Inline / change-history inkurie notes:** **${allOther.length}** (${l.otherMentions.length} in *lover*, ${f.otherMentions.length} in *forskrifter*)`,
  `- **Total distinct body inkurie items:** **${allBody.length}**`,
  `- **Header \`lastupdated\` notes:** **${allHeader.length}**`,
  "",
  "## Empirical Defect-Class Distribution",
  "| Defect Class | Count | Share |",
  "|---|---:|---:|",
  ...byCatLines,
  "",
  "## Representative Examples by Class",
  "",
  ...examplesByCat,
].join("\n");

fs.writeFileSync(path.join(REPORTS, "inkurier-report.md"), md);
console.log(md);
