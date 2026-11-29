// Tests run against the real public/data/latest.json in this repo.
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import { mkdtemp, writeFile, rm, symlink } from "node:fs/promises";
import { spawnSync } from "node:child_process";

import {
  loadDataset,
  price,
  top,
  plans,
  boards,
  exportRows,
  allowance,
  compare,
  evidence,
  toCsv,
  jsonEnvelope,
  findBoard,
  resolveScoreKey,
} from "../lib.mjs";
import { parseArgs } from "../bin.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI_DIR = path.resolve(HERE, "..");
const DATASET = path.resolve(CLI_DIR, "..", "public", "data", "latest.json");
const BIN = path.join(CLI_DIR, "bin.mjs");

let dataset;

test("loadDataset reads the real dataset from a local path", async () => {
  const { data, meta } = await loadDataset(DATASET);
  dataset = data;
  assert.equal(meta.fromCache, false);
  assert.equal(meta.source, DATASET);
  assert.equal(data.schemaVersion, 3);
  assert.match(data.generatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(data.plans.length > 100, "expected >100 plans");
  assert.equal(data.scoreBoards.length, 16);
});

test("loadDataset fails clearly for a missing file", async () => {
  const missing = path.join(os.tmpdir(), "vibeplan-cli-does-not-exist", "latest.json");
  await assert.rejects(loadDataset(missing), (err) => {
    assert.match(err.message, /dataset not found/);
    assert.ok(err.message.includes(missing), "error should name the path");
    assert.match(err.message, /offline cache/);
    return true;
  });
});

test("loadDataset rejects a file that is not a Vibeplan dataset", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vibeplan-cli-test-"));
  const file = path.join(dir, "latest.json");
  try {
    await writeFile(file, JSON.stringify({ hello: "world" }), "utf8");
    await assert.rejects(loadDataset(file), /not a Vibeplan dataset/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("price returns rows sorted by real USD per Mtok ascending", async () => {
  const data = dataset ?? (await loadDataset(DATASET)).data;
  const result = price(data, { board: "llm-stats" });
  assert.equal(result.board.id, "llm-stats");
  assert.ok(result.rows.length > 500, `expected many rows, got ${result.rows.length}`);

  for (const row of result.rows) {
    assert.ok(row.realUsdPerMtok > 0, "every price row has a positive real price");
    assert.equal(row.boardId, "llm-stats");
  }
  for (let i = 1; i < result.rows.length; i += 1) {
    assert.ok(
      result.rows[i - 1].realUsdPerMtok <= result.rows[i].realUsdPerMtok,
      `row ${i} out of order`
    );
  }
});

test("price applies max-usd, min-score and model filters", async () => {
  const data = dataset ?? (await loadDataset(DATASET)).data;
  const filtered = price(data, {
    board: "llm-stats",
    maxUsd: 0.5,
    minScore: 40,
    model: "flash",
  });
  assert.ok(filtered.rows.length > 0, "filters should still return rows");
  for (const row of filtered.rows) {
    assert.ok(row.realUsdPerMtok <= 0.5);
    assert.ok(row.score >= 40);
    assert.match(`${row.model} ${row.family}`.toLowerCase(), /flash/);
  }
  const unfiltered = price(data, { board: "llm-stats", maxUsd: 0.5 });
  assert.ok(filtered.rows.length < unfiltered.rows.length);
});

test("findBoard rejects unknown ids and lists the valid ones", async () => {
  const data = dataset ?? (await loadDataset(DATASET)).data;
  assert.throws(() => findBoard(data, "nope"), /unknown board "nope".*aa-intelligence/s);
});

test("resolveScoreKey matches display names to score keys", async () => {
  const data = dataset ?? (await loadDataset(DATASET)).data;
  assert.equal(resolveScoreKey(data, "DeepSeek V4.1 Flash", "deepseek v4.1 flash"), "deepseek-v4-1-flash");
  assert.equal(resolveScoreKey(data, "Claude Sonnet 5.5 (Max)", null), "claude-sonnet-5-5");
});

test("top ranks by score per real dollar, descending, limited by n", async () => {
  const data = dataset ?? (await loadDataset(DATASET)).data;
  const result = top(data, { board: "llm-stats", n: 7 });
  assert.equal(result.rows.length, 7);
  for (const row of result.rows) {
    assert.ok(row.score > 0 && row.realUsdPerMtok > 0);
    assert.ok(Math.abs(row.scorePerUsd - row.score / row.realUsdPerMtok) < 1e-9);
  }
  for (let i = 1; i < result.rows.length; i += 1) {
    assert.ok(result.rows[i - 1].scorePerUsd >= result.rows[i].scorePerUsd);
  }
  const all = top(data, { board: "llm-stats", n: 5000 });
  assert.ok(all.rows.every((r) => r.realUsdPerMtok > 0), "zero-price rows are excluded");
  assert.ok(all.rows.length <= all.considered);
});

test("boards lists every board with model count, snapshot and source", async () => {
  const data = dataset ?? (await loadDataset(DATASET)).data;
  const { rows } = boards(data);
  assert.equal(rows.length, data.scoreBoards.length);
  const aa = rows.find((b) => b.id === "aa-intelligence");
  assert.ok(aa.modelCount > 0);
  assert.equal(aa.unit, "index");
  assert.ok(aa.source.startsWith("https://"));
  assert.ok(rows.every((b) => b.snapshot === null || typeof b.snapshot === "string"));
});

test("plans reports fee, model count and the cheapest real price per plan", async () => {
  const data = dataset ?? (await loadDataset(DATASET)).data;
  const all = plans(data).rows;
  assert.equal(all.length, data.plans.length);
  assert.ok(all.every((p) => p.modelCount === undefined || typeof p.modelCount === "number"));

  const byId = new Map(all.map((p) => [p.id, p]));
  for (const plan of data.plans) {
    const realPrices = plan.modelRows
      .map((r) => r.realUsdPerMtok)
      .filter((v) => typeof v === "number" && v > 0);
    const row = byId.get(plan.id);
    assert.equal(row.modelCount, plan.modelRows.length);
    if (realPrices.length) {
      assert.equal(row.cheapestRealUsd, Math.min(...realPrices));
    } else {
      assert.equal(row.cheapestRealUsd, null);
    }
  }

  const opencode = plans(data, { provider: "opencode" }).rows;
  assert.ok(opencode.length > 0);
  assert.ok(opencode.every((p) => p.provider.includes("opencode")));
});

test("loadDataset caches a fetched URL and can serve it offline", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vibeplan-cli-cache-"));
  const cacheFile = path.join(dir, "latest.json");
  const payload = {
    schemaVersion: 3,
    generatedAt: "2026-01-01T00:00:00.000Z",
    plans: [],
    scoreBoards: [],
    scores: {},
  };
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) });
  try {
    const online = await loadDataset("https://example.test/latest.json", { cacheFile, fetchImpl });
    assert.equal(online.meta.fromCache, false);
    assert.equal(online.data.generatedAt, payload.generatedAt);

    const offline = await loadDataset(undefined, { cacheFile, offline: true });
    assert.equal(offline.meta.fromCache, true);
    assert.equal(offline.data.generatedAt, payload.generatedAt);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("loadDataset falls back to the cache with a warning when the network fails", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vibeplan-cli-cache-"));
  const cacheFile = path.join(dir, "latest.json");
  const payload = {
    schemaVersion: 3,
    generatedAt: "2026-01-01T00:00:00.000Z",
    plans: [],
    scoreBoards: [],
    scores: {},
  };
  const okFetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify(payload) });
  try {
    await loadDataset("https://example.test/latest.json", { cacheFile, fetchImpl: okFetch });
    const offline = await loadDataset("https://example.test/latest.json", {
      cacheFile,
      fetchImpl: async () => {
        throw new Error("ENETUNREACH");
      },
    });
    assert.equal(offline.meta.fromCache, true);
    assert.match(offline.meta.warning, /network fetch failed/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("loadDataset offline without a cache fails with an explicit message", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vibeplan-cli-cache-"));
  const cacheFile = path.join(dir, "latest.json");
  try {
    await assert.rejects(loadDataset(undefined, { cacheFile, offline: true }), /offline mode: no cached dataset/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("exportRows + toCsv produce a stable header and one line per row", async () => {
  const data = dataset ?? (await loadDataset(DATASET)).data;
  const { rows } = exportRows(data, { board: "gpqa", minScore: 50 });
  assert.ok(rows.length > 0);
  const csv = toCsv(rows);
  const lines = csv.trimEnd().split("\n");
  assert.equal(
    lines[0],
    "board,plan_id,plan,provider,model,family,score,real_usd_per_mtok,monthly_usd,confidence,data_tier"
  );
  assert.equal(lines.length, rows.length + 1);
  assert.ok(lines.slice(1).every((l) => l.startsWith("gpqa,")));

  const envelope = jsonEnvelope(data, { id: "gpqa", label: "GPQA Diamond", unit: "%" }, rows);
  assert.equal(envelope.count, rows.length);
  assert.equal(envelope.generatedAt, data.generatedAt);
  assert.equal(envelope.board.id, "gpqa");
});

test("CSV cells with commas and quotes are escaped", () => {
  const csv = toCsv([
    {
      boardId: "b",
      planId: "p",
      plan: 'Plan, "Pro"',
      provider: "x",
      model: "M",
      family: "f",
      score: 1,
      realUsdPerMtok: 0.5,
      monthlyUsd: 10,
      confidence: "high",
      dataTier: "A",
    },
  ]);
  assert.ok(csv.includes('"Plan, ""Pro"""'), csv);
});

test("export without a board rejects --min-score", async () => {
  const data = dataset ?? (await loadDataset(DATASET)).data;
  assert.throws(
    () => exportRows(data, { minScore: 50 }),
    /--min-score requires --board/
  );
});

test("parseArgs handles --key value, --key=value and rejects unknown flags", () => {
  const parsed = parseArgs(["price", "--board", "gpqa", "--max-usd=0.4", "--json"]);
  assert.equal(parsed.command, "price");
  assert.equal(parsed.flags.board, "gpqa");
  assert.equal(parsed.flags["max-usd"], 0.4);
  assert.equal(parsed.flags.json, true);
  assert.throws(() => parseArgs(["price", "--nope"]), /unknown option/);
  assert.throws(() => parseArgs(["price", "--max-usd", "abc"]), /expects a number/);
});

test("CLI --json writes valid JSON only, with board and generatedAt", () => {
  const res = spawnSync(process.execPath, [BIN, "price", "--board", "gpqa", "--json", "--max-usd", "1"], {
    cwd: CLI_DIR,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.board.id, "gpqa");
  assert.match(parsed.generatedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(parsed.count, parsed.rows.length);
  assert.ok(parsed.rows.every((r) => r.realUsdPerMtok <= 1));
});

test(
  "CLI runs when invoked through a symlink (npm link style)",
  { skip: process.platform === "win32" ? "symlinks need extra privileges on Windows" : false },
  async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "vibeplan-cli-link-"));
    const link = path.join(dir, "vibeplan");
    try {
      await symlink(BIN, link);
      const res = spawnSync(process.execPath, [link, "boards"], {
        cwd: CLI_DIR,
        encoding: "utf8",
      });
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /^board: \(all\)/);
      assert.match(res.stdout, /16 boards/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
);

test("CLI exits 1 with a clear message when the dataset is missing", () => {
  const missing = path.join(os.tmpdir(), "vibeplan-cli-nope", "latest.json");
  const res = spawnSync(process.execPath, [BIN, "boards", "--dataset", missing], {
    cwd: CLI_DIR,
    encoding: "utf8",
  });
  assert.equal(res.status, 1);
  assert.match(res.stderr, /error: dataset not found/);
  assert.equal(res.stdout, "");
});

test("CLI exits 2 on usage errors", () => {
  const res = spawnSync(process.execPath, [BIN, "price"], {
    cwd: CLI_DIR,
    encoding: "utf8",
    env: { ...process.env, VIBEPLAN_DATASET: DATASET },
  });
  assert.equal(res.status, 2);
  assert.match(res.stderr, /--board <id> is required/);
});

test("allowance: monthly tokens, biggest first, filter by fee", () => {
  const result = allowance(dataset, { maxUsd: 20 });
  assert.ok(result.rows.length > 100);
  for (const r of result.rows) {
    assert.ok(r.tokensPerMonth > 0, `${r.plan}/${r.model}: kein Monatsvolumen`);
    assert.ok(r.monthlyUsd <= 20);
  }
  for (let i = 1; i < result.rows.length; i++) {
    assert.ok(result.rows[i - 1].tokensPerMonth >= result.rows[i].tokensPerMonth, "nicht absteigend sortiert");
  }
});

test("compare: two plans, shared models, cheaper wins are counted", () => {
  const result = compare(dataset, "opencode-go", "command-code-goat", { board: "tb4-aa" });
  assert.ok(result.rows.length > 3);
  assert.equal(result.summary.sharedModels, result.rows.length);
  assert.equal(result.summary.winsA + result.summary.winsB + result.summary.draws, result.rows.length);
  for (const r of result.rows) {
    assert.ok(["opencode-go", "command-code-goat", "draw", null].includes(r.cheaper));
  }
  assert.throws(() => compare(dataset, "opencode-go", "does-not-exist"), /plan not found/);
});

test("evidence: provenance per row", () => {
  const result = evidence(dataset, { plan: "opencode-go", model: "deepseek" });
  assert.ok(result.rows.length > 0);
  for (const r of result.rows) {
    assert.ok(String(r.planId).includes("opencode-go"), `${r.planId} passt nicht zum Filter`);
    assert.ok(r.sources, "Quelle fehlt");
    assert.ok(["high", "medium", "low", null].includes(r.confidence));
  }
});
