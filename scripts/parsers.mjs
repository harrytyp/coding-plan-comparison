/**
 * parsers.mjs, Parser für alle Quellen aus sources.yml.
 * Jeder Parser nimmt den rohen Snapshot (Buffer/String) und liefert strukturierte Daten.
 * Deterministisch: gleicher Input → gleicher Output. Kein Netzwerk hier.
 */
import { parseYaml } from "./yaml.mjs";
import { parse as parseScoreAa } from "./scoreboards/aa-models.mjs";
import { parse as parseScoreOpenDesign } from "./scoreboards/open-design.mjs";
import { parse as parseScoreDeepSwe } from "./scoreboards/deepswe.mjs";
import { parse as parseScoreTerminalBench } from "./scoreboards/terminal-bench.mjs";


// ---------- HTML → Text-Helfer ----------
export function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

// (Section-Slicing gibt es hier bewusst nicht mehr: Mintlify-Seiten rendern ihre
// Inhalte zusätzlich als JS-Payload, dadurch wandern Abschnittsgrenzen.)

// ---------- Parser: fx-rates (Währungskurse, JSON) ----------
// Extrahiert NUR die relevanten Währungen → stabiler, kleiner Output
// (volles rates-Objekt würde bei jedem API-Refresh den contentHash ändern).
const FX_CURRENCIES = ["EUR", "CNY", "GBP", "JPY"];
export function parseFx(raw) {
  const data = JSON.parse(raw);
  const rates = data?.rates ?? {};
  const out = { base: data?.base_code ?? "USD", updatedAt: data?.time_last_update_utc ?? null, rates: {} };
  for (const c of FX_CURRENCIES) {
    if (typeof rates[c] === "number" && rates[c] > 0) out.rates[c] = rates[c];
  }
  return out;
}

// ---------- Parser: ocgo-pricing (JSON) ----------
export function parseOcgo(raw) {
  const data = JSON.parse(raw);
  return {
    // KEIN fetchedAt, volatiler Timestamp, würde contentHash falsch-positiv machen.
    sourceUrl: data.sourceUrl,
    // Tarif-Liste aus dem Feed (seit 09/2026: Go $10 / Go Plus $40). Nicht hart
    // kodieren: ein neu eingeschobener Tarif würde sonst still aus dem Katalog fallen.
    plans: (data.plans ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      priceMonthly: p.priceMonthly ?? null,
      creditsMonthly: p.creditsMonthly ?? null,
      sourceUrl: p.sourceUrl ?? null,
    })),
    monthlyCredit: data.monthlyCredit,
    monthlyCost: data.monthlyCost,
    peakHours: data.peakHours,
    models: (data.models ?? []).map((m) => ({
      name: m.name,
      tier: m.tier ?? null,
      input: m.input,
      output: m.output,
      cachedRead: m.cachedRead,
      cachedWrite: m.cachedWrite ?? null,
      // usage ist seit dem Tarif-Split ein Objekt ({go, "go-plus"}), vorher eine Zahl.
      usage: m.usage,
      multiplier: m.multiplier ?? null,
      pattern: m.pattern ?? null,
      effectiveInput: m.effectiveInput ?? null,
      effectiveOutput: m.effectiveOutput ?? null,
      effectiveCachedRead: m.effectiveCachedRead ?? null,
      effectiveCachedWrite: m.effectiveCachedWrite ?? null,
      provider: m.provider ?? null,
      privacy: m.privacy ?? null,
    })),
  };
}

// ---------- Parser: cc-pricing (JSON) ----------
export function parseCc(raw) {
  const data = JSON.parse(raw);
  return {
    // KEIN fetchedAt, volatiler Timestamp, würde contentHash falsch-positiv machen.
    sourceUrl: data.sourceUrl,
    plans: (data.plans ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      priceMonthly: p.priceMonthly,
      creditsMonthly: p.creditsMonthly,
      requestEstimate: p.requestEstimate ?? null,
      apiAccess: p.apiAccess ?? null,
      limits: p.limits ?? null,
      defaultAllowance: p.defaultAllowance ?? null,
      modelsIncluded: p.modelsIncluded ?? null,
      sourceUrl: p.sourceUrl ?? null,
    })),
    models: (data.models ?? []).map((m) => ({
      id: m.id,
      name: m.name,
      provider: m.provider ?? null,
      category: m.category ?? null,
      tier: m.tier ?? null,
      input: m.input,
      output: m.output,
      cachedRead: m.cachedRead,
      cachedWrite: m.cachedWrite ?? null,
      listInput: m.listInput ?? null,
      listOutput: m.listOutput ?? null,
      allowances: m.allowances ?? null,
      pattern: m.pattern ?? null,
      deal: m.deal ?? null,
      availability: m.availability ?? null,
    })),
  };
}

// ---------- Parser: GLM Coding Plan Overview (HTML) ----------
export function parseGlmOverview(html) {
  const text = htmlToText(html);
  const out = { quotas: [], formula: null, mcpPerCall: null, offPeakDiscount: null, models: [] };

  // Quoten: "Lite 套餐 2,000 10,000" Tabelle, direkt im Text suchen (Section-Grenzen sind fragil)
  const quotaRe = /(Lite|Pro|Max)\s*套餐\s*([\d,]+)\s*([\d,]+)/g;
  let qm;
  const seenTiers = new Set();
  while ((qm = quotaRe.exec(text))) {
    const tier = qm[1].toLowerCase();
    if (seenTiers.has(tier)) continue; // nur erste (echte) Tabelle
    seenTiers.add(tier);
    out.quotas.push({
      tier,
      h5: parseInt(qm[2].replace(/,/g, ""), 10),
      weekly: parseInt(qm[3].replace(/,/g, ""), 10),
    });
  }

  // Formel: "模型消耗积分数=（输入 Token × Input 抵扣系数 + 缓存命中 Token × Cached Input 抵扣系数 + 输出 Token × Output 抵扣系数） / 10000"
  //
  // Koeffizienten-Tabelle direkt aus den <tr>/<td> lesen, NICHT aus dem
  // Section-Text: die Mintlify-Seite rendert ihre Inhalte inzwischen auch als
  // JS-Payload, dadurch rutschte "积分抵扣计算方式" ans Dokumentende und die
  // Section-Grenze schnitt die Tabelle weg (models=[] ab 2026-10-20).
  const tblRowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/g;
  let tr;
  const seenModels = new Set();
  while ((tr = tblRowRe.exec(html))) {
    const cells = [...tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)]
      .map((c) => htmlToText(c[1]));
    const nameIdx = cells.findIndex((c) => /^GLM-\d/.test(c));
    if (nameIdx < 0) continue;
    const name = /^GLM-\d[\d.]*(?:-Flash)?/.exec(cells[nameIdx])[0];
    const nums = cells.slice(nameIdx + 1).map((c) => /^\d+(?:\.\d+)?$/.exec(c)?.[0]).filter(Boolean).map(Number);
    if (nums.length < 3 || seenModels.has(name)) continue;
    seenModels.add(name);
    out.models.push({ model: name, input: nums[0], cachedRead: nums[1], output: nums[2] });
  }

  // MCP: Zeile "MCP 工具 | 联网搜索 | — | — | 1.2" (Gedankenstrich = kein Input-Preis)
  const mcpRow = /<tr[^>]*>([\s\S]*?联网搜索[\s\S]*?)<\/tr>/.exec(html);
  if (mcpRow) {
    const nums = [...mcpRow[1].matchAll(/<td[^>]*>(\d+(?:\.\d+)?)<\/td>/g)].map((m) => parseFloat(m[1]));
    if (nums.length) out.mcpPerCall = nums[nums.length - 1];
  }

  if (out.models.length) {
    out.formula = "模型消耗积分数=（输入 Token × Input 抵扣系数 + 缓存命中 Token × Cached Input 抵扣系数 + 输出 Token × Output 抵扣系数）/ 10000";
  }

  // Off-Peak: "非高峰时段内，模型调用按基础积分消耗的 50% 抵扣"
  if (text.includes("非高峰时段内，模型调用按基础积分消耗的 50% 抵扣")) {
    out.offPeakDiscount = 0.5;
  }

  return out;
}

