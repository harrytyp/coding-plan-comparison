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

  // ---- Katalogmodelle auf die Tafeln legen, Tafel für Tafel ----
  // Ein Leaderboard schreibt ein Modell oft anders als der Feed (Datums-Snapshot
  // "…-1017", Suffix "Fast"/"latest", andere Trenner). Die Auflösung war früher
  // alles-oder-nichts pro Slug und riss damit ganze Tafeln mit, sobald eine andere
  // Quelle denselben Slug schon belegt hatte. Jetzt entscheidet jede Tafel für sich:
  // ein direkter Wert gewinnt immer, eine fehlende Tafel wird nur aus genau einem
  // eindeutigen Kandidaten nachgezogen und trägt danach aliasOf + fallback.
  // Mehrere Kandidaten auf einer Tafel heißen nicht raten, die Tafel bleibt leer.
  const keys = Object.keys(scores);
  const resolution = { filled: [], ambiguous: [] };
  if (resolve && keys.length) {
    resolveCatalogBoards(scores, meta, resolve.rows ?? [], resolution, all);
    if (resolution.filled.length) {
      console.log(`[scores] ${resolution.filled.length} Tafelwerte aus Katalog-Auflösung nachgezogen`);
    }
    for (const a of resolution.ambiguous) {
      console.warn(`[scores] ${a.model}: ${a.board} bleibt leer, ${a.candidates.length} datierte Kandidaten (${a.candidates.join(", ")})`);
    }
  }
  // Kuratierte Zuordnungen (data/model-aliases.yml) zuletzt: sie füllen nur, was
  // nach den Regeln offen blieb, und tragen ihre Begründung mit.
  applyCuratedAliases(scores, meta, loadCuratedAliases(root), resolution);
  // In-place-Updates: ein Anbieter behaelt den Modellnamen, der Snapshot aendert
  // sich (DeepSeek V4.1 Flash → 1214). Der neue Snapshot-Wert schlaegt den alten
  // Wert der Basiszeile, alle anderen Tafeln bleiben als Fallback stehen.
  applyLatestAliases(scores, meta, loadLatestAliases(root), resolution);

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

/**
 * Katalogmodell auf jede Tafel abbilden, die es noch nicht hat.
 *
 * Kandidatenbasis je Zeile: der eigene Slug, dann der Familien-Slug (gleiche
 * Gewichte, anderer Servierpfad wie "Fast" oder "latest"), jeweils auch ohne
 * Anbieter-Prefix ("Hy4" vs "tencent-hy4"). Je Tafel gilt:
 *   1. direkter Wert der Basis gewinnt (nie überschreiben)
 *   2. sonst Datums-Snapshot derselben Zeile "<basis>-<3..4 Ziffern>", aber nur
 *      wenn genau einer auf dieser Tafel bewertet ist
 *   3. sonst dieselbe Schreibweise ohne Trennzeichen ("gpt-oss:20b" ↔ "gpt-oss-20b"),
 *      wieder nur bei genau einem Treffer
 *   4. sonst leer lassen und als mehrdeutig melden (kein Raten)
 *
 * Jeder nachgezogene Wert bekommt meta.aliasOf (immer der originale
 * Leaderboard-Key, keine Kette) und fallback: true, damit die Oberfläche ihn
 * mit "~" ausweist. Mutiert scores/meta und protokolliert in resolution.
 */
const SERVE_TOKENS = ["latest", "preview", "exp", "fast", "highspeed", "ultrafast", "ultraspeed", "contributor"];
const PREFIXES = ["tencent-", "alibaba-", "google-", "openai-", "anthropic-", "meta-", "bytedance-", "zhipu-",
  "moonshot-", "amazon-", "nvidia-", "microsoft-", "mistral-"];

