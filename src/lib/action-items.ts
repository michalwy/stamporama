import "server-only";
import { countAuctionLots, listAuctionLotHeads, type AuctionLotHead } from "./auctions";
import { auctionLotName } from "./auction-rules";
import {
  offersNeedingAction,
  offersWithChangedListing,
  offersWithListingToClose,
  offersWithEndedAuction,
  offersWithObservedBidding,
  offersWithPlatformSale,
} from "./offers/needs-action-lists";
import { unseenFailedMail } from "./mail/messages";
import { listOwnFeedbackReports } from "./feedback";
import { FEEDBACK_KIND_LABELS, feedbackExcerpt, isFeedbackKind } from "./feedback-rules";
import { feedbackEnabled } from "./feedback-setting";
import { salesToReview, salesWithConfirmedBuyerChoice } from "./sales/sale-list";
import { failedScanPreparations } from "./scan-notices";

/**
 * The **action items** the notification centre reports (#367) — the states already tracked
 * elsewhere in the app that are waiting on a decision, gathered into one list so they do not have
 * to be gone looking for on four screens.
 *
 * Nothing here is a new fact. Every group is an existing derivation read through the same functions
 * its own screen reads it through, which is what keeps the panel and the screen it links to from
 * ever disagreeing:
 *
 * - lots closing inside a day, and lots whose moment has passed with no outcome recorded, are the
 *   lot list's own `closing` windows (#351) against the server's clock;
 * - lots about to be bought twice are the lot list's `duplicate` chip (#369), which is the same
 *   collision rule the composition dialog warns with (`auction-duplicates.ts`);
 * - the needs-action groups are the single derivation (ADR-0013 §4) split by *reason*
 *   (#167 / #215 / #499), because each asks for something different: a sold copy has to come out of
 *   the listing, a copy under the hammer has to wait for the auction to end, and one sold on a
 *   marketplace has to be recorded before the listing beside it takes an order too. The sold copy
 *   is split once more by the offer's state (#1876): an offer still being prepared that holds one is
 *   its own, amber group, as nothing of it is up to be sold twice;
 * - the two bidding groups are what the Allegro sync did on its own (#481) — the notice that it
 *   flagged an auction, which lasts until it is read, and the flag left standing over a bid that has
 *   since been withdrawn, which lasts until the collector settles it;
 * - mail that could not be delivered after every retry (#1372) — a reminder that failed to arrive
 *   looks exactly like having no reminder, so the one place that can say so is here. It lasts until
 *   Settings → Email is opened;
 * - card scans that could not be prepared (#1567) — preparing a scan runs in the background, so the
 *   collector may be anywhere in the app when it fails, and nothing else would say so. A scan that
 *   is *ready to cut* is not here (#1675): scans go up many at a time, and the purchase's own cards
 *   already say which are waiting;
 * - sales the agent API recorded and the collector has not confirmed (#1948) — the *to review*
 *   marker, which nothing but *Confirm* clears;
 * - reports about the app that wait for the collector's answer (#3640) — theirs and not the
 *   collection's, so every collection shows the same ones.
 *
 * **Providers, not sources**, is the extension point: a provider returns one *or more* groups, so
 * two groups that come out of one read (the offers pair) stay one read. Adding a source is one
 * entry in {@link PROVIDERS} and nothing else — the route handler, the badge and the panel are all
 * written against the shape, never against the list.
 */

/** One thing waiting on the collector. */
export interface ActionItem {
  /** Unique within the panel — the entity's id, which is unique within its group and never repeats
   * across groups (a lot and an offer cannot share one). */
  key: string;
  label: string;
  /** Muted second line: whatever names the item's context — its seller, its platform, its size. */
  detail: string | null;
  /**
   * The instant this item is about (a closing time), ISO, or null where it is not about one.
   *
   * Formatted **client-side** (`auctions/auction-format.ts`): "in 3 hours" needs the browser's own
   * clock and locale, neither of which the server has, and a string rendered here would go stale
   * while the panel sat open.
   */
  at: string | null;
  /** Collection-relative, e.g. `offers/abc`. The client prefixes `/c/<slug>/` — the slug is a
   * routing concern and the domain layer only ever holds the collection's id. */
  href: string;
}