// ---------- Parser: Qwen Docs (HTML) ----------
export function parseQwenDocs(html) {
  const text = htmlToText(html);
  const out = { plans: [], taskConversion: null };
  // Preise + Quoten, zwei Fassungen derselben Seite:
  //   alt (bis 11/2026): "Price $ 50 /month ... Up to 6,000 requests per 5 hours"
  //   neu (ab 27.11.2026): "Pricing $ 50 /Month(s) ... 6,000 requests every 5 hours"
  const priceRe = /Pric(?:e|ing)\s*(?:US\$|\$)?\s*([\d.]+)\s*\/\s*month(?:\(s\))?/gi;
  const quotaRe = (unit) => new RegExp(`([\\d,]+)\\s*requests\\s+(?:every|per)\\s*${unit}`, "gi");
  const nums = (re) => [...text.matchAll(re)].map((x) => parseInt(x[1].replace(/,/g, ""), 10));
  const prices = [...text.matchAll(priceRe)].map((x) => parseFloat(x[1]));
  // Der Text nennt "Pricing" und "Usage limits"; Preis/Quote bleiben 1:1 aus der Quelle.
  const q5h = nums(quotaRe("5\\s*hours"));
  const qw = nums(quotaRe("week"));
  const qm = nums(quotaRe("month"));
  if (!prices.length || !qm.length) {
    throw new Error("qwen-docs: kein Tarif erkannt (Seitenlayout geaendert?)");
  }
  out.plans.push({ name: "Coding Plan Pro", price: prices[0], quota5h: q5h[0] ?? null, quotaWeek: qw[0] ?? null, quotaMonth: qm[0] ?? null });
  // Aufwands-Umrechnung, ebenfalls zwei Fassungen:
  //   alt: "Simple tasks typically use 5-10 calls, while complex tasks may use 10-30 or more"
  //   neu: "A simple task consumes about 5-10 calls, and a complex task about 10-30+ calls"
  const simple = /simple tasks?[^.]{0,40}?(\d+\s*[–-]\s*\d+)\s*calls?/i.exec(text);
  const complex = /complex tasks?[^.]{0,40}?(\d+\s*[–-]\s*\d+)/i.exec(text);
  if (simple && complex) out.taskConversion = `simple ${simple[1]} calls, complex ${complex[1]}+ calls`;
  return out;
}

// ---------- Parser: Qwen Token Personal (HTML) ----------
export function parseQwenTokenPersonal(html) {
  const text = htmlToText(html);
  const out = { plans: [], extraBundle: null };
  // Tabelle 11/2026: "Lite plan Essential plan Standard plan Pro plan Pricing
  // $6/month Limited-time new-user price $3/month ... Monthly quota 11,500 Credits ...".
  // Die 7-Tage-Quote wurde am 22.09.2026 abgeschafft, seither gilt die Monatsquote.
  const start = text.indexOf("Plans and pricing");
  const quotaIdx = text.indexOf("Monthly quota", start);
  const agentsIdx = text.indexOf("Concurrent Agents", quotaIdx);
  const table = start >= 0 ? text.slice(start, agentsIdx > quotaIdx ? agentsIdx : undefined) : text;
  const headEnd = table.indexOf("Pricing");
  // Namenszeile steht direkt vor "Pricing". Nur die letzten Treffer nehmen, damit
  // ein Inhaltsverzeichnis-Eintrag ("Lite plan") die Zuordnung nicht verschiebt.
  const headRaw = [...(headEnd >= 0 ? table.slice(Math.max(0, headEnd - 400), headEnd) : "").matchAll(/([A-Z][a-z]+) plan\b/g)].map((m) => m[1]);
  // Preise: regulär "$18/month", mit Aktion "$6/month Limited-time new-user price $3/month"
  const priceBlock = headEnd >= 0 ? table.slice(headEnd) : table;
  const prices = [...priceBlock.matchAll(/\$([\d.]+)\/month(?:\s*Limited-time[^$]{0,60}\$([\d.]+)\/month)?/g)]
    .map((m) => ({ original: parseFloat(m[1]), limited: m[2] ? parseFloat(m[2]) : parseFloat(m[1]) }));
  const quotaBlock = quotaIdx >= 0 ? text.slice(quotaIdx, agentsIdx > quotaIdx ? agentsIdx : quotaIdx + 400) : "";
  const quotas = [...quotaBlock.matchAll(/([\d,]+)\s*Credits/g)].map((m) => parseInt(m[1].replace(/,/g, ""), 10));
  // Lieber laut scheitern als still Tarife verlieren: Preiszeilen und Tarifnamen
  // müssen sich 1:1 decken (Layoutwechsel hat den Lauf am 05.11.2026 gerissen).
  if (!prices.length) throw new Error("qwen-token-personal: keine Preise in der Tariftabelle (Seitenlayout geaendert?)");
  const names = headRaw.slice(-prices.length);
  if (prices.length !== names.length) throw new Error(`qwen-token-personal: ${names.length} Tarifnamen vs. ${prices.length} Preise (Seitenlayout geaendert?)`);
  prices.forEach((p, i) => {
    out.plans.push({ name: names[i], originalPrice: p.original, limitedPrice: p.limited, quotaMonth: quotas[i] ?? null });
  });
  const bundle = /\$([\d.]+)\/bundle\/month,?\s*(?:with\s*)?([\d,]+)\s*Credits(?:\s*\/\s*|\s+per\s+)bundle/.exec(text);
  if (bundle) out.extraBundle = { price: parseFloat(bundle[1]), credits: parseInt(bundle[2].replace(/,/g, ""), 10) };
  return out;
}


