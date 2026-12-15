// What the two sales views answer (#3240, ADR-0091): `show_proposal` — a proposal being put together
// for a buyer — and `show_sales_to_handle` — the open sales and the next step of each.
//
// **Pure, and structurally typed**, like every `*-reads.ts` beside it (`agent-api.md`, *The module
// layout is the Prisma-free split*), so `pnpm test:unit` holds the decisions below:
//
//  - **A sale's next step is read off `get_sale`'s own follow-up** (#2982) and its status, by
//    {@link saleNextStep} alone. The sales view and `get_sale` cannot disagree, because there is one
//    rule and `show_sales_to_handle` hands it `get_sale`'s answer.
//  - **The text a model reads carries the facts the view draws** — every lot with its price, the
//    total, whether it can be changed and the message; every sale with its next step. A host that
//    draws no view, and the model in every host, read only the text (`mcp-views.md`).
//  - **Nothing here reaches a buyer.** The proposal's message is the text `get_proposal` already
//    answers; the view only lets the collector copy it. No link is made, nothing is marked sent.

import type { AgentProposal, AgentProposalLot } from "./proposal-reads";
import type { AgentSale } from "./sale-reads";

// ── show_proposal ────────────────────────────────────────────────────────────

/** The status of a proposal whose lots and prices still change (`proposalLotsRefusal`'s rule). */
export const PREPARING_PROPOSAL = "preparing";

/** One lot as the proposal view draws it: `get_proposal`'s lot, and the copies to draw it with. */
export interface ProposalViewLot extends AgentProposalLot {
  /** The copies on the lot by id, in the offer's set order — what `get_view_pictures` takes. */
  readonly copyIds: readonly string[];
  /** Whether the lot's price can be changed from the view: an open lot of an editable proposal. */
  readonly priceEditable: boolean;
}

/** `show_proposal`'s data: the proposal in `get_proposal`'s shape, and what the view may change. */
export interface ProposalView extends Omit<AgentProposal, "lots"> {
  readonly lots: readonly ProposalViewLot[];
  /** Whether prices may change: only while the proposal is being prepared. */
  readonly editable: boolean;
  /** Whether a lot may be taken off: an editable proposal that was not made from a Facebook post,
   *  whose lots change on the post (`create_proposal_from_post`). */
  readonly lotsRemovable: boolean;
  /** The proposal's screen in Stamporama, absolute — null where the instance has no address set. */
  readonly url: string | null;
}

/** The view's data from the proposal as `get_proposal` reads it. */
export function proposalView(
  proposal: AgentProposal,
  copyIdsByOffer: ReadonlyMap<string, readonly string[]>,
  openStates: readonly string[],
  baseUrl: string | null
): ProposalView {
  const editable = proposal.status === PREPARING_PROPOSAL;
  return {
    ...proposal,
    lots: proposal.lots.map((lot) => ({
      ...lot,
      copyIds: [...(copyIdsByOffer.get(lot.offerId) ?? [])],
      priceEditable: editable && openStates.includes(lot.state),
    })),
    editable,
    lotsRemovable: editable && proposal.post === null,
    url: baseUrl === null ? null : `${baseUrl}${proposal.path}`,
  };
}

function money(amount: string | null, currency: string): string {
  return amount === null ? "no price yet" : `${amount} ${currency}`;
}

/** What a reader without the view gets: every fact the view draws, as lines of text. */
export function proposalViewText(view: ProposalView): string {
  const lines: string[] = [];
  const source = view.post ? `, made from Facebook post #${view.post.postNo} in ${view.post.group}` : "";
  lines.push(`Proposal #${view.proposalNo} for ${view.contact.name} — ${view.status}, on ${view.platform.name}${source}.`);
  lines.push(
    `${view.lots.length} ${view.lots.length === 1 ? "lot" : "lots"}, total ${view.total} ${view.currency}` +
      (view.unpriced > 0 ? ` (${view.unpriced} without a price, left out)` : "") +
      "."
  );
  lines.push(
    view.editable
      ? view.lotsRemovable
        ? "Being prepared: prices can be changed and lots taken off."
        : "Being prepared: prices can be changed; its lots are the post's and change on the post."
      : "Not being prepared any more: shown as it stands, nothing can be changed from here."
  );
  for (const lot of view.lots) {
    const copies = lot.copies.length > 0 ? `; copies ${lot.copies.join(", ")}` : "";
    const pick = lot.pick === "picked" ? "; the buyer picked it" : lot.pick === "unavailable" ? "; picked, no longer available" : "";
    lines.push(
      `- Lot ${lot.lotNo}: ${lot.title} — ${money(lot.price, lot.currency)} (offer #${lot.offerNo}, ${lot.state}${copies}${pick})`
    );
  }
  if (view.message === null) {
    lines.push("No message for the buyer: the Direct platform has no template in the buyer's language.");
  } else {
    lines.push(`Message for the buyer${view.language ? ` (${view.language})` : ""}:`);
    lines.push(view.message);
  }
  if (view.sale) lines.push(`It became sale #${view.sale.saleNo} on ${view.sale.platform}.`);
  return lines.join("\n");
}

