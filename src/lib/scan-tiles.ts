import "server-only";
import type { Franking, ValuationMethod } from "./piece-valuation";
import type { Prisma } from "@/generated/prisma/client";
import type { DbTransaction } from "./db";
import { collectionDb } from "./db-handles";
import { COPY_CONDITION_WHERE } from "./condition-price-only";
import { setCopyStamp } from "./item-candidates";
import { getRunChecklist } from "./checklists";
import { formatItemNo } from "./item-number";
import { updateItem } from "./holdings/copies";
import type { ItemStampEntryInput } from "./item-stamps";
import { intakeStamps } from "./lots";
import { autoSeedStampMainFromFront, makeCopyPhotoStampMain } from "./photos";
import { PERFORATION_CORRECTION_HINT, parsePerforationCorrection } from "./tile-perforation";
import { pieceIsItsStamp } from "./tile-stamp-photo";
import {
  OPEN_TILE_STATES,
  ScanAuthError,
  ScanValidationError,
  assertScanCollectionOwner,
  isOpenTileState,
  scanOwnerWhere,
  type ScanOwner,
} from "./scan-sheets";
import { conflictingPhotoRoles, photoRolesPresent } from "./tile-photo-roles";
import { recordReadOutcome } from "./ai-suggestions/outcome";
import type { ArrivingCopy } from "./arriving-copy";
import type { TileOwnAnswer } from "./tile-marks";
import type { FaultEntry } from "./fault-entry";
import type { ValueModifier } from "./valuation";
import { assertValueModifier, valueModifierColumns } from "./value-modifier";
import { giveNewCopiesFaults } from "./faults";
import type { TagEntry } from "./tag-entry";
import { giveNewCopiesTags } from "./tags";
import { assertReplaceableCopies, recordReplacements, ReplacementError } from "./replacements";
import {
  resolveRunCopyDetails,
  type IssueRunIdentification,
  type RunStampPhoto,
  type RunCopyDetails,
} from "./issue-run";
import { logError } from "./platform/server-log";

export type { IssueRunIdentification } from "./issue-run";

/**
 * Turning a scan tile into something (#567, ADR-0033) — the second half of the scan-first intake.
 *
 * #566 leaves an order holding tiles: images of stamps nobody has identified yet. Each one has
 * exactly **three ends**, and this module is all three of them.
 *
 * - **A new copy** — the stockbook path. The stamp is identified from the catalogue and the tile's
 *   images move onto the created copy. Ordinary intake, entered from a tile instead of from a
 *   stamp picker, so it goes through `intakeStamps` rather than around it: the arrived-order rule
 *   (#121), the internal copy number (#268), the format (#573) and the dispositions (#160) are
 *   that function's, and a second implementation of them here would be a second set to keep right.
 *
 * - **An existing copy** — the auction path: every copy of the **purchase** still needing
 *   photographs.
 *
 *   The auction path proper: a purchase settled from a won auction
 *   sale already holds identified copies, because the contents were described in order to bid;
 *   those copies need **photographs, not identification**, and picking from named lines is less
 *   desk work than identifying from scratch. Settlement is deliberately not changed to produce tiles
 *   instead (see the issue): a tile has no stamp, so it
 *   carries no catalogue price, so lot closing before arrival would be blocked, and the order's
 *   own catalogue-value bar would read zero until delivery.
 *
 * - **A discard, leaving a trace** — junk, damaged beyond interest, unidentifiable. The tile keeps
 *   its image, carries a note, drops out of the unidentified count so it stops nagging before lot
 *   close, and survives the close. For a stockbook bought sight-unseen it is the only record of
 *   what was actually inside: **a discarded tile is evidence, not a queue item.**
 *
 * #597 adds a fourth destination that is not an end at all — **parked**: a piece still to be
 * identified, set aside because the answer is not at the desk (a watermark, two shades of one blue,
 * a paper difference). It keeps every door a waiting tile has, because it *is* a waiting tile; what
 * it leaves is the sweep, so working through a card stops re-offering the one piece that cannot be
 * settled now. See {@link parkTile}.
 *
 * A consumed tile is an end, but not an irrevocable one: {@link reidentifyTileCopy} runs the whole
 * identification again over the copy it became, because the mis-identification is discovered on the
 * card and the correction should not cost a trip to the copies list to find one row among a parcel's
 * hundreds.
 *
 * #607 gives that waiting tile a **shortlist** — what the piece could be, kept so the return sitting
 * does not repeat the narrowing that discovered the picture could not settle it. See
 * {@link addTileCandidate}; the rule about when a shortlist is the wrong answer altogether lives in
 * the pure `tile-candidates.ts`.
 *
 * Two rules run through all three:
 *
 * - **Images move, they are never copied.** A tile's crops are `Photo` rows under the fourth owner
 *   (ADR-0033 §2), so handing them to a copy is `tileId → itemId` on the same row. No second row,
 *   no second bytes, and nothing for a cleanup to disagree about later.
 * - **The batch is stamped when its last outstanding tile reaches an end** — `unidentified` and,
 *   since #597, `parked` — and no sheet of it is waiting to be cut again around copies (#2055).
 *   From that moment nothing on it is still to be worked, so its retained original has no remaining
 *   function. Nothing here reads the stamp; #578's retention sweep does.
 *
 * Since #586 a tile belongs to the **purchase**, so this module carries the one question that move
 * left behind: **a copy still belongs to a lot**, and it is identification — not scanning — that
 * can answer which. `assignTileToCopy` asks nothing, the copy having a lot already; only
 * `identifyTileAsNewCopy` needs one, and a purchase with a single lot answers it without asking.
 */

/** What a tile became, for the caller to say so on screen. */
export interface TileOutcome {
  itemId: string;
  itemNo: number;
}

// ── Creating a copy from a tile ───────────────────────────────────────────────────────────────

/**
 * Identify a tile into a **new copy** and hand that copy the tile's images.
 *
 * Everything about the copy itself is `intakeStamps`' — including the refusal to identify into a
 * closed lot, and the rule that an already-arrived order produces `to_sort` rather than `ordered`.
 * What is added here is the two writes that make it a *tile's* copy: the `Photo` rows change owner,
 * and the tile records what it became.
 *
 * No photo change-set is accepted, deliberately. The tile's crops **are** this copy's front and
 * back; a second front arriving from an upload would collide with the partial unique on
 * `(itemId, role)`, and the collector reaching for a file picker at the exact moment a photograph
 * of the stamp is already on screen is not a flow worth building a merge for.
 *
 * **Which lot** is the one thing #586 left to be asked here. A copy takes its cost basis from a
 * lot, and a card of a settled auction holds pieces belonging to a dozen of them, so the lot cannot
 * come from the sheet any more. `lotId` is therefore the caller's to supply — and optional, because
 * a purchase with **one** lot answers it on its own: the stockbook case must not grow a question it
 * never had. Several with none named is a refusal rather than a guess, since guessing here files a
 * stamp against the wrong money.
 *
 * Since #596 the same answer can be given for **several** tiles at once, so what this asks for lives
 * in `TileIdentification` and both entries take it: one tile is the many-tile pass with one tile in
 * it, not a second copy of these rules.
 */
export interface TileIdentification {
  /** The lot the created copies belong to. Omitted when the purchase has exactly one, which is
   * then used silently. */
  lotId?: string | null;
  /** How the piece was franked and posted (#2359), asked beside the stamps on it; absent leaves the
   *  new copies rate-correct. */
  franking?: Franking;
  /** The pieces' own valuation method (#2369), asked beside the franking; null or absent leaves
   *  them following their area. */
  valuationMethod?: ValuationMethod | null;
  stampId: string;
  /** Two or more stamps the pieces **might be** (#1651, ADR-0065) — *Several possible variants…*.
   *  `stampId` is then the first of them; each copy is given the set once it exists. */
  candidateStampIds?: readonly string[] | null;
  /** Null for a piece, which has none (#2383); a loose stamp without one is refused on write. */
  conditionId: string | null;
  certificateStatusId?: string | null;
  locationId?: string | null;
  locationRef?: string | null;
  formatId?: string | null;
  inCollection?: boolean;
  forSale?: boolean;
  forTrade?: boolean;
  /** Every stamp on the piece, `stampId` first (#750) — a tile identified as a cover rather than a
   * loose stamp. Still **one copy per tile** (ADR-0044 §1): the extra stamps are entries on it, never
   * extra copies, so nothing about which tile becomes which copy changes. Absent is the ordinary
   * identification. */
  stamps?: readonly ItemStampEntryInput[] | null;
  /**
   * Whether the stamp takes a tile's picture (#1340), and whose. Absent is #149's auto-seed, which
   * gives the stamp the first tile's front only when it has no photo at all. A tile id — one of the
   * tiles being identified — makes **that** tile's front the stamp's main picture, replacing the one
   * it has ({@link makeCopyPhotoStampMain}). Null gives the stamp nothing, even when it has no photo:
   * the dialog offers the choice on by default there, so null is the collector turning it off.
   */
  stampPhotoTileId?: string | null;
  /**
   * Tiles that keep **their own** condition or certificate rather than the shared answer (#1550) —
   * tiles marked before identification, where several are identified as one stamp and their marks do
   * not all agree. Each names only the halves it keeps; the shared answer applies to the rest. The
   * condition step works these out and says how many keep what, so the write is handed exactly what
   * the step said rather than re-reading the marks behind it. Absent is the ordinary pass.
   *
   * A tile's own **faults** (#1558) replace the shared ones below for that tile alone; its own
   * **tags** (#1599) are added to the shared ones.
   */
  tileAnswers?: readonly TileOwnAnswer[] | null;
  /**
   * The faults the step gave the copies (#1558) — the copy dialog's chips, so a name the dictionary
   * does not hold becomes a fault. Every copy takes them except a tile keeping its own marked faults
   * (`tileAnswers`). Absent is none: a fault is never carried over from anywhere.
   */
  faults?: readonly FaultEntry[] | null;
  /**
   * The tags the step gave the copies (#1599) — the copy dialog's chips, so a name the dictionary does
   * not hold becomes a tag. **Every** copy takes them, and a tile keeping its own marked tags
   * (`tileAnswers`) takes those as well. Absent is none: tags are never carried over from anywhere.
   */
  tags?: readonly TagEntry[] | null;
  /**
   * The value modifier the step gave the copies (#2398) — the copy dialog's three fields and reading.
   * **Every** copy takes it, as every copy takes the step's condition. Absent or null is none: a
   * modifier belongs to one piece and is never carried over from anywhere.
   */
  valueModifier?: ValueModifier | null;
  /**
   * A copy already held that the new copy **replaces** (#1937) — *Replaces #1234*, a replacement pair
   * (ADR-0070) recorded as the copy is created. One tile only: a copy is replaced by one copy, so a
   * pass over several tiles has no single answer. Absent is no pair.
   */
  replacesItemId?: string | null;
}

