/**
 * Atomic amendment applier, ordinal-shift & dangling-subdivision detector,
 * and Norwegian lovteknisk memo formatter.
 *
 * Implements the exact specification to be cross-tested against `Lovvask/Calculus/` in Lean 4:
 * - Emits every reference whose destination changed OR became dangling after applying the package.
 * - Suppresses citing provisions explicitly rewritten cleanly in the same amendment package
 *   (e.g. AML § 18-6 første ledd in LOV-2021-06-11-59 Part III).
 * - Routes forskrift citations to a separate reminder tier (`FOLGEENDRING_I_FORSKRIFT_PAMINNELSE`).
 */
import type {
  DocumentAst,
  LeddAst,
  LintFinding,
  LintResult,
  ParsedAmendmentPackage,
  SectionAst,
} from "./types.ts";
import { extractIntraActCitations } from "./consolidated-parser.ts";
import { displaySection, formatOrdinalNb } from "./ordinals.ts";

function cloneCorpus(corpus: Map<string, DocumentAst>): Map<string, DocumentAst> {
  const copy = new Map<string, DocumentAst>();
  for (const [docId, doc] of corpus) {
    const sections = new Map<string, SectionAst>();
    for (const [secKey, sec] of doc.sections) {
      sections.set(secKey, {
        ...sec,
        amendmentHistoryRefs: [...sec.amendmentHistoryRefs],
        ledd: sec.ledd.map((l) => ({
          ...l,
          bokstaver: [...l.bokstaver],
          numre: [...l.numre],
        })),
      });
    }
    copy.set(docId, {
      ...doc,
      sections,
      pendingSections: doc.pendingSections.map((p) => ({ ...p })),
    });
  }
  return copy;
}

function extractBokstaverFromPlainText(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?:^|[\s:])([a-zæøå])[.)]\s+/gi)) {
    const ch = m[1]!.toLowerCase();
    if (!out.includes(ch)) out.push(ch);
  }
  return out;
}

function makeShiftKey(docId: string, section: string): string {
  return `${docId}|${section}`;
}

export interface AppliedAmendmentState {
  postCorpus: Map<string, DocumentAst>;
  /** For each modified section key ("docId|section"), maps old 1-based ledd -> new 1-based ledd (or null if deleted). */
  leddShiftMaps: Map<string, Map<number, number | null>>;
  /** Sections repealed completely in this package. */
  repealedSections: Set<string>;
  /** Citing sites ("docId|section|newLedd") whose text was explicitly rewritten in this package. */
  explicitlyRewrittenLedd: Set<string>;
  /** Sections whose entire text was explicitly rewritten in this package. */
  explicitlyRewrittenSections: Set<string>;
}

/**
 * Apply all supported operations in an amendment package atomically to a cloned corpus,
 * returning both the post-amendment corpus and exact old->new ledd permutation maps.
 */
