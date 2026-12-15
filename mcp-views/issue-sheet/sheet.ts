// The issue sheet's reading of its answer, and the message *Ask Claude to fix* sends (#3239). No DOM
// and no library here, so `pnpm test:unit` holds it.

import type {
  IssueSheet,
  IssueSheetChecklist,
  IssueSheetGaps,
  IssueSheetStamp,
} from "../../src/lib/agent-api/issue-sheet";

export type { IssueSheet, IssueSheetChecklist, IssueSheetGaps, IssueSheetStamp };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * The sheet in a tool's answer, or null when the answer is not one — a refusal, or a host that handed
 * the view something else. Only the shape is checked: the answer is this server's own.
 */
export function readSheet(data: Readonly<Record<string, unknown>>): IssueSheet | null {
  if (typeof data.issueId !== "string" || !Array.isArray(data.stamps) || !isRecord(data.gaps)) return null;
  const gaps = data.gaps;
  return {
    ...(data as unknown as IssueSheet),
    catalogRanges: list(data.catalogRanges) as string[],
    conditions: list(data.conditions) as IssueSheet["conditions"],
    checklists: list(data.checklists) as IssueSheetChecklist[],
    gaps: {
      pictures: list(gaps.pictures) as IssueSheetGaps["pictures"],
      prices: list(gaps.prices) as IssueSheetGaps["prices"],
      translations: list(gaps.translations) as IssueSheetGaps["translations"],
    },
  };
}

/** The issue's name as the sheet says it: its name, else its year, else its number. */
export function issueTitle(sheet: IssueSheet): string {
  return sheet.name ?? (sheet.year !== undefined ? `Issue of ${sheet.year}` : `Issue ${sheet.issueNo}`);
}

/** The languages' names, where the browser knows them: `de` → `German`. */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** One group of the *To fix* panel: what is missing, and what it is missing on. */
export interface GapGroup {
  readonly key: string;
  readonly title: string;
  /** The stamps (or the issue, a checklist) it names. */
  readonly items: readonly string[];
}

/**
 * The gaps grouped as the panel lists them and the message names them: pictures, then the prices
 * per condition, then the names per language.
 */
export function gapGroups(sheet: IssueSheet): GapGroup[] {
  const groups: GapGroup[] = [];
  if (sheet.gaps.pictures.length > 0) {
    groups.push({ key: "pictures", title: "No picture", items: sheet.gaps.pictures.map((gap) => gap.label) });
  }
  const conditions = [...new Set(sheet.gaps.prices.flatMap((gap) => gap.conditions))];
  // The columns' order, which is the collection's.
  const order = new Map(sheet.conditions.map((condition, i) => [condition.name, i]));
  conditions.sort((a, b) => (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER));
  for (const condition of conditions) {
    const short = sheet.conditions.find((entry) => entry.name === condition)?.abbreviation ?? condition;
    groups.push({
      key: `price:${condition}`,
      title: `No price${sheet.edition ? `, ${sheet.edition.name}` : ""} ${short}`,
      items: sheet.gaps.prices.filter((gap) => gap.conditions.includes(condition)).map((gap) => gap.label),
    });
  }
  const languages = [...new Set(sheet.gaps.translations.map((gap) => gap.language))];
  for (const language of languages) {
    groups.push({
      key: `name:${language}`,
      title: `No ${languageName(language)} name`,
      items: sheet.gaps.translations.filter((gap) => gap.language === language).map((gap) => gap.label),
    });
  }
  return groups;
}

/** The chips on the inline card: one count per kind of gap. */
export function gapChips(sheet: IssueSheet): string[] {
  const chips: string[] = [];
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (sheet.gaps.pictures.length > 0) {
    chips.push(`${plural(sheet.gaps.pictures.length, "stamp", "stamps")} without a picture`);
  }
  const cells = sheet.gaps.prices.reduce((sum, gap) => sum + gap.conditions.length, 0);
  if (cells > 0) chips.push(`${plural(cells, "price", "prices")} missing`);
  for (const language of [...new Set(sheet.gaps.translations.map((gap) => gap.language))]) {
    const n = sheet.gaps.translations.filter((gap) => gap.language === language).length;
    chips.push(`${plural(n, `${languageName(language)} name`, `${languageName(language)} names`)} missing`);
  }
  return chips;
}

/** How many gaps there are to fix — what *Ask Claude to fix all* counts. */
export function gapTotal(sheet: IssueSheet): number {
  return gapGroups(sheet).reduce((sum, group) => sum + group.items.length, 0);
}

/**
 * The message *Ask Claude to fix* puts in the conversation: the issue by name and id, and each gap
 * with what the assistant needs to fix it — the edition and the conditions of a missing price, the
 * `set_translations` key of a missing name. The view writes nothing; the assistant fixes the gaps with
 * the tools it already has, and is told that pictures are added in the app.
 */
export function fixMessage(sheet: IssueSheet): string {
  const lines = [`Please fix the gaps in the issue "${issueTitle(sheet)}" (issue_id ${sheet.issueId}) that the issue sheet shows:`];
  if (sheet.gaps.prices.length > 0) {
    lines.push(
      `- Catalogue prices not entered${sheet.edition ? ` in ${sheet.edition.name}` : ""} (single, no certificate): ` +
        sheet.gaps.prices.map((gap) => `${gap.label} (${gap.conditions.join(", ")})`).join("; ") +
        "."
    );
  }
  for (const language of [...new Set(sheet.gaps.translations.map((gap) => gap.language))]) {
    const gaps = sheet.gaps.translations.filter((gap) => gap.language === language);
    lines.push(
      `- No ${languageName(language)} (${language}) name: ` +
        gaps.map((gap) => `${gap.label} "${gap.text}" [${gap.key}]`).join("; ") +
        "."
    );
  }
  if (sheet.gaps.pictures.length > 0) {
    lines.push(
      `- No picture: ${sheet.gaps.pictures.map((gap) => gap.label).join(", ")}. Pictures are added in Stamporama, not by you: just tell me which ones still need one.`
    );
  }
  lines.push("Ask me before you guess at a price or a translation you are not sure of, then show the sheet again.");
  return lines.join("\n");
}

/** A price cell as the table shows it: the figure, `—` or `?` for a mark, empty when there is none. */
export function priceText(stamp: IssueSheetStamp, condition: string): string {
  const price = stamp.prices.find((entry) => entry.condition === condition);
  if (!price) return "";
  if (price.mark === "nonexistent") return "—";
  if (price.mark === "undeterminable") return "?";
  return price.amount ?? "";
}

/** What the *You hold* cell says: `** ×1`, `** ×1 · * ×2`, `+1 arriving`, or nothing. */
export function heldText(stamp: IssueSheetStamp): string {
  const parts = stamp.heldConditions.map((entry) => `${entry.condition} ×${entry.count}`);
  if (stamp.arriving !== undefined && stamp.arriving > 0) parts.push(`${stamp.arriving} arriving`);
  return parts.join(" · ");
}

/** The stamps a checklist still misses, by id: the *missing* mark under *You hold*. */
export function checklistMissing(sheet: IssueSheet): Set<string> {
  return new Set(sheet.checklists.flatMap((checklist) => checklist.missing.map((stamp) => stamp.stampId)));
}
