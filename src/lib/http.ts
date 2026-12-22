export class HttpError extends Error {
  constructor(readonly status: number, url: string, body: string) {
    super(`HTTP ${status} from ${new URL(url).host}${new URL(url).pathname}: ${body.replace(/<style[\s\S]*?<\/style>|<[^>]*>|\s+/g, " ").replace(/ +/g, " ").trim().slice(0, 200)}`);
  }
}

export interface HttpOptions {
  headers?: Record<string, string>;
  /** Minimum time between request starts. */
  minIntervalMs?: number;
  /** Statuses worth retrying. 429 is excluded by callers whose quota is hourly. */
  retryOn?: number[];
  retries?: number;
  backoffMs?: number;
  fetchFn?: typeof fetch;
}

/** A text fetcher that spaces out requests and retries temporary failures. */
export function createHttp(options: HttpOptions = {}) {
  const { headers, minIntervalMs = 0, retryOn = [429, 500, 502, 503, 504], retries = 3, backoffMs = 1000 } = options;
  const fetchFn = options.fetchFn ?? fetch;
  let nextSlot = 0;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  return async function get(url: string): Promise<string> {
    for (let attempt = 0; ; attempt++) {
      const now = Date.now();
      const slot = Math.max(now, nextSlot);
      nextSlot = slot + minIntervalMs;
      if (slot > now) await sleep(slot - now);

      let failure: Error;
      try {
        const res = await fetchFn(url, { headers, signal: AbortSignal.timeout(60_000) });
        const body = await res.text();
        if (res.ok) return body;
        failure = new HttpError(res.status, url, body);
        if (!retryOn.includes(res.status)) throw failure;
      } catch (error) {
        if (error instanceof HttpError && !retryOn.includes(error.status)) throw error;
        failure = error as Error;
      }
      if (attempt >= retries) throw failure;
      await sleep(backoffMs * 2 ** attempt);
    }
  };
}
export type HttpGet = ReturnType<typeof createHttp>;
