import { load } from "cheerio/slim";
import type { AnyNode } from "domhandler";

export const SECTIONS = { "1": "Business", "1A": "Risk Factors", "7": "Management's Discussion and Analysis" } as const;
export type SectionId = keyof typeof SECTIONS;
/** In filing order. Object.keys would put 7 before 1A. */
export const SECTION_IDS: SectionId[] = ["1", "1A", "7"];
export type Sections = Partial<Record<SectionId, string>>;

const SKIP = new Set(["script", "style", "head", "title", "ix:header"]);
const BLOCK = new Set(["p", "div", "tr", "table", "li", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "br", "hr", "body", "section"]);

/** Plain text with one line per paragraph or table row. Hidden XBRL data is dropped. */
export function htmlToText(html: string): string {
  const out: string[] = [];
  const walk = (node: AnyNode) => {
    if (node.type === "text") {
      out.push(node.data.replace(/\s+/g, " "));
      return;
    }
    if (!("children" in node)) return;
    const tag = "name" in node ? node.name.toLowerCase() : "";
    if (SKIP.has(tag) || ("attribs" in node && /display:\s*none/i.test(node.attribs.style ?? ""))) return;
    if (BLOCK.has(tag)) out.push("\n");
    for (const child of node.children) walk(child);
    if (BLOCK.has(tag)) out.push("\n");
    else if (tag === "td" || tag === "th") out.push(" ");
  };
  walk(load(html).root()[0]!);
  return out.join("")
    .replace(/[\u200b\u00ad\ufeff]/g, "")
    .split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

/** Every item of a 10-K in order, with the words its heading starts with. */
const ITEMS: [string, RegExp][] = [
  ["1", /^(description of )?(the |our )?business/], ["1A", /^risk factors/], ["1B", /^unresolved/], ["1C", /^cybersecurity/],
  ["2", /^(description of )?propert/], ["3", /^legal/], ["4", /^(mine safety|submission|\[?\(?reserved|removed)/],
  ["5", /^market for/], ["6", /^(selected|\[?\(?reserved|removed)/],
  ["7", /^management.?s discussion/], ["7A", /^quantitative/], ["8", /^(consolidated )?financial statements/],
  ["9", /^changes in/], ["9A", /^controls/], ["9B", /^other information/], ["10", /^directors/], ["15", /^exhibit/],
];
const ORDER = new Map(ITEMS.map(([id], i) => [id, i]));
const TITLES = new Map(ITEMS);

/** Shorter than this and the "section" is a pointer to somewhere else. */
const MIN_CHARS: Record<SectionId, number> = { "1": 2000, "1A": 1000, "7": 4000 };

interface Heading { order: number; line: number }

function findHeadings(lines: string[]): Heading[] {
  const headings: Heading[] = [];
  lines.forEach((line, i) => {
    if (line.length > 200) return;
    const m = /^(?:part\s+[iv]+\s*[.,:\-–—]*\s*)?items?\s*(\d{1,2})\s*\(?([a-c])?\)?(?![a-z0-9])\s*(?:(?:and|&)\s*(?:item\s*)?\d+[a-c]?)?[\s.:\-–—|]*(.*)$/i.exec(line);
    if (!m) return;
    const id = m[1]! + (m[2] ?? "").toUpperCase();
    const order = ORDER.get(id);
    if (order === undefined) return;
    // The title is sometimes on the next line.
    const title = (m[3] || lines[i + 1] || "").toLowerCase().replace(/^["“'‘]/, "");
    // A long line that carries on past the title is a sentence mentioning the item.
    if (!TITLES.get(id)!.test(title) || /["”]?\s+(of|in|to|for|and|above|below) (this|our|the) (annual|report|form|10-k)/.test(title)) return;
    headings.push({ order, line: i });
  });
  return headings;
}

/**
 * Finds the three sections the analysts read. The same heading usually appears
 * in the table of contents and in running page headers, so each candidate runs
 * to the next later item and the longest wins. A section that can't be found is
 * left out rather than guessed.
 */
export function extractSections(html: string): Sections {
  const lines = htmlToText(html).split("\n");
  const headings = findHeadings(lines);
  const sections: Sections = {};
  for (const id of SECTION_IDS) {
    const order = ORDER.get(id)!;
    let best = "";
    for (const start of headings.filter((h) => h.order === order)) {
      const end = headings.find((h) => h.line > start.line && h.order > order);
      if (!end) continue; // no end in sight, so there's no telling what this would swallow
      const text = lines.slice(start.line, end.line).join("\n");
      if (text.length > best.length) best = text;
    }
    if (best.length >= MIN_CHARS[id]) sections[id] = best;
  }
  return sections;
}