export type ActionItemGroupId =
  | "auction-closing"
  | "auction-outcome"
  | "auction-duplicate"
  | "offer-sold-elsewhere"
  | "offer-prepared-sold-elsewhere"
  | "offer-bidding-conflict"
  | "offer-bidding-started"
  | "offer-bid-withdrawn"
  | "offer-auction-ended"
  | "offer-platform-sale"
  | "offer-platform-sale-conflict"
  | "offer-listing-changed"
  | "offer-listing-to-close"
  | "mail-undelivered"
  | "scan-preparation-failed"
  | "scan-duplicate-held"
  | "sale-api-review"
  | "sale-buyer-confirmed"
  | "feedback-question";

/**
 * How much is at stake, which is what decides both the tint and the reading order.
 *
 * Graded by **consequence, not by subject**: a lot closing tonight and a copy that has already sold
 * out from under a live listing are not the same kind of problem, and giving both the same alarm
 * makes the alarm mean nothing.
 *
 * - `critical` — a **double sale** is possible right now: the same piece of stock is committed in
 *   two places (#167's sold copy, #215's live bid). It costs money and a rating, and only the
 *   collector can undo it. Red.
 * - `warning` — a **deadline set by someone else** that can still be met: a lot closing within the
 *   day. Nothing is broken; something will be missed if it is left. Amber.
 * - `info` — **bookkeeping that never fixes itself**: an ended lot whose outcome was never
 *   recorded. Nothing is at risk, but nothing will remind you again either. Blue. Also where the
 *   app reports **something it did on its own** — an auction it marked in active bidding (#481):
 *   the conflict that flag creates is already reported as `critical` beside it, and saying the same
 *   thing twice in red would be the alarm meaning less. A flag left standing over a *withdrawn* bid
 *   is not this: it is stock held back for nothing, and grades `warning` like any other deadline
 *   that can still be met.
 *
 * This is the same rule the lot list already follows — colour means *act now*, and an ended lot is
 * muted rather than reddened — applied across sources.
 */
export type ActionItemSeverity = "critical" | "warning" | "info";

/** Most severe first. Also the panel's reading order: the thing that costs the most is at the top,
 * whatever it is about. */
export const SEVERITY_ORDER: readonly ActionItemSeverity[] = ["critical", "warning", "info"];

export interface ActionItemGroup {
  id: ActionItemGroupId;
  title: string;
  severity: ActionItemSeverity;
  /** Everything matching — {@link items} is the head of it, capped so a panel stays a panel. */
  count: number;
  items: ActionItem[];
  /** Collection-relative link to the screen filtered to *exactly* this group's set, so "see all"
   * lands on the same rows the panel was showing the top of. */
  href: string;
  /**
   * Shown as a **summary line** rather than a list of rows (#581), because the group is bigger than
   * a panel can usefully list.
   *
   * Decided here, off {@link COLLAPSE_THRESHOLD}, rather than in the panel: it is the same kind of
   * statement about the group as its severity, and one rule stated once cannot be applied two ways.
   * The rows are still sent — the panel opens a collapsed group in place — so nothing is read twice.
   */
  collapsed: boolean;
}

/** Everything a provider decides about a group. {@link getActionItems} adds the rest. */
type LoadedGroup = Omit<ActionItemGroup, "collapsed">;

