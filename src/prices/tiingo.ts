import { requireEnv } from "../lib/env.ts";
import { createHttp, HttpError, type HttpGet } from "../lib/http.ts";
import { QuotaExceededError, UnknownTickerError, type PriceHistory, type PriceProvider } from "./provider.ts";

/**
 * Snaps a feed's split factor to a simple ratio (7.000007 -> 7). Returns null for
 * anything else: spin-offs show up as odd factors, and they don't change share counts.
 */
export function cleanSplitFactor(raw: number): number | null {
  if (!(raw > 0)) return null;
  const inverted = raw < 1;
  const ratio = inverted ? 1 / raw : raw;
  if (ratio < 1.15) return null;
  for (let q = 1; q <= 5; q++) {
    const p = Math.round(ratio * q);
    if (Math.abs(ratio - p / q) / ratio < 0.0005) return inverted ? q / p : p / q;
  }
  return null;
}

export function parseTiingoCsv(csv: string): PriceHistory {
  // Tiingo reports an exhausted plan limit as JSON with a 200 status.
  if (/run over your|limits increased/i.test(csv.slice(0, 500))) throw new QuotaExceededError(csv.trim().slice(0, 200));
  const [header = "", ...lines] = csv.trim().split(/\r?\n/);
  const columns = header.split(",");
  const at = (name: string) => {
    const i = columns.indexOf(name);
    if (i < 0) throw new Error(`Tiingo response has no ${name} column: ${csv.slice(0, 200)}`);
    return i;
  };
  const [date, close, adjusted, split] = [at("date"), at("close"), at("adjClose"), at("splitFactor")];
  const history: PriceHistory = { closes: [], splits: [], adjusted: [] };
  for (const line of lines) {
    const cells = line.split(",");
    const day = cells[date]!.slice(0, 10);
    if (Number(cells[close]) > 0) {
      history.closes.push({ date: day, close: Number(cells[close]) });
      history.adjusted.push(Number(cells[adjusted]));
    }
    const factor = cleanSplitFactor(Number(cells[split]));
    if (factor !== null) history.splits.push({ date: day, factor });
  }
  return history;
}

export class TiingoProvider implements PriceProvider {
  private readonly get: HttpGet;
  constructor(apiKey: string, requestsPerHour: number, fetchFn?: typeof fetch) {
    this.get = createHttp({
      headers: { Authorization: `Token ${apiKey}` },
      minIntervalMs: Math.ceil(3_600_000 / requestsPerHour),
      retryOn: [500, 502, 503, 504], // the quota is hourly, so retrying a 429 is pointless
      fetchFn,
    });
  }

  async history(ticker: string, from: string): Promise<PriceHistory> {
    const query = new URLSearchParams({ startDate: from, format: "csv", columns: "date,close,adjClose,splitFactor" });
    try {
      return parseTiingoCsv(await this.get(`https://api.tiingo.com/tiingo/daily/${encodeURIComponent(ticker)}/prices?${query}`));
    } catch (error) {
      if (error instanceof HttpError && error.status === 429) throw new QuotaExceededError(error.message);
      if (error instanceof HttpError && error.status === 404) throw new UnknownTickerError(ticker);
      throw error;
    }
  }
}

/** For a handful of stocks: one a second, rather than spreading the hourly allowance over the hour. */
export const quickTiingo = () => new TiingoProvider(requireEnv("TIINGO_API_KEY"), 3600);
