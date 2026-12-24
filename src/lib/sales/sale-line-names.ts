import "server-only";
import { copiesAsLabelSet, type LabelSetRow, type OfferLabeller, type StampLabelRow } from "../offer-labels";
import { offerDisplayLabel } from "../offer-set-rules";
import { offerSetOrdinal, saleLineName, type SaleLineName } from "../sale-line-name";

/** What a sale's line is named from, as the sale's screen and its packing list read it. */
export interface NamedSaleLineRow {
  id: string;
  offerId: string | null;
  offerSetId: string | null;
  freeExtra: boolean;
  /** `sets` are the offer's in their own order. What they hold is read only for an offer with no title
   *  of its own, which is named by it. */
  offer: { offerNo: number; name: string | null; sets: readonly (LabelSetRow & { id: string })[] } | null;
  offerSet: LabelSetRow | null;
  /** The copies that left on the line, which name a line on no offer's set (#2021). */
  items: readonly { itemId: string; item: { stamp: StampLabelRow } }[];
}

/**
 * Every line of one sale by its id: its set's label, and what the line is called (#2189, #2593). Takes
 * the whole sale, since a line says which of its offer's sets it is only when the sale took not all.
 */
export function nameSaleLines(
  lines: readonly NamedSaleLineRow[],
  labeller: OfferLabeller
): Map<string, { setLabel: string; name: SaleLineName }> {
  const soldHereByOffer = new Map<string, number>();
  for (const l of lines) {
    if (l.offerId) soldHereByOffer.set(l.offerId, (soldHereByOffer.get(l.offerId) ?? 0) + 1);
  }
  return new Map(
    lines.map((l) => {
      const labelSet = l.offerSet ?? copiesAsLabelSet(l.items);
      const setLabel = labeller.set(labelSet);
      const ordinal =
        l.offer && l.offerId && l.offerSetId
          ? offerSetOrdinal(
              l.offer.sets.map((s) => s.id),
              l.offerSetId,
              soldHereByOffer.get(l.offerId) ?? 0
            )
          : null;
      const name = saleLineName({
        setLabel,
        setNumbers: labeller.set({ ...labelSet, title: null }),
        freeExtra: l.freeExtra,
        offer: l.offer && {
          offerNo: l.offer.offerNo,
          title: offerDisplayLabel(l.offer.name, l.offer.sets, labeller),
          set: ordinal && { ...ordinal, ownName: l.offerSet?.title?.trim() || null },
        },
      });
      return [l.id, { setLabel, name }];
    })
  );
}
