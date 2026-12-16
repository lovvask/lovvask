/**
 * Closed bilingual (bokmål + nynorsk + letter-suffix) Norwegian amendment instruction parser.
 * Anything outside the supported closed grammar is explicitly emitted as `unsupported`
 * (`UTENFOR_MASKINELL_DEKNING`), never silently skipped.
 */
import type { AmendmentOp, ParsedAmendmentPackage } from "./types.ts";
import {
  ORDINAL_WORD_PATTERN,
  normalizeSection,
  parseOrdinal,
  parseOrdinalList,
} from "./ordinals.ts";

const MONTHS_NO: Record<string, string> = {
  januar: "01",
  "jan.": "01",
  jan: "01",
  februar: "02",
  "feb.": "02",
  feb: "02",
  mars: "03",
  april: "04",
  "apr.": "04",
  apr: "04",
  mai: "05",
  juni: "06",
  juli: "07",
  august: "08",
  "aug.": "08",
  aug: "08",
  september: "09",
  "sept.": "09",
  sept: "09",
  oktober: "10",
  "okt.": "10",
  okt: "10",
  november: "11",
  "nov.": "11",
  nov: "11",
  desember: "12",
  "des.": "12",
  des: "12",
};

/**
 * Resolve a Norwegian statutory reference like "lov 17. juni 2005 nr. 62"
 * into Lovdata's canonical legacyID "LOV-2005-06-17-62".
 */
export function resolveNorwegianActHeader(line: string): string | null {
  const m = line.match(
    /\blov\s+(\d{1,2})\.?\s+([a-zæøå]+\.?)\s+(\d{4})\s+nr\.?\s+(\d+)\b/i,
  );
  if (!m) return null;
  const day = m[1]!.padStart(2, "0");
  const month = MONTHS_NO[m[2]!.toLowerCase()];
  if (!month) return null;
  const year = m[3]!;
  const num = m[4]!;
  return `LOV-${year}-${month}-${day}-${num}`;
}

/**
 * Split multi-ledd replacement body like "(4) Trekk ... (5) Før trekk ..."
 * into a map keyed by 1-based ledd index.
 */
function splitNumberedLeddBody(
  body: string,
  expectedIndices: number[],
): Map<number, string> {
  const map = new Map<number, string>();
  if (expectedIndices.length === 1) {
    map.set(expectedIndices[0]!, body.trim());
    return map;
  }

  // Split on "(N) " markers matching expected indices
  const markers: Array<{ idx: number; pos: number }> = [];
  for (const n of expectedIndices) {
    const re = new RegExp(`(?:^|\\n)\\s*\\(${n}\\)\\s+`);
    const m = re.exec(body);
    if (m) markers.push({ idx: n, pos: m.index });
  }
  markers.sort((a, b) => a.pos - b.pos);

  if (markers.length === expectedIndices.length) {
    for (let i = 0; i < markers.length; i++) {
      const start = markers[i]!.pos;
      const end = i + 1 < markers.length ? markers[i + 1]!.pos : body.length;
      map.set(markers[i]!.idx, body.slice(start, end).trim());
    }
    return map;
  }

  // Fallback: split by blank lines if count matches
  const paras = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paras.length === expectedIndices.length) {
    expectedIndices.forEach((idx, i) => map.set(idx, paras[i]!));
    return map;
  }

  // Otherwise assign full text to first index (caller can inspect)
  map.set(expectedIndices[0]!, body.trim());
  return map;
}

const SHIFT_LINE_RE = new RegExp(
  `^(?:Nåværende|Noverande|Någjeldende)\\s+(?:§\\s*[\\d-]+(?:\\s*[a-zæøå])?\\s+)?((?:${ORDINAL_WORD_PATTERN})(?:(?:\\s*,\\s*|\\s+og\\s+|\\s+til\\s+)(?:${ORDINAL_WORD_PATTERN}))*)\\s+ledd\\s+(?:blir|vert)\\s+(?:nytt\\s+)?((?:${ORDINAL_WORD_PATTERN})(?:(?:\\s*,\\s*|\\s+og\\s+|\\s+til\\s+)(?:${ORDINAL_WORD_PATTERN}))*)\\s+ledd\\.?$`,
  "i",
);

