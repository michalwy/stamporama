import "server-only";
import { candidateSetLabel } from "./candidate-set-rules";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { collectionDb, credentialDb, unlessClosed } from "./db-handles";
import { assertTradeOwner } from "./trade-access";
import { recordShareLinkMinted, recordShareLinkWithdrawn } from "./share-link-visits";
import { listTradeLinePage, type TradeLinePageItem } from "./trade-lines";
import { readTradeBalance, type TradeLineValueRead, type TradeRateRead } from "./trade-valuation";
import { isTradeSide, type TradeSide, type TradeStatus } from "./trade-rules";
import { readTradeLineFulfillments } from "./trade-realisation";
import type { TradeGroupHeading, TradeGroupLevel } from "./trade-grouping";
import { readCollectionAreas } from "./areas";
import { buildAreaVendorMaps, catalogLabel, formatStampCN } from "./area-vendor";
import { buyerMaterialLanguage, normalizeLanguage } from "./languages";
import { getCollectionLanguageChoices, setContactLanguage } from "./contacts";
import { tradeShareLabels, type TradeShareLabels } from "./trade-share-labels";
import { loadTradeShareNames, type NamePair, type TradeShareNames } from "./trade-share-translation";
import { loadIssuePrefixMap } from "./issue-prefix";
import {
  readShareAddress,
  sealShareToken,
  type ShareAddress,
} from "./share-address";
import {
  isTradeShareTokenShape,
  resolveTradeShareAccess,
  TRADE_SHARE_TOKEN_PREFIX,
  type TradeShareRefusal,
} from "./trade-share-rules";

// **The partner's copy of the list** (#640; ADR-0039 §9). The database half of the share link: what
// mints one, what a raw token resolves to, and what a resolved one may read.
//
// Two rules hold this module together and everything else in it follows from them.
//
// **The token names one trade, and nothing is ever read by any other key.** `verifyTradeShareToken`
// hands back a `TradeShareAccess` carrying the trade id it resolved to, and every read below takes
// that value rather than anything from a URL, a query string or a form. There is no path by which a
// second trade id, a collection id or a stamp id supplied by the reader reaches a `where` clause. So
// a leaked link exposes exactly the list the collector chose to hand over — the point the issue makes
// twice, and the one property that has to survive every later change to this file.
//
// **The payload is what is printed, and only what is printed.** The page is assembled here into
// display-ready strings rather than shipped as domain rows for a component to pick over. A give line
// is a copy the collection knows a great deal about — its number, where it is filed, what it cost —
// and none of that is the partner's business; the surest way to keep it out of the page is for it
// never to be in the payload. What the reader gets per line is what a collector would write on paper:
// the catalogue number, the stamp, the condition, how many, and (at the collector's choice) what it
// is worth.

const HASH_ALGO = "sha256";

/** SHA-256 hex of a raw token — what every lookup here runs on. The row also holds the token sealed
 *  (#681), for showing the collector their own address; that value is never a lookup key. */
function hashToken(rawToken: string): string {
  return createHash(HASH_ALGO).update(rawToken, "utf8").digest("hex");
}

/** Constant-time comparison of two hex digests of equal length. */
function hashesEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

// ── The collector's side ────────────────────────────────────────────────────────────────────────

/** A trade's share link as the collector's dialog reads it — including the address itself, which is
 *  the point of #681: a link the owner cannot see is a link they cannot send twice, check, or hand
 *  to a partner who lost it. `address` carries the token when it can be opened and the reason it
 *  cannot when it cannot; the hash is what resolves a request either way. */
export interface TradeShareLinkData {
  address: ShareAddress;
  showValues: boolean;
  expiresAt: string | null;
  createdAt: string;
  /** When the partner last opened it, or null if they never have. The only read receipt there is. */
  lastUsedAt: string | null;
}

export interface TradeShareOptions {
  showValues: boolean;
  /** Null is "no expiry", which is the default and the common case. */
  expiresAt: Date | null;
}

/** The columns the collector's side reads. One constant, so the three reads here cannot come to
 *  disagree about what a link is. */
const LINK_SELECT = {
  tokenSealed: true,
  showValues: true,
  expiresAt: true,
  createdAt: true,
  lastUsedAt: true,
} as const;

/** The link on a trade, or null when it has none. */
export async function readTradeShareLink(
  ownerId: string,
  collectionId: string,
  tradeId: string
): Promise<TradeShareLinkData | null> {
  await assertTradeOwner(ownerId, collectionId, tradeId);
  const row = await collectionDb(collectionId).tradeShareToken.findUnique({
    where: { tradeId },
    select: LINK_SELECT,
  });
  return row ? toLinkData(row) : null;
}

