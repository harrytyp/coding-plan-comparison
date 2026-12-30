# Ideenbox vibeplan

Sammelstelle für Post- und Seiten-Ideen. Nichts hier ist beschlossen, nur notiert mit Datenstand 2026-12-30.

## 1. Command Code Goat vs OpenCode Go

Beide kosten rund 10 $ im Monat, beide mit 5h- und Wochenfenster, das interessiert Leute, die zwischen den zwei Agent-Abos schwanken.

- Command Code Goat: 10,78 $ (10 $ + 0,78 $ Karten-/Abwicklungsgebühr), 5h 20 Credits, Woche 50 Credits. Tokens pro Monat in der Historie: 20,97 Mio, also rund 1,95 Mio Tokens pro Dollar.
- OpenCode Go: 10 $, 5h 12 $ Nutzung, Woche 30 $, Monat 60 $. Tokens pro Monat: 68,72 Mio, rund 6,87 Mio Tokens pro Dollar.
- Take: "Für denselben Zehner bekommst du bei OpenCode Go rund 3,4x so viele Tokens." Dazu sagen, dass Command Code Go (1 $) nicht in den Vergleich gehört, weil es keinen API-Zugang hat, und dass die Zahlen auf dem Standard-Nutzungsprofil des Datensatzes beruhen.
- Bildidee: zwei Balken Tokens pro Dollar, darunter die Fenster (5h/Woche) als kleine Skala. Animation später: beide Linien von August bis Dezember (Goat +50 %, OpenCode Go +35 %).

## 2. "Wo gibt es Modell X am günstigsten?"

Reihe und Seiten-Feature: pro Modell die Pläne zeigen, die es enthalten, sortiert nach Preis und nach Requests pro Dollar. Ohne API-lose Pläne (Command Code Go), ohne pausierte, mit Vermerk, wenn nur ein Anbieter es hat.

Beispiele aus dem aktuellen Datensatz (günstigster Plan mit API / beste Rate pro Dollar):
- DeepSeek V4.1 Flash: OpenKodo Lite 4,99 $ / OpenDesign Go 10 $
- Kimi K3.2 Flash: OpenKodo Lite 4,99 $ / OpenDesign Go 10 $
- MiniMax M4: OpenCode Go 10 $ / OpenDesign Go 10 $
- Claude Opus 5.5 und 5.6: Copilot Pro 10 $ für Opus 5.5; Opus 5.6 bei Copilot Pro 10 $
- GLM 5.4: Vercel Token Pass 5 $
- GPT-6.3 Astra: Copilot Pro 10 $ / Command Code Goat 10,78 $
- Gemini 3.1 Pro: Kilo Pass 19 $
- Gemini Neon und Carbon: noch in keinem Plan mit Modellzeile, das ist selbst ein Post ("Highend-Modelle, noch nirgends messbar").

Post-Format: "Where to get <Modell> cheapest" mit einem Screenshot der gefilterten Tabelle, drei Zeilen Text. SEO-Chance, weil Leute genau nach "modell + günstigster plan" suchen. Seiten-Idee: Route `/models/<slug>/` gibt es schon, dort einen Block "Cheapest plans with this model" ergänzen.

## 3. Animierte Grafiken

Siehe `docs/threads-concept.md` Abschnitt 9: Preis-Zeitstrahl, Tokens pro Dollar (Bar-Race), Pläne unter 10 $ über Zeit, neu/weg im Kalender. Daten aus `data/history.jsonl`.