export function applyAmendmentPackage(
  baselineCorpus: Map<string, DocumentAst>,
  pkg: ParsedAmendmentPackage,
): AppliedAmendmentState {
  const postCorpus = cloneCorpus(baselineCorpus);
  const leddShiftMaps = new Map<string, Map<number, number | null>>();
  const repealedSections = new Set<string>();
  const explicitlyRewrittenLedd = new Set<string>();
  const explicitlyRewrittenSections = new Set<string>();

  for (const op of pkg.operations) {
    const doc = postCorpus.get(op.targetDocId);
    if (!doc) continue;

    if (op.kind === "insert_ledd") {
      const sec = doc.sections.get(op.section);
      if (!sec) continue;
      const oldCount = sec.ledd.length;
      const key = makeShiftKey(op.targetDocId, op.section);
      const shiftMap = leddShiftMaps.get(key) ?? new Map<number, number | null>();

      // Build permutation: ledd < insertAt stay fixed; ledd >= insertAt shift +1
      for (let oldIdx = 1; oldIdx <= oldCount; oldIdx++) {
        const prevMapped = shiftMap.has(oldIdx) ? shiftMap.get(oldIdx)! : oldIdx;
        if (prevMapped === null) continue;
        shiftMap.set(oldIdx, prevMapped >= op.insertAt ? prevMapped + 1 : prevMapped);
      }
      leddShiftMaps.set(key, shiftMap);

      const newLeddEntry: LeddAst = {
        index: op.insertAt,
        text: op.newText,
        bokstaver: extractBokstaverFromPlainText(op.newText),
        numre: [],
      };
      const nextLedd: LeddAst[] = [];
      for (let idx = 1; idx <= sec.ledd.length + 1; idx++) {
        if (idx < op.insertAt) {
          nextLedd.push({ ...sec.ledd[idx - 1]!, index: idx });
        } else if (idx === op.insertAt) {
          nextLedd.push(newLeddEntry);
        } else {
          nextLedd.push({ ...sec.ledd[idx - 2]!, index: idx });
        }
      }
      sec.ledd = nextLedd;
    } else if (op.kind === "delete_ledd") {
      const sec = doc.sections.get(op.section);
      if (!sec) continue;
      const oldCount = sec.ledd.length;
      const key = makeShiftKey(op.targetDocId, op.section);
      const shiftMap = leddShiftMaps.get(key) ?? new Map<number, number | null>();

      for (let oldIdx = 1; oldIdx <= oldCount; oldIdx++) {
        const prevMapped = shiftMap.has(oldIdx) ? shiftMap.get(oldIdx)! : oldIdx;
        if (prevMapped === null) continue;
        if (prevMapped === op.deleteAt) shiftMap.set(oldIdx, null);
        else if (prevMapped > op.deleteAt) shiftMap.set(oldIdx, prevMapped - 1);
        else shiftMap.set(oldIdx, prevMapped);
      }
      leddShiftMaps.set(key, shiftMap);

      sec.ledd = sec.ledd
        .filter((l) => l.index !== op.deleteAt)
        .map((l, i) => ({ ...l, index: i + 1 }));
    } else if (op.kind === "replace_ledd") {
      const sec = doc.sections.get(op.section);
      if (!sec) continue;
      for (const idx of op.leddIndices) {
        const text = op.newTexts.get(idx);
        if (text === undefined) continue;
        const target = sec.ledd.find((l) => l.index === idx);
        if (target) {
          target.text = text;
          target.bokstaver = extractBokstaverFromPlainText(text);
        }
        explicitlyRewrittenLedd.add(`${op.targetDocId}|${op.section}|${idx}`);
      }
    } else if (op.kind === "replace_section") {
      const sec = doc.sections.get(op.section);
      if (!sec) continue;
      sec.ledd = [
        {
          index: 1,
          text: op.newText,
          bokstaver: extractBokstaverFromPlainText(op.newText),
          numre: [],
        },
      ];
      explicitlyRewrittenSections.add(`${op.targetDocId}|${op.section}`);
    } else if (op.kind === "repeal_section") {
      const sec = doc.sections.get(op.section);
      if (sec) {
        sec.isRepealed = true;
        sec.ledd = [];
      }
      repealedSections.add(makeShiftKey(op.targetDocId, op.section));
    }
  }

  return {
    postCorpus,
    leddShiftMaps,
    repealedSections,
    explicitlyRewrittenLedd,
    explicitlyRewrittenSections,
  };
}

