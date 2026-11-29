# Feature-Vergleich: vibeplan.cc gegen realapipricing.com

Stand 2026-11-19. Quellen: die beiden Live-Seiten, das Repo
`Fei2411/real-api-pricing` (README, SOURCES.md, Datenbaum) und der eigene
Datenbestand (`public/data/latest.json`, Schema 3).

## Was realapipricing.com macht

Eine These, vier Ansichten:

**Real price = Monatsgebühr ÷ tatsächlich nutzbare Tokens eines Monats.**
Dieser Preis pro Million Tokens ist die x-Achse (log, billiger links), der Score
eines unabhängigen Leaderboards die y-Achse. Punkte oberhalb der Pareto-Frontier
sind dominiert. 345 Punkte, 8 Leaderboards, Snapshot 2026-11-10.

Aufbau der Seite:

- **Explore**: Kennzahlen (Punkte, Leaderboards, Snapshot), vier Ansichten
  (Price × capability, Real price, Monthly allowance, Full table), Board-Auswahl,
  Filter, Provider-Legende mit Punktzahl, Pan/Zoom/Box-Zoom, Tastatursteuerung,
  Frontier-Markierung, "N Punkte ohne passenden Score".
- **Full table**: Rang, Modell, Plan · Channel, Realpreis/MTok, Fee (Original-
  währung), Monatstokens, Score, Quota-Confidence (high/medium/low).
- **My providers**: eigene Relays/Reseller in `localStorage`, Import/Export JSON,
  "Get prices with an AI prompt"; sie erscheinen als metered Punkte im Chart.
- **Methodology**: Evidenzstufen, ein Workload (97 % Cache-Reads, 2,5 % frischer
  Input, 0,5 % Output), Anthropic-Input zum Cache-Write-Preis, je Board ein
  eigener Snapshot, Konfigurations-Archiv (Harness, Effort, Intervall).
- **Contribute**: GitHub-Issue-Template für eigene Messungen.
- **Repo**: `adopted.csv` mit `decision_note` je Wert, 216 datierte
  Research-JSONs, `DECISIONS.md`, `CONVENTIONS.md`, `SOURCES.md`,
  `PUBLICATION.md`, 164 statische SVG/PNG-Charts, TypeScript-CLI, Agent-Skill,
  556 Benchmark-Konfigurationen mit 2985 Plan-Mappings.

Der Kern ist nicht die Formel, sondern die **Beweiskette**: jeder Wert hat eine
Quelle, ein Datum, eine Stufe und eine Begründung.

## Wo vibeplan.cc vorher stand

Ein Score (LLM Stats), Plan-Aggregation, Tokens pro Dollar, Tiers A/B/C/D/M,
5 Währungen, Privacy-Filter, Rechner, SEO-Seiten, Verlauf, Changelog. Also:
bessere Abdeckung der Pläne und bessere Bedienung, aber **eine** Fähigkeitsachse
und keine Punkt-Ebene.

## Vergleich nach Umbau

| Fähigkeit | realapipricing | vibeplan (jetzt) |
| --- | --- | --- |
| Leaderboards | 8 | 16 (AA Intelligence, TB 4.0 (AA), TB Hard, HLE, GPQA, τ², IFBench, CritPT, AA-LCR, FrontierCode, SciCode, LiveCodeBench, OpenDesign, DeepSWE, Terminal-Bench 4.1, LLM Stats) |
| Snapshot je Board | ja | ja (Fetch-Datum, sichtbar im Rail) |
| Punkt-Ebene (Plan × Modell) | 345 Zeilen | 1.554 Zeilen, eigene Ansicht mit CSV-Export |
| Realpreis / MTok | ja | ja (`realUsdPerMtok` je Modellzeile, im Build gerechnet) |
| Pareto-Frontier | ja | ja (Canvas, Pan/Zoom/Pinch, Tastatur) |
| Quota-Confidence je Zeile | ja | ja (hoch/mittel/niedrig aus Datentier, mit Notiz) |
| Evidenz je Punkt | adopted.csv + Research-JSONs | Quelle, Datum, Tier im Plan; Board-Quelle + Snapshot im Rail; Detail-Panel zeigt alle Boards eines Modells |
| Eigene Anbieter | ja (localStorage) | ja (localStorage, Import/Export, KI-Prompt) |
| CLI | TypeScript | Node-CLI, keine Abhängigkeiten |
| Statische Charts | 164 SVG/PNG | SVG je Board, deterministisch |
| Agent-Skill | ja | ja |
| Alle Konfigurationen | Filter + Archiv | Schalter „Alle Konfigurationen" im Rail (eine Zeile je Effort/Harness), Archiv in `scoreAll` und `data/configurations.csv` |
| API-Listepreise | 21 kuratierte Punkte, hohl im Chart | Schalter „API-Listepreise": 189 Punkte aus veröffentlichten Token-Preisen (OpenCode, Command Code, Copilot, Ollama), hohl im Chart |
| Offene Tabellen | `adopted.csv`, `benchmark-configurations.csv` | `data/adopted.csv` (1.565 Zeilen mit Confidence, Tier, Quellen, Datum und `decision_note` je Zeile) und `data/configurations.csv` (893 Zeilen) |
| Währungen | USD (Originalwährung als Notiz) | USD, EUR, CNY, GBP, JPY |
| Privacy-Filter | nein | ja (no training, ZDR, no API) |
| Rechner | nein | ja (Budget, kein Stacking) |
| Planseiten/SEO | nein | ja (Plans, Providers, DE-Einstieg, Sitemap, Feed, llms.txt) |
| Verlauf | nein | ja (`data/history.jsonl`, auf Planseiten) |
| Changelog | nein | ja (aus Git-Historie) |
| Lizenz | MIT, Daten mit CC-BY-Attribution | MIT |