// ---------- Parser: Xiaomi MiMo Token Plan (HTML-Docs) ----------
// Zwei Tabellen: Tarife (Monat/Jahr, Credits) und Verbrauchsregeln
// (Credits pro Token je Modell: Cache-Hit, Cache-Miss, Output).
export function parseMimo(html) {
  const text = htmlToText(html);
  const out = { plans: [], models: [], updatedAt: null, taskConversion: null, note: null };
  const monthly = text.slice(text.indexOf("Monthly Plan"), text.indexOf("Annual Package"));
  const annual = text.slice(text.indexOf("Annual Package"), text.indexOf("Team Edition"));
  const tierNames = ["Lite", "Standard", "Pro", "Max"];
  const prices = [...monthly.matchAll(/\$([\d.]+)\/month/g)].map((m) => parseFloat(m[1]));
  const credits = [...monthly.matchAll(/([\d.]+) billion Credits/g)].map((m) => Math.round(parseFloat(m[1]) * 1e9));
  const yearly = [...annual.matchAll(/\$([\d,.]+)\/year|USD ([\d,.]+)\/year/g)].map((m) => parseFloat((m[1] ?? m[2]).replace(/,/g, "")));
  const yearlyCredits = [...annual.matchAll(/([\d.]+) billion Credits/g)].map((m) => Math.round(parseFloat(m[1]) * 1e9));
  tierNames.forEach((name, i) => {
    if (prices[i] == null || credits[i] == null) return;
    out.plans.push({
      name,
      monthlyUsd: prices[i],
      monthlyCredits: credits[i],
      yearlyUsd: yearly[i] ?? null,
      yearlyCredits: yearlyCredits[i] ?? null,
    });
  });
  // Verbrauchsregeln: "mimo-v2.6-pro 2.5 Credits 300 Credits 600 Credits"
  const re = /mimo-v2\.(\d+)(?:-(pro|flash))?\s+([\d.]+) Credits\s+([\d.]+) Credits\s+([\d.]+) Credits/g;
  let m;
  const seen = new Set();
  while ((m = re.exec(text))) {
    const version = `V2.${m[1]}`;
    const variant = m[2] ? ` ${m[2][0].toUpperCase()}${m[2].slice(1)}` : "";
    const name = `MiMo ${version}${variant}`;
    if (seen.has(name)) continue;
    seen.add(name);
    // Nur die aktuellen Flaggschiffe (Docs: "all plans support the latest flagship
    // models mimo-v2.6-pro, mimo-v2.6-flash"); aeltere Versionen laufen aus.
    if (m[1] !== "6") continue;
    out.models.push({ name, apiId: `mimo-v2.${m[1]}${m[2] ? "-" + m[2] : ""}`, cachedRead: parseFloat(m[3]), input: parseFloat(m[4]), output: parseFloat(m[5]) });
  }
  const upd = /Update Time\s*([A-Z][a-z]+ \d{1,2}, \d{4})/.exec(text);
  if (upd) out.updatedAt = upd[1];
  const rounds = [...text.matchAll(/approximately\s*([\d,]+)\s*rounds of medium-to-complex tasks/g)].map((x) => x[1]);
  if (rounds.length) out.taskConversion = `official scenario estimate (mimo-v2.6-flash baseline): ${rounds.join(" / ")} rounds of medium-to-complex tasks per tier`;
  out.note = "Individual edition. Off-peak (UTC 16:00-24:00) deducts 0.8x credits.";
  return out;
}

// ---------- Parser: StepFun Step Plan (HTML-Docs) ----------
export function parseStepfun(html) {
  const text = htmlToText(html);
  const out = { plans: [], creditsPerUsd: null, models: [], note: null };
  const re = /(Flash (?:Mini|Plus|Pro|Max))\s+[^0-9$]*?([\d,.]+)M\s+\$([\d.]+)\s+\$([\d.]+)\s+\$([\d.]+)/g;
  let m;
  while ((m = re.exec(text))) {
    out.plans.push({
      name: m[1],
      monthlyCredits: Math.round(parseFloat(m[2].replace(/,/g, "")) * 1e6),
      monthlyUsd: parseFloat(m[3]),
      quarterlyUsd: parseFloat(m[4]),
      yearlyUsd: parseFloat(m[5]),
    });
  }
  const conv = /\$1\s*[≈~]\s*7M Credits/.exec(text);
  out.creditsPerUsd = conv ? 7e6 : null;
  // Modellliste (Slug-Liste in den Docs)
  const models = [...text.matchAll(/step-[\d.]+(?:-flash)?(?:-[\d]+)?/g)].map((x) => x[0]);
  out.models = [...new Set(models)].slice(0, 8);
  out.note = "Credits sind monatlich, kein Zeitfenster, kein Rollover. 1 $ Modellnutzung ~ 7M Credits.";
  return out;
}

// ---------- Parser: Cerebras Code (HTML, offizielle Ankuendigung) ----------
export function parseCerebras(html) {
  const text = htmlToText(html);
  const out = { plans: [], model: null, note: null };
  const re = /Cerebras Code (Pro|Max)\s*-\s*\(\$([\d.]+)\/month\)([\s\S]{0,400}?)(?=Cerebras Code (?:Pro|Max)|$)/g;
  let m;
  while ((m = re.exec(text))) {
    const seg = m[3];
    const t = /up to ([\d.]+)\s*(million|m)\s*tokens\/day/i.exec(seg);
    if (!t) continue;
    const tokensPerDay = Math.round(parseFloat(t[1]) * 1e6);
    out.plans.push({ name: m[1], monthlyUsd: parseFloat(m[2]), tokensPerDay });
  }
  const model = /Qwen3-Coder/.exec(text);
  if (model) out.model = "Qwen3-Coder-480B";
  out.note = "Tageslimit fuer gesendete Tokens (Ankuendigung: 'All rate limits listed are subject to change').";
  return out;
}


