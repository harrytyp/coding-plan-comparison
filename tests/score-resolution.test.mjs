import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveCatalogBoards, applyCuratedAliases, applyLatestAliases } from "../scripts/scores.mjs";
import { indexVersion } from "../scripts/scoreboards/aa-models.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

// Katalogmodelle werden je Tafel aufgelöst. Diese Tests halten die vier Regeln
// fest, an denen die alte Alles-oder-nichts-Auflösung gescheitert ist:
// direkter Wert gewinnt, fehlende Tafel wird nachgezogen, nur bei genau einem
// Kandidaten, und jede Nachziehung trägt Herkunft (aliasOf) plus fallback.

const board = (extra = {}) => ({ "aa-intelligence": 32.4, ...extra });

test("Datums-Snapshot füllt die fehlende Tafel und lässt direkte Werte stehen", () => {
  const scores = {
    // Katalog-Slug belegt von zwei anderen Tafeln, AA fehlt
    "deepseek-v4-1-flash": { "open-design": 81.2, "llm-stats": 48.15 },
    "deepseek-v4-1-flash-1017": board({ "llm-stats": 49.59 }),
  };
  const meta = {};
  const res = resolveCatalogBoards(scores, meta, [{ model: "DeepSeek V4.1 Flash", family: "deepseek v4.1 flash" }]);

  assert.equal(scores["deepseek-v4-1-flash"]["aa-intelligence"], 32.4);
  assert.deepEqual(scores["deepseek-v4-1-flash"]["open-design"], 81.2);
  assert.equal(scores["deepseek-v4-1-flash"]["llm-stats"], 48.15, "direkter Wert darf nicht überschrieben werden");
  assert.deepEqual(meta["deepseek-v4-1-flash"]["aa-intelligence"], { aliasOf: "deepseek-v4-1-flash-1017", fallback: true });
  assert.equal(res.filled.length, 1);
});

test("mehrere datierte Kandidaten: Tafel bleibt leer statt zu raten", () => {
  const scores = {
    "deepseek-v4-flash": { hle: 10 },
    "deepseek-v4-flash-0423": { "aa-intelligence": 20 },
    "deepseek-v4-flash-0731": { "aa-intelligence": 30 },
  };
  const meta = {};
  const res = resolveCatalogBoards(scores, meta, [{ model: "DeepSeek V4 Flash", family: "deepseek v4 flash" }]);

  assert.equal(scores["deepseek-v4-flash"]["aa-intelligence"], undefined);
  assert.equal(res.ambiguous.length, 1);
  assert.deepEqual(res.ambiguous[0].candidates, ["deepseek-v4-flash-0423", "deepseek-v4-flash-0731"]);
});

test("Schreibweisen ohne Trennzeichen und mit Anbieter-Prefix finden sich", () => {
  const scores = {
    "gpt-oss-20b": { livecodebench: 77.7 },
    "tencent-hy4": { "aa-intelligence": 12.5 },
  };
  const meta = {};
  resolveCatalogBoards(scores, meta, [
    { model: "gpt-oss:20b", family: "gpt-oss:20b" },
    { model: "Hy4", family: "tencent hy4" },
  ]);
  assert.equal(scores["gpt-oss20b"].livecodebench, 77.7);
  assert.equal(meta["gpt-oss20b"].livecodebench.aliasOf, "gpt-oss-20b");
  assert.equal(scores["hy4"]["aa-intelligence"], 12.5);
  assert.equal(meta["hy4"]["aa-intelligence"].aliasOf, "tencent-hy4");
});

test("Servier-Suffix erbt von der Familie, ein anderes Modell nicht", () => {
  const scores = {
    "deepseek-v4-1-flash": { "aa-intelligence": 32.4 },
    "deepseek-v4-flash": { "aa-intelligence": 40 },
  };
  const meta = {};
  resolveCatalogBoards(scores, meta, [
    { model: "DeepSeek V4.1 Flash Fast", family: "deepseek v4.1 flash" },
    { model: "DeepSeek V4 Flash Vision (exp)", family: "deepseek v4 flash" },
  ]);
  assert.equal(scores["deepseek-v4-1-flash-fast"]["aa-intelligence"], 32.4);
  assert.equal(scores["deepseek-v4-flash-vision-exp"], undefined, "Vision-Variante erbt keine Text-Werte");
});

test("latest.json: DeepSeek V4.1 Flash trägt den AA-Score mit Herkunft", () => {
  const d = JSON.parse(readFileSync(join(ROOT, "public/data/latest.json"), "utf8"));
  const s = d.scores["deepseek-v4-1-flash"] ?? {};
  assert.equal(typeof s["aa-intelligence"], "number");
  const m = d.scoreMeta["deepseek-v4-1-flash"]?.["aa-intelligence"] ?? {};
  // AA führt V4.1 Flash unter datiertem Slug (1017) oder direkt (1214). Nur wer
  // nachgezogen wurde, muss als Näherung mit Herkunft markiert sein; ein direkter
  // Leaderboard-Wert trägt dagegen keinen fallback (nur die Variante).
  if (m.aliasOf) {
    assert.equal(m.fallback, true, "nachgezogene Werte müssen als Näherung markiert sein");
    assert.match(m.aliasOf, /^deepseek-v4-1-flash/);
  } else {
    assert.equal(m.fallback, undefined, "direkter Wert darf nicht als Näherung gelten");
  }
  // Direkte Leaderboard-Werte bleiben unangetastet
  assert.equal(d.scoreMeta["deepseek-v4-pro"]?.["aa-intelligence"]?.fallback, undefined);
});