export interface ActionItemsResult {
  /**
   * What the badge shows: the groups' counts added up.
   *
   * Rows, not entities. An offer flagged for both reasons is listed twice because it carries two
   * problems needing two different answers, and a badge that disagreed with the number of rows
   * under it would be the harder thing to explain.
   */
  total: number;
  /** Non-empty groups only, **most severe first** (stable within a severity, so a provider's own
   * order still holds between two groups that weigh the same). */
  groups: ActionItemGroup[];
  /** The worst thing waiting, or null when nothing is — what the badge is tinted by. Derived here
   * rather than in the client so the bell and the panel cannot grade the same list differently. */
  severity: ActionItemSeverity | null;
}

/** How many rows a group shows before it defers to its "see all" link. */
const DEFAULT_LIMIT = 5;

/**
 * Above this many rows a group is reported **collapsed** (#581).
 *
 * Some groups are long-lived by design — an Allegro order is not recorded until the buyer pays, and
 * an ended auction waits on the same money — so their rows sit in the panel for days, listed in
 * full, crowding out everything else. Past a handful of rows the list has stopped being a list of
 * things to do and become a quantity, and a quantity reads better as one line.
 *
 * A **size** rule rather than a per-group flag: any group this big is a backlog whatever it is
 * about, and a threshold cannot go stale the way a hand-maintained list of "the noisy ones" does.
 * It deliberately applies to critical groups too — the panel still leads with them, still counts
 * them on the badge and still tints them red, and one line saying *six* possible double sales is
 * not a quieter statement than six lines saying it once each.
 */
export const COLLAPSE_THRESHOLD = 5;

interface ProviderContext {
  ownerId: string;
  collectionId: string;
  limit: number;
}

interface ActionItemProvider {
  /** Groups this provider can emit, in the order it emits them. Empty ones are dropped by
   * {@link getActionItems}, so a provider always returns its full set. */
  load(ctx: ProviderContext): Promise<LoadedGroup[]>;
}

/** What a lot is called when the collector never titled it — the same fallback chain the lot list
 * makes, derived name included (#353). */
function lotLabel(lot: AuctionLotHead): string {
  return auctionLotName(lot) ?? lot.saleName;
}

/** A lot row: named, attributed to its seller, and pointing at the parcel it settles in with the
 * lot itself marked (#374) — which is where a bid is refreshed and an outcome recorded. */
function lotItem(lot: AuctionLotHead): ActionItem {
  return {
    key: lot.id,
    label: lotLabel(lot),
    detail: lot.sellerName,
    at: lot.endsAt.toISOString(),
    href: `auctions/sales/${lot.saleId}?lot=${lot.id}`,
  };
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Lots that hold a stamp another lot **being won** also holds (#369).
 *
 * The dialog's warning only speaks while a composition is being edited, which is the one moment a
 * duplicate is *created*; this is the standing version of the same question, for the duplicate that
 * came about some other way — the second lot entered last week, a bid that pulled ahead overnight.
 *
 * `warning` rather than `critical`: money is at stake, but nothing has gone wrong yet and the bid
 * can still be pulled. Same reading as a lot closing tonight — a deadline that can still be met.
 */
const duplicateProvider: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    const filters = { duplicate: true as const };
    const [lots, count] = await Promise.all([
      listAuctionLotHeads(ownerId, collectionId, filters, limit),
      countAuctionLots(ownerId, collectionId, filters),
    ]);
    return [
      {
        id: "auction-duplicate" as const,
        title: "Winning the same stamp twice",
        severity: "warning" as const,
        count,
        items: lots.map(lotItem),
        // The lot list's own chip, so "see all" is the same set counted here rather than an
        // approximation of it.
        href: "auctions?duplicate=1",
      },
    ];
  },
};

/**
 * The two windows over the lots still in play — *Closing soon* and *Waiting to be closed* — with the
 * lots themselves rather than rows, so the operational dashboard (#1812, ADR-0067 §3) reads exactly
 * this set and only draws its rows its own way. The bell's {@link auctionProvider} is the other
 * reader; a second copy of these filters is the drift the dashboard's shared-source rule forbids.
 */