// ---------- Parser: GitHub Copilot (AI-Credits + Modellpreise) ----------
// Beide Doku-Seiten sind serverseitig gerendert, die Tabellen sind direkt lesbar.
// 1 AI-Credit = 0,01 $ (offizielle Doku), Preise je 1M Token.
function tableRows(tbl) {
  return [...tbl.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((r) =>
    [...r[0].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((c) => htmlToText(c[1])));
}
function htmlTables(html) {
  return [...html.matchAll(/<table[\s\S]*?<\/table>/g)].map((m) => m[0]);
}
function firstNumber(s) {
  // Tausenderkommas ("1,000 Credits") gehoeren zur Zahl, nicht zum Trenner.
  const m = /([\d,]+(?:\.\d+)?)/.exec(String(s ?? ""));
  return m ? parseFloat(m[1].replace(/,/g, "")) : null;
}

export function parseCopilotBilling(html) {
  const out = { plans: [], creditValueUsd: 0.01 };
  for (const tbl of htmlTables(html)) {
    for (const cells of tableRows(tbl)) {
      const name = /^Copilot (Pro\+?|Max)$/.exec(cells[0] ?? "");
      if (!name) continue;
      const price = firstNumber(cells[1]);
      const base = firstNumber(cells[2]);
      const flex = firstNumber(cells[3]);
      const total = firstNumber(cells[4]);
      if (price === null || total === null) continue;
      out.plans.push({ name: name[1], priceUsd: price, baseCredits: base, flexCredits: flex, totalCredits: total });
    }
  }
  return out;
}

export function parseCopilotModels(html) {
  const out = { models: [], creditValueUsd: 0.01 };
  for (const tbl of htmlTables(html)) {
    const rows = tableRows(tbl);
    const head = (rows[0] ?? []).map((h) => h.toLowerCase());
    if (head[0] !== "model") continue;
    const at = (label) => head.findIndex((h) => h.startsWith(label));
    const iStatus = at("release status"), iTier = at("tier");
    const iIn = at("input"), iCached = at("cached"), iWrite = at("cache write"), iOut = at("output");
    if (iIn < 0 || iOut < 0) continue;
    for (const cells of rows.slice(1)) {
      const model = cells[0];
      const status = iStatus >= 0 ? cells[iStatus] : "GA";
      const tier = iTier >= 0 ? cells[iTier] : "Default";
      // Nur GA-Modelle, und von den Kontext-Staffeln nur die Standard-Stufe:
      // die Langkontext-Dublette waere eine zweite Zeile mit demselben Namen.
      if (!model || status !== "GA") continue;
      if (tier && tier !== "Default") continue;
      const input = firstNumber(cells[iIn]);
      const output = firstNumber(cells[iOut]);
      const cachedRead = iCached >= 0 ? firstNumber(cells[iCached]) : null;
      const cacheWrite = iWrite >= 0 ? firstNumber(cells[iWrite]) : null;
      if (input === null || output === null || cachedRead === null) continue;
      out.models.push({
        model,
        input,
        cachedRead,
        cachedWrite: cacheWrite === null ? input : cacheWrite,
        output,
        source: "copilot-models",
      });
    }
  }
  return out;
}


// ---------- Parser: Ollama Cloud (Tarife mit Dollar-Credits + Modellpreise) ----------
// Karten sind serverseitig gerendert. Frueher steckten die Tarifnamen in
// id="plan-header-<name>" (eine Karte, zwei Tabs), seit 12/2026 ist jede Karte
// ein eigener Tarif und die Monats-/Jahrespreise liegen in data-panel="monthly"
// bzw. data-panel="yearly". Beide Formen werden unten getrennt gelesen.
// Die Credit-Posten ("$60 of usage credits per month") werden positionell zugeordnet.
export function parseOllama(html) {
  const out = { plans: [], models: [] };
  // Karten sind die Tarif-Blöcke: früher flex-col + rounded-2xl/p-6, seit
  // 12/2026 flex-col + rounded-3xl/p-7 (dazwischen liegen Nav- und Tabellen-Wrapper
  // mit rounded-2xl, die kein p-6/p-7 tragen).
  const cards = html.split(/<div[^>]*class="[^"]*rounded-(?:2xl|3xl)[^"]*\bp-[67]\b[^"]*"[^>]*>/).slice(1);
  for (const card of cards) {
    const h2 = /<h2[^>]*>([^<]+)<\/h2>/.exec(card);
    const credits = [...card.matchAll(/\$([\d,]+)\s*of usage credits/g)].map((m) => parseFloat(m[1].replace(/,/g, "")));
    // Alte Form: Tabs (Pro-Karte mit Pro und Max) ueber die plan-header-Segmente,
    // Preis jeweils der erste Monatspreis im Segment.
    const segs = card.split(/id="plan-header-([a-z0-9-]+)"/).slice(1);
    let pairs = [];
    for (let i = 0; i < segs.length; i += 2) {
      const name = segs[i];
      const txt = htmlToText(segs[i + 1] ?? "");
      const m = /\$([\d,]+)\s*\/\s*mo\./.exec(txt);
      pairs.push({ name, monthlyUsd: m ? parseFloat(m[1].replace(/,/g, "")) : null, creditsUsd: credits[pairs.length] ?? null });
    }
    if (!pairs.length) {
      // Neue Form: eine Karte pro Tarif, Tarifname im h2 oder in der Überschrift.
      const title = h2?.[1]?.trim()
        ?? /text-\[22px\][^>]*>([^<]+)</.exec(card)?.[1]?.trim()
        ?? /id="(pro|max|team|enterprise)"/.exec(card)?.[1];
      if (title) {
        // Pro zeigt Jahres- und Monatspreis in zwei Panels; der Monatspreis steckt
        // im Panel data-panel="monthly".
        const panel = /data-panel="monthly"[^>]*>\s*\$([\d,]+(?:\.\d+)?)/.exec(card);
        const price = panel ? parseFloat(panel[1].replace(/,/g, ""))
          : (() => { const m = /\$([\d,]+)\s*\/\s*mo/.exec(htmlToText(card)); return m ? parseFloat(m[1].replace(/,/g, "")) : null; })();
        pairs = [{ name: title.toLowerCase(), monthlyUsd: price, creditsUsd: credits[0] ?? null }];
      }
    }
    for (const p of pairs) {
      if (!(p.monthlyUsd > 0) || !(p.creditsUsd > 0)) continue; // Free und "Custom" fallen raus
      out.plans.push({ name: p.name.charAt(0).toUpperCase() + p.name.slice(1), monthlyUsd: p.monthlyUsd, creditsUsd: p.creditsUsd });
    }
  }
  // Modellpreise je 1M Token (Off-Peak-Varianten ueberspringen)
  for (const tbl of htmlTables(html)) {
    const rows = tableRows(tbl);
    const head = (rows[0] ?? []).map((h) => h.toLowerCase());
    if (head[0] !== "model" || !head.includes("input")) continue;
    for (const cells of rows.slice(1)) {
      if (/off-peak/i.test(String(cells[0] ?? ""))) continue;
      const name = String(cells[0] ?? "").trim();
      const input = firstNumber(cells[1]);
      const cachedRead = firstNumber(cells[2]);
      const output = firstNumber(cells[3]);
      if (!name || input === null || output === null || cachedRead === null) continue;
      out.models.push({ model: name, input, cachedRead, cachedWrite: input, output, source: "ollama-pricing" });
    }
  }
  return out;
}

// ---------- Parser: Kimi Membership Pricing (HTML) ----------
// kimi.com hat die China-Tarife am 12.10.2026 umbenannt: Go ¥49, Plus ¥99, Pro ¥199, Max ¥699
// (monatlich), dazu Jahrespreise und Monatsaequivalent. Die alten Namen (Andante, Moderato,
// Allegretto, Allegro) sind laut Seite nur noch Legacy fuer Bestandskunden und werden nicht
// mehr verkauft. Die Preise werden ueber die Preisidentitaet den internationalen Tarifen
// zugeordnet (siehe kimiTierMap in build.mjs), der ¥-Anker haelt die Request-Schaetzung stabil.
export function parseKimiPricing(html) {
  const text = htmlToText(html);
  const out = { plans: [] };
  const names = "Go|Plus|Pro|Max|Andante|Moderato|Allegretto|Allegro|Vivace";
  // Neue Tabellenform: "Plus ¥99/month ¥948/year ¥79/month"
  const reTable = new RegExp(`\\b(${names})\\s*¥([\\d.]+)\\/month\\s*¥([\\d.,]+)\\/year\\s*¥([\\d.]+)\\/month`, "g");
  // Legacy-Form (Altbestand): "Andante Everyday use ¥49/month"
  const reFlat = new RegExp(`\\b(${names})\\s*[^¥]{0,40}?¥([\\d.]+)\\/month`, "g");
  const seen = new Set();
  let m;
  while ((m = reTable.exec(text))) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    out.plans.push({
      name: m[1],
      priceCny: parseFloat(m[2]),
      priceCnyYear: parseFloat(m[3].replace(/,/g, "")),
      priceCnyYearlyMonthly: parseFloat(m[4]),
    });
  }
  while ((m = reFlat.exec(text))) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    out.plans.push({ name: m[1], priceCny: parseFloat(m[2]) });
  }
  return out;
}

