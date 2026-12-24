import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { AllegroListingSection, AllegroSectionContext } from "./allegro-listing-task";
import type { AllegroOfferListingConfig } from "./allegro-offer-listing";
import type { ColnectMessageTarget } from "./colnect-buyer-message-rules";
import type { ColnectGrade } from "./colnect-conditions";
import type { OfferColnectMarketInput } from "./colnect-market";
import type { OfferColnectMarket } from "./colnect-market-rules";
import type { CollisionListingOffer, ColnectEntryPeer } from "./colnect-offer-collisions";
import type { ColnectParentItem } from "./colnect-parent-item";
import type { DbTransaction } from "./db";
import type { DelcampeOfferListingConfig } from "./delcampe-offer-listing";
import type { FacebookKitLot, FacebookOfferKit, FacebookOfferResolution } from "./facebook-auctions";
import type { OfferPhotoRun } from "./offer-photo-generation";
import type { OfferListingType } from "./offer-rules";
import type { UnrecordedPlatformSale } from "./offers/needs-action";
import type { JobClass } from "./platform/job-classes";
import type { JobsOf } from "./platform/shared-queue";

// The server-side registry of the platform modules (#3311, #3313, ADR-0093) — the half of
// `platform-modules.ts` that reaches the database.
//
// `platform-modules.ts` says which marketplace a `Platform` is, purely. This file says what a
// marketplace **does on the server for the offers and sales cores**: a marketplace module registers
// the handlers it has, and the cores call the registry instead of importing a marketplace's files.
// That is the direction the module map wants (ADR-0092): a marketplace (layer 5) imports the offers
// core (layer 4), never the other way round, so the core names no platform's file.
//
// **How a marketplace registers.** It exports one `ServerPlatformModule` from a file of its own
// (`allegro-server-module.ts`, `colnect-server-module.ts`, `delcampe-server-module.ts`,
// `facebook-server-module.ts`), and `platform-module-list.ts` lists it. The list is the registry's
// content, a table read top to bottom like the job list in `instrumentation-node.ts` — nothing
// registers itself as a side effect of being imported, because nothing guarantees a marketplace's
// file was imported before the core runs.
//
// **How the cores reach the list.** On demand: `serverPlatformModules()` loads
// `platform-module-list.ts` with `import()` when it is called. The list imports every marketplace,
// and every marketplace imports the offers core, so a static import from the core would close that
// circle at module load (#658) and would be the upward import the boundary test refuses. Loaded on
// demand, the list is there in every process that runs the core — a request, a job, a test — with
// nothing to install first, and it is never held in a variable here, so a file edited under the
// development server is the one that runs. This is the **only** file of the cores' side that loads
// a marketplace, and `tests/unit/lazy-imports.test.ts` keeps it so.
//
// **A marketplace's pure rule is a handler too**, wherever the core that needs it can wait for the
// list: a grade looked up, a link built, the sale code of an address. Asking for the group is the
// one step that waits; its pure members answer at once, so a function that is not `async` takes
// the handlers it needs from its caller. The cores' server code therefore imports no file of a
// marketplace, and `MARKETPLACE_NAMED_FROM_CORE` in `modules.ts` is empty (#3313). The one pure file
// read without the registry is `colnect-market-rules.ts`, a shared contract: `pricing-facts.ts` reads
// a kept market read in the browser too, where this file does not reach.
//
// This file itself imports nothing at run time: the types below are erased. That is what lets any
// module import it (`SHARED_CONTRACTS` in `modules.ts`).

/**
 * What the offers core asks of the marketplace that sells **lots of a post in a group** (Facebook,
 * ADR-0061): its posts, its group auctions and quick buys, and the captioned lot photos. Each member
 * is one call the core made by name until #3311, with the same arguments and the same answer; when
 * it is called, and what the caller has checked first, is said where it is called.
 */
export interface GroupPostHandlers {
  // ── An offer in a group ──

  /** The group half of an offer being created or edited on `platform`: the group it names, and the
   *  defaults a new offer starts from. Everything null off the module's platform. */
  resolveOffer(
    collectionId: string,
    platform: { id: string; platformModule: string | null },
    input: { facebookGroupId?: string | null; bidIncrement?: string | null },
    mode: { create: boolean; currentGroupId?: string | null }
  ): Promise<FacebookOfferResolution>;

  /** Why these copies cannot go into a group auction, or null: each already in another one that is
   *  up (ADR-0061 §5). `excludeOfferId` is the auction being composed or activated. */
  auctionRefusal(
    collectionId: string,
    excludeOfferId: string | null,
    itemIds: readonly string[]
  ): Promise<string | null>;

  /** Why a lot of a post cannot become `listingType` while it stays in the post (#1671), or null. */
  lotTypeRefusal(
    collectionId: string,
    postId: string,
    offerId: string,
    listingType: OfferListingType
  ): Promise<string | null>;

