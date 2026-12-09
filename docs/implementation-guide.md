# Implementierung: Score-Boards, Punkte-Ansicht, eigene Anbieter

Wie die Mehrtafel-Fähigkeit gebaut ist, wie man ein Board ergänzt und wo die
Grenzen liegen. Gilt ab `schemaVersion: 3`.

## Datenfluss

```
sources.yml            je Board-Quelle: url, parser, cache_ttl_hours
      ↓  scripts/fetch.mjs        (nur CI/lokal, nie im Build)
cache/<id>.html|json
      ↓  scripts/parse-all.mjs    → parsed/<id>.json
parsed/aa-models.json             { sourceId, snapshot, models:[{slug,name,variant,scores}] }
parsed/open-design-arena.json     dito
parsed/deepswe.json               { boardId, snapshot, models:[{name,score,meta}] }
parsed/terminal-bench.json        { boardId, version, snapshot, models:[...] }
parsed/llm-stats-indexes.json     { scores:{slug:{intelligence}} }   (Bestand)
      ↓  scripts/build.mjs + scripts/scores.mjs
public/data/latest.json           scoreBoards[], scores{}, scoreMeta{}, scoreAll{}
      ↓  public/app.js
Rail-Select, Chart-Achse, Punkte-Ansicht, Detail-Panel
```

`build.mjs` bleibt deterministisch: es liest nur `parsed/` und
`data/scoreboards.yml`, nie das Netz. Der Snapshot eines Boards ist das
Fetch-Datum aus `cache/manifest.json`; fehlt es, bleibt das Feld leer statt
erfunden.

## Datenmodell in `latest.json`

```jsonc
"scoreBoards": [{
  "id": "tb4-aa", "label": "Terminal-Bench 4.1 (AA)", "labelDe": "…", "version": "5.0.2",
  "unit": "%", "decimals": 1, "min": 0, "max": 100,
  "group": "agentic", "source": "https://…", "sourceLabel": "Artificial Analysis",
  "note": "…", "modelCount": 99, "snapshot": "2026-11-19", "snapshotKind": "captured"
}],
"scores":   { "claude-sonnet-5-5": { "aa-intelligence": 55.98, "tb4-aa": 29.8 } },
"scoreMeta":{ "claude-sonnet-5-5": { "aa-intelligence": { "variant": "high" } } },
"scoreAll": { "claude-sonnet-5-5": { "aa-intelligence": [[55.98,"high"],[30.82,"medium"]] } }
```

Regeln:

- **Ein Wert je Modell und Board** = die beste Konfiguration (Reasoning-Effort,
  Harness). Alle Varianten stehen in `scoreAll`, die gewählte in `scoreMeta`.
- **Aliase** entstehen im Build, und zwar je Tafel (`scripts/scores.mjs`,
  `resolveCatalogBoards`). Ein direkter Wert gewinnt immer; eine fehlende Tafel
  wird nur nachgezogen, wenn genau ein Kandidat übrig bleibt: exakter Slug,
  Familien-Slug bei reinen Servier-Suffixen (`-fast`, `-latest`), Anbieter-Prefix
  (`Hy4` vs `tencent-hy4`), Datums-Snapshot (`…-1017`) oder dieselbe Schreibweise
  ohne Trennzeichen (`gpt-oss:20b` vs `gpt-oss-20b`). Jede Nachziehung trägt
  `fallback: true` und `aliasOf` auf den Original-Key, die Oberfläche markiert
  sie mit `~`. Ketten sind ausgeschlossen, zwei konkurrierende Kandidaten auf
  einer Tafel bleiben leer und stehen als Warnung im Build-Log.
- **Kuratierte Ausnahmen** stehen in `data/model-aliases.yml` (`key`, `aliasOf`,
  `note`) und werden nach den Regeln angewandt: nur fehlende Tafeln, immer mit
  `fallback` und Begründung. Das ist der Ort für Namensfälle wie
  `nemotron-3-ultra` → `nemotron-3-ultra-550b-a55b`.
- **Kein Ersatzwert.** Fehlt ein Modell auf einem Board, fehlt der Punkt. Werte
  werden nie von einer anderen Tafel übernommen, nur innerhalb derselben Tafel
  von einer anderen Schreibweise desselben Modells. Das ist der Unterschied
  zwischen einer Lücke und einer Lüge.
- **`aiScores`** bleibt als Projektion des alten LLM-Stats-Boards im JSON, damit
  bestehende Abnehmer (CLI, Fremdcode) nicht brechen. Neu ist `scores`.

## Modellzeilen

Jede Zeile in `plans[].modelRows[]` trägt jetzt zusätzlich:

| Feld | Bedeutung |
| --- | --- |
| `realUsdPerMtok` | `paidPrice ÷ Monatstokens × 1e6`, der reale Einheitspreis |
| `confidence` | `high` / `medium` / `low` aus Datentier A/B/C/D/M, `null` bei undisclosed |
| `confidenceNote` | der Grund aus `overrides.yml` (`dataTierNote`) |
| `rawTokensPerMonth` | wie bisher: Requests × Tokens je Request (abgeleitet) |

Test: `tests/build.test.mjs` prüft für jede Zeile
`realUsdPerMtok ≈ paid ÷ tokens × 1e6` und den Wertebereich je Board.

