import { parseArgs } from "node:util";
import { main, parseTickers, positive } from "./args.ts";
import { scorecardConfig as config } from "../../config/scorecard.ts";
import { requireScorecard, saveIdea, voidIdea } from "../db/ideas.ts";
import { connect } from "../db/repo.ts";
import { today } from "../lib/dates.ts";
import { requireEnv } from "../lib/env.ts";

const usage = `Say who, which stock and why, in your own words:
  npm run idea -- --source bulltard --ticker NVDA --why "Thinks the dip gets bought"
Optional: --stop 150 --target 250 --months 6 --date 2025-03-14 --short
To cancel a mistake: npm run idea -- --void 1a2b3c4d --why "typo"`;

main(async () => {
  const { values: v } = parseArgs({
    options: {
      source: { type: "string" }, ticker: { type: "string" }, why: { type: "string" }, stop: { type: "string" }, target: { type: "string" },
      months: { type: "string" }, date: { type: "string" }, short: { type: "boolean", default: false }, void: { type: "string" },
    },
  });
  const db = connect(requireEnv("SUPABASE_DB_URL"));
  try {
    if (!v.why?.trim()) throw new Error(usage);
    await requireScorecard(db);
    if (v.void) {
      if (!/^[0-9a-f-]{4,36}$/.test(v.void)) throw new Error("--void takes the idea's id from npm run scorecard");
      const gone = await voidIdea(db, v.void, v.why.trim());
      return console.log(`Cancelled ${gone.source}'s idea on ${gone.ticker}`);
    }
    const [ticker, ...more] = parseTickers(v.ticker) ?? [];
    const source = v.source?.trim().toLowerCase();
    if (!source || !ticker || more.length || !/^[A-Z][A-Z0-9-]{0,9}$/.test(ticker)) throw new Error(usage);
    if (["graham", "lynch", "buffett", "chair"].includes(source)) throw new Error(`${source} logs its own ideas. Use another name`);

    const opened = v.date ?? today();
    if (!/^\d{4}-\d\d-\d\d$/.test(opened) || Number.isNaN(Date.parse(opened)) || new Date(opened).toISOString().slice(0, 10) !== opened) throw new Error("--date must look like 2025-03-14");
    if (opened > today()) throw new Error("--date can't be in the future");
    const downside = v.stop ? positive("stop", v.stop) : null;
    const upside = v.target ? positive("target", v.target) : null;
    if (downside && upside && (v.short ? downside <= upside : downside >= upside)) {
      throw new Error(v.short ? "For a short, --stop must be above --target" : "--stop must be below --target. If this is a bet on a fall, add --short");
    }
    const months = v.months ? positive("months", v.months) : config.exits.outside.months;
    if (!Number.isInteger(months)) throw new Error("--months must be a whole number");

    const id = await saveIdea(db, {
      source, ticker, short: v.short, opened, thesis: v.why.trim(), wrong_if: null, downside, upside,
      stop_pct: config.defaultStop, gain_target: null, hold_months: months, memo_id: null, council_id: null,
    });
    console.log(`Logged ${id.slice(0, 8)}: ${source} on ${ticker}${v.short ? " (short)" : ""}, entering at the first close after ${opened}`);
    console.log(`Loss line: ${downside ? `$${downside.toFixed(2)}` : `the standard ${config.defaultStop * 100}%`}. Target: ${upside ? `$${upside.toFixed(2)}` : "none"}. Out after ${months} month${months === 1 ? "" : "s"} at the latest.`);
    console.log(`For a second opinion, about 70 cents: npm run analyze -- --ticker ${ticker}`);
  } finally {
    await db.end();
  }
});
