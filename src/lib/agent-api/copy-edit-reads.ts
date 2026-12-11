// Editing copies and filing them into storage through the agent API (#2985) — the pure half: the
// batch's size and spelling, the word that clears a location or a ref, and the answer about a
// location's refs.
//
// Pure: no Prisma, so `pnpm test:unit` holds every rule here.

import {
  freeStockbookRefs,
  stockbookRefProblem,
  stockbookRefShape,
  type StockbookRefScheme,
} from "../ref-scheme";
import { locationRefStrip, type LocationRefUsage } from "../location-ref";

/** The value of `location` or `ref` that takes the copy out of storage, or off its ref. */
export const NO_LOCATION = "none";

/** The most copies one `update_copies` call edits — a stockbook page or two filed at once. */
export const MAX_COPY_UPDATES = 50;

/** How an `update_copies` entry is written: the copy, then the fields of `update_copy`, a line each. */
export const COPY_UPDATE_EXAMPLE =
  "`copy=<copy id>` on the first line, then e.g. `location=Klaser K3`, `ref=K3-12-4`, `for_sale=true`, `add_tags=to check`";

/** The most free refs one `get_location_refs` call names. */
export const MAX_FREE_REFS = 100;

/** The most refs in use one `get_location_refs` call lists; `refsInUse` states the full count. */
export const MAX_REFS_LISTED = 200;

/** What `get_location_refs` answers. */
export interface AgentLocationRefs {
  readonly locationId: string;
  readonly location: string;
  /** How refs are numbered here: a stockbook's page and strip, or a running counter. */
  readonly numbering: "stockbook" | "counter";
  /** The stockbook's shape, where it is one. */
  readonly stockbook?: {
    readonly scheme?: string;
    readonly prefix: string;
    readonly shape: string;
    readonly stripsPerPage: number;
    readonly cards?: number;
  };
  /** The strip being packed (the latest filed into) in a stockbook, or the counter's highest card. */
  readonly current?: string;
  /** The next free refs, in order: a stockbook's first free strips (a strip emptied by a sale is free
   *  again), or the counter's next numbers. Fewer than asked when a stockbook is full. */
  readonly free: string[];
  /** How many distinct refs hold copies here. */
  readonly refsInUse: number;
  /** The refs that hold copies, in walk order, with how many each holds — at most
   *  {@link MAX_REFS_LISTED}. */
  readonly refs: { readonly ref: string; readonly copies: number }[];
}

/** The answer about a location's refs, from what the location's filing dialog reads. */
export function locationRefsAnswer(
  location: { readonly id: string; readonly path: string },
  usage: LocationRefUsage,
  count: number
): AgentLocationRefs {
  const scheme = usage.scheme;
  const free = scheme
    ? freeStockbookRefs(scheme, usage.refs.map((r) => r.ref), count)
    : usage.suggestion
      ? locationRefStrip(usage.suggestion, count)
      : [];
  const answer: AgentLocationRefs = {
    locationId: location.id,
    location: location.path,
    numbering: scheme ? "stockbook" : "counter",
    ...(scheme
      ? {
          stockbook: {
            ...(scheme.name ? { scheme: scheme.name } : {}),
            prefix: scheme.prefix,
            shape: stockbookRefShape(scheme.prefix),
            stripsPerPage: scheme.stripsPerPage,
            ...(scheme.cardCount != null ? { cards: scheme.cardCount } : {}),
          },
        }
      : {}),
    ...(usage.highest ? { current: usage.highest } : {}),
    free,
    refsInUse: usage.refs.length,
    refs: usage.refs.slice(0, MAX_REFS_LISTED).map((r) => ({ ref: r.ref, copies: r.count })),
  };
  return answer;
}

/**
 * Why a ref written into a stockbook does not read as one of its strips, in one sentence — or null.
 * A **warning** on the answer, never a refusal: the ref is free text, and the app's own filing field
 * warns and writes it too (#2928).
 */
export function refWarning(
  ref: string | null,
  scheme: (StockbookRefScheme & { readonly name: string | null }) | null
): string | null {
  if (!ref || !scheme) return null;
  return stockbookRefProblem(ref, scheme, scheme.name ?? "this stockbook");
}
