#!/usr/bin/env node
// Static Pareto charts for the score boards.
//
//   node scripts/charts.mjs
//
// Reads public/data/latest.json and writes public/charts/<boardId>.svg plus
// public/charts/index.svg (overview grid). No dependencies, no build step.
//
// Determinism contract: the output is a pure function of the input data.
// No timestamps, no Math.random, no locale-dependent formatting, and every
// list is sorted with a total ordering before it is rendered. The same
// latest.json therefore produces byte-identical SVGs on every run.

import { readFileSync } from "node:fs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = dirname(HERE);
export const DEFAULT_DATA = join(ROOT, "public/data/latest.json");
export const DEFAULT_OUT = join(ROOT, "public/charts");

const W = 900;
const H = 560;
const M = { top: 82, right: 30, bottom: 88, left: 78 };
const PLOT_W = W - M.left - M.right;
const PLOT_H = H - M.top - M.bottom;

const COLOR = {
  bg: "#ffffff",
  ink: "#0f172a",
  muted: "#5b6b82",
  grid: "#e5eaf1",
  axis: "#c3cddb",
  dot: "#475569",
  frontier: "#0f766e",
};

// ---------------------------------------------------------------- formatting

/** Escape text for use in SVG character data and attributes. */
export function escapeXml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Locale-independent thousands separator (1_535 -> "1,535"). */
export function groupThousands(n) {
  const s = String(Math.trunc(Math.abs(n)));
  return (n < 0 ? "-" : "") + s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Same slug rule the site uses to join plan rows to score entries. */
export function slugify(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/\./g, "-")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Price label: short, stable, no locale formatting. */
export function formatPrice(v) {
  if (!Number.isFinite(v) || v <= 0) return "";
  let s;
  if (v >= 10) s = String(Math.round(v));
  else if (v >= 1) s = String(Number(v.toFixed(1)));
  else if (v >= 0.01) s = String(Number(v.toFixed(3)));
  else s = String(Number(v.toPrecision(1)));
  return "$" + s;
}

export function formatSnapshot(board, data) {
  const raw = board.snapshot || data?.generatedAt || "";
  const m = String(raw).match(/^\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : String(raw);
}

// --------------------------------------------------------------------- model

/**
 * Join plan rows to board scores.
 * A point needs both a positive realUsdPerMtok and a numeric board score.
 */
export function collectPoints(data, board) {
  const out = [];
  const seen = new Set();
  const plans = [...(data.plans ?? [])].sort((a, b) => cmp(a.id, b.id));

  for (const plan of plans) {
    const rows = plan.modelRows ?? [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const price = row?.realUsdPerMtok;
      const score = data.scores?.[slugify(row?.model)]?.[board.id];
      if (!Number.isFinite(price) || price <= 0) continue;
      if (!Number.isFinite(score)) continue;

      const slug = slugify(row.model);
      const meta = data.scoreMeta?.[slug]?.[board.id];
      const key = `${plan.id}\u0000${slug}\u0000${price}\u0000${score}`;
      if (seen.has(key)) continue;
      seen.add(key);

      out.push({
        planId: plan.id,
        planName: plan.name ?? plan.id,
        provider: plan.provider ?? "",
        model: row.model ?? slug,
        slug,
        price,
        score,
        approximate: Boolean(meta?.fallback),
        row: i,
      });
    }
  }

  out.sort(comparePoints);
  return out;
}

function cmp(a, b) {
  const x = String(a ?? "");
  const y = String(b ?? "");
  return x < y ? -1 : x > y ? 1 : 0;
}

function comparePoints(a, b) {
  return (
    a.price - b.price ||
    b.score - a.score ||
    cmp(a.planId, b.planId) ||
    cmp(a.model, b.model) ||
    a.row - b.row
  );
}

/**
 * Pareto frontier: cheapest price for every score that is not dominated.
 * min price / max score => sweep ascending price, keep strict score records.
 */
export function paretoFrontier(points) {
  const sorted = [...points].sort(comparePoints);
  const bestAtPrice = new Map();
  for (const p of sorted) {
    const key = p.price;
    const prev = bestAtPrice.get(key);
    if (!prev || p.score > prev.score) bestAtPrice.set(key, p);
  }
  const prices = [...bestAtPrice.keys()].sort((a, b) => a - b);
  const frontier = [];
  let best = -Infinity;
  for (const price of prices) {
    const p = bestAtPrice.get(price);
    if (p.score > best) {
      frontier.push(p);
      best = p.score;
    }
  }
  return frontier;
}

// -------------------------------------------------------------------- scales

export function computeScales(points, board) {
  const prices = points.map((p) => p.price);
  const rawLo = prices.length ? Math.min(...prices) : 1;
  const rawHi = prices.length ? Math.max(...prices) : 10;

  // Pad the data range by a fraction of a decade instead of snapping to whole
  // decades: whole decades wasted up to half the plot width on empty space.
  const pad = 0.06;
  let lo = Math.pow(10, Math.log10(rawLo) - pad);
  let hi = Math.pow(10, Math.log10(rawHi) + pad);
  if (!(hi > lo)) {
    lo = rawLo / 2;
    hi = rawHi * 2;
  }

  const yMin = Number.isFinite(board.min) ? board.min : 0;
  const yMax = Number.isFinite(board.max) && board.max > yMin ? board.max : yMin + 1;

  const logLo = Math.log10(lo);
  const logHi = Math.log10(hi);
  return {
    lo,
    hi,
    yMin,
    yMax,
    x: (v) => M.left + ((Math.log10(v) - logLo) / (logHi - logLo)) * PLOT_W,
    y: (v) => M.top + PLOT_H - ((v - yMin) / (yMax - yMin)) * PLOT_H,
    ticksX: (() => {
      const t = logTicks(lo, hi);
      if (t.length >= 2) return t;
      return [lo, Math.sqrt(lo * hi), hi];
    })(),
    ticksY: niceTicks(yMin, yMax),
  };
}

function logTicks(lo, hi) {
  const out = [];
  const e0 = Math.ceil(Math.log10(lo) - 1e-9);
  const e1 = Math.floor(Math.log10(hi) + 1e-9);
  // Wide ranges only get decade ticks; 2/5 steps would collide at 11px labels.
  const mults = e1 - e0 <= 2 ? [1, 2, 5] : [1];
  for (let e = e0; e <= e1; e++) {
    for (const mult of mults) {
      const v = mult * Math.pow(10, e);
      if (v >= lo * 0.999999 && v <= hi * 1.000001) out.push(v);
    }
  }
  out.sort((a, b) => a - b);
  return out;
}

function niceTicks(min, max) {
  const range = max - min;
  const rough = range / 5;
  const mag = Math.pow(10, Math.floor(Math.log10(rough || 1)));
  const norm = rough / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const out = [];
  const start = Math.ceil(min / step) * step;
  for (let v = start; v <= max + step * 1e-9; v += step) {
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return out;
}

function fmtYTick(v, board) {
  const decimals = Number.isInteger(board.decimals) ? board.decimals : 0;
  const step = Number.isInteger(v) ? 0 : decimals;
  return step === 0 ? String(Math.round(v)) : v.toFixed(decimals);
}

// ------------------------------------------------------------------ renderer

function legendLine(n, m, hasApprox) {
  const base = `${groupThousands(n)} points · ${groupThousands(m)} on the frontier`;
  return hasApprox ? `${base} · hollow = approximate match` : base;
}

function frontierPath(frontier, s) {
  if (frontier.length === 0) return "";
  const pts = [];
  for (let i = 0; i < frontier.length; i++) {
    const p = frontier[i];
    if (i > 0) pts.push([s.x(p.price), s.y(frontier[i - 1].score)]);
    pts.push([s.x(p.price), s.y(p.score)]);
  }
  return pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
}

/** Full-size chart for one board. */
export function renderBoardSvg(data, board) {
  const points = collectPoints(data, board);
  const frontier = paretoFrontier(points);
  const s = computeScales(points, board);
  const snapshot = formatSnapshot(board, data);
  const sourceLabel = board.sourceLabel || board.source || "unknown source";
  const unit = board.unit || "";
  const yLabel = unit === "%" ? "Score (%)" : unit ? `Score (${unit})` : "Score";
  const hasApprox = points.some((p) => p.approximate);
  const label = board.label || board.id;

  const dots = points
    .map((p) => {
      const cx = s.x(p.price).toFixed(1);
      const cy = s.y(p.score).toFixed(1);
      const fill = p.approximate ? "none" : COLOR.dot;
      const stroke = p.approximate ? ` stroke="${COLOR.dot}" stroke-width="1"` : "";
      const op = p.approximate ? "0.6" : "0.45";
      return `<circle cx="${cx}" cy="${cy}" r="2.4" fill="${fill}" fill-opacity="${op}"${stroke}><title>${escapeXml(
        `${p.planName} · ${p.model} · $${p.price.toPrecision(3)}/Mtok · ${p.score}${p.approximate ? " (approx.)" : ""}`
      )}</title></circle>`;
    })
    .join("");

  const frontierDots = frontier
    .map(
      (p) =>
        `<circle cx="${s.x(p.price).toFixed(1)}" cy="${s.y(p.score).toFixed(1)}" r="3.6" fill="${COLOR.frontier}" stroke="#ffffff" stroke-width="1.4"/>`
    )
    .join("");

  const gridX = s.ticksX
    .map((v) => `<line x1="${s.x(v).toFixed(1)}" y1="${M.top}" x2="${s.x(v).toFixed(1)}" y2="${M.top + PLOT_H}"/>`)
    .join("");
  const gridY = s.ticksY
    .map((v) => `<line x1="${M.left}" y1="${s.y(v).toFixed(1)}" x2="${M.left + PLOT_W}" y2="${s.y(v).toFixed(1)}"/>`)
    .join("");
  const tickLabelsX = s.ticksX
    .map(
      (v) =>
        `<text class="tick" x="${s.x(v).toFixed(1)}" y="${M.top + PLOT_H + 18}" text-anchor="middle">${escapeXml(
          formatPrice(v)
        )}</text>`
    )
    .join("");
  const tickLabelsY = s.ticksY
    .map(
      (v) =>
        `<text class="tick" x="${M.left - 10}" y="${(s.y(v) + 3.5).toFixed(1)}" text-anchor="end">${escapeXml(
          fmtYTick(v, board)
        )}</text>`
    )
    .join("");

  const aria = `${label}: ${groupThousands(points.length)} plan/model points, cost versus score, ${groupThousands(
    frontier.length
  )} on the Pareto frontier`;

  const keyX = W - M.right - 176;
  const key = `<g font-size="11.5" fill="${COLOR.muted}">
<line x1="${keyX}" y1="31" x2="${keyX + 22}" y2="31" stroke="${COLOR.frontier}" stroke-width="2"/>
<circle cx="${keyX + 11}" cy="31" r="3.2" fill="${COLOR.frontier}" stroke="#ffffff" stroke-width="1.2"/>
<text x="${keyX + 30}" y="35">Pareto frontier</text>
<circle cx="${keyX + 6}" cy="51" r="3" fill="${COLOR.dot}" fill-opacity="0.55"/>
<text x="${keyX + 30}" y="55">plan × model</text>
</g>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${escapeXml(
    aria
  )}" font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif">
<title>${escapeXml(label)} vs. price</title>
<desc>${escapeXml(
    `Scatter of real cost per million tokens (log scale) against ${label}. ${legendLine(
      points.length,
      frontier.length,
      hasApprox
    )}.`
  )}</desc>
<rect width="${W}" height="${H}" fill="${COLOR.bg}"/>
<text x="${M.left}" y="34" font-size="20" font-weight="700" fill="${COLOR.ink}">${escapeXml(label)}</text>
<text x="${M.left}" y="56" font-size="12.5" fill="${COLOR.muted}">${escapeXml(
    `${sourceLabel} · snapshot ${snapshot}${board.group ? ` · ${board.group}` : ""}`
  )}</text>
${key}
<g stroke="${COLOR.grid}" stroke-width="1">${gridX}${gridY}</g>
<line x1="${M.left}" y1="${M.top}" x2="${M.left}" y2="${M.top + PLOT_H}" stroke="${COLOR.axis}"/>
<line x1="${M.left}" y1="${M.top + PLOT_H}" x2="${M.left + PLOT_W}" y2="${M.top + PLOT_H}" stroke="${COLOR.axis}"/>
<g font-size="11.5" fill="${COLOR.muted}">${tickLabelsX}${tickLabelsY}</g>
<text x="${M.left + PLOT_W / 2}" y="${H - 26}" font-size="12.5" fill="${COLOR.muted}" text-anchor="middle">Real cost (USD per 1M tokens, log scale) · cheaper → pricier</text>
<text transform="translate(26 ${M.top + PLOT_H / 2}) rotate(-90)" font-size="12.5" fill="${COLOR.muted}" text-anchor="middle">${escapeXml(
    yLabel
  )}</text>
<g>${dots}</g>
<polyline points="${frontierPath(frontier, s)}" fill="none" stroke="${COLOR.frontier}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
<g>${frontierDots}</g>
<text x="${M.left}" y="${H - 8}" font-size="11.5" fill="${COLOR.muted}">${escapeXml(
    legendLine(points.length, frontier.length, hasApprox)
  )}</text>
</svg>
`;
}

/** Small multiple of every board, 4 columns. */
export function renderIndexSvg(data, boards) {
  const cellW = 430;
  const cellH = 250;
  const gap = 22;
  const pad = 24;
  const cols = 4;
  const rows = Math.max(1, Math.ceil(boards.length / cols));
  const width = pad * 2 + cols * cellW + (cols - 1) * gap;
  const height = pad * 2 + 64 + rows * cellH + (rows - 1) * gap;

  const cells = boards
    .map((board, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const ox = pad + col * (cellW + gap);
      const oy = pad + 64 + row * (cellH + gap);
      const points = collectPoints(data, board);
      const frontier = paretoFrontier(points);
      const s = computeScales(points, board);
      const sx = (v) => ((s.x(v) - M.left) / PLOT_W) * (cellW - 46);
      const sy = (v) => ((s.y(v) - M.top) / PLOT_H) * (cellH - 62);

      const dots = points
        .map(
          (p) =>
            `<circle cx="${(ox + 30 + sx(p.price)).toFixed(1)}" cy="${(oy + 44 + sy(p.score)).toFixed(1)}" r="1.15" fill="${
              COLOR.dot
            }" fill-opacity="0.5"/>`
        )
        .join("");
      const path = frontier
        .map((p) => `${(ox + 30 + sx(p.price)).toFixed(1)},${(oy + 44 + sy(p.score)).toFixed(1)}`)
        .join(" ");

      return `<g>
<rect x="${ox}" y="${oy}" width="${cellW}" height="${cellH}" rx="8" fill="#fbfcfe" stroke="${COLOR.grid}"/>
<text x="${ox + 16}" y="${oy + 24}" font-size="13" font-weight="600" fill="${COLOR.ink}">${escapeXml(
        board.label || board.id
      )}</text>
<text x="${ox + 16}" y="${oy + 40}" font-size="10.5" fill="${COLOR.muted}">${escapeXml(
        `${groupThousands(points.length)} pts · ${groupThousands(frontier.length)} frontier · ${board.unit || ""}`
      )}</text>
<g>${dots}</g>
<polyline points="${path}" fill="none" stroke="${COLOR.frontier}" stroke-width="1.6"/>
</g>`;
    })
    .join("");

  const totalPoints = boards.reduce((n, b) => n + collectPoints(data, b).length, 0);
  const snapshot = formatSnapshot(boards[0] ?? {}, data);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escapeXml(
    `Overview of ${boards.length} score boards as cost-versus-score scatter plots, ${groupThousands(totalPoints)} points`
  )}" font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif">
<title>Score boards overview</title>
<desc>${escapeXml(
    `Small multiples: each panel plots real cost per million tokens (log scale) against the board score. ${groupThousands(
      totalPoints
    )} points, snapshot ${snapshot}.`
  )}</desc>
<rect width="${width}" height="${height}" fill="${COLOR.bg}"/>
<text x="${pad}" y="${pad + 22}" font-size="20" font-weight="700" fill="${COLOR.ink}">Score boards: cost vs. score</text>
<text x="${pad}" y="${pad + 44}" font-size="12" fill="${COLOR.muted}">${escapeXml(
    `${boards.length} boards · ${groupThousands(totalPoints)} plan/model points · snapshot ${snapshot} · cheaper → pricier`
  )}</text>
${cells}
</svg>
`;
}

// ----------------------------------------------------------------- generator

export function loadData(path = DEFAULT_DATA) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Write every chart. Returns a summary { boards, files, bytes }. */
export async function generate({ dataPath = DEFAULT_DATA, outDir = DEFAULT_OUT } = {}) {
  const data = JSON.parse(await readFile(dataPath, "utf8"));
  const boards = [...(data.scoreBoards ?? [])].sort((a, b) => cmp(a.id, b.id));
  await mkdir(outDir, { recursive: true });

  const files = [];
  for (const board of boards) {
    const name = `${String(board.id).replace(/[^a-zA-Z0-9._-]/g, "-")}.svg`;
    const svg = renderBoardSvg(data, board);
    const target = join(outDir, name);
    await writeFile(target, svg);
    files.push({ name, bytes: Buffer.byteLength(svg) });
  }

  const index = renderIndexSvg(data, boards);
  await writeFile(join(outDir, "index.svg"), index);
  files.push({ name: "index.svg", bytes: Buffer.byteLength(index) });

  return { boards: boards.length, files, dataPath: resolve(dataPath), outDir: resolve(outDir) };
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  const result = await generate();
  const largest = result.files.reduce((a, b) => (b.bytes > a.bytes ? b : a));
  console.log(
    `charts: wrote ${result.files.length} SVGs (${result.boards} boards + index) to ${result.outDir}`
  );
  console.log(`charts: largest ${largest.name} (${largest.bytes} bytes)`);
}
