// **Colnect ID taken by #N** (#3055) — the pure half.
//
// Colnect takes one offer per item and condition, while offers here are built per catalogue stamp.
// Two of them can therefore head for the same Colnect entry: a variant listed under its parent item
// (#3053) beside another variant of that parent, or an umbrella's copy listed under its cheapest
// variant beside an offer of that very variant (#616). The second one cannot be posted, and the
// owner decided (2026-12-12) that it is **blocked**, naming the offer that already holds the entry,
// and that nothing is ever merged without his click.
//
// An entry on the marketplace is a **composition** (#732): a series 1–3 and the single 2 are two
// entries, not one. So, as the copy collision warnings do, a set is compared as the set of
// `item-ID × grade` pairs its copies resolve to, and two offers collide when one set of each is the
// same composition. A set with a copy that resolves to no item-ID is not compared at all: the missing
// item-ID is its own blocker, and a guess here would name the wrong offer.
//
// No offer of a group is singled out (the owner, 2026-12-12, #3073, revising #3055's "taken by #N"):
// every offer heading for the same entry is told how many offers do, and the owner merges them into
// the one he picks. Those not yet on Colnect are blocked until then; one already on Colnect (`active`,
// or `pending` approval) is never blocked — it is up — but it is still one of the group.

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

/** Another offer heading for the same Colnect entry. */
export interface ColnectEntryPeer {
  offerId: string;
  offerNo: number;
  state: string;
}

/** States in which an offer is already on Colnect: never blocked, still one of its group. */
export const POSTED_STATES: ReadonlySet<string> = new Set(["active", "pending"]);

/**
 * For each offer that shares a Colnect entry with others, those others — by offer number. An offer
 * whose every entry is its own is not in the answer.
 */
export function colnectEntryPeers(offers: readonly CollisionListingOffer[]): Map<string, ColnectEntryPeer[]> {
  const byKey = new Map<string, CollisionListingOffer[]>();
  for (const offer of offers) {
    for (const key of offerCompositions(offer)) {
      const group = byKey.get(key);
      if (group) group.push(offer);
      else byKey.set(key, [offer]);
    }
  }
  const peers = new Map<string, Map<string, ColnectEntryPeer>>();
  for (const group of byKey.values()) {
    if (group.length < 2) continue;
    for (const offer of group) {
      const mine = peers.get(offer.offerId) ?? new Map<string, ColnectEntryPeer>();
      for (const other of group) {
        if (other.offerId !== offer.offerId) {
          mine.set(other.offerId, { offerId: other.offerId, offerNo: other.offerNo, state: other.state });
        }
      }
      peers.set(offer.offerId, mine);
    }
  }
  return new Map(
    [...peers].map(([id, m]) => [id, [...m.values()].sort((a, b) => a.offerNo - b.offerNo)])
  );
}