export async function auctionLotWindows(ownerId: string, collectionId: string, limit: number) {
  // Each window is already a filter the lots screen offers, so the "see all" links are the same
  // query rather than an approximation of it.
  const windows = [
    {
      id: "auction-closing" as const,
      title: "Closing soon",
      // A deadline, not a loss: the bid can still be placed.
      severity: "warning" as const,
      closing: "today" as const,
    },
    {
      id: "auction-outcome" as const,
      title: "Waiting to be closed",
      // The bidding happened without you — nothing is at risk, but nothing will ask again.
      severity: "info" as const,
      closing: "ended" as const,
    },
  ];

  return Promise.all(
    windows.map(async ({ id, title, severity, closing }) => {
      const filters = { outcome: "pending" as const, closing };
      const [lots, count] = await Promise.all([
        listAuctionLotHeads(ownerId, collectionId, filters, limit),
        countAuctionLots(ownerId, collectionId, filters),
      ]);
      return {
        id,
        title,
        severity,
        count,
        lots,
        href: `auctions?outcome=pending&closing=${closing}`,
      };
    })
  );
}

const auctionProvider: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    const windows = await auctionLotWindows(ownerId, collectionId, limit);
    return windows.map(({ lots, ...group }) => ({ ...group, items: lots.map(lotItem) }));
  },
};

const offerProvider: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    // One read for every group: they are one derivation counted several ways, and the derived labels
    // they need would otherwise each pay for the collection's area tree (#379).
    const flagged = await offersNeedingAction(ownerId, collectionId, limit);

    // All land on the needs-action filter: it is one flag on the offers list (the split is this
    // panel's, so it can say which of the things happened), and a link to a filter the screen
    // does not have would be a link to the wrong rows.
    const href = "offers?needsAction=1";

    // Three are `critical`: each one is a piece of stock committed in two places at once, which is a
    // double sale waiting to happen. One has already lost the copy, one is about to, and the third
    // has lost it to a marketplace order the books do not know about yet (#499). The fourth is an
    // offer still being prepared that holds a copy sold elsewhere (#1876): nothing of it is on a
    // platform, so no double sale is possible — `warning`, a step that will go wrong if it is left.
    const groups = [
      {
        id: "offer-sold-elsewhere",
        title: "Listing a copy sold elsewhere",
        reason: "sold-elsewhere",
        severity: "critical",
      },
      {
        id: "offer-prepared-sold-elsewhere",
        title: "Preparing an offer with a copy sold elsewhere",
        reason: "prepared-sold-elsewhere",
        severity: "warning",
      },
      {
        id: "offer-bidding-conflict",
        title: "Conflicting with a live auction",
        reason: "bidding-conflict",
        severity: "critical",
      },
      {
        id: "offer-platform-sale-conflict",
        title: "Conflicting with a sale on Allegro",
        reason: "platform-sale-conflict",
        severity: "critical",
      },
    ] as const;

    return groups.map(({ id, title, reason, severity }) => ({
      id,
      title,
      severity,
      count: flagged[reason].total,
      items: flagged[reason].offers.map((o) => ({
        key: o.offerId,
        label: o.label,
        detail: `${o.platformName} · ${plural(o.count, "copy", "copies")}`,
        at: null,
        href: `offers/${o.offerId}`,
      })),
      href,
    }));
  },
};

/**
 * The two things worth saying about an auction the **sync itself** marked in active bidding (#481).
 *
 * Automating that flag was only ever acceptable while the collector can see the app did it — the
 * flag pulls copies out of every other listing (ADR-0013 §4), and a cascade discovered through a
 * filter behaving oddly is the failure mode the whole thing is against.
 *
 * But visibility is an **event**, not a standing state. A hundred auctions being bid on is a hundred
 * things already known and nothing waiting on a decision; listing them until they closed would make
 * the badge a number nobody reads. So:
 *
 * - **Bidding started** is the notice, and it lasts until it has been read — opening the offer is
 *   the acknowledgement (`Offer.biddingNoticeAt`). `info`, because nothing is wrong: somebody
 *   bidding on your auction is the listing working. What *is* critical, the same copies sitting in
 *   another live listing, is already `offer-bidding-conflict`, computed off this very flag.
 * - **Bid withdrawn** never expires, because it is the one case where the flag is genuinely waiting
 *   on somebody: stock is being held out of every other listing for a bid that no longer exists, and
 *   only the collector can clear that (#215 — nothing here ever clears it in the background).
 *   `warning`: money is at stake and the situation can still be put right, which is exactly how a
 *   lot closing tonight is graded.
 */
