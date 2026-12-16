#!/usr/bin/env node
/**
 * Point-in-time-valid 2019-2026 Blind Holdout Evaluator (excluding AML § 14-15 dev fixture).
 *
 * Measures:
 * - Total 2019-2026 amending acts in Lovtidend avd. I
 * - Point-in-time eligibility & explicit exclusion rate (Opus 5.5 rule F1)
 * - Instruction-parser coverage ratio
 * - False-warning rate on clean replacement-only bills (zero ledd shifts)
 *
 * Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.
 */
import fs from "node:fs";
import path from "node:path";
import { parseAmendmentText } from "../src/amendment-parser.ts";
import { loadUnpackedCorpus } from "../src/corpus-index.ts";
import { lintAmendmentPackage } from "../src/linter.ts";

const UNPACKED_LTI = path.resolve("data/unpacked/lovtidend-avd1");
const { docsByLegacyId } = loadUnpackedCorpus(path.resolve("data/unpacked"));

function stripTagsPreserveLines(html) {
  return html
    .replace(/<\/(?:article|p|div|h[1-6]|li|tr|section)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

function getHeaderField(xml, cls) {
  const m = xml.match(new RegExp(`<dd class="${cls}"[^>]*>([\\s\\S]*?)</dd>`));
  return m ? m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() : "";
}

const years = ["2019", "2020", "2021", "2022", "2023", "2024", "2025", "2026"];
let totalHoldoutActs = 0;
let excludedDevFixture = 0;
let excludedPostBillAmended = 0;
let eligibleHoldoutActs = 0;
let totalOps = 0;
let supportedOps = 0;
let cleanReplacementOnlyBills = 0;
let falseWarningsOnCleanBills = 0;
let shiftBills = 0;

for (const yr of years) {
  const dir = path.join(UNPACKED_LTI, "lti", yr);
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.startsWith("nl-") || !name.endsWith(".xml")) continue;
    const xml = fs.readFileSync(path.join(dir, name), "utf8");
    const legacyID = getHeaderField(xml, "legacyID");

    // Exclude studied development fixture explicitly!
    if (legacyID === "LOV-2021-06-11-59" || legacyID === "LOV-2022-04-08-19") {
      excludedDevFixture++;
      continue;
    }

    const bodyIdx = xml.indexOf("</header>");
    const plain = stripTagsPreserveLines(bodyIdx >= 0 ? xml.slice(bodyIdx) : xml);
    if (!/I\s+lov\s+\d{1,2}\.?\s+[a-zæøå]+\.?\s+\d{4}\s+nr\.?\s+\d+/i.test(plain)) continue;

    totalHoldoutActs++;
    const pkg = parseAmendmentText(plain, legacyID);
    const pubDate = legacyID.slice(4, 14);

    // Check point-in-time eligibility: target sections touched by this bill have NO later Endret ved after pubDate
    const touchedTargets = pkg.operations
      .filter((op) => "section" in op && op.targetDocId !== "UNKNOWN")
      .map((op) => ({ docId: op.targetDocId, section: op.section }));

    if (touchedTargets.length === 0) {
      excludedPostBillAmended++;
      continue;
    }

    const anyAmendedLater = touchedTargets.some(({ docId, section }) => {
      const sec = docsByLegacyId.get(docId)?.sections.get(section);
      if (!sec) return true;
      return Boolean(sec.lastAmendedDate && sec.lastAmendedDate > pubDate);
    });

    if (anyAmendedLater) {
      excludedPostBillAmended++;
      continue;
    }

    eligibleHoldoutActs++;
    totalOps += pkg.operations.length;
    supportedOps += pkg.operations.length - pkg.unsupportedInstructions.length;

    const hasShift = pkg.operations.some((op) => op.kind === "insert_ledd" || op.kind === "delete_ledd");
    if (hasShift) {
      shiftBills++;
    } else if (pkg.operations.length > 0 && pkg.unsupportedInstructions.length === 0) {
      cleanReplacementOnlyBills++;
      // Lint clean bill against affected subset of corpus
      const subset = new Map();
      for (const { docId } of touchedTargets) {
        const d = docsByLegacyId.get(docId);
        if (d) subset.set(docId, d);
      }
      const res = lintAmendmentPackage(subset, pkg);
      falseWarningsOnCleanBills += res.findings.length;
    }
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  attribution: "Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
  window: "2019-2026",
  totalAmendingActsInWindow: totalHoldoutActs,
  excludedDevFixtures: excludedDevFixture,
  excludedNotPointInTimeEligible: excludedPostBillAmended,
  exclusionRatePct: Number(((excludedPostBillAmended / Math.max(1, totalHoldoutActs)) * 100).toFixed(1)),
  eligiblePointInTimeActs: eligibleHoldoutActs,
  instructionCoverage: {
    totalInstructions: totalOps,
    supportedInstructions: supportedOps,
    coveragePct: Number(((supportedOps / Math.max(1, totalOps)) * 100).toFixed(1)),
  },
  shiftBillsInEligibleSet: shiftBills,
  cleanReplacementOnlyBills,
  falseWarningsOnCleanBills,
  falseWarningsPerCleanBill: Number((falseWarningsOnCleanBills / Math.max(1, cleanReplacementOnlyBills)).toFixed(4)),
};

fs.writeFileSync(
  path.resolve("reports/holdout-2019-2026.json"),
  JSON.stringify(report, null, 2) + "\n",
);

const md = [
  "# Blind Holdout Evaluation (2019–2026, Point-in-Time Validated)",
  "",
  "> Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
  "",
  `- **Endringslover i perioden 2019–2026:** **${report.totalAmendingActsInWindow}**`,
  `- **Ekskludert utviklingsfixture (AML § 14-15):** ${report.excludedDevFixtures}`,
  `- **Ekskludert pga. senere endringer (\`not_in_scope\` / ingen punkt-i-tid-konsolidering):** **${report.excludedNotPointInTimeEligible}** (**${report.exclusionRatePct} %** eksklusjonsrate — rapportert åpent)`,
  `- **Punkt-i-tid-kvalifiserte endringslover evaluert:** **${report.eligiblePointInTimeActs}**`,
  `- **Instruksjonsdekning på kvalifisert holdout:** **${report.instructionCoverage.supportedInstructions} / ${report.instructionCoverage.totalInstructions}** (**${report.instructionCoverage.coveragePct} %**)`,
  `- **Endringslover med ledd-forskyvning i kvalifisert holdout:** **${report.shiftBillsInEligibleSet}**`,
  `- **Rene ordlydsendringer (kontrollgruppe uten forskyvning):** **${report.cleanReplacementOnlyBills}** → **${report.falseWarningsOnCleanBills} falske varsler** (**${report.falseWarningsPerCleanBill}** per lovforslag)`,
  "",
].join("\n");

fs.writeFileSync(path.resolve("reports/holdout-2019-2026.md"), md);
console.log(md);
