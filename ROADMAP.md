# ROADMAP — Value Council

An agent pipeline that screens US stocks the way Ben Graham, Peter Lynch and Warren Buffett would, has an AI "analyst" for each one write up the survivors, and hands Jay a short daily or weekly shortlist. It is an idea generator, not a trading system: it never places trades.

---

## 1. How it works

```
[Nightly cron on local machine]
        │
        ▼
1. DATA      SEC EDGAR (10 yrs of fundamentals) + daily prices  →  Supabase
        │
        ▼
2. SCREEN    Deterministic code. Three rule sets → ~10–30 candidates
        │
        ▼
3. ANALYSTS  Claude Agent SDK. One agent per investor reads the 10-K,
             recent news and the numbers, then writes a memo + verdict
        │
        ▼
4. COUNCIL   A chair agent compares the three verdicts → ranked shortlist
        │
        ▼
5. OUTPUT    Email digest + Next.js dashboard + paper-portfolio tracking
```

Principle: **code does the math, the model does the judgment.** The model never computes ratios. It gets them precomputed and checked.

Runs locally: a Node/TS process on Jay's machine, started by cron or launchd. Model calls go to the Anthropic API, or to Bedrock or Vertex if that's ever required.

---

## 2. Data

| Need | Source | Notes |
|---|---|---|
| 10-yr financials (revenue, EPS, equity, debt, current assets/liabilities, dividends, shares, cash flow) | SEC EDGAR XBRL `companyfacts` API | Free, no key. Needs a User-Agent header with an email. Normalize the XBRL tags. |
| Daily price, market cap | Alpha Vantage (key already in hand) or another price feed | Alpha Vantage's free tier is rate-limited, so batch overnight or upgrade |
| 10-K text (business, risks, MD&A) | EDGAR full-text filings | Analysts read Item 1, 1A and 7 only |
| Insider buying | EDGAR Form 4 or Alpha Vantage `INSIDER_TRANSACTIONS` | Lynch signal |
| Institutional ownership | Alpha Vantage `INSTITUTIONAL_HOLDINGS` / 13F | Lynch likes it low |
| News | Web search via the agent | Last 90 days only |

