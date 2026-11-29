#!/usr/bin/env node
// vibeplan — thin CLI wrapper around lib.mjs. Node built-ins only.
import { pathToFileURL, fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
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
  toCsvRows,
  formatPriceTable,
  formatTopTable,
  formatPlans,
  formatBoards,
  formatAllowance,
  formatCompare,
  formatEvidence,
  jsonEnvelope,
  CACHE_FILE,
  DEFAULT_URL,
} from "./lib.mjs";

const HELP = `vibeplan — query the Vibeplan coding-plan dataset

Usage:
  vibeplan <command> [options]

Commands:
  price   --board <id> [--max-usd N] [--min-score N] [--model <substr>]
          [--provider <substr>] [--json | --csv]
      Cheapest real price per million tokens first. Board required.

  top     --board <id> [--n 10] [--max-usd N] [--min-score N] [--model <substr>]
          [--json | --csv]
      Highest score per real dollar (score / USD per Mtok). Free tiers excluded.

  plans   [--provider <substr>] [--json]
      Plan list with monthly fee, model count and cheapest real price.

  boards  [--json]
      Boards with model count, snapshot and source.

  allowance [--max-usd N] [--provider <substr>] [--model <substr>] [--json | --csv]
      Monthly tokens per plan and model, biggest allowance first.

  compare --a <plan-id> --b <plan-id> [--board <id>] [--json | --csv]
      Two plans model by model: tokens, real price, score, who is cheaper.

  evidence [--plan <substr>] [--model <substr>] [--json | --csv]
      Where each number comes from: confidence, tier, sources, date, note.

  export  --format json|csv [--board <id>] [--max-usd N] [--min-score N]
          [--model <substr>] [--provider <substr>]
      Filtered rows to stdout. CSV header is stable.

Dataset:
  --dataset <path|url>   local latest.json or https URL
  --offline              use only the temp-dir cache (${CACHE_FILE})

  Default source: $VIBEPLAN_DATASET, then ./public/data/latest.json,
  then the bundled repo copy, then ${DEFAULT_URL}

Global:
  -h, --help             show this help

Examples:
  vibeplan price --board aa-intelligence --max-usd 0.5
  vibeplan top --board tbench-hard --n 5
  vibeplan plans --provider anthropic
  vibeplan boards
  vibeplan export --format csv --board gpqa --min-score 60 > gpqa.csv
`;

class UsageError extends Error {}

const NUMERIC_FLAGS = new Set(["max-usd", "min-score", "n"]);
const BOOLEAN_FLAGS = new Set(["json", "csv", "offline", "help", "h"]);
const VALUE_FLAGS = new Set(["board", "dataset", "model", "provider", "format", "n", "max-usd", "min-score", "a", "b", "plan"]);