// ---------- Parser: Kimi Code Membership (HTML) ----------
export function parseKimiCode(html) {
  const text = htmlToText(html);
  const out = {
    quotaRefresh: null,
    rollover: null,
    fiveHourWindow: null,
    extraUsage: null,
    sharedWith: null,
  };
  if (/quota refreshes automatically every 7 days/i.test(text)) out.quotaRefresh = "7d";
  if (/unused quota does not roll over/i.test(text)) out.rollover = false;
  if (/rolling 5-hour rate window/i.test(text)) out.fiveHourWindow = true;
  if (/Extra Usage/i.test(text) && /charged by actual usage/i.test(text)) out.extraUsage = "RMB, charged by actual usage, rates close to platform API";
  if (/shares quota with your Kimi membership/i.test(text)) out.sharedWith = "Kimi membership";
  return out;
}

// ---------- Parser: Kimi Goods API (kimi.ai, JSON) ----------
// Offizielle Goods-API: Preise in USD-Cents, billingCycle (MONTH/YEAR),
// transitionSummary.reason (REASON_SUBSCRIPTION_NEED_APPLY = nur Waitlist).
// Stabiles, deterministisches Schema, kein volatiler Timestamp.
export function parseKimiGoods(raw) {
  const data = JSON.parse(raw);
  const goods = Array.isArray(data?.goods) ? data.goods : [];
  const plans = [];
  for (const g of goods) {
    if (!g?.title || g.membershipLevel === "LEVEL_FREE") continue; // Adagio (kostenlos) überspringen
    const amounts = Array.isArray(g.amounts) ? g.amounts : [];
    const usd = amounts.find((a) => a?.currency === "USD");
    if (!usd || !usd.priceInCents) continue;
    const cycle = g.billingCycle ?? {};
    plans.push({
      name: g.title,
      priceUsd: parseFloat(usd.priceInCents) / 100,
      billingCycle: cycle.timeUnit === "TIME_UNIT_YEAR" ? "year" : (cycle.timeUnit === "TIME_UNIT_MONTH" ? "month" : null),
      waitlist: g.transitionSummary?.reason === "REASON_SUBSCRIPTION_NEED_APPLY",
      membershipLevel: g.membershipLevel ?? null,
    });
  }
  return { source: "kimi.ai GoodsService ListGoods", plans };
}