**Universe:** US common stocks, market cap ≥ $300M (Graham's size test pushes this higher). Exclude ADRs, SPACs and funds. Banks, insurers and REITs get flagged and skipped in v1, because their balance sheets break these ratios.

### Supabase tables
- `companies` (ticker, cik, name, sector, industry)
- `fundamentals_annual` (cik, fiscal_year, revenue, net_income, eps_diluted, dividends_per_share, total_equity, lt_debt, current_assets, current_liabilities, cfo, capex, shares_out, …)
- `prices_daily` (ticker, date, close, market_cap)
- `screen_results` (run_id, ticker, screen, passed, score, metrics_json)
- `memos` (run_id, ticker, analyst, verdict, conviction, memo_md)
- `shortlist` (run_id, ticker, rank, council_summary)
- `paper_positions` (ticker, added_on, price_at_add, analyst_votes)

---

## 3. Screens (code only, no LLM)

Each screen returns pass/fail plus a 0–100 score, so near-misses can be shown. Every threshold lives in a config file so it can be tuned.

### 3a. Graham — "Defensive Investor" (*The Intelligent Investor*, ch. 14)
| # | Test | Rule |
|---|---|---|
| G1 | Adequate size | Revenue ≥ $2B (Graham's 1970s $100M adjusted for inflation; configurable) |
| G2 | Strong finances | Current ratio ≥ 2.0 AND long-term debt ≤ net current assets |
| G3 | Earnings stability | Positive EPS in each of the last 10 years |
| G4 | Dividend record | Dividends paid every year for 20 yrs (relax to 10 if data is short) |
| G5 | Earnings growth | 3-yr avg EPS now ≥ 1.33 × 3-yr avg EPS ten years ago |
| G6 | Moderate P/E | Price ÷ 3-yr avg EPS ≤ 15 |
| G7 | Moderate P/B | P/B ≤ 1.5, **or** P/E × P/B ≤ 22.5 (the Graham Number test) |

**Graham side screen, "Net-Nets":** market cap < ⅔ × (current assets − total liabilities). These are rare, usually tiny and often junk, so show them separately.

### 3b. Lynch — *One Up on Wall Street*
| # | Test | Rule |
|---|---|---|
| L1 | Growth at a fair price | PEG = P/E ÷ 5-yr EPS growth % ≤ 1.0 (great ≤ 0.5) |
| L2 | Dividend-adjusted | (EPS growth % + dividend yield %) ÷ P/E ≥ 1.5 (Lynch: 2+ is great) |
| L3 | Healthy balance sheet | Debt/equity ≤ 0.5, or net cash |
| L4 | Inventory discipline | Inventory growth ≤ sales growth (skip if no inventory) |
| L5 | Under-owned (bonus) | Institutional ownership < 50% |
| L6 | Insiders buying (bonus) | Net insider purchases in the last 6 months |
| L7 | Shrinking share count (bonus) | Shares outstanding down over 3 yrs |

Code also tags each stock with Lynch's six categories, using growth and volatility as rough heuristics: **slow grower, stalwart, fast grower, cyclical, turnaround, asset play.** The Lynch analyst checks the tag.

### 3c. Buffett — shareholder letters
| # | Test | Rule |
|---|---|---|
| B1 | Consistent high returns | ROE ≥ 15% in at least 8 of the last 10 yrs |
| B2 | Not juiced by leverage | Debt/equity ≤ 0.5 (or LT debt ≤ 3–4× net income) |
| B3 | Pricing power | Gross margin ≥ 40% and stable (std dev < 5 pts) |
| B4 | Owner earnings | Owner earnings (CFO − maintenance capex ≈ total capex) positive and growing |
| B5 | Retained-earnings test | Market cap gain over 10 yrs ≥ cumulative retained earnings ($1 retained → ≥ $1 of value) |
| B6 | Margin of safety | Price ≤ 80% of a simple intrinsic value: owner earnings, 10-yr DCF, conservative growth (capped at 10%), 10% discount rate |

Moat, management quality and "can I understand it" can't be screened in code, so the Buffett analyst judges those.

### Funnel
- A stock reaches the analysts if it passes **any one** full screen, or scores ≥ 85 on any one.
- Cap at about 30 per run to control cost, ranked by best score.

---

## 4. Analyst agents (Claude Agent SDK)

Three agents. Each gets the ticker, the precomputed metrics table, its screen results and tools for reading filings and searching news.

**Shared rules for all analysts**
- Use only the numbers provided, plus what you read in the filing. Don't make up figures.
- Cite the 10-K section or news link for every claim.
- Write in that investor's reasoning style, using their published principles, not an impression of their voice.
- Output strict JSON: `{ verdict: "BUY_ZONE" | "WATCH" | "PASS", conviction: 1–5, thesis, key_risks[], what_would_change_my_mind, memo_md }`

**Graham analyst.** Margin of safety above all. Checks whether the asset values are real: goodwill, receivables quality, off-balance-sheet liabilities. Distrusts stories.

**Lynch analyst.** Can the story be told in two minutes? Confirms the category, then applies that category's checklist: fast growers have room to expand, turnarounds can survive, and so on. Looks for boring, overlooked and niche businesses. Flags "the next X" hype.

**Buffett analyst.** Is the business understandable? Is the moat durable, and what kind (brand, switching costs, network, cost advantage)? Is management honest and good at allocating capital, judged from the letters and buyback history? Would he hold it for 10 years if the market closed?

**Model choice:** a mid-tier model for analysts and the top model for the chair. Estimate cost per run before turning on daily runs.

---

## 5. Council (chair agent)

- Reads all three memos for each ticker.
- Ranks by agreement: 3/3 BUY_ZONE > 2/3 > the rest.
- Highlights **disagreements**, such as Graham calling something cheap junk while Lynch calls it a turnaround. Those are often the most interesting.
- Writes the digest: top 5, one paragraph each, links to the full memos.

---

## 6. Output

1. **Email digest** (Resend or similar), weekly at first, daily once it's tuned.
2. **Next.js dashboard** on Vercel or local, reading from Supabase:
   - Shortlist with votes from all three analysts
   - Per-ticker page: metrics, screen pass/fail grid, full memos
   - "Near misses" tab
   - Paper portfolio vs. S&P 500
3. **Paper portfolio.** Every 3/3 pick is recorded at that day's price. This is the only honest scorecard (see §7).

---

## 7. Evaluation (read this before trusting it)

- **Don't backtest the LLM step.** The model already knows how past years turned out, so any past test of its judgment is contaminated.
- **The code screens can be backtested**, as long as each year uses only data available at the time (filing dates, not fiscal year-end).
- **Real test:** run forward on paper for 6–12 months. Track hit rate and returns vs. SPY for each analyst and for the council.
- Log every verdict with a timestamp so results can't be quietly revised later.

---

## 8. Build phases

**Phase 1 — Data + screens (weekend 1)**
- [ ] EDGAR companyfacts loader → `fundamentals_annual` (start with the S&P 1500) — *built; full load still to run*
- [x] Price loader (Tiingo)
- [x] Graham, Lynch and Buffett screens as pure functions + unit tests on 5 known names (e.g., KO, AAPL, a known net-net)
- [x] CLI: `npm run screen` → table of passes and scores

**Phase 2 — Analysts (weekend 2)**
- [x] 10-K section fetcher (Items 1, 1A, 7)
- [x] Three analysts, JSON output, checked citations (direct Claude API calls instead of the Agent SDK: they only need web search)
- [x] Run by hand on the top 10, then read the memos and tune the prompts

**Phase 3 — Council + digest**
- [x] Chair agent and ranking (`npm run council`)
- [ ] Digest email
- [x] launchd jobs and run logs: daily check, weekly brief (`npm run schedule`)

**Phase 4 — Dashboard + paper portfolio**
- [x] Paper-tracking of every idea with an exit plan, including outside sources
- [ ] Next.js pages
- [x] Scorecard against SPY (`npm run scorecard`)

**Later ideas**
- Add more investors (Greenblatt's Magic Formula is easy to code; Munger, Klarman)
- Small-cap universe
- Alert when a held position starts failing its original screen

---

## 9. Guardrails

- Read-only. No brokerage connection and no order placement, ever.
- Every memo carries a footer: *idea generation, not investment advice.*
- Personal accounts and devices only. Nothing touches work systems.
