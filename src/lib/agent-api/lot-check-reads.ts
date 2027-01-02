// The pure half of the assistant's tools about a lot somebody offers (#3815; ADR-0089 §18): how a stamp seen
// on a picture is written, how a stamp of a stored check is corrected, and what both answer with.

import type { LotAnswer, LotEntryAnswer, LotPriceAnswer, LotStampLabel } from "../ai-suggestions/lot-check-assess";
import type { Postmark, ValueRange } from "../ai-suggestions/lot-check-verdict";
import { colnectSearchUrl, colnectStampUrl } from "../colnect-link";
import { roundAmount } from "../decimal-input";
import { splitPairs } from "./auction-review-reads";
import { compact } from "./collection-reads";
import { invalidRequest } from "./errors";

/** The most stamps one judgement takes: eight full photos are more than a lot has. */
export const MAX_JUDGED_STAMPS = 200;

/** A stamp as an assistant describes it: named outright, or by what is printed on it. */
export interface SeenStampSpec {
  /** A stamp id, a short number or a catalogue number naming only it. */
  readonly stamp: string | null;
  readonly area: string | null;
  readonly value: string | null;
  readonly year: number | null;
  readonly overprint: string | null;
  readonly design: string | null;
  readonly colour: string | null;
  readonly catalogNumber: string | null;
  readonly postmark: Postmark;
  /** Which photo it is on, from 1. */
  readonly photo: number;
}

const SEEN_FIELDS = ["stamp", "area", "value", "year", "overprint", "design", "colour", "number", "postmark", "photo"] as const;
const SEEN_EXAMPLE = "`area=Danzig; value=10 Pf; year=1923; design=coat of arms; colour=red; postmark=seen`";
const POSTMARK_WORDS: Readonly<Record<string, Postmark>> = { seen: "seen", none: "none", unclear: "unclear" };

/** An entry's pairs by name, each allowed once, or a refusal that names the entry. */
function fieldsOf(entry: string, at: string, allowed: readonly string[], example: string): Map<string, string> {
  const split = splitPairs(entry);
  if (!split.ok) throw invalidRequest(`${at}: ${split.reason} Write it as ${example}; a ";" inside a value is written ";;".`);
  const fields = new Map<string, string>();
  for (const [name, value] of split.pairs) {
    if (!allowed.includes(name)) throw invalidRequest(`${at}: "${name}" is not a field; it takes ${allowed.join(", ")}.`);
    if (fields.has(name)) throw invalidRequest(`${at} names "${name}" twice.`);
    fields.set(name, value);
  }
  return fields;
}

/** A whole number from `least` to `most`, or a refusal. */
function wholeNumber(value: string | undefined, least: number, most: number, what: string): number | null {
  if (value === undefined) return null;
  const n = Number(value);
  if (!/^\d+$/.test(value) || n < least || n > most) {
    throw invalidRequest(`${what} "${value}" is not a whole number from ${least} to ${most}.`);
  }
  return n;
}

export function parseSeenStamp(entry: string, index: number): SeenStampSpec {
  const at = `Stamp ${index} of "stamps"`;
  const fields = fieldsOf(entry, at, SEEN_FIELDS, SEEN_EXAMPLE);
  const get = (name: (typeof SEEN_FIELDS)[number]) => fields.get(name) ?? null;
  if (!["stamp", "number", "value", "design", "overprint"].some((name) => fields.has(name))) {
    throw invalidRequest(`${at} says nothing to look up. Name the stamp, or describe what is printed on it: ${SEEN_EXAMPLE}.`);
  }
  const postmark = POSTMARK_WORDS[(get("postmark") ?? "unclear").toLowerCase()];
  if (!postmark) throw invalidRequest(`${at}: "postmark" is one of seen, none, unclear.`, Object.keys(POSTMARK_WORDS));
  return {
    stamp: get("stamp"),
    area: get("area"),
    value: get("value"),
    year: wholeNumber(fields.get("year"), 1840, 2100, `${at}: the year`),
    overprint: get("overprint"),
    design: get("design"),
    colour: get("colour"),
    catalogNumber: get("number"),
    postmark,
    photo: wholeNumber(fields.get("photo"), 1, 99, `${at}: the photo`) ?? 1,
  };
}

