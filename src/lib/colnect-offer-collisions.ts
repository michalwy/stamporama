// **Colnect ID taken by #N** (#3055) — the pure half.
//
// Colnect takes one offer per item and condition, while offers here are built per catalogue stamp.
// Two of them can therefore head for the same Colnect entry: a variant listed under its parent item
// (#3053) beside another variant of that parent, or an umbrella's copy listed under its cheapest
// variant beside an offer of that very variant (#616). The second one cannot be posted, and the
// owner decided (2026-12-12) that it is **blocked**, naming the offer that already holds the entry,
// with a *Join #N* beside the blocker — and that nothing is ever merged without his click.
//
// An entry on the marketplace is a **composition** (#732): a series 1–3 and the single 2 are two
// entries, not one. So, as the copy collision warnings do, a set is compared as the set of
// `item-ID × grade` pairs its copies resolve to, and two offers collide when one set of each is the
// same composition. A set with a copy that resolves to no item-ID is not compared at all: the missing
// item-ID is its own blocker, and a guess here would name the wrong offer.
//
// Which of two colliding offers is blocked: the one that came **second**. A listing already on
// Colnect (`active`, or `pending` approval) came first whatever its age and is never blocked itself;
// among the rest the older offer holds the entry — by creation, then by number — so of two offers
// in preparation exactly one carries the blocker, and joining it into the other clears both.

/** One copy as the rule reads it. */
export interface CollisionListingCopy {
  /** The Colnect item-ID the copy resolves to (`resolveListingCatalogItemIds`), or null. */
  catalogItemId: string | null;
  /** The copy's grade in Colnect's vocabulary, or null where its condition is unmapped. */
  platformCondition: string | null;
  /** Our own condition, which stands in for an unmapped grade. Null for a piece. */
  conditionId: string | null;
}

/** One Colnect offer in a state that holds or heads for an entry. */
export interface CollisionListingOffer {
  offerId: string;
  offerNo: number;
  /** `preparing`, `ready`, `pending` or `active`. */
  state: string;
  createdAt: Date;
  sets: readonly { copies: readonly CollisionListingCopy[] }[];
}

/** The offer that already holds an entry this one heads for. */
export interface ColnectEntryHolder {
  offerId: string;
  offerNo: number;
}

/** States in which an offer is already on Colnect, and so always holds its entries. */
const POSTED = new Set(["active", "pending"]);

/** The compositions an offer's sets resolve to, one key per set, sets that cannot be keyed left out. */
export function offerCompositions(offer: Pick<CollisionListingOffer, "sets">): Set<string> {
  const out = new Set<string>();
  for (const set of offer.sets) {
    if (set.copies.length === 0) continue;
    if (set.copies.some((c) => !c.catalogItemId)) continue;
    const keys = [
      ...new Set(
        set.copies.map((c) => `${c.catalogItemId}@${c.platformCondition ?? `cond:${c.conditionId ?? ""}`}`)
      ),
    ].sort();
    out.add(keys.join("|"));
  }
  return out;
}

/** Whether `a` came first — the order the entry is held in. */
function before(a: CollisionListingOffer, b: CollisionListingOffer): boolean {
  const ap = POSTED.has(a.state);
  const bp = POSTED.has(b.state);
  if (ap !== bp) return ap;
  const at = a.createdAt.getTime();
  const bt = b.createdAt.getTime();
  if (at !== bt) return at < bt;
  return a.offerNo < b.offerNo;
}

/**
 * For each offer not yet on Colnect, the offer that already holds one of its entries — the earliest
 * such holder — or nothing. An offer already on Colnect is never in the answer.
 */
export function colnectEntryHolders(offers: readonly CollisionListingOffer[]): Map<string, ColnectEntryHolder> {
  const ordered = [...offers].sort((a, b) => (before(a, b) ? -1 : before(b, a) ? 1 : 0));
  const holderOf = new Map<string, CollisionListingOffer>();
  const out = new Map<string, ColnectEntryHolder>();
  for (const offer of ordered) {
    const keys = offerCompositions(offer);
    let holder: CollisionListingOffer | undefined;
    for (const key of keys) {
      const h = holderOf.get(key);
      if (h && h.offerId !== offer.offerId && (!holder || before(h, holder))) holder = h;
    }
    if (holder && !POSTED.has(offer.state)) {
      out.set(offer.offerId, { offerId: holder.offerId, offerNo: holder.offerNo });
    }
    // An entry stays with whoever took it first — a blocked offer included, for its other entries:
    // it still came before the offers after it.
    for (const key of keys) if (!holderOf.has(key)) holderOf.set(key, offer);
  }
  return out;
}