export async function identifyTileAsNewCopy(
  ownerId: string,
  collectionId: string,
  tileId: string,
  input: TileIdentification
): Promise<TileOutcome> {
  // One tile is the pass below with one tile in it (#596), not a second implementation of it: the
  // ordinary case must keep behaving identically, and it does so by *being* the same call.
  const [outcome] = await identifyTilesAsNewCopies(ownerId, collectionId, [tileId], input);
  return outcome;
}

/**
 * Identify **several tiles as the same stamp in one pass** (#596) — one answer, one copy per tile.
 *
 * A card commonly holds a run of the same stamp in the same condition, and walking each piece
 * through the picker and the condition step is that many passes over a decision taken once. Ticking
 * the tiles is the collector *asserting* they are the same; nothing here verifies that assertion,
 * and nothing anywhere offers to find duplicates on its own — telling two shades or two
 * perforations apart is the work being done, not something to guess from a thumbnail.
 *
 * **Every copy gets its own tile's pictures.** These are N photographs of N pieces of paper: the
 * copies are paired with the tiles in order and each pairing runs the same `tileId → itemId`
 * reassignment the single-tile path does. N copies pointing at one tile's photo would be worse than
 * no photos at all, because nothing on screen would say so.
 *
 * **The whole pass is refused before anything is created, or it runs.** Every tile is loaded and
 * checked first — still waiting, and all on the one purchase — so a stale strip in a second tab
 * costs a sentence rather than a half-done identification with no way to tell which half. After
 * that the copies exist, and the per-tile reassignments are ordinary writes on rows created a
 * moment ago.
 *
 * The internal numbers come out as one consecutive range because `intakeStamps` is asked for the
 * copies **once** (`copies: N`) rather than called in a loop, which is also what makes the arrived
 * order rule, the format and the dispositions stay that function's.
 *
 * **Each outcome is the copy as `intakeStamps` returned it** (`ArrivingCopy`, #1262).
 */
export async function identifyTilesAsNewCopies(
  ownerId: string,
  collectionId: string,
  tileIds: string[],
  input: TileIdentification
): Promise<ArrivingCopy[]> {
  if (tileIds.length === 0) throw new ScanValidationError("Pick at least one tile to identify.");
  if (!input.stampId) {
    throw new ScanValidationError(
      tileIds.length === 1
        ? "Pick a stamp to identify this tile as."
        : "Pick a stamp to identify these tiles as."
    );
  }

  // Loaded and checked in full before a copy exists — `loadSelectedTiles` is that rule, shared with
  // the outcomes that followed this one. The duplicate guard inside it matters most here: the same
  // tile named twice would otherwise create two copies and give the second one no images, the images
  // having moved to the first.
  const tiles = await loadSelectedTiles(ownerId, collectionId, tileIds);
  // Refused as a sentence before a copy exists, not as a failed write after (#2398).
  assertValueModifier(input.valueModifier);
  const stampPhotoFrom = chosenStampPhoto(tiles, input.stampPhotoTileId, {
    formatId: input.formatId,
    stampCount: input.stamps?.length ? stampTotal(input.stamps) : 1,
  });
  const target = { lotId: await resolveTileLot(collectionId, tiles[0].purchaseId, input.lotId) };
  const own = await tileOwnAnswers(collectionId, tiles, input.tileAnswers ?? []);
  // The copy it replaces (#1937), refused here or recorded at the end — never a copy without its pair.
  if (input.replacesItemId && tiles.length !== 1) {
    throw new ScanValidationError("A copy replaces one copy: identify the tile on its own.");
  }
  if (input.replacesItemId) await assertReplaceable(tiles[0].collectionId, [input.replacesItemId]);

  const shared = {
    stampId: input.stampId,
    conditionId: input.conditionId,
    certificateStatusId: input.certificateStatusId,
    locationId: input.locationId,
    locationRef: input.locationRef,
    formatId: input.formatId,
    inCollection: input.inCollection,
    forSale: input.forSale,
    forTrade: input.forTrade,
    stamps: input.stamps,
  };
  // One `intakeStamps` for the whole pass while every tile takes the same answer — which keeps the
  // internal numbers one consecutive range. Tiles keeping their own marks (#1550) are created one
  // copy each instead, still in the order the tiles were handed in — the order they were ticked
  // (#2526) — so the numbers still run the way the collector chose.
  const oneAnswer = own.size === 0;
  const copies: ArrivingCopy[] = oneAnswer
    ? await intakeStamps(ownerId, collectionId, target, { ...shared, copies: tiles.length })
    : [];
  if (!oneAnswer) {
    for (const tile of tiles) {
      const answer = own.get(tile.id);
      const [copy] = await intakeStamps(ownerId, collectionId, target, {
        ...shared,
        conditionId: answer?.conditionId ?? shared.conditionId,
        // Null is the tile's own *no certificate* (#2159), never a gap for the shared one to fill.
        certificateStatusId:
          answer?.certificateStatusId !== undefined
            ? answer.certificateStatusId
            : shared.certificateStatusId,
      });
      copies.push(copy);
    }
  }
  if (copies.length !== tiles.length) {
    throw new ScanValidationError("The copies could not be created.");
  }
  // The stamps the pieces might be (#1651), through the copy's own write, once each copy exists.
  if (input.candidateStampIds && input.candidateStampIds.length > 1) {
    for (const copy of copies) {
      await setCopyStamp(ownerId, tiles[0].collectionId, copy.itemId, input.candidateStampIds);
    }
  }
  // The piece's franking (#2359) and own method (#2369), as the step answered them beside the
  // stamps on it, and the value modifier (#2398) — on every copy of the pass.
  if (input.franking || input.valuationMethod || input.valueModifier) {
    await collectionDb(collectionId).item.updateMany({
      where: { id: { in: copies.map((c) => c.itemId) } },
      data: {
        ...(input.franking ? { franking: input.franking } : {}),
        ...(input.valuationMethod ? { valuationMethod: input.valuationMethod } : {}),
        ...(input.valueModifier ? valueModifierColumns(input.valueModifier) : {}),
      },
    });
  }
  // The faults (#1558): the step's for every copy, or the tile's own where it keeps its marked ones.
  await giveNewCopiesFaults(
    tiles[0].collectionId,
    tiles.map((tile, i) => ({
      itemId: copies[i].itemId,
      entries: ownFaultEntries(own.get(tile.id)) ?? input.faults ?? [],
    }))
  );
  // The tags (#1599): the step's on every copy, and a tile's own marked ones beside them.
  await giveNewCopiesTags(
    tiles[0].collectionId,
    tiles.map((tile, i) => ({
      itemId: copies[i].itemId,
      entries: [
        ...(input.tags ?? []),
        ...(own.get(tile.id)?.tagIds ?? []).map((id) => ({ id, name: "", color: null })),
      ],
    }))
  );

  // One tile, one copy, in the order the tiles were handed in — the order they were ticked (#2526),
  // which is the order their internal numbers were allocated in, so the numbers on the ticked
  // squares and the copy list read the same way round.
  //
  // No role clash is possible on any of them: the copies were created a moment ago and this path
  // refuses a photo change-set, so both slots are free. That is why the check lives on the assign
  // path, which is the one that can meet an occupied slot.
  for (const [i, tile] of tiles.entries()) {
    const copy = copies[i];
    await consumeTile(tile.collectionId, tile.id, copy.itemId);
    if (input.stampPhotoTileId === undefined) await seedStampImage(ownerId, collectionId, copy.itemId);
  }
  // The collector's own answer (#1340), once every copy exists: the chosen tile's front — the same
  // row, now on its copy — becomes the stamp's picture.
  if (stampPhotoFrom) await giveStampTilePhoto(ownerId, collectionId, stampPhotoFrom);
  if (input.replacesItemId) {
    await recordReplacements(tiles[0].collectionId, [
      { newItemId: copies[0].itemId, oldItemId: input.replacesItemId },
    ]);
  }
  return copies;
}

