#!/usr/bin/env node
/**
 * Build full Norwegian reverse-citation index & deterministic structural scan report.
 * Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.
 */
import fs from "node:fs";
import path from "node:path";
import { buildIndexAndScan } from "../src/corpus-index.ts";

const t0 = Date.now();
const { summary, faults, reverseIndex } = buildIndexAndScan(path.resolve("data/unpacked"));
const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);

fs.mkdirSync(path.resolve("reports"), { recursive: true });
fs.writeFileSync(
  path.resolve("reports/structural-summary.json"),
  JSON.stringify({ ...summary, elapsedSec: Number(elapsedSec) }, null, 2) + "\n",
);
fs.writeFileSync(
  path.resolve("reports/structural-findings.json"),
  JSON.stringify({ summary, faults }, null, 2) + "\n",
);
fs.writeFileSync(
  path.resolve("reports/reverse-index.json"),
  JSON.stringify(reverseIndex),
);

const actFaults = faults.filter((f) => f.citingDocKind === "lov");
const md = [
  "# Deterministisk korpusindeks og strukturskanning (Gjeldende norsk regelverk)",
  "",
  "> Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
  "",
  `- **Kjøretid:** ${elapsedSec} s`,
  `- **Dokumenter parset:** **${summary.documentsParsed.toLocaleString("en-US")}** (${summary.actsCount} lover, ${summary.regulationsCount} sentrale forskrifter + delegasjoner/instrukser/vedtak)`,
  `- **Paragrafer indeksert:** **${summary.sectionsIndexed.toLocaleString("en-US")}** (+ ${summary.pendingFutureSections} \`futureLegalArticle\`)`,
  `- **Henvisninger indeksert:** **${(summary.intraActCitations + summary.crossDocCitations).toLocaleString("en-US")}** (${summary.intraActCitations.toLocaleString("en-US")} interne, ${summary.crossDocCitations.toLocaleString("en-US")} på tvers av lover/forskrifter)`,
  `- **Unike mål i omvendt henvisningsindeks:** **${summary.reverseIndexTargets.toLocaleString("en-US")}**`,
  `- **Maskinelle kandidater (rå, før manuell verifisering):** **${summary.structuralFaultsTotal.toLocaleString("en-US")}** (${actFaults.length} i lover)`,
  "",
  "## Rå kandidater etter type (skal verifiseres manuelt før eventuell publisering)",
  "| Type | Antall |",
  "|---|---:|",
  ...Object.entries(summary.structuralFaultsByKind)
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `| \`${k}\` | ${v.toLocaleString("en-US")} |`),
  "",
  "## Eksempler i gjeldende lover (første 20 rå kandidater for manuell stikkprøve)",
  ...actFaults.slice(0, 20).map(
    (f, i) =>
      `${i + 1}. **${f.citingTitle || f.citingDocId}** \`${f.citingSection}\` ledd ${f.citingLedd} (\`${f.kind}\`): siterer \`${f.literal}\` → \`${f.targetTitle || f.targetDocId} ${f.targetSection}\`${f.targetLedd ? ` (siterer ledd ${f.targetLedd}, har ${f.targetActualLeddCount ?? "?"} ledd)` : ""}${f.missingBokstaver ? ` [mangler bokstav: ${f.missingBokstaver.join(", ")}]` : ""}`,
  ),
  "",
].join("\n");

fs.writeFileSync(path.resolve("reports/structural-findings.md"), md);
console.log(md);