export function lintAmendmentPackage(
  baselineCorpus: Map<string, DocumentAst>,
  pkg: ParsedAmendmentPackage,
): LintResult {
  const applied = applyAmendmentPackage(baselineCorpus, pkg);
  const findings: LintFinding[] = [];
  const forskriftReminders: LintFinding[] = [];
  const suppressedByExplicitRewrite: LintResult["suppressedByExplicitRewrite"] = [];

  // Collect global suppression controls per target document
  const hasGeneralRenvoi = new Set<string>();
  const batchUpdates = new Map<string, Array<{ from: number; to: number }>>();
  for (const op of pkg.operations) {
    if (op.kind === "general_renvoi") hasGeneralRenvoi.add(op.targetDocId);
    if (op.kind === "batch_conforming_update") {
      const list = batchUpdates.get(op.targetDocId) ?? [];
      list.push({ from: op.fromOrdinal, to: op.toOrdinal });
      batchUpdates.set(op.targetDocId, list);
    }
  }

  // Extract all pre-amendment citations across baseline corpus
  for (const [citingDocId, preDoc] of baselineCorpus) {
    const citations = extractIntraActCitations(preDoc);

    for (const cite of citations) {
      const targetKey = makeShiftKey(cite.target.targetDocId, cite.target.section);
      const shiftMap = applied.leddShiftMaps.get(targetKey);
      const targetRepealed = applied.repealedSections.has(targetKey);
      if (!shiftMap && !targetRepealed) continue;

      // Determine citing ledd's new position after the amendment
      const citingKey = makeShiftKey(citingDocId, cite.citingSection);
      const citingShiftMap = applied.leddShiftMaps.get(citingKey);
      const citingLeddAfter = citingShiftMap?.get(cite.citingLedd) ?? cite.citingLedd;
      if (citingLeddAfter === null) continue; // Citing ledd itself was deleted

      // Check if citing provision was explicitly rewritten in the SAME amendment package
      const rewriteSiteKey = `${citingDocId}|${cite.citingSection}|${citingLeddAfter}`;
      if (
        applied.explicitlyRewrittenLedd.has(rewriteSiteKey) ||
        applied.explicitlyRewrittenSections.has(citingKey)
      ) {
        suppressedByExplicitRewrite.push({
          citingDocId,
          citingSection: cite.citingSection,
          citingLedd: citingLeddAfter,
          reason: "Citing provision was explicitly rewritten in the same amendment package.",
        });
        continue;
      }

      if (hasGeneralRenvoi.has(cite.target.targetDocId)) continue;

      const preTargetSec = baselineCorpus
        .get(cite.target.targetDocId)
        ?.sections.get(cite.target.section);
      const postTargetSec = applied.postCorpus
        .get(cite.target.targetDocId)
        ?.sections.get(cite.target.section);

      for (const rawOrd of cite.target.ledd) {
        const oldLedd =
          rawOrd < 0 && preTargetSec ? preTargetSec.ledd.length + 1 + rawOrd : rawOrd;
        if (oldLedd < 1) continue;

        const mappedNewLedd = shiftMap ? shiftMap.get(oldLedd) : oldLedd;

        // Check batch conforming update suppression
        const batches = batchUpdates.get(cite.target.targetDocId) ?? [];
        if (
          mappedNewLedd !== null &&
          mappedNewLedd !== undefined &&
          batches.some((b) => b.from === oldLedd && b.to === mappedNewLedd)
        ) {
          continue;
        }

        const didShift = mappedNewLedd !== undefined && mappedNewLedd !== oldLedd;
        const becameDeleted = mappedNewLedd === null;
        if (!didShift && !becameDeleted && !targetRepealed) continue;

        const preTargetLedd = preTargetSec?.ledd.find((l) => l.index === oldLedd);
        const postAtLiteral = postTargetSec?.ledd.find((l) => l.index === oldLedd);
        const postAtIntended =
          mappedNewLedd !== null && mappedNewLedd !== undefined
            ? postTargetSec?.ledd.find((l) => l.index === mappedNewLedd)
            : undefined;

        const missingBokstav =
          cite.target.bokstaver.length > 0 &&
          (!postAtLiteral ||
            cite.target.bokstaver.some((b) => !postAtLiteral.bokstaver.includes(b)));

        let kind: LintFinding["kind"];
        if (targetRepealed) {
          kind = "dangling_section";
        } else if (becameDeleted) {
          kind = "dangling_ledd";
        } else if (missingBokstav) {
          kind = "shifted_ordinal_and_dangling_subdivision";
        } else {
          kind = "shifted_ordinal";
        }

        const isForskrift = cite.citingDocKind === "forskrift";
        const tier = isForskrift
          ? "FOLGEENDRING_I_FORSKRIFT_PAMINNELSE"
          : "MASKINELT_PAVIST";

        const suggestedProposal =
          mappedNewLedd !== null && mappedNewLedd !== undefined
            ? `Forslag til vurdering: oppdater «${formatOrdinalNb(oldLedd)} ledd» til «${formatOrdinalNb(mappedNewLedd)} ledd» i ${displaySection(cite.citingSection)} ${formatOrdinalNb(citingLeddAfter)} ledd.`
            : `Forslag til vurdering: gjennomgå henvisningen til opphevet ${displaySection(cite.target.section)} ${formatOrdinalNb(oldLedd)} ledd.`;

        const finding: LintFinding = {
          tier,
          kind,
          citingDocId,
          citingSection: cite.citingSection,
          citingLeddBefore: cite.citingLedd,
          citingLeddAfter,
          literalReference: cite.literal,
          citingSentence: cite.context,
          oldTarget: {
            docId: cite.target.targetDocId,
            section: cite.target.section,
            ledd: oldLedd,
            bokstaver: cite.target.bokstaver,
            excerptBefore: (preTargetLedd?.text ?? "").slice(0, 220),
          },
          postAmendmentTargetAtLiteral: {
            docId: cite.target.targetDocId,
            section: cite.target.section,
            ledd: oldLedd,
            bokstaver: postAtLiteral?.bokstaver ?? [],
            excerptAtLiteralAfter: postAtLiteral ? postAtLiteral.text.slice(0, 220) : null,
          },
          intendedNewTarget: {
            docId: cite.target.targetDocId,
            section: cite.target.section,
            ledd: mappedNewLedd ?? null,
            bokstaver: postAtIntended?.bokstaver ?? [],
            excerptIntendedAfter: postAtIntended ? postAtIntended.text.slice(0, 220) : null,
          },
          suggestedProposal,
        };

        if (isForskrift) forskriftReminders.push(finding);
        else findings.push(finding);
      }
    }
  }

  const totalInstructions = pkg.operations.length;
  const unsupportedCount = pkg.unsupportedInstructions.length;
  const supportedInstructions = totalInstructions - unsupportedCount;

  return {
    sourceLabel: pkg.sourceLabel,
    findings,
    forskriftReminders,
    unchecked: pkg.unsupportedInstructions,
    suppressedByExplicitRewrite,
    coverage: {
      totalInstructions,
      supportedInstructions,
      unsupportedInstructions: unsupportedCount,
      coverageRatio:
        totalInstructions === 0 ? 1 : Number((supportedInstructions / totalInstructions).toFixed(4)),
    },
  };
}

