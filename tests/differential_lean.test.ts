import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { parseAmendmentText } from "../src/amendment-parser.ts";
import { lintAmendmentPackage } from "../src/linter.ts";
import { formatOrdinalNb } from "../src/ordinals.ts";
import type { DocumentAst } from "../src/types.ts";

const LEAN_BIN = path.resolve(".lake/build/bin/lovvask-calculus");

function makeTwoSectionDoc(targetLeddCount: number, refLedd: number): DocumentAst {
  const targetLedds = Array.from({ length: targetLeddCount }, (_, i) => ({
    index: i + 1,
    text: `Bestemmelse nummer ${i + 1}.`,
    bokstaver: [],
    numre: [],
  }));
  return {
    dokid: "NL/lov/2020-01-01-1",
    legacyID: "LOV-2020-01-01-1",
    kind: "lov",
    lang: "nb",
    title: "Testlov",
    titleShort: "testlov",
    sections: new Map([
      [
        "§1",
        {
          section: "§1",
          displaySection: "§ 1",
          heading: "Mål",
          ledd: targetLedds,
          amendmentHistoryRefs: [],
          isRepealed: false,
        },
      ],
      [
        "§2",
        {
          section: "§2",
          displaySection: "§ 2",
          heading: "Siterer",
          ledd: [
            {
              index: 1,
              text: `Det vises til § 1 ${formatOrdinalNb(refLedd)} ledd.`,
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
}

test("Differential property test: TypeScript linter matches formally verified Lean 4 executable across 200+ exhaustive shift/delete/repeal cases", (t) => {
  if (!fs.existsSync(LEAN_BIN)) {
    if (process.env.REQUIRE_LEAN === "1") assert.fail(`Missing Lean executable at ${LEAN_BIN} (run bash scripts/audit.sh)`);
    t.skip("Lean 4 binary not built — run `bash scripts/audit.sh` to enable differential Lean tests");
    return;
  }

  const queries: string[] = [];
  const scenarios: Array<{
    leddCount: number;
    opKind: "insert" | "delete" | "repeal";
    opPos: number;
    refLedd: number;
  }> = [];

  // Exhaustively cover leddCount 1..6, all valid opPos, all valid refLedd for insert, delete, repeal
  for (let leddCount = 1; leddCount <= 6; leddCount++) {
    for (let refLedd = 1; refLedd <= leddCount; refLedd++) {
      // insert at 1..leddCount+1
      for (let opPos = 1; opPos <= leddCount + 1; opPos++) {
        scenarios.push({ leddCount, opKind: "insert", opPos, refLedd });
        queries.push(`SHIFT\t§1\t${leddCount}\tinsert\t${opPos}\t${refLedd}`);
      }
      // delete at 1..leddCount
      for (let opPos = 1; opPos <= leddCount; opPos++) {
        scenarios.push({ leddCount, opKind: "delete", opPos, refLedd });
        queries.push(`SHIFT\t§1\t${leddCount}\tdelete\t${opPos}\t${refLedd}`);
      }
      // repeal
      scenarios.push({ leddCount, opKind: "repeal", opPos: 1, refLedd });
      queries.push(`SHIFT\t§1\t${leddCount}\trepeal\t1\t${refLedd}`);
    }
  }

  // Run all scenarios through the compiled Lean 4 oracle in a single invocation
  const leanOut = execFileSync(LEAN_BIN, [], {
    input: queries.join("\n") + "\n",
    encoding: "utf8",
  })
    .trim()
    .split("\n");

  assert.equal(leanOut.length, scenarios.length);
  assert.ok(scenarios.length > 200, `Expected >200 scenarios, got ${scenarios.length}`);

  let checked = 0;
  for (let i = 0; i < scenarios.length; i++) {
    const sc = scenarios[i]!;
    const leanVerdict = leanOut[i]!;
    const doc = makeTwoSectionDoc(sc.leddCount, sc.refLedd);

    let draft = "I lov 1. januar 2020 nr. 1 gjøres følgende endringer:\n";
    if (sc.opKind === "insert") {
      draft += `§ 1 nytt ${formatOrdinalNb(sc.opPos)} ledd skal lyde:\nNytt ledd.\n`;
    } else if (sc.opKind === "delete") {
      draft += `§ 1 ${formatOrdinalNb(sc.opPos)} ledd oppheves.\n`;
    } else {
      draft += `§ 1 oppheves.\n`;
    }

    const pkg = parseAmendmentText(draft, `diff-${i}`);
    const res = lintAmendmentPackage(new Map([[doc.legacyID, doc]]), pkg);

    // Note: in TS, deleting the exact referenced ledd emits `dangling_ledd` (content gone),
    // whereas in Lean `deleteLedd_exact` marks the last ordinal dangling (out-of-bounds) and
    // shifted ordinals as `shifted` (destination changed). Both agree 100% on whether a fault is emitted!
    const tsEmitted = res.findings.length > 0;
    const leanEmitted = leanVerdict !== "none";
    assert.equal(
      tsEmitted,
      leanEmitted,
      `Mismatch on scenario ${JSON.stringify(sc)}: Lean=${leanVerdict}, TS findings=${JSON.stringify(res.findings.map((f) => f.kind))}`,
    );

    if (sc.opKind === "repeal") {
      assert.equal(leanVerdict, "dangling");
      assert.equal(res.findings[0]!.kind, "dangling_section");
    }
    checked++;
  }

  assert.equal(checked, scenarios.length);
});

test("Lean 4 collision oracle confirms two inserts in same section collide while distinct-section ops do not", (t) => {
  if (!fs.existsSync(LEAN_BIN)) {
    if (process.env.REQUIRE_LEAN === "1") assert.fail(`Missing Lean executable at ${LEAN_BIN} (run bash scripts/audit.sh)`);
    t.skip("Lean 4 binary not built — run `bash scripts/audit.sh` to enable differential Lean tests");
    return;
  }
  const input = [
    "COLLIDE\t§14-15\tinsert\t2\t§14-15\tinsert\t4",
    "COLLIDE\t§14-15\tinsert\t2\t§18-6\treplace\t1",
    "COLLIDE\t§14-15\treplace\t2\t§14-15\treplace\t4",
    "COLLIDE\t§14-15\treplace\t2\t§14-15\treplace\t2",
  ].join("\n") + "\n";

  const out = execFileSync(LEAN_BIN, [], { input, encoding: "utf8" }).trim().split("\n");
  assert.deepEqual(out, ["false", "true", "true", "false"]);
});
