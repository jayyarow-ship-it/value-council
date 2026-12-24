# Value Council

Screens US stocks the way Graham, Lynch and Buffett would. It generates ideas and never places trades. See [ROADMAP.md](ROADMAP.md); Phases 1 (data and screens) and 2 (analysts) are built, and so is the chair from Phase 3.

## Setup

Needs Node 22.21 or later and a Supabase project.

```bash
npm install
cp .env.example .env   # then fill it in
set -a; source .env; set +a; npm run db:push
```

## Use

```bash
npm run load:universe       # S&P 1500 list, from Wikipedia
npm run load:fundamentals   # SEC EDGAR, a few minutes
npm run load:prices         # Tiingo, at TIINGO_REQUESTS_PER_HOUR
npm run screen
```

Tiingo's free plan covers 500 different stocks a month, which is not enough for the whole S&P 1500. After upgrading, raise `TIINGO_REQUESTS_PER_HOUR` in `.env`.

Loads resume where they stopped, so an interrupted one can just be run again. `load:fundamentals` refreshes companies older than 6 days and `load:prices` older than 20 hours (`--max-age-hours` changes that).

| Command | Shows |
|---|---|
| `npm run screen -- --ticker KO,AAPL` | Every test and its numbers |
| `npm run screen -- --screen graham` | One screen: `graham`, `netnet`, `lynch` or `buffett` |
| `npm run screen -- --near-misses` | Scores of 85+ without a full pass |
| `npm run coverage` | How complete each metric is |

Only a full `npm run screen` is saved to `screen_results`.

## Analysts

Three Claude analysts, using the principles of Graham, Lynch and Buffett, each read a stock's numbers and its latest 10-K, search recent news, and write a memo with a verdict: buy zone, watch or pass.

```bash
npm run check:filings                               # free: shows what was read from ten 10-Ks
npm run analyze -- --ticker DECK,BKE,AZZ --dry-run  # free: shows the expected cost
npm run analyze -- --ticker DECK,BKE,AZZ
```

This step calls the Anthropic API, which is billed by use and separately from a Claude subscription. Sign in with `ant auth login`, or set `ANTHROPIC_API_KEY` in `.env` ([ant CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)).

| Option | Does |
|---|---|
| `--top 10` | Takes the best candidates from the screens instead of named stocks |
| `--max-spend 2` | Changes the spending limit in dollars (default 5) |
| `--model opus` | Uses the stronger model (default `sonnet`) |
| `--analyst graham` | Runs one analyst |

- **Memos** are saved as web pages in `memos/` and logged in the `memos` table, which refuses edits and deletions.
- **Spending limit:** a memo isn't started if its worst case could pass the limit. The cost shown is worked out from token counts and the prices in `config/analysts.ts`; the bill in the Anthropic Console is the real figure. A request that fails part-way may be billed without being counted.
- **Sources:** code checks that every filing quote appears in the 10-K, every number cited is on the fact sheet, and every news link came from a search and is under 90 days old. It can't check that a source proves the point. A `?` marks a real link whose date couldn't be confirmed.
- **P/E on normal earnings:** the analyst picks the fairest earnings figure for an ordinary year from the filing or fact sheet, and code works out the P/E on it.
- **Buy below:** the analyst names the highest P/E it would pay on those earnings, and code turns that into a price. It's a judgment, not a target price. If the verdict and the price disagree, the memo says so.
- **What the analysts can do:** search the web, and nothing else. They have no access to the database, your files or any account.
- **10-K sections:** Items 1, 1A and 7. A stock is skipped if Item 1 or 7 can't be found, which happens with companies that don't use the standard headings.

## Council

The chair takes the latest memos on every stock analyzed in the past 30 days, ranks the stocks at their latest loaded price, and writes a one-page brief on the top five. Analyze a few new stocks at a time and the shortlist grows.

```bash
npm run council -- --dry-run   # free: shows the ranking
npm run council
```

