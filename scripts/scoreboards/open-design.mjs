/**
 * OpenDesign Arena (https://open-design.ai/llm-arena-for-design/).
 * Die Seite legt ihre Rangliste als <script type="application/json" id="model-rankings-data">
 * ab: 0-100 Durchschnitts-Taskscore (requirements 30 + design quality 70), je Modell
 * zusätzlich Szenario-Zeilen mit 95%-Intervall.
 */
import { jsonScript, slugify, round } from "./lib.mjs";

export const BOARD_ID = "open-design";

export function parse(raw) {
  const rows = jsonScript(String(raw), "model-rankings-data");
  if (!Array.isArray(rows) || !rows.length) throw new Error("OpenDesign: model-rankings-data nicht gefunden");

  const models = [];
  for (const r of rows) {
    const name = String(r?.name ?? "").trim();
    const score = round(typeof r?.score === "number" ? r.score : null, 2);
    if (!name || score === null) continue;
    const scenarios = Array.isArray(r.scenarios)
      ? r.scenarios.filter((s) => s && s.id).map((s) => ({
        id: String(s.id),
        score: round(s.score ?? null, 2),
        ci95: round(s.ci95 ?? null, 2),
        n: s.n ?? null,
      }))
      : [];
    models.push({
      slug: slugify(name),
      name,
      variant: null,
      scores: { [BOARD_ID]: score },
      meta: { maker: r?.maker ?? null, scenarios },
    });
  }
  if (!models.length) throw new Error("OpenDesign: keine Modelle mit Score");
  return { sourceId: "open-design", snapshot: null, snapshotKind: "captured", models };
}

export const PARSER = parse;