/** {@link assertReplaceableCopies}, its refusal said as identification's own (#1937). */
async function assertReplaceable(collectionId: string, oldItemIds: readonly string[]) {
  try {
    await assertReplaceableCopies(collectionId, oldItemIds);
  } catch (e) {
    if (e instanceof ReplacementError) throw new ScanValidationError(e.message);
    throw e;
  }
}

/** A tile's own faults (#1558) as the chips the write gives a copy — undefined where it keeps none,
 * so the step's shared faults apply. */
function ownFaultEntries(answer: TileOwnAnswer | undefined): FaultEntry[] | undefined {
  return answer?.faultIds?.map((id) => ({ id, name: "" }));
}

/**
 * The tiles keeping their own condition, certificate, faults or tags (#1550, #1558, #1599), checked
 * before any
 * copy exists: each one of the tiles being identified, named once, and every answer one this
 * collection holds — a refusal on the ninth copy would leave eight tiles identified and the rest not.
 */
async function tileOwnAnswers(
  collectionId: string,
  tiles: readonly { id: string }[],
  answers: readonly TileOwnAnswer[]
): Promise<Map<string, TileOwnAnswer>> {
  const own = new Map<string, TileOwnAnswer>();
  if (answers.length === 0) return own;
  const ids = new Set(tiles.map((t) => t.id));
  for (const a of answers) {
    if (!ids.has(a.tileId)) {
      throw new ScanValidationError("A tile's own answer names a tile that is not being identified.");
    }
    if (own.has(a.tileId)) throw new ScanValidationError("The same tile was named twice.");
    own.set(a.tileId, a);
  }
  const conditionIds = [...new Set(answers.flatMap((a) => (a.conditionId ? [a.conditionId] : [])))];
  const certIds = [
    ...new Set(answers.flatMap((a) => (a.certificateStatusId ? [a.certificateStatusId] : []))),
  ];
  const faultIds = [...new Set(answers.flatMap((a) => a.faultIds ?? []))];
  const tagIds = [...new Set(answers.flatMap((a) => a.tagIds ?? []))];
  const [conditions, certs, faults, tags] = await Promise.all([
    collectionDb(collectionId).stampCondition.count({ where: { collectionId, id: { in: conditionIds }, ...COPY_CONDITION_WHERE } }),
    collectionDb(collectionId).certificateStatus.count({ where: { collectionId, id: { in: certIds } } }),
    collectionDb(collectionId).fault.count({ where: { collectionId, id: { in: faultIds } } }),
    collectionDb(collectionId).tag.count({ where: { collectionId, id: { in: tagIds } } }),
  ]);
  if (conditions !== conditionIds.length) {
    throw new ScanValidationError("Condition not found in this collection.");
  }
  if (certs !== certIds.length) {
    throw new ScanValidationError("Certificate status not found in this collection.");
  }
  if (faults !== faultIds.length) {
    throw new ScanValidationError("Fault not found in this collection.");
  }
  if (tags !== tagIds.length) {
    throw new ScanValidationError("Tag not found in this collection.");
  }
  return own;
}

/**
 * The lot a tile's new copy goes onto (#586).
 *
 * Three answers, and the middle one is the whole reason this is a function rather than a required
 * argument: a purchase with **one** lot is the stockbook case, which had no such question before
 * this move and must not gain one. Several lots and no answer is a refusal — a default lot on the
 * batch was considered and rejected because a parcel of many small lots puts a dozen of them on one
 * card, and a pointer from the card to a lot would then be *false* rather than merely unhelpful.
 *
 * A named lot is checked against the tile's own purchase, so a stale remembered answer — the
 * previous parcel's lot, still in the browser — is refused rather than filing a stamp against
 * another order's money.
 */
async function resolveTileLot(
  collectionId: string,
  purchaseId: string,
  lotId: string | null | undefined
): Promise<string> {
  if (lotId) {
    const lot = await collectionDb(collectionId).purchaseLot.findFirst({
      where: { id: lotId, purchaseId },
      select: { id: true },
    });
    if (!lot) throw new ScanValidationError("That lot is not on this order.");
    return lot.id;
  }
  const lots = await collectionDb(collectionId).purchaseLot.findMany({
    where: { purchaseId },
    select: { id: true },
    take: 2,
  });
  if (lots.length === 0) {
    throw new ScanValidationError("This order has no lots yet. Add one to identify tiles into.");
  }
  if (lots.length > 1) {
    throw new ScanValidationError("Choose which lot this copy belongs to.");
  }
  return lots[0].id;
}

// ── Identifying a run as the stamps of a checklist (#1220, #1225) ─────────────────────────────

/**
 * Identify a ticked run **as the stamps of a checklist** (#1220, built on a checklist since #1225) —
 * one copy per tile, each of its own stamp, each with its own tile's pictures.
 *
 * #596's pass is one answer for N tiles; this is N answers under one question. A card often holds a
 * set, and the collector already knows which set it is and roughly in what order; the screen hands
 * the tiles the checklist's stamps in turn and the collector corrects what is wrong, so what arrives
 * here is already the assignment — this checks it and writes it.
 *
 * **The copy details resolve here from the same rule the dialog drew** (`resolveRunCopyDetails`):
 * the shared answers, and a tile's own wherever it has one. Resolving on the client and sending the
 * result would work today and drift the moment either side changed its reading of an override.
 *
 * **The whole pass is refused before anything is created**, #596's rule at a larger surface: every
 * tile loaded and still waiting, all on one card, none named twice, every one given a stamp, every
 * stamp on the checklist or one of the issues it covers, and every answer — condition, certificate, format, location, lot — one this
 * collection holds and a copy can be created with. After that the copies are made one per tile, in
 * the order given, which is what keeps their internal numbers running the way the run reads; each is
 * an ordinary `intakeStamps` of one copy, so the arrived-order rule, the format and the dispositions
 * stay that function's.
 *
 * **A run of one stamp can name a set of possible stamps** (#1651, #3217) — *Several possible
 * variants…*, which the condition step's write served before one tile and several became one screen.
 * The set is checked with everything else, and each copy is given it through the copy's own write
 * (`setCopyStamp`) as soon as it exists, exactly as `identifyTilesAsNewCopies` gives it.
 */
