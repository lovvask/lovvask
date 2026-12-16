import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { parseAmendmentText } from "../src/amendment-parser.ts";
import { parseConsolidatedXml } from "../src/consolidated-parser.ts";
import { lintAmendmentPackage } from "../src/linter.ts";
import { parseOrdinal, parseOrdinalList } from "../src/ordinals.ts";
import type { DocumentAst } from "../src/types.ts";

const UNPACKED_LOVER = path.resolve("data/unpacked/gjeldende-lover/nl");

test("Bilingual Norwegian ordinals (bokmål, nynorsk, riksmål)", () => {
  assert.equal(parseOrdinal("første"), 1);
  assert.equal(parseOrdinal("fyrste"), 1);
  assert.equal(parseOrdinal("annet"), 2);
  assert.equal(parseOrdinal("andre"), 2);
  assert.equal(parseOrdinal("sjuande"), 7);
  assert.equal(parseOrdinal("syvende"), 7);
  assert.equal(parseOrdinal("siste"), -1);
  assert.equal(parseOrdinal("nest siste"), -2);
  assert.deepEqual(parseOrdinalList("andre til femte"), [2, 3, 4, 5]);
  assert.deepEqual(parseOrdinalList("fjerde og femte"), [4, 5]);
});

test("Real Lovdata XML (arbeidsmiljøloven): keys by data-name (not DOM id), ignores nested list legalP, separates futureLegalArticle", (t) => {
  const xmlPath = path.join(UNPACKED_LOVER, "nl-20050617-062.xml");
  if (!fs.existsSync(xmlPath)) {
    t.skip("Run `pnpm snapshot` to download Lovdata XML fixtures");
    return;
  }
  const doc = parseConsolidatedXml(fs.readFileSync(xmlPath, "utf8"));

  assert.equal(doc.legacyID, "LOV-2005-06-17-62");
  assert.equal(doc.kind, "lov");

  // Trap check 1: nested <article class="legalP"> inside listArticle in § 1-1 must NOT inflate ledd count
  const sec11 = doc.sections.get("§1-1");
  assert.ok(sec11, "§ 1-1 must exist");
  assert.equal(sec11.ledd.length, 1, "§ 1-1 has 1 statutory ledd, not 7");
  assert.deepEqual(sec11.ledd[0]!.bokstaver, ["a", "b", "c", "d", "e", "f"]);

  // Trap check 2: DOM id="kapittel-14-paragraf-9" is actually § 13-9 — data-name must place both correctly
  const sec139 = doc.sections.get("§13-9");
  const sec149 = doc.sections.get("§14-9");
  assert.ok(sec139, "§ 13-9 must exist");
  assert.ok(sec149, "§ 14-9 must exist");
  assert.match(sec149.heading, /Midlertidig ansettelse/i);

  // § 14-15 currently has 6 ledd (after 2021 insert)
  const sec1415 = doc.sections.get("§14-15");
  assert.ok(sec1415);
  assert.equal(sec1415.ledd.length, 6);
});

test("Real Lovdata XML (skatteloven): § 5-14 has 2 ledd (startup options in annet ledd)", (t) => {
  const xmlPath = path.join(UNPACKED_LOVER, "nl-19990326-014.xml");
  if (!fs.existsSync(xmlPath)) {
    t.skip("Run `pnpm snapshot` to download Lovdata XML fixtures");
    return;
  }
  const doc = parseConsolidatedXml(fs.readFileSync(xmlPath, "utf8"));

  const sec514 = doc.sections.get("§5-14");
  assert.ok(sec514, "skatteloven § 5-14 must exist");
  assert.equal(sec514.ledd.length, 2, "skatteloven § 5-14 has 2 statutory ledd");
});

test("Nynorsk directives, letter suffixes, unsupported honesty, and forskrift reminder separation", () => {
  const draft = `
I lov 17. juni 2005 nr. 62 om arbeidsmiljø gjøres følgende endringer:

§ 10-1 andre ledd vert oppheva.

Ny § 10-1 a skal lyde:
(1) Ny bestemmelse.

§ 10-2 første punktum endres slik at «dag» erstattes med «døgn».
`;
  const pkg = parseAmendmentText(draft, "Test-nynorsk");
  assert.equal(pkg.operations.length, 3);
  assert.equal(pkg.operations[0]!.kind, "delete_ledd");
  assert.equal(pkg.operations[1]!.kind, "new_section");
  if (pkg.operations[1]!.kind === "new_section") {
    assert.equal(pkg.operations[1]!.section, "§10-1a");
  }
  assert.equal(pkg.operations[2]!.kind, "unsupported");
  assert.equal(pkg.unsupportedInstructions.length, 1);

  // Verify forskrift reminders are routed to forskriftReminders, not findings
  const forskriftDoc: DocumentAst = {
    dokid: "SF/forskrift/2020-01-01-1",
    legacyID: "FOR-2020-01-01-1",
    kind: "forskrift",
    lang: "nb",
    title: "Testforskrift",
    titleShort: "testforskrift",
    sections: new Map([
      [
        "§1",
        {
          section: "§1",
          displaySection: "§ 1",
          heading: "Test",
          ledd: [
            {
              index: 1,
              text: "Reglene i første ledd gjelder tilsvarende.",
              bokstaver: [],
              numre: [],
            },
          ],
          amendmentHistoryRefs: [],
          isRepealed: false,
        },
      ],
    ]),
    pendingSections: [],
  };

  const shiftForskrift = parseAmendmentText(
    `§ 1 nytt første ledd skal lyde:\n(1) Nytt ledd.\nNåværende første ledd blir andre ledd.`,
    "Test-forskrift-shift",
    "FOR-2020-01-01-1",
  );
  const res = lintAmendmentPackage(new Map([["FOR-2020-01-01-1", forskriftDoc]]), shiftForskrift);
  assert.equal(res.findings.length, 0);
  assert.equal(res.forskriftReminders.length, 1);
  assert.equal(res.forskriftReminders[0]!.tier, "FOLGEENDRING_I_FORSKRIFT_PAMINNELSE");
});