const biddingProviders: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    const [started, withdrawn] = await Promise.all([
      offersWithObservedBidding(ownerId, collectionId, "notice", limit),
      offersWithObservedBidding(ownerId, collectionId, "withdrawn", limit),
    ]);

    return [
      {
        id: "offer-bidding-started" as const,
        title: "Bidding started on Allegro",
        severity: "info" as const,
        count: started.total,
        items: started.offers.map((offer) => ({
          key: offer.offerId,
          label: offer.label,
          detail: `${offer.platformName} · ${plural(offer.bidderCount, "bidder", "bidders")} · ${offer.price} ${offer.currency}`,
          // When the app flagged it, formatted client-side like every other date here.
          at: offer.checkedAt?.toISOString() ?? null,
          href: `offers/${offer.offerId}`,
        })),
        // The offers list' own in-bidding filter. Wider than the group — it holds every offer under
        // the hammer, read or unread — which is the honest place for "and what else is running".
        href: "offers?bidding=1",
      },
      {
        id: "offer-bid-withdrawn" as const,
        title: "Bid withdrawn, still marked in bidding",
        severity: "warning" as const,
        count: withdrawn.total,
        items: withdrawn.offers.map((offer) => ({
          key: offer.offerId,
          label: offer.label,
          detail: `${offer.platformName} · no bidders · marked in bidding`,
          at: offer.checkedAt?.toISOString() ?? null,
          href: `offers/${offer.offerId}`,
        })),
        href: "offers?bidding=1",
      },
    ];
  },
};

/**
 * The collector's **own** auctions that have closed with a bid on them and nothing recorded (#490).
 *
 * The mirror image of `auction-outcome` above: that one is a lot somebody else was selling, this one
 * is a listing of theirs that somebody has bought. Nothing transitions it — the sale has to be
 * recorded (#390/#473), or the listing marked unsold and relisted — and until then the copies in it
 * are promised to a buyer the record does not have.
 *
 * `warning` rather than `info`: unlike an unrecorded lot outcome, which is bookkeeping about
 * something already over, this is stock still sitting in every *other* listing it is in, where it
 * can sell a second time. It is graded below the `critical` pair only because that double sale has
 * not happened yet — the same reading a lot closing tonight gets.
 */
const endedAuctionProvider: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    const ended = await offersWithEndedAuction(ownerId, collectionId, limit);
    return [
      {
        id: "offer-auction-ended" as const,
        title: "Auction ended with a bid",
        severity: "warning" as const,
        count: ended.total,
        items: ended.offers.map((offer) => ({
          key: offer.offerId,
          label: offer.label,
          detail: `${offer.platformName} · ${offer.price} ${offer.currency}`,
          at: offer.endsAt.toISOString(),
          href: `offers/${offer.offerId}`,
        })),
        // The offers list' own chip, so "see all" is the same set counted here.
        href: "offers?endedAuction=1",
      },
    ];
  },
};

