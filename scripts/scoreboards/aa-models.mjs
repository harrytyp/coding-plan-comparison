/**
 * Artificial Analysis: Modell-Leaderboard (https://artificialanalysis.ai/leaderboards/models).
 * Die Seite liefert `initialModels` als Next.js-Flight-Payload mit einem Score je
 * Benchmark und Modell-Konfiguration (Reasoning-Effort steckt im `suffix`).
 *
 * Ein Modell erscheint mehrfach (z.B. Claude Sonnet 5.5 high/medium). Jede Zeile
 * bleibt als Konfiguration erhalten; die Auswahl "beste Konfiguration" macht der Build.
 *
 * Skalen: der Intelligence Index ist bereits 0-100, alle Einzel-Evals liegen als
 * Anteil 0-1 vor und werden hier auf Prozent gebracht.
 */
import { nextFlight, jsonArrayAfter, slugify, round } from "./lib.mjs";

// boardId → [Feld in `scores` bzw. Top-Level, Faktor]
export const AA_BOARDS = {
  "aa-intelligence": ["intelligenceIndex", 1],
  // Seit Intelligence Index v5.0.2 (Dezember 2026) ersetzt Terminal-Bench 4.1
  // die 4.0 im Index. Die 4.0 liefert AA nur noch als Altbestand (weniger Modelle).
  "tb4-aa": ["terminalbench-4-1", 100],
  "tbench-hard": ["terminalbench-hard", 100],
  hle: ["hle-diamond", 100],
  gpqa: ["gpqa-diamond", 100],
  tau2: ["tau2-bench", 100],
  ifbench: ["ifbench", 100],
  critpt: ["critpt", 100],
  "aa-lcr": ["artificial-analysis-long-context-reasoning", 100],
  frontiercode: ["frontiercode-2-0", 100],
  scicode: ["scicode", 100],
  livecodebench: ["livecodebench", 100],
};

// Fassung der Intelligence Index aus der Payload. Strukturell steht sie in den
// generalEvaluations ("name": "Artificial Analysis Intelligence Index v5.0.2");
// Blog-Titel nennen aeltere Fassungen (v4.1, v4.2, v4.3), deshalb wird zuerst die
// Evaluations-Stelle gelesen und erst als Rueckfall die hoechste Fundstelle genommen.
export function indexVersion(raw) {
  const text = String(raw).replace(/\\"/g, '"');
  const tagged = /"name"\s*:\s*"Artificial Analysis Intelligence Index v(\d+\.\d+(?:\.\d+)?)"/.exec(text);
  if (tagged) return tagged[1];
  const all = [...text.matchAll(/Artificial Analysis Intelligence Index v(\d+(?:\.\d+)*)/g)]
    .map((m) => m[1])
    .sort((a, b) => {
      const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
      for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pb[i] ?? 0) - (pa[i] ?? 0);
      }
      return 0;
    });
  return all[0] ?? null;
}

export function parse(raw) {
  const flight = nextFlight(String(raw));
  const rows = jsonArrayAfter(flight, "initialModels");
  if (!rows || !rows.length) throw new Error("AA: initialModels nicht gefunden");

  const models = [];
  for (const m of rows) {
    const slug = slugify(m?.release?.slug ?? m?.shortName ?? m?.name ?? "");
    if (!slug) continue;
    const base = String(m?.release?.name ?? m?.name ?? "").trim();
    if (!base) continue;
    // Variante = der Teil des Anzeigenamens, der über den Release-Namen hinausgeht
    const full = String(m?.name ?? "");
    let variant = m?.suffix ? String(m.suffix) : "";
    if (!variant && full.startsWith(base) && full.length > base.length) {
      variant = full.slice(base.length).replace(/^[\s,(-]+|[\s)]+$/g, "");
    }
    const scores = {};
    for (const [board, [field, factor]] of Object.entries(AA_BOARDS)) {
      const rawVal = factor === 1 ? m?.[field] : m?.scores?.[field];
      const v = round(typeof rawVal === "number" ? rawVal * factor : null, 4);
      if (v !== null) scores[board] = v;
    }
    if (!Object.keys(scores).length) continue;
    models.push({
      slug,
      name: base,
      variant: variant || null,
      scores,
      meta: {
        creator: m?.modelCreatorName ?? null,
        openWeights: m?.isOpenWeights === true,
        deprecated: m?.deprecated === true,
        indexCostPerTask: round(m?.intelligenceIndexCostPerTask ?? null, 4),
      },
    });
  }
  if (!models.length) throw new Error("AA: keine Modelle mit Scores");
  return {
    sourceId: "aa-models",
    version: indexVersion(raw),
    snapshot: null,
    snapshotKind: "captured",
    models,
  };
}

export const PARSER = parse;
