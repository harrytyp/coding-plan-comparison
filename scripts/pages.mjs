#!/usr/bin/env node
/**
 * Plan- und Anbieterseiten plus deutsche Einstiegsseite, erzeugt aus public/data/latest.json.
 *
 * Warum: die Hauptseite ist eine einzige URL mit clientseitigen Ansichten. Suchanfragen sind aber
 * konkret ("<Tarif> Preis", "<Anbieter> Tarife"). Diese Seiten decken den Longtail ab, mit denselben
 * Zahlen wie die App, ohne die App selbst anzufassen. Default-Ansicht der Hauptseite bleibt unberuehrt.
 *
 * Design wird aus public/coding-plan-comparison/index.html uebernommen, damit es kein zweites gibt.
 * Lauf: nach scripts/landing.mjs (das liefert das Stylesheet), vor scripts/seo.mjs (das listet die Seiten).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseYaml } from "./yaml.mjs";
import { collectPoints, slugify } from "./charts.mjs";
import { renderPageChart } from "./page-chart.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PUB = join(ROOT, "public");
const SITE = "https://vibeplan.cc";
const ALL_PLANS = `${SITE}/coding-plan-comparison/`;
const d = JSON.parse(readFileSync(join(PUB, "data", "latest.json"), "utf8"));
const plans = d.plans ?? [];
const today = (d.generatedAt ?? "").slice(0, 10) || new Date().toISOString().slice(0, 10);
const todayHuman = new Date(`${today}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const stats = d.statistics ?? {};

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const num = (n) => (Number.isFinite(n) ? Number(n).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "");
const usd3 = (n) => (Number.isFinite(n) ? `$${Number(n).toFixed(3)}` : "");
const usd = (n) => (Number.isFinite(n) ? `$${Number(n).toFixed(2)}` : "");
const big = (n) => {
  if (!Number.isFinite(n)) return "";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n));
};
const med = (a) => { const s = [...a].sort((x, y) => x - y); if (!s.length) return NaN; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const slug = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// Ein Design fuer alles: Tokens, Schriften und Basis kommen aus der App selbst
// (public/index.html), damit Plan-, Anbieter- und Modellseiten nicht nebenher altern.
const appHtml = join(PUB, "index.html");
if (!existsSync(appHtml)) { console.error("public/index.html fehlt"); process.exit(1); }
const appCss = readFileSync(appHtml, "utf8").match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
if (!appCss) { console.error("Kein <style> in public/index.html gefunden"); process.exit(1); }
const coreEnd = appCss.indexOf("/* ---------------------------------------------------------------- 4 header");
if (coreEnd < 0) { console.error("Abschnittsmarker '4 header' fehlt, Core nicht abtrennbar"); process.exit(1); }
const darkTokens = appCss.slice(0, coreEnd).match(/:root,\s*\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
const docLayer = readFileSync(join(ROOT, "scripts", "doc-style.css"), "utf8");
// Dokumentseiten stehen wie die App im Light-Theme, folgen aber einem dunklen System.
// Die App liegt im Site-Root, Dokumentseiten liegen eine Ebene tiefer: Schriften absolut verweisen,
// sonst sucht der Browser /plans/<slug>/fonts/ und bekommt 404.
const coreCss = appCss.slice(0, coreEnd).replaceAll("url('fonts/", "url('/fonts/");
const style = coreCss
  + (darkTokens ? `\n@media (prefers-color-scheme: dark) { html[data-theme="light"] {${darkTokens}\n} }\n` : "")
  + docLayer;

// Pareto-Grundlage fuer alle Seiten: ein Board, eine Punktmenge, ein Familienindex.
const board = (d.scoreBoards ?? []).find((b) => b.id === "aa-intelligence") ?? (d.scoreBoards ?? [])[0] ?? null;
const allPoints = board ? collectPoints(d, board) : [];
const familyOfModel = new Map();
for (const pl of plans) {
  for (const r of pl.modelRows ?? []) familyOfModel.set(slugify(r.model), slug(r.family || r.model));
}
const chartFor = (points, aria, highlight, caption) => (board ? renderPageChart(points, board, { aria, highlight, caption }) : "");
const pointsOf = (planId) => allPoints.filter((pt) => pt.planId === planId);

// Quellen-URLs fuer die Nachweise
let sources = [];
try { sources = (parseYaml(readFileSync(join(ROOT, "sources.yml"), "utf8")).sources ?? []); } catch { /* optional */ }
const srcById = new Map(sources.map((s) => [s.id, s]));

