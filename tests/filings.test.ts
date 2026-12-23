import { describe, expect, it } from "vitest";
import { EdgarClient } from "../src/edgar/client.ts";
import { extractSections, htmlToText, type SectionId } from "../src/filings/sections.ts";

const prose = (topic: string) => Array.from({ length: 120 }, (_, i) => `<p>${topic} paragraph ${i} describes the ${topic} in plain words.</p>`).join("");
const p = (s: string) => `<p>${s}</p>`;
const BODY: [string, string, string][] = [
  ["1", "Business", "business"], ["1A", "Risk Factors", "risks"], ["1B", "Unresolved Staff Comments", "none"], ["2", "Properties", "stores"],
  ["7", "Management’s Discussion and Analysis of Financial Condition and Results of Operations", "results"],
  ["7A", "Quantitative and Qualitative Disclosures About Market Risk", "rates"], ["8", "Financial Statements and Supplementary Data", "accounts"],
];
type Heading = (id: string, title: string) => string;
const filing = (heading: Heading, toc: Heading = (id, t) => `<tr><td>Item ${id}.</td><td>${t}</td><td>12</td></tr>`, between = "") =>
  `<html><head><title>x</title></head><body><table>${BODY.map(([id, t]) => toc(id, t)).join("")}</table>${BODY.map(([id, t, topic]) => heading(id, t) + prose(topic) + between).join("")}</body></html>`;

/** Each section has its own text, start to finish, and nobody else's. */
function expectClean(html: string) {
  const s = extractSections(html);
  for (const [id, topic] of [["1", "business"], ["1A", "risks"], ["7", "results"]] as [SectionId, string][]) {
    expect(s[id], `Item ${id}`).toBeDefined();
    const topics = new Set([...s[id]!.matchAll(/(\w+) paragraph \d+/g)].map((m) => m[1]));
    expect(topics).toEqual(new Set([topic]));
    expect(s[id]!.match(/paragraph \d+/g)).toHaveLength(120);
  }
}

describe("extractSections", () => {
  it.each<[string, string]>([
    ["plain headings after a table of contents", filing((id, t) => p(`Item ${id}. ${t}`))],
    ["capitals and non-breaking spaces", filing((id, t) => p(`ITEM&nbsp;${id}.&#160;&#160;${t.toUpperCase()}`))],
    ["a heading laid out as a table", filing((id, t) => `<table><tr><td>Item ${id}.</td><td>${t}</td></tr></table>`)],
    ["the title on its own line", filing((id, t) => `<div>Item ${id}</div><div>${t}</div>`)],
    ["a word split across spans", filing((id, t) => p(`<span>I</span><span>tem ${id}</span><b>. ${t}</b>`))],
    ["dashes and part numbers", filing((id, t) => p(`Part ${id === "7" ? "II" : "I"}, Item ${id} — ${t}`))],
    ["brackets around the letter", filing((id, t) => p(`Item ${id.replace(/([A-C])/, "($1)")}: ${t}`))],
    ["no table of contents", filing((id, t) => p(`Item ${id}. ${t}`), () => "")],
    ["a combined heading", filing((id, t) => (id === "1" ? p("Items 1 and 2. Business and Properties") : p(`Item ${id}. ${t}`)))],
  ])("reads %s", (_, html) => expectClean(html));

  it("isn't cut short by page headers or by sentences that mention another item", () => {
    const heading: Heading = (id, t) => p(`Item ${id}. ${t}`);
    const mention = p("Item 8. Financial Statements and Supplementary Data of this report has more.") + p("Item 7A contains rates.") + p("See Item 8 for details.");
    const html = filing(heading).replace(/(results paragraph 60 .*?<\/p>)/, `$1${mention}${p("Item 7. Management's Discussion and Analysis (continued)")}`);
    expect(extractSections(html)["7"]!.match(/results paragraph/g)).toHaveLength(120);
  });

  it("leaves out a section that only points elsewhere, or that never ends", () => {
    const pointer = `${p("Item 7. Management's Discussion and Analysis")}${p("Incorporated by reference to Exhibit 13.")}${p("Item 8. Financial Statements")}${prose("accounts")}`;
    expect(extractSections(pointer)).toEqual({});
    expect(extractSections(p("Item 7. Management's Discussion and Analysis") + prose("results"))).toEqual({});
    expect(extractSections(prose("a company with no item headings"))).toEqual({});
  });
});

it("htmlToText keeps table rows on one line and drops hidden data", () => {
  const html = `<head><title>t</title></head><div style="display:none"><ix:header>secret</ix:header></div><style>x</style>
    <table><tr><td>Sales</td><td><ix:nonFraction>1,234</ix:nonFraction></td></tr></table><p>Net&nbsp;sales
    rose</p>`;
  expect(htmlToText(html)).toBe("Sales 1,234\nNet sales rose");
});

describe("latestAnnualReport", () => {
  const page = (forms: string[]) => ({
    form: forms, accessionNumber: forms.map((_, i) => `0000000001-26-00000${i}`), primaryDocument: forms.map((_, i) => `d${i}.htm`),
    filingDate: forms.map(() => "2026-02-01"), reportDate: forms.map(() => "2025-12-31"),
  });
  const client = (docs: Record<string, unknown>) =>
    new EdgarClient("test", (async (url: string) => new Response(JSON.stringify(docs[url.split("/").pop()!]))) as unknown as typeof fetch);

  it("skips amendments", async () => {
    const edgar = client({ "CIK0000000001.json": { filings: { recent: page(["8-K", "10-K/A", "10-K", "10-K"]), files: [] } } });
    expect(await edgar.latestAnnualReport(1)).toEqual({
      accession: "0000000001-26-000002", form: "10-K", filed: "2026-02-01", period_end: "2025-12-31",
      url: "https://www.sec.gov/Archives/edgar/data/1/000000000126000002/d2.htm",
    });
  });
  it("looks on older pages, and gives up cleanly", async () => {
    const recent = page(["8-K"]);
    const files = [{ name: "older.json" }];
    expect((await client({ "CIK0000000001.json": { filings: { recent, files } }, "older.json": page(["4", "10-K"]) }).latestAnnualReport(1))?.accession).toBe("0000000001-26-000001");
    expect(await client({ "CIK0000000001.json": { filings: { recent, files: [] } } }).latestAnnualReport(1)).toBeNull();
  });
});
