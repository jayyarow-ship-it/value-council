import { scorecardConfig as config } from "../../config/scorecard.ts";
import { evaluate, type Idea, type Scored, type TrackedPrice } from "../ideas/evaluate.ts";
import type { NewIdea } from "../ideas/plan.ts";
import { addDays, daysBetween } from "../lib/dates.ts";
import type { PriceProvider } from "../prices/provider.ts";
import { QuotaExceededError } from "../prices/provider.ts";
import type { Db } from "./repo.ts";

/** Throws before any money is spent if the database is a version behind. */
export async function requireScorecard(db: Db) {
  const { rows: [table] } = await db.query<{ found: string | null }>("select to_regclass('ideas')::text as found");
  if (!table!.found) throw new Error("The database needs an update first. Run: set -a; source .env; set +a; npm run db:push");
}

export async function saveIdea(db: Db, idea: NewIdea): Promise<string> {
  const columns = ["source", "ticker", "short", "opened", "thesis", "wrong_if", "downside", "upside", "stop_pct", "gain_target", "hold_months", "memo_id", "council_id"];
  const { rows } = await db.query<{ idea_id: string }>(
    `insert into ideas (${columns.join(", ")}) select ${columns.join(", ")} from jsonb_populate_record(null::ideas, $1::jsonb) returning idea_id`,
    [JSON.stringify(idea)]);
  return rows[0]!.idea_id;
}

/** Every idea that hasn't been cancelled. */
export async function listIdeas(db: Db): Promise<Idea[]> {
  const { rows } = await db.query<Idea>(
    `select idea_id, created_at::date::text as created, source, ticker, short, opened::text as opened, thesis, wrong_if,
            downside, upside, stop_pct, gain_target, hold_months, memo_id, council_id
     from ideas where idea_id not in (select idea_id from idea_voids) order by ideas.opened, ideas.created_at, ideas.ticker`);
  return rows;
}

export async function voidIdea(db: Db, prefix: string, reason: string): Promise<Idea> {
  const found = (await listIdeas(db)).filter((i) => i.idea_id.startsWith(prefix));
  if (found.length !== 1) throw new Error(found.length ? `More than one idea starts with ${prefix}` : `No idea starts with ${prefix}`);
  await db.query("insert into idea_voids (idea_id, reason) values ($1, $2)", [found[0]!.idea_id, reason]);
  return found[0]!;
}

export async function trackedPrices(db: Db, ticker: string): Promise<TrackedPrice[]> {
  const { rows } = await db.query<TrackedPrice>(
    "select date::text as date, close, adj_close, split from tracked_prices where ticker = $1 order by tracked_prices.date", [ticker]);
  return rows;
}

export async function scoreIdeas(db: Db, asOf: string): Promise<Scored[]> {
  const ideas = await listIdeas(db);
  const prices = new Map<string, TrackedPrice[]>();
  for (const ticker of new Set([config.benchmark, ...ideas.map((i) => i.ticker)])) prices.set(ticker, await trackedPrices(db, ticker));
  return ideas.map((idea) => ({ idea, score: evaluate(idea, prices.get(idea.ticker)!, prices.get(config.benchmark)!, config, asOf) }));
}

/**
 * Downloads prices from each stock's first idea onwards. The whole stretch is
 * replaced each time, because every new dividend changes the older adjusted
 * closes. Ideas that are closed and past the last horizon need nothing more.
 */
export async function updateTracked(db: Db, provider: PriceProvider, asOf: string, log: (line: string) => void) {
  const scored = await scoreIdeas(db, asOf);
  if (!scored.length) return;
  const finished = ({ score }: Scored) => score.status === "closed" && score.withoutStop!.reason !== null && score.horizons.length === config.horizons.length;
  const from = new Map<string, string>([[config.benchmark, asOf]]);
  for (const { idea } of scored) from.set(config.benchmark, [from.get(config.benchmark)!, idea.opened].sort()[0]!);
  for (const s of scored) {
    if (scored.every((o) => o.idea.ticker !== s.idea.ticker || finished(o))) continue;
    from.set(s.idea.ticker, [from.get(s.idea.ticker) ?? asOf, s.idea.opened].sort()[0]!);
  }
  for (const [ticker, start] of from) {
    try {
      const { closes, splits, adjusted } = await provider.history(ticker, addDays(start, -7));
      const split = new Map(splits.map((s) => [s.date, s.factor]));
      const rows = closes.map((c, i) => ({ ticker, ...c, adj_close: adjusted[i], split: split.get(c.date) ?? 1 }));
      await db.query(
        `insert into tracked_prices (ticker, date, close, adj_close, split)
         select ticker, date, close, adj_close, split from jsonb_populate_recordset(null::tracked_prices, $1::jsonb)
         on conflict (ticker, date) do update set close = excluded.close, adj_close = excluded.adj_close, split = excluded.split`,
        [JSON.stringify(rows)]);
    } catch (error) {
      log(`${ticker}: no new prices, ${(error as Error).message}`);
      if (error instanceof QuotaExceededError) return log("Tiingo's limit is used up, so the rest waits. Ideas stay logged and are scored once it resets");
    }
  }
}

/** Skips a memo that already has its idea, and a stock the source already holds. */
export async function openIdeas(db: Db, wanted: NewIdea[], asOf: string): Promise<{ id: string; idea: NewIdea }[]> {
  const scored = await scoreIdeas(db, asOf);
  const { rows } = await db.query<{ memo_id: string }>("select memo_id from ideas where memo_id is not null"); // cancelled ones count
  const used = new Set(rows.map((r) => r.memo_id));
  const opened = [];
  for (const idea of wanted) {
    if (idea.memo_id && used.has(idea.memo_id)) continue;
    if (scored.some((s) => s.idea.source === idea.source && s.idea.ticker === idea.ticker && s.score.status !== "closed")) continue;
    opened.push({ id: await saveIdea(db, idea), idea });
  }
  return opened;
}

/** True the first time a message with this key is recorded. */
export async function recordAlert(db: Db, key: string, message: string): Promise<boolean> {
  const { rows } = await db.query("insert into alerts (key, message) values ($1, $2) on conflict do nothing returning key", [key, message]);
  return rows.length > 0;
}

const EXIT = { downside: "crossed its loss line", upside: "reached its target", time: "reached the end of its holding period" };
/** Exits since the idea was logged. Past calls that ended before that are history, not news. */
export const exitAlerts = (scored: Scored[]) =>
  scored.flatMap(({ idea, score }) =>
    score.planned?.reason && daysBetween(idea.created, score.planned.date) >= 0
      ? [{ key: `${idea.idea_id}:${score.planned.reason}`, message: `${idea.ticker} ${EXIT[score.planned.reason]} for ${idea.source}, at $${score.planned.price.toFixed(2)} on ${score.planned.date}` }]
      : []);