// Verlauf: eine Zeile pro Tag, gebaut von scripts/history.mjs aus der Git-Historie
let history = [];
try {
  history = readFileSync(join(ROOT, "data", "history.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
} catch { /* ohne Verlauf fehlt nur dieser Abschnitt */ }
const historyById = new Map();
for (const rec of history) {
  for (const [id, v] of Object.entries(rec.plans ?? {})) {
    if (!historyById.has(id)) historyById.set(id, []);
    historyById.get(id).push({ date: rec.date, p: v.p, t: v.t, d: v.d });
  }
}
const fmtDelta = (now, before, unit) => {
  if (before == null || now == null || before === now) return "";
  const rel = before === 0 ? null : (now - before) / before;
  const abs = big(Math.abs(now - before));
  if (rel == null) return ` (was ${big(before)})`;
  const pct = `${rel > 0 ? "+" : "−"}${Math.abs(rel * 100).toFixed(1)}%`;
  return ` (${pct}, ${rel > 0 ? "+" : "−"}${abs} ${unit})`;
};

// Kennzahl wie auf der Vergleichsseite und in der App: Median der Tokens pro Dollar
const excluded = (p) => p.tag === "no API" || p.tag === "CLI only";
const measured = [];
for (const p of plans) {
  if (excluded(p)) continue;
  const paid = p.price?.paidPrice ?? p.price?.monthlyUsd ?? null;
  if (!(paid > 0)) continue; // Gratis-Tarife haben keine sinnvolle Kennzahl pro Dollar
  const rows = (p.modelRows ?? []).filter((r) => r.rawTokensPerMonth > 0);
  if (rows.length < 3) continue; // gleiche Huerde wie die Vergleichsseite, sonst zu duenne Seiten
  measured.push({ p, paid, rows, tokensPerUsd: med(rows.map((r) => r.rawTokensPerMonth / (paid || 1))) });
}
measured.sort((a, b) => b.tokensPerUsd - a.tokensPerUsd);
const rankById = new Map(measured.map((m, i) => [m.p.id, i + 1]));
const medianTokens = med(measured.map((m) => m.tokensPerUsd));

function shell(title, description, canonical, body, ld) {
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${canonical}">
<meta name="robots" content="index,follow,max-snippet:-1,max-image-preview:large">
<meta name="theme-color" content="#f3f5f7" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0d1115" media="(prefers-color-scheme: dark)">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="alternate" type="application/atom+xml" title="vibeplan.cc changelog" href="/feed.xml">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${SITE}/og-image.png">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(ld)}</script>
<style>${style}</style>
</head>
<body>
<div class="wrap">
<header>
  <a class="brand" href="/"><img src="/favicon.svg" alt="">vibeplan.cc</a>
  <a class="cta" href="/#overview">Open the interactive comparison</a>
</header>
${body}
</div>
</body>
</html>
`;
}

function sourceList(ids, verifiedAt) {
  const items = (ids ?? []).map((id) => {
    const s = srcById.get(id);
    return s ? `<li><a href="${esc(s.url)}" rel="nofollow noopener">${esc(s.url)}</a>${s.note ? ` <span class="prov">${esc(s.note)}</span>` : ""}</li>` : `<li><span class="prov">${esc(id)}</span></li>`;
  }).join("\n");
  return `<ul>${items || "<li>No source recorded</li>"}</ul>\n<p class="note">Last checked${verifiedAt ? `: ${esc(verifiedAt)}` : ""}. Every figure here is from the sources above, nothing is estimated. Method and caveats: <a href="/#method">methodology</a>, price changes: <a href="/feed.xml">changelog feed</a>.</p>`;
}

// ----------------------------------------------------------------- Planseiten
const planDirs = [];
for (const { p, paid, rows, tokensPerUsd } of measured) {
  const rank = rankById.get(p.id);
  const provSlug = slug(p.provider);
  const url = `${SITE}/plans/${slug(p.id)}/`;
  const siblings = measured.filter((m) => m.p.provider === p.provider && m.p.id !== p.id);
  const quotaRows = (p.quotas ?? []).map((q) => `      <tr><td>${esc(q.label)}</td><td class="num">${q.amount != null ? esc(String(q.amount)) : "not published"}${q.unit ? ` ${esc(q.unit)}` : ""}</td><td>${esc(q.window ?? "")}</td><td>${esc(q.refresh ?? "")}</td><td>${esc(q.disclosure ?? "")}</td></tr>`).join("\n");
  const modelRows = [...rows].sort((a, b) => (b.requestsPerMonth ?? 0) - (a.requestsPerMonth ?? 0)).slice(0, 30).map((r) => `      <tr><td><a href="${SITE}/models/${slug(r.family || r.model)}/">${esc(r.model)}</a></td><td class="num">${big(r.rawTokensPerMonth)}</td><td class="num">${usd(r.costPerRequest)}</td><td class="num">${num(r.requestsPerMonth)}</td><td>${r.capUsd != null ? `${usd(r.capUsd)} cap` : ""}${r.privacy?.retentionDays === true ? " zero retention" : ""}${r.privacy?.training === true ? " trains on data" : ""}</td></tr>`).join("\n");
  // Verlauf: nur Tage, an denen sich Preis, Rate oder Offenlegung geaendert haben
  const hist = historyById.get(p.id) ?? [];
  const changes = [];
  for (let i = 0; i < hist.length; i++) {
    const prev = i > 0 ? hist[i - 1] : null;
    if (!prev || prev.p !== hist[i].p || prev.t !== hist[i].t || prev.d !== hist[i].d) changes.push({ ...hist[i], prev });
  }
  const histRows = changes.slice(-12).reverse().map((h) => `      <tr><td>${esc(h.date)}</td><td class="num">${usd(h.p)}${h.prev ? fmtDelta(h.p, h.prev.p, "USD") : ""}</td><td class="num">${h.t ? big(h.t) + fmtDelta(h.t, h.prev?.t, "tokens") : ""}</td><td>${esc(h.d)}</td></tr>`).join("\n");
  const histSection = hist.length > 1
    ? `<h2>Price history</h2>
<p class="note">Tracked since ${esc(hist[0].date)}: ${changes.length === 1 ? "1 recorded change" : `${changes.length} recorded changes`} in price, tokens per dollar or disclosure, newest first. Rebuilt from the daily snapshots in the repository history, not maintained by hand.</p>
<table>
  <thead><tr><th>Date</th><th>Price</th><th>Tokens per dollar</th><th>Disclosure</th></tr></thead>
  <tbody>
${histRows}
  </tbody>
</table>`
    : "";

  const title = `${p.name}: ${usd(paid)} a month, ${rows.length} models`;
  const desc = `${p.name} (${p.provider}) costs ${usd(paid)} a month, fees included. ${rows.length} models with a published rate, ${big(tokensPerUsd)} tokens per dollar for the median model.`;
  const body = `<nav class="note"><a href="/coding-plan-comparison/">All plans</a> · <a href="/providers/${provSlug}/">${esc(p.provider)}</a> · <a href="/models/">Models</a> · <a href="/de/">Deutsch</a></nav>
<h1>${esc(p.name)}</h1>
<dl class="meta">
  <div><dt>Provider</dt><dd><a href="${SITE}/providers/${provSlug}/">${esc(p.provider)}</a></dd></div>
  <div><dt>Price</dt><dd>${usd(paid)} a month, fees included</dd></div>
  <div><dt>Tokens per dollar</dt><dd>${big(tokensPerUsd)}, median model</dd></div>
  <div><dt>Models</dt><dd>${rows.length}</dd></div>
  <div><dt>Limits</dt><dd>${(() => {
    const q = p.quotas ?? [];
    if (q.some((x) => x.disclosure === "exact")) return "published";
    if (q.some((x) => x.disclosure === "measured")) return "measured, not published";
    return "not published";
  })()}</dd></div>
  <div><dt>Checked</dt><dd>${todayHuman}</dd></div>
</dl>
${pointsOf(p.id).length ? `${chartFor(pointsOf(p.id), `Price against score for the models in ${p.name}`)}` : ""}
<h2>Published limits</h2>
${quotaRows ? `<table>\n    <thead><tr><th>Quota</th><th>Amount</th><th>Window</th><th>Refresh</th><th>Source says</th></tr></thead>\n    <tbody>\n${quotaRows}\n    </tbody>\n  </table>` : `<p class="note">This plan does not publish a numeric quota. That is why it is not part of the ranking.</p>`}
${p.priceNote ? `<p class="note">${esc(p.priceNote)}</p>` : ""}
${p.notes ? `<p class="note">${esc(p.notes)}</p>` : ""}
<h2>What each model costs here</h2>
${modelRows ? `<table>\n    <thead><tr><th>Model</th><th>Tokens per month</th><th>Per request</th><th>Requests per month</th><th>Notes</th></tr></thead>\n    <tbody>\n${modelRows}\n    </tbody>\n  </table>\n  <p class="note">${rows.length > 30 ? `Top 30 by headroom, all ${rows.length} are in the ` : "All figures are in the "}<a href="${ALL_PLANS}">full comparison</a>.</p>` : `<p class="note">No per-model rates published for this plan.</p>`}
<h2>Sources</h2>
${sourceList(p.sourceIds, p.verifiedAt)}
${siblings.length ? `<h2>Other ${esc(p.provider)} plans</h2>\n<ul>${siblings.slice(0, 12).map((m) => `<li><a href="${SITE}/plans/${slug(m.p.id)}/">${esc(m.p.name)}</a> (${usd(m.paid)}, ${big(m.tokensPerUsd)} tokens per dollar)</li>`).join("")}</ul>` : ""}
${histSection}
<h2>All plans</h2>
<p>Chart, filters and ${stats.totalPlans ?? plans.length} plans: <a href="${ALL_PLANS}">the full comparison</a>. German entry page: <a href="/de/">KI-Coding-Abos im Vergleich</a>.</p>`;
  const ld = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: title,
    description: desc,
    url,
    inLanguage: "en",
    isPartOf: { "@type": "WebSite", name: "vibeplan.cc", url: SITE },
    breadcrumb: { "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "AI coding plan comparison", item: ALL_PLANS },
      { "@type": "ListItem", position: 2, name: `${p.name} pricing and limits`, item: url },
    ] },
    ...(p.verifiedAt ? { dateModified: p.verifiedAt } : {}),
  };
  const dir = join(PUB, "plans", slug(p.id));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), shell(title, desc, url, body, ld));
  planDirs.push(slug(p.id));
}

// ----------------------------------------------------------------- Modellseiten
// Eine Seite pro Modellfamilie, gebaut aus denselben Zeilen wie die Planseiten.
// Kein Handpflegen: verschwindet ein Modell aus allen Plaenen, verschwindet die Seite.
const modelIndex = new Map();
for (const m of measured) {
  for (const r of m.rows) {
    const ms = slug(r.family || r.model || "");
    if (!ms) continue;
    if (!modelIndex.has(ms)) modelIndex.set(ms, []);
    modelIndex.get(ms).push({ m, r });
  }
}
const labelFor = (entries) => {
  const counts = new Map();
  for (const { r } of entries) counts.set(r.model, (counts.get(r.model) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))[0][0];
};
const modelDirs = [];
const modelList = [];
for (const [ms, alle] of modelIndex) {
  // Dasselbe Modell steht in einem Plan teils unter zwei Schreibweisen: eine Zeile pro Plan,
  // und zwar die mit dem meisten Headroom.
  const byPlan = new Map();
  for (const e of alle) {
    const prev = byPlan.get(e.m.p.id);
    if (!prev || (e.r.requestsPerMonth ?? 0) > (prev.r.requestsPerMonth ?? 0)) byPlan.set(e.m.p.id, e);
  }
  const entries = [...byPlan.values()];
  if (entries.length < 2) continue; // Einzelfaelle bekommen keine eigene Seite
  const label = labelFor(entries);
  const url = `${SITE}/models/${ms}/`;
  // Sortiert nach Headroom, nicht nach Kosten: der Preis pro Request ist bei den meisten
  // Modellen in jedem Abo derselbe, unterschiedlich ist, wie viele Requests man bekommt.
  const sorted = [...entries].sort((a, b) => (b.r.requestsPerMonth ?? 0) - (a.r.requestsPerMonth ?? 0));
  const best = sorted[0];
  const least = sorted[sorted.length - 1];
  const rates = [...new Set(entries.map((e) => e.r.costPerRequest).filter((v) => v != null))];
  // Ein "Bereich" aus Rundungsrauschen ist keiner: unter 2 Prozent Unterschied ist es ein Preis.
  const rateLow = rates.length ? Math.min(...rates) : null;
  const rateHigh = rates.length ? Math.max(...rates) : null;
  const sameRate = rateLow != null && rateHigh / rateLow - 1 < 0.1;
  const rateText = rateLow == null
    ? "has no published rate per request"
    : sameRate
      ? `costs about <strong>${usd3(rateLow)}</strong> per request everywhere`
      : `costs between <strong>${usd3(rateLow)}</strong> and <strong>${usd3(rateHigh)}</strong> per request`;
  const cheapestPrice = [...entries].sort((a, b) => (a.m.paid ?? 9e9) - (b.m.paid ?? 9e9))[0];
  const planRows = sorted.map(({ m, r }) => `      <tr><td><a href="${SITE}/plans/${slug(m.p.id)}/">${esc(m.p.name)}</a></td><td>${esc(m.p.provider)}</td><td class="num">${usd(m.paid)}</td><td class="num">${usd3(r.costPerRequest)}</td><td class="num">${big(r.rawTokensPerMonth)}</td><td class="num">${num(r.requestsPerMonth)}</td></tr>`).join("\n");

  // Nachbarmodelle: stecken in denselben Plaenen, also der naechste sinnvolle Klick
  const share = new Map();
  const planIds = new Set(entries.map((e) => e.m.p.id));
  for (const m of measured) {
    if (!planIds.has(m.p.id)) continue;
    for (const r of m.rows) {
      const other = slug(r.family || r.model || "");
      if (!other || other === ms) continue;
      if ((modelIndex.get(other)?.length ?? 0) < 2) continue;
      share.set(other, (share.get(other) ?? 0) + 1);
    }
  }
  const neighbours = [...share.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);

  const title = rateLow == null
    ? `${label} in ${entries.length} plans`
    : `${label} in ${entries.length} plans, from ${usd3(rateLow)} per request`;
  const desc = `${label} comes with ${entries.length} of the ${measured.length} plans on this site. From ${num(least.r.requestsPerMonth)} to ${num(best.r.requestsPerMonth)} requests a month for the same model.`;
  const body = `<nav class="note"><a href="/coding-plan-comparison/">All plans</a> · <a href="${SITE}/#overview">Pareto board</a> · <a href="/models/">Models</a> · <a href="/de/">Deutsch</a></nav>
<h1>${esc(label)}</h1>
<dl class="meta">
  <div><dt>Plans</dt><dd>${entries.length} of ${measured.length}</dd></div>
  ${(() => {
    const meta = d.modelMeta?.byFamily ?? {};
    const caps = [...new Set(entries.map((e) => e.r?.family).filter(Boolean))]
      .map((f) => meta[f])
      .filter((c) => c && c.verified);
    if (!caps.length) return "";
    const inputs = [...new Set(caps.flatMap((c) => c.input))];
    const outputs = [...new Set(caps.flatMap((c) => c.output))];
    const kind = caps.find((c) => !c.generates)?.kind;
    const label = kind === "decision" ? "decision only, no text output"
      : kind === "unit" ? "billing unit, not a model"
      : `${inputs.join(", ")} in, ${outputs.join(", ") || "no output"} out`;
    return `<div><dt>Capabilities</dt><dd>${esc(label)}</dd></div>`;
  })()}
  <div><dt>Cheapest plan</dt><dd><a href="${SITE}/plans/${slug(cheapestPrice.m.p.id)}/">${esc(cheapestPrice.m.p.name)}</a>, ${usd(cheapestPrice.m.paid)} a month</dd></div>
  ${(() => {
    const meta = d.modelMeta?.byFamily ?? {};
    const caps = [...new Set(entries.map((e) => e.r?.family).filter(Boolean))].map((f) => meta[f]).filter(Boolean);
    const silent = caps.length > 0 && caps.every((c) => !c.generates);
    if (silent) return "";
    return `${rateLow == null ? "" : `<div><dt>Per request</dt><dd>${usd3(rateLow)}</dd></div>`}
  <div><dt>Most headroom</dt><dd>${num(best.r.requestsPerMonth)} requests a month, <a href="${SITE}/plans/${slug(best.m.p.id)}/">${esc(best.m.p.name)}</a></dd></div>`;
  })()}
  <div><dt>Checked</dt><dd>${todayHuman}</dd></div>
</dl>
${chartFor(allPoints.filter((pt) => familyOfModel.get(pt.slug) === ms), `Price against score for ${label}`) || ""}
<h2>Plans with this model</h2>
<table>
  <thead><tr><th>Plan</th><th>Provider</th><th class="num">Price / month</th><th class="num">Per request</th><th class="num">Tokens / month</th><th class="num">Requests / month</th></tr></thead>
  <tbody>
${planRows}
  </tbody>
</table>
<p class="note">Sorted by headroom for this model, most first. Every figure is in the <a href="${ALL_PLANS}">full comparison</a>.</p>
${neighbours.length ? `<h2>Other models in these plans</h2>\n<ul>${neighbours.map(([other, n]) => `<li><a href="${SITE}/models/${slug(other)}/">${esc(labelFor(modelIndex.get(other)))}</a> <span class="prov">in ${n} of these plans</span></li>`).join("")}</ul>` : ""}
<h2>All plans</h2>
<p>Chart, filters and ${stats.totalPlans ?? plans.length} plans: <a href="${ALL_PLANS}">the full comparison</a>.</p>
<h2>Sources</h2>
<p class="note">Method and caveats: <a href="/#method">methodology</a>. Price changes: <a href="/feed.xml">changelog feed</a>.</p>`;
  const ld = {
    "@context": "https://schema.org",
    "@type": "WebPage",
    name: title,
    description: desc,
    url,
    inLanguage: "en",
    isPartOf: { "@type": "WebSite", name: "vibeplan.cc", url: SITE },
    breadcrumb: { "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "AI coding plan comparison", item: ALL_PLANS },
      { "@type": "ListItem", position: 2, name: label, item: url },
    ] },
  };
  const dir = join(PUB, "models", ms);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), shell(title, desc, url, body, ld));
  modelDirs.push(ms);
  modelList.push({ ms, label, plans: entries.length, rateLow, cheapest: cheapestPrice });
}

// Uebersicht aller Modellseiten: der Einstieg, auf den llms.txt und Breadcrumbs zeigen
if (modelList.length) {
  const sorted = [...modelList].sort((a, b) => b.plans - a.plans || a.label.localeCompare(b.label));
  const rows = sorted.map((m) => `      <tr><td><a href="${SITE}/models/${m.ms}/">${esc(m.label)}</a></td><td class="num">${m.plans}</td><td class="num">${m.rateLow == null ? "" : usd3(m.rateLow)}</td><td><a href="${SITE}/plans/${slug(m.cheapest.m.p.id)}/">${esc(m.cheapest.m.p.name)}</a></td></tr>`).join("\n");
  const title = `Models in the tracked plans (${modelList.length})`;
  const desc = `${modelList.length} models appear in the plans on this site, with the number of plans that include each one, the rate per request and the plan that charges least for it.`;
  const body = `<nav class="note"><a href="/coding-plan-comparison/">All plans</a> · <a href="${SITE}/#overview">Pareto board</a> · <a href="/models/">Models</a> · <a href="/de/">Deutsch</a></nav>
<h1>Models in the tracked coding plans</h1>
<dl class="meta">
  <div><dt>Models</dt><dd>${modelList.length}</dd></div>
  <div><dt>Plans</dt><dd>${measured.length}</dd></div>
  <div><dt>Checked</dt><dd>${todayHuman}</dd></div>
</dl>
<h2>All models</h2>
<table>
  <thead><tr><th>Model</th><th class="num">Plans</th><th class="num">Per request</th><th>Cheapest plan</th></tr></thead>
  <tbody>
${rows}
  </tbody>
</table>
<p class="note">Sorted by how many plans include the model. The data behind it: <a href="/data/latest.json">latest.json</a>.</p>
<h2>Sources</h2>
<p class="note">Prices checked ${todayHuman}, from the official plan pages. Method and caveats: <a href="/#method">methodology</a>.</p>`;
  const ld = { "@context": "https://schema.org", "@type": "CollectionPage", name: title, description: desc, url: `${SITE}/models/`, inLanguage: "en", isPartOf: { "@type": "WebSite", name: "vibeplan.cc", url: SITE } };
  mkdirSync(join(PUB, "models"), { recursive: true });
  writeFileSync(join(PUB, "models", "index.html"), shell(title, desc, `${SITE}/models/`, body, ld));
}

// Alte Modellseiten entfernen, die es in diesem Datenlauf nicht mehr gibt
{
  const base = join(PUB, "models");
  if (existsSync(base)) {
    const keep = new Set(modelDirs);
    for (const e of readdirSync(base, { withFileTypes: true })) {
      if (e.isDirectory() && !keep.has(e.name)) rmSync(join(base, e.name), { recursive: true, force: true });
    }
  }
}

// -------------------------------------------------------------- Anbieterseiten
const byProvider = new Map();
for (const m of measured) {
  const k = m.p.provider;
  if (!byProvider.has(k)) byProvider.set(k, []);
  byProvider.get(k).push(m);
}
const provDirs = [];
for (const [provider, list] of byProvider) {
  const ps = slug(provider);
  const url = `${SITE}/providers/${ps}/`;
  list.sort((a, b) => b.tokensPerUsd - a.tokensPerUsd);
  const rowsHtml = list.map((m) => `      <tr><td><a href="${SITE}/plans/${slug(m.p.id)}/">${esc(m.p.name)}</a></td><td class="num">${usd(m.paid)}</td><td class="num strong">${big(m.tokensPerUsd)}</td><td class="num">${m.rows.length}</td><td>${esc(m.p.disclosure ?? "undisclosed")}</td></tr>`).join("\n");
  const title = `${provider} plans and prices`;
  const desc = `${list.length} ${provider} plan${list.length === 1 ? "" : "s"} with price, published limits and tokens per dollar paid.`;
  const providerModels = new Map();
  for (const m of list) {
    for (const r of m.rows) {
      const other = String(r.family || r.model || "").toLowerCase();
      if (!other || (modelIndex.get(other)?.length ?? 0) < 2) continue;
      providerModels.set(other, (providerModels.get(other) ?? 0) + 1);
    }
  }
  const modelsHtml = [...providerModels.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)
    .map(([other, n]) => `<li><a href="${SITE}/models/${slug(other)}/">${esc(labelFor(modelIndex.get(other)))}</a> <span class="prov">in ${n} plan${n === 1 ? "" : "s"}</span></li>`).join("");
  const body = `<nav class="note"><a href="/coding-plan-comparison/">All plans</a>${list.length === 1 ? ` · <a href="${SITE}/plans/${slug(list[0].p.id)}/">${esc(list[0].p.name)}</a>` : ""} · <a href="/models/">Models</a> · <a href="/de/">Deutsch</a></nav>
<h1>${esc(provider)} plans</h1>
<dl class="meta">
  <div><dt>Plans</dt><dd>${list.length}</dd></div>
  <div><dt>Cheapest</dt><dd>${usd(Math.min(...list.map((m) => m.paid)))} a month</dd></div>
  <div><dt>Best tokens per dollar</dt><dd>${big(list[0].tokensPerUsd)}</dd></div>
  <div><dt>Checked</dt><dd>${todayHuman}</dd></div>
</dl>
${allPoints.length ? `${chartFor(allPoints.filter((pt) => pt.provider === provider), `Price against score, ${provider}`)}\n` : ""}<table>
  <thead><tr><th>Plan</th><th>Price</th><th>Tokens per dollar</th><th>Models</th><th>Disclosure</th></tr></thead>
  <tbody>
${rowsHtml}
  </tbody>
</table>
<h2>All plans</h2>
<p>Chart and filters for ${stats.totalPlans ?? plans.length} plans from every provider: <a href="${ALL_PLANS}">the full comparison</a>.</p>
${modelsHtml ? `<h2>Models used in these plans</h2>\n<ul>${modelsHtml}</ul>` : ""}
<h2>Sources</h2>
<p class="note">Method and caveats: <a href="/#method">methodology</a>.</p>`;
  const ld = { "@context": "https://schema.org", "@type": "CollectionPage", name: title, description: desc, url, inLanguage: "en", isPartOf: { "@type": "WebSite", name: "vibeplan.cc", url: SITE } };
  const dir = join(PUB, "providers", ps);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), shell(title, desc, url, body, ld));
  provDirs.push(ps);
}

// ------------------------------------------------------- Deutsche Einstiegsseite
{
  const top = measured.slice(0, 20);
  const rowsHtml = top.map((m, i) => `      <tr><td class="num">${i + 1}</td><td><a href="${SITE}/plans/${slug(m.p.id)}/">${esc(m.p.name)}</a><span class="prov">${esc(m.p.provider)}</span></td><td class="num">${usd(m.paid)}</td><td class="num strong">${big(m.tokensPerUsd)}</td><td class="num">${m.rows.length}</td><td>${esc(m.p.disclosure ?? "undisclosed")}</td></tr>`).join("\n");
  const url = `${SITE}/de/`;
  const title = "KI-Coding-Abos im Vergleich: was ein Dollar wirklich bringt";
  const desc = `${stats.totalPlans ?? plans.length} KI-Coding-Abos nach Tokens pro gezahltem Dollar sortiert, nur mit veroeffentlichten Preisen und Limits, taeglich neu aus offiziellen Quellen. Preise inklusive Gebuehren.`.replace("veroeffentlichten", "veröffentlichten").replace("taeglich", "täglich").replace("Gebuehren", "Gebühren");
  const body = `<nav class="note"><a href="/coding-plan-comparison/">English</a> · <a href="/#overview">Interaktive Ansicht</a></nav>
<h1>KI-Coding-Abos im Vergleich 2026</h1>
<p class="lede">Welches KI-Abo bringt am meisten Arbeit fürs Geld? Diese Übersicht ordnet die ${measured.length} Tarife mit veröffentlichten, wiederkehrenden Zahlen nach Tokens pro gezahltem Dollar, täglich neu gebaut aus offiziellen Quellen. Preise inklusive Bearbeitungsgebühren, wo welche anfallen. Keine Schätzungen: was ein Anbieter nicht veröffentlicht, steht hier nicht.</p>
<div class="facts">
  <span><b>${stats.totalPlans ?? plans.length}</b>Tarife erfasst</span>
  <span><b>${measured.length}</b>mit belastbaren Zahlen</span>
  <span><b>${stats.sourceCount ?? ""}</b>Quellen</span>
  <span><b>${today}</b>Stand</span>
</div>
<h2>Die stärksten Tarife</h2>
<table>
  <thead><tr><th>Rang</th><th>Tarif</th><th>Preis</th><th>Tokens pro $</th><th>Modelle</th><th>Angaben</th></tr></thead>
  <tbody>
${rowsHtml}
  </tbody>
</table>
<p class="note">Gerechnet auf einen Vergleichspreis von einem Dollar pro Monat: veröffentlichter Umfang geteilt durch den tatsächlich gezahlten Monatspreis, jeweils als Median über die Modelle des Tarifs. Tarife ohne API-Zugang bleiben draußen, ebenso Modelle, die laut Anbieter mit den Daten trainieren.</p>
<h2>Häufige Fragen</h2>
<h3>Warum fehlen manche Tarife im Ranking?</h3>
<p>Nur Tarife mit veröffentlichtem, wiederkehrendem Limit sind vergleichbar. Anbieter, die ihre Grenzen offenlassen, bleiben bewusst draußen statt geschätzt zu werden.</p>
<h3>Sind die Preise inklusive Gebühren?</h3>
<p>Ja. Bearbeitungsgebühren sind eingerechnet, damit eine Zahl steht, die man wirklich zahlt. Wo ein Anbieter nur einen Listenpreis nennt, steht der Listenpreis.</p>
<h3>Wie aktuell sind die Zahlen?</h3>
<p>Die Pipeline läuft jeden Tag, jede Zeile trägt ihr Prüfdatum und ihre Quelle. Änderungen stehen im <a href="/feed.xml">Changelog-Feed</a>.</p>
<h3>Was bedeutet "Angaben"?</h3>
<p>Wie offen der Anbieter seinen Umfang dokumentiert: disclosed, partial, reported, reference oder undisclosed. Nur disclosed und partial landen im Ranking.</p>
<h2>Weiter</h2>
<p>Interaktive Ansicht mit Chart, Filtern und Rechner: <a href="/#overview">vibeplan.cc</a>. English version: <a href="/coding-plan-comparison/">AI coding plan comparison</a>.</p>`;
  const ld = { "@context": "https://schema.org", "@type": "WebPage", name: title, description: desc, url, inLanguage: "de", isPartOf: { "@type": "WebSite", name: "vibeplan.cc", url: SITE } };
  const dir = join(PUB, "de");
  mkdirSync(dir, { recursive: true });
  let html = shell(title, desc, url, body, ld).replace('<html lang="en" data-theme="light">', '<html lang="de" data-theme="light">');
  html = html.replace(`<link rel="canonical" href="${url}">`, `<link rel="canonical" href="${url}">\n<link rel="alternate" hreflang="en" href="${ALL_PLANS}">\n<link rel="alternate" hreflang="de" href="${url}">\n<link rel="alternate" hreflang="x-default" href="${ALL_PLANS}">`);
  writeFileSync(join(dir, "index.html"), html);
}

// Aufraeumen: nur selbst erzeugte Verzeichnisse, die nicht mehr gebraucht werden
for (const [base, keep] of [["plans", planDirs], ["providers", provDirs]]) {
  const dir = join(PUB, base);
  if (!existsSync(dir)) continue;
  const mark = join(dir, ".generated.json");
  let before = [];
  try { before = JSON.parse(readFileSync(mark, "utf8")); } catch { before = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); }
  for (const old of before) {
    if (!keep.includes(old)) rmSync(join(dir, old), { recursive: true, force: true });
  }
  writeFileSync(mark, JSON.stringify(keep.sort(), null, 0));
}

console.log(`Seiten erzeugt: ${planDirs.length} Plaene, ${provDirs.length} Anbieter, 1 deutsche Einstiegsseite, Stand ${today}`);
