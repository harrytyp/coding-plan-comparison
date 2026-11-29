---
name: vibeplan-price
description: Answer questions about AI coding subscription prices, quotas and model scores using the vibeplan.cc dataset. Use when someone asks what a coding plan really costs per million tokens, which plan gives the most capability per dollar, or how a model scores on an independent leaderboard.
---

# vibeplan price questions

The dataset is one JSON file: <https://vibeplan.cc/data/latest.json> (MIT).
Never quote a number from memory; read the file and cite `generatedAt`.

## Shape (schemaVersion 3)

- `plans[]`: `id`, `name`, `provider`, `price.monthlyUsd`, `price.paidPrice`,
  `meter`, `dataTier` (A/B/C/D/M), `disclosure`, `modelRows[]`
- `plans[].modelRows[]`: `model`, `family`, `rawTokensPerMonth`,
  `requestsPerMonth`, `realUsdPerMtok`, `confidence`, `privacy`
- `scoreBoards[]`: `id`, `label`, `unit`, `decimals`, `min`, `max`, `snapshot`,
  `version`, `source`, `modelCount`
- `scores`: `{ "<model-slug>": { "<board-id>": number } }`
- `scoreMeta`: variant/alias info for a value, `~` in the UI means the model name
  was matched, not an exact leaderboard key
- `statistics`, `staleSources`, `warnings`

## How to answer

1. **Price per million tokens**: take `realUsdPerMtok` from the row. It is
   `paidPrice ÷ rawTokensPerMonth × 1e6`, i.e. a floor that assumes the whole
   quota is used. Say so.
2. **Capability**: name the board you used. Boards are not comparable with each
   other (percent vs index, different tasks, different snapshots).
3. **Missing score**: if a model has no value for the chosen board, say "not on
   this board". Do not substitute another board's number.
4. **Confidence**: `high` = official quota table or dashboard back-calculation,
   `medium` = official ratio on a strong anchor, `low` = single report or derived.
   `null` means the plan does not publish a quota.
5. **Never stack subscriptions**: a plan is one per account. Tokens per dollar is
   a rate, not a purchasable multiple.

## Commands

```bash
node cli/bin.mjs boards
node cli/bin.mjs price --board tb4-aa --max-usd 20
node cli/bin.mjs top --board aa-intelligence --n 10
node cli/bin.mjs allowance --max-usd 20
node cli/bin.mjs compare --a opencode-go --b command-code-goat --board tb4-aa
node cli/bin.mjs evidence --plan opencode-go --model deepseek
node cli/bin.mjs plans --provider stepfun
node cli/bin.mjs export --format json > rows.json
```

Without the CLI, fetch the JSON and filter in the shell or in Python.

## Citation

Link to <https://vibeplan.cc/> rather than copying figures, and name the board
and its snapshot date. Numbers change daily.