// ---------- Parser: Freebuff Pricing (HTML) ----------
// Drei bezahlte Tarife. Mengen-Basis ist ein DOLLAR-Volumen ("$50 max spend / mo"),
// nicht Token oder Requests. Der Gratis-Tarif nennt seit 09/2026 kein Volumen mehr
// ("Sign in to see your account's allowance"); freeTierMonthlyUsd bleibt dann null.
// Karten stehen als <section><h3>Name</h3>... im HTML.
export function parseFreebuffPricing(html) {
  const text = htmlToText(html);
  const out = { freeTierMonthlyUsd: null, yearlyDiscountPercent: null, plans: [] };
  const free = /Up to \$ ?([\d.]+) of usage a month/i.exec(text);
  if (free) out.freeTierMonthlyUsd = parseFloat(free[1]);
  const yearly = /Save ~ ?([\d.]+)%/.exec(text);
  if (yearly) out.yearlyDiscountPercent = parseFloat(yearly[1]);

  const cardRe = /<h3[^>]*>([A-Za-z]+)<\/h3>([\s\S]*?)<\/section>/g;
  let m;
  while ((m = cardRe.exec(html))) {
    const name = m[1];
    const card = m[2];
    const cardText = htmlToText(card);
    const price = /\$ ?([\d.]+) \/month/.exec(cardText);
    if (!price) continue; // keine Preis-Karte (z.B. Feature-Spalte)
    const spend = /\$ ?([\d.]+) max spend \/ mo/.exec(cardText);
    const daily = /\$([\d.]+) daily \+ flexible \$ ?([\d.]+) \/ mo/.exec(cardText);
    // "Per day": Stunden je Modell, z.B. "GLM 5.3 Flash 30 hrs" / "or DeepSeek V4.1 Flash 10 hrs"
    const includedHours = [...cardText.matchAll(/([\w][\w.\- ]*?) ([\d,]+) hrs/g)]
      .map((h) => ({ model: h[1].replace(/^.*?\bor /, "").trim(), hours: parseInt(h[2].replace(/,/g, ""), 10) }));
    out.plans.push({
      name,
      monthlyUsd: parseFloat(price[1]),
      maxSpendUsd: spend ? parseFloat(spend[1]) : null,
      dailyUsd: daily ? parseFloat(daily[1]) : null,
      flexibleMonthlyUsd: daily ? parseFloat(daily[2]) : null,
      includedHours,
    });
  }
  return out;
}

// ---------- Parser: Freebuff FAQ (Homepage, JSON-LD FAQPage) ----------
// Die Homepage liefert die FAQ als schema.org-JSON-LD: stabil, kein HTML-Scraping.
// Nur die fuer den Vergleich relevanten Antworten werden extrahiert.
export function parseFreebuffFaq(html) {
  const out = {
    adFunded: null,
    freebucksPerDay: [],
    limitedAccessFreebucks: null,
    limitedAccessSessions: null,
    limitedAccessSubscriptions: {},
    models: [],
    dataNote: null,
  };
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  let faq = null;
  for (const b of blocks) {
    try {
      const j = JSON.parse(b);
      if (j?.["@type"] === "FAQPage") { faq = j; break; }
    } catch { /* anderes JSON-LD */ }
  }
  if (!faq) return out;
  const answer = (q) => faq.mainEntity?.find((e) => e.name === q)?.acceptedAnswer?.text ?? null;

  out.adFunded = answer("How can it be free?");
  const freebucks = answer("How do Freebucks work?");
  if (freebucks) {
    // "- US: 100 Freebucks a day" / "- CA, GB, ...: 70" / "- Everywhere else, and any VPN: 25"
    for (const m of freebucks.matchAll(/^- (.+?): ([\d,]+)(?: Freebucks a day)?$/gm)) {
      out.freebucksPerDay.push({ regions: m[1], perDay: parseInt(m[2].replace(/,/g, ""), 10) });
    }
  }
  const limited = answer("What is limited mode?");
  if (limited) {
    const perDay = /free limited-access allowance is ([\d,]+) Freebucks a day/.exec(limited);
    if (perDay) out.limitedAccessFreebucks = parseInt(perDay[1].replace(/,/g, ""), 10);
    const sessions = /with ([\d,]+) one-hour sessions per day/.exec(limited);
    if (sessions) out.limitedAccessSessions = parseInt(sessions[1].replace(/,/g, ""), 10);
    const subs = /include ([\d,]+) a day on Starter, ([\d,]+) on Plus, or ([\d,]+) on Pro/.exec(limited);
    if (subs) out.limitedAccessSubscriptions = { Starter: parseInt(subs[1], 10), Plus: parseInt(subs[2], 10), Pro: parseInt(subs[3], 10) };
  }
  const models = answer("What models do you use?");
  if (models) {
    out.models = [...models.matchAll(/^- ([^:]+):/gm)].map((m) => m[1].trim());
  }
  out.dataNote = answer("Does Freebuff collect my data?");
  return out;
}

