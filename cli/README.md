# vibeplan-cli

Dependency-free CLI for the [Vibeplan](https://vibeplan.cc/) coding-plan dataset
(`public/data/latest.json`). Node >= 20, ESM, no runtime dependencies.

Answers three questions from a terminal or a coding agent:

- What does a token really cost on each plan? (`price`)
- Which plan gives the most benchmark score per real dollar? (`top`)
- Which plans and boards exist, and what do they charge? (`plans`, `boards`)

## Install

```sh
git clone https://github.com/<owner>/coding-plan-comparison.git
cd coding-plan-comparison
node cli/bin.mjs boards
```

Optional, for a global `vibeplan` command:

```sh
cd cli && npm link
```

## Dataset resolution

Order: `--dataset <path|url>` → `$VIBEPLAN_DATASET` → `./public/data/latest.json`
in the cwd → the copy bundled in this repo → `https://vibeplan.cc/data/latest.json`.

URL loads are cached in the OS temp dir (`$TMPDIR/vibeplan-cli/latest.json`).
`--offline` reads only that cache; if the network fails the cache is used with a
warning on stderr. If neither works you get one explicit error naming the path
and the cache location.

Every human-readable output starts with the board id and the dataset
`generatedAt`; JSON output always carries both as fields.

The hosted feed can lag the repo. If a URL serves an older `schemaVersion` the
CLI says which version it found instead of guessing; the clone's bundled copy is
schemaVersion 3.

## Commands

Values below are a real run against the 2026-11-19 snapshot. The dataset is
regenerated regularly, so prices and ranks move.

### `price`

Cheapest real price per million tokens first.

```sh
node cli/bin.mjs price --board gpqa --max-usd 0.01 --min-score 70
```

```text
board: gpqa | GPQA Diamond (%)
dataset: 2026-11-19T07:16:25.519Z | schema v3 | 141 plans

PLAN               PROVIDER      MODEL            SCORE  USD/MTOK  CONF
-----------------  ------------  ---------------  -----  --------  ------
OpenCode Go        opencode      LongCat-2.0       78.0  0.002402  high
OpenCode Go Plus   opencode      LongCat-2.0       78.0  0.002402  high
Command Code GOAT  command-code  LongCat 2.0       78.0  0.003107  high
Command Code Go    command-code  LongCat 2.0       78.0  0.003113  medium
Freebuff Starter   freebuff      GLM-5.3-Flash     91.2  0.003297  high
...

25 rows | sorted by real USD per million tokens, cheapest first
```

Options: `--board <id>` (required), `--max-usd N`, `--min-score N`,
`--model <substr>` (matches model and family), `--provider <substr>`,
`--json`, `--csv`.

Rows whose real price cannot be derived, or that have no score on the board,
show `-`. Rows without a positive real price are omitted from `price`.

### `top`

Highest score per real dollar (`score / realUsdPerMtok`).

```sh
node cli/bin.mjs top --board tbench-hard --n 5
```

```text
board: tbench-hard | Terminal-Bench Hard (%)
dataset: 2026-11-19T07:16:25.519Z | schema v3 | 141 plans

#  PLAN              MODEL         SCORE  USD/MTOK  SCORE/USD
-  ----------------  ------------  -----  --------  ---------
1  OpenCode Go       Qwen3.7 Plus   47.0  0.008684       5409
2  OpenCode Go Plus  Qwen3.7 Plus   47.0    0.0116       4057
3  Ollama Cloud Pro  gpt-oss:120b   23.5  0.005999       3915
4  Ollama Cloud Max  gpt-oss:120b   23.5  0.005999       3915
5  OpenCode Go       MiniMax M3     42.4    0.0112       3777

5 rows | ranked by score per real USD (top 5 of 97 comparable rows)
```

Free tiers are excluded: at a real price of 0 the ratio is undefined. Also
accepts the `price` filters (`--max-usd`, `--min-score`, `--model`, `--provider`).

### `plans`

```sh
node cli/bin.mjs plans --provider anthropic
```

```text
board: (all)
dataset: 2026-11-19T07:16:25.519Z | schema v3 | 141 plans

PLAN            PROVIDER      FEE  MODELS  MIN USD/MTOK  CHEAPEST MODEL   TIER
--------------  ---------  ------  ------  ------------  ---------------  ----
Claude Pro      anthropic   20.00       0             -  -                C
Claude Max 5x   anthropic  100.00       0             -  -                C
Claude Max 20x  anthropic  200.00       5        0.0237  Claude Opus 5.5  M

3 plans | fee is monthly USD; min USD/MTOK is the cheapest comparable model on the plan
```

`FEE` is the monthly USD price, `MODELS` the number of published model rows,
`MIN USD/MTOK` the cheapest comparable model on that plan.

### `boards`

```sh
node cli/bin.mjs boards
```

```text
board: (all)
dataset: 2026-11-19T07:16:25.519Z | schema v3 | 141 plans

ID               LABEL                      UNIT   MODELS  SNAPSHOT    SOURCE
---------------  -------------------------  -----  ------  ----------  ------------------------
aa-intelligence  AA Intelligence Index      index      68  2026-11-19  Artificial Analysis
tb4-aa           Terminal-Bench 4.0 (AA)    %          99  2026-11-19  Artificial Analysis
tbench-hard      Terminal-Bench Hard        %         111  2026-11-19  Artificial Analysis
hle              Humanity's Last Exam       %          93  2026-11-19  Artificial Analysis
gpqa             GPQA Diamond               %         154  2026-11-19  Artificial Analysis
...
llm-stats        LLM Stats (conservative)   index     422  2026-11-18  LLM Stats

16 boards | models = models with a score on that board
```

### `export`

Same rows as `price`, machine-readable, stable CSV header.

```sh
node cli/bin.mjs export --format csv --board gpqa --min-score 90 --max-usd 0.05 | head -3
```

```text
board,plan_id,plan,provider,model,family,score,real_usd_per_mtok,monthly_usd,confidence,data_tier
gpqa,freebuff-starter,Freebuff Starter,freebuff,GLM-5.3-Flash,glm-5.3 flash,91.2121,0.0032965739178211213,8,high,A
gpqa,command-code-goat,Command Code GOAT,command-code,GLM-5.3 Flash,glm-5.3 flash,91.2121,0.0035981280169538085,10.78,high,A
```

`--format json` prints an envelope, not a bare array:

```json
{
  "generatedAt": "2026-11-19T07:16:25.519Z",
  "schemaVersion": 3,
  "board": { "id": "gpqa", "label": "GPQA Diamond", "unit": "%" },
  "count": 75,
  "rows": [ { "boardId": "gpqa", "planId": "freebuff-starter", "...": "..." } ]
}
```

`export` keeps rows without a real price (empty CSV cell) so gaps stay visible.
`--min-score` requires `--board`, since scores only exist per board.

## Machine use

`--json` writes one JSON document to stdout and nothing else; warnings and
errors go to stderr. `--csv` writes a header plus one line per row.

Exit codes: `0` success, `1` dataset/IO failure, `2` usage error
(missing `--board`, unknown flag, unknown command).

## Commands: allowance, compare, evidence

```sh
vibeplan allowance --max-usd 20
vibeplan allowance --provider stepfun --csv
vibeplan compare --a opencode-go --b command-code-goat --board tb4-aa
vibeplan compare --a opencode-go --b opendesign-go --json
vibeplan evidence --plan opencode-go --model deepseek
```

- `allowance` ranks plan × model rows by monthly tokens (saturated use), with the
  fee and tokens per dollar. Free tiers stay in the list with `-` as tokens per
  dollar, because dividing by a zero fee is not a rate.
- `compare` joins two plans on their shared models and counts who is cheaper per
  million tokens. Missing scores print `-`, never a substituted board.
- `evidence` prints the provenance of each row: quota confidence, data tier,
  source ids, verification date and the note that explains the number.

All three support `--json` and `--csv`.

## Tests

```sh
cd cli && node --test test/cli.test.mjs
```

24 tests against the real `public/data/latest.json`: loading (local, missing,
invalid, URL cache, offline fallback), price sorting and filters, top ordering,
boards/plans shape, allowance ordering, compare joins, evidence provenance, CSV
header and escaping, arg parsing, symlink invocation, and CLI JSON/exit codes.

## License

The CLI code is MIT. The dataset is MIT as well; attribution to
[https://vibeplan.cc/](https://vibeplan.cc/) is required.
