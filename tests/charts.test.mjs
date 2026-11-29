import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_DATA,
  escapeXml,
  generate,
  loadData,
  paretoFrontier,
  collectPoints,
} from "../scripts/charts.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DATA = join(ROOT, "public/data/latest.json");

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), "charts-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("charts: data file is the real generated snapshot", async () => {
  const data = loadData(DATA);
  assert.equal(DATA, DEFAULT_DATA);
  assert.ok(Array.isArray(data.scoreBoards) && data.scoreBoards.length > 0);
  assert.ok(Array.isArray(data.plans) && data.plans.length > 0);
  assert.equal(typeof data.scores, "object");
});

test("charts: one SVG per board plus the overview", async () => {
  const data = loadData(DATA);
  const boardIds = data.scoreBoards.map((b) => b.id).sort();

  await withTempDir(async (dir) => {
    const result = await generate({ dataPath: DATA, outDir: dir });
    assert.equal(result.boards, boardIds.length);

    const files = (await readdir(dir)).sort();
    assert.deepEqual(files, [...boardIds.map((id) => `${id}.svg`), "index.svg"].sort());

    for (const id of boardIds) {
      const board = data.scoreBoards.find((b) => b.id === id);
      const svg = await readFile(join(dir, `${id}.svg`), "utf8");
      assert.ok(svg.startsWith("<svg "), `${id}.svg must start with <svg`);
      assert.match(svg, /viewBox="0 0 \d+ \d+"/, `${id}.svg needs a viewBox`);
      assert.match(svg, /width="100%"/, `${id}.svg needs responsive width`);
      assert.match(svg, /<polyline points="[^"]+"/, `${id}.svg needs a Pareto polyline`);
      assert.ok(svg.includes("on the frontier"), `${id}.svg needs the frontier legend line`);
      // Caption: board label, snapshot date and source label, XML-escaped.
      assert.ok(svg.includes(escapeXml(board.label)), `${id}.svg caption misses the board label`);
      assert.ok(svg.includes("snapshot 20"), `${id}.svg caption misses the snapshot date`);
      assert.ok(
        svg.includes(escapeXml(board.sourceLabel ?? "")),
        `${id}.svg caption misses the source label`
      );
    }

    const index = await readFile(join(dir, "index.svg"), "utf8");
    assert.ok(index.startsWith("<svg "));
    assert.match(index, /width="100%"/);
    for (const id of boardIds) {
      const board = data.scoreBoards.find((b) => b.id === id);
      assert.ok(index.includes(escapeXml(board.label)), `index.svg misses ${board.label}`);
    }
  });
});

test("charts: running twice produces byte-identical files", async () => {
  await withTempDir(async (a) => {
    await withTempDir(async (b) => {
      await generate({ dataPath: DATA, outDir: a });
      await generate({ dataPath: DATA, outDir: b });

      const filesA = (await readdir(a)).sort();
      const filesB = (await readdir(b)).sort();
      assert.deepEqual(filesA, filesB);
      assert.ok(filesA.length > 1);

      for (const name of filesA) {
        const [bufA, bufB] = await Promise.all([
          readFile(join(a, name)),
          readFile(join(b, name)),
        ]);
        assert.ok(
          bufA.equals(bufB),
          `${name} is not deterministic (${bufA.length} vs ${bufB.length} bytes)`
        );
      }
    });
  });
});

test("charts: frontier is monotonic in price and score", async () => {
  const data = loadData(DATA);

  for (const board of data.scoreBoards) {
    const points = collectPoints(data, board);
    const frontier = paretoFrontier(points);

    assert.ok(frontier.length <= points.length, `${board.id}: frontier larger than point set`);
    assert.ok(frontier.length <= new Set(points.map((p) => p.price)).size);

    for (let i = 1; i < frontier.length; i++) {
      assert.ok(
        frontier[i].price > frontier[i - 1].price,
        `${board.id}: frontier price not strictly increasing`
      );
      assert.ok(
        frontier[i].score > frontier[i - 1].score,
        `${board.id}: frontier score not strictly increasing`
      );
    }

    // No point may dominate a frontier point (cheaper or equal AND higher score).
    for (const f of frontier) {
      const dominated = points.some(
        (p) => p.price <= f.price && p.score > f.score
      );
      assert.equal(dominated, false, `${board.id}: frontier point is dominated`);
    }
  }
});

test("charts: text is escaped and bad inputs are skipped", async () => {
  assert.equal(escapeXml(`<b>&"'`), "&lt;b&gt;&amp;&quot;&apos;");
  assert.equal(escapeXml(null), "");

  const board = { id: "x", label: "X", unit: "%", decimals: 1, min: 0, max: 100 };
  const data = {
    plans: [
      {
        id: "p1",
        name: "P1",
        modelRows: [
          { model: "Model <A>", realUsdPerMtok: 0.5 },
          { model: "No Price", realUsdPerMtok: 0 },
          { model: "No Score", realUsdPerMtok: 1 },
        ],
      },
    ],
    scores: { "model-a": { x: 42 } },
    scoreMeta: {},
  };
  const points = collectPoints(data, board);
  assert.equal(points.length, 1);
  assert.equal(points[0].score, 42);
});