/**
 * Format a concise Norwegian lovteknisk memo aligned with *Lovteknikk og lovforberedelse*.
 */
export function formatLovtekniskMemo(res: LintResult): string {
  const lines = [
    `# Lovteknisk kontrollnotat — ${res.sourceLabel}`,
    "",
    "> **Ansvarsfraskrivelse:** Dette er et maskinelt kontrollnotat fra Lovvask, ikke offisiell lovtekst eller juridisk rådgivning.  ",
    "> *Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.*",
    "",
    `- **Instruksjonsdekning:** ${res.coverage.supportedInstructions} av ${res.coverage.totalInstructions} instruksjoner kontrollert (${(res.coverage.coverageRatio * 100).toFixed(1)} %)`,
    `- **MASKINELT PÅVIST (lovhenvisninger):** ${res.findings.length}`,
    `- **FØLGEENDRING I FORSKRIFT – PÅMINNELSE:** ${res.forskriftReminders.length}`,
    `- **UTENFOR MASKINELL DEKNING:** ${res.unchecked.length}`,
    "",
  ];

  if (res.findings.length > 0) {
    lines.push("## 1. MASKINELT PÅVIST (henvisninger til vurdering)");
    for (const [idx, f] of res.findings.entries()) {
      lines.push(
        `### ${idx + 1}. ${displaySection(f.citingSection)} ${formatOrdinalNb(f.citingLeddAfter)} ledd (tidligere ${formatOrdinalNb(f.citingLeddBefore)} ledd)`,
        `- **Henvisning i tekst:** \`${f.literalReference}\``,
        `- **Type:** \`${f.kind}\``,
        `- **Pekte før endring på (${displaySection(f.oldTarget.section)} ${formatOrdinalNb(f.oldTarget.ledd)} ledd):** «${f.oldTarget.excerptBefore}»`,
        `- **Peker etter endring på (${displaySection(f.postAmendmentTargetAtLiteral.section)} ${formatOrdinalNb(f.postAmendmentTargetAtLiteral.ledd)} ledd):** «${f.postAmendmentTargetAtLiteral.excerptAtLiteralAfter ?? "(opphevet / finnes ikke)"}»`,
        `- **Tilsiktet mål etter forskyvning:** ${f.intendedNewTarget.ledd ? `${displaySection(f.intendedNewTarget.section)} ${formatOrdinalNb(f.intendedNewTarget.ledd)} ledd` : "(opphevet)"}`,
        `- **${f.suggestedProposal}**`,
        "",
      );
    }
  }

  if (res.forskriftReminders.length > 0) {
    lines.push("## 2. FØLGEENDRING I FORSKRIFT – PÅMINNELSE");
    for (const r of res.forskriftReminders) {
      lines.push(`- \`${r.citingDocId}\` ${displaySection(r.citingSection)} ${formatOrdinalNb(r.citingLeddAfter)} ledd: \`${r.literalReference}\` → ${r.suggestedProposal}`);
    }
    lines.push("");
  }

  if (res.unchecked.length > 0) {
    lines.push("## 3. UTENFOR MASKINELL DEKNING");
    for (const u of res.unchecked) {
      lines.push(`- \`${u.targetDocId}\`: ${u.reason} — \`${u.rawInstruction}\``);
    }
    lines.push("");
  }

  return lines.join("\n");
}
