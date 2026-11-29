/**
 * DeepSWE v1.1 Leaderboard (https://deepswe.datacurve.ai/).
 *
 * Die Seite rendert ihre Rangliste serverseitig als HTML-Tabelle; jede Zeile ist
 * ein <div role="button" data-chart-pin-source …> mit Modellname, Pass@1 in Prozent
 * und den Effizienz-Kennzahlen (Avg cost / Out tok / Steps). Die Werte stehen
 * doppelt im Markup (Mobile-Block + Desktop-Zellen) und werden hier einmal gelesen.
 *
 * Der Rohabzug enthält einzelne NUL-Bytes (defekte Zeichen im Flight-Payload),
 * die vor dem Parsen entfernt werden. Reines Parsen, kein Netzwerk.
 */

export const BOARD_ID = "deepswe";

const MONTHS = {
  january: "01", february: "02", march: "03", april: "04", may: "05", june: "06",
  july: "07", august: "08", september: "09", october: "10", november: "11", december: "12",
};

/** HTML-Entitäten, die in Modellnamen vorkommen können. */
function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** "30k" → 30000, "1.2M" → 1200000, "950" → 950. */
function parseTokenCount(text) {
  if (!text) return null;
  const m = String(text).trim().match(/^([\d.,]+)\s*([kKmM])?$/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const mult = m[2] ? (m[2].toLowerCase() === "k" ? 1e3 : 1e6) : 1;
  return Math.round(n * mult);
}

/** "$4.43" → 4.43; "<$0.01" → 0.01; "free" → 0. */
function parseCost(text) {
  if (!text) return null;
  const t = String(text).trim();
  if (/^free$/i.test(t)) return 0;
  const m = t.match(/\$?\s*([\d][\d,]*(?:\.\d+)?)/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** "September 22, 2026" → "2026-09-22". */
function toIsoDate(text) {
  const m = /\b([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\b/.exec(text);
  if (!m) return null;
  const mm = MONTHS[m[1].toLowerCase()];
  if (!mm) return null;
  return `${m[3]}-${mm}-${m[2].padStart(2, "0")}`;
}

/** Snapshot-Datum aus der Kopfzeile ("updated September 22, 2026"), sonst <time datetime>. */
function findSnapshot(html) {
  const updated = /updated\s*(?:<[^>]*>\s*)*([A-Z][a-z]+\s+\d{1,2},?\s+\d{4})/.exec(html);
  if (updated) {
    const iso = toIsoDate(updated[1]);
    if (iso) return iso;
  }
  const time = /<time[^>]+datetime="(\d{4}-\d{2}-\d{2})/.exec(html);
  if (time) return time[1];
  const plain = /\bUpdated\s+(?:on\s+)?([A-Z][a-z]+\s+\d{1,2},?\s+\d{4})/.exec(html);
  return plain ? toIsoDate(plain[1]) : null;
}

/**
 * @param {string|Buffer} raw Roher HTML-Abzug der Seite.
 * @returns {{boardId: string, snapshot: string|null, models: Array<{name: string, score: number, meta: {costUsd: number|null, outTokens: number|null, steps: number|null}}>}}
 */
export function parse(raw) {
  const html = String(raw).replace(/\0/g, "");
  const snapshot = findSnapshot(html);

  const models = [];
  // Jede Tabellenzeile beginnt mit data-chart-pin-source; der Split liefert
  // damit genau den Zeilenausschnitt bis zur nächsten Zeile.
  for (const row of html.split("data-chart-pin-source").slice(1)) {
    const nameM = /<span class="truncate font-medium text-foreground">([^<]+)<\/span>/.exec(row);
    if (!nameM) continue;
    const name = decodeEntities(nameM[1]);
    if (!name) continue;

    // "74<!-- -->%" (Mobile- und Desktop-Zelle identisch → erster Treffer genügt)
    const scoreM = /class="font-medium text-foreground">\s*([\d.,]+)\s*(?:<!-- -->)?%/.exec(row);
    if (!scoreM) continue;
    const pct = Number(scoreM[1].replace(/,/g, ""));
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) continue;

    // Bevorzugt der Mobile-Block mit Labels, sonst die Desktop-Zellen am Zeilenende.
    const costM = /Avg cost\s*<span[^>]*>([^<]+)<\/span>/.exec(row);
    const outM = /Out tok\s*<span[^>]*>([^<]+)<\/span>/.exec(row);
    const stepsM = /Steps\s*<span[^>]*>([^<]+)<\/span>/.exec(row);

    let costUsd = costM ? parseCost(costM[1]) : null;
    let outTokens = outM ? parseTokenCount(outM[1]) : null;
    let steps = stepsM ? parseTokenCount(stepsM[1]) : null;

    if (costUsd === null || outTokens === null || steps === null) {
      const tail = [...row.matchAll(/sm:w-\[5?\d+px\]">([^<]+)</g)].map((m) => m[1]);
      if (costUsd === null) {
        const c = /\$[\d.,]+/.exec(row);
        costUsd = c ? parseCost(c[0]) : null;
      }
      if (outTokens === null && tail.length) outTokens = parseTokenCount(tail[0]);
      if (steps === null && tail.length > 1) steps = parseTokenCount(tail[1]);
    }

    models.push({ name, score: pct, meta: { costUsd, outTokens, steps } });
  }

  return { boardId: BOARD_ID, snapshot, models };
}

export const PARSER = parse;