export function resolveCatalogBoards(scores, meta, rows, resolution = { filled: [], ambiguous: [] }, all = null) {
  const boards = new Set();
  for (const entry of Object.values(scores)) for (const b of Object.keys(entry ?? {})) boards.add(b);
  if (!boards.size) return resolution;

  // Datums-Snapshots vorab indexieren: "<basis>" → [keys]
  const dated = new Map();
  // Trennzeichen-insensitive Form für Schreibweisen wie "gpt-oss:20b" vs "gpt-oss-20b"
  const compact = new Map();
  for (const key of Object.keys(scores)) {
    const m = /^(.+)-\d{3,8}$/.exec(key);
    if (m) (dated.get(m[1]) ?? dated.set(m[1], []).get(m[1])).push(key);
    const c = key.replace(/[^a-z0-9]/g, "");
    if (c.length >= 4) (compact.get(c) ?? compact.set(c, []).get(c)).push(key);
  }
  const rootOf = (key, board) => meta?.[key]?.[board]?.aliasOf ?? key;

  // Nur Keys, die auf dieser Tafel selbst bewertet und keine Alias-Kopie sind
  // (sonst entstehen Ketten), und die mehrfach nur einmal gezählt werden.
  const uniqueOwned = (cands, board) => [...new Set(cands)]
    .filter((k) => typeof scores[k]?.[board] === "number" && !meta?.[k]?.[board]?.aliasOf);

  // Zeilen kommen pro Plan mehrfach; je Modell+Familie einmal auflösen und
  // Mehrdeutigkeiten einmal melden, sonst rauscht das Build-Log zu.
  const seen = new Set();
  const ambiguousSeen = new Set();
  for (const row of rows) {
    const name = row?.model;
    if (!name) continue;
    const dedupe = `${name}\u0000${row.family ?? ""}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const own = slugify(name);
    const famSlug = row.family ? slugify(row.family) : null;
    // Anbieter-Prefixe sind kein Modellunterschied ("Hy4" vs "tencent-hy4").
    const strip = (s) => { for (const p of PREFIXES) if (s.startsWith(p)) return s.slice(p.length); return s; };
    // Die Familie ist nur eine Kandidatenbasis, wenn das Modell sich von ihr
    // ausschließlich durch Anbieter-Prefix oder Servier-Suffixe unterscheidet
    // ("-fast", "Fast (latest)"). Sonst wären "…-vision-exp" oder "Sonnet 5.5"
    // Fälle für "…-flash" bzw. "Sonnet 5" und würden fremde Werte erben.
    const baseOwn = strip(own);
    const baseFam = famSlug ? strip(famSlug) : null;
    const famOK = baseFam && famSlug !== own
      && (baseFam === baseOwn || new RegExp(`^${baseFam}(-(${SERVE_TOKENS.join("|")}))+$`).test(baseOwn));
    // Verschiedene Schreibweisen derselben Zeile: Anbieter-Prefix vorangestellt
    // ("hy4-flash" → "tencent-hy4-flash") und Servier-Suffix angehängt
    // ("step-5" → "step-5-preview"). Beide sind nur Kandidaten, und der direkte
    // Wert der eigenen Zeile steht immer vorne.
    const variants = [];
    for (const b of [baseOwn, ...(famOK ? [baseFam] : [])]) {
      for (const t of SERVE_TOKENS) variants.push(`${b}-${t}`);
      for (const p of PREFIXES) variants.push(`${p}${b}`);
      // Servier-Suffix hinten abschneiden ("…-ultraspeed" → Basiszeile)
      let stripped = b;
      for (const t of SERVE_TOKENS) if (stripped.endsWith(`-${t}`)) { stripped = stripped.slice(0, -t.length - 1); break; }
      if (stripped !== b) variants.push(stripped);
    }
    const bases = [...new Set([own, baseOwn, ...variants, ...(famOK ? [famSlug, baseFam] : [])].filter(Boolean))];
    const have = scores[own] ?? {};
    const add = [];
    for (const board of boards) {
      if (typeof have[board] === "number") continue;
      // 1. exakter Wert einer Basis (eigener Slug, Familie, ohne Anbieter-Prefix)
      let hit = null;
      for (const base of bases) {
        const v = scores[base]?.[board];
        if (typeof v === "number") {
          // Bei zwei Schreibweisen desselben Modells (hy4 / tencent-hy4) zeigt
          // aliasOf sonst im Kreis auf die Zeile selbst. Dann die Quelle nennen.
          const root = rootOf(base, board);
          hit = { value: v, root: root === own ? base : root };
          break;
        }
      }
      // 2. eindeutiger Datums-Snapshot derselben Zeile
      if (!hit) {
        const uniq = uniqueOwned(bases.flatMap((b) => dated.get(b) ?? []), board);
        if (uniq.length === 1) hit = { value: scores[uniq[0]][board], root: uniq[0] };
        else if (uniq.length > 1 && !ambiguousSeen.has(`${name}\u0000${board}`)) {
          ambiguousSeen.add(`${name}\u0000${board}`);
          resolution.ambiguous.push({ model: name, board, candidates: uniq });
        }
      }
      // 3. gleiche Schreibweise ohne Trennzeichen ("gpt-oss:20b" ↔ "gpt-oss-20b")
      if (!hit) {
        const uniq = uniqueOwned(bases.flatMap((b) => compact.get(b.replace(/[^a-z0-9]/g, "")) ?? []), board);
        if (uniq.length === 1) hit = { value: scores[uniq[0]][board], root: uniq[0] };
      }
      if (hit) add.push([board, hit]);
    }
    if (!add.length) continue;
    const target = (scores[own] ??= {});
    meta[own] = meta[own] ?? {};
    for (const [board, hit] of add) {
      target[board] = hit.value;
      meta[own][board] = { ...(meta[own][board] ?? {}), aliasOf: hit.root, fallback: true };
      resolution.filled.push({ model: name, board, value: hit.value, aliasOf: hit.root });
    }
    if (all && all[add[0][1].root]) all[own] = all[[...new Set(add.map(([, h]) => h.root))][0]];
  }
  return resolution;
}

/** Kuratierte Zuordnungen aus data/model-aliases.yml (optional, ohne Datei leer). */
function loadCuratedAliases(root) {
  try {
    const doc = parseYaml(readFileSync(join(root, "data/model-aliases.yml"), "utf8"));
    return (doc?.aliases ?? []).filter((a) => a?.key && a?.aliasOf)
      .map((a) => ({ key: slugify(a.key), aliasOf: slugify(a.aliasOf), note: a.note ?? null }));
  } catch { return []; }
}

/**
 * Kuratierte Zuordnung anwenden: nur fehlende Tafeln, nur wenn der Zielkey
 * existiert. Jeder übernommene Wert bekommt aliasOf + fallback + note.
 */
export function applyCuratedAliases(scores, meta, aliases, resolution = { filled: [], ambiguous: [] }) {
  for (const { key, aliasOf, note } of aliases ?? []) {
    const src = scores[aliasOf];
    if (!src) {
      console.warn(`[scores] model-aliases: ${key} → ${aliasOf} fehlt im Leaderboard, übersprungen`);
      continue;
    }
    const target = (scores[key] ??= {});
    meta[key] = meta[key] ?? {};
    for (const [board, value] of Object.entries(src)) {
      if (typeof target[board] === "number") continue;
      target[board] = value;
      meta[key][board] = { ...(meta[key][board] ?? {}), aliasOf, fallback: true, ...(note ? { note } : {}) };
      resolution.filled.push({ model: key, board, value, aliasOf, curated: true });
    }
  }
  return resolution;
}

/** In-place-Updates: key bleibt der Modellname, snapshot ist der neue Leaderboard-Key. */
function loadLatestAliases(root) {
  try {
    const doc = parseYaml(readFileSync(join(root, "data/model-aliases.yml"), "utf8"));
    return (doc?.latest ?? []).filter((a) => a?.key && a?.snapshot)
      .map((a) => ({ key: slugify(a.key), snapshot: slugify(a.snapshot), note: a.note ?? null }));
  } catch { return []; }
}

/**
 * Neuen Snapshot-Wert auf die Namenszeile schreiben. Anders als die kuratierten
 * Aliase darf das einen alten Fallback UND einen veralteten direkten Wert der
 * Basiszeile ersetzen; Tafeln, die der neue Snapshot noch nicht hat, bleiben.
 */
export function applyLatestAliases(scores, meta, latest, resolution = { filled: [], ambiguous: [] }) {
  for (const { key, snapshot, note } of latest ?? []) {
    const src = scores[snapshot];
    if (!src) {
      console.warn(`[scores] model-aliases latest: ${key} → ${snapshot} fehlt im Leaderboard, übersprungen`);
      continue;
    }
    const target = (scores[key] ??= {});
    meta[key] = meta[key] ?? {};
    for (const [board, value] of Object.entries(src)) {
      if (typeof value !== "number") continue;
      if (meta[snapshot]?.[board]?.aliasOf) continue; // nur eigene Werte des Snapshots
      target[board] = value;
      meta[key][board] = { ...(meta[key][board] ?? {}), aliasOf: snapshot, fallback: true, ...(note ? { note } : {}) };
      resolution.filled.push({ model: key, board, value, aliasOf: snapshot, latest: true });
    }
  }
  return resolution;
}

function slugify(s) {
  return String(s).toLowerCase().replace(/\./g, "-").replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "").replace(/-+/g, "-").replace(/^-|-$/g, "");
}
