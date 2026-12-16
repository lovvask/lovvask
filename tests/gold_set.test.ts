import assert from "node:assert/strict";
import test from "node:test";
import { parseAmendmentText } from "../src/amendment-parser.ts";
import { extractIntraActCitations } from "../src/consolidated-parser.ts";
import { lintAmendmentPackage } from "../src/linter.ts";
import type { DocumentAst } from "../src/types.ts";

function makeDoc(
  legacyID: string,
  kind: DocumentAst["kind"],
  sections: Array<{ sec: string; ledd: Array<{ text: string; bokstaver?: string[] }> }>,
): DocumentAst {
  return {
    dokid: `${kind === "lov" ? "NL/lov" : "SF/forskrift"}/${legacyID.slice(4)}`,
    legacyID,
    kind,
    lang: "nb",
    title: legacyID,
    titleShort: legacyID,
    sections: new Map(
      sections.map((s) => [
        s.sec,
        {
          section: s.sec,
          displaySection: s.sec.replace(/^§/, "§ "),
          heading: "",
          ledd: s.ledd.map((l, idx) => ({
            index: idx + 1,
            text: l.text,
            bokstaver: l.bokstaver ?? [],
            numre: [],
          })),
          amendmentHistoryRefs: [],
          isRepealed: false,
        },
      ]),
    ),
    pendingSections: [],
  };
}

test("Gold Set: batch conforming update suppresses shifted warnings", () => {
  const doc = makeDoc("LOV-2010-01-01-1", "lov", [
    {
      sec: "§5",
      ledd: [
        { text: "Første punktum gjelder generelt." },
        { text: "Hovedregelen fastsettes her." },
        { text: "Unntak gjelder for tilfeller etter andre ledd." },
      ],
    },
  ]);

  const amend = `
I lov 1. januar 2010 nr. 1 gjøres følgende endringer:
§ 5 nytt andre ledd skal lyde:
Ny mellomregel.
Nåværende andre og tredje ledd blir tredje og fjerde ledd.
I følgende bestemmelser skal «andre ledd» endres til «tredje ledd»: § 5.
`;
  const pkg = parseAmendmentText(amend, "batch-test");
  const res = lintAmendmentPackage(new Map([[doc.legacyID, doc]]), pkg);
  assert.equal(res.findings.length, 0, "Batch conforming update must suppress shift warning");
});

test("Gold Set: general renvoi suppresses shifted warnings", () => {
  const doc = makeDoc("LOV-2010-01-01-2", "lov", [
    {
      sec: "§10",
      ledd: [
        { text: "Første ledd." },
        { text: "Andre ledd viser til første ledd." },
      ],
    },
  ]);

  const amend = `
I lov 1. januar 2010 nr. 2 gjøres følgende endringer:
§ 10 nytt første ledd skal lyde:
Innledning.
Nåværende første og andre ledd blir andre og tredje ledd.
Henvisninger til tidligere § 10 første ledd skal leses som henvisning til § 10 andre ledd.
`;
  const pkg = parseAmendmentText(amend, "renvoi-test");
  const res = lintAmendmentPackage(new Map([[doc.legacyID, doc]]), pkg);
  assert.equal(res.findings.length, 0, "General renvoi must suppress shift warning");
});

test("Gold Set: delete_ledd emits dangling_ledd when citing the deleted ledd and shifted_ordinal when citing later ledd", () => {
  const doc = makeDoc("LOV-2012-05-05-5", "lov", [
    {
      sec: "§8",
      ledd: [
        { text: "Første punktum gjelder generelt." },
        { text: "Det som skal oppheves." },
        { text: "Regel som flyttes opp." },
        { text: "Vilkårene gjelder for saker etter andre ledd og tredje ledd." },
      ],
    },
  ]);

  const amend = `
I lov 5. mai 2012 nr. 5 gjøres følgende endringer:
§ 8 andre ledd oppheves.
`;
  const pkg = parseAmendmentText(amend, "delete-ledd-test");
  const res = lintAmendmentPackage(new Map([[doc.legacyID, doc]]), pkg);
  assert.equal(res.findings.length, 2);
  const kinds = res.findings.map((f) => f.kind).sort();
  assert.deepEqual(kinds, ["dangling_ledd", "shifted_ordinal"]);
  assert.equal(res.findings.find((f) => f.kind === "shifted_ordinal")!.intendedNewTarget.ledd, 2);
});

test("Gold Set: clean replacement amendment with zero shifts produces zero warnings", () => {
  const doc = makeDoc("LOV-2015-03-03-3", "lov", [
    {
      sec: "§2",
      ledd: [
        { text: "Første ledd." },
        { text: "Andre ledd viser til første ledd." },
      ],
    },
  ]);

  const amend = `
I lov 3. mars 2015 nr. 3 gjøres følgende endringer:
§ 2 første ledd skal lyde:
Oppdatert ordlyd uten forskyvning.
`;
  const pkg = parseAmendmentText(amend, "clean-control");
  const res = lintAmendmentPackage(new Map([[doc.legacyID, doc]]), pkg);
  assert.equal(res.findings.length, 0);
  assert.equal(res.unchecked.length, 0);
  assert.equal(res.coverage.coverageRatio, 1);
});

test("Gold Set: external act names, EU/EØS directives, and multi-section lists do not trigger false intra-act citations", () => {
  const doc = makeDoc("LOV-2018-01-01-9", "lov", [
    {
      sec: "§4",
      ledd: [
        {
          text: "Reglene i forvaltningsloven § 10 andre ledd, straffeloven §§ 332, 352 annet ledd og forordning (EF) nr. 883/2004 artikkel 5 andre ledd gjelder tilsvarende.",
        },
      ],
    },
  ]);

  const cites = extractIntraActCitations(doc);
  assert.equal(cites.length, 0, "External act/regulation/EU citations must NOT be parsed as intra-act");
});