const INSERT_LEDD_RE = new RegExp(
  `^§\\s*(\\d+(?:\\s*-\\s*\\d+)?(?:\\s*[a-zæøå])?)\\s+nytt\\s+(${ORDINAL_WORD_PATTERN})\\s+ledd\\s+skal\\s+lyde(?:\\s+slik)?:\\s*$`,
  "i",
);

const REPLACE_LEDD_RE = new RegExp(
  `^§\\s*(\\d+(?:\\s*-\\s*\\d+)?(?:\\s*[a-zæøå])?)\\s+((?:${ORDINAL_WORD_PATTERN})(?:(?:\\s*,\\s*|\\s+og\\s+|\\s+til\\s+)(?:${ORDINAL_WORD_PATTERN}))*)\\s+ledd\\s+skal\\s+lyde(?:\\s+slik)?:\\s*$`,
  "i",
);

const DELETE_LEDD_RE = new RegExp(
  `^§\\s*(\\d+(?:\\s*-\\s*\\d+)?(?:\\s*[a-zæøå])?)\\s+(${ORDINAL_WORD_PATTERN})\\s+ledd\\s+(?:oppheves|vert\\s+oppheva)\\.?\\s*$`,
  "i",
);

const REPLACE_SECTION_RE =
  /^§\s*(\d+(?:\s*-\s*\d+)?(?:\s*[a-zæøå])?)\s+skal\s+lyde(?:\s+slik)?:\s*$/i;

const NEW_SECTION_RE =
  /^Ny\s+§\s*(\d+(?:\s*-\s*\d+)?(?:\s*[a-zæøå])?)\s+skal\s+lyde(?:\s+slik)?:\s*$/i;

const REPEAL_SECTION_RE =
  /^§\s*(\d+(?:\s*-\s*\d+)?(?:\s*[a-zæøå])?)\s+(?:oppheves|vert\s+oppheva)\.?\s*$/i;

const BATCH_CONFORMING_RE = new RegExp(
  `^I\\s+følgende\\s+bestemmelser\\s+skal\\s+[«"'](${ORDINAL_WORD_PATTERN})\\s+ledd[»"']\\s+endres\\s+til\\s+[«"'](${ORDINAL_WORD_PATTERN})\\s+ledd[»"']`,
  "i",
);

const GENERAL_RENVOI_RE =
  /henvisninger?\s+til\s+tidligere\s+§|skal\s+(?:leses|forstås)\s+som\s+henvisning/i;

function isHeaderOrDirectiveLine(line: string): boolean {
  return (
    /^(?:[IVX]+)\s*$/.test(line) ||
    /^I\s+lov\s+/i.test(line) ||
    /^§\s*\d+/.test(line) ||
    /^Ny\s+§\s*\d+/i.test(line) ||
    /^Kapittel\s+\d+/i.test(line) ||
    SHIFT_LINE_RE.test(line) ||
    BATCH_CONFORMING_RE.test(line) ||
    /^Loven\s+(?:trer\s+i\s+kraft|gjelder\s+fra)/i.test(line)
  );
}