export function parseArgs(argv) {
  const args = [...argv];
  const command = args[0] && !args[0].startsWith("-") ? args.shift() : null;
  const flags = {};
  while (args.length) {
    const token = args.shift();
    if (!token.startsWith("-")) {
      throw new UsageError(`unexpected argument "${token}"`);
    }
    let name = token.replace(/^-+/, "");
    let value;
    const eq = name.indexOf("=");
    if (eq !== -1) {
      value = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    if (BOOLEAN_FLAGS.has(name) && value === undefined) {
      flags[name] = true;
      continue;
    }
    if (!VALUE_FLAGS.has(name)) throw new UsageError(`unknown option "--${name}"`);
    if (value === undefined) {
      if (!args.length) throw new UsageError(`option "--${name}" needs a value`);
      value = args.shift();
    }
    if (NUMERIC_FLAGS.has(name)) {
      const n = Number(value);
      if (!Number.isFinite(n) || value.trim() === "") {
        throw new UsageError(`option "--${name}" expects a number, got "${value}"`);
      }
      flags[name] = n;
    } else {
      flags[name] = value;
    }
  }
  return { command, flags };
}

function requireBoard(flags) {
  if (!flags.board) throw new UsageError("--board <id> is required (see: vibeplan boards)");
  return flags.board;
}

function requireFormat(flags) {
  const format = flags.format ?? "json";
  if (format !== "json" && format !== "csv") {
    throw new UsageError(`--format must be "json" or "csv", got "${format}"`);
  }
  return format;
}

function rowFilters(flags) {
  return {
    maxUsd: flags["max-usd"],
    minScore: flags["min-score"],
    model: flags.model,
    provider: flags.provider,
  };
}

export async function run(argv, io = {}) {
  const stdout = io.stdout ?? ((s) => process.stdout.write(s));
  const stderr = io.stderr ?? ((s) => process.stderr.write(s));
  const { command, flags } = parseArgs(argv);

  if (flags.help || flags.h || !command) {
    stdout(HELP);
    return 0;
  }

  const known = new Set(["price", "top", "plans", "boards", "export", "allowance", "compare", "evidence"]);
  if (!known.has(command)) {
    throw new UsageError(`unknown command "${command}" (try: vibeplan --help)`);
  }

  const { data: dataset, meta } = await loadDataset(flags.dataset, {
    offline: Boolean(flags.offline),
    cwd: io.cwd,
  });
  if (meta.warning) stderr(`warning: ${meta.warning}\n`);

  if (command === "price") {
    const result = price(dataset, { board: requireBoard(flags), ...rowFilters(flags) });
    if (flags.json) {
      stdout(JSON.stringify(jsonEnvelope(dataset, result.board, result.rows), null, 2) + "\n");
    } else if (flags.csv) {
      stdout(toCsv(result.rows));
    } else {
      stdout(formatPriceTable(dataset, result) + "\n");
    }
    return 0;
  }

  if (command === "top") {
    const result = top(dataset, {
      board: requireBoard(flags),
      n: flags.n ?? 10,
      ...rowFilters(flags),
    });
    if (flags.json) {
      stdout(JSON.stringify(jsonEnvelope(dataset, result.board, result.rows), null, 2) + "\n");
    } else if (flags.csv) {
      stdout(toCsv(result.rows));
    } else {
      stdout(formatTopTable(dataset, result) + "\n");
    }
    return 0;
  }

  if (command === "plans") {
    const result = plans(dataset, { provider: flags.provider });
    if (flags.json) {
      stdout(JSON.stringify(jsonEnvelope(dataset, null, result.rows), null, 2) + "\n");
    } else if (flags.csv) {
      const header =
        "plan_id,plan,provider,monthly_usd,currency,model_count,data_tier,cheapest_real_usd,cheapest_model";
      const lines = [header].concat(
        result.rows.map((p) =>
          [
            p.id,
            p.name,
            p.provider,
            p.monthlyUsd,
            p.currency,
            p.modelCount,
            p.dataTier,
            p.cheapestRealUsd,
            p.cheapestModel,
          ]
            .map((v) => {
              if (v == null) return "";
              const s = String(v);
              return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
            })
            .join(",")
        )
      );
      stdout(lines.join("\n") + "\n");
    } else {
      stdout(formatPlans(dataset, result) + "\n");
    }
    return 0;
  }

  if (command === "boards") {
    const result = boards(dataset);
    if (flags.json) {
      stdout(JSON.stringify(jsonEnvelope(dataset, null, result.rows), null, 2) + "\n");
    } else {
      stdout(formatBoards(dataset, result) + "\n");
    }
    return 0;
  }

  if (command === "allowance") {
    const result = allowance(dataset, { maxUsd: flags["max-usd"], provider: flags.provider, model: flags.model });
    if (flags.json) stdout(JSON.stringify(jsonEnvelope(dataset, null, result.rows), null, 2) + "\n");
    else if (flags.csv) stdout(toCsvRows(result.rows));
    else stdout(formatAllowance(dataset, result) + "\n");
    return 0;
  }

  if (command === "compare") {
    if (!flags.a || !flags.b) throw new UsageError("compare needs --a <plan-id> and --b <plan-id>");
    const result = compare(dataset, flags.a, flags.b, { board: flags.board });
    if (flags.json) stdout(JSON.stringify(jsonEnvelope(dataset, result.board, result.rows), null, 2) + "\n");
    else if (flags.csv) stdout(toCsvRows(result.rows));
    else stdout(formatCompare(result) + "\n");
    return 0;
  }

  if (command === "evidence") {
    const result = evidence(dataset, { plan: flags.plan, model: flags.model });
    if (flags.json) stdout(JSON.stringify(jsonEnvelope(dataset, null, result.rows), null, 2) + "\n");
    else if (flags.csv) stdout(toCsvRows(result.rows));
    else stdout(formatEvidence(result) + "\n");
    return 0;
  }

  // export
  const format = requireFormat(flags);
  const result = exportRows(dataset, {
    board: flags.board,
    ...rowFilters(flags),
  });
  if (format === "csv") {
    stdout(toCsv(result.rows));
  } else {
    stdout(JSON.stringify(jsonEnvelope(dataset, result.board, result.rows), null, 2) + "\n");
  }
  return 0;
}

function sameFile(a, b) {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

const invokedDirectly =
  Boolean(process.argv[1]) &&
  (import.meta.url === pathToFileURL(process.argv[1]).href ||
    sameFile(process.argv[1], fileURLToPath(import.meta.url)));

if (invokedDirectly) {
  process.stdout.on("error", (err) => {
    if (err.code === "EPIPE") process.exit(0);
    throw err;
  });
  run(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      process.stderr.write(`error: ${err.message}\n`);
      process.exitCode = err instanceof UsageError ? 2 : 1;
    });
}
