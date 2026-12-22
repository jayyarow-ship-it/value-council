/** Companies whose balance sheets break these ratios. Returns why, or null to screen it. */
export function skipReason(sic: number | null, industry: string | null): string | null {
  if (sic === 6770) return "spac";
  if (sic === 6798 || /\bREITs?\b/.test(industry ?? "")) return "reit";
  if (sic !== null && sic >= 6300 && sic <= 6399) return "insurer";
  if (/insurance(?! brokers)|reinsurance/i.test(industry ?? "")) return "insurer";
  if (sic !== null && sic >= 6000 && sic <= 6299) return "bank or financial";
  if (/\bbanks?\b|consumer finance|mortgage finance/i.test(industry ?? "")) return "bank or financial";
  return null;
}