## Funktionen (nicht nur Oberfläche)

| Funktion | realapipricing | vibeplan (jetzt) |
| --- | --- | --- |
| CLI-Befehle | `price`, `allowance`, `board`, Planvergleich, Evidenz, JSON/CSV | `price`, `top`, `allowance`, `compare`, `evidence`, `plans`, `boards`, `export`; überall `--json`/`--csv`, Offline-Cache, lokaler Pfad oder URL |
| Agent-Skill | `.agents/skills/real-model-price` | `.agents/skills/vibeplan-price` |
| Punkt-Tabelle als Datei | `derived/points.csv|json` | `data/points.csv`, `data/points.json` (inkl. API-Zeilen) |
| Plan→Board-Mapping | `benchmark-points.csv` (2.985 Verweise) | `data/benchmark-points.csv` (7.441 Zeilen) |
| Konfigurations-Archiv | `benchmark-configurations.csv` (556 Zeilen) | `data/configurations.csv` (893 Zeilen) |
| Entscheidungsprotokoll | `adopted.csv` mit `decision_note` | `data/adopted.csv` (1.565 Zeilen mit `decision_note`) |
| Statische Charts | 164 SVG/PNG, EN/ZH | 17 SVG je Board, EN-Beschriftung, PNG-Download im Browser (Board-Chart und aktueller Scatter) |
| Beitragsweg | Issue-Template | Issue-Template `contribute-data.md` + Feedback-Worker |
| Reproduzierbarkeit | `BUILD.md`, `CONVENTIONS.md`, `DECISIONS.md` | `README.md` + `docs/implementation-guide.md` + `AGENTS.md` + `tests/` |
| Lizenz | MIT, Daten teils CC BY | MIT, Quellen im Datensatz |



## Was noch fehlt (ehrlich)

1. **Eigene Messungen als Evidenzstufe.** `tools/measure-quota/` existiert, ist
   aber nicht an die Zeile gekoppelt (Tier M ist bisher nur Claude Max 20x).
2. **Score-Intervalle im Chart.** OpenDesign liefert 95%-Intervalle, sie stehen
   im Rohdaten-Meta, beeinflussen aber weder Frontier noch Tooltip.
3. **Eigene Ansicht „Monatsmenge".** Die Zahlen stehen als Spalte in jeder
   Ansicht, aber es gibt keine separate Ansicht nur dafür.

Punkt 1 ist Datenarbeit, 2 und 3 sind UI-Arbeit. Nichts davon blockiert die Seite.

## Was besser ist

- **Abdeckung**: 141 Pläne, 1.554 Modellzeilen, 30 Quellen gegen 345 Punkte aus
  einem kuratierten Set.
- **Bedienung**: fünf Ansichten in einer Seite, Suche, Filter-Chips, Rechner,
  Command-Palette, DE/EN, 5 Währungen, mobil als Schublade.
- **Datenschutz**: Privacy je Modell, nicht je Anbieter.
- **Auffindbarkeit**: statische Plan- und Anbieterseiten, Sitemap, Feed,
  `llms.txt`, IndexNow.
- **Nachvollziehbarkeit im Alltag**: täglicher Lauf mit Change-Detection,
  Stale-Warnung in der Kopfzeile, Rückfallstände im Repo.
