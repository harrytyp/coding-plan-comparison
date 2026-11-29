// Kompakte Pareto-Grafik fuer die generierten Plan-, Anbieter- und Modellseiten.
//
// Bewusst dieselbe Projektion wie die grossen Charts in scripts/charts.mjs
// (collectPoints, computeScales, paretoFrontier), nur ohne Legende und ohne
// Board-Auswahl: die Seite zeigt immer eine Teilmenge der Punkte.
// Farben kommen aus den CSS-Variablen der App, damit beide Themes passen.

import { computeScales, paretoFrontier, formatPrice } from "./charts.mjs";

const W = 900;
const H = 560;

function yLabel(v, board) {
  const unit = board.unit || "";
  if (unit === "%") return `${Math.round(v)}%`;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/**
 * @param {Array} points  Teilmenge aus collectPoints()
 * @param {object} board  Eintrag aus data.scoreBoards
 * @param {object} opts   { aria, highlight:Set<planId>, dotsOnly:boolean }
 */
export function renderPageChart(points, board, opts = {}) {
  if (!points.length) {
    return `<p class="note">No scored points in this selection.</p>`;
  }
  const s = computeScales(points, board);
  const frontier = paretoFrontier(points);
  const highlight = opts.highlight ?? null;

  const grid = [
    ...s.ticksX.map((t) => {
      const x = s.x(t).toFixed(1);
      return `<line class="pg-grid" x1="${x}" y1="82" x2="${x}" y2="472"/>`
        + `<text class="pg-tick" x="${x}" y="492" text-anchor="middle">${formatPrice(t)}</text>`;
    }),
    ...s.ticksY.map((t) => {
      const y = s.y(t).toFixed(1);
      return `<line class="pg-grid" x1="78" y1="${y}" x2="870" y2="${y}"/>`
        + `<text class="pg-tick" x="70" y="${Number(y) + 4}" text-anchor="end">${yLabel(t, board)}</text>`;
    }),
  ].join("");

  // Groesse kommt aus dem CSS (SVG-Geometrie ist dort skalierbar), damit die Punkte
  // auf dem Handy nicht auf ein Pixel zusammenschrumpfen.
  const few = points.length <= 8 ? " pg--few" : "";
  const dots = points.map((p) => {
    const cls = highlight && !highlight.has(p.planId) ? "pg-dot pg-dot--muted" : "pg-dot";
    return `<circle class="${cls}" cx="${s.x(p.price).toFixed(1)}" cy="${s.y(p.score).toFixed(1)}"/>`;
  }).join("");

  const line = frontier.map((p, i) => `${i === 0 ? "M" : "L"}${s.x(p.price).toFixed(1)},${s.y(p.score).toFixed(1)}`).join(" ");

  const label = board.label || board.id;
  return `<figure class="pg${few}">
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${opts.aria ?? `Price against score, ${label}`}">
    ${grid}
    <path class="pg-front" d="${line}"/>
    ${dots}
    <text class="pg-axis" x="${W / 2}" y="530" text-anchor="middle">Real price per million tokens, cheaper left</text>
    <text class="pg-axis" x="18" y="${H / 2}" text-anchor="middle" transform="rotate(-90 18 ${H / 2})">${label}</text>
  </svg>
  <figcaption class="note">${points.length} point${points.length === 1 ? "" : "s"} in this chart. Dashed line: the Pareto frontier of this selection. Board: ${label}.</figcaption>
</figure>`;
}
