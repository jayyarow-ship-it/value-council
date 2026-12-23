import { addDays } from "../lib/dates.ts";

const DAYS = { hour: 0, day: 1, week: 7, month: 30, year: 365 };
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

/** What the search service says, which can be a date, "3 weeks ago" or nothing. */
function fromAge(age: string, asOf: string): string | null {
  const ago = /(\d+)\s+(hour|day|week|month|year)s?\s+ago/i.exec(age);
  if (ago) return addDays(asOf, -Number(ago[1]) * DAYS[ago[2]!.toLowerCase() as keyof typeof DAYS]);
  if (!/\b20\d\d\b/.test(age)) return null;
  const time = Date.parse(/\d:\d|T\d/.test(age) ? age : `${age} UTC`);
  return Number.isNaN(time) ? null : iso(time);
}

/** Many news sites put the date in the link: /2026/10/14/, 2026-10-13, /20261013x/ or /26/10/. */
function fromUrl(url: string): string | null {
  const path = url.replace(/^https?:\/\/[^/]+/i, "");
  const month = "(0[1-9]|1[0-2])";
  const full = new RegExp(`(?<!\\d)(20\\d\\d)([-/]?)${month}\\2(0[1-9]|[12]\\d|3[01])(?!\\d)`).exec(path);
  if (full) return `${full[1]}-${full[3]}-${full[4]}`;
  // With only a month, take its first day, so an article never looks newer than it might be.
  const partial = new RegExp(`/(?:20)?(\\d\\d)/${month}/`).exec(path);
  return partial ? `20${partial[1]}-${partial[2]}-01` : null;
}

/** The date of a search result, or null if there's no telling. A future date is a misread. */
export function newsDate(news: { url: string; page_age: string | null }, asOf: string): string | null {
  const plausible = (date: string | null) => (date && date <= addDays(asOf, 1) && iso(Date.parse(date)) === date ? date : null);
  return plausible(news.page_age && fromAge(news.page_age, asOf)) ?? plausible(fromUrl(news.url));
}
