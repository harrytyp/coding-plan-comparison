import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, BOARD_ID } from "../scripts/scoreboards/terminal-bench.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const FIXTURE = join(ROOT, "tests/fixtures/terminal-bench.html");

// Fixture = 1:1 die Server-Antwort von https://www.tbench.ai/ (200, 347.516 Bytes).
// Die Seite rendert serverseitig: Next.js-Flight-Payload mit `leaderboard.rows[]`
// plus HTML-Tabelle in #terminal-bench-leaderboard-export.

const raw = await readFile(FIXTURE, "utf8");
const board = parse(raw);

test("terminal-bench: Board-Metadaten", () => {
  assert.equal(board.boardId, BOARD_ID);
  assert.equal(board.boardId, "terminal-bench");
  assert.equal(typeof board.version, "string");
  assert.ok(board.version.trim().length > 0, "version muss nicht-leer sein");
  // Das Leaderboard-Objekt selbst nennt sich "Terminal-Bench 4.1" (name: 4-1-0),
  // obwohl der "View the tasks"-Link auf Dataset-Version 5 zeigt.
  assert.equal(board.version, "4.1");
  assert.equal(board.snapshot, "2026-11-18"); // leaderboard.updated_at
});

test("terminal-bench: ≥5 Modelle, Scores in 0-100", () => {
  assert.ok(Array.isArray(board.models));
  assert.ok(board.models.length >= 5, `nur ${board.models.length} Modelle`);
  assert.equal(board.models.length, 65);
  for (const m of board.models) {
    assert.ok(m.name && typeof m.name === "string", "name fehlt");
    assert.equal(typeof m.score, "number", `${m.name}: score kein number`);
    assert.ok(m.score >= 0 && m.score <= 100, `${m.name}: score ${m.score} außerhalb 0-100`);
    assert.ok(m.meta && typeof m.meta === "object", `${m.name}: meta fehlt`);
    for (const k of ["costUsd", "outTokens", "steps", "harness", "effort"]) {
      assert.ok(k in m.meta, `${m.name}: meta.${k} fehlt`);
    }
  }
});

test("terminal-bench: bekanntes Modell mit echten Zahlen", () => {
  const top = board.models[0];
  assert.equal(top.name, "Copilot Fusion");
  assert.equal(top.score, 71.21);
  assert.equal(top.meta.harness, "GitHub Copilot");
  assert.equal(top.meta.effort, "max");
  assert.equal(top.meta.costUsd, 1987.33);
  assert.equal(top.meta.outTokens, 80239033);
  assert.equal(top.meta.steps, null); // 4.1 berichtet keine Steps

  const opus = board.models.find((m) => m.name === "Opus 5.5");
  assert.ok(opus, "Opus 5.5 muss vorhanden sein");
  assert.equal(opus.score, 65.76);
  assert.equal(opus.meta.harness, "Claude Code");
});

test("terminal-bench: Reihenfolge absteigend, keine erfundenen Zeilen", () => {
  for (let i = 1; i < board.models.length; i++) {
    assert.ok(board.models[i - 1].score >= board.models[i].score,
      `Sortierung kaputt bei Index ${i}`);
  }
  // Ein Modell darf mehrfach vorkommen (verschiedene Efforts), Namen sind keine Duplikate per se.
  const names = new Set(board.models.map((m) => m.name));
  assert.ok(names.size >= 50, `nur ${names.size} eindeutige Modellnamen`);
});

test("terminal-bench: Müll liefert keine Modelle", () => {
  assert.throws(() => parse("<html><body>nichts</body></html>"));
});