function toLinkData(row: {
  tokenSealed: string | null;
  showValues: boolean;
  expiresAt: Date | null;
  createdAt: Date;
  lastUsedAt: Date | null;
}): TradeShareLinkData {
  return {
    address: readShareAddress(row.tokenSealed),
    showValues: row.showValues,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}

/**
 * Mint the trade's link, replacing any it already had.
 *
 * **Minting and regenerating are one act**, because they are: a trade has one link, and asking for a
 * new one is asking for the old one to stop working. Written as an upsert on the unique `tradeId` so
 * there is never a window in which a trade has two live links, and the old hash is gone the moment
 * the new one lands.
 *
 * The raw token is **sealed** beside its hash (#681), so the address can be shown again afterwards —
 * see `share-address.ts` for why that bargain differs from `AssistantToken`'s. It is still
 * returned here, because the dialog that pressed the button has the address on screen before any
 * refetch lands.
 */
export async function createTradeShareToken(
  ownerId: string,
  collectionId: string,
  tradeId: string,
  options: TradeShareOptions
): Promise<{ token: string; record: TradeShareLinkData }> {
  await assertTradeOwner(ownerId, collectionId, tradeId);
  const rawToken = TRADE_SHARE_TOKEN_PREFIX + randomBytes(32).toString("base64url");
  const tokenHash = hashToken(rawToken);
  const tokenSealed = sealShareToken(rawToken);
  const row = await collectionDb(collectionId).$transaction(async (tx) => {
    // The history (#2557) in the same transaction: the previous link ends as replaced.
    await recordShareLinkMinted(tx, { collectionId, kind: "trade", subjectId: tradeId, tokenHash });
    return tx.tradeShareToken.upsert({
      where: { tradeId },
      create: {
        tradeId,
        tokenHash,
        tokenSealed,
        showValues: options.showValues,
        expiresAt: options.expiresAt,
      },
      update: {
        tokenHash,
        // Written on every regeneration, null included: a stale seal would show the collector the
        // address of the link they have just replaced.
        tokenSealed,
        showValues: options.showValues,
        expiresAt: options.expiresAt,
        // A regenerated link has never been opened. Carrying the old receipt over would have the
        // dialog report that a partner had read a list they cannot reach.
        lastUsedAt: null,
        createdAt: new Date(),
      },
      select: LINK_SELECT,
    });
  });
  return { token: rawToken, record: toLinkData(row) };
}

/**
 * Change what an existing link shows, without changing the address.
 *
 * Separate from minting because they are separate decisions: turning the figures off on a list the
 * partner is already reading must not also break their link. Refused when there is no link, rather
 * than quietly creating one — an option set on nothing is a setting the collector cannot see.
 */
export async function setTradeShareOptions(
  ownerId: string,
  collectionId: string,
  tradeId: string,
  options: TradeShareOptions
): Promise<TradeShareLinkData> {
  await assertTradeOwner(ownerId, collectionId, tradeId);
  const existing = await collectionDb(collectionId).tradeShareToken.findUnique({
    where: { tradeId },
    select: { id: true },
  });
  if (!existing) throw new Error("This trade has no share link.");
  const row = await collectionDb(collectionId).tradeShareToken.update({
    where: { tradeId },
    data: { showValues: options.showValues, expiresAt: options.expiresAt },
    select: LINK_SELECT,
  });
  return toLinkData(row);
}

/** Withdraw the link. The row is deleted rather than flagged: a revoked credential kept around is a
 *  credential someone can un-revoke, and there is nothing here worth an audit trail. */
/** The language the partner's page is in, as the collector's share dialog reads it (#2606). */
export interface TradeShareLanguage {
  /** The page's language: the partner's, else the collection's own. */
  language: string | null;
  /** The languages the selector offers — the ones the collection uses, the partner's own kept. */
  languages: string[];
  partnerName: string;
}

async function readTradePartnerLanguage(collectionId: string, tradeId: string) {
  const trade = await collectionDb(collectionId).trade.findUniqueOrThrow({
    where: { id: tradeId, collectionId },
    select: {
      partner: { select: { id: true, name: true, language: true } },
      collection: { select: { defaultLanguage: true } },
    },
  });
  return {
    partnerId: trade.partner.id,
    partnerName: trade.partner.name,
    partnerLanguage: normalizeLanguage(trade.partner.language),
    language: buyerMaterialLanguage(trade.partner.language, trade.collection.defaultLanguage),
  };
}

/**
 * The language a trade's shared page is in (#2606), and the choice the collector's dialog offers. A
 * trade is a material for its partner like a proposal is for its buyer (#2603): it opens in the
 * contact's language, else the collection's.
 */
export async function readTradeShareLanguage(
  ownerId: string,
  collectionId: string,
  tradeId: string
): Promise<TradeShareLanguage> {
  await assertTradeOwner(ownerId, collectionId, tradeId);
  const head = await readTradePartnerLanguage(collectionId, tradeId);
  return {
    language: head.language,
    languages: await getCollectionLanguageChoices(ownerId, collectionId, [head.language]),
    partnerName: head.partnerName,
  };
}

/**
 * Put the partner's page in another language (#2606). The choice is **saved on the partner's
 * contact**, so the next material for them opens in it too; there is no column on the trade or its
 * link, so the page the partner already holds follows at the same address. Only a language the
 * collection uses (or the one the partner already has) is taken. Returns the language now in force.
 */
export async function setTradeShareLanguage(
  ownerId: string,
  collectionId: string,
  tradeId: string,
  language: string
): Promise<string> {
  await assertTradeOwner(ownerId, collectionId, tradeId);
  const head = await readTradePartnerLanguage(collectionId, tradeId);
  const code = normalizeLanguage(language);
  const choices = await getCollectionLanguageChoices(ownerId, collectionId, [head.partnerLanguage]);
  if (!code || !choices.includes(code)) {
    throw new Error("That language is not one this collection uses. Add it to a platform or an album first.");
  }
  return (await setContactLanguage(ownerId, collectionId, head.partnerId, code)) ?? code;
}

export async function revokeTradeShareToken(
  ownerId: string,
  collectionId: string,
  tradeId: string
): Promise<void> {
  await assertTradeOwner(ownerId, collectionId, tradeId);
  await collectionDb(collectionId).$transaction(async (tx) => {
    await recordShareLinkWithdrawn(tx, { collectionId, kind: "trade", subjectId: tradeId });
    await tx.tradeShareToken.deleteMany({ where: { tradeId } });
  });
}

// ── The partner's side ──────────────────────────────────────────────────────────────────────────

/**
 * What a verified token authorises.
 *
 * The trade id in here is the **only** one any read below uses. It is resolved from the token's own
 * row, never from anything the reader supplied, which is what makes "nothing outside the named trade
 * is reachable" a property of the code rather than a promise.
 */
export interface TradeShareAccess {
  tradeId: string;
  /** The trade's owner. Reads reuse the collector's own domain functions, which are written to take
   *  one — the token acts as the owner **for this one trade**, and for nothing else. */
  ownerId: string;
  collectionId: string;
  showValues: boolean;
  status: TradeStatus;
}

/**
 * Resolve a raw token, or say why not.
 *
 * The prefix is checked before anything is hashed, so a crawler walking `/t/…` costs a string
 * comparison rather than a query. `lastUsedAt` is bumped on success — the collector's one signal that
 * the list was actually opened — and deliberately not on a refusal, which would turn a revoked link
 * into a way to keep touching the row.
 */
export async function verifyTradeShareToken(
  rawToken: string,
  options: { touch?: boolean; now?: Date } = {}
): Promise<{ ok: true; access: TradeShareAccess } | { ok: false; reason: TradeShareRefusal }> {
  const now = options.now ?? new Date();
  // The **page** is the visit; the thumbnails on it are not. One opened list writes one receipt, or
  // `lastUsedAt` would say more about how many pictures a trade carries than about being read.
  const touch = options.touch ?? true;
  const token = rawToken.trim();
  if (!isTradeShareTokenShape(token)) return { ok: false, reason: "unknown" };
  const hash = hashToken(token);
  // The link's own row, found by its hash, says which collection to act for from here on.
  const row = await credentialDb(hash).tradeShareToken.findUnique({
    where: { tokenHash: hash },
    select: { id: true, tokenHash: true, showValues: true, expiresAt: true, tradeId: true, collectionId: true },
  });
  if (!row?.collectionId || !hashesEqual(row.tokenHash, hash)) return { ok: false, reason: "unknown" };
  const { collectionId, tradeId } = row;

  const answer = await unlessClosed(() => collectionDb(collectionId).$transaction(async (tx) => {
    const trade = await tx.trade.findUnique({
      where: { id: tradeId, collectionId },
      select: { status: true, collection: { select: { ownerId: true } } },
    });
    if (!trade) return { ok: false, reason: "unknown" } as const;
    const status = trade.status as TradeStatus;
    const allowed = resolveTradeShareAccess({ expiresAt: row.expiresAt }, status, now);
    if (!allowed.ok) return allowed;
    if (touch) {
      await tx.tradeShareToken.updateMany({ where: { id: row.id, tokenHash: hash }, data: { lastUsedAt: now } });
    }
    return {
      ok: true,
      access: {
        tradeId,
        ownerId: trade.collection.ownerId,
        collectionId,
        showValues: row.showValues,
        status,
      },
    } as const;
  }));
  return answer ?? { ok: false, reason: "unknown" };
}

/**
 * Whether a photo may be served through this token.
 *
 * The same scoping rule as everything else: a picture is reachable when a line **of this trade**
 * points at the thing it hangs on — a copy on the give side, or the stamp a receive line names, whose
 * pictures are the collection's own (the partner has photographed nothing). Asked as one query
 * anchored on the photo, so a trade with two thousand lines does not turn into a two-thousand-item
 * `IN` list on every thumbnail.
 */
export async function canServeTradeSharePhoto(
  access: TradeShareAccess,
  photoId: string
): Promise<boolean> {
  const photo = await collectionDb(access.collectionId).photo.findFirst({
    where: {
      id: photoId,
      OR: [
        { item: { tradeLines: { some: { tradeId: access.tradeId, side: "give" } } } },
        { stamp: { tradeLines: { some: { tradeId: access.tradeId, side: "receive" } } } },
      ],
    },
    select: { id: true },
  });
  return photo !== null;
}

// ── The page ────────────────────────────────────────────────────────────────────────────────────

/**
 * How many lines of one side of one section the page will print.
 *
 * A cap, and a stated one: the page is one server render with every row in it, because a partner
 * printing the list needs the whole list on the paper — endless scroll would print whatever happened
 * to be loaded. Real exchanges run to tens of lines and this is far above them, but a silent
 * truncation would read as "that is all of it", so a side that hits the cap says so on the page.
 */
export const TRADE_SHARE_SIDE_LIMIT = 500;

/** One line's figure, per piece, with where it came from. */
export interface TradeShareValueView {
  amount: number;
  currency: string;
  /** The book behind this one figure, printed only where the header cannot say it for every line —
   *  the fallback valuation, where each line may have been read in a different catalogue, and the
   *  odd line the two sides agreed to look up in a different publisher's. */
  attribution: string | null;
  /** An unknown-variant rollup (#238) — a real figure, and an estimate, and says so. */
  uncertain: boolean;
  /** The collector's own typed figure rather than a published price. Marked wherever it is shown, so
   *  a printed list cannot present one as the other. */
  manual: boolean;
}

/** One line as the partner reads it. Everything here is meant to be printed; nothing here is an
 *  internal handle. */
export interface TradeShareLineView {
  lineId: string;
  /** The heading keys this row sits under, outermost first — empty when the list is flat. */
  path: string[];
  /** The primary vendor's number for the stamp's area, prefixed as every other stamp surface prints
   *  it (#357/#377), so the partner's copy and the collector's screen say the same string. */
  primaryNumber: string | null;
  otherNumbers: string[];
  name: string | null;
  areaPath: string | null;
  issueLabel: string | null;
  issuedDay: number | null;
  issuedMonth: number | null;
  issuedYear: number | null;
  /** Null for a piece, which has no condition (#2383); the line names none. */
  condition: string | null;
  certificate: string | null;
  format: string | null;
  quantity: number;
  /** The variant is not pinned down — "one of these, which one is not recorded". Shown because it is
   *  exactly the kind of thing a partner would otherwise discover in the envelope. */
  unknownVariant: boolean;
  /** Addressed through the token's own photo route; the ids mean nothing without it. */
  photoIds: string[];
  value: TradeShareValueView | null;
  /**
   * **What changed since the handshake** (#642), or null for nothing to say.
   *
   * A neutral word — *Withdrawn*, *Never arrived* — because the collector's own per-side wording
   * (*I withdrew it*) would be a lie read from this end of the table, and the two sides are already
   * headed by name here. A line that went as agreed prints nothing: what a partner opens this page
   * for after the handshake is what has **changed**, and a mark on every unchanged line would bury
   * the two that did.
   *
   * The figures beside it are untouched. What was agreed is what was agreed, and this is what is
   * recorded against it.
   */
  realisation: string | null;
}

/** One side's tally. Pieces and lines are counted apart — three lines can be thirty stamps. */
export interface TradeShareTotalsView {
  lines: number;
  pieces: number;
  /** Null when the link hides figures. Missing figures are **counted, never summed as zero**. */
  value: number | null;
  valueMissing: number;
}

export interface TradeShareSideView {
  side: TradeSide;
  /** Who the material comes from, by name — see `tradeShareSideHeading`. */
  heading: string;
  lines: TradeShareLineView[];
  headings: Record<string, TradeGroupHeading>;
  totals: TradeShareTotalsView;
  /** True when the side ran past {@link TRADE_SHARE_SIDE_LIMIT} and the page is not the whole list. */
  truncated: boolean;
}

export interface TradeShareSectionView {
  id: string;
  name: string;
  sides: TradeShareSideView[];
  /** The Colnect lists **this part** of the exchange is about (#645; re-parented in #680), grouped
   *  by side over the two columns below. Empty on a section that names none. */
  colnectLists: TradeShareColnectListView[];
}

export interface TradeShareView {
  tradeNo: number;
  /** The collection the list comes from, which is how the partner knows whose it is. */
  collectorName: string;
  partnerName: string;
  /** The language the page is in (#2606): the partner's, else the collection's own. Its own words
   *  come from `trade-share-labels.ts`; every name on it is already in it where the collection has a
   *  translation, and in the collection's own wording where it has none. */
  language: string | null;
  status: TradeStatus;
  statusLabel: string;
  showValues: boolean;
  /**
   * What the figures are, or null when the link hides them.
   *
   * `agreed` is the catalogue both sides named, in the trade's currency, and the book is stated once
   * here rather than on every line. `own` is the fallback — the collector's own valuation, in the
   * collection's base currency, with each line saying which book it was read in, because a column of
   * numbers out of different books with nothing to say so cannot be read.
   */
  valuation: {
    kind: "agreed" | "own";
    currency: string;
    catalogName: string | null;
    /** The rates the figures were converted through, with the day each was taken. Usually empty —
     *  most lists are single-currency — and printed as a footnote when it is not. */
    rates: TradeRateRead[];
    /** The figures are the ones both sides shook hands on, not today's. */
    frozen: boolean;
  } | null;
  levels: TradeGroupLevel[];
  sections: TradeShareSectionView[];
  totals: { give: TradeShareTotalsView; receive: TradeShareTotalsView };
}

/** One Colnect list as the partner's page prints it — an address and what to call it. It hangs off
 *  the section it was imported into (#680), which is where its stamps are; the side decides which of
 *  the two columns it is printed over. Printed for the partner above all: they are reading a list of
 *  stamps they wrote themselves, and this is their way back to their own copy of it. */
export interface TradeShareColnectListView {
  url: string;
  /** Blank where the collector named none, which the page prints as the bare address. */
  label: string;
  side: TradeSide;
}

/**
 * Assemble the partner's page.
 *
 * Everything is read for the **one** trade the token resolved to, through the collector's own domain
 * functions rather than a second set of queries: `listTradeLinePage` arranges and counts a side
 * exactly as the trade screen's column does, and `readTradeBalance` values it exactly as the balance
 * panel does. That is the point — a partner reading a figure the collector cannot see on their own
 * screen would be reading a different trade.
 *
 * What differs is the **shape of the answer**, not the answer: the whole side comes back in one go
 * rather than a page at a time (a printed list is not scrolled), and the rows are reduced to what is
 * printed on the way out.
 */
export async function readTradeShareView(
  access: TradeShareAccess,
  levels: readonly TradeGroupLevel[]
): Promise<TradeShareView | null> {
  const trade = await collectionDb(access.collectionId).trade.findUnique({
    where: { id: access.tradeId },
    select: {
      id: true,
      tradeNo: true,
      status: true,
      partner: { select: { name: true, language: true } },
      collection: { select: { name: true, defaultLanguage: true } },
      sections: {
        orderBy: [{ position: "asc" }, { name: "asc" }],
        select: {
          id: true,
          name: true,
          colnectLists: {
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
            select: { url: true, label: true, side: true },
          },
        },
      },
    },
  });
  if (!trade) return null;

  // The partner's language, else the collection's (#2606) — read live off the contact, so choosing
  // another in the collector's share dialog moves the page the partner already holds, at the same
  // address.
  const language = buyerMaterialLanguage(trade.partner.language, trade.collection.defaultLanguage);
  const words = tradeShareLabels(language);

  const [balance, areas, issuePrefixes, fulfillments] = await Promise.all([
    // The figures are read once for the whole trade — the balance engine's own rule, since the totals
    // and the lines have to come off one set of numbers taken at one moment.
    access.showValues ? readTradeBalance(access.ownerId, access.collectionId, access.tradeId) : null,
    readCollectionAreas(access.collectionId),
    loadIssuePrefixMap(access.collectionId),
    // **What the partner is shown to have changed** (#642). One read over the trade's own lines,
    // beside the figures rather than folded into them: a verdict changes no figure, and the totals
    // below stay the agreed ones because the agreement is what it is.
    readTradeLineFulfillments(access.collectionId, access.tradeId),
  ]);
  const byLine = new Map<string, TradeLineValueRead>(
    (balance?.lines ?? []).map((line) => [line.lineId, line])
  );
  // Which of the two valuations the page prints, decided once: the agreed catalogue when the trade
  // names one, the collector's own when it does not. Never both — they are two units and merging
  // them is the failure ADR-0039 §7 exists to prevent.
  const kind: "agreed" | "own" = balance?.agreedCatalogVendorId ? "agreed" : "own";
  const currency = balance ? (kind === "agreed" ? balance.tradeCurrency : balance.baseCurrency) : "";

  const maps = buildAreaVendorMaps(areas, issuePrefixes);

  function realisationOf(lineId: string): string | null {
    const fulfillment = fulfillments.get(lineId)?.fulfillment;
    if (fulfillment === "withdrawn") return words.withdrawn;
    if (fulfillment === "missing") return words.neverArrived;
    return null;
  }

  /** The figure a line contributes, in the printed valuation — the same choice `valueOf` makes, so a
   *  total and the rows under it can never disagree about which of the two books they are in. */
  function amountOf(read: TradeLineValueRead): number | null {
    return kind === "agreed" ? read.agreed : read.own;
  }

  // Side totals are summed over **every** line of the side, not over the rows printed: a side that
  // ran past the cap still states what the whole of it is worth, and a total that quietly counted
  // only the first five hundred would be a figure nobody could reproduce.
  const sideValues = new Map<string, { value: number; missing: number }>();
  for (const read of balance?.lines ?? []) {
    const key = `${read.sectionId}:${read.side}`;
    const bucket = sideValues.get(key) ?? { value: 0, missing: 0 };
    const amount = amountOf(read);
    if (amount === null) bucket.missing += 1;
    else bucket.value += amount * read.quantity;
    sideValues.set(key, bucket);
  }

  function valueOf(lineId: string): TradeShareValueView | null {
    const read = byLine.get(lineId);
    if (!read) return null;
    const amount = amountOf(read);
    if (amount === null) return null;
    return {
      amount,
      currency,
      // In the agreed valuation the header names the book for every line, so the only attribution
      // worth the space is the line that was deliberately read somewhere else.
      attribution:
        kind === "agreed"
          ? read.catalogVendorName
          : catalogAttribution(read.ownCatalogName, read.ownEditionYear),
      uncertain: kind === "agreed" ? read.agreedUncertain : read.ownUncertain,
      manual: kind === "agreed" ? read.agreedManual : read.ownManual,
    };
  }

  // Every side read first, so the names on all of them are translated in one read (#2606). The two
  // sides of a section are read side by side, the sections one after another.
  const pages: { sectionId: string; side: TradeSide; page: Awaited<ReturnType<typeof listTradeLinePage>> }[] = [];
  for (const section of trade.sections) {
    const both = (["give", "receive"] as const).map(async (side) => {
      const page = await listTradeLinePage(access.ownerId, access.collectionId, access.tradeId, {
        sectionId: section.id,
        side,
        levels,
        pageSize: TRADE_SHARE_SIDE_LIMIT,
      });
      return { sectionId: section.id, side, page };
    });
    pages.push(...(await Promise.all(both)));
  }
  const subjects = pages.flatMap(({ page }) => page.items.map(lineSubject));
  const names = await loadTradeShareNames(access.collectionId, areas, trade.collection.defaultLanguage, language, {
    stampIds: subjects.flatMap((s) => [s.stampId, ...s.candidateStampIds]),
    issueIds: subjects.flatMap((s) => (s.issueId ? [s.issueId] : [])),
    conditionIds: subjects.flatMap((s) => (s.conditionId ? [s.conditionId] : [])),
    certificateStatusIds: subjects.flatMap((s) => (s.certificateStatusId ? [s.certificateStatusId] : [])),
    formatIds: subjects.flatMap((s) => (s.formatId ? [s.formatId] : [])),
  });

  const sections: TradeShareSectionView[] = [];
  for (const section of trade.sections) {
    const sides: TradeShareSideView[] = [];
    for (const { side, page } of pages.filter((p) => p.sectionId === section.id)) {
      const lines = page.items.map((item) =>
        toShareLine(item, maps, names, words, valueOf, realisationOf)
      );
      sides.push({
        side,
        // Headed by name, never by *give* and *receive* (`tradeShareSideHeading`), in the page's words.
        heading: words.from(side === "give" ? trade.collection.name : trade.partner.name),
        lines,
        headings: relabelHeadings(page.headings, names, words),
        totals: tallySide(
          page.total,
          page.pieces,
          access.showValues ? (sideValues.get(`${section.id}:${side}`) ?? EMPTY_SIDE_VALUE) : null
        ),
        truncated: page.nextCursor !== null,
      });
    }
    sections.push({
      id: section.id,
      name: section.name,
      sides,
      colnectLists: section.colnectLists.map((list) => ({
        url: list.url,
        label: list.label,
        side: isTradeSide(list.side) ? list.side : "give",
      })),
    });
  }

  const flatSides = sections.flatMap((s) => s.sides);
  return {
    tradeNo: trade.tradeNo,
    collectorName: trade.collection.name,
    partnerName: trade.partner.name,
    language: normalizeLanguage(language),
    status: trade.status as TradeStatus,
    statusLabel: words.status[trade.status as TradeStatus],
    showValues: access.showValues,
    valuation: balance
      ? {
          kind,
          currency,
          catalogName: kind === "agreed" ? balance.agreedCatalogVendorName : null,
          // Only the rates that actually convert into the printed unit. A trade converts toward two
          // targets and a note listing the other one's would be a rate for a figure not on the page.
          rates: balance.rates.filter((rate) => rate.toCurrency === currency),
          frozen: balance.frozen,
        }
      : null,
    levels: [...levels],
    sections,
    totals: {
      give: sumTotals(flatSides.filter((s) => s.side === "give").map((s) => s.totals)),
      receive: sumTotals(flatSides.filter((s) => s.side === "receive").map((s) => s.totals)),
    },
  };
}

/** `Fischer 2024` — the book and the edition it was read at, which is what makes a column of figures
 *  out of several catalogues readable at all. */
function catalogAttribution(name: string | null, year: number | null): string | null {
  if (!name) return null;
  return year ? `${name} ${year}` : name;
}

const EMPTY_SIDE_VALUE = { value: 0, missing: 0 };

/** A side's tally. Every figure in it describes the **whole** side — the counts come from the page's
 *  own totals and the money from the balance read, neither of them from the rows printed — so a side
 *  that ran past the cap still states how long it is and what it is worth. */
function tallySide(
  total: number,
  pieces: number,
  money: { value: number; missing: number } | null
): TradeShareTotalsView {
  if (!money) return { lines: total, pieces, value: null, valueMissing: 0 };
  return {
    lines: total,
    pieces,
    value: Math.round(money.value * 100) / 100,
    valueMissing: money.missing,
  };
}

function sumTotals(all: readonly TradeShareTotalsView[]): TradeShareTotalsView {
  const out: TradeShareTotalsView = { lines: 0, pieces: 0, value: null, valueMissing: 0 };
  for (const t of all) {
    out.lines += t.lines;
    out.pieces += t.pieces;
    out.valueMissing += t.valueMissing;
    if (t.value !== null) out.value = Math.round(((out.value ?? 0) + t.value) * 100) / 100;
  }
  return out;
}

/**
 * One row of either side, reduced to what the partner's page prints.
 *
 * The two sides arrive as different things — a copy the collection holds, and a description of
 * material in nobody's inventory — and this is the one place they are made to read alike. That is
 * right here and wrong on the collector's screen, where the asymmetry *is* the model showing through
 * (a copy has a number, a location and a cost basis; a description has none of it). On the partner's
 * page none of that exists to show: both sides are simply stamps, described the way a collector would
 * write them on a list, and the copy's internal handles are dropped here rather than merely left
 * undrawn — a field absent from the payload cannot be printed by a later edit to the page.
 */
function toShareLine(
  item: TradeLinePageItem,
  maps: ReturnType<typeof buildAreaVendorMaps>,
  names: TradeShareNames,
  words: TradeShareLabels,
  valueOf: (lineId: string) => TradeShareValueView | null,
  realisationOf: (lineId: string) => string | null
): TradeShareLineView {
  const source = lineSubject(item);

  const primaryVendorId = source.areaId
    ? (maps.primaryVendorByArea.get(source.areaId) ?? null)
    : null;
  const vendorMap = maps.vendorMapFor(source.areaId, source.issueId);
  const primary =
    source.catalogNumbers.find((cn) => cn.catalogVendorId === primaryVendorId) ?? null;

  // A copy that is one of several stamps (#1651) is named as the set — the partner reads *123aI or
  // 123bI*, never the one it happens to be filed under — and marked as not pinned down.
  const candidates = source.candidates;
  const candidateLabel = candidates
    ? candidateSetLabel(
        candidates.map((c) =>
          catalogLabel(
            {
              areaId: c.areaId,
              issueId: c.issueId,
              catalogNumbers: c.catalogNumbers,
              name: names.stamp(c.stampId, c.stampName),
            },
            maps
          )
        )
      )
    : null;

  // Every name in the page's language where the collection has it in it (#2606).
  const condition = names.condition(source.conditionId, source.condition);
  const certificate = names.certificate(source.certificateStatusId, source.certificate);
  const format = names.format(source.formatId, source.format);

  return {
    lineId: item.lineId,
    path: item.path,
    primaryNumber:
      candidateLabel ??
      (primary ? formatStampCN(primary.number, vendorMap.get(primary.catalogVendorId)) : null),
    otherNumbers: candidates
      ? []
      : source.catalogNumbers
          .filter((cn) => cn !== primary)
          .map((cn) => formatStampCN(cn.number, vendorMap.get(cn.catalogVendorId))),
    name: names.stamp(source.stampId, source.name),
    areaPath: names.areaPath(source.areaId),
    issueLabel: issueLabelOf(names.issue(source.issueId, source.issueName), source.issueYear),
    issuedDay: source.issuedDay,
    issuedMonth: source.issuedMonth,
    issuedYear: source.issuedYear,
    condition: condition.abbreviation || condition.name,
    certificate: certificate.name,
    format: format.abbreviation || format.name,
    quantity: source.quantity,
    unknownVariant: source.unknownVariant || candidates !== null,
    photoIds: source.photos.map((photo) => photo.id),
    value: valueOf(item.lineId),
    realisation: realisationOf(item.lineId),
  };
}

/** What either side's row says about its stamp, with the ids its names are translated by. */
function lineSubject(item: TradeLinePageItem) {
  const row = item.side === "give" ? item.copy : item.line;
  const candidates = item.side === "give" && item.copy.candidates.length > 1 ? item.copy.candidates : null;
  return {
    stampId: row.stampId,
    candidates,
    candidateStampIds: (candidates ?? []).map((c) => c.stampId),
    catalogNumbers: row.catalogNumbers,
    name: row.stampName,
    areaId: row.areaId,
    issueId: row.issueId,
    issueName: row.issueName,
    issueYear: row.issueYear,
    issuedDay: row.issuedDay,
    issuedMonth: row.issuedMonth,
    issuedYear: row.issuedYear,
    conditionId: row.conditionId,
    condition: { name: row.conditionName || null, abbreviation: row.conditionAbbreviation || null } as NamePair,
    certificateStatusId: row.certificateStatusId,
    certificate: {
      name: row.certificateStatusName,
      abbreviation: item.side === "receive" ? item.line.certificateStatusAbbreviation : null,
    } as NamePair,
    formatId: row.formatId,
    format: { name: row.formatName || null, abbreviation: row.formatAbbreviation || null } as NamePair,
    // A give line is one copy, always — a multiple is one copy in one format, never N singles.
    quantity: item.side === "give" ? 1 : item.line.quantity,
    unknownVariant: row.unknownVariant,
    photos: row.photos,
  };
}

/**
 * The arrangement's headings in the page's language (#2606). The grouping itself is the collector's
 * screen's own (`arrangeByGroups`) and is left alone — only what a heading *says* changes: its area,
 * series, condition and certificate names, and the words for a group with none.
 *
 * A heading's key ends in its level and its bucket's id, which is all that is needed to name it again.
 */
function relabelHeadings(
  headings: Record<string, TradeGroupHeading>,
  names: TradeShareNames,
  words: TradeShareLabels
): Record<string, TradeGroupHeading> {
  const out: Record<string, TradeGroupHeading> = {};
  for (const [key, heading] of Object.entries(headings)) {
    const segment = key.slice(key.lastIndexOf("/") + 1);
    const id = segment.slice(segment.indexOf(":") + 1);
    out[key] = { ...heading, ...relabel(heading, id, names, words) };
  }
  return out;
}

function relabel(
  heading: TradeGroupHeading,
  id: string,
  names: TradeShareNames,
  words: TradeShareLabels
): Pick<TradeGroupHeading, "label" | "detail"> {
  const none = id === "__none__";
  switch (heading.level) {
    case "area":
      return { label: (none ? null : names.areaPath(id)) || words.noArea, detail: null };
    case "year":
      return { label: none ? words.noYear : heading.label, detail: heading.detail };
    case "issue":
      if (none) return { label: words.noIssue, detail: heading.detail };
      return { label: names.issue(id, heading.label === "(unnamed issue)" ? null : heading.label) ?? words.unnamedIssue, detail: heading.detail };
    case "condition": {
      // `${conditionId}:${certificateStatusId}` — a piece has no condition (#2383), keyed `null`.
      const [conditionId, certificateId] = id.split(":");
      const condition = conditionId === "null" ? null : names.conditionById(conditionId);
      const conditionAbbr = condition?.abbreviation ?? words.noCondition;
      const conditionName = condition?.name ?? words.noCondition;
      const certificate =
        certificateId && certificateId !== "__none__" ? names.certificateById(certificateId) : null;
      if (!certificate?.abbreviation) return { label: conditionAbbr, detail: conditionName };
      return {
        label: `${conditionAbbr} + ${certificate.abbreviation}`,
        detail: `${conditionName} · ${certificate.name}`,
      };
    }
  }
}

/** `Chopin (1949)`, or whichever half of it there is. */
function issueLabelOf(name: string | null, year: number | null): string | null {
  if (name && year) return `${name} (${year})`;
  return name ?? (year ? String(year) : null);
}
