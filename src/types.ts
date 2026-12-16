/**
 * Canonical AST, citation, amendment, and lint-memo types for Lovvask.
 *
 * Code license: MIT.
 * Data derived from Lovdata public archives carries NLOD 2.0 attribution:
 * "Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata."
 */

export type DocKind = "lov" | "forskrift" | "delegasjon" | "instruks" | "stortingsvedtak" | "unknown";

export interface LeddAst {
  /** 1-based statutory ledd index within the section. */
  index: number;
  /** Raw plain text of the ledd (including list items if present). */
  text: string;
  /** Lettered list designations inside this ledd (e.g. ["a", "b", "c"]). */
  bokstaver: string[];
  /** Numbered list designations inside this ledd (e.g. ["1", "2"]). */
  numre: string[];
}

export interface PendingSectionAst {
  section: string;
  note: string;
  rawText: string;
}

export interface SectionAst {
  /** Canonical section designation from `data-name`, normalized without space (e.g. "§14-15", "§4-1a"). */
  section: string;
  /** Human-readable section label (e.g. "§ 14-15"). */
  displaySection: string;
  /** Optional heading text from legalArticleTitle. */
  heading: string;
  printedHeading?: string;
  /** Direct statutory ledd (excluding nested legalP inside listArticle). */
  ledd: LeddAst[];
  standaloneListItems?: string[];
  standaloneTableRows?: string[];
  standaloneParagraphs?: string[];
  footnotes?: string[];
  /** Raw Lovdata URL / identifier (e.g. "NL/lov/2005-06-17-62/§14-15"). */
  lovdataUrl?: string;
  /** Extracted historical amendment references (e.g. ["lov/2021-06-11-59"]). */
  amendmentHistoryRefs: string[];
  amendmentHistoryLinks?: { label: string; href: string }[];
  /** Latest amendment date parsed from changesToParent if available (YYYY-MM-DD). */
  lastAmendedDate?: string;
  /** Whether the section is marked repealed ("(Opphevet)" / "(Oppheva)"). */
  isRepealed: boolean;
}

export interface DocumentAst {
  dokid: string;
  legacyID: string;
  kind: DocKind;
  lang: string;
  title: string;
  titleShort: string;
  dateInForce?: string;
  lastChangeInForce?: string;
  authorityHeader?: string;
  sections: Map<string, SectionAst>;
  duplicateSections?: Map<string, SectionAst[]>;
  pendingSections: PendingSectionAst[];
}

export interface CitationTarget {
  /** Target document legacyID or dokid (same act if omitted or matching citing doc). */
  targetDocId: string;
  /** Normalized section (e.g. "§14-15"). */
  section: string;
  /** 1-based ledd ordinal(s) referenced (e.g. [2] or [2, 6]). Negative -1 = siste, -2 = nest siste. */
  ledd: number[];
  /** Referenced bokstaver within the ledd (e.g. ["c", "e", "f"]). */
  bokstaver: string[];
  /** Referenced nr. within the ledd. */
  numre: string[];
}

export interface ExtractedCitation {
  citingDocId: string;
  citingDocKind: DocKind;
  citingSection: string;
  /** 1-based ledd index in the citing section. */
  citingLedd: number;
  /** Verbatim citation phrase as written in the statutory text. */
  literal: string;
  /** Surrounding sentence or clause for human witnesses. */
  context: string;
  target: CitationTarget;
}

export type AmendmentOp =
  | {
      kind: "insert_ledd";
      targetDocId: string;
      section: string;
      /** 1-based position where the new ledd is inserted (e.g. 2 for "nytt andre ledd"). */
      insertAt: number;
      newText: string;
      /** Optional explicit shift clause ("Nåværende 2 til 5 ledd blir 3 til 6 ledd"). */
      explicitShift?: { fromStart: number; fromEnd: number; toStart: number; toEnd: number };
      rawInstruction: string;
    }
  | {
      kind: "delete_ledd";
      targetDocId: string;
      section: string;
      deleteAt: number;
      explicitShift?: { fromStart: number; fromEnd: number; toStart: number; toEnd: number };
      rawInstruction: string;
    }
  | {
      kind: "replace_ledd";
      targetDocId: string;
      section: string;
      /** One or more 1-based ledd indices replaced (e.g. [1] or [4, 5]). */
      leddIndices: number[];
      newTexts: Map<number, string>;
      rawInstruction: string;
    }
  | {
      kind: "replace_section";
      targetDocId: string;
      section: string;
      newText: string;
      rawInstruction: string;
    }
  | {
      kind: "new_section";
      targetDocId: string;
      section: string;
      newText: string;
      rawInstruction: string;
    }
  | {
      kind: "repeal_section";
      targetDocId: string;
      section: string;
      rawInstruction: string;
    }
  | {
      kind: "batch_conforming_update";
      targetDocId: string;
      fromOrdinal: number;
      toOrdinal: number;
      rawInstruction: string;
    }
  | {
      kind: "general_renvoi";
      targetDocId: string;
      rawInstruction: string;
    }
  | {
      kind: "unsupported";
      targetDocId: string;
      reason: string;
      rawInstruction: string;
    };

export interface ParsedAmendmentPackage {
  sourceLabel: string;
  operations: AmendmentOp[];
  unsupportedInstructions: Array<{ targetDocId: string; reason: string; rawInstruction: string }>;
}

export type FindingTier =
  | "MASKINELT_PAVIST"
  | "FOLGEENDRING_I_FORSKRIFT_PAMINNELSE"
  | "UTENFOR_MASKINELL_DEKNING";

export type FindingKind =
  | "shifted_ordinal"
  | "shifted_ordinal_and_dangling_subdivision"
  | "dangling_ledd"
  | "dangling_subdivision"
  | "dangling_section"
  | "unsupported_instruction";

export interface LintFinding {
  tier: FindingTier;
  kind: FindingKind;
  citingDocId: string;
  citingSection: string;
  citingLeddBefore: number;
  citingLeddAfter: number;
  literalReference: string;
  citingSentence: string;
  oldTarget: {
    docId: string;
    section: string;
    ledd: number;
    bokstaver: string[];
    excerptBefore: string;
  };
  postAmendmentTargetAtLiteral: {
    docId: string;
    section: string;
    ledd: number;
    bokstaver: string[];
    excerptAtLiteralAfter: string | null;
  };
  intendedNewTarget: {
    docId: string;
    section: string;
    ledd: number | null;
    bokstaver: string[];
    excerptIntendedAfter: string | null;
  };
  suggestedProposal: string;
}

export interface LintResult {
  sourceLabel: string;
  findings: LintFinding[];
  forskriftReminders: LintFinding[];
  unchecked: Array<{ targetDocId: string; reason: string; rawInstruction: string }>;
  suppressedByExplicitRewrite: Array<{
    citingDocId: string;
    citingSection: string;
    citingLedd: number;
    reason: string;
  }>;
  coverage: {
    totalInstructions: number;
    supportedInstructions: number;
    unsupportedInstructions: number;
    coverageRatio: number;
  };
}