/**
 * Listings that have **sold on Allegro** with no sale recorded here yet (#499).
 *
 * The order is the sync's observation (#467) and the *Sold on Allegro* worklist is where it is
 * worked through; what this group adds is that the collector is told at all without going to look.
 * A listing that has sold reads *Active* everywhere else until the sale is recorded, and the copies
 * in it are still in every other listing they are in.
 *
 * `warning`: it is a deadline set by someone else that can still be met — the buyer is waiting, and
 * on an unpaid order so is the money. The double sale it can turn into is reported beside it as
 * `offer-platform-sale-conflict`, in red, which is where the two are graded apart.
 *
 * The row says which order it is and whether Allegro reports it paid, because those ask for
 * different things: an unpaid order may still fall through, a paid one is only waiting on the books.
 *
 * Exported because the Dashboard's Sales section shows the same group (#1809) — read here, handed
 * over with `dashboardGroupFromBell`, so the bell and the dashboard cannot disagree (ADR-0067).
 */
export async function platformSaleGroup(
  ownerId: string,
  collectionId: string,
  limit: number
): Promise<LoadedGroup> {
  const sold = await offersWithPlatformSale(ownerId, collectionId, limit);
  return {
    id: "offer-platform-sale" as const,
    title: "Sold on Allegro, no sale recorded",
    severity: "warning" as const,
    count: sold.total,
    items: sold.offers.map((offer) => ({
      key: offer.offerId,
      label: offer.label,
      detail: `${offer.platformName} · order ${offer.orderId} · ${offer.paymentStatus === "paid" ? "paid" : "not paid"}`,
      // When it was bought — what the row is about, and what the panel ages.
      at: offer.boughtAt.toISOString(),
      href: `offers/${offer.offerId}`,
    })),
    // The offers list' own chip, so "see all" is the same set counted here. The worklist is
    // where the sale is actually recorded, and each row links to its own offer on the way.
    href: "offers?platformSale=1",
  };
}

const platformSaleProvider: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    return [await platformSaleGroup(ownerId, collectionId, limit)];
  },
};

/**
 * Live listings changed since they were posted (#542).
 *
 * The other half of *Needs action*: `offer-sold-elsewhere` is a listing selling something that has
 * gone, this is a listing selling something that has changed. Both are a marketplace entry that no
 * longer describes the goods, and both are only ever put right by the collector going back to the
 * platform — which is exactly why the offers list gave them one chip rather than two.
 *
 * `warning`, one grade below that pair, and the line is the same one drawn everywhere else here: no
 * double sale is possible. A wrong listing costs a sale, or sells at a figure you have since moved —
 * real money, and it can still be put right, which is how a lot closing tonight is graded too. What
 * makes it worth a row at all is that **nothing else will ever mention it**: no marketplace tells
 * this app its listing is stale, and the flag has no expiry, so a listing left wrong stays wrong
 * until somebody looks.
 *
 * A **backlog rather than news**, so unlike the notice groups it is read oldest-divergence-first and
 * the row's instant is when it started diverging, not when it was last touched.
 */
const listingChangedProvider: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    const changed = await offersWithChangedListing(ownerId, collectionId, limit);
    return [
      {
        id: "offer-listing-changed" as const,
        title: "Changed since listed",
        severity: "warning" as const,
        count: changed.total,
        items: changed.offers.map((offer) => ({
          key: offer.offerId,
          label: offer.label,
          // A paused listing is still on the platform — which is why it is flagged at all — but it
          // is not in front of buyers this minute, and that changes how urgent the row is. So is a
          // pending one (#1778), whose post is still waiting for approval.
          detail: `${offer.platformName}${offer.state === "paused" || offer.state === "pending" ? ` · ${offer.state}` : ""}`,
          at: offer.changedAt.toISOString(),
          href: `offers/${offer.offerId}`,
        })),
        // Its own narrowing rather than `needsAction=1`: the chip on the list selects both problems
        // (#542), and "see all" landing on a mixed list would not be the set this row counted.
        href: "offers?listingOutOfDate=1",
      },
    ];
  },
};

/**
 * Offers sold here through a sale on another platform whose listing is still up on their own (#2343).
 * `critical`, as a copy sold elsewhere is: the listing still offers what has gone, and a buyer there
 * can take it. Nothing ends it but the collector, on the platform, and **Listing closed** here. A
 * backlog, oldest first.
 */
