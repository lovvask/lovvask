# Development Fixture: *Arbeidsmiljøloven* § 14-15 & § 18-6 (2021→2022 `ledd`-Shift)

> Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.

## Why This Case Matters
This is a real Norwegian legislative `ledd`-shift defect reconstructed solely from official *Norsk Lovtidend* XML archives (see `PROVENANCE.json` for every LTI document ID and SHA-256 hash — zero web scraping):

1. **Before 1 January 2022** (`pre_2021_sections.json`): `§ 14-15` had 5 *ledd*. Ledd (2) listed lawful wage-deduction exceptions (`a–f`). Ledd (3) and (4) cited **`andre ledd`** (`bokstav c, e og f` and `bokstav e`). `§ 18-6 (1)` cited `§ 14-15 femte ledd`.
2. **1 January 2022** (`LOV-2021-06-11-59` Part III, commenced via `FOR-2021-06-11-1872`): Inserted a new `andre ledd` (bank transfer requirement) and shifted old `(2)–(5)` to `(3)–(6)`. The same amendment **intentionally updated `§ 18-6 (1)`** to cite `§ 14-15 andre og sjette ledd` (negative control), but **missed** the internal references in `§ 14-15` (now ledd 4 and 5), which continued citing `andre ledd` (which had no `bokstav c, e, f`).
3. **1 July 2022** (`LOV-2022-04-08-19`, commenced via `FOR-2022-04-08-550`): Repaired `§ 14-15` fjerde og femte ledd to cite `tredje ledd` — **181 days** after the broken references took effect.

## Pass Criteria (Development Set — Excluded From Blind 2019–2026 Holdout)
- Flags **both** shifted references in `§ 14-15` ledd 4 and ledd 5 (`EXPECTED.json`).
- **Required silence:** Does **not** flag `§ 18-6 (1)`.
- Reproduces exact legal states on `2021-12-31`, `2022-01-01`, `2022-06-30`, and `2022-07-01`.