// ---------- Parser: Privacy-Policy-Text (z.B. Command Code) ----------
// Extrahiert strukturierte Privacy-Aussagen aus Policy-Text.
// Deterministisch: sucht nach dokumentierten Mustern; unbekannt bleibt unbekannt.
export function parsePrivacyText(html) {
  const text = htmlToText(html);
  const out = {
    training: null,
    trainingQuote: null,
    zeroRetention: null,
    zeroRetentionQuote: null,
    retentionDays: null,
    retentionQuote: null,
    provider: null,
  };

  // Anbieter erkennen (aus URL-Mustern im Text oder fix via Aufrufer)
  if (/command ?code/i.test(text)) out.provider = "command-code";

  // "does not train" / "never use for training" → training=false
  const noTrain = /(does not|never|will not|won't|do not)\s+(train|use[^.]*for (model )?training)/i.exec(text);
  if (noTrain) {
    out.training = false;
    out.trainingQuote = text.slice(Math.max(0, noTrain.index - 60), noTrain.index + 120).trim();
  }
  // "trains on" / "may use for training" → training=true
  const yesTrain = /(trains?|may use|uses)[^.]*\b(train(ing)?)\b/i.exec(text);
  if (!noTrain && yesTrain) {
    out.training = true;
    out.trainingQuote = text.slice(Math.max(0, yesTrain.index - 60), yesTrain.index + 120).trim();
  }

  // "zero data retention" / "never stored" → zeroRetention=true
  const zero = /(zero[ -]?data retention|never stored|not stored)/i.exec(text);
  if (zero) {
    out.zeroRetention = true;
    out.zeroRetentionQuote = text.slice(Math.max(0, zero.index - 70), zero.index + 120).trim();
  }

  // "retained for up to X days" / "thirty (30) days" / "30 days" → retentionDays
  const ret = /retained?[^.]{0,60}?\(?(\d{1,3})\)?\s*days?/i.exec(text)
    || /(?:up to|for)\s+(?:thirty|sixty|ninety)?\s*\(?(\d{1,3})\)?\s*days?/i.exec(text)
    || /retained?[^.]{0,40}?(\d{1,3})\s*days?/i.exec(text);
  if (ret) {
    out.retentionDays = parseInt(ret[1], 10);
    out.retentionQuote = text.slice(Math.max(0, ret.index - 70), ret.index + 120).trim();
  }

  return out;
}

// ---------- Parser: LLM Stats Leaderboard Index ----------
// Einziger Score: conservative (0-100) aus dem internen Leaderboard-Endpoint.
// Response: {general: {models: [{model_id, model_name, conservative, ...}]}}
export function parseLlamaStats(raw) {
  const data = JSON.parse(raw);
  const models = data?.general?.models ?? [];
  const scores = {};
  for (const m of models) {
    if (typeof m.conservative !== "number") continue;
    // Model IDs nutzen Dots (muse-spark-1.3) → Striche für Kompatibilität
    const slug = m.model_id.toLowerCase().replace(/\./g, "-").replace(/\s+/g, "-");
    scores[slug] = { intelligence: m.conservative, name: m.model_name };
  }
  return {
    source: "LLM Stats (zeroeval.com)",
    fetchedAt: new Date().toISOString(),
    count: Object.keys(scores).length,
    scores,
  };
}

// ---------- Registry ----------
// GitHub Copilot Business/Enterprise aus der Plantabelle der Docs.
// Roh-HTML: <th scope="row">Copilot Business</th><td>$19 USD per granted seat per month</td>
//           <td>Total per user per month: 1,900</td>
export function parseCopilotPlans(html) {
  const flat = String(html)
    .replace(/<\/t[dh]>/g, " | ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ");
  const plans = [];
  for (const name of ["Business", "Enterprise"]) {
    const re = new RegExp(
      `Copilot ${name} \\| \\$([0-9]+) USD per granted seat per month \\| Total per user per month: ([0-9,]+)`,
      "i",
    );
    const m = re.exec(flat);
    if (!m) continue;
    plans.push({ name, priceUsd: Number(m[1]), creditsPerUser: Number(m[2].replace(/,/g, "")), seats: true });
  }
  return { plans, note: "GitHub Copilot Business/Enterprise: Preis pro Sitz und AI-Credits pro Nutzer aus der Docs-Plantabelle" };
}

const OD_TIERS = ["go", "plus", "pro", "max"];
const OD_TIER_NAME = { go: "Go", plus: "Plus", pro: "Pro", max: "Max" };

function odNum(v) {
  const t = String(v ?? "").replace(/[,$\s]/g, "");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/**
 * OpenDesign (open-design.ai/pricing), statische Astro-Seite.
 * Modelltabelle: je Modell eine Zeile `.dpu-row`; jede Zahl steht in
 * <span data-usage-value="go|plus|pro|max">, erst die Spalte "Est. requests / 7 days",
 * dann "Monthly usage" (Dollar je Monat und Modell).
 * Wirft, wenn die Struktur fehlt, statt still Zahlenmuell zu liefern.
 */
export function parseOpenDesignPricing(html) {
  // Die Karte traegt weitere Klassen (z.B. "plan-pro new-plan-card recommended"),
  // deshalb ueber die Klassenliste filtern statt ueber das Zeilenende.
  const marks = [...html.matchAll(/class="([^"]*)"\s+data-tier="(go|plus|pro|max)"/g)]
    .filter((m) => new RegExp(`\\bplan-${m[2]}\\b`).test(m[1]))
    .map((m) => ({ tier: m[2], index: m.index }));
  if (!marks.length) throw new Error("OpenDesign: keine Tarifkarten gefunden");
  const cards = [];
  for (let i = 0; i < marks.length; i++) {
    const chunk = html.slice(marks[i].index, i + 1 < marks.length ? marks[i + 1].index : marks[i].index + 30000);
    const tier = marks[i].tier;
    const priceMonthly = odNum((chunk.match(/data-regular-price="([\d.]+)"/) || [])[1]);
    const introPrice = odNum((chunk.match(/data-intro-price="([\d.]+)"/) || [])[1]);
    const yearly = odNum((chunk.match(/<div class="price" data-when="yearly"[^>]*>[\s\S]{0,200}?rolling-price-number"[^>]*>([\d.]+)</) || [])[1]);
    const credits = odNum((chunk.match(/data-total-credits="([\d.]+)"/) || [])[1]);
    // Die Karte zerlegt die Monats-Credits in "Coding Plan up to $X" und optional
    // "Top Models $Y". Frueher hiess der erste Teil "Design Plan" und stand direkt als
    // "Design Plan Up to $X" im HTML; deshalb ueber /plan up to/i statt ueber den Namen
    // zuordnen, sonst reisst die naechste Umbenennung den ganzen Tageslauf mit.
    const parts = [...chunk.matchAll(/class="credit-breakdown-part"[^>]*>([^<]*?)\s*(?:<strong[^>]*>)?\$([\d,]+)/g)]
      .map((m) => ({ label: m[1].trim(), usd: odNum(m[2]) }));
    const design = parts.find((x) => /plan\s*up to/i.test(x.label))?.usd
      ?? odNum((chunk.match(/design-plan-cap[^>]*>\s*Up to \$([\d,]+)/) || [])[1]);
    const planModels = parts.find((x) => /top models|plan models/i.test(x.label))?.usd ?? 0;
    if (priceMonthly === null || credits === null || design === null) continue;
    cards.push({
      tier, name: OD_TIER_NAME[tier], priceMonthly, introPrice, priceYearlyMonthly: yearly,
      creditsMonthly: credits, planModelCredits: planModels, designMonthly: design, models: [],
    });
  }
  if (!cards.length) throw new Error("OpenDesign: Tarifkarten ohne Preis/Credits");

  const rows = html.split(/<div class="dpu-row"/).slice(1);
  const models = [];
  const unreadable = [];
  for (const row of rows) {
    if (/dpu-head/.test(row.slice(0, 60))) continue;
    const name = (row.match(/<strong[^>]*>([^<]+)<\/strong>/) || [])[1];
    if (!name) continue;
    // Der Zellinhalt kann verschachteltes Markup tragen (z.B. Kampagnen-Zeilen mit
    // Tooltip-Span), deshalb Tags strippen statt [^<]* zu verlangen.
    const vals = [...row.matchAll(/<span data-usage-value="(go|plus|pro|max)"[^>]*>([\s\S]*?)<\/span>/g)]
      .map((x) => ({ tier: x[1], raw: x[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() }));
    if (!vals.length) continue;
    // "/ week" = Kampagnen-Obergrenze pro Woche, keine Monats-Obergrenze. Nicht als
    // Monatswert verbuchen, sonst steht eine Wochenzahl in der Monatsspalte.
    const isMonthly = (v) => v.raw.includes("$") && !/\/\s*week/i.test(v.raw);
    const requests7d = {}, monthlyUsd = {};
    for (const t of OD_TIERS) {
      requests7d[t] = odNum((vals.find((v) => v.tier === t && !v.raw.includes("$")) || {}).raw);
      const mon = vals.find((v) => v.tier === t && isMonthly(v));
      monthlyUsd[t] = odNum(mon?.raw);
      // Eine "$"-Zelle, die keine Zahl hergibt, ist ein Parserfehler und darf nicht
      // still als "kein Cap" durchgehen.
      if (mon && monthlyUsd[t] == null) unreadable.push(`${name.trim()}/${t}`);
    }
    // Zeilen duerfen nur einen Teil der Tarife belegen (z.B. ein Modell, das es nur
    // in Go und Go Plus gibt). Fehlende Tarife bleiben null, die Zeile zaehlt trotzdem.
    if (!OD_TIERS.some((t) => monthlyUsd[t] != null)) continue;
    models.push({ model: name.trim(), requests7d, monthlyUsd });
  }
  if (unreadable.length) throw new Error(`OpenDesign: Monats-Obergrenze unlesbar bei ${unreadable.join(", ")}`);
  if (models.length < 5) throw new Error(`OpenDesign: nur ${models.length} Modellzeilen erkannt`);

  for (const c of cards) {
    c.models = models
      .filter((mm) => mm.monthlyUsd[c.tier] != null && mm.monthlyUsd[c.tier] > 0)
      .map((mm) => ({ model: mm.model, usd: mm.monthlyUsd[c.tier], requests7d: mm.requests7d[c.tier] ?? null }));
  }
  return { plans: cards, modelCount: models.length, models };
}

/**
 * OpenDesign (open-design.ai/model-credits/): Fenster je Tarif.
 * Spalten: Preis | Monthly maximum | Plan model credits | ＋ | Design Plan monthly | 7-day | 5-hour.
 */
export function parseOpenDesignCredits(html) {
  const start = html.indexOf("allowance-table");
  if (start < 0) throw new Error("OpenDesign: Credit-Tabelle fehlt");
  const table = html.slice(start);
  const windows = {};
  for (const t of OD_TIERS) {
    // Die Tabelle beschriftet die Zeilen inzwischen "Go", "Go Plus", "Go Pro", "Go Max"
    // (frueher nur "Plus/Pro/Max"). Suffix tolerieren, "Go" bleibt exakt, damit die
    // Go-Zeile nicht die Go-Plus-Zeile faengt.
    const label = t === "go" ? "Go" : `Go\\s*${OD_TIER_NAME[t]}`;
    const cell = table.match(new RegExp(`<th[^>]*>\\s*${label}\\s*</th>((?:\\s*<td[^>]*>[\\s\\S]*?</td>)+)`, "i"));
    if (!cell) continue;
    const tds = [...cell[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)]
      .map((x) => x[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    const nums = tds.map(odNum);
    // Spalte 4 ist der Operand ("+") und traegt keine Zahl; danach folgen die
    // drei Design-Plan-Fenster (Monat, 7 Tage, 5 Stunden).
    windows[t] = {
      price: nums[0], monthlyMaximum: nums[1], planModelCredits: nums[2],
      designMonthly: nums[4], design7d: nums[5], design5h: nums[6],
    };
  }
  if (!Object.keys(windows).length) throw new Error("OpenDesign: keine Tarifzeilen in der Credit-Tabelle");
  return { windows };
}

/**
 * models.dev: Modality-Faehigkeiten je Modell (input/output). Die API liefert rund 300
 * Provider, deshalb wird nur gespeichert, was von Text-zu-Text abweicht; ein fehlender
 * Eintrag heisst Text rein, Text raus.
 */
export function parseModelsDev(raw) {
  const data = JSON.parse(raw);
  const nonDefault = {};
  const textOnly = [];
  let count = 0;
  for (const [prov, v] of Object.entries(data)) {
    for (const [id, m] of Object.entries(v.models ?? {})) {
      count += 1;
      const mod = m.modalities ?? {};
      const input = mod.input ?? ["text"];
      const output = mod.output ?? ["text"];
      const plain = input.length === 1 && input[0] === "text" && output.length === 1 && output[0] === "text";
      if (plain) {
        textOnly.push(`${prov}/${id}`);
        continue;
      }
      nonDefault[`${prov}/${id}`] = { id, name: m.name ?? id, input, output };
    }
  }
  return { source: "models.dev", count, nonDefault, textOnly };
}

// ---------- Parser: RouterPlus Pass (HTML) ----------
// Drei Tarifkarten (dsp-plan--pass/plus/max); "is-paused" plus "Back soon" heisst:
// Neukauf ausgesetzt. Preise stehen in overrides.yml, hier zaehlt nur der Kaufstatus.
export function parseRouterplusPass(html) {
  const tierToId = { pass: "routerplus-pass", plus: "routerplus-pass-plus", max: "routerplus-pass-max" };
  const out = { pausedPlans: [] };
  const articles = [...html.matchAll(/<article[^>]*class="([^"]*dsp-plan[^"]*)"[^>]*>([\s\S]*?)<\/article>/g)];
  for (const [, cls, body] of articles) {
    const tier = /dsp-plan--(pass|plus|max)\b/.exec(cls)?.[1];
    if (!tier) continue;
    out.pausedPlans.push({ id: tierToId[tier], tier, paused: /is-paused/.test(cls) || /Back soon/i.test(body) });
  }
  if (!out.pausedPlans.length) throw new Error("routerplus-pass: keine Tarifkarten gefunden (Seitenlayout geaendert?)");
  return out;
}

export const PARSERS = {
  "routerplus-pass": parseRouterplusPass,
  opendesignPricing: parseOpenDesignPricing,
  opendesignCredits: parseOpenDesignCredits,
  ocgo: parseOcgo,
  cc: parseCc,
  "glm-overview": parseGlmOverview,
  "copilot-plans": parseCopilotPlans,
  "qwen-docs": parseQwenDocs,
  "qwen-token-personal": parseQwenTokenPersonal,
  "copilot-billing": parseCopilotBilling,
  "copilot-models": parseCopilotModels,
  ollama: parseOllama,
  mimo: parseMimo,
  stepfun: parseStepfun,
  cerebras: parseCerebras,
  "kimi-pricing": parseKimiPricing,
  "kimi-code": parseKimiCode,
  "kimi-goods": parseKimiGoods,
  "freebuff-pricing": parseFreebuffPricing,
  "freebuff-faq": parseFreebuffFaq,
  "privacy-text": parsePrivacyText,
  fx: parseFx,
  modelsdev: parseModelsDev,
  "llm-stats": parseLlamaStats,
  "score-aa-models": parseScoreAa,
  "score-open-design": parseScoreOpenDesign,
  "score-deepswe": parseScoreDeepSwe,
  "score-terminal-bench": parseScoreTerminalBench,
};