const listingToCloseProvider: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    const toClose = await offersWithListingToClose(ownerId, collectionId, limit);
    return [
      {
        id: "offer-listing-to-close" as const,
        title: "Sold — listing still up",
        severity: "critical" as const,
        count: toClose.total,
        items: toClose.offers.map((offer) => ({
          key: offer.offerId,
          label: offer.label,
          detail: `close on ${offer.platformName}`,
          at: offer.soldAt.toISOString(),
          href: `offers/${offer.offerId}`,
        })),
        href: "offers?needsAction=1",
      },
    ];
  },
};

/**
 * Mail given up on after its last retry (#1372). `warning`: nothing is broken in the collection, but
 * whatever the message was about — a lot closing today — will be missed if nobody looks. Read on
 * Settings → Email, whose opening is what takes it off this list (the bidding notice's rule, #481).
 */
const mailProvider: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    const failed = await unseenFailedMail(ownerId, collectionId, limit);
    return [
      {
        id: "mail-undelivered" as const,
        title: "Email not delivered",
        severity: "warning" as const,
        count: failed.total,
        items: failed.messages.map((message) => ({
          key: message.id,
          label: message.subject,
          detail: message.lastError,
          at: message.failedAt?.toISOString() ?? null,
          href: "settings?tab=email",
        })),
        href: "settings?tab=email",
      },
    ];
  },
};

/**
 * Card scans (#1567). Preparing an uploaded scan runs in the background, one at a time, and the
 * collector may have gone elsewhere by the time it fails — so this is where they learn it could not
 * be prepared. It is `warning`: the scan is waiting on a decision only the collector can take (try
 * again, or throw it away), and nothing else will mention it.
 *
 * **A scan that is ready to cut raises nothing** (#1675, amending #1567). Scans go up many at a time
 * (#1568), so a group of them filled the panel with work that needs no action anywhere but the
 * purchase itself, where each card already offers *Review the front cut*. Being derived on read,
 * the group took every notice it had raised with it.
 */
const scanProvider: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    const [failed, held] = await Promise.all([
      failedScanPreparations(ownerId, collectionId, limit),
      // A scan held as a lookalike of one already uploaded (#3273): *Upload anyway* or *Discard*.
      failedScanPreparations(ownerId, collectionId, limit, "held"),
    ]);
    const item = (upload: (typeof failed.uploads)[number]) => ({
      key: upload.id,
      label: upload.label,
      detail: upload.detail,
      at: upload.at?.toISOString() ?? null,
      href: `purchases/${upload.purchaseId}`,
    });
    return [
      {
        id: "scan-preparation-failed" as const,
        title: "Card scan could not be prepared",
        severity: "warning" as const,
        count: failed.total,
        items: failed.uploads.map(item),
        href: "purchases",
      },
      {
        id: "scan-duplicate-held" as const,
        title: "Card scan looks like one already uploaded",
        severity: "warning" as const,
        count: held.total,
        items: held.uploads.map(item),
        href: "purchases",
      },
    ];
  },
};

/**
 * Sales the agent API recorded, or added a line to, that the collector has not confirmed yet
 * (#1948). `info`: nothing is at risk — a marked sale counts and moves through its statuses like any
 * other — but an agent can read a buyer or a price wrong, and nothing else will point at what it
 * wrote. It lasts until the collector presses *Confirm*; editing the sale does not take it off.
 */
const saleReviewProvider: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    const marked = await salesToReview(ownerId, collectionId, limit);
    return [
      {
        id: "sale-api-review" as const,
        title: "Sales recorded by an agent, to review",
        severity: "info" as const,
        count: marked.total,
        items: marked.sales.map((sale) => ({
          key: sale.id,
          label: `${sale.buyerName ?? "Buyer unknown"} · s${sale.saleNo}`,
          // The latest thing the agent did, which is what the collector is being asked to check.
          detail: [sale.platformName, sale.apiReview.actions.at(-1)].filter(Boolean).join(" · "),
          at: sale.apiReview.at,
          href: `sales/${sale.id}`,
        })),
        // The Sales list's own chip, so "see all" is the same set counted here.
        href: "sales?toReview=1",
      },
    ];
  },
};