// ── show_sales_to_handle ─────────────────────────────────────────────────────

/** Who a sale waits on. */
export type SaleWaitingOn = "buyer" | "you";

/**
 * The next steps, in the order they are decided: the first that holds is the sale's.
 *
 * - `buyer_choosing` — the buyer can still pick copies on the copy-choice link and some set is not
 *   chosen yet; waits on the buyer, until the link's `deadline` when it has one.
 * - `awaiting_payment` — ordered, not paid.
 * - `choose_copies` — paid, a set still not chosen and no link the buyer can choose on.
 * - `ready_to_pack` — paid.
 * - `ship` — packed.
 * - `rate_buyer` — sent, and `followUp.ratingDue`: a Colnect sale whose buyer is still to be rated.
 *
 * Anything else — a sent sale with nothing due, a received or cancelled one — is not open, and has
 * no next step.
 */
export const SALE_NEXT_STEPS = [
  "buyer_choosing",
  "awaiting_payment",
  "choose_copies",
  "ready_to_pack",
  "ship",
  "rate_buyer",
] as const;
export type SaleNextStepKind = (typeof SALE_NEXT_STEPS)[number];

/** The words the view shows for each step, and the text says. */
export const SALE_NEXT_STEP_LABELS: Record<SaleNextStepKind, string> = {
  buyer_choosing: "Buyer choosing copies",
  awaiting_payment: "Awaiting payment",
  choose_copies: "Copies to choose",
  ready_to_pack: "Ready to pack",
  ship: "Packed · ship it",
  rate_buyer: "Shipped · rate the buyer",
};

export interface SaleNextStep {
  readonly step: SaleNextStepKind;
  readonly waitingOn: SaleWaitingOn;
  readonly label: string;
  /** When the buyer's copy-choice link runs out, for `buyer_choosing` with an expiring link; else null. */
  readonly deadline: string | null;
}

/** The statuses whose sales are open whatever their follow-up — the Dashboard's *Sales* groups. */
export const OPEN_SALE_STATUSES: readonly string[] = ["ordered", "paid", "packed"];

/** A sent sale stays open while this is due. */
export const SENT_SALE_STATUS = "sent";

/** The next step of a sale, from its status and `get_sale`'s `followUp` — or null when none is due. */
export function saleNextStep(sale: Pick<AgentSale, "status" | "followUp">): SaleNextStep | null {
  const followUp = sale.followUp;
  const step = (kind: SaleNextStepKind, waitingOn: SaleWaitingOn, deadline: string | null = null): SaleNextStep => ({
    step: kind,
    waitingOn,
    label: SALE_NEXT_STEP_LABELS[kind],
    deadline,
  });
  if (!OPEN_SALE_STATUSES.includes(sale.status)) {
    return sale.status === SENT_SALE_STATUS && followUp?.ratingDue === true ? step("rate_buyer", "you") : null;
  }
  const pending = (followUp?.setChoicesPending ?? 0) > 0;
  const link = followUp?.buyerLink ?? null;
  if (pending && link?.choiceOpen === true) return step("buyer_choosing", "buyer", link.expiresAt);
  if (sale.status === "ordered") return step("awaiting_payment", "buyer");
  if (pending) return step("choose_copies", "you");
  if (sale.status === "paid") return step("ready_to_pack", "you");
  return step("ship", "you");
}

/** One open sale as the sales view draws it. */
export interface SaleToHandle {
  readonly id: string;
  readonly saleNo: number;
  readonly buyer: string | null;
  readonly platform: string;
  readonly status: string;
  readonly soldAt: string;
  /** Whole days since `soldAt` — how long the sale has been open. */
  readonly ageDays: number;
  /** The sold sets, the free extras' line not counted. */
  readonly sets: number;
  /** What the buyer pays (the Dashboard's rule, #1809): the total they paid where one is recorded,
   *  else the lines plus their handling. */
  readonly total: string;
  readonly currency: string;
  readonly nextStep: SaleNextStep;
  /** Copies not packed yet, for `ready_to_pack`; 0 otherwise. */
  readonly unpackedCopies: number;
  readonly path: string;
  /** The sale's screen in Stamporama, absolute — null where the instance has no address set. */
  readonly url: string | null;
}

