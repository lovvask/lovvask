import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { parseAmendmentText } from "../src/amendment-parser.ts";
import { applyAmendmentPackage, formatLovtekniskMemo, lintAmendmentPackage } from "../src/linter.ts";
import type { DocumentAst, SectionAst } from "../src/types.ts";

const FIXTURE_DIR = path.resolve("benchmarks/dev/aml_14_15");

interface Pre2021Fixture {
  asOfDate: string;
  act: { dokid: string; legacyID: string; titleShort: string };
  sections: Record<
    string,
    {
      heading: string;
      ledd: Array<{ index: number; text: string; bokstaver?: string[] }>;
    }
  >;
}

function loadPre2021Corpus(): Map<string, DocumentAst> {
  const raw = JSON.parse(
    fs.readFileSync(path.join(FIXTURE_DIR, "pre_2021_sections.json"), "utf8"),
  ) as Pre2021Fixture;

  const sections = new Map<string, SectionAst>();
  for (const [secKey, sec] of Object.entries(raw.sections)) {
    sections.set(secKey, {
      section: secKey,
      displaySection: secKey.replace(/^§/, "§ "),
      heading: sec.heading,
      ledd: sec.ledd.map((l) => ({
        index: l.index,
        text: l.text,
        bokstaver: l.bokstaver ?? [],
        numre: [],
      })),
      amendmentHistoryRefs: [],
      isRepealed: false,
    });
  }

  const doc: DocumentAst = {
    dokid: raw.act.dokid,
    legacyID: raw.act.legacyID,
    kind: "lov",
    lang: "nb",
    title: "Lov om arbeidsmiljø, arbeidstid og stillingsvern mv. (arbeidsmiljøloven)",
    titleShort: raw.act.titleShort,
    sections,
    pendingSections: [],
  };

  return new Map([[doc.legacyID, doc]]);
}

test("AML § 14-15 (2021->2022) hero fixture: flags both shifted refs, stays silent on § 18-6, and verifies 4 boundary dates", () => {
  const baseline2021 = loadPre2021Corpus();
  const expected = JSON.parse(
    fs.readFileSync(path.join(FIXTURE_DIR, "EXPECTED.json"), "utf8"),
  );
  const amend2021Text = fs.readFileSync(
    path.join(FIXTURE_DIR, "amendment_2021_part3.txt"),
    "utf8",
  );
  const fix2022Text = fs.readFileSync(
    path.join(FIXTURE_DIR, "fix_2022.txt"),
    "utf8",
  );

  // Boundary date 1: 2021-12-31 (pre-amendment)
  const preSec1415 = baseline2021.get("LOV-2005-06-17-62")!.sections.get("§14-15")!;
  assert.equal(preSec1415.ledd.length, expected.boundaryDateStates["2021-12-31"]["§14-15_leddCount"]);

  // Boundary date 2: 2022-01-01 (LOV-2021-06-11-59 Part III enters into force)
  const pkg2021 = parseAmendmentText(amend2021Text, "LOV-2021-06-11-59 (del III)");
  assert.equal(pkg2021.unsupportedInstructions.length, 0);
  assert.equal(pkg2021.operations.length, 2);

  const lint2021 = lintAmendmentPackage(baseline2021, pkg2021);
  assert.equal(lint2021.coverage.coverageRatio, 1);
  assert.equal(lint2021.findings.length, 2, "Must detect exactly the 2 shifted refs in § 14-15");

  // Finding 1: § 14-15 ledd 4 (was ledd 3)
  assert.equal(lint2021.findings[0]!.tier, "MASKINELT_PAVIST");
  assert.equal(lint2021.findings[0]!.citingSection, "§14-15");
  assert.equal(lint2021.findings[0]!.citingLeddBefore, 3);
  assert.equal(lint2021.findings[0]!.citingLeddAfter, 4);
  assert.equal(lint2021.findings[0]!.kind, "shifted_ordinal_and_dangling_subdivision");
  assert.equal(lint2021.findings[0]!.oldTarget.ledd, 2);
  assert.equal(lint2021.findings[0]!.intendedNewTarget.ledd, 3);
  assert.deepEqual(lint2021.findings[0]!.oldTarget.bokstaver, ["c", "e", "f"]);

  // Finding 2: § 14-15 ledd 5 (was ledd 4)
  assert.equal(lint2021.findings[1]!.tier, "MASKINELT_PAVIST");
  assert.equal(lint2021.findings[1]!.citingSection, "§14-15");
  assert.equal(lint2021.findings[1]!.citingLeddBefore, 4);
  assert.equal(lint2021.findings[1]!.citingLeddAfter, 5);
  assert.equal(lint2021.findings[1]!.kind, "shifted_ordinal_and_dangling_subdivision");
  assert.equal(lint2021.findings[1]!.oldTarget.ledd, 2);
  assert.equal(lint2021.findings[1]!.intendedNewTarget.ledd, 3);
  assert.deepEqual(lint2021.findings[1]!.oldTarget.bokstaver, ["e"]);

  // Negative control: § 18-6(1) was intentionally updated -> MUST stay silent
  assert.equal(
    lint2021.findings.some((f) => f.citingSection === "§18-6"),
    false,
    "§ 18-6(1) negative control must NOT be flagged",
  );
  assert.equal(
    lint2021.suppressedByExplicitRewrite.some((s) => s.citingSection === "§18-6" && s.citingLedd === 1),
    true,
    "§ 18-6(1) must be recorded as suppressed by explicit rewrite",
  );

  // Check post-2021 state (2022-01-01 through 2022-06-30)
  const post2021 = applyAmendmentPackage(baseline2021, pkg2021).postCorpus;
  const postSec1415 = post2021.get("LOV-2005-06-17-62")!.sections.get("§14-15")!;
  const postSec186 = post2021.get("LOV-2005-06-17-62")!.sections.get("§18-6")!;
  assert.equal(postSec1415.ledd.length, 6);
  assert.match(postSec186.ledd[0]!.text, /§ 14-15 andre og sjette ledd/);

  // Boundary date 4: 2022-07-01 (LOV-2022-04-08-19 repairs § 14-15 fjerde og femte ledd)
  const pkg2022 = parseAmendmentText(fix2022Text, "LOV-2022-04-08-19");
  assert.equal(pkg2022.unsupportedInstructions.length, 0);
  const post2022 = applyAmendmentPackage(post2021, pkg2022).postCorpus;
  const repaired1415 = post2022.get("LOV-2005-06-17-62")!.sections.get("§14-15")!;
  assert.equal(repaired1415.ledd.length, 6);
  assert.match(repaired1415.ledd[3]!.text, /etter tredje ledd bokstav c, e og f/);
  assert.match(repaired1415.ledd[4]!.text, /etter tredje ledd bokstav e/);

  // Verify memo contains mandatory NLOD 2.0 attribution & disclaimer
  const memo = formatLovtekniskMemo(lint2021);
  assert.match(memo, /Norsk lisens for offentlige data \(NLOD\) tilgjengeliggjort av Lovdata/);
  assert.match(memo, /Ansvarsfraskrivelse/);
  assert.match(memo, /MASKINELT PÅVIST/);
});
