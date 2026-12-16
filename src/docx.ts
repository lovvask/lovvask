/**
 * Zero-dependency DOCX reader with strict Word Tracked Changes guard.
 *
 * Uses Node's built-in `zlib.inflateRawSync` to extract `word/document.xml` directly from the
 * DOCX ZIP archive. Detects unresolved Word Tracked Changes (`<w:ins>` / `<w:del>`) and refuses
 * silently guessing which revision the drafter intended.
 */
import zlib from "node:zlib";

export interface DocxReadResult {
  ok: true;
  text: string;
  paragraphs: string[];
  hasTrackedChanges: false;
}

export interface DocxTrackedChangesError {
  ok: false;
  reason: "unresolved_tracked_changes";
  insertionsCount: number;
  deletionsCount: number;
  message: string;
}

export interface DocxParseError {
  ok: false;
  reason: "invalid_docx";
  message: string;
}

export type DocxExtraction = DocxReadResult | DocxTrackedChangesError | DocxParseError;

/**
 * Minimal ZIP Central Directory reader (handles stored=0 and deflate=8 entries, zero dependencies).
 */
function extractZipEntry(buf: Buffer, targetName: string): Buffer | null {
  // Locate End of Central Directory record (signature 0x06054b50)
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const cdCount = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  let pos = cdOffset;
  for (let i = 0; i < cdCount; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) return null;
    const compressionMethod = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");

    if (name === targetName) {
      if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) return null;
      const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compressed = buf.subarray(dataStart, dataStart + compressedSize);
      if (compressionMethod === 0) return compressed;
      if (compressionMethod === 8) return zlib.inflateRawSync(compressed);
      return null;
    }
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function extractDocxText(
  buf: Buffer,
  options: { allowRevision?: "reject" | "accept" } = {},
): DocxExtraction {
  const xmlBuf = extractZipEntry(buf, "word/document.xml");
  if (!xmlBuf) {
    return {
      ok: false,
      reason: "invalid_docx",
      message: "Filen er ikke en gyldig .docx-fil (mangler word/document.xml).",
    };
  }

  let xml = xmlBuf.toString("utf8");

  const insMatches = xml.match(/<w:ins\b/g) ?? [];
  const delMatches = xml.match(/<w:del\b/g) ?? [];
  if ((insMatches.length > 0 || delMatches.length > 0) && !options.allowRevision) {
    return {
      ok: false,
      reason: "unresolved_tracked_changes",
      insertionsCount: insMatches.length,
      deletionsCount: delMatches.length,
      message: `Word-dokumentet inneholder ${insMatches.length} ubehandlede innsettinger og ${delMatches.length} slettinger (Spor endringer / Tracked Changes). Godta eller avvis endringer i Word — eller angi eksplisitt --revision=accept — før kontroll.`,
    };
  }

  if (options.allowRevision === "accept") {
    xml = xml.replace(/<w:del\b[\s\S]*?<\/w:del>/g, "");
  } else if (options.allowRevision === "reject") {
    xml = xml.replace(/<w:ins\b[\s\S]*?<\/w:ins>/g, "");
  }

  const paragraphs: string[] = [];
  for (const pm of xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)) {
    const pXml = pm[1]!;
    const runs: string[] = [];
    for (const tm of pXml.matchAll(/<w:(?:t|delText)\b[^>]*>([\s\S]*?)<\/w:(?:t|delText)>/g)) {
      runs.push(decodeXmlEntities(tm[1]!));
    }
    const line = runs.join("").replace(/\s+/g, " ").trim();
    if (line) paragraphs.push(line);
  }

  return {
    ok: true,
    text: paragraphs.join("\n"),
    paragraphs,
    hasTrackedChanges: false,
  };
}
