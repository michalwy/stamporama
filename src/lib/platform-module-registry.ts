import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { AllegroListingSection, AllegroSectionContext } from "./allegro-listing-task";
import type { AllegroOfferListingConfig } from "./allegro-offer-listing";
import type { DbTransaction } from "./db";
import type { DelcampeOfferListingConfig } from "./delcampe-offer-listing";
import type { FacebookKitLot, FacebookOfferKit, FacebookOfferResolution } from "./facebook-auctions";
import type { OfferListingType } from "./offer-rules";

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
// (`allegro-server-module.ts`, `delcampe-server-module.ts`, `facebook-server-module.ts`), and
// `platform-module-list.ts` lists it. The list is the registry's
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
  lotTypeRefusal(postId: string, offerId: string, listingType: OfferListingType): Promise<string | null>;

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
  freezePostText(offerIds: readonly string[], options: { onlyUnfrozen: boolean }): Promise<unknown>;

  /** The card an offer's own screen draws its post kit from (#1544), or null. */
  readOfferKit(offerId: string): Promise<FacebookOfferKit | null>;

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

  // ── Captioned lot photos (#1861) ──

  /** Bring a post's lot photos in line with the post as it is now. */
  syncLotPhotos(postId: string): Promise<unknown>;

  /** Drop the lot photos of a collection's offers that are no longer a lot of any post. */
  pruneLotPhotos(collectionId: string): Promise<unknown>;

  /** Queue again the lot photo an offer's new images make out of date. */
  refreshLotPhotosForOffer(offerId: string): Promise<void>;

  /** The lot photo queue the offer photo worker drains behind its own: claim the next one (its
   *  offer's id, or null), draw it, record that drawing it failed, and requeue what a restart left
   *  running. `only` narrows a claim or a requeue to one offer, for tests sharing one database. */
  claimNextLotPhoto(only?: { offerId: string }): Promise<string | null>;
  runLotPhoto(offerId: string): Promise<void>;
  failLotPhoto(offerId: string, err: unknown): Promise<void>;
  requeueStalledLotPhotos(only?: { offerId: string }): Promise<number>;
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
  backfillCategory(ownerId: string, offerId: string): Promise<void>;

  /** Remember the category of an offer that has just been marked ready — a decision, never a
   *  draft. Never throws. */
  learnCategoryFromReadyOffer(offerId: string): Promise<void>;

  /** This module's own entry of {@link OfferListingConfigs}. */
  readConfig(ownerId: string, offerId: string): Promise<Partial<OfferListingConfigs>>;

  /** The module's own half of the listing kit's task (#493), for the module that has one: null when
   *  the offer is not on its platform. */
  readKitSection?(
    ownerId: string,
    collectionId: string,
    context: AllegroSectionContext
  ): Promise<AllegroListingSection | null>;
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

// ── Offers listed through a marketplace's own sale form (#3313) ──────────────────────────────────

/** The listing handlers of every module that has them, in the list's order. */
async function offerListings(): Promise<OfferListingHandlers[]> {
  return (await serverPlatformModules()).flatMap((platformModule) =>
    platformModule.offerListing ? [platformModule.offerListing] : []
  );
}

/** Fill in the category of an offer that has none, on whichever marketplace it is listed through:
 *  each module is asked in turn. Never throws for a marketplace's own reasons. */
export async function backfillOfferListingCategories(ownerId: string, offerId: string): Promise<void> {
  for (const listing of await offerListings()) await listing.backfillCategory(ownerId, offerId);
}

/** Let each marketplace's category register learn from an offer that has just been marked ready. */
export async function learnOfferListingCategories(offerId: string): Promise<void> {
  for (const listing of await offerListings()) await listing.learnCategoryFromReadyOffer(offerId);
}

/** Every marketplace's listing card for one offer: null for each the offer is not on. */
export async function readOfferListingConfigs(ownerId: string, offerId: string): Promise<OfferListingConfigs> {
  const configs: OfferListingConfigs = { allegro: null, delcampe: null };
  for (const listing of await offerListings()) Object.assign(configs, await listing.readConfig(ownerId, offerId));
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