/** A correction to one stamp of a stored check. */
export interface EntryChange {
  readonly entry: string;
  /** The stamp it is, null for none of the catalogue's; absent when that stays. */
  readonly stamp?: string | null;
  readonly leftOut?: boolean;
  readonly countedApart?: boolean;
}

const CHANGE_EXAMPLE = "`entry=<its id>; stamp=st 123` or `entry=<its id>; left_out=yes`";

function yesNo(value: string | undefined, what: string): boolean | undefined {
  if (value === undefined) return undefined;
  const word = value.toLowerCase();
  if (word !== "yes" && word !== "no") throw invalidRequest(`${what} is "yes" or "no", not "${value}".`, ["yes", "no"]);
  return word === "yes";
}

export function parseEntryChange(entry: string, index: number): EntryChange {
  const at = `Change ${index} of "stamps"`;
  const fields = fieldsOf(entry, at, ["entry", "stamp", "left_out", "counted_apart"], CHANGE_EXAMPLE);
  const id = fields.get("entry");
  if (!id || fields.size < 2) throw invalidRequest(`${at} must name the stamp and what changes: ${CHANGE_EXAMPLE}.`);
  const stamp = fields.get("stamp");
  return {
    entry: id,
    ...(stamp === undefined ? {} : { stamp: stamp.toLowerCase() === "none" ? null : stamp }),
    leftOut: yesNo(fields.get("left_out"), `${at}: "left_out"`),
    countedApart: yesNo(fields.get("counted_apart"), `${at}: "counted_apart"`),
  };
}

// ── What is answered ─────────────────────────────────────────────────────────────────────────────

/** An amount, or both ends of one that is open. */
export interface AgentRange {
  low: string;
  high?: string;
}

function range(value: ValueRange | null): AgentRange | undefined {
  if (!value) return undefined;
  const [low, high] = [roundAmount(value.low), roundAmount(value.high)];
  return low === high ? { low } : { low, high };
}

export interface AgentLotStamp {
  stampId: string;
  stamp: string;
  catalogNumber?: string;
  name?: string;
  issue?: string;
  year?: number;
  colnect?: string;
}

export function agentLotStamp(label: LotStampLabel): AgentLotStamp {
  return compact({
    stampId: label.stampId,
    stamp: `st ${label.stampNo}`,
    catalogNumber: label.numbers[0],
    name: label.name ?? undefined,
    issue: label.issue ?? undefined,
    year: label.year ?? undefined,
    colnect: colnectStampUrl(label.colnectId) ?? colnectSearchUrl(label.colnectSearch) ?? undefined,
  });
}

/** One stamp of the lot, as its group and the reason say it. `stampOf` names what it is taken for. */
export function agentLotEntry(
  answer: LotEntryAnswer,
  more: {
    photo: number;
    position: number;
    seen?: string;
    stamp: LotStampLabel | null;
    candidates: readonly LotStampLabel[];
    sameAs?: string;
    note?: string;
    leftOut?: boolean;
    countedApart?: boolean;
  }
) {
  return compact({
    photo: more.photo,
    position: more.position,
    group: answer.group,
    reason: answer.reasonText ?? undefined,
    seen: more.seen,
    stamp: more.stamp ? agentLotStamp(more.stamp) : undefined,
    couldBe: more.candidates.length > 0 ? more.candidates.map(agentLotStamp) : undefined,
    goal: answer.goal?.name,
    goalSays: answer.goal?.text,
    conditions: answer.conditions,
    value: range(answer.value),
    sameAs: more.sameAs,
    note: more.note,
    leftOut: more.leftOut || undefined,
    countedApart: more.countedApart || undefined,
  });
}

/** The counts and the price, as every answer about a lot ends. */
export function agentLotTotals({ counts, price }: Pick<LotAnswer, "counts" | "price">) {
  return {
    counts: { wanted: counts.wanted, better: counts.better, check: counts.check, notNeeded: counts.no },
    price: agentLotPrice(price),
  };
}

function agentLotPrice(price: LotPriceAnswer) {
  return compact({
    currency: price.currency,
    asked: price.asked === null ? undefined : roundAmount(price.asked),
    answer: price.text ?? undefined,
    worthOfNeeded: range(price.needed),
    worthOfWhole: range(price.whole),
    worthOfToCheck: range(price.toCheck),
    walkAway: range(price.walkAway),
    stampsWithoutValue: price.withoutValue || undefined,
  });
}
