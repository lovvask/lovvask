#!/usr/bin/env node
/**
 * Lovvask Offline CLI (`npx lovvask lint <file>`).
 *
 * Runs 100% locally against a versioned local Lovdata corpus — zero network calls.
 * Supports: .docx (with strict Tracked Changes guard), .html/.htm (regjeringen.no), .txt, .md, and .pdf (via pdftotext).
 *
 * Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseAmendmentText } from "./amendment-parser.ts";
import { loadUnpackedCorpus } from "./corpus-index.ts";
import { extractDocxText } from "./docx.ts";
import { extractRegjeringenHtmlText } from "./html-intake.ts";
import { formatLovtekniskMemo, lintAmendmentPackage } from "./linter.ts";

function usage(): never {
  console.error(
    [
      "Bruk: lovvask lint <fil.(docx|html|txt|md|pdf)> [--corpus <dir>] [--json] [--revision=accept|reject] [--target <LOV-YYYY-MM-DD-N>]",
      "",
      "Kjører 100 % lokalt uten nettverkstrafikk.",
      "Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
    ].join("\n"),
  );
  process.exit(2);
}

const args = process.argv.slice(2);
if (args[0] !== "lint" || !args[1]) usage();

const inputPath = path.resolve(args[1]);
let corpusRoot = path.resolve("data/unpacked");
let asJson = false;
let revision: "accept" | "reject" | undefined;
let defaultTarget = "UNKNOWN";

for (let i = 2; i < args.length; i++) {
  const a = args[i]!;
  if (a === "--json") asJson = true;
  else if (a === "--corpus" && args[i + 1]) corpusRoot = path.resolve(args[++i]!);
  else if (a === "--target" && args[i + 1]) defaultTarget = args[++i]!;
  else if (a === "--revision=accept") revision = "accept";
  else if (a === "--revision=reject") revision = "reject";
  else usage();
}

if (!fs.existsSync(inputPath)) {
  console.error(`Finner ikke filen: ${inputPath}`);
  process.exit(1);
}

const ext = path.extname(inputPath).toLowerCase();
let draftText = "";

if (ext === ".docx") {
  const res = extractDocxText(fs.readFileSync(inputPath), { allowRevision: revision });
  if (!res.ok) {
    console.error(`FEIL (${res.reason}): ${res.message}`);
    process.exit(3);
  }
  draftText = res.text;
} else if (ext === ".html" || ext === ".htm") {
  draftText = extractRegjeringenHtmlText(fs.readFileSync(inputPath, "utf8"));
} else if (ext === ".pdf") {
  try {
    draftText = execFileSync("pdftotext", ["-layout", inputPath, "-"], {
      encoding: "utf8",
    });
  } catch {
    console.error(
      "FEIL: PDF-ekstraksjon i CLI krever `pdftotext` (poppler). Konverter til .docx/.txt eller installer poppler.",
    );
    process.exit(1);
  }
} else {
  draftText = fs.readFileSync(inputPath, "utf8");
}

const { docsByLegacyId } = loadUnpackedCorpus(corpusRoot);
const pkg = parseAmendmentText(draftText, path.basename(inputPath), defaultTarget);
const result = lintAmendmentPackage(docsByLegacyId, pkg);

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(formatLovtekniskMemo(result));
}