export async function identifyTilesAsChecklistStamps(
  ownerId: string,
  collectionId: string,
  input: IssueRunIdentification
): Promise<ArrivingCopy[]> {
  if (input.tiles.length === 0) throw new ScanValidationError("Pick at least one tile to identify.");
  const tiles = await loadSelectedTiles(
    ownerId,
    collectionId,
    input.tiles.map((t) => t.tileId)
  );
  const { purchaseId } = tiles[0];
  const tileName = (i: number) => `Tile ${tiles[i].position + 1}`;

  for (const [i, t] of input.tiles.entries()) {
    if (!t.stampId) {
      throw new ScanValidationError(
        `${tileName(i)} has no stamp. Give it one, or take it out of the run.`
      );
    }
  }

  // Two or more stamps the tiles might be (#1651, #3217) — fewer is no set, as the condition step's
  // write reads it.
  const candidateStampIds =
    input.candidateStampIds && input.candidateStampIds.length > 1 ? input.candidateStampIds : null;
  if (input.checklistId === null) {
    // A run of one stamp (#3008): several tiles as the same stamp, each copy with its own details.
    // Every tile is that stamp, and the stamp is this collection's — nothing else is offered.
    const stampId = input.stampId;
    if (!stampId) throw new ScanValidationError("Pick the stamp the tiles are.");
    const stamp = await collectionDb(collectionId).stamp.findFirst({
      where: { id: stampId, collectionId },
      select: { id: true },
    });
    if (!stamp) throw new ScanValidationError("That stamp is not in this collection.");
    for (const [i, t] of input.tiles.entries()) {
      if (t.stampId !== stampId) {
        throw new ScanValidationError(`${tileName(i)} is not the stamp the tiles are identified as.`);
      }
    }
    // The stamps the tiles might be (#1651, #3217), checked here — before the first copy exists —
    // where the condition step's write meets a wrong set on its first copy: the set leads with the
    // stamp the run names, and every one of them is this collection's.
    if (candidateStampIds) {
      if (candidateStampIds[0] !== stampId) {
        throw new ScanValidationError(
          "The possible stamps must start with the stamp the tiles are identified as."
        );
      }
      const distinct = [...new Set(candidateStampIds)];
      const known = await collectionDb(collectionId).stamp.count({ where: { id: { in: distinct }, collectionId } });
      if (known !== distinct.length) {
        throw new ScanValidationError("Stamp not found in this collection.");
      }
      // *Replaces…* is a loose stamp's (#1937): a piece that is one of several stamps is not yet a
      // copy of any one of them, so it takes no held copy's place.
      if (input.tiles.some((t) => t.replacesItemId)) {
        throw new ScanValidationError(
          "A piece that is one of several possible stamps replaces no copy. Settle which stamp it is first."
        );
      }
    }
  } else {
    // A set is one answer for every tile, so it has no place in a run that gives each tile its own.
    if (candidateStampIds) {
      throw new ScanValidationError(
        "Several possible stamps can only be given to tiles identified as one stamp."
      );
    }
    // A tile may take any stamp of the checklist, or be corrected to any other stamp of the issues
    // it covers (#1225) — never one from outside them, which is what a stale or forged list would
    // be. The covered issues are `getRunChecklist`'s, the very read the dialog offered its choices
    // from.
    const checklist = await getRunChecklist(ownerId, collectionId, input.checklistId);
    if (!checklist) throw new ScanValidationError("That checklist is not in this collection.");
    const stampIds = [...new Set(input.tiles.map((t) => t.stampId as string))];
    const allowed = new Set(checklist.stampIds);
    for (const m of await collectionDb(collectionId).issueMember.findMany({
      where: { issueId: { in: checklist.issues.map((i) => i.id) }, stampId: { in: stampIds } },
      select: { stampId: true },
    })) {
      allowed.add(m.stampId);
    }
    for (const [i, t] of input.tiles.entries()) {
      if (!allowed.has(t.stampId as string)) {
        throw new ScanValidationError(
          `${tileName(i)}'s stamp is not on this checklist or any of its issues.`
        );
      }
    }
  }

  const answers = input.tiles.map((t) => resolveRunCopyDetails(input.shared, t.overrides));
  for (const [i, a] of answers.entries()) {
    if (!a.conditionId) {
      throw new ScanValidationError(`${tileName(i)} has no condition. Choose one for it.`);
    }
  }
  await assertRunAnswersExist(collectionId, answers);
  // Each tile's value modifier (#3215), refused as a sentence before the first copy exists (#2398).
  for (const [i, t] of input.tiles.entries()) {
    try {
      assertValueModifier(t.valueModifier);
    } catch (e) {
      throw new ScanValidationError(
        `${tileName(i)}: ${e instanceof Error ? e.message : "The value modifier is not valid."}`
      );
    }
  }
  // Each stamp's picture (#3212), checked before the first copy exists as #1340's one answer is.
  const stampPhotos = chosenRunStampPhotos(tiles, input.tiles, answers, input.stampPhotos ?? []);
  // The copies the rows replace (#1937), each row its own — refused before the first copy exists.
  await assertReplaceable(
    collectionId,
    input.tiles.flatMap((t) => (t.replacesItemId ? [t.replacesItemId] : []))
  );
  // Which lot each copy goes onto — resolved per distinct answer before anything exists, so a lot
  // closed in another tab or one missing on an order with several is a sentence and not a run cut
  // off halfway.
  const lotByAnswer = new Map<string, string>();
  for (const lotId of new Set(answers.map((a) => a.lotId))) {
    const resolved = await resolveTileLot(collectionId, purchaseId, lotId || null);
    const lot = await collectionDb(collectionId).purchaseLot.findUniqueOrThrow({
      where: { id: resolved },
      select: { status: true },
    });
    if (lot.status !== "open") {
      throw new ScanValidationError(
        "That lot is closed. Reopen it before identifying more copies into it."
      );
    }
    lotByAnswer.set(lotId, resolved);
  }

  // What came back from each `intakeStamps` (#1262).
  const outcomes: ArrivingCopy[] = [];
  for (const [i, tile] of tiles.entries()) {
    const a = answers[i];
    const target = { lotId: lotByAnswer.get(a.lotId) as string };
    const [copy] = await intakeStamps(ownerId, collectionId, target, {
      stampId: input.tiles[i].stampId,
      conditionId: a.conditionId,
      certificateStatusId: a.certificateStatusId || null,
      formatId: a.formatId || null,
      locationId: a.location.locationId || null,
      locationRef: a.location.locationRef || null,
      inCollection: a.disposition.inCollection,
      forSale: a.disposition.forSale,
      forTrade: a.disposition.forTrade,
    });
    // The stamps the piece might be (#1651, #3217), through the copy's own write, once the copy
    // exists and before its pictures arrive — the order the condition step's write keeps.
    if (candidateStampIds) await setCopyStamp(ownerId, collectionId, copy.itemId, candidateStampIds);
    // A run's faults are the tile's own and nothing else (#1558): there is no shared answer for them.
    await giveNewCopiesFaults(collectionId, [
      { itemId: copy.itemId, entries: input.tiles[i].faults ?? [] },
    ]);
    // A run's tags (#1599) arrive per tile already decided — the run's shared tags with the tile's
    // own added and its dropped ones taken off, which the dialog works out.
    await giveNewCopiesTags(collectionId, [
      { itemId: copy.itemId, entries: input.tiles[i].tags ?? [] },
    ]);
    // The tile's own value modifier (#3215), on its copy as the single tile's step puts it (#2398).
    const modifier = input.tiles[i].valueModifier;
    if (modifier) {
      await collectionDb(collectionId).item.update({
        where: { id: copy.itemId },
        data: valueModifierColumns(modifier),
      });
    }
    // Each copy gets **its own** tile's pictures — #596's rule, unchanged.
    await consumeTile(collectionId, tile.id, copy.itemId);
    // #149's auto-seed, unless the collector answered for this stamp (#3212).
    if (!stampPhotos.has(input.tiles[i].stampId as string)) {
      await seedStampImage(ownerId, collectionId, copy.itemId);
    }
    outcomes.push(copy);
  }
  // The collector's own answers (#3212), once every copy exists: each chosen tile's front — the same
  // row, now on its copy — becomes its stamp's picture.
  for (const photoId of stampPhotos.values()) {
    if (photoId) await giveStampTilePhoto(ownerId, collectionId, photoId);
  }
  await recordReplacements(
    collectionId,
    input.tiles.flatMap((t, i) =>
      t.replacesItemId ? [{ newItemId: outcomes[i].itemId, oldItemId: t.replacesItemId }] : []
    )
  );
  return outcomes;
}

/**
 * Every dictionary answer a run names, checked against the collection **before** the first copy is
 * created — `intakeStamps` checks the same things, but one copy at a time, and a refusal on the ninth
 * would leave eight tiles identified and the rest not.
 */
async function assertRunAnswersExist(
  collectionId: string,
  answers: readonly RunCopyDetails[]
): Promise<void> {
  const distinct = (pick: (a: RunCopyDetails) => string) =>
    [...new Set(answers.map(pick).filter(Boolean))];
  const conditionIds = distinct((a) => a.conditionId);
  const certIds = distinct((a) => a.certificateStatusId);
  const formatIds = distinct((a) => a.formatId);
  const locationIds = distinct((a) => a.location.locationId);
  const [conditions, certs, formats, locations] = await Promise.all([
    collectionDb(collectionId).stampCondition.count({ where: { collectionId, id: { in: conditionIds }, ...COPY_CONDITION_WHERE } }),
    collectionDb(collectionId).certificateStatus.count({ where: { collectionId, id: { in: certIds } } }),
    collectionDb(collectionId).stampFormat.count({ where: { collectionId, id: { in: formatIds } } }),
    collectionDb(collectionId).location.findMany({
      where: { collectionId, id: { in: locationIds } },
      select: { assignable: true },
    }),
  ]);
  if (conditions !== conditionIds.length) {
    throw new ScanValidationError("Condition not found in this collection.");
  }
  if (certs !== certIds.length) {
    throw new ScanValidationError("Certificate status not found in this collection.");
  }
  if (formats !== formatIds.length) {
    throw new ScanValidationError("Format not found in this collection.");
  }
  if (locations.length !== locationIds.length) {
    throw new ScanValidationError("Location not found in this collection.");
  }
  if (locations.some((l) => !l.assignable)) {
    throw new ScanValidationError("This location cannot hold copies. Pick an assignable location.");
  }
}

// ── Assigning a tile to a copy that already exists ────────────────────────────────────────────

/**
 * Give the tile's images to a copy **already on this order** — the auction path.
 *
 * Allowed on a **closed** lot, unlike creating a copy. Closing freezes the money (ADR-0009 §3),
 * and a photograph is not money: it changes no catalogue price, no weight and no cost basis. What
 * a closed lot refuses is a *new* copy, because that would change the set the pool was split
 * across — and that refusal is `intakeStamps`', where it belongs.
 *
 * The target must be on the same **purchase** (#586), which is the improvement rather than the
 * concession: at a settlement the copies that need photographs are every line of every won lot,
 * arriving in one envelope and scanned on one card, and the old same-lot rule made most of them
 * unreachable from the tile in front of the collector. This path asks nothing about lots because
 * the copy already has one — it is only *creating* a copy that has to name one.

 */
