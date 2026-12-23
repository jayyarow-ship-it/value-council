# Value Council

Screens US stocks the way Graham, Lynch and Buffett would. It generates ideas and never places trades. See [ROADMAP.md](ROADMAP.md); this is Phase 1, data and screens.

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

## How the numbers work

- **Thresholds** are all in `config/screens.ts`.
- **Statuses:** ✓ pass, ✗ fail, ? data missing (blocks a full pass), – doesn't apply (ignored).
- **Scores:** core tests count equally. A miss earns partial credit that reaches zero 50% from the threshold. Each bonus test passed adds 5. Only a full pass reaches 100.
- **Lynch's growth rate** is the lower of two five-year measures: three-year averages at each end, and the latest year against the best of the three earlier ones. A rebound from a bad year doesn't count as growth.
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
