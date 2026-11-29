/**
 * Faehigkeiten je Modell-Familie: was reingeht, was rauskommt, ob das Modell ueberhaupt
 * etwas generiert. Quellen in dieser Reihenfolge:
 *
 *  1. data/model-capabilities.yml  (kuratiert, gewinnt: Entscheidungsmodelle, Einheiten)
 *  2. parsed/modelsdev.json        (Modelle, die von Text-zu-Text abweichen)
 *  3. Default                      text rein, text raus, als solcher ausgewiesen
 *
 * models.dev fuehrt dasselbe Modell bei vielen Providern, und die Angaben weichen ab
 * (Reseller setzen Bild-Eingang auch dort, wo das Original nur Text kann). Deshalb gilt:
 * Eintrag des Herstellers zuerst, sonst die Mehrheit; bei Gleichstand bleibt es Text.
 *
 * Kein Live-Fetch: build.mjs arbeitet ausschliesslich auf den gespeicherten Snapshots.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { parseYaml } from "./yaml.mjs";

/** family-Schreibweisen vereinheitlichen: Kleinschreibung, Quotes/Klammern weg, Leerraum norm. */
export function normFamily(s) {
  return String(s ?? "")
    .toLowerCase()
    .replace(/^["']|["']$/g, "")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Wie normFamily, aber ohne Unterschied zwischen Leerzeichen, Punkt, Bindestrich und Slash. */
export function normKey(s) {
  return normFamily(s).replace(/[-_/.]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Arten, die nichts generieren und deshalb per Default ausgeblendet bleiben. */
export const NON_GENERATING = new Set(["decision", "unit", "embedding", "rerank"]);

/** Hersteller-Provider in models.dev, damit ein Reseller die Angabe nicht ueberschreibt. */
const VENDOR_PROVIDER = {
  deepseek: ["deepseek"],
  glm: ["zai", "zhipuai", "zhipu"],
  zhipu: ["zai", "zhipuai", "zhipu"],
  claude: ["anthropic"],
  gpt: ["openai"],
  gemini: ["google", "google-vertex", "google-ai-studio"],
  kimi: ["moonshotai", "moonshot"],
  moonshot: ["moonshotai", "moonshot"],
  qwen: ["alibaba", "qwen", "dashscope"],
  grok: ["xai"],
  minimax: ["minimax"],
  mistral: ["mistral"],
  step: ["stepfun"],
  composer: ["cursor"],
  mai: ["microsoft"],
};

const sig = (m) => `${(m.input ?? []).join("+")}>${(m.output ?? []).join("+")}`;

export function loadCapabilities(ROOT) {
  let md = { nonDefault: {} };
  const mdPath = join(ROOT, "parsed/modelsdev.json");
  if (existsSync(mdPath)) {
    try {
      md = JSON.parse(readFileSync(mdPath, "utf8"));
    } catch (e) {
      console.warn(`model-capabilities: modelsdev.json nicht lesbar (${e.message})`);
    }
  }

  // normName -> [{ provider, model }]
  const index = new Map();
  const add = (key, provider, model) => {
    if (!key) return;
    const k = normKey(key);
    if (!k) return;
    if (!index.has(k)) index.set(k, []);
    index.get(k).push({ provider, model });
  };
  const textOnly = new Set(md.textOnly ?? []);
  const textOnlyByProvider = new Map();
  for (const ref of textOnly) {
    const [prov, ...rest] = String(ref).split("/");
    const k = normKey(rest.join("/"));
    if (!textOnlyByProvider.has(prov)) textOnlyByProvider.set(prov, new Set());
    textOnlyByProvider.get(prov).add(k);
  }

  for (const [prov, entry] of Object.entries(md.nonDefault ?? {})) {
    const model = entry;
    add(model.name, prov, model);
    add(model.id, prov, model);
    add(String(model.id ?? "").split("/").pop(), prov, model);
  }

  let curated = {};
  const curPath = join(ROOT, "data/model-capabilities.yml");
  if (existsSync(curPath)) {
    try {
      const raw = parseYaml(readFileSync(curPath, "utf8"))?.curated ?? {};
      for (const [k, v] of Object.entries(raw)) curated[normKey(k)] = v;
    } catch (e) {
      console.warn(`model-capabilities: model-capabilities.yml nicht lesbar (${e.message})`);
    }
  }

  const cache = new Map();

  function fromModelsDev(key) {
    const hits = index.get(key);
    if (!hits?.length) return null;

    const vendorKey = key.split(/[\s/]/)[0];
    const vendors = VENDOR_PROVIDER[vendorKey];
    if (vendors) {
      for (const prov of vendors) {
        // Der Hersteller fuehrt das Modell, aber als Text-zu-Text: das ist die Aussage.
        if (textOnlyByProvider.get(prov)?.has(key)) return null;
        const own = hits.find((h) => h.provider === prov || h.provider.startsWith(`${prov}/`));
        if (own) return { ...own.model, provider: own.provider, source: `models.dev:${own.provider}` };
      }
    }

    // Mehrheit der Angaben; bei Gleichstand bleibt es bei Text.
    const tally = new Map();
    for (const h of hits) tally.set(sig(h.model), (tally.get(sig(h.model)) ?? 0) + 1);
    const ranked = [...tally.entries()].sort((a, b) => b[1] - a[1]);
    if (ranked.length === 1 || ranked[0][1] > ranked[1][1]) {
      const best = hits.find((h) => sig(h.model) === ranked[0][0]);
      return { ...best.model, provider: best.provider, source: "models.dev" };
    }
    return null;
  }

  function resolve(family) {
    const key = normKey(family);
    if (cache.has(key)) return cache.get(key);

    let cap;
    const c = curated[key];
    if (c) {
      cap = {
        input: c.input ?? ["text"],
        output: c.output ?? ["text"],
        kind: c.kind ?? "chat",
        source: "curated",
        note: c.note ?? null,
      };
    } else {
      const m = fromModelsDev(key);
      cap = m
        ? { input: m.input, output: m.output, kind: "chat", source: m.source, note: null }
        : { input: ["text"], output: ["text"], kind: "chat", source: "default", note: null };
    }
    cap.generates = !NON_GENERATING.has(cap.kind) && (cap.output?.length ?? 0) > 0;
    // Nur belegte Angaben zaehlen: Hersteller-Eintrag oder kuratiert. Eine Mehrheit aus
    // Reseller-Eintraegen reicht fuer die Anzeige nicht, sonst traegt fast jede Zeile
    // "Bildeingang" ohne Beleg.
    cap.verified = cap.source === "curated" || cap.source.startsWith("models.dev:");
    const inn = cap.verified ? (cap.input ?? []) : [];
    const out = cap.verified ? (cap.output ?? []) : [];
    cap.vision = inn.includes("image");
    cap.audioIn = inn.includes("audio");
    cap.audioOut = out.includes("audio");
    cap.imageOut = out.includes("image");
    cache.set(key, cap);
    return cap;
  }

  return { resolve, indexSize: index.size, curatedSize: Object.keys(curated).length };
}
