import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import zlib from "node:zlib";
import { extractDocxText } from "../src/docx.ts";
import { extractRegjeringenHtmlText } from "../src/html-intake.ts";

/** Create a minimal valid ZIP containing one deflated entry (`word/document.xml`). */
function makeMinimalDocx(documentXml: string): Buffer {
  const nameBuf = Buffer.from("word/document.xml", "utf8");
  const raw = Buffer.from(documentXml, "utf8");
  const comp = zlib.deflateRawSync(raw);

  // CRC32
  let crc = 0xffffffff;
  for (const byte of raw) {
    crc ^= byte;
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  crc = (crc ^ 0xffffffff) >>> 0;

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(8, 8); // deflate
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(comp.length, 18);
  localHeader.writeUInt32LE(raw.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);

  const cdOffset = localHeader.length + nameBuf.length + comp.length;
  const cdHeader = Buffer.alloc(46);
  cdHeader.writeUInt32LE(0x02014b50, 0);
  cdHeader.writeUInt16LE(20, 4);
  cdHeader.writeUInt16LE(20, 6);
  cdHeader.writeUInt16LE(8, 10);
  cdHeader.writeUInt32LE(crc, 16);
  cdHeader.writeUInt32LE(comp.length, 20);
  cdHeader.writeUInt32LE(raw.length, 24);
  cdHeader.writeUInt16LE(nameBuf.length, 28);
  cdHeader.writeUInt32LE(0, 42);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdHeader.length + nameBuf.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);

  return Buffer.concat([localHeader, nameBuf, comp, cdHeader, nameBuf, eocd]);
}

test("DOCX reader extracts clean paragraphs and refuses unresolved Tracked Changes by default", () => {
  const cleanDocx = makeMinimalDocx(
    `<w:document><w:body><w:p><w:r><w:t>§ 14-15 nytt andre ledd skal lyde:</w:t></w:r></w:p></w:body></w:document>`,
  );
  const res = extractDocxText(cleanDocx);
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.text, "§ 14-15 nytt andre ledd skal lyde:");

  const trackedDocx = makeMinimalDocx(
    `<w:document><w:body><w:p><w:del><w:r><w:delText>andre</w:delText></w:r></w:del><w:ins><w:r><w:t>tredje</w:t></w:r></w:ins></w:p></w:body></w:document>`,
  );
  const refused = extractDocxText(trackedDocx);
  assert.equal(refused.ok, false);
  if (!refused.ok) {
    assert.equal(refused.reason, "unresolved_tracked_changes");
  }

  const accepted = extractDocxText(trackedDocx, { allowRevision: "accept" });
  assert.equal(accepted.ok, true);
  if (accepted.ok) assert.equal(accepted.text, "tredje");
});

test("regjeringen.no HTML extractor isolates <main> and strips nav/scripts", () => {
  const html = `<html><body><nav>Meny</nav><main><h1>Prop. 1 L</h1><p>§ 10-1 første ledd skal lyde:</p><p>Ny ordlyd.</p></main><footer>Bunntekst</footer></body></html>`;
  const text = extractRegjeringenHtmlText(html);
  assert.doesNotMatch(text, /Meny|Bunntekst/);
  assert.match(text, /§ 10-1 første ledd skal lyde:/);
});

test("Offline CLI runs locally on fixture text and emits valid JSON memo", () => {
  const out = execFileSync(
    process.execPath,
    ["src/cli.ts", "lint", "benchmarks/dev/aml_14_15/amendment_2021_part3.txt", "--json"],
    { encoding: "utf8" },
  );
  const parsed = JSON.parse(out);
  assert.equal(parsed.coverage.coverageRatio, 1);
  assert.equal(parsed.unchecked.length, 0);
});
