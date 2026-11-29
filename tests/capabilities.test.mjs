import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCapabilities, normFamily, normKey } from "../scripts/capabilities.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const data = JSON.parse(readFileSync(join(ROOT, "public/data/latest.json"), "utf8"));

test("Entscheidungsmodell generiert nichts und ist kuratiert", () => {
  const caps = loadCapabilities(ROOT);
  const jev = caps.resolve("jev");
  assert.equal(jev.kind, "decision");
  assert.equal(jev.generates, false);
  assert.equal(jev.source, "curated");
  assert.deepEqual(jev.output, []);
});

test("Abrechnungseinheiten sind keine Modelle", () => {
  const caps = loadCapabilities(ROOT);
  for (const name of ["agent requests", "bolt tokens", "completions"]) {
    const c = caps.resolve(name);
    assert.equal(c.kind, "unit", `${name} sollte eine Einheit sein`);
    assert.equal(c.generates, false);
  }
});

test("Unbekannte Modelle bleiben Text-zu-Text ohne Behauptung", () => {
  const caps = loadCapabilities(ROOT);
  const c = caps.resolve("ein modell das es nicht gibt");
  assert.deepEqual(c.input, ["text"]);
  assert.deepEqual(c.output, ["text"]);
  assert.equal(c.source, "default");
  assert.equal(c.vision, false);
});

test("Faehigkeiten ohne Beleg werden nicht behauptet", () => {
  const byFamily = data.modelMeta?.byFamily ?? {};
  assert.ok(Object.keys(byFamily).length > 100, "modelMeta fehlt im Datensatz");
  const unbacked = Object.entries(byFamily).filter(([, c]) => c.vision && !c.verified);
  assert.deepEqual(unbacked.map(([f]) => f), [], "Vision ohne Herstellerbeleg oder Kuratierung");
});

test("Nicht-generierende Familien stehen im Datensatz", () => {
  const byFamily = data.modelMeta.byFamily;
  const nonGen = Object.values(byFamily).filter((c) => !c.generates);
  assert.ok(nonGen.length >= 5, `erwartet mind. 5, gefunden ${nonGen.length}`);
  assert.ok(byFamily.jev && byFamily.jev.generates === false);
});

test("App blendet Modelle ohne Ausgabe per Default aus", () => {
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  assert.match(app, /let includeNonGen = false;/);
  assert.match(app, /if \(!includeNonGen\) combos = combos\.filter\(\(c\) => !\(c\.cap && !c\.cap\.generates\)\);/);
  assert.match(app, /"plans\.caps":/);
});

test("Normalisierung trennt Schreibweisen nicht", () => {
  assert.equal(normKey("DeepSeek V4.1 Flash"), normKey("deepseek-v4.1-flash"));
  assert.equal(normFamily('"Jev"'), "jev");
});