| Option | Does |
|---|---|
| `--run 46ab14c5` | Uses one analyst run only; the code is at the end of its folder name in `memos/` |
| `--top 3` | Changes how many stocks are written up |
| `--max-spend 1` | Changes the spending limit in dollars (default 1.5) |
| `--model sonnet` | Uses the cheaper model (default `opus`) |

- **Ranking** is done by code: first by how many analysts' buy-below prices are met, then by how far the price is from the others, on average. A Pass or a missing memo counts as the furthest away. The chair can criticise the order but not change it.
- **Checks:** code confirms that every figure in the brief appears in the memos and every claim it cites exists. It can't tell whether the chair's judgment is right.
- **Prices** are the latest from `npm run load:prices`, so a stock can move up the list after its price falls. The buy-below prices stay as the analysts set them.
- **Left out:** a stock that has split or filed a new annual report since its memos, until it's analyzed again. Quarterly results and news don't trigger this.
- **Output:** a `council-` page in `memos/`, and the append-only tables `councils` and `shortlist`.

## Scorecard and schedule

Every idea is logged with an exit plan before its result is known, then compared with SPY. None of this uses a model or places a trade.

| Command | What it does |
|---|---|
| `npm run idea -- --source bulltard --ticker NVDA --why "..."` | Logs an outside idea. Optional: `--stop`, `--target`, `--months`, `--date`, `--short` |
| `npm run idea -- --void 1a2b3c4d --why "typo"` | Cancels a mistake. Ideas can't be edited |
| `npm run scorecard` | Updates prices and shows every idea and source |
| `npm run weekly -- --dry-run` | Free: shows what the weekly run would analyze |
| `npm run weekly` | Refreshes candidates, analyzes up to three new stocks, runs the chair, opens the brief. At most $4 |
| `npm run daily` | Free: alerts when a stock reaches an analyst's price or an idea reaches its exit |
| `npm run schedule -- --on` | Runs both by itself on a Mac: daily Tuesday to Saturday, weekly on Saturday. `--off` stops it. Logs are in `logs/` |

- **What gets logged:** `council` and `daily` log an idea for each analyst whose limit is met, unless that analyst has an open question. The chair logs its one pick, if it makes one.
- **Entry and exit:** in at the first close after logging, out at the close on the day a line is crossed or time runs out. That close can be well past the line.
- **Exit plans:** the loss line comes from the analyst's bad case, or 25% below the entry if there is none. Graham sells at +50% or after two years, Lynch at the good case or after five, Buffett has no target or time limit. Outside ideas last 12 months unless you say otherwise. See `config/scorecard.ts`.
- **"Without loss lines"** is the same plan without the stop, to show whether stops help.
- **Past calls**, logged more than three days late, are scored apart. They only mean something if every call from the period is included.
- Results include dividends, but not taxes, trading costs or borrowing for shorts.

## How the numbers work

- **Thresholds** are all in `config/screens.ts`.
- **Statuses:** ✓ pass, ✗ fail, ? data missing (blocks a full pass), – doesn't apply (ignored).
- **Scores:** core tests count equally. A miss earns partial credit that reaches zero 50% from the threshold. Each bonus test passed adds 5. Only a full pass reaches 100.
- **Lynch's growth rate** is the lower of two five-year measures: three-year averages at each end, and the latest year against the best of the three earlier ones. A rebound from a bad year doesn't count as growth.
- **One-off profits:** a ⚠ means earnings per share and profit margin are both at least 1.5 times their best of the previous three years. It's a reason to look closer and doesn't change the score. Smaller one-offs, and ones that only affect cash flow, aren't caught.
- **Splits:** figures are stored as filed and adjusted when screening. Only splits after a figure's own filing date apply.
- **Annual data only:** P/E and balance sheet tests use the last 10-K, not the trailing twelve months.
- **Skipped:** banks, insurers, REITs and SPACs.
- **Not evaluated yet:** institutional ownership (L5) and insider buying (L6) have no data feed.
- **Net-nets** rarely appear, because the S&P 1500 and the $300M minimum exclude most of them.

## Tests

```bash
npm test            # offline
npm run test:live   # calls SEC and Tiingo
npm run typecheck
```