  // ── A post and its lots ──

  /** Take an offer out of its post, inside the caller's transaction: the lots after it move up and a
   *  post left with none goes. A no-op for an offer in no post. */
  detachLot(tx: DbTransaction, offerId: string): Promise<void>;

  /** Make these offers the lots of a new post, inside the caller's transaction (#2030). */
  writePost(
    tx: DbTransaction,
    collectionId: string,
    offerIds: readonly string[],
    title: string,
    options?: { allowOneLot?: boolean }
  ): Promise<{ postId: string; postNo: number }>;

  /** Keep the post text these offers go up with (#1800). Offers off the module's platform are
   *  skipped; `onlyUnfrozen` leaves a lot that already has its text kept as it is. */
  freezePostText(
    collectionId: string,
    offerIds: readonly string[],
    options: { onlyUnfrozen: boolean }
  ): Promise<unknown>;

  /** The card an offer's own screen draws its post kit from (#1544), or null. */
  readOfferKit(collectionId: string, offerId: string): Promise<FacebookOfferKit | null>;

  /** These offers as a post's kit reads its lots — the titles a lot group's tools start from. */
  readKitLots(collectionId: string, where: Prisma.OfferWhereInput): Promise<FacebookKitLot[]>;

  // ── A proposal made from a post (#2602) ──

  /** The proposal made from the post that is still open, or null. */
  readOpenProposal(
    db: Pick<DbTransaction, "proposal">,
    postId: string
  ): Promise<{ id: string; proposalNo: number; status: string; contactName: string } | null>;

  /** Bring the open proposal made from the post into line with the post's lots, inside the caller's
   *  transaction. Throws when that proposal has been sent. */
  syncProposalLots(tx: DbTransaction, postId: string): Promise<void>;

  // ── The groups' settings the cores read, and a sale there (#3313) ──

  /** Each group's refresh threshold for quick buys (#1718), by group id: its own, or the platform's
   *  it follows. A group stating none is not in the answer. */
  readRefreshThresholds(collectionId: string): Promise<Map<string, number>>;

  /** The template the buyer message of a sale on the module's platform is written from (#1815), and
   *  whose it is: the one group's every line's offer names, or the platform's. `groupIds` is the
   *  group of each line's offer, null for a line whose offer names none. */
  readBuyerMessageTemplate(
    collectionId: string,
    platformId: string,
    groupIds: readonly (string | null)[]
  ): Promise<{ template: string; source: string }>;

  /** The buyer of a sale named by their profile on the marketplace (#1777), found or created.
   *  Refuses a platform that is not the module's. */
  resolveBuyer(
    collectionId: string,
    platformId: string,
    input: { name: string; profileUrl: string }
  ): Promise<{ ok: true; buyerId: string | null } | { ok: false; message: string }>;

  // ── Captioned lot photos (#1861) ──

  /** Bring a post's lot photos in line with the post as it is now. */
  syncLotPhotos(collectionId: string, postId: string): Promise<unknown>;

  /** Drop the lot photos of a collection's offers that are no longer a lot of any post. */
  pruneLotPhotos(collectionId: string): Promise<unknown>;

  /** Queue again the lot photo an offer's new images make out of date, for whoever waited for those. */
  refreshLotPhotosForOffer(collectionId: string, offerId: string, as?: JobClass): Promise<void>;

  /** The lot photos waiting to be drawn, as jobs the offer photo worker takes behind the offers' own
   *  images. */
  readonly lotPhotoJobs: JobsOf<OfferPhotoRun>;
}

/**
 * The listing card each marketplace draws on an offer's own screen, keyed by the module that draws
 * it: what the offer is configured to be listed as there, or null on an offer of another platform.
 * One field per marketplace, as on the offer's detail (`allegroListing`, `delcampeListing`): the
 * two agree on nothing but the idea of a named profile.
 */
export interface OfferListingConfigs {
  allegro: AllegroOfferListingConfig | null;
  delcampe: DelcampeOfferListingConfig | null;
}

/**
 * What the offers core asks of a marketplace with **a sale form of its own** — a category and a
 * listing profile kept on the offer (Allegro #494, Delcampe #609). Every member is asked of every
 * module that registers the group, in the list's order, whatever platform the offer is on: each
 * answers for its own platform's offers and is a no-op, or null, for the rest. That is how the core
 * called them by name until #3313 — one after the other, each gated inside on its platform's marker.
 */
export interface OfferListingHandlers {
  /** Work out what the offer is listed as, while it has no category yet. A backfill, never a
   *  refresh, and it never throws: a marketplace that is down costs a blank card, not the mutation
   *  it hangs off. */
  backfillCategory(ownerId: string, collectionId: string, offerId: string): Promise<void>;