/**
 * Sales whose buyer marked the copy choice as final (#2910; the owner, 2026-12-08) and that are not
 * packed yet: the parcel can be packed now, without waiting for the buyer link's expiry. `info`:
 * nothing is at risk, it is good news the seller would otherwise only find by opening the sale. It
 * lasts until the sale is marked packed or the seller reopens the choice.
 */
const saleBuyerConfirmedProvider: ActionItemProvider = {
  async load({ ownerId, collectionId, limit }) {
    const confirmed = await salesWithConfirmedBuyerChoice(ownerId, collectionId, limit);
    return [
      {
        id: "sale-buyer-confirmed" as const,
        title: "Buyer confirmed the copy choice, ready to pack",
        severity: "info" as const,
        count: confirmed.total,
        items: confirmed.sales.map((sale) => ({
          key: sale.id,
          label: `${sale.buyerName ?? "Buyer unknown"} · s${sale.saleNo}`,
          detail: sale.platformName,
          at: sale.confirmedAt,
          href: `sales/${sale.id}`,
        })),
        href: "sales",
      },
    ];
  },
};

/**
 * The collector's own reports about the app in which they were asked something (#3640). `warning`:
 * somebody is waiting for them, and the report stands still until they answer. It goes with the answer,
 * which gives the report back the status it had. Nothing where the installation takes no feedback.
 */
const feedbackQuestionProvider: ActionItemProvider = {
  async load({ ownerId, limit }) {
    if (!feedbackEnabled()) return [];
    const waiting = await listOwnFeedbackReports(ownerId, { status: "waiting", limit, offset: 0 });
    return [
      {
        id: "feedback-question" as const,
        title: "Question about your feedback",
        severity: "warning" as const,
        count: waiting.total,
        items: waiting.reports.map((report) => ({
          key: report.id,
          label: feedbackExcerpt(report.message),
          detail: isFeedbackKind(report.kind) ? FEEDBACK_KIND_LABELS[report.kind] : report.kind,
          at: report.updatedAt.toISOString(),
          href: `feedback/${report.id}`,
        })),
        href: "feedback",
      },
    ];
  },
};

/** Provider order is only the tie-break — {@link SEVERITY_ORDER} decides what the panel leads with,
 * so a source's place in this list never quietly outranks a worse problem from another one. */
const PROVIDERS: ActionItemProvider[] = [
  auctionProvider,
  duplicateProvider,
  offerProvider,
  biddingProviders,
  endedAuctionProvider,
  platformSaleProvider,
  listingChangedProvider,
  listingToCloseProvider,
  mailProvider,
  scanProvider,
  saleReviewProvider,
  saleBuyerConfirmedProvider,
  feedbackQuestionProvider,
];

/**
 * Everything waiting on the collector in one collection.
 *
 * Providers run concurrently and each one authorizes its own read — every function they call takes
 * the owner and asserts it, so there is no unchecked path in here.
 */
export async function getActionItems(
  ownerId: string,
  collectionId: string,
  limit: number = DEFAULT_LIMIT
): Promise<ActionItemsResult> {
  const groups = (
    await Promise.all(PROVIDERS.map((p) => p.load({ ownerId, collectionId, limit })))
  )
    .flat()
    .filter((g) => g.count > 0)
    .map((g) => ({ ...g, collapsed: g.count > COLLAPSE_THRESHOLD }))
    // Stable, so provider order still separates two groups of equal weight.
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));

  return {
    total: groups.reduce((sum, g) => sum + g.count, 0),
    groups,
    // Sorted, so the first group *is* the worst thing waiting.
    severity: groups[0]?.severity ?? null,
  };
}
