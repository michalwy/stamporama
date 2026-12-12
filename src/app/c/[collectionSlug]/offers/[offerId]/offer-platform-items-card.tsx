"use client";

import { useParams } from "next/navigation";
import { ColnectParentItemChip } from "@/app/c/[collectionSlug]/shared/colnect-chip";
import { conditioned } from "@/lib/piece-condition";
import { isMissingCatalogPrice } from "@/lib/valuation";
import type { OfferPlatformItem } from "@/lib/offers";
import type { ItemListItem } from "@/lib/items";
import type { CollectionAreaData } from "@/lib/areas";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { QuickPriceDialog } from "@/app/c/[collectionSlug]/shared/quick-price-dialog";
import { StampFormDialog } from "@/app/c/[collectionSlug]/shared/stamp-form-dialog";
import { useVariantPriceGrid } from "@/app/c/[collectionSlug]/shared/use-variant-price-grid";
import { ListedVariantDialog } from "./listed-variant-dialog";
import {
  OfferCatalogValuesDialog,
  type OfferCatalogValueRow,
} from "./offer-catalog-values-dialog";
import { usePersistentToggle } from "@/app/c/[collectionSlug]/shared/lot-view-prefs";
import { useAssistantPresence } from "../assistant-handoff";
import { useAssistantMatch, useAssistantMatchSignal, MATCH_ELEMENT_ID } from "../assistant-match-handoff";
import { useInvalidateOffers } from "../use-offers-query";
import { useInvalidateInventory } from "@/app/c/[collectionSlug]/inventory/use-inventory-query";
import { useInvalidateStampsAndIssues } from "@/app/c/[collectionSlug]/shared/use-invalidate-stamps-and-issues";
import { CatalogNumberChip } from "@/app/c/[collectionSlug]/shared/catalog-number-chip";
import { IssueFormatChip } from "@/app/c/[collectionSlug]/shared/issue-format-chip";
import {
  STAMP_PRIMARY_CHIP,
  STAMP_SECONDARY_CHIP,
} from "@/app/c/[collectionSlug]/shared/chip-styles";
import { ConditionChip } from "@/app/c/[collectionSlug]/shared/dictionary-chip";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { usesPlatformCatalogue } from "@/lib/platform-modules";
import { listingItemGaps } from "@/lib/offer-item-gaps";
import { Icon } from "@/app/icons";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { useUmbrellaPricesQuestion, withUmbrellaAnswer } from "@/app/c/[collectionSlug]/shared/umbrella-prices-question";

// The offer's stamps and what **Colnect** knows each of them as (#423), each with the two pages a
// seller actually opens while pricing a listing: what the stamp *is* (its catalog page, #290) and
// what it is currently being *asked for* (the marketplace search at that grade).
//
// Drawn on an offer for **any** platform (#669), and headed *Items* rather than after the offer's own
// marketplace. It was Colnect-only at first, and #471 narrowed it to that after it turned up over an
// Allegro listing headed "On Allegro" with Colnect's buttons under it — a heading claiming the wrong
// catalogue, not rows nobody wanted. Linking a stamp to its Colnect entry is how its numbers and its
// date get filled in (#280/#655), which a stamp needs whatever it is being sold on; so only what a
// link *does* names Colnect, and the heading names nothing.
//
// It exists because reaching either meant expanding every set and clicking through copy after copy —
// a komplet is dozens of copies over a handful of stamps, and the pages are keyed on
// `stamp × condition`, not on the copy. So the list is keyed that way too, and says how many of the
// offer's copies each row stands for rather than repeating the row.
//
// Deliberately **not** the sets card in miniature. It carries no price, no figure, no per-copy
// anything: everything about *this* listing is a scroll away, and the one thing this card is for is
// leaving the screen for the platform. What it does carry is what a row is **missing** — no item-ID,
// no catalog value — because both are answered on `stamp × condition`, both stop the listing, and
// hunting for them copy by copy in the sets below is exactly the walk this card exists to end. A
// value that *is* recorded stays silent: the gap is the news, the number is not.
// The rows are therefore a **grid**, not a stack of flex lines:
// the links follow the condition in a column of their own, and a column is the point — they are
// pressed one row after another, and a pair that shifts sideways with the length of the name above
// it is a pair the collector has to find again on every line.
//
// Open by default while the offer is `preparing` and collapsed from `ready` on, remembered
// separately for the two — the same rule the photos card follows and for the same reason (#382): in
// one state this is the work in hand, in the other a reference consulted once, and one memory shared
// across both would fight the collector on every visit. It collapses from the heading itself, as
// that card does; the header's count already says how many stamps a buyer would be comparing.
//
// A row whose stamp is an **unknown-variant umbrella** stands under its cheapest variant (#616), and
// that variant gets a **line of its own** beneath the row — its name in the `~` + muted-italic
// vocabulary #238 uses for inferred rather than recorded, and beside it, in the same links column,
// the same buttons any other entry gets. The links live there and not on the umbrella's own row
// because the entry they lead to *is* the variant: a row headed `Mi·PL 865` whose Catalog button
// opened `Mi·PL 865a` was one row quietly standing for two stamps. Nothing is written onto the
// stamp — the variant is derived, and the line says so.
//
// The line is drawn **whether or not that variant is itself matched**. An unmatched one is exactly
// what stops the offer being posted, so it is where the collector needs `Search` and `⚡ Link` most —
// and those act on the *variant's* number, never the umbrella's: matching the umbrella would assert
// that it *is* that variant, which is the one thing not known about it (#616).
//
// Where the derivation came back empty because a **variant carries no price** (#617), no variant can
// be named — which one is cheapest is not known — so the row has no line beneath it, no links, and
// `+ CV` would not help either: the umbrella's own price is not what the rollup reads. That row gets
// **Price variants** instead (#618) — the whole tree on one grid, which is what actually closes it.
//
// **Price variants is offered on every rolled-up row with a hole in it** (#734), including an
// umbrella that carries its own item-ID and is listed under itself. Nothing is blocked there — the
// derivation is never asked — but the catalogue prices only the variants all the same, and that row
// used to offer `+ CV` on an umbrella the collector has no figure for and nothing else. It reads the
// rollup's own coverage report off the copies (`CopyValuation.unpricedVariantIds`) rather than the
// listing gap, and there `+ CV` **stays beside it**: an own price on a matched umbrella is an
// ordinary uncertain valuation, not the end of a derivation the listing depends on.
//
// All of that is a **default**, and the card is where it is overridden. The variant's name on that
// line is a button: it opens the picker over the umbrella's whole tree, and what is chosen is
// recorded on *this offer* (`OfferListedVariant`), never on the stamp. A chosen variant then drops
// the `~` and the italics — #238's marks are for an inference, and this is a decision — while a row
// that names no variant at all carries **Listed as…** in the last column instead, which is what makes
// the choice reachable on the two rows the derivation could not answer: an unpriced tree, and an
// umbrella whose own catalogue price won the valuation. Both entry points open the same dialog, and a
// row that has a variant line does not get the button as well: the name is already the trigger.
//
// The heading also carries **+ CV all** (#720): the last column's dialog with every row stacked, one
// figure per row in the area's primary catalog (#593's rule), one Save. A row there is drawn as a
// list draws a stamp — photo, chips, issue — since it is read against a paper catalogue rather than
// against the platform's, and the picture is what finds the page. A komplet is a page of `+ CV` buttons, each opening a dialog and each
// closed again before the next — and the rows are already keyed on exactly what a catalog value is
// recorded against, so the list that names the gaps is where they can all be typed at once. The
// per-row button stays: one gap noticed while reading a row is still one dialog. The grid lists
// **every** row and prefills what is recorded, unlike the card itself, since it is opened to type
// into and that is where a figure entered wrong is corrected rather than re-noticed; only the gaps
// are marked, off this card's own answer so the two cannot disagree about which rows are the work.
//
// A row with no links is **still listed**. An unmatched stamp (#247) or an unmapped condition (#404)
// is a gap the collector can go and fix, and the place they are most likely to notice it is the list
// that would otherwise have taken them to the market. An unmatched stamp does better than being
// noticed: its Catalog link becomes a **Search** for the catalog number, which both answers the
// question at hand and is the first step of recording the ID that would have answered it directly.
//
// And where the collector **already knows the ID** — they found the stamp on Colnect by hand, or
// they are looking at its page in the next tab — **Enter ID** (#741) takes it right there on the row,
// without the match/confirm walk (#250) for a single item. It stands beside `⚡ Link` rather than
// replacing it: one is the fast path when the Assistant is scripting the page, the other is the way
// in for a browser without it and for a collector who is simply faster than a search. Both are amber,
// as `Price variants` and `+ CV` are on the same row — two routes out of one gap, and greying either
// would say it is a link to a page, which neither is.
//
// It writes through `confirmColnectMatch`, the Assistant's own confirmation, so an id typed by hand
// is recorded the one way an id is ever recorded — including its refusal to overwrite a different
// existing one, which is answered inline with **Replace**. That refusal is not dead code on a card
// that offers the field only where nothing is recorded: the row may have been matched in another tab
// since this card was drawn, which is the very staleness the heading's Refresh exists for.
//
// The field is offered on **whatever the row's links act on** (`matchStampId`) — the variant where
// the row stands under one, never the umbrella above it (#616) — and not at all on an unpriced tree
// (#617), which names no entry to record an id against and offers no Search either.
//
// The `Search` link is *not* the trigger. It is a link to a page, and a link whose click does
// something else is the fault #214 already ruled on; the field gets a control of its own.