export async function assignTileToCopy(
  ownerId: string,
  collectionId: string,
  tileId: string,
  itemId: string
): Promise<TileOutcome> {
  const tile = await loadOpenTile(ownerId, collectionId, tileId);

  const item = await collectionDb(collectionId).item.findUnique({
    where: { id: itemId },
    select: {
      id: true,
      itemNo: true,
      collectionId: true,
      lot: { select: { purchaseId: true } },
      photos: { select: { role: true } },
    },
  });
  if (!item) throw new ScanAuthError("Copy not found or access denied.");
  if (item.collectionId !== tile.collectionId) {
    throw new ScanAuthError("Copy not found or access denied.");
  }
  // The copy has to be **on that order** — #586's rule, and the one that makes the candidate list
  // the settled parcel's own lines.
  if (item.lot?.purchaseId !== tile.purchaseId) {
    throw new ScanValidationError("That copy is not on this order.");
  }

  // Front and back are singleton slots per owner. A copy that already holds one of the roles this
  // tile carries is refused rather than resolved by demoting the crop to an extra — an image quietly
  // filed where the copy's front is looked for is worse than a sentence saying which slot is taken.
  //
  // `tile-photo-roles.ts` owns this comparison, and the **candidate list reads the same rule** so it
  // cannot offer what this refuses.
  const clash = conflictingPhotoRoles(
    photoRolesPresent(tile.photos),
    photoRolesPresent(item.photos)
  );
  if (clash.length > 0) {
    throw new ScanValidationError(
      `Copy ${formatItemNo(item.itemNo)} already has ${clash.length === 2 ? "front and back images" : `a ${clash[0]} image`}. Remove ${clash.length === 2 ? "them" : "it"} first, or pick another copy.`
    );
  }

  await consumeTile(tile.collectionId, tile.id, item.id);
  await seedStampImage(ownerId, collectionId, item.id);
  return { itemId: item.id, itemNo: item.itemNo };
}

// ── Correcting an identification ──────────────────────────────────────────────────────────────

/**
 * What a correction answers — **the identification's own questions**, asked again.
 *
 * Deliberately the same shape as {@link TileIdentification} minus `lotId`, because the two are the
 * same act: identifying a piece is answering *which stamp, in what condition, with what certificate,
 * in what format, filed where, held for what* — and being wrong about the first of those does not
 * make the rest unaskable. A correction that took only a stamp id would have been a second, poorer
 * vocabulary for one question, and the collector who re-identifies a piece has it in the tweezers:
 * the condition read off the wrong stamp is very often wrong with it.
 *
 * **`lotId` is absent, and that is the one real difference.** A copy takes its cost basis from a lot
 * (ADR-0009 §3), so moving one between lots is a decision about *money* rather than about what the
 * piece is; the copy already has a lot, and this path leaves it exactly where it is.
 */
export interface TileReidentification {
  stampId: string;
  /** How the piece was franked and posted (#2359); absent leaves it as it is. */
  franking?: Franking;
  /** The stamps the piece might be (#1651), or none — a correction re-answers the set too. */
  candidateStampIds?: readonly string[] | null;
  /** Null for a piece, which has none (#2383); a loose stamp without one is refused on write. */
  conditionId: string | null;
  certificateStatusId?: string | null;
  locationId?: string | null;
  locationRef?: string | null;
  formatId?: string | null;
  inCollection?: boolean;
  forSale?: boolean;
  forTrade?: boolean;
  /** The whole list of stamps on the piece, `stampId` first (#750), or absent to leave the entries
   * alone. A correction of a cover sends it every time — including one taken back down to a single
   * stamp, which is the one way the extra entries come off — because being wrong about which stamps
   * are on a piece is as much a mis-identification as being wrong about the first. */
  stamps?: readonly ItemStampEntryInput[] | null;
  /** {@link TileIdentification.stampPhotoTileId}, on a correction: the tile being corrected or
   * null, and absent for the auto-seed. */
  stampPhotoTileId?: string | null;
}

/**
 * Identify the copy a consumed tile became **again** — the identification corrected from the tile it
 * was made on.
 *
 * The correction was always possible; what it cost was the problem. A tile whose stamp turns out to
 * be wrong is discovered *on this card* — the piece beside it settles the shade, the perforation
 * gauge says 14 rather than 14½ — and until now the only way to act on it was to leave the card,
 * find that one copy among a parcel's hundreds in the copies list, and edit it there. On a card of
 * forty that is the same cost as the mis-identification itself, so the answer is put where the
 * doubt is: the tile's own dialog, running **the whole identification chain** — picker, the issue
 * and stamp dialogs it can open, then the condition step — with the piece on screen throughout
 * (#592), exactly as identifying it the first time did.
 *
 * **It re-answers the copy; it does not create one.** The copy's number, its lot, its delivery state
 * and its images are not questions the identification asks, so they are untouched — and running
 * `intakeStamps` again would produce a *second* copy rather than correct the one that exists. So
 * this is `updateItem`, which is also what makes a changed stamp land in `ItemVariantHistory`
 * exactly as the same correction made from the copies list does: one write, one record of it,
 * whichever screen it was reached from.
 *
 * **No new refusal on a closed lot.** Closing splits the pool across the copies the lot had
 * (ADR-0009 §3) and this creates no copy and removes none, so the set the split was over is
 * unchanged; re-pointing an existing copy's stamp is already allowed from the copies list on a
 * closed lot, and a rule invented here would be a second answer to one question.
 *
 * The new stamp is offered the tile's front as its catalogue image on the same terms the original
 * identification offered it (#149's auto-seed, {@link seedStampImage}): the guard is *that stamp
 * has no picture at all*, so it is a no-op in every case but the one it exists for. The stamp that
 * was wrong keeps whatever it was seeded with — deleting a catalogue photo is a decision of its own,
 * and one this path must not take on the collector's behalf.
 */
export async function reidentifyTileCopy(
  ownerId: string,
  collectionId: string,
  tileId: string,
  input: TileReidentification
): Promise<TileOutcome> {
  if (!input.stampId) throw new ScanValidationError("Pick the stamp this piece actually is.");
  // No condition is a piece's answer (#2383); `updateItem` refuses a loose stamp without one.
  const stamps = input.stamps && input.stamps.length > 0 ? input.stamps : undefined;
  // The pointer is the first entry (ADR-0044 §2), and refinement history is written against the
  // stamp this correction names — so a list leading with a different stamp would record one
  // re-identification and file the piece under another.
  if (stamps && stamps[0].stampId !== input.stampId) {
    throw new ScanValidationError("The first stamp on the piece has to be the one it is identified as.");
  }
  const tile = await loadTileForOwner(ownerId, collectionId, tileId);
  if (tile.state !== "consumed") {
    throw new ScanValidationError("This tile has not become a copy, so there is nothing to correct.");
  }
  // A copy deleted after the tile was worked through leaves the tile `consumed` with nothing behind
  // it (`SetNull`). There is no copy to re-identify and no images to re-identify it with — they left
  // with the copy — so this says so rather than failing on a null id.
  if (!tile.itemId) {
    throw new ScanValidationError(
      "The copy this tile became has been deleted, so there is nothing to re-identify."
    );
  }
  // The stamp's picture (#1340) is checked by the identification's own rule, against the tile as it
  // was cut: its crops left it for the copy, and the copy's front is that very row.
  const copyPhotos = await collectionDb(collectionId).photo.findMany({
    where: { itemId: tile.itemId },
    select: { id: true, role: true },
  });
  // The stamps on the piece as the correction leaves them: the list sent, or the copy's own.
  const stampCount = stamps
    ? stampTotal(stamps)
    : (await collectionDb(collectionId).item.findUniqueOrThrow({ where: { id: tile.itemId }, select: { stampCount: true } }))
        .stampCount;
  const stampPhotoFrom = chosenStampPhoto(
    [{ id: tile.id, photos: copyPhotos }],
    input.stampPhotoTileId,
    { formatId: input.formatId, stampCount }
  );
  // Every field the step asked for is written, including the ones left empty: the condition dialog
  // opens on **what the copy is now**, so a blank is the collector clearing an answer rather than
  // declining to give one. Absent instead of null would make *remove the certificate* impossible
  // from the one surface that shows it.
  const { item } = await updateItem(ownerId, tile.collectionId, tile.itemId, {
    stampId: input.stampId,
    conditionId: input.conditionId || null,
    certificateStatusId: input.certificateStatusId ?? null,
    formatId: input.formatId ?? null,
    locationId: input.locationId ?? null,
    locationRef: input.locationRef ?? null,
    inCollection: input.inCollection ?? false,
    forSale: input.forSale ?? false,
    forTrade: input.forTrade ?? false,
    // Through `updateItem`'s own list write (#746), so the copy's columns and the stamps on it are
    // one save and one transaction, exactly as the copy dialog saves them.
    ...(stamps ? { stamps } : {}),
    // The set the piece might be (#1651) — or none, which drops one the copy carried.
    candidateStampIds: input.candidateStampIds ?? [],
    ...(input.franking ? { franking: input.franking } : {}),
  }, { source: "scan" });
  if (input.stampPhotoTileId === undefined) await seedStampImage(ownerId, collectionId, item.id);
  if (stampPhotoFrom) await giveStampTilePhoto(ownerId, collectionId, stampPhotoFrom);
  // A correction says what the piece really is, so the AI's read is scored again against it (#3182).
  await recordReadOutcome(collectionId, tile.id, item.id);
  return { itemId: item.id, itemNo: item.itemNo };
}