test("achtstellige Datums-Snapshots zählen als dieselbe Zeile", () => {
  const scores = { "claude-haiku-4-5": {}, "claude-haiku-4-5-20251001": { "llm-stats": 40.1 } };
  const meta = {};
  resolveCatalogBoards(scores, meta, [{ model: "Claude Haiku 4.5", family: "claude haiku 4.5" }]);
  assert.equal(scores["claude-haiku-4-5"]["llm-stats"], 40.1);
  assert.equal(meta["claude-haiku-4-5"]["llm-stats"].aliasOf, "claude-haiku-4-5-20251001");
});

test("kuratierte Zuordnung füllt nur Lücken und trägt die Begründung", () => {
  const scores = {
    "nemotron-3-ultra-550b-a55b": { "aa-intelligence": 55, hle: 20 },
    "nemotron-3-ultra": { hle: 99 },
  };
  const meta = {};
  applyCuratedAliases(scores, meta, [{ key: "nemotron-3-ultra", aliasOf: "nemotron-3-ultra-550b-a55b", note: "nur als 550B" }]);
  assert.equal(scores["nemotron-3-ultra"]["aa-intelligence"], 55);
  assert.equal(scores["nemotron-3-ultra"].hle, 99, "vorhandener Wert bleibt");
  assert.deepEqual(meta["nemotron-3-ultra"]["aa-intelligence"], { aliasOf: "nemotron-3-ultra-550b-a55b", fallback: true, note: "nur als 550B" });
});

test("kuratierte Zuordnung ohne Zielkey ändert nichts", () => {
  const scores = { "x-model": {} };
  const meta = {};
  applyCuratedAliases(scores, meta, [{ key: "x-model", aliasOf: "gibt-es-nicht" }]);
  assert.deepEqual(scores["x-model"], {});
});

test("AA-Boards tragen die Index-Fassung, tb4-aa ist die 4.1", () => {
  const d = JSON.parse(readFileSync(join(ROOT, "public/data/latest.json"), "utf8"));
  const board = (id) => d.scoreBoards.find((b) => b.id === id);
  const tb = board("tb4-aa");
  assert.match(tb.label, /4\.1/);
  const aaIds = ["aa-intelligence", "tb4-aa", "hle", "gpqa", "critpt"];
  const versions = aaIds.map((id) => board(id).version);
  for (let i = 0; i < aaIds.length; i++) {
    assert.match(String(versions[i]), /^\d+(\.\d+){1,2}$/, `${aaIds[i]} ohne Fassung`);
  }
  assert.equal(new Set(versions).size, 1, "alle AA-Boards tragen dieselbe Index-Fassung");
});

test("indexVersion liest die Evaluations-Stelle, nicht den Blog-Titel", () => {
  const html = '{"title":"Announcing the Artificial Analysis Intelligence Index v4.3"},'
    + '{"name":"Artificial Analysis Intelligence Index v5.0.2"}';
  assert.equal(indexVersion(html), "5.0.2");
  // Ohne strukturelle Stelle: höchste gefundene Fassung
  assert.equal(indexVersion("Artificial Analysis Intelligence Index v4.1 ... Artificial Analysis Intelligence Index v5 ..."), "5");
});

test("In-place-Update: neuer Snapshot ersetzt den alten Wert der Namenszeile", () => {
  const scores = {
    "deepseek-v4-1-flash": { "aa-intelligence": 32.4, "llm-stats": 47.93 },
    "deepseek-v4-1-flash-1214": { "llm-stats": 32.56 },
  };
  const meta = {};
  const res = applyLatestAliases(scores, meta, [{ key: "deepseek-v4-1-flash", snapshot: "deepseek-v4-1-flash-1214" }]);

  assert.equal(scores["deepseek-v4-1-flash"]["llm-stats"], 32.56, "neuer Snapshot-Wert muss den alten ersetzen");
  assert.deepEqual(scores["deepseek-v4-1-flash"]["aa-intelligence"], 32.4, "Tafeln ohne Snapshot-Wert bleiben stehen");
  assert.equal(meta["deepseek-v4-1-flash"]["llm-stats"].aliasOf, "deepseek-v4-1-flash-1214");
  assert.ok(!meta["deepseek-v4-1-flash"]["aa-intelligence"], "unveraenderte Tafel bekommt kein Alias-Meta");
  assert.equal(res.filled.length, 1);
});