export interface SalesToHandleView {
  /** Every open sale, those beyond `sales` included. */
  readonly total: number;
  readonly sales: readonly SaleToHandle[];
  readonly waitingOnBuyer: number;
  readonly waitingOnYou: number;
}

/** Cents of a decimal string with at most two places; non-numbers count as 0. */
function cents(value: string | null): number {
  if (value === null) return 0;
  const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return Math.round(Number(value) * 100) || 0;
  const whole = Number(match[2]) * 100 + Number((match[3] ?? "0").padEnd(2, "0"));
  return match[1] ? -whole : whole;
}

function fromCents(value: number): string {
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** One open sale from `get_sale`'s answer — null when it has no next step. */
export function saleToHandle(sale: AgentSale, now: Date, baseUrl: string | null): SaleToHandle | null {
  const nextStep = saleNextStep(sale);
  if (nextStep === null) return null;
  const paid = sale.buyerPaidTotal;
  const lines = sale.lines.reduce((sum, line) => sum + cents(line.price), 0);
  return {
    id: sale.id,
    saleNo: sale.saleNo,
    buyer: sale.buyer?.name ?? null,
    platform: sale.platform,
    status: sale.status,
    soldAt: sale.soldAt,
    ageDays: Math.max(0, Math.floor((now.getTime() - Date.parse(`${sale.soldAt}T00:00:00.000Z`)) / DAY_MS)),
    sets: sale.lines.filter((line) => !line.freeExtra).length,
    total: paid !== null ? fromCents(cents(paid)) : fromCents(lines + cents(sale.buyerHandling)),
    currency: paid !== null ? (sale.buyerPaidCurrency ?? sale.currency) : sale.currency,
    nextStep,
    unpackedCopies: nextStep.step === "ready_to_pack" ? (sale.followUp?.packing.unpackedCopies ?? 0) : 0,
    path: sale.path,
    url: baseUrl === null ? null : `${baseUrl}${sale.path}`,
  };
}

/** The view's data: the open sales oldest first, as they were read, and the counts its tabs show. */
export function salesToHandleView(sales: readonly SaleToHandle[], total: number): SalesToHandleView {
  return {
    total,
    sales: [...sales],
    waitingOnBuyer: sales.filter((sale) => sale.nextStep.waitingOn === "buyer").length,
    waitingOnYou: sales.filter((sale) => sale.nextStep.waitingOn === "you").length,
  };
}

/** The words of one sale's step, as the view and the text both say it. */
export function saleNextStepWords(sale: SaleToHandle, now: Date): string {
  const step = sale.nextStep;
  switch (step.step) {
    case "awaiting_payment":
      return `${step.label} · ${sale.ageDays} ${sale.ageDays === 1 ? "day" : "days"}`;
    case "buyer_choosing": {
      if (step.deadline === null) return `${step.label} · no deadline`;
      const hours = Math.ceil((Date.parse(step.deadline) - now.getTime()) / (60 * 60 * 1000));
      if (hours <= 0) return `${step.label} · link ending`;
      return `${step.label} · link ends in ${hours < 48 ? `${hours} h` : `${Math.ceil(hours / 24)} days`}`;
    }
    case "ready_to_pack":
      return sale.unpackedCopies > 0
        ? `${step.label} · ${sale.unpackedCopies} ${sale.unpackedCopies === 1 ? "copy" : "copies"} to pack`
        : step.label;
    default:
      return step.label;
  }
}

/** What a reader without the view gets: one line per open sale, with its next step. */
export function salesToHandleText(view: SalesToHandleView, now: Date): string {
  if (view.total === 0) return "No open sales: nothing waits on the buyer or on you.";
  const lines = [
    `${view.total} open ${view.total === 1 ? "sale" : "sales"}, oldest first: ${view.waitingOnYou} waiting on you, ${view.waitingOnBuyer} on the buyer` +
      (view.sales.length < view.total ? ` (counted over the ${view.sales.length} shown).` : "."),
  ];
  for (const sale of view.sales) {
    lines.push(
      `- Sale #${sale.saleNo} (${sale.id}) · ${sale.buyer ?? "no buyer"} · ${sale.platform} · sold ${sale.soldAt} · ` +
        `${sale.sets} ${sale.sets === 1 ? "set" : "sets"} · ${sale.total} ${sale.currency} — ` +
        `${saleNextStepWords(sale, now)} (waiting on ${sale.nextStep.waitingOn === "you" ? "you" : "the buyer"})`
    );
  }
  if (view.sales.length < view.total) {
    lines.push(`${view.total - view.sales.length} more are not shown: the oldest ${view.sales.length} are.`);
  }
  lines.push("Read-only: every step is taken in Stamporama.");
  return lines.join("\n");
}