// ── Discarding ────────────────────────────────────────────────────────────────────────────────

/**
 * Record that a tile became **nothing**, and why.
 *
 * The images stay on the tile: a discard is not a delete. It leaves the unidentified count — it
 * has been dealt with, and a count that kept nagging about junk would be a count nobody reads —
 * and it survives the lot closing, because for a stockbook bought sight-unseen the discarded tiles
 * are the only record of what the parcel actually held.
 *
 * The note is optional and the screen does not stop to ask for one: *junk* is a complete answer,
 * and demanding a sentence for it would make the cheap outcome the expensive one, which is how a
 * queue stops being worked through. `noteDiscardedTile` is where a note is added afterwards, on
 * the rare tile that deserves one.
 */
export async function discardTile(
  ownerId: string,
  collectionId: string,
  tileId: string,
  note?: string | null
): Promise<void> {
  await discardTiles(ownerId, collectionId, [tileId], note);
}

/**
 * Discard a **run of tiles** — the answer a card of junk needs most, and the one the selection bar
 * could not give.
 *
 * One tile is this call with one tile in it, exactly as {@link identifyTilesAsNewCopies} is the one
 * door for identification. The pass is **refused before anything is written**
 * ({@link loadSelectedTiles}), so a stale strip in a second tab costs a sentence rather than half a
 * card discarded with nothing saying which half.
 */
export async function discardTiles(
  ownerId: string,
  collectionId: string,
  tileIds: string[],
  note?: string | null
): Promise<void> {
  const tiles = await loadSelectedTiles(ownerId, collectionId, tileIds);
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const tile of tiles) {
      await tx.scanTile.update({
        where: { id: tile.id },
        data: {
          state: "discarded",
          // A blank note leaves whatever is already there, which matters for exactly one tile: a
          // **parked** one (#597), whose note says what the doubt was. Discarding it is the answer to
          // that doubt turning out to be "nothing worth keeping", so *dark or light blue?* is a fair
          // record of why it went — and the screen sends a blank note on every discard, so clearing
          // it here would silently throw away the only sentence the collector wrote about the piece.
          note: note?.trim() || tile.note,
        },
      });
    }
  });
  for (const batchNo of new Set(tiles.map((tile) => tile.batchNo))) {
    await stampBatchIfFinished(tiles[0], batchNo);
  }
}

// ── Parking (#597) ────────────────────────────────────────────────────────────────────────────

/**
 * Set a tile aside as **still to be identified** — the piece that cannot be told apart from its
 * picture.
 *
 * Some variants are not settled on screen at all: a watermark, two shades of the same blue, a paper
 * difference. Settling one means leaving the desk for the colour key, the UV lamp or the reference
 * album, and doing that the moment each such piece turns up pays for the trip once per stamp. **The
 * value is not the flag; it is that the parked pieces collect**, so the trip is made once for
 * thirty of them — the same batching the whole scan-first pass is built on.
 *
 * So it is **neither of the two states it sits between**. Not `discarded`: that piece deliberately
 * became nothing and leaves the queue for good, while this one is still going to become a copy. Not
 * plain `unidentified` either, or working through the card would keep offering it, which is
 * precisely the interruption being avoided. It therefore keeps every door a waiting tile has —
 * {@link identifyTilesAsNewCopies} and {@link assignTileToCopy} take it, the strip's tick box
 * offers it, a back can still be paired onto it — and only leaves the *sweep*.
 *
 * **The note is the point, and it is optional.** *Watermark?* — *dark or light blue?* — *check perf
 * against Mi 200*: written while the doubt is fresh, read when the collector comes back and would
 * otherwise have to derive the doubt again from the picture that could not answer it. Optional for
 * the discard note's own reason: *something is off here* is a complete thought. The two differ in
 * **when** the sentence is asked for, and that difference is a fact about which case is ordinary: a
 * discard's note is the rare one, so it acts first and the note follows; a parked tile's is the
 * usual one, so the screen asks at the button and passes whatever was typed — blank included —
 * straight into this one write. {@link noteTile} is where it is changed afterwards.
 *
 * A parked tile can never finish a batch, which {@link stampBatchIfFinished} enforces by counting
 * it as outstanding: were it not, #578 would sweep the card's retained scan after thirty days and
 * the collector would come back to the doubtful piece to find the picture they came back for is
 * gone.
 */
export async function parkTile(
  ownerId: string,
  collectionId: string,
  tileId: string,
  note?: string | null
): Promise<void> {
  await parkTiles(ownerId, collectionId, [tileId], note);
}

/**
 * Set a **run of tiles** aside under one sentence.
 *
 * The state's whole value is that the parked pieces collect, so a run of them is the ordinary case
 * rather than a bulk convenience: a card of one definitive in two shades is thirty pieces posing one
 * question, and the note answers it once — *dark or light blue?* is as true of the thirtieth piece as
 * of the first. The note is written to **each** tile rather than kept anywhere shared: it is read
 * from the tile the collector opens months later, and a note that lived on a selection would be gone
 * by then.
 */
export async function parkTiles(
  ownerId: string,
  collectionId: string,
  tileIds: string[],
  note?: string | null
): Promise<void> {
  const tiles = await loadSelectedTiles(ownerId, collectionId, tileIds);
  for (const tile of tiles) {
    if (tile.state === "parked") {
      // Already where it is being asked to go — not an error worth a sentence, the note being all a
      // second park could be saying. It **fills a blank note and never replaces one**: this is only
      // reachable from a mixed run (the single tile's button is absent once it is parked), where the
      // parked pieces may be carrying doubts written on another day, and a sentence overwritten by a
      // press aimed at the pieces beside it would be gone with nothing saying so. Changing one is
      // the tile's own note field.
      if (note?.trim() && !tile.note?.trim()) await noteTile(ownerId, collectionId, tile.id, note);
      continue;
    }
    await collectionDb(collectionId).scanTile.update({
      where: { id: tile.id },
      data: { state: "parked", note: note?.trim() || null },
    });
    // No `stampBatchIfFinished`: a parked tile is outstanding, so it cannot be what finishes a
    // batch. Stated rather than left to the count, because this is the write the guarantee is about.
  }
}

// ── The shortlist a parked tile carries (#607) ────────────────────────────────────────────────

/** A shortlist's stamp, listed or ruled out, is one of the tile's own collection. */
async function assertStampInCollection(collectionId: string, stampId: string): Promise<void> {
  const stamp = await collectionDb(collectionId).stamp.findFirst({ where: { id: stampId, collectionId }, select: { id: true } });
  if (!stamp) throw new ScanValidationError("That stamp is not in this collection.");
}

/**
 * Add a stamp to a tile's shortlist — one of the things this piece **could be**.
 *
 * Discovering that a piece cannot be identified from its picture is not free: to know that a
 * watermark or a shade decides it, the collector has already worked out which stamps it could be.
 * #597 kept the note and threw that narrowing away, so the return sitting started from the catalogue
 * again. This keeps it, and {@link listPurchaseScans} hands it back as one-press identifications.
 *
 * **Only on a tile still to be identified** (`loadOpenTile`), which is the same gate every other
 * working verb here passes: a shortlist on a tile that has already become a copy would be a
 * possibility list for a question with an answer. In practice it is the parked tile's, parking being
 * where the narrowing happens — but the state is not checked separately, because a candidate written
 * a moment before the tile is parked is the same fact as one written a moment after, and a refusal
 * there would only make the collector do the two in the app's preferred order.
 *
 * The stamp must be in the tile's **own collection**: a shortlist that could name another
 * collection's stamp would be offering to identify a piece as something this order cannot hold.
 *
 * Re-adding is a no-op rather than an error — `(tileId, stampId)` is the primary key, so the row
 * *is* the fact, and a second press of the same stamp in the picker means what the first did.
 */
export async function addTileCandidate(
  ownerId: string,
  collectionId: string,
  tileIds: string[],
  stampId: string
): Promise<void> {
  const tiles = await loadSelectedTiles(ownerId, collectionId, tileIds);
  await assertStampInCollection(tiles[0].collectionId, stampId);
  // Written to every ticked tile, because a shortlist built through a selection is a statement about
  // the run: five pieces narrowed to the same pair is one trip to the colour key, and it is read off
  // whichever of them the collector opens when they get back. A stamp pressed twice — or pressed onto
  // a run one tile already carries it on — means what the first press did.
  await collectionDb(collectionId).scanTileCandidate.createMany({
    data: tiles.map((tile) => ({ tileId: tile.id, stampId })),
    skipDuplicates: true,
  });
  // Listing a stamp again is taking back its ruling out (#3181): the AI may suggest it again.
  await collectionDb(collectionId).scanTileRuledOut.deleteMany({ where: { tileId: { in: tiles.map((t) => t.id) }, stampId } });
}

/** Take a stamp off a tile's shortlist. A possibility ruled out is the ordinary progress of the
 * work this state exists for, so removing one costs exactly what adding it did — and a stamp that
 * is not on the list is not an error, the end state being what was asked for either way. */