export function parseAmendmentText(
  rawText: string,
  sourceLabel: string,
  defaultTargetDocId = "UNKNOWN",
): ParsedAmendmentPackage {
  const lines = rawText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => !l.startsWith("#"));

  const operations: AmendmentOp[] = [];
  const unsupportedInstructions: Array<{
    targetDocId: string;
    reason: string;
    rawInstruction: string;
  }> = [];

  let currentDocId = defaultTargetDocId;

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line) {
      i++;
      continue;
    }

    // Roman numeral part header (I, II, III, IV...)
    if (/^[IVX]+$/.test(line)) {
      i++;
      continue;
    }

    // Act target header: "I lov 17. juni 2005 nr. 62 ... gjøres følgende endringer:"
    if (/^I\s+lov\s+/i.test(line)) {
      const resolved = resolveNorwegianActHeader(line);
      if (resolved) currentDocId = resolved;
      // Handle inline single-amendment header: "I lov ... skal § 11 andre ledd lyde:"
      const inlineM = line.match(/skal\s+(§\s*[\d-]+(?:\s*[a-zæøå])?[\s\S]*?lyde:)\s*$/i);
      if (inlineM) {
        lines.splice(i + 1, 0, inlineM[1]!);
      }
      i++;
      continue;
    }

    // Commencement clause at end of bill
    if (/^Loven\s+(?:trer\s+i\s+kraft|gjelder\s+fra|tek\s+til\s+å\s+gjelda)/i.test(line)) {
      i++;
      continue;
    }

    // Helper: collect body lines following a "... skal lyde:" header
    const collectBody = (startIdx: number): { body: string; nextIdx: number } => {
      const buf: string[] = [];
      let j = startIdx;
      while (j < lines.length) {
        const l = lines[j]!;
        if (!l) {
          j++;
          continue;
        }
        if (isHeaderOrDirectiveLine(l)) break;
        buf.push(l);
        j++;
      }
      return { body: buf.join("\n").trim(), nextIdx: j };
    };

    // 1. Insert new ledd: "§ 14-15 nytt andre ledd skal lyde:"
    const insM = line.match(INSERT_LEDD_RE);
    if (insM) {
      const section = normalizeSection(insM[1]!);
      const insertAt = parseOrdinal(insM[2]!);
      const { body, nextIdx } = collectBody(i + 1);
      if (insertAt === null || insertAt < 1) {
        const u = {
          targetDocId: currentDocId,
          reason: `Could not parse positive ordinal in '${line}'`,
          rawInstruction: line,
        };
        unsupportedInstructions.push(u);
        operations.push({ kind: "unsupported", ...u });
        i = nextIdx;
        continue;
      }

      let explicitShift:
        | { fromStart: number; fromEnd: number; toStart: number; toEnd: number }
        | undefined;
      let rawInstruction = line;
      let afterIdx = nextIdx;

      // Check if next non-empty line is the explicit renumbering clause
      while (afterIdx < lines.length && !lines[afterIdx]) afterIdx++;
      if (afterIdx < lines.length) {
        const shiftM = lines[afterIdx]!.match(SHIFT_LINE_RE);
        if (shiftM) {
          const fromList = parseOrdinalList(shiftM[1]!);
          const toList = parseOrdinalList(shiftM[2]!);
          if (fromList.length > 0 && fromList.length === toList.length) {
            explicitShift = {
              fromStart: fromList[0]!,
              fromEnd: fromList[fromList.length - 1]!,
              toStart: toList[0]!,
              toEnd: toList[toList.length - 1]!,
            };
            rawInstruction = `${line}\n${lines[afterIdx]!}`;
            afterIdx++;
          }
        }
      }

      operations.push({
        kind: "insert_ledd",
        targetDocId: currentDocId,
        section,
        insertAt,
        newText: body,
        explicitShift,
        rawInstruction,
      });
      i = afterIdx;
      continue;
    }

    // 2. Replace one or more ledd: "§ 18-6 første ledd skal lyde:" / "§ 14-15 fjerde og femte ledd skal lyde:"
    const repLeddM = line.match(REPLACE_LEDD_RE);
    if (repLeddM) {
      const section = normalizeSection(repLeddM[1]!);
      const indices = parseOrdinalList(repLeddM[2]!);
      const { body, nextIdx } = collectBody(i + 1);
      if (indices.length === 0 || indices.some((n) => n < 1)) {
        const u = {
          targetDocId: currentDocId,
          reason: `Could not parse ledd indices in '${line}'`,
          rawInstruction: line,
        };
        unsupportedInstructions.push(u);
        operations.push({ kind: "unsupported", ...u });
        i = nextIdx;
        continue;
      }
      operations.push({
        kind: "replace_ledd",
        targetDocId: currentDocId,
        section,
        leddIndices: indices,
        newTexts: splitNumberedLeddBody(body, indices),
        rawInstruction: line,
      });
      i = nextIdx;
      continue;
    }

    // 3. Delete ledd: "§ 15-7 fjerde ledd oppheves." / "vert oppheva."
    const delLeddM = line.match(DELETE_LEDD_RE);
    if (delLeddM) {
      const section = normalizeSection(delLeddM[1]!);
      const deleteAt = parseOrdinal(delLeddM[2]!);
      if (deleteAt === null || deleteAt < 1) {
        const u = {
          targetDocId: currentDocId,
          reason: `Could not parse positive ordinal in '${line}'`,
          rawInstruction: line,
        };
        unsupportedInstructions.push(u);
        operations.push({ kind: "unsupported", ...u });
        i++;
        continue;
      }
      operations.push({
        kind: "delete_ledd",
        targetDocId: currentDocId,
        section,
        deleteAt,
        rawInstruction: line,
      });
      i++;
      continue;
    }

    // 4. Replace whole section
    const repSecM = line.match(REPLACE_SECTION_RE);
    if (repSecM) {
      const section = normalizeSection(repSecM[1]!);
      const { body, nextIdx } = collectBody(i + 1);
      operations.push({
        kind: "replace_section",
        targetDocId: currentDocId,
        section,
        newText: body,
        rawInstruction: line,
      });
      i = nextIdx;
      continue;
    }

    // 5. New section (including letter suffixes like "Ny § 4-1 a skal lyde:")
    const newSecM = line.match(NEW_SECTION_RE);
    if (newSecM) {
      const section = normalizeSection(newSecM[1]!);
      const { body, nextIdx } = collectBody(i + 1);
      operations.push({
        kind: "new_section",
        targetDocId: currentDocId,
        section,
        newText: body,
        rawInstruction: line,
      });
      i = nextIdx;
      continue;
    }

    // 6. Repeal whole section
    const repealSecM = line.match(REPEAL_SECTION_RE);
    if (repealSecM) {
      const section = normalizeSection(repealSecM[1]!);
      operations.push({
        kind: "repeal_section",
        targetDocId: currentDocId,
        section,
        rawInstruction: line,
      });
      i++;
      continue;
    }

    // 7. Batch conforming update suppression
    const batchM = line.match(BATCH_CONFORMING_RE);
    if (batchM) {
      const fromOrd = parseOrdinal(batchM[1]!);
      const toOrd = parseOrdinal(batchM[2]!);
      if (fromOrd !== null && toOrd !== null) {
        operations.push({
          kind: "batch_conforming_update",
          targetDocId: currentDocId,
          fromOrdinal: fromOrd,
          toOrdinal: toOrd,
          rawInstruction: line,
        });
        i++;
        continue;
      }
    }

    // 8. General renvoi suppression
    if (GENERAL_RENVOI_RE.test(line)) {
      operations.push({
        kind: "general_renvoi",
        targetDocId: currentDocId,
        rawInstruction: line,
      });
      i++;
      continue;
    }

    // 9. Any other directive-like line -> explicitly mark UTENFOR_MASKINELL_DEKNING
    if (/(skal\s+lyde|oppheves|vert\s+oppheva|endres|tilføyes|blir\s+nytt)/i.test(line)) {
      const { nextIdx } = line.endsWith(":") ? collectBody(i + 1) : { nextIdx: i + 1 };
      const u = {
        targetDocId: currentDocId,
        reason: "Instruction outside closed v1 amendment grammar",
        rawInstruction: line,
      };
      unsupportedInstructions.push(u);
      operations.push({ kind: "unsupported", ...u });
      i = nextIdx;
      continue;
    }

    i++;
  }

  return { sourceLabel, operations, unsupportedInstructions };
}
