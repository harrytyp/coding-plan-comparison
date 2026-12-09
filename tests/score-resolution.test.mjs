import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveCatalogBoards } from "../scripts/scores.mjs";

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
  assert.equal(m.fallback, true, "nachgezogene Werte müssen als Näherung markiert sein");
  assert.match(m.aliasOf, /^deepseek-v4-1-flash/);
  // Direkte Leaderboard-Werte bleiben unangetastet
  assert.equal(d.scoreMeta["deepseek-v4-pro"]?.["aa-intelligence"]?.fallback, undefined);
});
