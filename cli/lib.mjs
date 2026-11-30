// vibeplan-cli — query the Vibeplan coding-plan dataset.
// Node built-ins only. No runtime dependencies.
import { readFile, writeFile, mkdir, rename, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

export const DEFAULT_URL = "https://vibeplan.cc/data/latest.json";
export const CACHE_DIR = path.join(os.tmpdir(), "vibeplan-cli");
export const CACHE_FILE = path.join(CACHE_DIR, "latest.json");
export const CACHE_META = path.join(CACHE_DIR, "latest.meta.json");
const FETCH_TIMEOUT_MS = 20_000;

/** Repo-local dataset (../public/data/latest.json relative to this file). */
export function bundledDatasetPath() {
  return fileURLToPath(new URL("../public/data/latest.json", import.meta.url));
}

/**
 * Pick a source when the user did not pass --dataset:
 * VIBEPLAN_DATASET, then ./public/data/latest.json in the cwd, then the
 * bundled repo copy, then the public URL.
 */
export function defaultSource(cwd = process.cwd()) {
  if (process.env.VIBEPLAN_DATASET) return process.env.VIBEPLAN_DATASET;
  const inCwd = path.join(cwd, "public", "data", "latest.json");
  if (existsSync(inCwd)) return inCwd;
  const bundled = bundledDatasetPath();
  if (existsSync(bundled)) return bundled;
  return DEFAULT_URL;
}

export function isUrl(source) {
  return /^https?:\/\//i.test(String(source ?? ""));
}

function assertDataset(data, source) {
  const ok =
    data &&
    typeof data === "object" &&
    Array.isArray(data.plans) &&
    Array.isArray(data.scoreBoards) &&
    data.scores &&
    typeof data.scores === "object";
  if (!ok) {
    const version =
      data && typeof data === "object" && data.schemaVersion != null
        ? `schemaVersion ${data.schemaVersion}`
        : "no schemaVersion";
    throw new Error(
      `dataset at "${source}" is not a Vibeplan dataset (${version}; ` +
        `this CLI needs schemaVersion 3 with plans[], scoreBoards[], scores{})`
    );
  }
  return data;
}

function metaFileFor(cacheFile) {
  if (cacheFile === CACHE_FILE) return CACHE_META;
  return `${cacheFile}.meta.json`;
}

async function readCacheAt(cacheFile) {
  if (!existsSync(cacheFile)) return null;
  try {
    const raw = await readFile(cacheFile, "utf8");
    const data = assertDataset(JSON.parse(raw), cacheFile);
    let meta = {};
    try {
      meta = JSON.parse(await readFile(metaFileFor(cacheFile), "utf8"));
    } catch {
      /* meta is optional */
    }
    return { data, meta };
  } catch {
    return null;
  }
}

async function writeCache(cacheFile, url, data) {
  const body = JSON.stringify(data);
  const tmp = `${cacheFile}.${process.pid}.tmp`;
  await mkdir(path.dirname(cacheFile), { recursive: true });
  await writeFile(tmp, body, "utf8");
  await rename(tmp, cacheFile);
  const meta = {
    url,
    fetchedAt: new Date().toISOString(),
    generatedAt: data.generatedAt ?? null,
    bytes: Buffer.byteLength(body),
  };
  await writeFile(metaFileFor(cacheFile), JSON.stringify(meta, null, 2), "utf8");
  return meta;
}

async function fetchDataset(url, fetchImpl) {
  if (typeof fetchImpl !== "function") {
    throw new Error("no fetch implementation available (Node >= 20 required)");
  }
  const res = await fetchImpl(url, {
    headers: { accept: "application/json", "user-agent": "vibeplan-cli" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText || ""}`.trim());
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("response was not valid JSON");
  }
  return assertDataset(data, url);
}

/**
 * Load the dataset from a local path or an https URL.
 *
 * Returns { data, meta } where meta = { source, fromCache, cachedAt, warning }.
 * With { offline: true } only the temp-dir cache is used. On network failure the
 * cache is used as a fallback and meta.warning explains what happened.
 * Throws a single, explicit Error when no source works.
 */
export async function loadDataset(source, options = {}) {
  const {
    offline = false,
    cacheFile = CACHE_FILE,
    fetchImpl = globalThis.fetch,
  } = options;
  const resolved = source ? String(source) : defaultSource(options.cwd);

  if (offline) {
    const cached = await readCacheAt(cacheFile);
    if (cached) {
      return {
        data: cached.data,
        meta: {
          source: resolved,
          fromCache: true,
          cachedAt: cached.meta.fetchedAt ?? null,
          warning: null,
        },
      };
    }
    throw new Error(
      `offline mode: no cached dataset at "${cacheFile}". ` +
        `Run once without --offline (and with network access), or pass --dataset <path>`
    );
  }

  if (isUrl(resolved)) {
    try {
      const data = await fetchDataset(resolved, fetchImpl);
      let warning = null;
      try {
        await writeCache(cacheFile, resolved, data);
      } catch (err) {
        warning = `could not write offline cache: ${err.message}`;
      }
      return {
        data,
        meta: {
          source: resolved,
          fromCache: false,
          cachedAt: new Date().toISOString(),
          warning,
        },
      };
    } catch (err) {
      const cached = await readCacheAt(cacheFile);
      if (cached) {
        return {
          data: cached.data,
          meta: {
            source: resolved,
            fromCache: true,
            cachedAt: cached.meta.fetchedAt ?? null,
            warning: `network fetch failed (${err.message}); using cached copy from ${cached.meta.fetchedAt ?? "unknown time"}`,
          },
        };
      }
      throw new Error(
        `could not fetch "${resolved}": ${err.message}. ` +
          `No offline cache at "${cacheFile}" either. ` +
          `Check the network, or pass --dataset <path-to-latest.json>`,
        { cause: err }
      );
    }
  }

  const file = path.resolve(resolved);
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error("not a regular file");
    const raw = await readFile(file, "utf8");
    let data;
    try {
      data = JSON.parse(raw);
    } catch (err) {
      throw new Error(`invalid JSON: ${err.message}`, { cause: err });
    }
    assertDataset(data, file);
    return {
      data,
      meta: { source: file, fromCache: false, cachedAt: null, warning: null },
    };
  } catch (err) {
    if (err.code === "ENOENT") {
      throw new Error(
        `dataset not found at "${file}". ` +
          `Pass --dataset <path|url>, or run once with network access to fill the offline cache at "${cacheFile}"`
      );
    }
    if (/^dataset at|^invalid JSON/.test(err.message)) throw err;
    throw new Error(`could not read "${file}": ${err.message}`, { cause: err });
  }
}

/* ------------------------------------------------------------------ */
/* score resolution                                                    */
/* ------------------------------------------------------------------ */

export function slugify(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/\./g, "-")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

const compact = (s) => String(s).replace(/[^a-z0-9]/g, "");
const words = (s) => String(s).split(/[\s-]+/).filter(Boolean);
const NAME_PREFIXES = ["tencent ", "alibaba ", "google ", "openai ", "anthropic ", "meta "];

/** Candidate slugs for a model row, mirroring the site's matcher. */
export function scoreCandidates(modelName, family) {
  const raw = String(modelName || family || "").toLowerCase();
  if (!raw) return [];
  const out = [slugify(raw)];
  if (family) out.push(slugify(family));

  const noParen = raw.replace(/\([^)]*\)/g, "").trim();
  if (noParen !== raw) out.push(slugify(noParen));
  for (const p of NAME_PREFIXES) {
    if (noParen.startsWith(p)) out.push(slugify(noParen.slice(p.length)));
  }
  const noSuffix = noParen
    .replace(/\s+(contributor|preview|highspeed|fast|latest|exp)\s*$/i, "")
    .trim();
  if (noSuffix !== noParen) out.push(slugify(noSuffix));
  const noDate = noParen.replace(/[\s-]+\d{4}$/, "").trim();
  if (noDate !== noParen) out.push(slugify(noDate));
  const parts = words(noParen);
  while (parts.length > 2) {
    parts.pop();
    out.push(slugify(parts.join(" ")));
  }
  return [...new Set(out.filter(Boolean))];
}

/** Resolve a model row to a key in dataset.scores, or null. */
export function resolveScoreKey(dataset, modelName, family) {
  const scores = dataset?.scores ?? {};
  const keys = Object.keys(scores);
  if (!keys.length) return null;
  const cands = scoreCandidates(modelName, family);
  for (const c of cands) if (scores[c]) return c;
  for (const c of cands) {
    const cc = compact(c);
    if (cc.length >= 4) {
      const hit = keys.find((k) => compact(k) === cc);
      if (hit) return hit;
    }
  }
  for (const c of cands) {
    const hit = keys
      .filter((k) => k === c || k.startsWith(c + "-") || c.startsWith(k + "-"))
      .sort((a, b) => a.length - b.length)[0];
    if (hit) return hit;
  }
  let best = null;
  let bestOverlap = 0;
  const rawWords = words(String(modelName || "").toLowerCase());
  for (const k of keys) {
    const overlap = words(k).filter((w) => w.length > 1 && rawWords.includes(w)).length;
    if (overlap >= 2 && overlap > bestOverlap) {
      bestOverlap = overlap;
      best = k;
    }
  }
  return best;
}

export function findBoard(dataset, boardId) {
  const board = (dataset.scoreBoards ?? []).find((b) => b.id === boardId);
  if (board) return board;
  const ids = (dataset.scoreBoards ?? []).map((b) => b.id).join(", ");
  throw new Error(`unknown board "${boardId}". Available boards: ${ids}`);
}

/* ------------------------------------------------------------------ */
/* queries                                                             */
/* ------------------------------------------------------------------ */

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Flatten plan model rows into comparable rows, joined with board scores.
 * Filters: { board, maxUsd, minScore, model, provider }.
 */
export function buildRows(dataset, filters = {}) {
  const { board: boardId, maxUsd, minScore, model, provider } = filters;
  if (minScore != null && !boardId) {
    throw new Error("--min-score requires --board <id> (a score only exists per board)");
  }
  const board = boardId ? findBoard(dataset, boardId) : null;
  const providerNeedle = provider ? String(provider).toLowerCase() : null;
  const modelNeedle = model ? String(model).toLowerCase() : null;
  const rows = [];

  for (const plan of dataset.plans ?? []) {
    if (providerNeedle && !String(plan.provider ?? "").toLowerCase().includes(providerNeedle)) {
      continue;
    }
    const monthlyUsd = num(plan.price?.monthlyUsd);
    for (const mr of plan.modelRows ?? []) {
      if (modelNeedle) {
        const hay = `${mr.model ?? ""} ${mr.family ?? ""}`.toLowerCase();
        if (!hay.includes(modelNeedle)) continue;
      }
      const realUsd = num(mr.realUsdPerMtok);
      if (maxUsd != null && (realUsd == null || realUsd > maxUsd)) continue;
      const key = board ? resolveScoreKey(dataset, mr.model, mr.family) : null;
      const score = board && key ? num(dataset.scores?.[key]?.[board.id]) : null;
      if (minScore != null && (score == null || score < minScore)) continue;
      const meta = key && board ? dataset.scoreMeta?.[key]?.[board.id] : null;
      rows.push({
        boardId: board ? board.id : null,
        planId: plan.id,
        plan: plan.name ?? plan.id,
        provider: plan.provider ?? null,
        model: mr.model ?? null,
        family: mr.family ?? null,
        score,
        scoreKey: key,
        variant: meta?.variant ?? null,
        realUsdPerMtok: realUsd,
        monthlyUsd,
        currency: plan.price?.currency ?? "USD",
        confidence: mr.confidence ?? null,
        dataTier: plan.dataTier ?? null,
      });
    }
  }
  return rows;
}

/** Sort helper: null real price last. */
function byRealPrice(a, b) {
  const av = a.realUsdPerMtok;
  const bv = b.realUsdPerMtok;
  if (av == null && bv == null) return compareText(a, b);
  if (av == null) return 1;
  if (bv == null) return -1;
  if (av !== bv) return av - bv;
  const as = a.score ?? -Infinity;
  const bs = b.score ?? -Infinity;
  if (as !== bs) return bs - as;
  return compareText(a, b);
}

function compareText(a, b) {
  const x = `${a.planId}\u0000${a.model}`;
  const y = `${b.planId}\u0000${b.model}`;
  return x < y ? -1 : x > y ? 1 : 0;
}

/**
 * Cheapest real price per million tokens, ascending.
 * Rows without a positive, comparable real price are dropped.
 */
export function price(dataset, options = {}) {
  const boardId = options.board;
  const board = findBoard(dataset, boardId);
  const rows = buildRows(dataset, { ...options, board: boardId })
    .filter((r) => r.realUsdPerMtok != null && r.realUsdPerMtok > 0)
    .sort(byRealPrice);
  return { board, rows };
}

/**
 * Highest score per real dollar (score / realUsdPerMtok), descending.
 * Free tiers (real price 0) are excluded: score/$ is undefined there.
 */
export function top(dataset, options = {}) {
  const boardId = options.board;
  const board = findBoard(dataset, boardId);
  const n = options.n ?? 10;
  if (!Number.isInteger(n) || n <= 0) throw new Error("--n must be a positive integer");
  const base = buildRows(dataset, { ...options, board: boardId });
  const eligible = base.filter(
    (r) => r.score != null && r.realUsdPerMtok != null && r.realUsdPerMtok > 0
  );
  const rows = eligible
    .map((r) => ({ ...r, scorePerUsd: r.score / r.realUsdPerMtok }))
    .sort((a, b) => {
      if (b.scorePerUsd !== a.scorePerUsd) return b.scorePerUsd - a.scorePerUsd;
      if ((b.score ?? 0) !== (a.score ?? 0)) return (b.score ?? 0) - (a.score ?? 0);
      return compareText(a, b);
    })
    .slice(0, n);
  return { board, rows, considered: eligible.length };
}

/** Plan list with fee, model count and cheapest comparable real price. */
export function plans(dataset, options = {}) {
  const needle = options.provider ? String(options.provider).toLowerCase() : null;
  const rows = (dataset.plans ?? [])
    .filter(
      (p) => !needle || String(p.provider ?? "").toLowerCase().includes(needle)
    )
    .map((p) => {
      const real = (p.modelRows ?? [])
        .map((r) => num(r.realUsdPerMtok))
        .filter((v) => v != null && v > 0);
      const cheapest = real.length ? Math.min(...real) : null;
      const cheapestRow = cheapest
        ? (p.modelRows ?? []).find((r) => num(r.realUsdPerMtok) === cheapest)
        : null;
      return {
        id: p.id,
        name: p.name ?? p.id,
        provider: p.provider ?? null,
        monthlyUsd: num(p.price?.monthlyUsd),
        currency: p.price?.currency ?? "USD",
        modelCount: (p.modelRows ?? []).length,
        dataTier: p.dataTier ?? null,
        cheapestRealUsd: cheapest,
        cheapestModel: cheapestRow?.model ?? null,
      };
    })
    .sort((a, b) => {
      const av = a.monthlyUsd ?? Infinity;
      const bv = b.monthlyUsd ?? Infinity;
      if (av !== bv) return av - bv;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
  return { rows };
}

/** Board list with model count, snapshot, source. */
export function boards(dataset) {
  const rows = (dataset.scoreBoards ?? []).map((b) => {
    const scored = Object.values(dataset.scores ?? {}).filter(
      (s) => s && typeof s[b.id] === "number"
    ).length;
    return {
      id: b.id,
      label: b.label ?? b.id,
      unit: b.unit ?? null,
      decimals: b.decimals ?? 1,
      modelCount: b.modelCount ?? scored,
      snapshot: b.snapshot ?? null,
      source: b.source ?? null,
      sourceLabel: b.sourceLabel ?? null,
      group: b.group ?? null,
    };
  });
  return { rows };
}

/** Export rows (same filters as price) including rows without a real price. */
export function exportRows(dataset, options = {}) {
  const boardId = options.board ?? null;
  const board = boardId ? findBoard(dataset, boardId) : null;
  const rows = buildRows(dataset, { ...options, board: boardId }).sort(byRealPrice);
  return { board, rows };
}

const CSV_COLUMNS = [
  "board",
  "plan_id",
  "plan",
  "provider",
  "model",
  "family",
  "score",
  "real_usd_per_mtok",
  "monthly_usd",
  "confidence",
  "data_tier",
];

function csvCell(value) {
  if (value == null) return "";
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows) {
  const lines = [CSV_COLUMNS.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.boardId ?? "",
        r.planId,
        r.plan,
        r.provider,
        r.model,
        r.family,
        r.score,
        r.realUsdPerMtok,
        r.monthlyUsd,
        r.confidence,
        r.dataTier,
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return lines.join("\n") + "\n";
}

/* ------------------------------------------------------------------ */
/* human formatting                                                    */
/* ------------------------------------------------------------------ */

export function fmtNumber(value, decimals = 1) {
  if (value == null || !Number.isFinite(value)) return "-";
  return Number(value).toFixed(decimals);
}

export function fmtUsd(value) {
  if (value == null || !Number.isFinite(value)) return "-";
  if (value === 0) return "0";
  if (value >= 100) return value.toFixed(2);
  if (value >= 1) return value.toFixed(3);
  if (value >= 0.01) return value.toFixed(4);
  return value.toFixed(6);
}

export function fmtFee(value) {
  if (value == null || !Number.isFinite(value)) return "-";
  return Number(value).toFixed(2);
}

export function fmtRatio(value) {
  if (value == null || !Number.isFinite(value)) return "-";
  if (value >= 1000) return value.toFixed(0);
  if (value >= 10) return value.toFixed(1);
  return value.toFixed(2);
}

function clip(text, width) {
  const s = text == null ? "-" : String(text);
  if (s.length <= width) return s;
  return s.slice(0, Math.max(1, width - 3)) + "...";
}

function render(headers, aligns, rows) {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => String(r[i] ?? "").length))
  );
  const line = (cells) =>
    cells
      .map((c, i) =>
        aligns[i] === "right"
          ? String(c ?? "").padStart(widths[i])
          : String(c ?? "").padEnd(widths[i])
      )
      .join("  ")
      .replace(/\s+$/, "");
  return [line(headers), line(widths.map((w) => "-".repeat(w))), ...rows.map(line)].join("\n");
}

/** Header block that every human-readable output starts with. */
export function headerLines(dataset, board) {
  const boardLine = board
    ? `board: ${board.id} | ${board.label ?? ""}${board.unit ? ` (${board.unit})` : ""}`
    : "board: (all)";
  return [
    boardLine,
    `dataset: ${dataset.generatedAt ?? "unknown"} | schema v${dataset.schemaVersion ?? "?"} | ${(dataset.plans ?? []).length} plans`,
  ];
}

export function formatPriceTable(dataset, result) {
  const decimals = result.board.decimals ?? 1;
  const body = result.rows.map((r) => [
    clip(r.plan, 26),
    clip(r.provider ?? "-", 14),
    clip(r.model ?? "-", 34),
    fmtNumber(r.score, decimals),
    fmtUsd(r.realUsdPerMtok),
    clip(r.confidence ?? "-", 8),
  ]);
  return [
    ...headerLines(dataset, result.board),
    "",
    ...(body.length
      ? [
          render(
            ["PLAN", "PROVIDER", "MODEL", "SCORE", "USD/MTOK", "CONF"],
            ["left", "left", "left", "right", "right", "left"],
            body
          ),
        ]
      : ["(no rows matched)"]),
    "",
    `${result.rows.length} rows | sorted by real USD per million tokens, cheapest first`,
  ].join("\n");
}

export function formatTopTable(dataset, result) {
  const decimals = result.board.decimals ?? 1;
  const body = result.rows.map((r, i) => [
    String(i + 1),
    clip(r.plan, 26),
    clip(r.model ?? "-", 34),
    fmtNumber(r.score, decimals),
    fmtUsd(r.realUsdPerMtok),
    fmtRatio(r.scorePerUsd),
  ]);
  return [
    ...headerLines(dataset, result.board),
    "",
    ...(body.length
      ? [
          render(
            ["#", "PLAN", "MODEL", "SCORE", "USD/MTOK", "SCORE/USD"],
            ["right", "left", "left", "right", "right", "right"],
            body
          ),
        ]
      : ["(no rows matched)"]),
    "",
    `${result.rows.length} rows | ranked by score per real USD (top ${result.rows.length} of ${result.considered} comparable rows)`,
  ].join("\n");
}

export function formatPlans(dataset, result) {
  const body = result.rows.map((p) => [
    clip(p.name, 30),
    clip(p.provider ?? "-", 14),
    p.monthlyUsd == null ? "-" : fmtFee(p.monthlyUsd),
    String(p.modelCount),
    fmtUsd(p.cheapestRealUsd),
    clip(p.cheapestModel ?? "-", 30),
    clip(p.dataTier ?? "-", 4),
  ]);
  return [
    ...headerLines(dataset, null),
    "",
    ...(body.length
      ? [
          render(
            ["PLAN", "PROVIDER", "FEE", "MODELS", "MIN USD/MTOK", "CHEAPEST MODEL", "TIER"],
            ["left", "left", "right", "right", "right", "left", "left"],
            body
          ),
        ]
      : ["(no plans matched)"]),
    "",
    `${result.rows.length} plans | fee is monthly USD; min USD/MTOK is the cheapest comparable model on the plan`,
  ].join("\n");
}

export function formatBoards(dataset, result) {
  const body = result.rows.map((b) => [
    clip(b.id, 18),
    clip(b.label, 32),
    clip(b.unit ?? "-", 6),
    String(b.modelCount),
    b.snapshot ?? "-",
    clip(b.sourceLabel ?? b.source ?? "-", 24),
  ]);
  return [
    ...headerLines(dataset, null),
    "",
    render(
      ["ID", "LABEL", "UNIT", "MODELS", "SNAPSHOT", "SOURCE"],
      ["left", "left", "left", "right", "left", "left"],
      body
    ),
    "",
    `${result.rows.length} boards | models = models with a score on that board`,
  ].join("\n");
}

/** JSON envelope shared by every --json output. */
export function jsonEnvelope(dataset, board, rows, extra = {}) {
  return {
    generatedAt: dataset.generatedAt ?? null,
    schemaVersion: dataset.schemaVersion ?? null,
    board: board
      ? { id: board.id, label: board.label ?? null, unit: board.unit ?? null }
      : null,
    count: rows.length,
    ...extra,
    rows,
  };
}

/* ------------------------------------------------------------------ */
/* allowance, compare, evidence                                        */
/* ------------------------------------------------------------------ */

/** Monthly tokens per plan, biggest allowance first. Fee may be 0 (free tiers). */
export function allowance(dataset, options = {}) {
  const providerNeedle = options.provider ? String(options.provider).toLowerCase() : null;
  const modelNeedle = options.model ? String(options.model).toLowerCase() : null;
  const maxUsd = options.maxUsd ?? null;
  const rows = [];
  for (const plan of dataset.plans ?? []) {
    if (providerNeedle && !String(plan.provider ?? "").toLowerCase().includes(providerNeedle)) continue;
    const fee = num(plan.price?.monthlyUsd);
    if (maxUsd != null && (fee == null || fee > maxUsd)) continue;
    for (const mr of plan.modelRows ?? []) {
      const tokens = num(mr.rawTokensPerMonth);
      if (tokens == null || tokens <= 0) continue;
      if (modelNeedle && !String(`${mr.model} ${mr.family}`).toLowerCase().includes(modelNeedle)) continue;
      rows.push({
        planId: plan.id,
        plan: plan.name ?? plan.id,
        provider: plan.provider ?? null,
        model: mr.model ?? null,
        monthlyUsd: fee,
        tokensPerMonth: tokens,
        tokensPerUsd: fee != null && fee > 0 ? tokens / fee : null,
        confidence: mr.confidence ?? null,
      });
    }
  }
  rows.sort((a, b) => b.tokensPerMonth - a.tokensPerMonth || compareText(a, b));
  return { rows };
}

/** Two plans, model by model: monthly tokens, real price, and the board score. */
export function compare(dataset, aId, bId, options = {}) {
  const board = options.board ? findBoard(dataset, options.board) : null;
  const find = (id) => (dataset.plans ?? []).find((p) => p.id === id);
  const A = find(aId);
  const B = find(bId);
  if (!A) throw new Error(`plan not found: ${aId}`);
  if (!B) throw new Error(`plan not found: ${bId}`);
  const keyOf = (row) => String(row.model ?? "").toLowerCase();
  const aRows = new Map((A.modelRows ?? []).map((r) => [keyOf(r), r]));
  const rows = [];
  for (const br of B.modelRows ?? []) {
    const ar = aRows.get(keyOf(br));
    if (!ar) continue;
    const key = board ? resolveScoreKey(dataset, ar.model, ar.family) : null;
    const score = board && key ? num(dataset.scores?.[key]?.[board.id]) : null;
    const realA = num(ar.realUsdPerMtok);
    const realB = num(br.realUsdPerMtok);
    rows.push({
      model: ar.model,
      tokensA: num(ar.rawTokensPerMonth),
      tokensB: num(br.rawTokensPerMonth),
      realA,
      realB,
      score,
      cheaper: realA == null || realB == null ? null : (Math.abs(realA - realB) < 1e-12 ? "draw" : (realA < realB ? A.id : B.id)),
    });
  }
  rows.sort((a, b) => {
    const av = a.realA ?? Infinity, bv = b.realA ?? Infinity;
    return av - bv || String(a.model).localeCompare(String(b.model));
  });
  const summary = {
    sharedModels: rows.length,
    winsA: rows.filter((r) => r.cheaper === A.id).length,
    winsB: rows.filter((r) => r.cheaper === B.id).length,
    draws: rows.filter((r) => r.cheaper === "draw").length,
  };
  return { a: { id: A.id, name: A.name, fee: num(A.price?.monthlyUsd) }, b: { id: B.id, name: B.name, fee: num(B.price?.monthlyUsd) }, board, rows, summary };
}

/** Provenance per plan-model row: where the number comes from and how solid it is. */
export function evidence(dataset, options = {}) {
  const planNeedle = options.plan ? String(options.plan).toLowerCase() : null;
  const modelNeedle = options.model ? String(options.model).toLowerCase() : null;
  const rows = [];
  for (const plan of dataset.plans ?? []) {
    if (planNeedle && !String(`${plan.id} ${plan.name ?? ""}`).toLowerCase().includes(planNeedle)) continue;
    for (const mr of plan.modelRows ?? []) {
      if (modelNeedle && !String(`${mr.model} ${mr.family}`).toLowerCase().includes(modelNeedle)) continue;
      rows.push({
        planId: plan.id,
        plan: plan.name ?? plan.id,
        model: mr.model,
        monthlyUsd: num(plan.price?.monthlyUsd),
        tokensPerMonth: num(mr.rawTokensPerMonth),
        realUsdPerMtok: num(mr.realUsdPerMtok),
        confidence: mr.confidence ?? null,
        dataTier: plan.dataTier ?? null,
        sources: (plan.sourceIds ?? []).join("|") || null,
        verifiedAt: plan.verifiedAt ?? null,
        note: mr.estimate ?? mr.confidenceNote ?? plan.notes ?? null,
      });
    }
  }
  rows.sort((a, b) => String(a.planId).localeCompare(String(b.planId)) || String(a.model).localeCompare(String(b.model)));
  return { rows };
}

function fmtTokens(value) {
  if (value == null || !Number.isFinite(value)) return "-";
  if (value >= 1e12) return `${(value / 1e12).toFixed(2)}T`;
  if (value >= 1e9) return `${(value / 1e9).toFixed(1)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(1)}k`;
  return String(Math.round(value));
}

export function formatAllowance(dataset, result) {
  const body = result.rows.map((r) => [
    clip(r.plan, 26),
    clip(r.provider ?? "-", 14),
    clip(r.model ?? "-", 32),
    fmtTokens(r.tokensPerMonth),
    fmtFee(r.monthlyUsd),
    fmtRatio(r.tokensPerUsd),
  ]);
  return [
    ...headerLines(dataset, null),
    "",
    ...(body.length ? [render(
      ["PLAN", "PROVIDER", "MODEL", "TOKENS/MO", "FEE", "TOKENS/USD"],
      ["left", "left", "left", "right", "right", "right"],
      body
    )] : ["(no rows matched)"]),
    "",
    `${result.rows.length} rows | monthly tokens at saturated use, biggest first`,
  ].join("\n");
}

export function formatCompare(result) {
  const body = result.rows.map((r) => [
    clip(r.model ?? "-", 32),
    fmtTokens(r.tokensA),
    fmtTokens(r.tokensB),
    fmtUsd(r.realA),
    fmtUsd(r.realB),
    fmtNumber(r.score, result.board?.decimals ?? 1),
    r.cheaper === null ? "-" : (r.cheaper === "draw" ? "draw" : (r.cheaper === result.a.id ? "A" : "B")),
  ]);
  return [
    `${result.a.name} (A, ${fmtFee(result.a.fee)}) vs ${result.b.name} (B, ${fmtFee(result.b.fee)})`,
    result.board ? `board: ${result.board.id} | ${result.board.label}` : "board: none (no score column)",
    "",
    ...(body.length ? [render(
      ["MODEL", "TOKENS A/MO", "TOKENS B/MO", "REAL A", "REAL B", "SCORE", "CHEAPER"],
      ["left", "right", "right", "right", "right", "right", "left"],
      body
    )] : ["(no shared models)"]),
    "",
    `${result.summary.sharedModels} shared models | A cheaper on ${result.summary.winsA}, B on ${result.summary.winsB}, ${result.summary.draws} draw`,
  ].join("\n");
}

export function formatEvidence(result) {
  const body = result.rows.map((r) => [
    clip(r.planId, 24),
    clip(r.model ?? "-", 30),
    clip(r.confidence ?? "-", 7),
    clip(r.dataTier ?? "-", 4),
    clip(r.sources ?? "-", 26),
    clip(r.verifiedAt ?? "-", 12),
    clip(r.note ?? "", 40),
  ]);
  return [
    ...(body.length ? [render(
      ["PLAN", "MODEL", "CONF", "TIER", "SOURCES", "VERIFIED", "NOTE"],
      ["left", "left", "left", "left", "left", "left", "left"],
      body
    )] : ["(no rows matched)"]),
    "",
    `${result.rows.length} rows | confidence describes the quota basis, not the score`,
  ].join("\n");
}

/** Generic CSV for any row shape (stable column order = key order). */
export function toCsvRows(rows) {
  if (!Array.isArray(rows) || !rows.length) return "";
  const keys = Object.keys(rows[0]);
  const lines = [keys.join(",")];
  for (const r of rows) lines.push(keys.map((k) => csvCell(r[k])).join(","));
  return lines.join("\n") + "\n";
}