export async function removeTileCandidate(
  ownerId: string,
  collectionId: string,
  tileIds: string[],
  stampId: string
): Promise<void> {
  const tiles = await loadSelectedTiles(ownerId, collectionId, tileIds);
  await assertStampInCollection(tiles[0].collectionId, stampId);
  // Off all of them, the mirror of adding: ruling a possibility out is a conclusion about the run,
  // and a stamp left standing on one tile of five would be the shortlist disagreeing with itself.
  await collectionDb(collectionId).scanTileCandidate.deleteMany({
    where: { tileId: { in: tiles.map((t) => t.id) }, stampId },
  });
  // And remembered as ruled out (#3181), so an AI read — the next one on this tile, or Suggest
  // again — never puts it back. Only adding the stamp by hand takes it off this list.
  await collectionDb(collectionId).scanTileRuledOut.createMany({
    data: tiles.map((t) => ({ tileId: t.id, stampId })),
    skipDuplicates: true,
  });
}

/**
 * Write (or clear) a tile's note.
 *
 * Two states carry one, for the same reason and in the same shape. A **discard** takes one click
 * and asks for nothing, because on a parcel full of junk it is the frequent answer and a note form
 * in front of it would make the cheap outcome the expensive one; the note is reachable afterwards —
 * here — on the tile that earns one. **Parking** (#597) is the same bargain: the doubt is written
 * while it is fresh, but never demanded.
 *
 * What a note is *for* differs by state and is worth keeping straight: a discard's says what the
 * parcel held (*thinned*), for the sight-unseen stockbook where the tiles are the only record; a
 * parked one's says what to check (*watermark?*), for the collector returning to it with the lamp.
 */
export async function noteTile(
  ownerId: string,
  collectionId: string,
  tileId: string,
  note: string | null
): Promise<void> {
  const tile = await loadTileForOwner(ownerId, collectionId, tileId);
  if (tile.state !== "discarded" && tile.state !== "parked") {
    throw new ScanValidationError("Only a discarded or parked tile carries a note.");
  }
  await collectionDb(collectionId).scanTile.update({
    where: { id: tile.id },
    data: { note: note?.trim() || null },
  });
}

/**
 * Correct the perforation the app read off a tile's picture (#3805), or take the correction back with
 * null, which leaves the reading.
 *
 * Kept as it was typed, in the form a catalogue prints, and only where `perforation.ts` can read it: it
 * is compared with the other tiles and with the candidates, and a value nothing can compare would
 * silently switch both off. It says nothing of a stamp or a copy, and ends with the tile's wait.
 */
export async function setTilePerforation(
  ownerId: string,
  collectionId: string,
  tileId: string,
  correction: string | null
): Promise<void> {
  const tile = await loadOpenTile(ownerId, collectionId, tileId);
  const perforationCorrection = correction === null ? null : parsePerforationCorrection(correction);
  if (correction !== null && perforationCorrection === null) {
    throw new ScanValidationError(PERFORATION_CORRECTION_HINT);
  }
  await collectionDb(collectionId).scanTile.update({
    where: { id: tile.id },
    data: { perforationCorrection },
  });
}

/**
 * Put a discarded or a parked tile back in the queue.
 *
 * One door for both, because it is one move: the tile returns to `unidentified` and its note goes
 * with the state that carried it. For a **discard** it is the undo that makes the one-click discard
 * safe — its images never left, so there is nothing to restore, and a mis-click on a card of forty
 * should not need a re-cut. For a **parked** tile (#597) it is the *ordinary* end of the wait: the
 * answer is known, so the piece rejoins the queue and the doubt it was carrying is spent.
 *
 * A **consumed** tile has no such door — its images belong to a copy now, and the way back is to
 * delete that copy.
 */
export async function returnTilesToQueue(
  ownerId: string,
  collectionId: string,
  tileIds: string[]
): Promise<void> {
  // Loaded and checked in full first, the rule every plural verb here follows: a run of parked
  // pieces put back together is one act, and one of them having been discarded in another tab is a
  // sentence rather than half a run restored.
  const tiles = await loadTilesForOwner(ownerId, collectionId, [...new Set(tileIds)]);
  if (tiles.some((tile) => tile.state !== "discarded" && tile.state !== "parked")) {
    throw new ScanValidationError("Only a discarded or parked tile can be put back.");
  }
  await collectionDb(collectionId).$transaction(async (tx) => {
    for (const tile of tiles) await restoreTile(tx, tile);
  });
}

async function restoreTile(tx: DbTransaction, tile: WorkedTile): Promise<void> {
  await tx.scanTile.update({
    where: { id: tile.id },
    data: { state: "unidentified", note: null },
  });
  // The shortlist goes with the note, and for the same reason (#607): putting a piece back is the
  // collector saying the doubt is spent — either it was a mis-click or the answer is now known — so
  // what was written *about the doubt* is spent with it. A discard is the other case and keeps both,
  // being the only record of what a sight-unseen parcel held.
  await tx.scanTileCandidate.deleteMany({ where: { tileId: tile.id } });
  // The AI's read and the stamps ruled out are part of that doubt (#3181), and go with it.
  await tx.scanTileRuledOut.deleteMany({ where: { tileId: tile.id } });
  await tx.scanTileSuggestion.deleteMany({ where: { tileId: tile.id } });
  // The batch has something waiting again, so it is no longer finished with. Clearing this is what
  // keeps #578 from sweeping the original out from under a batch still being worked. A parked tile
  // never let it be stamped in the first place, so this is a no-op on that path and the guard on
  // `batchDoneAt: { not: null }` says so.
  await tx.scanSheet.updateMany({
    where: { ...scanOwnerWhere(tile), batchNo: tile.batchNo, batchDoneAt: { not: null } },
    data: { batchDoneAt: null },
  });
}

// ── The two writes every outcome shares ───────────────────────────────────────────────────────

/** Hand the tile's `Photo` rows to the copy, mark the tile consumed, and stamp the batch if that
 * was the last one waiting — one transaction, because a tile whose images moved but whose state
 * did not would be a tile the re-cut guard no longer protects. */
async function consumeTile(collectionId: string, tileId: string, itemId: string): Promise<void> {
  const tile = await collectionDb(collectionId).$transaction(async (tx) => {
    await movePhotosToItem(tx, tileId, itemId);
    // **Nothing survives the identification** (#607). What the copy became is the record, and
    // refinement history (#101/#130) is where a later change of mind is written — a shortlist left
    // standing beside it would be a second, staler account of the same question, and the first place
    // it would be read is the tile dialog of a piece that is already in the box.
    await tx.scanTileCandidate.deleteMany({ where: { tileId } });
    await tx.scanTileRuledOut.deleteMany({ where: { tileId } });
    return tx.scanTile.update({
      where: { id: tileId },
      data: { state: "consumed", itemId },
      select: { collectionId: true, purchaseId: true, batchNo: true },
    });
  });
  await stampBatchIfFinished(tile, tile.batchNo);
  // Every identification passes here, so this is where the AI's read of the tile is scored (#3182).
  await recordReadOutcome(collectionId, tileId, itemId);
}

/**
 * Reassign a tile's crops to a copy — **one column on the row that already exists**.
 *
 * This is what ADR-0033 §2 bought by making a tile's images `Photo` rows under a fourth owner
 * rather than something of their own: no bytes are copied, no second row is created, and the
 * storage total, the serving route and every cleanup keep working because nothing about the photo
 * changed except who owns it.
 *
 * `sortOrder` is set to the copy's own convention (front before back), since a tile's rows were
 * written in cut order and a copy reads them in role order.
 */
async function movePhotosToItem(
  tx: DbTransaction,
  tileId: string,
  itemId: string
): Promise<void> {
  const photos = await tx.photo.findMany({
    where: { tileId },
    select: { id: true, role: true },
  });
  for (const photo of photos) {
    await tx.photo.update({
      where: { id: photo.id },
      data: { tileId: null, itemId, sortOrder: photo.role === "back" ? 1 : 0 },
    });
  }
}

/**
 * The front photo the collector chose to give the stamp (#1340), checked before anything is written:
 * one of the tiles being identified, in the **default format**, carrying **one stamp**, and carrying a
 * front. Null when the answer is absent or null — the auto-seed, or nothing.
 *
 * The format rule is #346's, for the same reason: a block's or a pair's picture misrepresents the
 * single stamp the catalogue entry stands for, and a cover's is a picture of none of its stamps
 * (#2370). The dialog does not offer the choice on either, so a request that makes it anyway is
 * refused rather than quietly dropped.
 */
function chosenStampPhoto(
  tiles: readonly { id: string; photos: readonly { id: string; role: string | null }[] }[],
  stampPhotoTileId: string | null | undefined,
  piece: { formatId: string | null | undefined; stampCount: number }
): string | null {
  if (stampPhotoTileId == null) return null;
  const tile = tiles.find((t) => t.id === stampPhotoTileId);
  if (!tile) {
    throw new ScanValidationError("The stamp's picture has to come from a tile being identified.");
  }
  if (piece.formatId) {
    throw new ScanValidationError(
      "Only a single's picture can become the stamp's photo — this piece has a format."
    );
  }
  if (!pieceIsItsStamp(piece)) {
    throw new ScanValidationError(
      "Only a single's picture can become the stamp's photo — this piece carries several stamps."
    );
  }
  const front = tile.photos.find((p) => p.role === "front");
  if (!front) throw new ScanValidationError("That tile has no front picture to give the stamp.");
  return front.id;
}

