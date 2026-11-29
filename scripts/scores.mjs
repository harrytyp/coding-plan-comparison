/**
 * Score-Boards zusammenführen.
 *
 * Quellen (alle optional, jede liefert `models: [{slug, name, variant, scores}]`):
 *   parsed/aa-models.json          → 12 Boards von Artificial Analysis
 *   parsed/open-design-arena.json  → OpenDesign Arena
 *   parsed/deepswe.json            → DeepSWE v1.1
 *   parsed/terminal-bench.json     → Terminal-Bench (offiziell)
 *   parsed/llm-stats-indexes.json  → LLM Stats (bestehendes Board)
 *
 * Ergebnis:
 *   boards   Anzeige-Metadaten + Snapshot + Abdeckung (aus data/scoreboards.yml)
 *   scores   slug → board → bester Wert
 *   meta     slug → board → { variant, aliasOf } (nur wenn nötig)
 *   all      slug → board → [[wert, variante], …] wenn es mehrere Konfigurationen gibt
 *
 * Kein Raten: fehlt eine Quelle, fehlt ihr Board. Undisclosed bleibt leer.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseYaml } from "./yaml.mjs";

const SOURCES = [
  { id: "aa-models", file: "aa-models.json", kind: "captured" },
  { id: "open-design-arena", file: "open-design-arena.json", kind: "captured" },
  { id: "deepswe", file: "deepswe.json", kind: "captured" },
  { id: "terminal-bench", file: "terminal-bench.json", kind: "captured" },
  { id: "llm-stats-indexes", file: "llm-stats-indexes.json", kind: "captured", board: "llm-stats" },
];

function readJson(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}

/** Datum (YYYY-MM-DD) des Snapshots einer Quelle aus dem Fetch-Manifest. */
function manifestDate(root, id) {
  const m = readJson(join(root, "cache/manifest.json"));
  const at = m?.sources?.[id]?.fetchedAt;
  if (!at) return null;
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export function loadScores(root, resolve) {
  const reg = parseYaml(readFileSync(join(root, "data/scoreboards.yml"), "utf8")).boards ?? [];
  const byId = new Map(reg.map((b) => [b.id, b]));

  const models = []; // {slug, name, variant, scores, source}
  const versions = new Map(); // source-id → Versionslabel der Quelle
  for (const src of SOURCES) {
    const p = readJson(join(root, "parsed", src.file));
    if (!p) continue;
    if (p.version) versions.set(src.id, p.version);
    if (src.board) {
      // Bestehendes Format (LLM Stats): {scores: {slug: {intelligence}}}
      for (const [slug, s] of Object.entries(p.scores ?? {})) {
        if (typeof s?.intelligence !== "number") continue;
        models.push({ slug, name: s.name ?? slug, variant: null, scores: { [src.board]: s.intelligence }, source: src.id });
      }
      continue;
    }
    for (const m of p.models ?? []) {
      // Zwei Parser-Formen: {scores:{board:wert}} (AA, OpenDesign) oder
      // {score:wert} mit boardId am Dokument (DeepSWE, Terminal-Bench).
      const scores = m?.scores && typeof m.scores === "object"
        ? m.scores
        : (typeof m?.score === "number" ? { [p.boardId ?? src.board]: m.score } : null);
      const slug = m?.slug ?? slugify(m?.name ?? "");
      if (!slug || !scores) continue;
      models.push({ slug, name: m.name ?? slug, variant: m.variant ?? m?.meta?.harness ?? null, scores, source: src.id });
    }
  }

  // ---- pro slug/board: bester Wert + alle Varianten ----
  const buckets = new Map(); // slug → board → [{v, variant}]
  for (const m of models) {
    for (const [board, v] of Object.entries(m.scores)) {
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      if (!buckets.has(m.slug)) buckets.set(m.slug, new Map());
      const boards = buckets.get(m.slug);
      if (!boards.has(board)) boards.set(board, []);
      boards.get(board).push({ v, variant: m.variant });
    }
  }

  const scores = {};
  const meta = {};
  const all = {};
  const coverage = new Map(); // board → Anzahl Modelle
  const boardSource = new Map(); // board → Quelle (für Snapshot und Version)
  for (const m of models) {
    for (const [board, v] of Object.entries(m.scores)) {
      if (!boardSource.has(board)) boardSource.set(board, m.source);
    }
  }
  for (const [slug, boards] of buckets) {
    for (const [board, list] of boards) {
      // "beste Konfiguration" = höchster Wert; alle Boards sind higher-is-better
      list.sort((a, b) => b.v - a.v || String(a.variant ?? "").localeCompare(String(b.variant ?? "")));
      const best = list[0];
      (scores[slug] ??= {})[board] = best.v;
      coverage.set(board, (coverage.get(board) ?? 0) + 1);
      if (list.length > 1) {
        const distinct = [];
        for (const e of list) if (!distinct.some((d) => d[0] === e.v)) distinct.push([e.v, e.variant]);
        if (distinct.length > 1) (all[slug] ??= {})[board] = distinct;
      }
      if (best.variant) ((meta[slug] ??= {})[board] = { variant: best.variant });
    }
  }

  // ---- Alias-Auflösung für Katalogmodelle, die das Leaderboard anders schreibt ----
  // Jeder Treffer zeigt auf den Original-Key (nie auf einen anderen Alias), damit
  // Ketten und Versionssprünge ausgeschlossen sind.
  const keys = Object.keys(scores);
  if (resolve && keys.length) {
    const probe = Object.fromEntries(keys.map((k) => [k, {}]));
    for (const row of resolve.rows) {
      const name = row.model;
      if (!name) continue;
      const direct = slugify(name);
      if (scores[direct]) continue;
      const match = resolve.fuzzy(name, row.family, probe);
      if (!match) continue;
      const rootSlug = meta[match]?.aliasOf ?? match;
      const src = scores[rootSlug];
      if (!src) continue;
      scores[direct] = { ...src };
      meta[direct] = meta[direct] ?? {};
      for (const board of Object.keys(src)) {
        meta[direct][board] = { ...(meta[direct][board] ?? {}), aliasOf: rootSlug, fallback: true };
      }
      if (all[rootSlug]) all[direct] = all[rootSlug];
    }
  }

  // ---- Board-Metadaten + Snapshot + Abdeckung ----
  const boards = [];
  for (const b of reg) {
    const count = coverage.get(b.id) ?? 0;
    if (!count) continue; // kein Datenbestand → Board nicht anzeigen
    const srcId = boardSource.get(b.id) ?? (SOURCES.find((s) => s.board === b.id || s.id === b.id)?.id);
    boards.push({
      id: b.id,
      label: b.label,
      labelDe: b.labelDe ?? b.label,
      unit: b.unit ?? "score",
      decimals: b.decimals ?? 1,
      min: b.min ?? 0,
      max: b.max ?? 100,
      group: b.group ?? null,
      source: b.source ?? null,
      sourceLabel: b.sourceLabel ?? null,
      note: b.note ?? null,
      version: versions.get(srcId) ?? null,
      modelCount: count,
      snapshot: manifestDate(root, srcId),
      snapshotKind: "captured",
    });
  }

  return { boards, scores, meta, all };
}

function slugify(s) {
  return String(s).toLowerCase().replace(/\./g, "-").replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
}
