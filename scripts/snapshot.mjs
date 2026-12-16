#!/usr/bin/env node
/**
 * Daily Lovdata public-data snapshot fetcher.
 *
 * Downloads the current consolidated archives (gjeldende-lover, gjeldende-sentrale-forskrifter)
 * and current-year Norsk Lovtidend avd. I from api.lovdata.no, records raw tarball SHA-256,
 * ETag, and Last-Modified headers in MANIFEST.jsonl, unpacks XML cleanly for Git diffing,
 * and logs any missing calendar days in SNAPSHOT_GAPS.md.
 *
 * Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const SNAPSHOT_ROOT = process.env.SNAPSHOT_ROOT || path.resolve("data/snapshots");
const RAW_DIR = process.env.RAW_DIR || path.resolve("data/raw");
const UNPACK_XML = process.env.UNPACK_XML === "1";
const YEAR = new Date().getUTCFullYear();

const TARGETS = [
  "gjeldende-lover.tar.bz2",
  "gjeldende-sentrale-forskrifter.tar.bz2",
  `lovtidend-avd1-${YEAR}.tar.bz2`,
];

fs.mkdirSync(SNAPSHOT_ROOT, { recursive: true });
fs.mkdirSync(RAW_DIR, { recursive: true });

const manifestPath = path.join(SNAPSHOT_ROOT, "MANIFEST.jsonl");
const gapsPath = path.join(SNAPSHOT_ROOT, "SNAPSHOT_GAPS.md");

const now = new Date();
const fetchedAt = now.toISOString().replace(/\.\d{3}Z$/, "Z");
const today = fetchedAt.slice(0, 10);

// Load existing dates from MANIFEST.jsonl to detect missed snapshot days
const seenDates = new Set();
if (fs.existsSync(manifestPath)) {
  for (const line of fs.readFileSync(manifestPath, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line);
      if (rec.date) seenDates.add(rec.date);
    } catch {
      // ignore malformed line
    }
  }
}

const listRes = await fetch("https://api.lovdata.no/v1/publicData/list", {
  headers: { "User-Agent": "lovvask-snapshot/0.1 (NLOD 2.0)" },
});
if (!listRes.ok) {
  throw new Error(`Failed to fetch publicData list: HTTP ${listRes.status}`);
}
const listMeta = new Map((await listRes.json()).map((x) => [x.filename, x]));

const newEntries = [];
for (const filename of TARGETS) {
  const url = `https://api.lovdata.no/v1/publicData/get/${filename}`;
  const res = await fetch(url, {
    headers: { "User-Agent": "lovvask-snapshot/0.1 (NLOD 2.0)" },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${filename}: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
  const rawOut = path.join(RAW_DIR, filename);
  fs.writeFileSync(rawOut, buf);

  const meta = listMeta.get(filename);
  const rec = {
    fetchedAt,
    date: today,
    filename,
    url,
    bytes: buf.length,
    sha256,
    etag: res.headers.get("etag"),
    lastModified: res.headers.get("last-modified") || meta?.lastModified || null,
  };
  newEntries.push(rec);
  console.log(`Fetched ${filename}: ${buf.length} bytes, sha256=${sha256.slice(0, 16)}...`);

  if (UNPACK_XML && filename.startsWith("gjeldende-")) {
    const dest = path.join(SNAPSHOT_ROOT, filename.replace(/\.tar\.bz2$/, ""));
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    execFileSync("tar", ["-xjf", rawOut, "-C", dest]);
  }
}

fs.appendFileSync(
  manifestPath,
  newEntries.map((r) => JSON.stringify(r)).join("\n") + "\n",
  "utf8",
);

// Update SNAPSHOT_GAPS.md
seenDates.add(today);
const sortedDates = [...seenDates].sort();
const gaps = [];
for (let i = 1; i < sortedDates.length; i++) {
  const prev = new Date(sortedDates[i - 1] + "T00:00:00Z");
  const cur = new Date(sortedDates[i] + "T00:00:00Z");
  const diffDays = Math.round((cur - prev) / 86_400_000);
  if (diffDays > 1) {
    gaps.push(`- Missing ${diffDays - 1} day(s) between \`${sortedDates[i - 1]}\` and \`${sortedDates[i]}\``);
  }
}
const gapsMd = [
  "# Lovdata Snapshot Gap Log",
  "",
  "> Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.",
  "",
  `- First snapshot: \`${sortedDates[0]}\``,
  `- Latest snapshot: \`${sortedDates[sortedDates.length - 1]}\``,
  `- Unique snapshot dates: **${sortedDates.length}**`,
  "",
  gaps.length === 0 ? "No calendar gaps detected." : "## Detected Gaps\n\n" + gaps.join("\n"),
  "",
].join("\n");
fs.writeFileSync(gapsPath, gapsMd, "utf8");
console.log(`Updated ${manifestPath} and ${gapsPath}`);