/**
 * A run's answers to *use a tile's front as the stamp's photo* (#3212), checked before anything is
 * written: by stamp, the front photo that becomes its picture, or null for *give it nothing*. A
 * stamp absent from the map is left to the auto-seed.
 *
 * {@link chosenStampPhoto}'s rules, per stamp — the tile is one of the run's, a single in the default
 * format, and has a front — plus the two a run adds: the stamp is one the run identifies, and the
 * tile is identified **as that stamp**, since a run holds several and a tile's picture is a picture
 * of its own stamp only.
 */
function chosenRunStampPhotos(
  tiles: readonly { id: string; photos: readonly { id: string; role: string | null }[] }[],
  runTiles: readonly { tileId: string; stampId: string | null }[],
  answers: readonly { formatId: string }[],
  stampPhotos: readonly RunStampPhoto[]
): Map<string, string | null> {
  const chosen = new Map<string, string | null>();
  for (const { stampId, tileId } of stampPhotos) {
    if (chosen.has(stampId)) {
      throw new ScanValidationError("The stamp's picture was answered twice for one stamp.");
    }
    if (!runTiles.some((t) => t.stampId === stampId)) {
      throw new ScanValidationError("The stamp's picture was answered for a stamp this run does not identify.");
    }
    if (tileId === null) {
      chosen.set(stampId, null);
      continue;
    }
    const index = runTiles.findIndex((t) => t.tileId === tileId);
    if (index >= 0 && runTiles[index].stampId !== stampId) {
      throw new ScanValidationError(
        "The stamp's picture has to come from a tile identified as that stamp."
      );
    }
    chosen.set(
      stampId,
      chosenStampPhoto(tiles, tileId, {
        formatId: index >= 0 ? answers[index].formatId || null : null,
        stampCount: 1,
      })
    );
  }
  return chosen;
}

/** The stamps a list of entries describes, summed as `Item.stampCount` sums them (ADR-0044 §4). */
function stampTotal(stamps: readonly ItemStampEntryInput[]): number {
  return stamps.reduce((sum, entry) => sum + (entry.quantity ?? 1), 0);
}

/** Make a tile's front — by then its copy's — the stamp's main picture (#1340). Best-effort for
 * {@link seedStampImage}'s reason: the copy and its images are already committed, and failing the
 * identification over the catalogue picture would leave the collector unsure the copy exists. */
async function giveStampTilePhoto(
  ownerId: string,
  collectionId: string,
  photoId: string
): Promise<void> {
  await makeCopyPhotoStampMain(ownerId, collectionId, photoId).catch((err) => {
    logError("Tile front → stamp main failed", err);
  });
}

/** #149's auto-seed, reached from the scan path: the first photograph of a stamp identifies the
 * catalogue entry too. Best-effort — the copy and its images are already committed, and a stamp
 * that stays imageless is a smaller thing to go wrong than a failed identification. */
async function seedStampImage(
  ownerId: string,
  collectionId: string,
  itemId: string
): Promise<void> {
  const front = await collectionDb(collectionId).photo.findFirst({
    where: { itemId, role: "front" },
    select: { id: true },
  });
  if (!front) return;
  await autoSeedStampMainFromFront(ownerId, collectionId, itemId, front.id).catch((err) => {
    logError("Auto-promote tile front → stamp main failed", err);
  });
}

/**
 * Stamp the batch when its **last** tile leaves `unidentified`.
 *
 * From that moment there is nothing left on the batch to re-cut — a re-cut keeps every tile that
 * became a copy (#2055), because those tiles' `Photo` rows are the copies' now — so the retained
 * original, the largest object the app stores, has no remaining function. Nothing in #567 reads this; #578's retention
 * sweep does, on the closed-offer photos' TTL-after-a-terminal-state pattern (#512).
 *
 * Written on the batch's **sheets** because that is what the sweep will delete, and only where it
 * is not already set, so a batch finished with twice keeps the first moment.
 */
async function stampBatchIfFinished(owner: ScanOwner, batchNo: number): Promise<void> {
  // **A batch with a parked tile is not finished with** (#597). That tile is still going to become
  // a copy, and the retention sweep taking the card's scan would remove the very picture the
  // collector is coming back to it for — so both outstanding states count here, and the list is
  // `scan-sheets.ts`' one rather than a second reading of what "still waiting" means.
  const waiting = await collectionDb(owner.collectionId).scanTile.count({
    where: { ...scanOwnerWhere(owner), batchNo, state: { in: [...OPEN_TILE_STATES] } },
  });
  if (waiting > 0) return;
  // **Nor is one with a sheet waiting to be cut again** (#2055): a re-cut around copies leaves the
  // rest of the card to be drawn, and the sweep must not take the scan it is drawn on.
  const pendingCut = await collectionDb(owner.collectionId).scanSheet.count({
    where: { ...scanOwnerWhere(owner), batchNo, recutPending: true },
  });
  if (pendingCut > 0) return;
  await collectionDb(owner.collectionId).scanSheet.updateMany({
    where: { ...scanOwnerWhere(owner), batchNo, batchDoneAt: null },
    data: { batchDoneAt: new Date() },
  });
}

// ── Loading ───────────────────────────────────────────────────────────────────────────────────

const WORKED_TILE_SELECT = {
  id: true,
  collectionId: true,
  purchaseId: true,
  batchNo: true,
  // Only for naming a tile in a refusal — *Tile 7 has no stamp* is findable on the card.
  position: true,
  state: true,
  note: true,
  // Only a consumed tile has one, and only `reidentifyTileCopy` reads it — the copy the tile
  // became, which is what a correction re-points.
  itemId: true,
  photos: { select: { id: true, role: true } },
} satisfies Prisma.ScanTileSelect;

type WorkedTile = Prisma.ScanTileGetPayload<{ select: typeof WORKED_TILE_SELECT }>;

async function loadTileForOwner(ownerId: string, collectionId: string, tileId: string) {
  const [tile] = await loadTilesForOwner(ownerId, collectionId, [tileId]);
  return tile;
}

/** The tiles named, in the order they were named, in one read: a card of forty-eight is worked in
 * one go. Any that is not this owner's refuses them all. */
async function loadTilesForOwner(
  ownerId: string,
  collectionId: string,
  tileIds: readonly string[]
): Promise<WorkedTile[]> {
  await assertScanCollectionOwner(ownerId, collectionId);
  const found = await collectionDb(collectionId).scanTile.findMany({
    where: { id: { in: [...tileIds] }, collectionId },
    select: WORKED_TILE_SELECT,
  });
  const byId = new Map(found.map((tile) => [tile.id, tile]));
  return tileIds.map((tileId) => {
    const tile = byId.get(tileId);
    if (!tile) throw new ScanAuthError("Tile not found or access denied.");
    return tile;
  });
}

/**
 * A tile can only be worked on while it is still outstanding. Consumed twice would give two copies
 * the same images — except that the second move would find none, so the second copy would simply
 * get nothing and nobody would be told.
 *
 * **Parked counts as outstanding** (#597), and that is the whole point of the state: the return
 * sitting is exactly when several settle at once — five parked pieces that turn out to be the same
 * variant are identified in one pass — so every path that works a waiting tile takes a parked one
 * unchanged. Only the two real ends are refused.
 */
/**
 * The tiles a **selection** names, every one of them checked before any of them is written to.
 *
 * The rule {@link identifyTilesAsNewCopies} states for identification, applied to the outcomes that
 * followed it: a stale strip in a second tab should cost a sentence rather than a half-worked
 * selection with nothing on screen saying which half. A tile named twice is refused rather than
 * quietly de-duplicated, since a count on the bar that is not the number of tiles written to is the
 * kind of disagreement nobody notices, and everything here must stay on **one order** — the pass is
 * about a card on the desk.
 */
async function loadSelectedTiles(ownerId: string, collectionId: string, tileIds: string[]) {
  if (tileIds.length === 0) throw new ScanValidationError("Pick at least one tile.");
  if (new Set(tileIds).size !== tileIds.length) {
    throw new ScanValidationError("The same tile was named twice.");
  }
  const tiles = await loadTilesForOwner(ownerId, collectionId, tileIds);
  tiles.forEach(assertOpenTile);
  // Two tiles of one collection can still belong to different orders. A selection is a pass over
  // **one card's** pieces, and a card has exactly one owner.
  if (tiles.some((t) => t.purchaseId !== tiles[0].purchaseId)) {
    throw new ScanValidationError("Those tiles are not all on the same card.");
  }
  return tiles;
}

async function loadOpenTile(ownerId: string, collectionId: string, tileId: string) {
  return assertOpenTile(await loadTileForOwner(ownerId, collectionId, tileId));
}

function assertOpenTile(tile: WorkedTile): WorkedTile {
  if (!isOpenTileState(tile.state)) {
    throw new ScanValidationError(
      tile.state === "consumed"
        ? "That tile has already become a copy."
        : "That tile was discarded. Put it back first if you want to identify it."
    );
  }
  return tile;
}
