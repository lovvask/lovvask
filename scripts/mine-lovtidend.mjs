#!/usr/bin/env node
/**
 * Mode A Norsk Lovtidend 2001-2026 Shift-Event Miner.
 *
 * Scans all amending acts (`lti/YYYY/nl-*.xml`) and commencement resolutions (`lti/YYYY/sf-*.xml`)
 * across `lovtidend-avd1-2001-2025.tar.bz2` and `lovtidend-avd1-2026.tar.bz2`:
 * - Splits multi-act kunngjøringer by roman-numbered parts and target act headers
 * - Extracts explicit ledd-insertion/deletion/renumbering directives (works for pre-2001 acts too!)
 * - Links commencement resolutions (`FOR-*`) where deterministically resolvable
 * - Publishes explicit replay-coverage denominators (`replayed_deterministically`,
 *   `unsupported_instruction`, `unresolved_commencement`)
 * - Cross-checks against today's live reverse-citation index with the strict `Endret ved`
 *   provenance guard (only flags citing provisions whose lastAmendedDate predates the shift's
 *   commencement; marks ambiguous cases `UTENFOR_MASKINELL_DEKNING`).
 *
 * Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseAmendmentText } from "../src/amendment-parser.ts";
import { loadUnpackedCorpus } from "../src/corpus-index.ts";

const UNPACKED_LTI = path.resolve("data/unpacked/lovtidend-avd1");
const RAW_2001_2025 = path.resolve("data/raw/lovtidend-avd1-2001-2025.tar.bz2");
const RAW_2026 = path.resolve("data/raw/lovtidend-avd1-2026.tar.bz2");

if (!fs.existsSync(UNPACKED_LTI)) {
  console.log("Unpacking Norsk Lovtidend avd. I (2001-2026) once to data/unpacked/lovtidend-avd1...");
  fs.mkdirSync(UNPACKED_LTI, { recursive: true });
  execFileSync("tar", ["-xjf", RAW_2001_2025, "-C", UNPACKED_LTI]);
  execFileSync("tar", ["-xjf", RAW_2026, "-C", UNPACKED_LTI]);
}

function walkXml(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkXml(p));
    else if (entry.name.endsWith(".xml")) out.push(p);
  }
  return out.sort();
}

function stripTagsPreserveLines(html) {
  return html
    .replace(/<\/(?:article|p|div|h[1-6]|li|tr|section)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function getHeaderField(xml, cls) {
  const m = xml.match(new RegExp(`<dd class="${cls}"[^>]*>([\\s\\S]*?)</dd>`));
  return m ? m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : "";
}

const t0 = Date.now();
const allLtiFiles = walkXml(UNPACKED_LTI);
const actFiles = allLtiFiles.filter((f) => path.basename(f).startsWith("nl-"));
const decreeFiles = allLtiFiles.filter((f) => path.basename(f).startsWith("sf-"));

// Index commencement decrees referencing LOV-YYYY-MM-DD-N -> commencement date
const commencementByAct = new Map();
const MONTHS = {
  januar: "01", "jan.": "01", februar: "02", "feb.": "02", mars: "03", april: "04", "apr.": "04",
  mai: "05", juni: "06", juli: "07", august: "08", "aug.": "08", september: "09", "sept.": "09",
  oktober: "10", "okt.": "10", november: "11", "nov.": "11", desember: "12", "des.": "12",
};
function parseNoDate(d, m, y) {
  const mm = MONTHS[m.toLowerCase()];
  if (!mm) return null;
  return `${y}-${mm}-${String(d).padStart(2, "0")}`;
}

for (const f of decreeFiles) {
  const xml = fs.readFileSync(f, "utf8");
  const title = getHeaderField(xml, "title");
  if (!/ikraftsett/i.test(title)) continue;
  const legacyID = getHeaderField(xml, "legacyID");
  const dateInForce = getHeaderField(xml, "dateInForce");
  const mAct = title.match(/\blov\s+(\d{1,2})\.?\s+([a-zæøå]+\.?)\s+(\d{4})\s+nr\.?\s+(\d+)/i);
  if (!mAct) continue;
  const actDate = parseNoDate(mAct[1], mAct[2], mAct[3]);
  if (!actDate) continue;
  const actId = `LOV-${actDate}-${mAct[4]}`;
  if (dateInForce && /^\d{4}-\d{2}-\d{2}$/.test(dateInForce)) {
    const existing = commencementByAct.get(actId) || [];
    existing.push({ decreeId: legacyID, dateInForce });
    commencementByAct.set(actId, existing);
  }
}

let amendingActsCount = 0;
let totalInstructions = 0;
let supportedInstructions = 0;
let unsupportedInstructions = 0;
let resolvedCommencementShifts = 0;
let unresolvedCommencementShifts = 0;
const shiftEvents = [];
const shiftsByYear = {};

for (const f of actFiles) {
  const xml = fs.readFileSync(f, "utf8");
  const title = getHeaderField(xml, "title");
  const legacyID = getHeaderField(xml, "legacyID");
  const dateInForceHeader = getHeaderField(xml, "dateInForce");
  const pubDate = getHeaderField(xml, "dateOfPublication") || legacyID.slice(4, 14);

  const bodyIdx = xml.indexOf("</header>");
  const bodyHtml = bodyIdx >= 0 ? xml.slice(bodyIdx) : xml;
  const plain = stripTagsPreserveLines(bodyHtml);

  // Check if this act amends other acts
  if (!/I\s+lov\s+\d{1,2}\.?\s+[a-zæøå]+\.?\s+\d{4}\s+nr\.?\s+\d+/i.test(plain)) continue;
  amendingActsCount++;

  const pkg = parseAmendmentText(plain, legacyID);
  totalInstructions += pkg.operations.length;
  unsupportedInstructions += pkg.unsupportedInstructions.length;
  supportedInstructions += pkg.operations.length - pkg.unsupportedInstructions.length;

  // Determine commencement date
  let inForceDate = /^\d{4}-\d{2}-\d{2}$/.test(dateInForceHeader) ? dateInForceHeader : null;
  let commencementSource = inForceDate ? "act_header" : null;
  if (!inForceDate) {
    const decs = commencementByAct.get(legacyID);
    if (decs && decs.length === 1) {
      inForceDate = decs[0].dateInForce;
      commencementSource = decs[0].decreeId;
    }
  }

  for (const op of pkg.operations) {
    if (op.kind !== "insert_ledd" && op.kind !== "delete_ledd") continue;
    if (op.targetDocId === "UNKNOWN") continue;

    if (inForceDate) resolvedCommencementShifts++;
    else unresolvedCommencementShifts++;

    const yr = (inForceDate || pubDate).slice(0, 4);
    shiftsByYear[yr] = (shiftsByYear[yr] || 0) + 1;

    shiftEvents.push({
      amendingActId: legacyID,
      amendingActTitle: title,
      publishedDate: pubDate,
      inForceDate: inForceDate || "ukjent",
      commencementSource: commencementSource || "unresolved",
      targetDocId: op.targetDocId,
      section: op.section,
      opKind: op.kind,
      position: op.kind === "insert_ledd" ? op.insertAt : op.deleteAt,
      hasExplicitShiftClause: Boolean(op.explicitShift),
      rawInstruction: op.rawInstruction.slice(0, 260),
    });
  }
}

// Cross-check shiftEvents against live reverse-citation index with Opus 5.5 Endret-ved provenance guard!
const { docsByLegacyId } = loadUnpackedCorpus(path.resolve("data/unpacked"));
const reverseIndex = JSON.parse(fs.readFileSync(path.resolve("reports/reverse-index.json"), "utf8"));

const potentiallyStaleLiveRefs = [];
const seenStale = new Set();
let guardedAmbiguous = 0;

for (const ev of shiftEvents) {
  if (ev.inForceDate === "ukjent") continue;
  const key = `${ev.targetDocId}|${ev.section}`;
  const citers = reverseIndex[key];
  if (!citers || citers.length === 0) continue;

  const cutoffDate = ev.publishedDate < ev.inForceDate ? ev.publishedDate : ev.inForceDate;

  for (const c of citers) {
    // Only check citing provisions referencing a ledd at or after the shift position
    const affectedOrds = c.tLedd.filter((n) => n >= ev.position);
    if (affectedOrds.length === 0) continue;

    const citingDoc = docsByLegacyId.get(c.cDoc);
    const citingSec = citingDoc?.sections.get(c.cSec);
    if (!citingDoc || !citingSec) continue;

    // Skip if citing section explicitly lists this exact amendingActId in its amendment history!
    const actHref = "lov/" + ev.amendingActId.slice(4).replace(/-0(\d)$/, "-$1");
    if (citingSec.amendmentHistoryRefs.some((h) => h === actHref || h.endsWith(ev.amendingActId.slice(4)))) {
      continue;
    }

    // Provenance guard: citing section's lastAmendedDate MUST strictly predate BOTH enactment and commencement
    const lastTouch = citingSec.lastAmendedDate || citingDoc.dateInForce;
    if (!lastTouch) {
      guardedAmbiguous++;
      continue;
    }
    if (lastTouch >= cutoffDate) {
      continue;
    }

    const dedupKey = `${ev.amendingActId}|${c.cDoc}|${c.cSec}|${c.cLedd}|${ev.targetDocId}|${ev.section}|${affectedOrds.join(",")}`;
    if (seenStale.has(dedupKey)) continue;
    seenStale.add(dedupKey);

    potentiallyStaleLiveRefs.push({
      amendingActId: ev.amendingActId,
      shiftInForceDate: ev.inForceDate,
      shiftOp: `${ev.opKind} at ledd ${ev.position}`,
      targetDocId: ev.targetDocId,
      targetTitle: docsByLegacyId.get(ev.targetDocId)?.titleShort || ev.targetDocId,
      targetSection: ev.section,
      citingDocId: c.cDoc,
      citingDocKind: c.cKind,
      citingTitle: citingDoc.titleShort,
      citingSection: c.cSec,
      citingLedd: c.cLedd,
      citingLastAmended: lastTouch,
      literalCitation: c.lit,
      affectedOrdinals: affectedOrds,
    });
  }
}

const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
const coverageRatio = totalInstructions === 0 ? 0 : Number((supportedInstructions / totalInstructions).toFixed(4));

const summary = {
  generatedAt: new Date().toISOString(),
  elapsedSec: Number(elapsedSec),
  attribution: "Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
  lovtidendFilesScanned: allLtiFiles.length,
  actPromulgationsScanned: actFiles.length,
  amendingActsDetected: amendingActsCount,
  commencementDecreesIndexed: commencementByAct.size,
  coverageDenominator: {
    totalInstructionsParsed: totalInstructions,
    replayedDeterministically: supportedInstructions,
    unsupportedInstruction: unsupportedInstructions,
    deterministicCoveragePct: Number((coverageRatio * 100).toFixed(1)),
  },
  shiftEventsTotal: shiftEvents.length,
  resolvedCommencementShifts,
  unresolvedCommencementShifts,
  shiftsByYear,
  liveStaleCandidatesTotal: potentiallyStaleLiveRefs.length,
  liveStaleCandidatesInActs: potentiallyStaleLiveRefs.filter((x) => x.citingDocKind === "lov").length,
  liveStaleCandidatesInForskrifter: potentiallyStaleLiveRefs.filter((x) => x.citingDocKind === "forskrift").length,
  guardedAmbiguousExcluded: guardedAmbiguous,
};

fs.writeFileSync(
  path.resolve("reports/lovtidend-shift-ledger.json"),
  JSON.stringify({ summary, shiftEvents, potentiallyStaleLiveRefs }, null, 2) + "\n",
);

const actStale = potentiallyStaleLiveRefs.filter((x) => x.citingDocKind === "lov");
const md = [
  "# Mode A: *Norsk Lovtidend* 2001–2026 Ledd-forskyvningslogg",
  "",
  "> Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
  "",
  `- **Kjøretid:** ${elapsedSec} s`,
  `- **Lovtidend-filer skannet (avd. I, 2001–2026):** **${summary.lovtidendFilesScanned.toLocaleString("en-US")}** (${summary.actPromulgationsScanned.toLocaleString("en-US")} lover, ${summary.amendingActsDetected.toLocaleString("en-US")} endringslover)`,
  `- **Ikrafttredelsesresolusjoner indeksert:** **${summary.commencementDecreesIndexed.toLocaleString("en-US")}**`,
  "",
  "## Eksplisitt dekningsnevner (Coverage Denominator)",
  `- Totalt antall instruksjoner funnet: **${totalInstructions.toLocaleString("en-US")}**`,
  `- \`replayed_deterministically\` (støttet lukket grammatikk): **${supportedInstructions.toLocaleString("en-US")}** (**${summary.coverageDenominator.deterministicCoveragePct} %**)`,
  `- \`unsupported_instruction\` (\`UTENFOR MASKINELL DEKNING\`): **${unsupportedInstructions.toLocaleString("en-US")}**`,
  "",
  "## Funn av historiske ledd-forskyvninger (2001–2026)",
  `- **Totalt antall identifiserte ledd-innsettinger/-opphevelser:** **${shiftEvents.length.toLocaleString("en-US")}**`,
  `- Med deterministisk løst ikrafttredelsesdato: **${resolvedCommencementShifts.toLocaleString("en-US")}**`,
  `- Med \`unresolved_commencement\` (ukjent / delt ikrafttredelse): **${unresolvedCommencementShifts.toLocaleString("en-US")}**`,
  `- **Kandidater i gjeldende rett der siterende paragraf ikke er endret etter forskyvningen:** **${potentiallyStaleLiveRefs.length}** (**${summary.liveStaleCandidatesInActs}** i lover, **${summary.liveStaleCandidatesInForskrifter}** i forskrifter; ${guardedAmbiguous} ekskludert pga. ukjent historikk)`,
  "",
  "## Topp 20 kandidater i gjeldende lover (til manuell juristkontroll)",
  ...actStale.slice(0, 20).map(
    (r, i) =>
      `${i + 1}. **${r.citingTitle}** \`${r.citingSection}\` ledd ${r.citingLedd} (sist endret \`${r.citingLastAmended}\`) siterer \`${r.literalCitation}\` i **${r.targetTitle}** \`${r.targetSection}\` — som ble forskjøvet av \`${r.amendingActId}\` (\`${r.shiftOp}\`, ikr. \`${r.shiftInForceDate}\`).`,
  ),
  "",
].join("\n");

fs.writeFileSync(path.resolve("reports/lovtidend-shift-ledger.md"), md);
console.log(md);
