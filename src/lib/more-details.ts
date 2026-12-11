// What a folded *More details* line says (#3017): the rarely used fields of an identification —
// certificate, format, faults, tags, value modifier — named by what they hold, so a value folded away
// is never hidden. Nothing set reads as null.

export interface MoreDetailsParts {
  /** The certificate's abbreviation, when one is chosen. */
  certificate?: string | null;
  /** The format's name, when one other than the single is chosen. */
  format?: string | null;
  faultCount?: number;
  /** The tags' names, in order. */
  tags?: readonly string[];
  /** The value modifier as it reads on its own line, when one is typed. */
  modifier?: string | null;
}

export function moreDetailsSummary(parts: MoreDetailsParts): string | null {
  const out: string[] = [];
  if (parts.certificate) out.push(`Cert. ${parts.certificate}`);
  if (parts.format) out.push(parts.format);
  const faults = parts.faultCount ?? 0;
  if (faults > 0) out.push(`${faults} ${faults === 1 ? "fault" : "faults"}`);
  if (parts.tags && parts.tags.length > 0) out.push(parts.tags.join(", "));
  if (parts.modifier) out.push(parts.modifier);
  return out.length > 0 ? out.join(" · ") : null;
}