  /** Remember the category of an offer that has just been marked ready — a decision, never a
   *  draft. Never throws. */
  learnCategoryFromReadyOffer(collectionId: string, offerId: string): Promise<void>;

  /** This module's own entry of {@link OfferListingConfigs}. */
  readConfig(ownerId: string, collectionId: string, offerId: string): Promise<Partial<OfferListingConfigs>>;

  /** The module's own half of the listing kit's task (#493), for the module that has one: null when
   *  the offer is not on its platform. */
  readKitSection?(
    ownerId: string,
    collectionId: string,
    context: AllegroSectionContext
  ): Promise<AllegroListingSection | null>;
}

/**
 * What the offers core asks of a marketplace **whose orders are synced here** (Allegro, #467): the
 * orders are the marketplace's own tables, and so is the read of which of them still wait for a
 * sale. Every module that registers the group is asked, and the answers are one map — an offer is
 * on one platform, so no two modules answer for the same offer.
 */
export interface SyncedOrderHandlers {
  /** The offers that have sold on the marketplace with no sale recorded here yet (#499), each with
   *  the earliest order still waiting. Live offers only; `offerIds` narrows the read to a known
   *  set, and an empty one is an empty answer. */
  readUnrecordedSales(collectionId: string, offerIds?: string[]): Promise<Map<string, UnrecordedPlatformSale>>;
}

/**
 * What the offers and sales cores ask of the marketplace that is **a catalogue with a market on
 * it** (Colnect): every stamp there is an item with an ID, a copy is listed under an item in one
 * of the marketplace's own grades, and what others ask for an item can be read. Each member is the
 * function the cores imported by name until #3313, with the same arguments and the same answer.
 *
 * The members that read are asked for as any handler is. The rest are pure — a grade, a link, a
 * rule over what the core has already read — and answer at once: a core function that is not
 * `async` (`platformItemsFor`) is handed the group by the caller that waited for it.
 */
export interface CatalogueMarketHandlers {
  // ── Its grades (#404) ──

  /** The collection's condition mapping: our condition's id → the marketplace's grade value. A
   *  condition missing from the map is unmapped. The caller has authorized the collection. */
  loadConditionMap(collectionId: string): Promise<Map<string, string>>;

  /** The grade a stored value names, or null for a value the marketplace does not offer. */
  gradeFor(value: string): ColnectGrade | null;

  // ── Its items: where a stamp is, and what a copy is listed under ──

  /** The page of an item, or null without an item-ID. */
  itemUrl(itemId: string | null | undefined): string | null;

  /** A search of the marketplace's catalogue for a catalogue number, or null for a blank one. */
  searchUrl(query: string | null | undefined): string | null;

  /** What is on sale for an item in one grade (`ColnectGrade.marketSlug`), or null without both. */
  marketUrl(itemId: string | null | undefined, conditionSlug: string | null | undefined): string | null;

  /** The sale code a listing's address states (#696), or null for an address that names none. */
  saleCode(url: string | null | undefined): string | null;

  /** Which ancestor's item each of these stamps is listed under as its parent item (#3053), for
   *  the flagged ones only. */
  loadParentItems(collectionId: string, stampIds: Iterable<string>): Promise<Map<string, ColnectParentItem>>;

  /** For each offer that shares an entry with others — same item, same grade — those others, by
   *  offer number (#3055). The core resolves what each copy is listed under and hands it in. */
  entryPeers(offers: readonly CollisionListingOffer[]): Map<string, ColnectEntryPeer[]>;

  /** The states in which an offer is already up there: never blocked by a shared entry, and never
   *  merged into another offer (#3073). */
  readonly postedStates: ReadonlySet<string>;

  // ── Its market (#2454) ──

  /** The market card of one offer: its items, its last read drawn, the step. */
  readOfferMarket(collectionId: string, input: OfferColnectMarketInput): Promise<OfferColnectMarket>;

  /** Whether drawing this offer's read needs the condition names — what a page of rows asks
   *  before loading them once for all (#2808). */
  needsConditionNames(input: OfferColnectMarketInput): boolean;

  /** The marketplace's grade → the names of the collection's conditions mapped to it. */
  loadConditionNamesByGrade(collectionId: string): Promise<Map<string, string[]>>;

  /** {@link readOfferMarket} over condition names already loaded. */
  buildOfferMarket(
    input: OfferColnectMarketInput,
    names: ReadonlyMap<string, readonly string[]>
  ): OfferColnectMarket;

  // ── A sale there ──

  /** Where the Assistant writes to a sale's buyer on the marketplace (#2919), or null where it
   *  cannot: a sale on another platform, or one with no transaction there to write about. */
  messageTarget(sale: {
    platformModule: string | null;
    externalRef: string | null;
    transactionUrl: string | null;
    buyerColnectUserId: string | null;
  }): ColnectMessageTarget | null;
}