## Ein Board ergänzen

1. **Parser** in `scripts/scoreboards/<id>.mjs`, Signatur `parse(raw)`:
   ```js
   return { boardId: "<id>", version: "…"|null, snapshot: "YYYY-MM-DD"|null,
            models: [{ name, score, meta? }] };   // oder { slug, name, variant, scores }
   ```
   Reines Parsen, kein Netz, keine erfundenen Zeilen. Helfer in
   `scripts/scoreboards/lib.mjs`: `nextFlight`, `jsonArrayAfter`, `jsonScript`,
   `slugify`.
2. **Registrieren** in `scripts/parsers.mjs` (`PARSERS["score-<id>"]`) und in
   `sources.yml` (`parser: score-<id>`, `cache_ttl_hours: 24`).
3. **Anzeige-Metadaten** in `data/scoreboards.yml`: `id`, `label`, `labelDe`,
   `unit`, `decimals`, `min`, `max`, `group`, `source`, `sourceLabel`, `note`.
   Reihenfolge = Reihenfolge im Select, der erste Eintrag ist der Default.
4. **Quelle in `scripts/scores.mjs` (`SOURCES`)** eintragen, falls die Datei
   anders heißt.
5. **Test**: Fixture unter `tests/fixtures/`, Test nach dem Muster
   `tests/scoreboards-deepswe.test.mjs` (Mindestzahl Modelle, Wertebereich,
   ein bekanntes Modell, Müll liefert nichts).
6. `npm run update && npm test`. Board ohne Modelle erscheint nicht.

## Oberfläche

- **Rail → Score-Tafel**: Select mit allen Boards und ihrer Modellzahl, darunter
  Modellzahl, Snapshot und Einheit, verlinkte Quelle. Der Schalter „Alle
  Konfigurationen" klappt jede Effort-/Harness-Variante aus `scoreAll` in eigene
  Zeilen auf (Chart und Punkte-Liste wachsen entsprechend).
- **Chart**: die y-Achse `score` ist der Wert des gewählten Boards. Score-Achsen
  beginnen bei 0 (bzw. `min` des Boards), nicht bei negativen Quantilen.
- **Punkte-Ansicht** (`#points`): Rang, Modell, Plan · Anbieter, Realpreis,
  Gebühr, Monatstokens, Score, Confidence. Sortierbar, CSV-Export, PNG-Export
  (statisches Board-Chart, im Browser gerastert), dieselben Filter wie Tabelle
  und Chart. Auf ≤760 px zeigt die Tabelle nur #, Modell, Plan, Realpreis und
  Gebühr; die Breite kommt aus `table-layout: fixed`, nicht aus `min-width`,
  sonst schiebt die Tabelle die ganze Seite auf.
- **Detail-Panel**: Realpreis, Confidence und die Scores **aller** Boards, mit
  Variante und `~` für Namenszuordnungen.
- **Meine Anbieter** (`#own-panel`): `localStorage["cpc-providers-v1"]`,
  Zeilenformat `Modell, Preis pro Mio Tokens`, Import/Export JSON, Prompt zum
  Kopieren. Sie werden zu synthetischen Plänen ohne Monatsgebühr; die Rate kommt
  direkt aus `1e6 / pricePerMtok`.
- **API-Listepreise** (Schalter `#metered-toggle`, Standard aus): `buildMetered()`
  in `build.mjs` rechnet veröffentlichte Token-Preise aus `ocgo-pricing`,
  `cc-pricing`, `copilot-models` und `ollama-pricing` auf `$ pro 1 Mio Tokens`
  um (gleiches Workload-Pattern). Sie erscheinen als Pseudo-Pläne mit
  `metered: true`, werden im Chart hohl gezeichnet, stehen in der Punkte-Liste
  mit `API`-Chip und sind aus Plantabelle, Rechner und Rangliste ausgeschlossen.
- **Offene Tabellen**: `public/data/adopted.csv` (je Plan-Modell-Zeile Preis,
  Tokens, Realpreis, Confidence, Tier, Quellen, Datum) und
  `public/data/configurations.csv` (Board, Modell, Wert, Variante, bester Wert).
  Beide schreibt `build.mjs` deterministisch bei jedem Lauf.

## Grenzen

- Boards liefern nur Modelle, die sie führen. Ein Plan mit exotischen Modellen
  bleibt auf manchen Boards ohne Punkt; das ist sichtbar, nicht versteckt.
- Harness-Boards (Terminal-Bench, DeepSWE) mischen Ausführungsbedingungen. Wir
  behalten die beste Konfiguration und zeigen die Variante, gewichten aber nicht
  nach Aufwand.
- Confidence beschreibt die **Quotenbasis**, nicht den Score. Ein hoher Score auf
  einem Board sagt nichts über die Belastbarkeit der Abo-Quote.
- Der Snapshot ist das Fetch-Datum. Wenn eine Quelle ihre Zahlen ohne Datum
  ausliefert, steht dort unser Abruftag, nicht ein angebliches Board-Datum.

## Befehle

```bash
npm run update     # fetch → parse → build (braucht Netz)
npm run build      # nur build aus parsed/
npm test           # Invarianten, Parser, Boards, Charts
node scripts/check.mjs
npm run charts     # statische SVGs je Board
```
