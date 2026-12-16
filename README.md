# Lovvask

Åpen, deterministisk kvalitetssikring, formelt verifisert forskyvningsmodell i **Lean 4** og kommandolinjeverktøy for norsk regelverk — [lovvask.no](https://www.lovvask.no).

> **Ansvarsfraskrivelse:** Dette er **ikke** Lovdata, ikke offisiell lovtekst og ikke juridisk rådgivning. Offisiell kunngjøring av lover og forskrifter skjer i Norsk Lovtidend.
>
> **Datakilde og lisens:** *Inneholder data under Norsk lisens for offentlige data (NLOD) tilgjengeliggjort av Lovdata.* Se [DATA_LICENSE.md](DATA_LICENSE.md). Kildekoden er lisensiert under [MIT](LICENSE).

## Hva som ligger i dette depotet

- **`Lovvask/Calculus/`** — Formell modell i **Lean 4.36.0** (kjerne-Lean uten `sorry`, `native_decide` eller eksterne aksiomer) som beviser fire matematiske egenskaper ved leddforskyvning og kollisjon (`insertLedd_exact`, `deleteLedd_exact`, `repealSection_exact`, `nonColliding_commutes`).
- **`src/`** — Deterministisk TypeScript-motor og kommandolinjeverktøy (`lovvask`) for å lese Lovdatas åpne XML-arkiver (NLOD 2.0), analysere endringslover og `.docx`-utkast, og varsle om leddforskyvninger og brutte krysshenvisninger.
- **`benchmarks/dev/aml_14_15/`** — Dokumentert referansecaset fra *arbeidsmiljøloven § 14-15* (2021 → 2022, 181 dager med feilpekende leddhenvisninger).
- **`tests/`** — Enhetstester, regressjonstester og uttømmende differensialtest (224 scenarier) mellom TypeScript-motoren og den kompilerte Lean 4-binæren.
- **`scripts/`** — Reproduserbare skript for nedlasting av Lovdatas åpne data (`snapshot.mjs`), korpusinventar (`inventory.mjs`), klassifisering av *Inkurie*-merknader (`extract-inkurier.mjs`), strukturkontroll (`structural-scan.mjs`), historisk *Lovtidend*-analyse (`mine-lovtidend.mjs`) og blind historisk test (`evaluate-holdout.mjs`).

## Kom i gang

Krever **Node.js 22+** (anbefalt Node 24) og eventuelt **Lean 4.36.0** (`elan`) for å bygge og kontrollere de formelle bevisene.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
```

### Bygg og verifiser Lean 4-bevisene

```sh
bash scripts/audit.sh
REQUIRE_LEAN=1 pnpm test
```

`scripts/audit.sh` kontrollerer at `Lovvask/` ikke inneholder `sorry`, `native_decide`, `implemented_by`, `extern` eller egne aksiomer, bygger biblioteket og den kjørbare orakelbinæren `lovvask-calculus`, og sjekker `#print axioms` for alle fire hovedteoremene.

### Hent åpne data fra Lovdata (NLOD 2.0)

```sh
pnpm snapshot    # Laster ned offentlige Lovdata-arkiver (api.lovdata.no/v1/publicData)
pnpm inventory   # Teller dokumenter, bestemmelser og henvisninger
pnpm inkurier    # Klassifiserer Lovdatas Inkurie-merknader
```

## Viktig avgrensning

Lean 4-bevisene gjelder utelukkende de matematiske regnereglene for leddforskyvning og kollisjon i `Lovvask/Calculus/` — ikke XML-uttrekket, ikke tolkningen av norsk lovtekst, og ikke juridiske vurderinger av gjeldende rett.

## Om prosjektet og åpenhet

- **Skaper:** Audun Utengen.
- **Finansiering:** 100 % egenfinansiert, 0 kr i ekstern støtte eller sponsorer, ingen kunder og ingen partipolitisk tilknytning.
- **Tilknytning:** Ikke tilknyttet Stiftelsen Lovdata, Justis- og beredskapsdepartementet eller Stortinget.
- **Utviklingsmetode:** Utviklet med KI-assistanse; kildekoden og testene i dette depotet er deterministiske og etterprøvbare direkte mot Lovdatas åpne dataarkiv.