/** A marketplace module's server half: the handlers it registers. Every group of handlers is
 *  optional — a module registers the ones it has. */
export interface ServerPlatformModule {
  /** Which module this is: one of the markers of `platform-modules.ts`. */
  readonly module: string;
  /** Offers sold as the lots of a post in a group. */
  readonly groupPosts?: GroupPostHandlers;
  /** Offers listed through a sale form of the marketplace's own. */
  readonly offerListing?: OfferListingHandlers;
  /** Orders of the marketplace synced here. */
  readonly syncedOrders?: SyncedOrderHandlers;
  /** A catalogue with a market on it: items, grades, and what is asked for an item. */
  readonly catalogueMarket?: CatalogueMarketHandlers;
}

/** Every registered module, in the list's order. */
export async function serverPlatformModules(): Promise<readonly ServerPlatformModule[]> {
  const { SERVER_PLATFORM_MODULES } = await import("./platform-module-list");
  return SERVER_PLATFORM_MODULES;
}

/**
 * The handlers of the module that sells lots of a post in a group. Throws when the list holds none:
 * the offer lifecycle owes a post its renumbering, its kept text and its photos, and a build without
 * the module could only skip them in silence.
 */
export async function groupPosts(): Promise<GroupPostHandlers> {
  for (const platformModule of await serverPlatformModules()) {
    if (platformModule.groupPosts) return platformModule.groupPosts;
  }
  throw new Error("No platform module registers group posts.");
}

/**
 * The handlers of the module that is a catalogue with a market on it. Throws when the list holds
 * none: every offer's screen draws its stamps' items and grades from it, and a build without the
 * module could only draw them blank in silence.
 */
export async function catalogueMarket(): Promise<CatalogueMarketHandlers> {
  for (const platformModule of await serverPlatformModules()) {
    if (platformModule.catalogueMarket) return platformModule.catalogueMarket;
  }
  throw new Error("No platform module registers a catalogue market.");
}

/**
 * The offers that have sold on a marketplace whose orders are synced here, with no sale recorded
 * yet (#499): every module that registers {@link SyncedOrderHandlers} is asked in the list's order,
 * and an offer keeps the first answer it gets.
 */
export async function readUnrecordedPlatformSales(
  collectionId: string,
  offerIds?: string[]
): Promise<Map<string, UnrecordedPlatformSale>> {
  const sales = new Map<string, UnrecordedPlatformSale>();
  for (const platformModule of await serverPlatformModules()) {
    if (!platformModule.syncedOrders) continue;
    for (const [offerId, sale] of await platformModule.syncedOrders.readUnrecordedSales(collectionId, offerIds)) {
      if (!sales.has(offerId)) sales.set(offerId, sale);
    }
  }
  return sales;
}

// ── Offers listed through a marketplace's own sale form (#3313) ──────────────────────────────────

/** The listing handlers of every module that has them, in the list's order. */
async function offerListings(): Promise<OfferListingHandlers[]> {
  return (await serverPlatformModules()).flatMap((platformModule) =>
    platformModule.offerListing ? [platformModule.offerListing] : []
  );
}

/** Fill in the category of an offer that has none, on whichever marketplace it is listed through:
 *  each module is asked in turn. Never throws for a marketplace's own reasons. */
export async function backfillOfferListingCategories(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  for (const listing of await offerListings()) await listing.backfillCategory(ownerId, collectionId, offerId);
}

/** Let each marketplace's category register learn from an offer that has just been marked ready. */
export async function learnOfferListingCategories(collectionId: string, offerId: string): Promise<void> {
  for (const listing of await offerListings()) await listing.learnCategoryFromReadyOffer(collectionId, offerId);
}

/** Every marketplace's listing card for one offer: null for each the offer is not on. */
export async function readOfferListingConfigs(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<OfferListingConfigs> {
  const configs: OfferListingConfigs = { allegro: null, delcampe: null };
  for (const listing of await offerListings()) {
    Object.assign(configs, await listing.readConfig(ownerId, collectionId, offerId));
  }
  return configs;
}

/**
 * The marketplace's own half of an offer's listing kit, asked of the module of the offer's platform:
 * null on a platform with no module, and for a module that registers no section.
 */
export async function readListingKitSection(
  platformModule: string | null,
  ownerId: string,
  collectionId: string,
  context: AllegroSectionContext
): Promise<AllegroListingSection | null> {
  if (platformModule === null) return null;
  const registered = (await serverPlatformModules()).find((candidate) => candidate.module === platformModule);
  return (await registered?.offerListing?.readKitSection?.(ownerId, collectionId, context)) ?? null;
}
