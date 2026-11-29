/**
 * Helfer für Score-Boards: Seiten, die ihre Daten als Next.js-Flight-Payload
 * oder als JSON-<script> in den HTML-Snapshot legen. Reines Parsen, kein Netz.
 */

/** Alle self.__next_f.push([1,"..."])-Strings in Reihenfolge zu einem Text zusammensetzen. */
export function nextFlight(html) {
  const out = [];
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m;
  while ((m = re.exec(html))) {
    try { out.push(JSON.parse(m[1])); } catch { /* defekter Chunk: überspringen */ }
  }
  return out.join("");
}

/** JSON-Array nach `"key":` aus einem Text schneiden (klammernbilanziert, string-sicher). */
export function jsonArrayAfter(text, key) {
  const marker = `"${key}":[`;
  const at = text.indexOf(marker);
  if (at < 0) return null;
  const start = at + marker.length - 1; // zeigt auf '['
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) {
      try { return JSON.parse(text.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

/** JSON aus <script type="application/json" id="...">…</script>. */
export function jsonScript(html, id) {
  const re = new RegExp(`<script[^>]+type="application/json"[^>]+id="${id}"[^>]*>([\\s\\S]*?)</script>`);
  const m = html.match(re);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

/** Modellname → stabiler Slug (identisch zur Frontend-Normalisierung). */
export function slugify(s) {
  return String(s).toLowerCase()
    .replace(/\./g, "-")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Runden ohne 0.1-Artefakte. Werte bleiben sonst roh. */
export function round(v, digits = 4) {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}
