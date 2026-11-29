import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "../scripts/scoreboards/deepswe.mjs";

// Fixture = unveränderter HTML-Abzug von https://deepswe.datacurve.ai/
// (v1.1, "updated September 22, 2026"), inkl. der drei NUL-Bytes im Flight-Payload.
const fixturePath = fileURLToPath(new URL("./fixtures/deepswe.html", import.meta.url));
const raw = readFileSync(fixturePath, "utf8");
const result = parse(raw);

test("Board-Metadaten: boardId und Snapshot-Datum", () => {
  assert.equal(result.boardId, "deepswe");
  assert.match(result.snapshot, /^\d{4}-\d{2}-\d{2}$/);
  // Kopfzeile der Seite: "updated September 22, 2026"
  assert.equal(result.snapshot, "2026-09-22");
});

test("mindestens 10 Modelle werden geparst", () => {
  assert.ok(Array.isArray(result.models), "models muss ein Array sein");
  assert.ok(result.models.length >= 10, `nur ${result.models.length} Modelle geparst`);
});

test("jeder Score liegt zwischen 0 und 100 (Prozent, nicht Anteil)", () => {
  for (const m of result.models) {
    assert.equal(typeof m.score, "number", `Score von ${m.name} ist keine Zahl`);
    assert.ok(Number.isFinite(m.score), `Score von ${m.name} ist nicht endlich`);
    assert.ok(m.score >= 0 && m.score <= 100, `Score ${m.score} von ${m.name} außerhalb 0-100`);
  }
});

test("mindestens ein DeepSeek- oder Claude-Modell ist enthalten", () => {
  const hit = result.models.filter((m) => /deepseek|claude/i.test(m.name));
  assert.ok(hit.length >= 1, "kein Modellname enthält 'DeepSeek' oder 'Claude'");
});

test("kein Paar aus Name und Score ist leer", () => {
  for (const m of result.models) {
    assert.equal(typeof m.name, "string");
    assert.ok(m.name.trim().length > 0, "leerer Modellname");
    assert.ok(m.score !== null && m.score !== undefined && m.score !== "", `Score von ${m.name} ist leer`);
  }
});

test("Effizienz-Kennzahlen sind echte Zahlen (Stichprobe am Tabellenkopf)", () => {
  const top = result.models[0];
  assert.equal(top.name, "gpt-6-astra");
  assert.equal(top.score, 74);
  assert.equal(top.meta.costUsd, 4.43);   // "Avg cost $4.43"
  assert.equal(top.meta.outTokens, 30000); // "Out tok 30k"
  assert.equal(top.meta.steps, 29);        // "Steps 29"
  for (const m of result.models) {
    assert.ok(m.meta.costUsd === null || typeof m.meta.costUsd === "number");
    assert.ok(m.meta.outTokens === null || typeof m.meta.outTokens === "number");
    assert.ok(m.meta.steps === null || typeof m.meta.steps === "number");
  }
});

test("Reihenfolge ist absteigend nach Score (wie auf der Seite)", () => {
  const scores = result.models.map((m) => m.score);
  const sorted = [...scores].sort((a, b) => b - a);
  assert.deepEqual(scores, sorted);
});