const CARD: React.CSSProperties = {
  border: "1px solid var(--color-border)",
  borderRadius: "0.75rem",
  background: "var(--color-bg-elevated)",
  padding: "1rem 1.5rem 1.25rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.625rem",
};

const LINK: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  fontSize: "0.75rem",
  fontWeight: 500,
  padding: "0.125rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px dashed var(--color-border-strong)",
  background: "var(--color-bg-page)",
  color: "var(--color-text-secondary)",
  textDecoration: "none",
  whiteSpace: "nowrap",
  flexShrink: 0,
};

/**
 * The list is one grid rather than a stack of rows, so the five things a row says line up into
 * columns: numbers, stamp name, condition, links, catalog value. Exactly **five** tracks, matching
 * the five cells a row hands over — one track more or fewer would take the next row's first cell
 * into it and stagger the whole list. Only the name may shrink; the rest are sized to what they
 * hold, and the space left over at the right is simply unused, which is what keeps the columns
 * beside the condition rather than flung out to the card's edge.
 */
const LIST: React.CSSProperties = {
  margin: 0,
  padding: 0,
  listStyle: "none",
  display: "grid",
  gridTemplateColumns: "max-content minmax(0, max-content) max-content max-content max-content",
  justifyContent: "start",
  alignItems: "center",
};

/**
 * One cell of that grid. No rule between rows: the columns already carry the eye down the card, and
 * a per-cell border — the rows being `contents`, there is no row box to draw one on — reads as
 * stripes rather than as a line.
 */
const CELL: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.5rem",
  padding: "0.3rem 0.75rem 0.3rem 0",
};

const MUTED: React.CSSProperties = {
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
};

/**
 * What a row is **missing**, in the warning tint the rest of the app marks work-to-do with. It goes
 * on the two things that close a gap — **⚡ Link** and **+ CV** — and on the heading's count of them,
 * so the work left in this offer reads as amber down the card.
 *
 * Not on Search: that is a link to a page, the way Catalog and Market are, and one the collector may
 * follow for a dozen reasons that are not "fix this". Only what *does* something is marked.
 */
const ATTENTION: React.CSSProperties = {
  color: "var(--color-warning)",
  borderColor: "var(--color-warning-border, var(--color-warning))",
  background: "var(--color-warning-soft, var(--color-bg-page))",
};

/** The item-ID field itself (#741), sized to what it holds: a Colnect id is six or seven digits, and
 *  a pasted address is read for its number and thrown away, so a box wide enough for a URL would be
 *  a column of empty space on every row that never uses one. */
/** The *Parent* label on the parent line (#3058): small caps, as a field label, not a row of its own. */
const PARENT_LABEL: React.CSSProperties = {
  fontSize: "0.6875rem",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--color-text-muted)",
};

const ID_INPUT: React.CSSProperties = {
  width: "8.5rem",
  padding: "0.125rem 0.375rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.75rem",
  fontFamily: "inherit",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  boxSizing: "border-box",
};

/** One box for both things in the heading — the count and the walk — so a `<span>` and a `<button>`
 *  sitting side by side are the same height rather than each the height its own element defaults to. */
const HEADER_CHIP: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  padding: "0.25rem 0.625rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border-strong)",
  fontFamily: "inherit",
  fontSize: "0.75rem",
  fontWeight: 600,
  lineHeight: 1.35,
  whiteSpace: "nowrap",
};

/** The axes a catalog value is recorded against (#616/#633) — a row's own key, and the key a copy's
 *  valuation was reported at, so the two can be matched exactly rather than by `stamp × condition`
 *  alone. */
function valuationKey(r: {
  stampId: string;
  conditionId: string | null;
  certificateStatusId: string | null;
  formatId: string | null;
}): string {
  return `${r.stampId}|${r.conditionId ?? ""}|${r.certificateStatusId ?? ""}|${r.formatId ?? ""}`;
}

