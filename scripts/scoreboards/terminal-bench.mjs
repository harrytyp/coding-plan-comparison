/**
 * Terminal-Bench Leaderboard (https://www.tbench.ai/).
 *
 * Die Homepage ist serverseitig gerendert und liefert zwei unabhängige Quellen:
 *
 *  1. Next.js-Flight-Payload (`leaderboard`-Objekt mit `rows[]`): 65 Läufe,
 *     je Lauf `metadata.model_display.label`, `metadata.reasoning_effort`,
 *     `metadata.agent_display.label`, `metrics.accuracy` (Prozent, 0-100),
 *     `metrics.total_cost_usd`, `metrics.output_tokens`, `metrics.n_trials`.
 *     Das ist die vollständige und exakte Quelle (71.21 statt gerundeter 71.2).
 *
 *  2. HTML-Tabelle in `#terminal-bench-leaderboard-export`: nur die 52 Modelle
 *     mit ihrem besten Lauf (ein Lauf je Modell), Werte gerundet ("71.2%",
 *     "$2.0k", "3.3B"). Wird nur als Fallback genutzt.
 *
 * Benchmark-Version: das Leaderboard heißt `4-1-0` mit Titel
 * `Terminal-Bench 4.1` (Stand 2026-11-18). Achtung: der "View the tasks"-Link
 * zeigt auf die Harbor-Dataset-Version 5
 * (hub.harborframework.com/datasets/terminal-bench/terminal-bench/5),
 * das Leaderboard selbst berichtet aber 4.1. Die Version wird deshalb aus dem
 * Leaderboard-Objekt gelesen, nicht aus dem Link.
 *
 * Ein Modell kann mehrfach auftreten (z.B. GPT-6 Astra mit high und xhigh);
 * die Konfiguration steckt in `meta.effort`. Deduplizieren ist Aufgabe des Builds.
 */
import { nextFlight, jsonArrayAfter, round } from "./lib.mjs";

export const BOARD_ID = "terminal-bench";

/** Zellen einer Tabellenzeile → Text ohne Tags/SVGs. */
function cellText(html) {
  return String(html)
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

/** "71.2% ± 2.9%" → 71.2 ; "65.8 %" → 65.8 ; sonst null. */
function percent(text) {
  const m = String(text).match(/(\d+(?:[.,]\d+)?)\s*%/);
  if (!m) return null;
  const v = Number(m[1].replace(",", "."));
  return Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
}

/** Anzeigename "Opus 5.5 ( max )" → { name: "Opus 5.5", effort: "max" }. */
function splitNameEffort(text) {
  const s = String(text).replace(/\s+/g, " ").trim();
  const m = s.match(/^(.*?)\s*\(\s*(none|low|medium|high|xhigh|max)\s*\)\s*$/i);
  if (m) return { name: m[1].trim(), effort: m[2].toLowerCase() };
  return { name: s, effort: null };
}

/** Fallback: HTML-Tabelle. Nur gerundete Werte, Kosten sind nicht exakt rekonstruierbar. */
function parseTable(html) {
  const anchor = html.indexOf("terminal-bench-leaderboard-export");
  if (anchor < 0) return [];
  const start = html.indexOf("<table", anchor);
  const end = start < 0 ? -1 : html.indexOf("</table>", start);
  if (start < 0 || end < 0) return [];
  const table = html.slice(start, end);

  const models = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = rowRe.exec(table))) {
    const cells = [];
    const cellRe = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi;
    let c;
    while ((c = cellRe.exec(m[1]))) cells.push(cellText(c[1]));
    if (cells.length < 4) continue;
    if (/^rank$/i.test(cells[0])) continue; // Kopfzeile
    const { name, effort } = splitNameEffort(cells[1]);
    const score = percent(cells[3]);
    if (!name || score === null) continue;
    models.push({
      name,
      score: round(score, 2),
      meta: {
        costUsd: null, // Tabelle zeigt nur "$2.0k" – exakter Wert nicht ableitbar
        outTokens: null, // "TOKENS" ist die Gesamtsumme, nicht Output-Tokens
        steps: null, // in 4.1 nicht berichtet
        harness: cells[2] || null,
        effort,
      },
    });
  }
  return models;
}

export function parse(raw) {
  const html = String(raw ?? "");

  const flight = nextFlight(html);

  // --- Version + Snapshot aus dem Leaderboard-Objekt -----------------------
  const lbAt = flight.indexOf('"leaderboard":{');
  const rowsAt = lbAt >= 0 ? flight.indexOf('"rows":[', lbAt) : -1;
  const head = lbAt >= 0 ? flight.slice(lbAt, rowsAt > lbAt ? rowsAt : undefined) : "";

  let version = null;
  const titleMatch = head.match(/"title"\s*:\s*"Terminal-Bench\s+([0-9]+(?:\.[0-9]+)*)"/)
    ?? flight.match(/"title"\s*:\s*"Terminal-Bench\s+([0-9]+(?:\.[0-9]+)*)"/);
  if (titleMatch) {
    version = titleMatch[1];
  } else {
    const nameMatch = head.match(/"name"\s*:\s*"(\d+(?:-\d+)+)"/);
    if (nameMatch) version = nameMatch[1].split("-").filter(Boolean).join(".");
  }
  if (!version) {
    const htmlMatch = html.match(/Terminal-Bench\s+([0-9]+(?:\.[0-9]+)*)/);
    if (htmlMatch) version = htmlMatch[1];
  }

  let snapshot = null;
  const upd = head.match(/"updated_at"\s*:\s*"(\d{4}-\d{2}-\d{2})/);
  if (upd) {
    snapshot = upd[1];
  } else {
    const deh = flight.match(/"dehydratedAt"\s*:\s*(\d{10,13})/);
    if (deh) {
      const d = new Date(Number(deh[1]));
      if (!Number.isNaN(d.getTime())) snapshot = d.toISOString().slice(0, 10);
    }
  }

  // --- Zeilen aus dem Flight-Payload --------------------------------------
  const models = [];
  const rows = lbAt >= 0 ? jsonArrayAfter(flight.slice(lbAt), "rows") : null;
  if (Array.isArray(rows)) {
    for (const r of rows) {
      if (!r || typeof r !== "object") continue;
      const md = r.metadata ?? {};
      const mt = r.metrics ?? {};
      const label = md?.model_display?.label ?? md?.model_display ?? md?.model;
      const name = typeof label === "string" ? label.trim() : "";
      const score = typeof mt.accuracy === "number" ? mt.accuracy : null;
      if (!name || score === null || !Number.isFinite(score) || score < 0 || score > 100) continue;
      const harness = md?.agent_display?.label ?? md?.agent_display ?? null;
      models.push({
        name,
        score: round(score, 2),
        meta: {
          costUsd: typeof mt.total_cost_usd === "number" ? round(mt.total_cost_usd, 2) : null,
          outTokens: typeof mt.output_tokens === "number" ? mt.output_tokens : null,
          steps: typeof mt.steps === "number" ? mt.steps : null,
          harness: typeof harness === "string" && harness.trim() ? harness.trim() : null,
          effort: typeof md.reasoning_effort === "string" ? md.reasoning_effort.trim() : null,
        },
      });
    }
  }

  if (!models.length) models.push(...parseTable(html));
  if (!models.length) throw new Error("Terminal-Bench: keine Modelle mit Pass@1 gefunden");
  if (!version) version = "4.1";

  return { boardId: BOARD_ID, version, snapshot, models };
}

export const PARSER = parse;
