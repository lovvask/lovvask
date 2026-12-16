/**
 * Norwegian ordinal, section, and subdivision parser (bokmål, nynorsk, pre-1950 riksmål).
 */

const ORDINAL_MAP: Record<string, number> = {
  // 1-20 in bokmål, nynorsk, and older riksmål spellings
  "første": 1,
  "fyrste": 1,
  "1.": 1,
  "annet": 2,
  "andre": 2,
  "anna": 2,
  "2.": 2,
  "tredje": 3,
  "3.": 3,
  "fjerde": 4,
  "4.": 4,
  "femte": 5,
  "5.": 5,
  "sjette": 6,
  "6.": 6,
  "sjuende": 7,
  "syvende": 7,
  "sjuande": 7,
  "7.": 7,
  "åttende": 8,
  "åttande": 8,
  "8.": 8,
  "niende": 9,
  "niande": 9,
  "9.": 9,
  "tiende": 10,
  "tiande": 10,
  "10.": 10,
  "ellevte": 11,
  "11.": 11,
  "tolvte": 12,
  "12.": 12,
  "trettende": 13,
  "trettande": 13,
  "13.": 13,
  "fjortende": 14,
  "fjortande": 14,
  "14.": 14,
  "femtende": 15,
  "femtande": 15,
  "15.": 15,
  "sekstende": 16,
  "sekstande": 16,
  "16.": 16,
  "syttende": 17,
  "syttande": 17,
  "17.": 17,
  "attende": 18,
  "attande": 18,
  "18.": 18,
  "nittende": 19,
  "nittande": 19,
  "19.": 19,
  "tjuende": 20,
  "tyvende": 20,
  "tjuande": 20,
  "20.": 20,
  // Relative ordinals (resolved against leddCount by caller)
  "siste": -1,
  "nest siste": -2,
};

const ORDINAL_NAMES_NB: Record<number, string> = {
  1: "første",
  2: "andre",
  3: "tredje",
  4: "fjerde",
  5: "femte",
  6: "sjette",
  7: "sjuende",
  8: "åttende",
  9: "niende",
  10: "tiende",
  11: "ellevte",
  12: "tolvte",
  13: "trettende",
  14: "fjortende",
  15: "femtende",
  16: "sekstende",
  17: "syttende",
  18: "attende",
  19: "nittende",
  20: "tjuende",
};

/** Regex fragment matching any single Norwegian ordinal word or dotted numeral. */
export const ORDINAL_WORD_PATTERN =
  "(?:nest\\s+siste|første|fyrste|annet|andre|anna|tredje|fjerde|femte|sjette|sjuende|syvende|sjuande|åttende|åttande|niende|niande|tiende|tiande|ellevte|tolvte|trettende|trettande|fjortende|fjortande|femtende|femtande|sekstende|sekstande|syttende|syttande|attende|attande|nittende|nittande|tjuende|tyvende|tjuande|siste|\\d+\\.)";

export function parseOrdinal(word: string): number | null {
  const norm = word.trim().toLowerCase().replace(/\s+/g, " ");
  const val = ORDINAL_MAP[norm];
  if (val !== undefined) return val;
  const numM = norm.match(/^(\d+)\.$/);
  if (numM) return Number(numM[1]);
  return null;
}

export function formatOrdinalNb(n: number): string {
  return ORDINAL_NAMES_NB[n] ?? `${n}.`;
}

/**
 * Parse a list or range of ordinals, e.g.:
 * - "andre" -> [2]
 * - "fjerde og femte" -> [4, 5]
 * - "andre til femte" -> [2, 3, 4, 5]
 * - "første, andre, sjette, syvende og åttende" -> [1, 2, 6, 7, 8]
 */
export function parseOrdinalList(phrase: string): number[] {
  const cleaned = phrase.trim().toLowerCase().replace(/\s+/g, " ");
  // Check range "X til Y"
  const rangeRe = new RegExp(`^(${ORDINAL_WORD_PATTERN})\\s+til\\s+(${ORDINAL_WORD_PATTERN})$`, "i");
  const rm = cleaned.match(rangeRe);
  if (rm) {
    const start = parseOrdinal(rm[1]!);
    const end = parseOrdinal(rm[2]!);
    if (start !== null && end !== null && start > 0 && end >= start) {
      const out: number[] = [];
      for (let i = start; i <= end; i++) out.push(i);
      return out;
    }
  }

  // Split by commas and "og" / "eller"
  const parts = cleaned.split(/\s*(?:,|\bog\b|\beller\b)\s*/).filter(Boolean);
  const nums: number[] = [];
  for (const part of parts) {
    const subRange = part.match(rangeRe);
    if (subRange) {
      const s = parseOrdinal(subRange[1]!);
      const e = parseOrdinal(subRange[2]!);
      if (s !== null && e !== null && s > 0 && e >= s) {
        for (let i = s; i <= e; i++) nums.push(i);
        continue;
      }
    }
    const n = parseOrdinal(part);
    if (n !== null) nums.push(n);
  }
  return nums;
}

/**
 * Parse bokstav list like "c, e og f" or "a til d" or "e".
 */
export function parseBokstavList(phrase: string): string[] {
  const cleaned = phrase.trim().toLowerCase().replace(/\s+/g, " ");
  const rangeM = cleaned.match(/^([a-zæøå])\s+til\s+([a-zæøå])$/);
  if (rangeM) {
    const alphabet = "abcdefghijklmnopqrstuvwxyzæøå";
    const s = alphabet.indexOf(rangeM[1]!);
    const e = alphabet.indexOf(rangeM[2]!);
    if (s >= 0 && e >= s) return [...alphabet.slice(s, e + 1)];
  }
  return cleaned
    .split(/\s*(?:,|\bog\b|\beller\b)\s*/)
    .map((x) => x.replace(/\.$/, "").trim())
    .filter((x) => /^[a-zæøå]$/.test(x));
}

/**
 * Normalize a Norwegian section designation to compact canonical form:
 * "§ 14-15" -> "§14-15"
 * "§ 4-1 a" -> "§4-1a"
 * "14-15" -> "§14-15"
 */
export function normalizeSection(raw: string): string {
  const s = raw.trim().replace(/^§§?\s*/, "").replace(/\s+/g, "");
  return `§${s}`;
}

export function displaySection(canonical: string): string {
  const bare = canonical.replace(/^§/, "");
  const spaced = bare.replace(/(\d)([a-zæøå])$/i, "$1 $2");
  return `§ ${spaced}`;
}