export function OfferPlatformItemsCard({
  items,
  offerId,
  platformModule,
  offerState,
  collectionId,
  copies,
  areas,
  inWindow = false,
  autoLinkAll = false,
}: {
  items: OfferPlatformItem[];
  /** Whose listing the hand-picked variants belong to — a choice is recorded on the offer, not on
   *  the stamp, so the picker is opened for this offer's row and no other. */
  offerId: string;
  /** The offer's platform module (#406), read for one question only: whether a missing Colnect
   *  item-ID is what stops *this* listing being posted, or merely a gap in the stamp's own data.
   *  The card is drawn either way (#669). */
  platformModule: string | null;
  /** Where the offer is in its lifecycle: the card is the working surface only while `preparing`. */
  offerState: string;
  /** Whose offers to re-read when the Assistant reports a match. */
  collectionId: string;
  /** The offer's copies, as the sets view below reads them — what a row's catalog value is recorded
   *  against, and the subject the quick-value dialog is opened with. */
  copies: ItemListItem[];
  /** For the vendor maps that dialog prices against. */
  areas: CollectionAreaData[];
  /** Drawn in a Prepare row's **Items** window (#2810): always open, no frame of its own — the window
   *  is the frame. */
  inWindow?: boolean;
  /** Start **Link all** as soon as there is something to link — the row's ⚡ Link all (#2810), which
   *  opens this card in its window for exactly that. Once per mount. */
  autoLinkAll?: boolean;
}) {
  // Whether an unmatched stamp is what stops *this* offer being posted (#493), or only a gap in the
  // stamp's own data. The rows are identical either way; the one thing that changes is how loudly
  // the missing item-ID is phrased, because on a platform listed by category it stops nothing (#669).
  const catalogued = usesPlatformCatalogue(platformModule);

  // One key for the card rather than one per offer — the habit is about the step, not the listing —
  // but a separate one, open by default, while the offer is still `preparing`: the two habits are
  // genuinely different, exactly as the photos card's are.
  const preparing = offerState === "preparing";
  const [storedExpanded, setExpanded] = usePersistentToggle(
    preparing
      ? "stamporama.offerPlatformItems.expanded.preparing"
      : "stamporama.offerPlatformItems.expanded",
    preparing
  );
  const expanded = inWindow || storedExpanded;

  // Handing a stamp over for matching. Offered only where the Assistant is actually scripting this
  // origin — the same honesty **List via Assistant** keeps (#407): without it, Link would be a button
  // that silently does nothing, and Search still takes the collector to the same page by hand.
  const assistantPresent = useAssistantPresence() !== null;
  const { handoff, nodeRef, start, dismiss } = useAssistantMatch();
  const { invalidateAll } = useInvalidateOffers();
  // A stamp edited from a row is a stamp every copy list also names (#676) — cheap to be generous
  // with, those queries being inactive while this screen is up.
  const { invalidateList: invalidateInventory } = useInvalidateInventory();
  const { invalidateStampsAndIssues } = useInvalidateStampsAndIssues();

  // Re-read the offer on demand (#677). What a row says about Colnect goes stale from writes this
  // card never hears about — a match made in another tab, a variant priced elsewhere — and the
  // several cache paths that would each have to invalidate it are the standing bug (#212/#440/#624/
  // #654). Rather than chasing every one of them, the collector gets the reload the card is worth on
  // its own, without the page's.
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    try {
      await invalidateAll(collectionId);
    } finally {
      setRefreshing(false);
    }
  };

  const unmatched = items.filter((i) => i.searchUrl);

  // ── The catalog value a row has, or has not ────────────────────────────────
  // A row is `stamp × condition`, which is exactly what a catalog value is recorded against, so the
  // gap is answerable right here — and answering it here is the point: the copies are a scroll away
  // and give the same answer copy by copy, which is the hunt this saves. The card still carries no
  // *figure*: a value it has is silence, and only the gap is shown.
  const unpricedBy = useMemo(() => {
    const map = new Map<string, ItemListItem>();
    for (const copy of copies) {
      // A copy the catalogue gives no price for (#1615) is no gap: there is nothing to record.
      if (!isMissingCatalogPrice(copy.value)) continue;
      const key = `${copy.stampId}|${copy.conditionId}`;
      if (!map.has(key)) map.set(key, copy);
    }
    return map;
  }, [copies]);
  const unpricedFor = (item: OfferPlatformItem) =>
    unpricedBy.get(`${item.stampId}|${item.conditionId}`) ?? null;

  // ── The same gap, one level down the tree (#734) ───────────────────────────
  // A row whose value is **rolled up from its variants** (#238) can be missing a price without the
  // row itself being unpriced, and pricing the umbrella is then the wrong answer: the catalogue
  // prices the variants. The server names such a row only where the hole also *blocks the listing*
  // (`unpricedVariantStampId`, #617) — which it does not on an umbrella that carries its own
  // item-ID, since the derivation is never asked and the offer links straight to it. The pricing gap
  // is there all the same, and it was reachable only from another screen. So the button follows the
  // rollup's own coverage report (`CopyValuation.unpricedVariantIds`) off the copies this card has
  // already loaded, and the listing gap keeps its own, stricter branch below.
  //
  // Keyed on the row's **whole** key and not on `stamp × condition`: coverage is reported at a
  // `condition × certificate × format`, which is also the cell the grid is opened at, and a hole
  // found at one certificate would otherwise open the grid on another's priced cell.
  const treeGapKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const copy of copies) {
      if (copy.value.unpricedVariantIds.length > 0) keys.add(valuationKey(copy));
    }
    return keys;
  }, [copies]);
  const hasUnpricedVariants = (item: OfferPlatformItem) => treeGapKeys.has(valuationKey(item));

  // ── The same gap, for the whole offer at once (#720) ───────────────────────
  // A komplet is a page of `+ CV` buttons, each opening a dialog and each closed again before the
  // next; the rows are already `stamp × condition`, which is exactly what a catalog value is
  // recorded against, so the same dialog stacked is the whole listing priced in one sitting. Every
  // row goes in and a recorded value is prefilled — the card itself still shows only the gap, but a
  // grid opened to type into is where a figure entered wrong is corrected rather than re-noticed.
  //
  // A row is handed over as the **copy** the per-row `+ CV` would be opened with, not as the card's
  // own summary of it: the dialog draws the stamp the way a list draws it — photo, chips, issue —
  // because it is read against a paper catalogue and the picture is the fastest way to find the
  // page. An **unpriced** copy is preferred where the row has one, so the key being priced is the
  // one that is actually missing, exactly as the per-row button picks it.
  const copyByStampCondition = useMemo(() => {
    const map = new Map<string, ItemListItem>();
    for (const copy of copies) {
      const key = `${copy.stampId}|${copy.conditionId}`;
      if (!map.has(key)) map.set(key, copy);
    }
    return map;
  }, [copies]);
  const bulkPriceRows = useMemo<OfferCatalogValueRow[]>(
    () =>
      items.flatMap((item) => {
        const key = `${item.stampId}|${item.conditionId}`;
        const found = unpricedBy.get(key) ?? copyByStampCondition.get(key) ?? null;
        // No copy of that stamp on this offer is nothing to price: the value is recorded against a
        // stamp × condition, and the copy is what carries both here — never a piece (#2383).
        const copy = found ? conditioned(found) : null;
        if (!copy) return [];
        // Where the operative figure is the **tree's** and not this stamp's, the row is locked
        // (#627): the rollup's own value (#238/#616), or nothing at all where a variant carries no
        // price (#617) and which variant is cheapest is not known. Pricing the umbrella there does
        // not close the gap — the rollup reads the variants — so the grid says so rather than
        // offering an input that looks like the answer.
        const rollup: OfferCatalogValueRow["rollup"] = item.unpricedVariantStampId
          ? { amount: null, currency: null, variant: null }
          : copy.value.sourceStampId
            ? {
                amount: copy.value.amount,
                currency: copy.value.currency,
                variant: item.catalogItemVariant,
              }
            : null;
        return [{ copy, copyCount: item.copyCount, rollup }];
      }),
    [items, copyByStampCondition, unpricedBy]
  );
  /** Rows carrying the card's own `+ CV` — what the header chip counts, so the two agree. Read
   *  through the shared rule (`offer-item-gaps.ts`) rather than restated here. */
  const unpricedCount = listingItemGaps(items, copies).unpriced;
  const [pricingAll, setPricingAll] = useState(false);

  // ── The stamp behind a row ─────────────────────────────────────────────────
  // A row is `stamp × condition` and the card is read while checking that stamp against the
  // platform's own catalogue (#676) — which is exactly when a number recorded wrong, or a name never
  // filled in, is noticed. The shared stamp dialog is opened over one of the row's copies rather
  // than over the row: the row carries formatted labels for reading, while the dialog edits
  // `vendor × number` pairs, and the copies already on this screen carry those.
  const copyByStamp = useMemo(() => {
    const map = new Map<string, ItemListItem>();
    for (const copy of copies) if (!map.has(copy.stampId)) map.set(copy.stampId, copy);
    return map;
  }, [copies]);
  /** One of the row's own copies, which is what the dialog is opened over. Null where the offer
   *  holds none for that stamp — nothing to edit from, and the action is simply absent. */
  const editableStamp = (item: OfferPlatformItem) => copyByStamp.get(item.stampId) ?? null;
  const { collectionSlug } = useParams<{ collectionSlug: string }>();
  const [editStampItem, setEditStampItem] = useState<ItemListItem | null>(null);
  const [stampError, setStampError] = useState<string | undefined>();
  const [isSavingStamp, startSavingStamp] = useTransition();
  const askUmbrella = useUmbrellaPricesQuestion();

  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  const areaNameById = useMemo(() => new Map(areas.map((a) => [a.id, a.name])), [areas]);
  const [quickPriceItem, setQuickPriceItem] = useState<ItemListItem | null>(null);
  // A piece has no condition to price (#2383); its row prices its stamps instead.
  const quickPriceSubject = quickPriceItem ? conditioned(quickPriceItem) : null;
  // One grid for the whole card, opened over whichever row was pressed — a hook cannot be called in
  // a `.map`, which is why the scope is supplied at the click rather than per row.
  const variantPrices = useVariantPriceGrid({
    onSaved: () => void invalidateAll(collectionId),
  });
  const [priceError, setPriceError] = useState<string | undefined>();
  const [isPricing, startPricing] = useTransition();
  // ── An item-ID typed in by hand (#741) ─────────────────────────────────────
  // One editor for the card, opened over the row that was pressed — the price grid's own constraint,
  // and the shape the collector wants anyway: this is the quick answer for *one* item.
  const [entering, setEntering] = useState<{ key: string; stampId: string; draft: string } | null>(
    null
  );
  const [entryError, setEntryError] = useState<string | null>(null);
  /** The id the stamp already carries, when the write was refused rather than made — the two-step
   *  the Assistant's own confirmation takes (#250/#433), answered inline. */
  const [entryConflict, setEntryConflict] = useState<string | null>(null);
  const [savingId, startSavingId] = useTransition();
  const openEntry = (key: string, stampId: string) => {
    setEntryError(null);
    setEntryConflict(null);
    setEntering({ key, stampId, draft: "" });
  };
  const closeEntry = () => {
    setEntering(null);
    setEntryError(null);
    setEntryConflict(null);
  };
  const saveEntry = (allowOverwrite = false) => {
    const target = entering;
    if (!target) return;
    setEntryError(null);
    setEntryConflict(null);
    startSavingId(async () => {
      const { setColnectItemIdAction } = await import("@/app/actions/colnect");
      const r = await setColnectItemIdAction(
        collectionId,
        target.stampId,
        target.draft,
        allowOverwrite
      );
      if (r.status === "conflict") setEntryConflict(r.existingColnectId);
      else if (r.status === "error") setEntryError(r.message);
      else {
        // The row's links, its blocker and the offer's own gate all read the id that was just
        // written — the same one invalidation every other write on this card ends with. Waited for
        // inside the save, so the field says *Saving…* until the row has its links (#3058): closing
        // first left the old row on screen for the length of the re-read.
        await invalidateAll(collectionId);
        setEntering(null);
      }
    });
  };

  // ── A stamp listed on Colnect as its parent item, from its parent line (#3053/#3058) ─────────
  // Saved on the click, as the Variants card's toggle is: the answer is the offer re-read, which is
  // also what makes a "Colnect ID taken by #N" blocker appear at once where the flag joins two offers'
  // entries (#3055).
  // The tick turns at once and says *Saving…* until the offer has been read again — that re-read
  // (the offer's blockers, #3055, included) is most of the wait, and a tick that sat unchanged through
  // it read as a click that missed (the owner, 2026-12-12). One save at a time; a failure puts the
  // tick back and says why.
  const [flagPending, setFlagPending] = useState<{ stampId: string; value: boolean } | null>(null);
  const [flagSaved, setFlagSaved] = useState<string | null>(null);
  const [flagError, setFlagError] = useState<{ stampId: string; message: string } | null>(null);
  const setAsParent = (stampId: string, value: boolean) => {
    if (flagPending) return;
    setFlagError(null);
    setFlagSaved(null);
    setFlagPending({ stampId, value });
    void (async () => {
      try {
        const { setStampColnectAsParentAction } = await import("@/app/actions/stamps");
        const r = await setStampColnectAsParentAction(stampId, value);
        if (r.status === "error") {
          setFlagError({ stampId, message: r.message });
          return;
        }
        await invalidateAll(collectionId);
        void invalidateStampsAndIssues(collectionId);
        setFlagSaved(stampId);
        setTimeout(() => setFlagSaved((cur) => (cur === stampId ? null : cur)), 2000);
      } catch {
        setFlagError({ stampId, message: "Could not save — try again." });
      } finally {
        setFlagPending(null);
      }
    })();
  };

  // Which row's variant is being chosen (extends #616). One dialog for the card, opened over the row
  // that was pressed — a hook cannot be called in a `.map`, the price grid's own constraint.
  const [choosingFor, setChoosingFor] = useState<OfferPlatformItem | null>(null);

  // The handoff is named after the entry being matched, which for an umbrella is the **variant** its
  // search was built from — the strip saying "Opening the search for Mi·PL 865" while the window
  // shows `865a` is the one place that mismatch would be read as a bug.
  //
  // The stamp it hands over is the same entry, `matchStampId`, and never the row's own stamp: the
  // Assistant closes its tab once a match lands on the stamp it was given (#1380), and on a row
  // standing under a variant that match is written to the variant. Handing the umbrella over left
  // that tab open on exactly those rows — every time, which read as "it stopped working" once the
  // offers being linked were the ones listed under a cheapest variant.
  const [handedRow, setHandedRow] = useState<string | null>(null);
  const handOver = useCallback(
    (item: OfferPlatformItem) => {
      setHandedRow(item.stampId);
      start(
        item.searchUrl!,
        item.catalogItemVariant ?? item.catalogNumbers[0] ?? item.label,
        item.matchStampId
      );
    },
    [start]
  );

  // **Link all** is a queue taken when the walk starts, not a re-read of what is still missing after
  // each match: the doorbell says *a* match landed, never which, and a walk that re-derived itself
  // would reopen the row the collector deliberately left alone. Each stamp is therefore shown once,
  // which is also what guarantees the walk ends.
  const [walking, setWalking] = useState(false);
  const queue = useRef<OfferPlatformItem[]>([]);

  const advance = useCallback(() => {
    const next = queue.current.shift();
    if (next) handOver(next);
    else setWalking(false);
  }, [handOver]);

  // A match was written — by this card's own handoff or by the collector matching a Colnect page
  // from the toolbar icon. Re-read the offer either way: the whole point is that the item-IDs on
  // this screen stop needing a manual reload.
  const onMatched = useCallback(() => {
    void invalidateAll(collectionId);
    if (walking) advance();
  }, [invalidateAll, collectionId, walking, advance]);
  useAssistantMatchSignal(onMatched);

  // The row the open handoff was for now carries its item-ID (#1380). The Assistant closes the
  // Colnect tab once that match is saved, so the tab that would have said so is gone and this strip
  // is where it is said — read off the re-read rows rather than off the doorbell, which never says
  // which match landed. Keyed on the row's own stamp rather than on the stamp handed over: once
  // matched, a row no longer names a `matchStampId` at all.
  const handoffLinked =
    handoff?.state === "opened" &&
    handedRow !== null &&
    items.some((i) => i.stampId === handedRow) &&
    items.every((i) => i.stampId !== handedRow || !i.searchUrl);

  // The row's ⚡ Link all (#2810) opens this card to walk at once — once per mount, and only with the
  // Assistant here, as the header's own Link all is offered. Started after the commit rather than in
  // it: the walk opens a tab, which is the outside world this effect is for.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoLinkAll || autoStarted.current || !assistantPresent || unmatched.length === 0) return;
    autoStarted.current = true;
    const [first, ...rest] = unmatched;
    void Promise.resolve().then(() => {
      queue.current = rest;
      setWalking(true);
      handOver(first);
    });
  }, [autoLinkAll, assistantPresent, unmatched, handOver]);

  // The platform has no module, or the offer has no copies yet: there is nothing to look up.
  if (items.length === 0) return null;

  const linkable = items.filter((i) => i.catalogUrl).length;

  const startWalk = () => {
    if (unmatched.length === 0) return;
    queue.current = unmatched.slice(1);
    setWalking(true);
    handOver(unmatched[0]);
  };

  const stopWalk = () => {
    queue.current = [];
    setWalking(false);
    dismiss();
  };

  return (
    // Collapsed, the card is its header alone, so it drops the body's bottom padding.
    <div style={inWindow ? { ...CARD, border: "none", padding: 0 } : expanded ? CARD : { ...CARD, padding: "0.875rem 1.5rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
      {/* The whole heading is the toggle, as it is on the photos card, so the count and the
          not-matched chip are all clickable and the header carries no separate button. */}
      <Tooltip
        content={expanded ? "Collapse" : "Show what Colnect knows about these stamps"}
        align="start"
      >
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.75rem",
            flexWrap: "wrap",
            padding: 0,
            border: "none",
            background: "none",
            cursor: "pointer",
            textAlign: "left",
          }}
        >
          <span
            aria-hidden="true"
            style={{
              fontSize: "0.75rem",
              color: "var(--color-text-secondary)",
              transform: expanded ? "rotate(90deg)" : "none",
              transition: "transform 120ms ease",
            }}
          >
            <Icon name="expand" size="sm" />
          </span>
          <h3
            style={{ margin: 0, fontSize: "1rem", fontWeight: 600, color: "var(--color-text-primary)" }}
          >
            Items ({items.length})
          </h3>
          {/* Amber, and stated in the heading, because on a Colnect listing it is the one thing that
              stops the offer being posted at all — and it is readable with the card shut, which is
              where a collector who has not opened it yet is looking. Elsewhere the chip says the same
              gap without the claim: an Allegro listing posts perfectly well unmatched, it just leaves
              the stamp's own numbers and date unfillable (#669). */}
          {linkable < items.length && (
            <Tooltip
              content={
                catalogued
                  ? "These stamps carry no Colnect item-ID, so the listing cannot be posted yet. Link them from the rows below."
                  : "These stamps carry no Colnect item-ID, so nothing can be looked up for them — and their catalog numbers and dates cannot be filled in from it. Link them from the rows below."
              }
            >
              <span style={{ ...HEADER_CHIP, ...ATTENTION }}>
                {items.length - linkable} not matched
              </span>
            </Tooltip>
          )}
        </button>
      </Tooltip>
        {/* Beside the heading rather than off at the card's right edge: every button these stand
            with is a per-row one, and those sit a few centimetres from the title on a wide screen.
            A card-wide action pinned to the far edge made the whole width a mouse journey between
            two halves of the same job. */}
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
        {/* One press for the whole gap: the walk hands over the first stamp with no item-ID and, as
            each match lands, the next — which is the shape of the job, since a listing cannot be
            posted until none are left. */}
        {assistantPresent && unmatched.length > 0 && (
          <Tooltip
            content={
              walking
                ? "Stop after this one — the matches already made are kept."
                : "Open each unmatched stamp's Colnect search in turn and match it in the Assistant, without leaving this offer."
            }
          >
            <button
              type="button"
              onClick={walking ? stopWalk : startWalk}
              style={{
                ...HEADER_CHIP,
                color: "var(--color-text-primary)",
                background: "var(--color-bg-elevated)",
                cursor: "pointer",
              }}
            >
              {walking ? (
                "Stop linking"
              ) : (
                <>
                  <Icon name="assistant" size="sm" /> Link all ({unmatched.length})
                </>
              )}
            </button>
          </Tooltip>
        )}
        {/* The other gap, taken in one pass (#720). The rows are already `stamp × condition`, so the
            card that names every gap is also where they can all be typed at once — the same dialog
            the rows open, stacked. Amber and counted while any row is missing a value, plain once
            none are: with nothing to close it is a way back to a figure entered wrong, which is a
            correction and not work to do. */}
        <Tooltip
          content={
            unpricedCount > 0
              ? "Enter catalog values for every stamp in this offer in one dialog — the rows with none are marked."
              : "Every stamp here has a catalog value. Open the grid to read or correct them, all in one place."
          }
        >
          <button
            type="button"
            onClick={() => setPricingAll(true)}
            style={{
              ...HEADER_CHIP,
              ...(unpricedCount > 0
                ? ATTENTION
                : { color: "var(--color-text-secondary)", background: "var(--color-bg-elevated)" }),
              cursor: "pointer",
            }}
          >
            {unpricedCount > 0 ? `+ CV all (${unpricedCount})` : "Catalog values"}
          </button>
        </Tooltip>
        {/* Drawn whether or not the Assistant is here, unlike **Link all** beside it: a stale row is
            stale however the match was made, and the collector who linked a stamp somewhere else is
            exactly the one looking at an unchanged card. An icon alone — it re-reads what is already
            on screen and has nothing to say about the offer. */}
        <Tooltip content="Re-read these stamps' Colnect links and catalog values — without reloading the page.">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
            aria-label="Refresh the item list"
            style={{
              ...HEADER_CHIP,
              color: "var(--color-text-secondary)",
              background: "var(--color-bg-elevated)",
              cursor: refreshing ? "default" : "pointer",
              opacity: refreshing ? 0.6 : 1,
            }}
          >
            <Icon name="refresh" size="sm" />
          </button>
        </Tooltip>
        </span>
      </div>

      {/* What the Assistant says about the handoff in flight. It ends at "matched it in the window" —
          the write itself comes back as a refreshed list, which is the answer the collector wanted. */}
      {handoff && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            fontSize: "0.8125rem",
            color: handoff.state === "error" ? "var(--color-error)" : "var(--color-text-secondary)",
          }}
        >
          <span>
            {handoffLinked
              ? `Linked ${handoff.label ?? "the stamp"} on Colnect.`
              : (handoff.message ??
                (handoff.label ? `Opening the search for ${handoff.label}…` : "Opening the search…"))}
          </span>
          <button
            type="button"
            onClick={dismiss}
            style={{
              marginLeft: "auto",
              padding: 0,
              border: "none",
              background: "none",
              color: "var(--color-text-muted)",
              cursor: "pointer",
              fontSize: "0.8125rem",
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* The page's half of the match handoff: the task goes in as text, the extension's answer comes
          back as attributes on this same node. Hidden — it is a wire, not a control. */}
      <div ref={nodeRef} id={MATCH_ELEMENT_ID} hidden>
        {handoff?.payload ?? ""}
      </div>

      {expanded && (
        <ul style={LIST}>
          {items.map((item) => {
            // Which catalogue entry this row **stands under** (#616): its own stamp, or the cheapest
            // variant an unknown-variant umbrella is listed as. Where there is one, the links move
            // down to a line of their own headed by that variant's name — a row headed `Mi·PL 865`
            // whose Catalog button opened `Mi·PL 865a` was one row quietly standing for two stamps,
            // and a `~` chip beside the name was not enough to say which of them the buttons meant.
            const variant = item.catalogItemVariant;
            // Whether that variant is the collector's own decision rather than the rollup's answer.
            const chosen = item.catalogItemVariantChosen;

            // One block of links, drawn on the row or on the variant's line below it. Where they
            // point is resolved server-side against whatever the row stands under, so the only
            // thing that changes between the two placements is what the hints call the thing —
            // and on a variant's line, "this stamp" would name the wrong one.
            const subject = variant ? "variant" : "stamp";
            const rowKey = `${item.stampId}|${item.conditionId}`;
            const enteringHere = entering?.key === rowKey;
            // The item-ID editor (#741), on the row's links or on its parent line (#3058) — one at a
            // time for the whole card, keyed by which of the two it was opened on.
            const parentKey = `parent|${rowKey}`;
            const entryEditor = (ariaName: string) => (
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
                {/* Blur does **not** commit, unlike the inline fields elsewhere (#292): the
                    answer to this write can be a refusal with a Replace beside it, and a
                    field that saved itself on the way to pressing Replace would have made
                    the decision the button is asking about. */}
                <TextInput
                  autoFocus
                  value={entering?.draft ?? ""}
                  placeholder="item-ID or address"
                  aria-label={`Colnect item-ID for ${ariaName}`}
                  disabled={savingId}
                  onChange={(e) => entering && setEntering({ ...entering, draft: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      saveEntry();
                    } else if (e.key === "Escape") closeEntry();
                  }}
                  style={ID_INPUT}
                />
                <button
                  type="button"
                  onClick={() => saveEntry()}
                  disabled={savingId || !entering?.draft.trim()}
                  style={{
                    ...LINK,
                    ...ATTENTION,
                    fontFamily: "inherit",
                    margin: 0,
                    cursor: savingId ? "default" : "pointer",
                    opacity: savingId || !entering?.draft.trim() ? 0.6 : 1,
                  }}
                >
                  {savingId ? "Saving…" : "Save"}
                </button>
                <button
                  type="button"
                  onClick={closeEntry}
                  disabled={savingId}
                  aria-label="Cancel"
                  style={{
                    ...LINK,
                    fontFamily: "inherit",
                    margin: 0,
                    cursor: "pointer",
                  }}
                >
                  <Icon name="close" size="xs" />
                </button>
              </span>
            );
            const linksCell = (style?: React.CSSProperties) => (
              <span style={{ ...CELL, gap: "0.375rem", ...style }}>
                {item.catalogUrl ? (
                  <a href={item.catalogUrl} target="_blank" rel="noopener noreferrer" style={LINK}>
                    Catalog
                    <Icon name="externalLink" size="xs" />
                  </a>
                ) : item.searchUrl ? (
                  <>
                    {/* No item-ID, so no page to link to — but the number will find it. Search opens
                        that search and leaves the rest to the collector; Link takes the same two
                        steps they would then take by hand, which is why it sits beside it rather
                        than replacing it — a browser without the Assistant still has Search. */}
                    <Tooltip
                      content={`No Colnect item-ID recorded for this ${subject} yet — search Colnect for its catalog number and match it there.`}
                    >
                      <a href={item.searchUrl} target="_blank" rel="noopener noreferrer" style={LINK}>
                        Search
                        <Icon name="externalLink" size="xs" />
                      </a>
                    </Tooltip>
                    {assistantPresent && (
                      <Tooltip
                        content={`Open that search and match it in the Assistant, without leaving this offer. The item-ID appears here on its own.`}
                      >
                        <button
                          type="button"
                          onClick={() => handOver(item)}
                          style={{
                            ...LINK,
                            ...ATTENTION,
                            fontFamily: "inherit",
                            margin: 0,
                            cursor: "pointer",
                          }}
                        >
                          <Icon name="assistant" size="sm" /> Link
                        </button>
                      </Tooltip>
                    )}
                  </>
                ) : (
                  <Tooltip
                    content={`This ${subject} has no Colnect item-ID recorded yet, and no catalog number to search by.`}
                  >
                    <span style={{ ...LINK, opacity: 0.5 }}>Catalog</span>
                  </Tooltip>
                )}
                {/* The other way out of the same gap (#741): the collector who already knows the
                    id says so here, rather than searching for a page they have already found. It
                    is offered on every unmatched row — including the one with no number to search
                    by, where until now the card had nothing to offer at all — and acts on whatever
                    the links above act on, which on a variant's line is the variant. */}
                {item.matchStampId &&
                  !item.catalogUrl &&
                  (enteringHere ? (
                    entryEditor(item.catalogItemVariant ?? item.label)
                  ) : (
                    <Tooltip
                      content={`Already know this ${subject}'s Colnect item-ID? Type it here — or paste its Colnect address — and the links appear.`}
                    >
                      <button
                        type="button"
                        onClick={() => openEntry(rowKey, item.matchStampId!)}
                        style={{ ...LINK, ...ATTENTION, fontFamily: "inherit", margin: 0, cursor: "pointer" }}
                      >
                        Enter ID
                      </button>
                    </Tooltip>
                  ))}
                {/* Market only where the entry *has* a page here. Without an item-ID it could never
                    have been anything but greyed out, and a dead chip beside Search says nothing
                    the line has not already said — the missing ID is the one fact, stated once.
                    A matched entry whose condition is unmapped is a different gap and keeps its
                    greyed chip: there, the link is one setting away. */}
                {item.marketUrl ? (
                  <Tooltip
                    content={`What ${item.conditionName} copies are being asked for right now, cheapest first.`}
                  >
                    <a href={item.marketUrl} target="_blank" rel="noopener noreferrer" style={LINK}>
                      Market
                      <Icon name="externalLink" size="xs" />
                    </a>
                  </Tooltip>
                ) : (
                  item.catalogUrl && (
                    <Tooltip content="This condition is not mapped to Colnect's own grades, so a market search would ask a different question. Map it in Settings → Colnect.">
                      <span style={{ ...LINK, opacity: 0.5 }}>Market</span>
                    </Tooltip>
                  )
                )}
              </span>
            );

            return (
              // `display: contents` hands the cells straight to the list's own grid, which is
              // what makes every column line up down the card — a per-row flex line cannot, since
              // each row would size itself.
              <li key={`${item.stampId}|${item.conditionId}`} style={{ display: "contents" }}>
                {/* The stamp's **parent** (#3058), for the stamp Colnect has no item of its own for: the
                    parent's item-ID is entered here without going to the parent's page and back.
                    Drawn only while the stamp has no item-ID of its own — with one, neither the parent
                    nor the flag matters. **Above** the stamp's row, which is then indented under it
                    with ↳: drawn below, the parent read as the stamp's child (the owner chose this
                    order, 2026-12-12). Three cells, so the row after it still starts in column one. */}
                {item.colnectParent && (
                  <>
                    <span
                      style={{
                        ...CELL,
                        gridColumn: "1 / 4",
                        paddingBottom: 0,
                        gap: "0.5rem",
                        flexWrap: "wrap",
                      }}
                    >
                      <span style={PARENT_LABEL}>Parent</span>
                      <CatalogNumberChip label={item.colnectParent.label} style={STAMP_SECONDARY_CHIP} />
                      {item.colnectParent.colnectId && (
                        <span style={MUTED}>Colnect {item.colnectParent.colnectId}</span>
                      )}
                    </span>
                    <span style={{ ...CELL, gap: "0.375rem", paddingBottom: 0 }}>
                      {item.colnectParent.catalogUrl ? (
                        <a href={item.colnectParent.catalogUrl} target="_blank" rel="noopener noreferrer" style={LINK}>
                          Catalog
                          <Icon name="externalLink" size="xs" />
                        </a>
                      ) : (
                        <>
                          {item.colnectParent.searchUrl && (
                            <Tooltip content="Search Colnect for the parent's catalog number.">
                              <a href={item.colnectParent.searchUrl} target="_blank" rel="noopener noreferrer" style={LINK}>
                                Search
                                <Icon name="externalLink" size="xs" />
                              </a>
                            </Tooltip>
                          )}
                          {entering?.key === parentKey ? (
                            entryEditor(item.colnectParent.label)
                          ) : (
                            <Tooltip content="Type the parent's Colnect item-ID here — or paste its Colnect address, or the number Copy ID put on your clipboard.">
                              <button
                                type="button"
                                onClick={() => openEntry(parentKey, item.colnectParent!.stampId)}
                                style={{ ...LINK, ...ATTENTION, fontFamily: "inherit", margin: 0, cursor: "pointer" }}
                              >
                                Enter ID
                              </button>
                            </Tooltip>
                          )}
                        </>
                      )}
                    </span>
                    <span style={{ ...CELL, paddingBottom: 0 }} />
                  </>
                )}
                {/* Every number the stamp carries, each naming its catalogue (#423): this row is read
                    against the *platform's* catalogue, so which vendor a number belongs to is the
                    thing being checked, and a stamp recorded in two is looked up in both. They are
                    the same chips as everywhere else — leading catalogue first — and selectable, since
                    pasting a number into the platform's own search is what this card is for. A stamp carrying no number at all falls back to its bare label. */}
                <span style={{ ...CELL, gap: "0.375rem", ...(item.colnectParent ? { paddingLeft: "1.25rem" } : {}) }}>
                  {item.colnectParent && <span style={MUTED}>↳</span>}
                  {item.catalogNumbers.length > 0 ? (
                    item.catalogNumbers.map((label, i) => (
                      <CatalogNumberChip
                        key={`${i}|${label}`}
                        label={label}
                        style={i === 0 ? STAMP_PRIMARY_CHIP : STAMP_SECONDARY_CHIP}
                      />
                    ))
                  ) : (
                    <span
                      style={{
                        fontSize: "0.8125rem",
                        fontWeight: 600,
                        color: "var(--color-text-primary)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {item.label}
                    </span>
                  )}
                  {/* The stamp's issue format (#2441), read off one of the row's own copies — the
                      copies carry it, and the row is keyed on the stamp they share. */}
                  <IssueFormatChip
                    collectionId={collectionId}
                    issueFormatId={copyByStamp.get(item.stampId)?.issueFormatId}
                  />
                  {/* Listed on Colnect under its parent item (#3053). */}
                  {item.colnectParentItem && <ColnectParentItemChip parents={[item.colnectParentItem]} />}
                </span>
                <span style={{ ...CELL, minWidth: 0 }}>
                  {item.stampName && (
                    <span
                      style={{
                        fontSize: "0.8125rem",
                        color: "var(--color-text-secondary)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {item.stampName}
                    </span>
                  )}
                  {/* The stamp's own setting (#3053), so on the stamp's line, under its parent (#3058). */}
                  {item.colnectParent && (
                  <Tooltip
                    content={`Colnect has no item of its own for this stamp, only ${item.colnectParent!.label}: list it, read its market and price it under that item. A stamp's own item-ID always wins.`}
                  >
                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "0.25rem",
                        fontSize: "0.75rem",
                        color: "var(--color-text-secondary)",
                        cursor: flagPending ? "progress" : "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={
                          flagPending?.stampId === item.stampId ? flagPending.value : item.colnectParent!.flagged
                        }
                        disabled={flagPending !== null}
                        onChange={(e) => setAsParent(item.stampId, e.target.checked)}
                      />
                      is on Colnect as the parent item
                      {flagPending?.stampId === item.stampId && (
                        <span role="status" style={{ ...MUTED, fontStyle: "italic" }}>
                          Saving…
                        </span>
                      )}
                      {flagSaved === item.stampId && (
                        <span role="status" style={{ color: "var(--color-success)", fontWeight: 600 }}>
                          Saved ✓
                        </span>
                      )}
                    </label>
                  </Tooltip>
                  )}
                </span>
                <span style={CELL}>
                  {/* The same coloured chip the copies list, the trade line and the lot line draw
                      (#728) — a condition the collector recognises by colour on those screens is the
                      condition this row is about. It says the abbreviation, as a row chip does
                      everywhere else, and keeps the full name in its hover: this column sits between
                      the stamp name and the links, and the long form widened it on every row.
                      A condition with no abbreviation says its name instead: an empty frame is
                      never the right rendering (#1200). */}
                  {item.conditionId && (
                    <ConditionChip
                      collectionId={collectionId}
                      conditionId={item.conditionId}
                      label={item.conditionAbbreviation || item.conditionName}
                      tooltip={item.conditionName}
                    />
                  )}
                  {item.copyCount > 1 && (
                    <Tooltip content={`${item.copyCount} copies of this stamp in this condition are in the offer.`}>
                      <span style={MUTED}>×{item.copyCount}</span>
                    </Tooltip>
                  )}
                </span>
                {/* The links close the row, in a column of their own: they are pressed one row after
                    another, and a pair that shifts sideways with the length of the stamp name above
                    it is a pair the collector has to re-find every time. An umbrella hands this cell
                    down to its variant's line and leaves it **empty rather than absent**: the grid
                    has five tracks, and a row that fills four takes the next row's first cell into
                    it and staggers everything below. */}
                {variant ? <span style={CELL} /> : linksCell()}
                {/* The last column is the *other* gap this card is read for. A stamp and a condition
                    are what a catalog value is recorded against, so the row can say whether one is
                    missing and open the same quick dialog the copies below do — which is the scroll
                    it saves. Priced rows say nothing: the figure is still not this card's business. */}
                <span style={CELL}>
                  {/* An umbrella whose tree is not fully priced (#618) is a different gap from an
                      unpriced stamp: the figure the row is read at comes from the variants, so the
                      variants are where the missing price goes. It is raised on **two** rows, and
                      the difference is what the two tooltips say.

                      Where the derivation was asked — an umbrella carrying no item-ID of its own —
                      it also stops the listing outright: until every variant is priced, *which* of
                      them is cheapest is not known, which is also why such a row names no variant
                      below it. There it is offered ahead of `+ CV` **and instead of it**: a price on
                      the umbrella would not close the gap but end the rollup, turning one blocker
                      into another and silently taking the listing off the cheapest variant.

                      Where the umbrella carries its own item-ID (#734) the listing is already resolved
                      against it and nothing is blocked — but the catalogue still prices only the
                      variants, and until this the grid was reachable from another screen alone,
                      while the row offered `+ CV` on an umbrella the collector has no figure for.
                      So the button appears there too, and `+ CV` **stays beside it**: an own price
                      on a matched umbrella is a legitimate, if uncertain, valuation (#238), and
                      which of the two answers this stamp wants is the collector's to pick. */}
                  {(item.unpricedVariantStampId || hasUnpricedVariants(item)) && (
                    <Tooltip
                      content={
                        item.unpricedVariantStampId
                          ? "Some variant of this stamp carries no catalog price, so which one is cheapest — and so which one this would be listed under — is not known yet. Price the whole tree in one pass."
                          : "This stamp's catalog value is rolled up from its variants, and some of them carry no price. Price the whole tree in one pass, without leaving the offer."
                      }
                    >
                      <button
                        type="button"
                        // Narrowed to this row's own copy (#633): the gap is at one
                        // `condition × certificate × format`, and that is the cell being asked for.
                        // Narrowed in rows too (#679) — the umbrella on this row is the tree the
                        // question is about, not whatever it happens to hang under.
                        onClick={() =>
                          // Never a piece's row: `unpricedVariantStampId` is not set on one (#2383).
                          item.conditionId &&
                          variantPrices.open(
                            { kind: "stamp", stampId: item.stampId, subtree: true },
                            {
                              conditionId: item.conditionId,
                              certificateStatusId: item.certificateStatusId,
                              formatId: item.formatId,
                            }
                          )
                        }
                        style={{ ...LINK, ...ATTENTION, fontFamily: "inherit", margin: 0, cursor: "pointer" }}
                      >
                        Price variants
                      </button>
                    </Tooltip>
                  )}
                  {!item.unpricedVariantStampId &&
                    (() => {
                      const unpriced = unpricedFor(item);
                      if (!unpriced) return null;
                      return (
                        <Tooltip
                          content={`No catalog value recorded for this stamp ${(item.conditionName ?? "").toLowerCase()}. Set it here, without going down to the copies.`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setPriceError(undefined);
                              setQuickPriceItem(unpriced);
                            }}
                            style={{ ...LINK, ...ATTENTION, fontFamily: "inherit", margin: 0, cursor: "pointer" }}
                          >
                            + CV
                          </button>
                        </Tooltip>
                      );
                    })()}
                  {/* Saying outright which variant this offer sells it as — the way out of a row the
                      derivation could not answer (extends #616). It appears only where there is no
                      variant *line* below: with one, the name on that line is the trigger, and a
                      second control saying the same thing is the same button twice. So this covers
                      the two rows that name nothing — an unpriced tree (#617), where pricing the
                      whole thing is the other way out and this is the shortcut, and an umbrella whose
                      own catalogue price won the valuation, which has no rollup gap at all and would
                      otherwise have nowhere to say it. Plain, not amber: a decision this offer may
                      take, not a gap that has to be closed. */}
                  {item.variantChoiceStampId && !variant && (
                    <Tooltip content="Say which variant this offer sells it as, rather than waiting for the cheapest one to be worked out.">
                      <button
                        type="button"
                        onClick={() => setChoosingFor(item)}
                        style={{ ...LINK, fontFamily: "inherit", margin: 0, cursor: "pointer" }}
                      >
                        Listed as…
                      </button>
                    </Tooltip>
                  )}
                  {/* The stamp itself (#676), edited through the dialog every other screen edits it
                      through — the numbers in the first column are what this card is read *against*,
                      so a wrong one is found here and nowhere else, and the Copies list is two
                      screens away. Plain rather than amber: nothing is missing, this is a correction
                      the collector may make. It edits **this row's own stamp**, including on an
                      umbrella standing under a variant: the variant on the line below is a different
                      entry, reachable from its own catalog page. */}
                  {editableStamp(item) && (
                    <Tooltip content="Edit this stamp — its name, its catalog numbers and its prices — without leaving the offer.">
                      <button
                        type="button"
                        onClick={() => {
                          setStampError(undefined);
                          setEditStampItem(editableStamp(item));
                        }}
                        style={{ ...LINK, fontFamily: "inherit", margin: 0, cursor: "pointer" }}
                      >
                        Edit stamp
                      </button>
                    </Tooltip>
                  )}
                  {/* The stamp's own screen, in a new tab so the offer — or the Listing screen this
                      card sits in as a window — stays where it was. */}
                  <Tooltip content="Open this stamp's details in a new tab.">
                    <a
                      href={`/c/${collectionSlug}/stamps/${item.stampId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={LINK}
                    >
                      Details
                      <Icon name="externalLink" size="xs" />
                    </a>
                  </Tooltip>
                </span>
                {/* What this row is **listed as** (#616), on a line of its own beneath it: the
                    variant's name in `~` + muted italic — #238's vocabulary for inferred rather than
                    recorded — and beside it, in the links column, the same buttons any other entry
                    gets. They belong here rather than on the row above because the entry the listing
                    attaches to is the variant, and that is the page a collector opens while pricing.
                    Drawn whether or not the variant is itself matched: an unmatched one is exactly
                    the entry that has to be linked before this offer can be posted, and linking it
                    from here — rather than hunting it down through the umbrella — is the point.
                    Three cells and not two, so column five stays filled and the next row still
                    starts in column one. */}
                {variant && (
                  <>
                    <span style={{ ...CELL, gridColumn: "1 / 4", paddingTop: 0, paddingLeft: "1.25rem" }}>
                      <Tooltip
                        content={
                          chosen
                            ? `You told this offer to sell it as ${variant}. Nothing is recorded on the stamp, and the copy's catalog value still follows the cheapest variant. Press to change it or go back to automatic.`
                            : item.catalogUrl
                              ? `This stamp's variant isn't identified, so it carries no item-ID of its own. The listing goes under ${variant} — the cheapest variant ${(item.conditionName ?? "").toLowerCase()}, which is also what the copy is valued at. Press to say which variant it should be instead.`
                              : `This stamp's variant isn't identified, so the listing would go under ${variant} — the cheapest variant ${(item.conditionName ?? "").toLowerCase()}. That variant has no item-ID yet, which is what stops this offer being posted: match it here, or press to list under another variant.`
                        }
                      >
                        {/* The name is the picker's own trigger (extends #616). It belongs on the
                            name rather than beside it: what is being changed is *which entry this
                            line is about*, and a separate button would be a second thing to find on
                            a line that already says the one thing it is for.

                            A **chosen** variant drops the `~` and the italics. That pair is #238's
                            vocabulary for *inferred, not recorded*, and a decision the collector
                            made is recorded — so it reads as plain text, the same way an own
                            catalogue price reads beside a rolled-up one. No glyph of its own: the
                            absence of the inferred mark is the statement. */}
                        <button
                          type="button"
                          onClick={() => setChoosingFor(item)}
                          style={{
                            ...MUTED,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.25rem",
                            fontFamily: "inherit",
                            fontStyle: chosen ? "normal" : "italic",
                            fontWeight: chosen ? 600 : 400,
                            color: chosen ? "var(--color-text-secondary)" : "var(--color-text-muted)",
                            whiteSpace: "nowrap",
                            padding: "0.0625rem 0.375rem",
                            marginLeft: "-0.375rem",
                            borderRadius: "0.375rem",
                            border: "1px solid transparent",
                            background: "none",
                            cursor: "pointer",
                            textAlign: "left",
                          }}
                        >
                          ↳ listed as {chosen ? "" : "~ "}{variant}
                        </button>
                      </Tooltip>
                    </span>
                    {linksCell({ paddingTop: 0 })}
                    <span style={{ ...CELL, paddingTop: 0 }} />
                  </>
                )}
                {flagError?.stampId === item.stampId && (
                  <span
                    style={{
                      ...CELL,
                      gridColumn: "1 / -1",
                      paddingTop: 0,
                      paddingLeft: "1.25rem",
                      fontSize: "0.75rem",
                      color: "var(--color-error)",
                    }}
                  >
                    {flagError.message}
                  </span>
                )}
                {/* What came back from a typed item-ID (#741), on a line of its own across the whole
                    grid: the links column is sized to its chips, and a sentence inside it would
                    widen that column on every row of the card to say something about one of them.
                    A **conflict** is amber and not red — nothing failed, the write was refused and
                    is being offered again with the overwrite the Assistant's confirmation takes
                    (#433) — and it names the id that is already there, since which one it is decides
                    whether replacing it is right. */}
                {(enteringHere || entering?.key === parentKey) && (entryConflict || entryError) && (
                  <span
                    style={{
                      ...CELL,
                      gridColumn: "1 / -1",
                      paddingTop: 0,
                      paddingLeft: "1.25rem",
                      fontSize: "0.75rem",
                      color: entryConflict ? "var(--color-warning)" : "var(--color-error)",
                    }}
                  >
                    {entryConflict ? (
                      <>
                        <span>
                          This {entering?.key === parentKey ? "parent" : subject} is already linked to Colnect item-ID {entryConflict}.
                        </span>
                        <button
                          type="button"
                          onClick={() => saveEntry(true)}
                          disabled={savingId}
                          style={{
                            ...LINK,
                            ...ATTENTION,
                            fontFamily: "inherit",
                            margin: 0,
                            cursor: savingId ? "default" : "pointer",
                          }}
                        >
                          Replace
                        </button>
                      </>
                    ) : (
                      entryError
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Every item of the offer on one grid (#720) — the per-row `+ CV` stacked, saved through the
          same per-row write, so a value entered here is entered the one way it is ever entered. */}
      {pricingAll && (
        <OfferCatalogValuesDialog
          rows={bulkPriceRows}
          collectionId={collectionId}
          areas={areas}
          onClose={() => setPricingAll(false)}
          onSaved={() => void invalidateAll(collectionId)}
        />
      )}

      {/* The variant price grid (#618), over the whole tree of whichever umbrella was pressed. */}
      {variantPrices.dialog}

      {/* Saying by hand which variant this offer sells an umbrella as (extends #616). It re-reads the
          whole offer on save rather than patching the row: the choice moves the row's links, its
          blockers and the generated texts at once, which is exactly what one invalidation covers. */}
      {choosingFor && choosingFor.conditionId && (
        <ListedVariantDialog
          offerId={offerId}
          stampId={choosingFor.stampId}
          conditionId={choosingFor.conditionId}
          onClose={() => setChoosingFor(null)}
          onSaved={() => void invalidateAll(collectionId)}
        />
      )}

      {/* The same dialog and the same save the copies below use (#147/#170/#341) — a value set from
          here is set the one way it is ever set. */}
      {quickPriceSubject && (
        <QuickPriceDialog
          subject={quickPriceSubject}
          collectionId={collectionId}
          areaName={quickPriceSubject.areaId ? (areaNameById.get(quickPriceSubject.areaId) ?? null) : null}
          primaryVendorId={
            quickPriceSubject.areaId ? (primaryVendorByArea.get(quickPriceSubject.areaId) ?? null) : null
          }
          vendorMap={vendorMapFor(quickPriceSubject.areaId, quickPriceSubject.issueId)}
          isPending={isPricing}
          error={priceError}
          onClose={() => {
            if (isPricing) return;
            setQuickPriceItem(null);
            setPriceError(undefined);
          }}
          onVariantsSaved={() => {
            setQuickPriceItem(null);
            setPriceError(undefined);
            void invalidateAll(collectionId);
            void invalidateStampsAndIssues(collectionId);
          }}
          onSubmit={(entries) => {
            const copy = quickPriceSubject;
            setPriceError(undefined);
            startPricing(async () => {
              const { quickSetCatalogPricesAction } = await import("@/app/actions/stamps");
              const r = await quickSetCatalogPricesAction(
                copy.stampId,
                copy.conditionId,
                copy.certificateStatusId,
                entries
              );
              if (r.status === "error") setPriceError(r.message);
              else {
                setQuickPriceItem(null);
                void invalidateAll(collectionId); // the row's gap closes, and the offer's totals move
                void invalidateStampsAndIssues(collectionId); // a catalog price is a stamp write
              }
            });
          }}
        />
      )}

      {/* The shared stamp editor (#54), reused exactly as the Copies list (#243) and purchase intake
          do — a stamp is edited one way wherever it is edited from. */}
      {editStampItem && (
        <StampFormDialog
          mode="edit"
          stampId={editStampItem.stampId}
          collectionId={collectionId}
          stamp={{
            name: editStampItem.stampName,
            issuedDay: editStampItem.issuedDay,
            issuedMonth: editStampItem.issuedMonth,
            issuedYear: editStampItem.issuedYear,
            catalogNumbers: editStampItem.catalogNumbers,
            // The Colnect item-ID is what this card is read for: the form shows the field (and, on a
            // variant, *On Colnect as its parent item*, #3053) only when it is handed one.
            colnectId: editStampItem.colnectId ?? null,
          }}
          areaVendors={[...vendorMapFor(editStampItem.areaId, editStampItem.issueId).values()]}
          isPending={isSavingStamp}
          error={stampError}
          onClose={() => {
            if (isSavingStamp) return;
            setEditStampItem(null);
            setStampError(undefined);
          }}
          onSubmit={(fd) => {
            const stampId = editStampItem.stampId;
            setStampError(undefined);
            startSavingStamp(async () => {
              const { updateStampWithCatalogAction } = await import("@/app/actions/stamps");
              const r = await askUmbrella((answer) =>
                updateStampWithCatalogAction(stampId, withUmbrellaAnswer(fd, answer))
              );
              if (r.status === "error") setStampError(r.message);
              // A cancelled question (#1573) answers `idle`: nothing saved, the dialog stays open.
              else if (r.status === "success") {
                setEditStampItem(null);
                // The numbers, the name and the links a row is built from all come off this stamp.
                void invalidateAll(collectionId);
                void invalidateInventory(collectionId);
                void invalidateStampsAndIssues(collectionId);
              }
            });
          }}
        />
      )}
    </div>
  );
}
