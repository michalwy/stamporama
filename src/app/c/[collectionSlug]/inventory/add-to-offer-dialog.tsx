"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useMemo, useState, useTransition } from "react";
import { useQuery } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { useParams } from "next/navigation";
import {
  PICKER_DIALOG_HEIGHT,
  DialogShell,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
} from "@/app/dialog-shell";
import type { ItemListItem } from "@/lib/holdings/copy-list";
import type { ComposeTargetOffer, ComposeTargetSet } from "@/lib/offers/compose";
// The picker's search is one behaviour with two ends: the server builds each set's keys, this
// matches against them (#867). Both live in the pure module, unit-tested as a pair.
import {
  CatalogScopeControl,
  useCatalogNumberScope,
} from "@/app/c/[collectionSlug]/shared/catalog-search-scope";
import { composeSetMatches } from "@/lib/offer-compose-search";
import type { OfferState } from "@/lib/offer-rules";
import { OFFER_STATE_LABEL, isOfferState } from "@/lib/offer-rules";
import { usePersistedSearch } from "@/app/c/[collectionSlug]/shared/use-persisted-search";
import type { CollectionAreaData } from "@/lib/areas";
import type { LocationData } from "@/lib/locations";
import { formatEntityNo } from "@/lib/quick-jump";
import {
  newOfferFigure,
  newOfferFigureAmount,
  type NewOfferFigure,
  type NewOfferPackaging,
} from "@/lib/new-offer-price";
import { InventoryItemRow } from "./inventory-item-row";
import { NewOfferCopiesPanel } from "./new-offer-copies-panel";
import { ListedElsewherePickSummary, ListedElsewhereTwinChip } from "../offers/listed-elsewhere-note";
import { useAreaVendorMaps, type AreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { OfferStateChip } from "@/app/c/[collectionSlug]/offers/offer-badges";
import {
  OfferFormDialog,
  type FacebookLotFormTarget,
  type OfferFormProposalField,
} from "@/app/c/[collectionSlug]/offers/offer-form-dialog";
import { NewProposalDialog } from "@/app/c/[collectionSlug]/offers/proposals/proposal-parts";
import { useProposalChoice } from "@/app/c/[collectionSlug]/offers/proposals/use-proposal-choice";
import { usePlatforms } from "@/app/c/[collectionSlug]/shared/use-platforms";
import { DIRECT_PLATFORM_MODULE } from "@/lib/platform-modules";
import { useToast } from "@/app/toast-provider";
import type { FacebookLotCreated } from "@/lib/facebook-posts";
import {
  useComposeTargets,
  useComposeTargetSetCopies,
  useInvalidateOffers,
  useStampConditionCollisions,
  useListedElsewhere,
} from "@/app/c/[collectionSlug]/offers/use-offers-query";
import type { StampConditionCollision } from "@/lib/offers/collisions";
import { useInvalidateInventory } from "./use-inventory-query";
import { useInvalidatePurchases } from "@/app/c/[collectionSlug]/purchases/use-purchases-query";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import { Icon } from "@/app/icons";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { CaretCell, CARET_GLYPH_WIDTH } from "@/app/c/[collectionSlug]/shared/cell-target";

const MUTED = "var(--color-text-muted)";

/** The composable states, in the order the facet panel lists them. Terminal offers can't be added to. */
const FACET_STATES: readonly OfferState[] = ["preparing", "ready", "pending", "active", "paused"];

const SEARCH_STYLE: React.CSSProperties = {
  width: "100%",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  boxSizing: "border-box",
};

const HINT_STYLE: React.CSSProperties = {
  padding: "2rem 1.5rem",
  textAlign: "center",
  fontSize: "0.875rem",
  color: MUTED,
};

const FACET_LABEL: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  color: MUTED,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  padding: "0 0.25rem 0.375rem",
  margin: "0.75rem 0 0",
};

const CHIP: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 500,
  padding: "0.125rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-page)",
  whiteSpace: "nowrap",
};

/** Maps + lookups the expandable copy rows need, bundled so they pass through one prop. */
interface RowCtx {
  collectionId: string;
  baseCurrency: string;
  areas: CollectionAreaData[];
  locations: LocationData[];
  primaryVendorByArea: Map<string, string | null>;
  /** Catalog-entry lookup resolved from the copy's area *and* issue, so a per-issue prefix override
   * (#377) reaches the rows. */
  vendorMapFor: AreaVendorMaps["vendorMapFor"];
}

/** The chosen destination for the copy: a brand-new set on an offer, or an existing set. */
type Target = { kind: "new"; offerId: string } | { kind: "set"; offerId: string; offerSetId: string };

function targetKey(t: Target): string {
  return t.kind === "new" ? `new:${t.offerId}` : `set:${t.offerSetId}`;
}

export interface AddToOfferDialogProps {
  collectionId: string;
  /** The copies being added (#373) — they go in as one new set, as one set each, or appended to an
   * existing set. One copy is the original single-copy flow (#188) and skips the packaging choice. */
  items: ItemListItem[];
  areas: CollectionAreaData[];
  locations: LocationData[];
  baseCurrency: string;
  /** Pre-fills the platform in the "create new offer" sub-flow (#241) — the list filter's platform,
   * falling back to the last one used. Its listing defaults ride along (#449/#362): the format the
   * form pre-selects, and an auction platform's own opening figure, which outranks this dialog's
   * catalog-value suggestion (#553). */
  initialPlatform?: {
    id: string;
    name: string;
    platformCurrency?: string | null;
    defaultStartingPrice?: string | null;
    defaultListingType?: string | null;
  };
  /** Fires with the platform id when a brand-new offer is created here, so callers can remember it
   * as the last-used platform (#241). */
  onPlatformUsed?: (platformId: string) => void;
  /** Open straight into the "create new offer" sub-flow, skipping the picker (#277): the dedicated
   * "Add to new offer" row action. Cancelling the create form then closes the whole dialog rather
   * than dropping back to the picker the collector never asked for. */
  startInCreate?: boolean;
  /** Opens with this offer already picked as the destination — a brand-new set on it (#513): the
   * selection bar's "add to the conflicting offer instead" shortcut, where the offer is the whole
   * point of opening the picker. */
  initialTargetOfferId?: string;
  /** How several copies start out packaged. One set each by default — the Copies list's own
   * multi-select is most often a stock of duplicates, and it is what the duplicate-group flow
   * (#372) needs, which reaches this dialog through `startInCreate` and so never sees the footer
   * control that would otherwise let the choice be changed. */
  initialPackaging?: NewOfferPackaging;
  /** Make the offer as a post's next lot (#2291) — *New lot…* on its screen, with `startInCreate` and
   *  `initialPlatform` the post's: the form fixes what the post fixes, and the offer is made in it. */
  facebookLot?: FacebookLotFormTarget & { postId: string; onCreated: (created: FacebookLotCreated) => void };
  onClose: () => void;
  onDone: () => void;
}

/**
 * Rich offer picker for listing inventory copies from the Copies list (#188, #373) — the inverse of
 * the offer-side compose picker. A wide portal with a left **state facet** panel (Preparing /
 * Active / Paused, with live counts) and a right column: a search box (catalog-aware) over the
 * collection's non-terminal offers, each a **collapsible group** over its existing sets. Pick a
 * destination — a brand-new set on an offer, or an existing set (turning it into a series) — then
 * confirm. Adding to a `preparing` offer is the common path; the states are orientational, so
 * active/paused work too.
 *
 * With **several copies** picked (#373) the footer carries the packaging choice `ComposeSetDialog`
 * offers: one set holding all (a series sold together) or one set each (a quantity of singles). It
 * is a single control rather than two submit buttons because it governs the create path below too,
 * which has a submit button of its own inside the offer form.
 *
 * A destination already listing **some** of the copies keeps them out of the add and says so; only
 * one holding **every** copy is disabled, since there is then nothing left to gain. An offer never
 * lists the same copy twice.
 *
 * The picker doubles as the quick-start create path (#189): "Create new offer" opens the offer
 * header form, then seeds the fresh offer with the copies — so listing on a brand-new offer lives
 * in the same flow as adding to an existing one, and leaves the collector on the inventory list
 * either way.
 */
export function AddToOfferDialog({
  collectionId,
  items,
  areas,
  locations,
  baseCurrency,
  initialPlatform,
  onPlatformUsed,
  startInCreate = false,
  initialTargetOfferId,
  initialPackaging = "per-copy",
  facebookLot,
  onClose,
  onDone,
}: AddToOfferDialogProps) {
  const [search, setSearch] = useState("");
  const itemIds = useMemo(() => items.map((i) => i.id), [items]);
  const multi = items.length > 1;
  // How several copies are packaged (#373), mirroring `ComposeSetDialog`'s two buttons.
  const [packaging, setPackaging] = useState<NewOfferPackaging>(initialPackaging);
  // The "create new offer" sub-flow: opens OfferFormDialog on top of the picker. Starts open when
  // launched from the "Add to new offer" action (#277), which skips the picker entirely.
  const [creating, setCreating] = useState(startInCreate);
  const [createError, setCreateError] = useState<string | undefined>();
  // The copies the create form lists can be taken out of the offer before it is made (#1793). Only
  // this offer loses them: the picker, and the Copies list's selection, keep every copy.
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(new Set());
  // A copy already in an open offer swapped for a twin listed nowhere (#2339), keyed by the copy it
  // stands in for. Like a removal, only this offer sees it.
  const [swapped, setSwapped] = useState<ReadonlyMap<string, ItemListItem>>(new Map());
  const createItems = useMemo(() => items.map((i) => swapped.get(i.id) ?? i), [items, swapped]);
  const createItemIds = useMemo(() => createItems.map((i) => i.id), [createItems]);
  const offerItems = useMemo(() => createItems.filter((i) => !removedIds.has(i.id)), [createItems, removedIds]);
  const offerItemIds = useMemo(() => offerItems.map((i) => i.id), [offerItems]);
  // A filter menu over the create form's copies owns its Escape (#1795): while one is open the form
  // stops taking the key, or one press would close the menu and the form under it.
  const [copiesMenuOpen, setCopiesMenuOpen] = useState(false);
  // Which platform the create form is currently on (#513). It is what decides whether a new offer
  // would be the platform's *second* listing of a stamp in one condition, so it is asked about
  // again whenever the collector switches house mid-form.
  const [createPlatformId, setCreatePlatformId] = useState(initialPlatform?.id ?? "");
  const { data: createCollisions = [] } = useStampConditionCollisions(
    collectionId,
    offerItemIds,
    creating ? createPlatformId || null : null,
    creating
  );
  // The copies already in an open offer elsewhere, each with a twin listed nowhere (#2339).
  const { data: listedEntries = [] } = useListedElsewhere(
    collectionId,
    offerItemIds,
    createPlatformId || null,
    creating
  );
  // Only the copies still going in (#2635): the read keeps its last answer while a new one is asked, so
  // a copy just swapped or taken out leaves the summary and its row at once.
  const listedElsewhere = useMemo(() => {
    const going = new Set(offerItemIds);
    return listedEntries.filter((entry) => going.has(entry.itemId));
  }, [listedEntries, offerItemIds]);
  const listedById = useMemo(() => new Map(listedElsewhere.map((entry) => [entry.itemId, entry])), [listedElsewhere]);
  function swapCopies(pairs: { from: string; to: string }[]) {
    setSwapped((prev) => {
      const next = new Map(prev);
      for (const { from } of pairs) {
        const row = listedElsewhere.find((entry) => entry.itemId === from)?.twinRow;
        if (!row) continue;
        // The copy the twin stands in for: the picked one, or the one an earlier swap put there.
        const key = items.some((i) => i.id === from) ? from : [...next].find(([, i]) => i.id === from)?.[0];
        if (key) next.set(key, row);
      }
      return next;
    });
  }

  // The figures a new offer's form suggests from its copies (#2302): one set's, so the packaging
  // decides — the sum of the copies' figures for one set holding all, one piece's for one set each
  // (and only when the copies agree). A copy with no figure leaves none, and the form says how many.
  // Read over the copies actually going in, so taking one out moves the sum with it.
  const createPackaging: NewOfferPackaging = multi ? packaging : "one-set";
  // The copies' catalogue value in the collection base currency (#230). No longer the suggestion
  // (#1829), but still what a Facebook group opening at a share of catalogue takes its share of
  // (#1663). A value that can't be expressed in the base currency (no rate) counts as none.
  const catalogBase = useMemo(
    () =>
      newOfferFigureAmount(
        newOfferFigure(
          offerItems.map((i) => (i.value.unpriced ? null : i.value.baseAmountDisplay)),
          createPackaging
        )
      ),
    [offerItems, createPackaging]
  );
  // Suggested asking price for the quick-start create path (#1829): the copies' **Estimated value**
  // — catalogue × the learned realisation ratio — in the base currency. Read while the picker is
  // still open, so it is usually there by the time the form is; until then there is no suggestion
  // and nothing to say about one.
  const { data: copyEstimates } = useQuery({
    queryKey: ["copy-estimates", collectionId, createItemIds],
    queryFn: async () => {
      const { previewCopyEstimatesAction } = await import("@/app/actions/offers");
      return previewCopyEstimatesAction(collectionId, createItemIds);
    },
    enabled: createItemIds.length > 0,
    staleTime: 30_000,
  });
  const estimate = useMemo(
    () =>
      copyEstimates
        ? newOfferFigure(
            offerItemIds.map((id) => copyEstimates[id] ?? null),
            createPackaging
          )
        : null,
    [offerItemIds, copyEstimates, createPackaging]
  );
  const estimatedBase = estimate ? newOfferFigureAmount(estimate) : "";
  // Both figures are re-expressed in the new offer's currency as it changes (mirrors the #200
  // duplicate flow). The base is always the base-currency figure, so switching currencies never
  // compounds; a missing rate leaves no suggestion rather than one in the wrong currency.
  const [offerCurrency, setOfferCurrency] = useState<string>(baseCurrency);
  const estimatedPrice = useConvertedAmount(collectionId, estimatedBase, baseCurrency, offerCurrency);
  const catalogPrice = useConvertedAmount(collectionId, catalogBase, baseCurrency, offerCurrency);
  // What the collector typed over the suggestion; null while untouched. A currency change hands the
  // field back to the suggestion, as converting it always did.
  const [typedPrice, setTypedPrice] = useState<string | null>(null);
  function handlePriceCurrencyChange(currency: string | null) {
    if (!currency) return;
    setOfferCurrency(currency);
    if (estimatedBase) setTypedPrice(null);
  }
  // Persisted per collection so the picker reopens on the state facet it was left on (mirrors the
  // search box's own persistence). "" (or any non-composable value) means "All offers".
  const [storedFacet, setStoredFacet] = usePersistedSearch(`${collectionId}:add-to-offer-state`);
  // Opened on a destination that was chosen for us (#513) the remembered facet may hide the very
  // offer the picker is here to confirm — so it starts on *All offers* until the collector picks a
  // facet themselves, and the persisted choice is left untouched for the next ordinary open.
  const [facetTouched, setFacetTouched] = useState(false);
  const stateFacet: OfferState | null =
    !facetTouched && initialTargetOfferId
      ? null
      : isOfferState(storedFacet) && (FACET_STATES as readonly string[]).includes(storedFacet)
        ? storedFacet
        : null;
  // The conflict facet (#513): narrow to the offers that already list one of these stamps in this
  // condition. Not persisted — it is a question about *this* selection, not a way the collector
  // likes the picker to open, and the count it carries is meaningless without one. It starts **on**
  // when the picker was opened from the selection bar's conflict shortcut, which is a request to
  // look at exactly those offers; picking a state facet is the collector saying otherwise.
  const [conflictsOnly, setConflictsOnly] = useState(!!initialTargetOfferId);
  const setStateFacet = (s: OfferState | null) => {
    setFacetTouched(true);
    setConflictsOnly(false);
    setStoredFacet(s ?? "");
  };
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [detailsOpen, setDetailsOpen] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Target | null>(
    initialTargetOfferId ? { kind: "new", offerId: initialTargetOfferId } : null
  );
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | undefined>();
  const { invalidateAll } = useInvalidateOffers();
  const { invalidateList } = useInvalidateInventory();
  // Creating the first offer for a platform sets its currency (#196); the platform picker reads the
  // currency from the cached contact search, so it must be invalidated too (#212).
  const { invalidateContacts } = useInvalidatePurchases();
  const { toast } = useToast();
  const { collectionSlug } = useParams<{ collectionSlug: string }>();

  // The Proposal field (#2304): the new offer made the next lot of a proposal being prepared. Offered
  // while Direct is switched on — switched off, a proposal's lots come from its own screen alone
  // (ADR-0075 §3) — and never for a post's lot. It opens on the proposal last chosen, while that one
  // still takes lots (#2307).
  const { data: platforms = [] } = usePlatforms(collectionId);
  const direct = platforms.find((p) => p.platformModule === DIRECT_PLATFORM_MODULE && p.enabled) ?? null;
  const proposalChoice = useProposalChoice(collectionId, !facebookLot && direct !== null);
  // Null until the collector chooses here; until then the remembered one stands.
  const [chosenProposal, setChosenProposal] = useState<string | null>(null);
  const proposalId = direct ? (chosenProposal ?? proposalChoice.remembered) : "";
  const [makingProposal, setMakingProposal] = useState(false);
  const proposalField: OfferFormProposalField | undefined =
    direct && !facebookLot
      ? {
          direct: {
            id: direct.id,
            name: direct.name,
            platformCurrency: direct.platformCurrency,
            defaultStartingPrice: direct.defaultStartingPrice,
            defaultListingType: direct.defaultListingType,
          },
          proposals: proposalChoice.proposals,
          value: proposalId,
          onChange: setChosenProposal,
          onNewProposal: () => setMakingProposal(true),
        }
      : undefined;

  // In the direct "create new offer" flow (#277) the picker never shows, so don't fetch its targets.
  const { data, isLoading, isError, refetch } = useComposeTargets(collectionId, itemIds, !startInCreate);
  const offers = useMemo(() => data?.offers ?? [], [data]);

  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  const ctx: RowCtx = useMemo(
    () => ({
      collectionId,
      baseCurrency,
      areas,
      locations,
      primaryVendorByArea,
      vendorMapFor,
    }),
    [collectionId, baseCurrency, areas, locations, primaryVendorByArea, vendorMapFor]
  );

  const raw = search.trim();
  const q = raw.toLowerCase();
  // The catalogues a number is searched in (#2529) — the one choice every list and picker shares.
  const { keysInScope } = useCatalogNumberScope(raw);

  // Text filter: an offer survives if its title / derived label / platform matches (keep all its
  // sets) or any set matches (keep just those). Each surviving offer carries its visible sets.
  //
  // The title joins the same comparison rather than getting a pass of its own (#1023): both lines
  // of the row are searched, so whichever of the two the collector remembers finds the listing.
  const byText = useMemo(() => {
    if (!q) return offers.map((o) => ({ offer: o, sets: o.sets }));
    const out: { offer: ComposeTargetOffer; sets: ComposeTargetSet[] }[] = [];
    for (const o of offers) {
      if (
        o.name?.toLowerCase().includes(q) ||
        o.label.toLowerCase().includes(q) ||
        o.platformName.toLowerCase().includes(q)
      ) {
        out.push({ offer: o, sets: o.sets });
        continue;
      }
      const matching = o.sets.filter((s) => composeSetMatches(s, raw, keysInScope));
      if (matching.length > 0) out.push({ offer: o, sets: matching });
    }
    return out;
  }, [offers, raw, q, keysInScope]);

  const stateCounts = useMemo(() => {
    const counts: Record<string, number> = { preparing: 0, ready: 0, active: 0, paused: 0 };
    for (const { offer } of byText) counts[offer.state] = (counts[offer.state] ?? 0) + 1;
    return counts;
  }, [byText]);

  const conflictCount = useMemo(
    () => byText.filter(({ offer }) => offer.collidingItemIds.length > 0).length,
    [byText]
  );
  // A filter with nothing behind it is released rather than shown as an empty list: the picker may
  // open on it (the conflict shortcut) before the targets have loaded, and a selection whose
  // conflict was resolved elsewhere would otherwise leave the collector staring at nothing.
  const conflictsActive = conflictsOnly && conflictCount > 0;

  const visible = useMemo(
    () =>
      conflictsActive
        ? byText.filter(({ offer }) => offer.collidingItemIds.length > 0)
        : byText.filter(({ offer }) => !stateFacet || offer.state === stateFacet),
    [byText, stateFacet, conflictsActive]
  );

  /** The copies still addable to a destination: an offer never lists the same copy twice, so any it
   * already holds are dropped rather than failing the whole add. */
  function addableTo(offerId: string): string[] {
    const already = new Set(
      offers.find((o) => o.offerId === offerId)?.containsItemIds ?? []
    );
    return itemIds.filter((id) => !already.has(id));
  }

  function submit() {
    if (!selected) {
      setError(multi ? "Pick where these copies should go." : "Pick where this copy should go.");
      return;
    }
    const ids = addableTo(selected.offerId);
    if (ids.length === 0) {
      setError("That offer already lists every one of these copies.");
      return;
    }
    setError(undefined);
    startTransition(async () => {
      const actions = await import("@/app/actions/offers");
      const result =
        selected.kind === "new"
          ? await actions.addOfferSetAction(collectionId, selected.offerId, ids, {
              perCopy: multi && packaging === "per-copy",
            })
          : await actions.addItemsToOfferSetAction(collectionId, selected.offerSetId, ids);
      if (result.status === "success") {
        invalidateAll(collectionId);
        invalidateList(collectionId);
        onDone();
      } else {
        setError(result.message);
      }
    });
  }

  // Create a brand-new offer from its header, seeding it with the copies as its first set(s) in one
  // atomic step (#189) — so a chosen live status (#257) is honoured (Ready / Active need the offer
  // to list something). The footer's packaging choice governs here too. Stays on the inventory list
  // — same as adding to an existing offer — rather than navigating to the new offer, so the
  // collector keeps their place in the list.
  function createOffer(formData: FormData) {
    setCreateError(undefined);
    const usedPlatformId = (formData.get("platformId") as string | null) ?? "";
    // A proposal's lot is on Direct (#2304); the form sets the field back to None on any other platform.
    const onDirect = direct !== null && usedPlatformId === direct.id;
    const intoProposal = onDirect ? proposalId : "";
    startTransition(async () => {
      const actions = await import("@/app/actions/offers");
      const perCopy = offerItemIds.length > 1 && packaging === "per-copy";
      const created = facebookLot
        ? await actions.createFacebookLotAction(collectionId, facebookLot.postId, formData, offerItemIds, perCopy)
        : intoProposal
          ? await actions.createProposalLotAction(collectionId, intoProposal, formData, offerItemIds, perCopy)
          : await actions.createOfferAction(collectionId, formData, offerItemIds, perCopy);
      if (created.status !== "success") {
        // Nothing was created (the create + seed commit together), so the picker stays open to retry.
        setCreateError(created.message);
        return;
      }
      if (usedPlatformId) onPlatformUsed?.(usedPlatformId);
      // The proposal chosen is the one the next offer opens on — None too, when an offer was made on
      // Direct without one; an offer on another platform says nothing about it.
      if (onDirect) proposalChoice.remember(intoProposal);
      if ("proposalNo" in created) {
        toast({
          message: `Added to proposal #${created.proposalNo} as lot ${created.lotNo}`,
          href: `/c/${collectionSlug}/offers/proposals/${created.proposalNo}`,
          linkLabel: "Open proposal",
        });
      }
      invalidateAll(collectionId);
      invalidateList(collectionId);
      invalidateContacts(collectionId);
      if (facebookLot && "postNo" in created) facebookLot.onCreated(created);
      onDone();
    });
  }

  if (typeof document === "undefined") return null;

  const copyName = multi
    ? `${items.length} copies`
    : (items[0]?.stampName ?? "this copy");
  const selectedKey = selected ? targetKey(selected) : null;

  return createPortal(
    <>
    {/* The picker is skipped entirely in the direct "create new offer" flow (#277) — only the
        create form below shows. */}
    {!startInCreate && (
    <DialogShell
      title="Add to offer"
      onClose={onClose}
      // The quick-create offer form stacks above this picker (#189); while it is up this dialog
      // must stop dismissing itself, or one Esc would close both.
      dismissable={!creating}
      maxWidth="min(94vw, 78rem)"
      height={PICKER_DIALOG_HEIGHT}
    >
      <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
        {/* Facet panel */}
        <div
          style={{
            width: "12rem",
            flexShrink: 0,
            padding: "0.75rem",
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: "0.125rem",
          }}
        >
          <p style={{ ...FACET_LABEL, marginTop: 0 }}>State</p>
          <FacetRow
            label="All offers"
            active={!conflictsActive && stateFacet === null}
            onClick={() => setStateFacet(null)}
            count={byText.length}
          />
          {FACET_STATES.map((s) => (
            <FacetRow
              key={s}
              label={OFFER_STATE_LABEL[s]}
              active={!conflictsActive && stateFacet === s}
              onClick={() => setStateFacet(stateFacet === s && !conflictsActive ? null : s)}
              count={stateCounts[s] ?? 0}
            />
          ))}

          {/* The conflict facet (#513) — a group of its own, since it cuts across the states: it
              asks what these copies collide with, not what an offer's lifecycle is. Shown only when
              something does collide, so an ordinary add never grows a facet reading zero. */}
          {conflictCount > 0 && (
            <>
              <p style={FACET_LABEL}>Conflicts</p>
              {/* The wrapper is inline-flex, so it must be told to span the panel or this one row
                  would sit narrower than the state facets above it. */}
              <Tooltip
                style={{ width: "100%" }}
                content="Offers that already list exactly these stamps in these conditions, through other copies — the same entry as the one being made here."
              >
                <FacetRow
                  label="Same set + condition"
                  active={conflictsActive}
                  onClick={() => setConflictsOnly(!conflictsActive)}
                  count={conflictCount}
                  tone="warning"
                />
              </Tooltip>
            </>
          )}
        </div>

        {/* List column */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            borderLeft: "1px solid var(--color-border)",
          }}
        >
          <div
            style={{
              padding: "0.75rem 1rem",
              borderBottom: "1px solid var(--color-border)",
              display: "flex",
              flexDirection: "column",
              gap: "0.5rem",
            }}
          >
            <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
              Add <strong>{copyName}</strong> to an offer — as {multi ? "new sets" : "a new set"}, or
              into an existing one.
            </p>
            {/* The box and the catalogues a number is searched in (#2529) are one unit. */}
            <div style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}>
              <TextInput
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by title, contents, platform, set, catalog number, or location ref…"
                style={{ ...SEARCH_STYLE, flex: 1, minWidth: 0 }}
                aria-label="Filter offers"
                autoFocus
              />
              <CatalogScopeControl />
            </div>
          </div>

          <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
            {isLoading ? (
              <p style={HINT_STYLE}>Loading offers…</p>
            ) : isError && visible.length === 0 ? (
              <LoadFailed onRetry={() => void refetch()} style={{ ...HINT_STYLE, color: "var(--color-error)" }}>
                The offers could not be loaded.
              </LoadFailed>
            ) : visible.length === 0 ? (
              <p style={HINT_STYLE}>
                {offers.length === 0
                  ? "No offers yet. Use “Create new offer” below to start one from this copy."
                  : "No offers match these filters."}
              </p>
            ) : (
              visible.map(({ offer, sets }, i) => (
                <OfferGroup
                  key={offer.offerId}
                  offer={offer}
                  totalCopies={items.length}
                  visibleSets={sets}
                  open={q ? true : (expanded[offer.offerId] ?? false)}
                  isLast={i === visible.length - 1}
                  selectedKey={selectedKey}
                  onSelect={setSelected}
                  onToggleExpand={() =>
                    setExpanded((prev) => ({ ...prev, [offer.offerId]: !(prev[offer.offerId] ?? false) }))
                  }
                  detailsOpen={detailsOpen}
                  onToggleDetails={(setId) =>
                    setDetailsOpen((prev) => {
                      const next = new Set(prev);
                      if (next.has(setId)) next.delete(setId);
                      else next.add(setId);
                      return next;
                    })
                  }
                  ctx={ctx}
                />
              ))
            )}
          </div>
        </div>
      </div>

      <DialogFooter error={error}>
        {/* How several copies are packaged (#373). One control rather than two submit buttons: it
            governs the create path below as well, whose own submit lives inside the offer form.
            Appending into an existing set has no packaging to choose — the copies go into that
            one set — so the control is disabled with the reason rather than disappearing. */}
        {multi && (
          <div style={{ marginRight: "auto" }}>
            <Tooltip
              content={
                selected?.kind === "set"
                  ? "Adding into an existing set always puts the copies in that one set."
                  : ""
              }
            >
              <Segmented
                label="Add as"
                value={packaging}
                onChange={setPackaging}
                disabled={isPending || selected?.kind === "set"}
                options={[
                  {
                    value: "per-copy",
                    label: `${items.length} sets`,
                    title: "One single-copy set each — a quantity of interchangeable singles.",
                  },
                  {
                    value: "one-set",
                    label: "One set",
                    title: "One set holding all of them — a series sold together.",
                  },
                ]}
              />
            </Tooltip>
          </div>
        )}
        {/* Standard bottom-right cluster, Cancel first: Cancel, then the branch-off "Create new
            offer", then the completing primary — so both positive actions sit by the primary rather
            than flying up to the top-right. */}
        <DialogSecondaryButton onClick={onClose} disabled={isPending}>
          Cancel
        </DialogSecondaryButton>
        <DialogSecondaryButton onClick={() => setCreating(true)} disabled={isPending}>
          <Icon name="add" size="sm" /> Create new offer
        </DialogSecondaryButton>
        <DialogPrimaryButton type="button" onClick={submit} disabled={isPending || !selected}>
          {isPending ? "Adding…" : "Add to offer"}
        </DialogPrimaryButton>
      </DialogFooter>
    </DialogShell>
    )}

    {/* Quick-start create (#189): the offer header form stacked above the picker. On success it
        seeds this copy and navigates, so there is no return-to-picker step. */}
    {creating && (
      <OfferFormDialog
        collectionId={collectionId}
        baseCurrency={baseCurrency}
        initialPlatform={initialPlatform}
        facebookLot={facebookLot}
        proposal={proposalField}
        {...(facebookLot ? { title: "New lot", submitLabel: "Make lot" } : {})}
        isPending={isPending}
        error={createError}
        zIndexBase={110}
        onPlatformChange={setCreatePlatformId}
        // The title these copies would be given, editable (#1794) — following a copy taken out.
        titleItemIds={offerItemIds}
        // What is going in (#1793): every copy as a full row, the set's catalogue value and cost, the
        // stamps it holds twice, and a copy taken out before the offer is made.
        copies={
          <NewOfferCopiesPanel
            collectionId={collectionId}
            baseCurrency={baseCurrency}
            areas={areas}
            locations={locations}
            copies={offerItems}
            oneSet={packaging === "one-set"}
            onRemove={(id) => setRemovedIds((prev) => new Set(prev).add(id))}
            disabled={isPending}
            onMenuOpenChange={setCopiesMenuOpen}
            // A copy already in an open offer (#2635): its twin and Swap on its own row.
            rowChips={(copy) => {
              const listed = listedById.get(copy.id);
              return listed ? (
                <ListedElsewhereTwinChip copy={listed} onSwap={swapCopies} disabled={isPending} />
              ) : null;
            }}
          />
        }
        dismissable={!copiesMenuOpen && !makingProposal}
        // The stamp × condition conflict, asked *before* the offer exists (#513): the platform
        // already lists exactly this composition in these conditions (#732). Stated as a fact and
        // never as a platform rule (#524) — the dialog lists on whatever platform was picked, and
        // only some marketplaces refuse the second listing. Advisory only: the submit is never
        // blocked.
        // The copies already in an open offer elsewhere (#2339), with a twin to swap in — advisory too.
        notice={
          createCollisions.length > 0 || listedElsewhere.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
              {createCollisions.length > 0 && <CollisionNotice collisions={createCollisions} />}
              <ListedElsewherePickSummary copies={listedElsewhere} onSwap={swapCopies} disabled={isPending} />
            </div>
          ) : undefined
        }
        // Always ask for the asking price here (#257): this is a one-pass "list it now" flow, so the
        // price is set up front rather than deferred to the detail screen. One set's Estimated value
        // pre-fills it (#1829, the catalogue value until then, #230; summed for one set of several
        // copies, #2302), converted to the offer's currency and still fully editable; otherwise the
        // field starts blank and the note says why.
        showPrice
        // The price is the one thing this flow still asks for — the platform comes in pre-filled and
        // the rest pre-fills from the last offer — so the cursor starts there, with any suggested
        // figure selected so typing over it needs no clearing first.
        autoFocusPrice
        priceValue={typedPrice ?? estimatedPrice ?? ""}
        onPriceValueChange={setTypedPrice}
        catalogValue={catalogPrice}
        onCurrencyChange={handlePriceCurrencyChange}
        sourceNote={newOfferPriceNote(estimate, offerItems.length)}
        onClose={() => {
          if (isPending) return;
          setCreateError(undefined);
          // The "Add to new offer" flow (#277) has no picker to fall back to — cancelling the
          // create form dismisses the whole dialog.
          if (startInCreate) onClose();
          else {
            setCreating(false);
            // Back in the picker every copy is there again; the next create starts from all of them.
            setRemovedIds(new Set());
            setSwapped(new Map());
          }
        }}
        onSubmit={createOffer}
      />
    )}

    {/* *New proposal…* from the Proposal field (#2304): the contact asked, the proposal made and chosen. */}
    {creating && makingProposal && (
      <NewProposalDialog
        collectionId={collectionId}
        collectionSlug={collectionSlug}
        zIndexBase={130}
        onMade={({ proposalId: made }) => {
          setMakingProposal(false);
          void invalidateAll(collectionId).then(() => setChosenProposal(made));
        }}
        onClose={() => setMakingProposal(false)}
      />
    )}
    </>,
    document.body
  );
}

/**
 * The stamp × condition warning as a banner (#513, narrowed by #732): the offers on the platform
 * being listed on that already hold a set of exactly these stamps in exactly these conditions —
 * the entry this form would make a second of.
 *
 * No count of affected copies any more: the rule is all-or-nothing on the whole composition, so
 * "how many" could only ever be "all of them". It names the offers rather than merely counting
 * them — the collector's next move is to look at the listing that already exists, and an offer
 * number is what finds it. Advisory throughout: nothing here disables a submit.
 */
/** The create form's line under the price (#2302): where the suggested price came from, or why there
 * is none — so a sum is never mistaken for a complete one. `estimate` is null while it is read. */
function newOfferPriceNote(estimate: NewOfferFigure | null, count: number): string {
  const rest = "add the listing URL once you have it.";
  switch (estimate?.kind) {
    case "figure":
      return estimate.summed
        ? `The asking price is pre-filled with the sum of the copies' Estimated values — adjust it as needed, then ${rest}`
        : count > 1
          ? `The asking price is pre-filled from the copies' shared Estimated value — adjust it as needed, then ${rest}`
          : `The asking price is pre-filled from this copy's Estimated value — adjust it as needed, then ${rest}`;
    case "missing":
      return count === 1
        ? `No asking price is suggested: this copy has no Estimated value. Set it, and ${rest}`
        : `No asking price is suggested: ${estimate.missing} of the ${count} copies have no Estimated value. Set it, and ${rest}`;
    case "differ":
      return `No asking price is suggested: each copy is its own set, and their Estimated values differ. Set it, and ${rest}`;
    default:
      return `Set the asking price, and ${rest}`;
  }
}

function CollisionNotice({ collisions }: { collisions: StampConditionCollision[] }) {
  return (
    <div
      style={{
        display: "flex",
        gap: "0.5rem",
        padding: "0.625rem 0.75rem",
        borderRadius: "0.375rem",
        border: "1px solid var(--color-warning-border)",
        background: "var(--color-warning-soft)",
        color: "var(--color-warning)",
        fontSize: "0.8125rem",
      }}
    >
      <Icon name="warning" size="sm" />
      <div style={{ minWidth: 0 }}>
        <strong>This is already offered on {collisions[0].platformName}</strong> — a listing there
        holds exactly these stamps in these conditions, through other copies.
        <ul style={{ margin: "0.375rem 0 0", paddingLeft: "1.1rem" }}>
          {collisions.map((c) => (
            <li key={c.offerId}>
              {formatEntityNo(c.offerNo)} {c.offerLabel} ({OFFER_STATE_LABEL[c.state].toLowerCase()})
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function FacetRow({
  label,
  active,
  count,
  onClick,
  tone,
}: {
  label: string;
  active: boolean;
  count: number;
  onClick: () => void;
  /** `warning` marks the conflict facet (#513) — the one facet that reports a problem rather than
   * a way of looking, so it keeps the amber the chips on the rows use. */
  tone?: "warning";
}) {
  const accent = tone === "warning" ? "var(--color-warning)" : "var(--color-accent)";
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        padding: "0.375rem 0.5rem",
        borderRadius: "0.375rem",
        border: "none",
        background: active ? "var(--color-bg-muted)" : "transparent",
        color: active ? accent : tone === "warning" ? "var(--color-warning)" : "var(--color-text-secondary)",
        fontWeight: active || tone === "warning" ? 600 : 400,
        fontSize: "0.8125rem",
        cursor: "pointer",
        textAlign: "left",
        width: "100%",
      }}
    >
      <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
      <span style={{ fontSize: "0.75rem", color: MUTED, fontVariantNumeric: "tabular-nums" }}>{count}</span>
    </button>
  );
}

/** One offer as a collapsible group: its header carries a "New set" target; expanding reveals its
 * existing sets, each a selectable destination. Disabled wholesale only when it already lists
 * *every* copy being added — holding some just keeps those out of the add. */
function OfferGroup({
  offer,
  totalCopies,
  visibleSets,
  open,
  isLast,
  selectedKey,
  onSelect,
  onToggleExpand,
  detailsOpen,
  onToggleDetails,
  ctx,
}: {
  offer: ComposeTargetOffer;
  totalCopies: number;
  visibleSets: ComposeTargetSet[];
  open: boolean;
  isLast: boolean;
  selectedKey: string | null;
  onSelect: (t: Target) => void;
  onToggleExpand: () => void;
  detailsOpen: Set<string>;
  onToggleDetails: (setId: string) => void;
  ctx: RowCtx;
}) {
  const alreadyHere = offer.containsItemIds.length;
  const colliding = offer.collidingItemIds.length;
  const disabled = alreadyHere >= totalCopies;
  const hasSets = offer.sets.length > 0;
  const newKey = `new:${offer.offerId}`;

  return (
    <div style={{ borderBottom: isLast && !open ? undefined : "1px solid var(--color-border)", opacity: disabled ? 0.6 : 1 }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.625rem 1rem" }}>
        {hasSets ? (
          <CaretCell
            expanded={open}
            onToggle={onToggleExpand}
            bleed={{ top: "0.625rem", bottom: "0.625rem", left: "1rem", right: "0.25rem" }}
          >
            <span style={{ display: "inline-flex", transform: open ? "rotate(90deg)" : undefined, transition: "transform 0.12s ease" }}>
              <Icon name="expand" size="sm" />
            </span>
          </CaretCell>
        ) : (
          <span style={{ width: CARET_GLYPH_WIDTH, flexShrink: 0 }} />
        )}

        <div style={{ flex: 1, minWidth: 0 }}>
          {/* The listing's own title leads, spelled `name ?? label` as every other offer surface
              spells it (#209/#1023); the label derived from its sets sits beneath, so a collector
              who knows the listing by what is in it still recognises the row. Two lines rather than
              one joined string: each truncates on its own, and the search aims at both. A listing
              with no title prints the derived label alone — never the same string twice. */}
          <div style={{ fontSize: "0.875rem", fontWeight: 600, color: "var(--color-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {offer.name ?? offer.label}
          </div>
          {offer.name && (
            <div style={{ fontSize: "0.75rem", color: MUTED, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", marginTop: "0.125rem" }}>
              {offer.label}
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: "0.375rem", marginTop: "0.3rem", flexWrap: "wrap" }}>
            <Tooltip content="Platform">
              <span style={CHIP}>{offer.platformName}</span>
            </Tooltip>
            <OfferStateChip state={offer.state} />
            <span style={{ fontSize: "0.75rem", color: MUTED }}>
              {offer.sets.length} set{offer.sets.length === 1 ? "" : "s"}
            </span>
            {alreadyHere > 0 && (
              <span style={{ fontSize: "0.75rem", color: MUTED, fontStyle: "italic" }}>
                {disabled
                  ? "— already listed here"
                  : `— ${alreadyHere} of ${totalCopies} already listed here, and left out`}
              </span>
            )}
            {/* The stamp × condition conflict (#513, narrowed by #732) — this listing already holds
                a set of exactly these stamps in exactly these conditions, through other copies,
                which is the entry a marketplace refuses a second of. A partial overlap says
                nothing: one stamp out of a listed series is its own entry. A warning, not a gate:
                the destination stays pickable and nothing is left out of the add. */}
            {colliding > 0 && (
              <Tooltip
                content={
                  "This listing already holds exactly these stamps in these conditions, through " +
                  "other copies — the same entry, offered twice."
                }
              >
                <span
                  style={{
                    ...CHIP,
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.25rem",
                    color: "var(--color-warning)",
                    borderColor: "var(--color-warning-border)",
                    background: "var(--color-warning-soft)",
                  }}
                >
                  <Icon name="warning" size="xs" /> same set + condition already here
                </span>
              </Tooltip>
            )}
          </div>
        </div>

        {/* New-set target for this offer */}
        <label
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.375rem",
            flexShrink: 0,
            fontSize: "0.8125rem",
            color: disabled ? MUTED : "var(--color-text-secondary)",
            cursor: disabled ? "default" : "pointer",
            whiteSpace: "nowrap",
          }}
        >
          <input
            type="radio"
            name="add-to-offer-target"
            checked={selectedKey === newKey}
            disabled={disabled}
            onChange={() => onSelect({ kind: "new", offerId: offer.offerId })}
          />
          <Icon name="add" size="sm" /> New set
        </label>
      </div>

      {open && hasSets && (
        <div style={{ borderTop: "1px solid var(--color-border)", background: "var(--color-bg-page)" }}>
          {visibleSets.map((s, i) => (
            <SetPickRow
              key={s.offerSetId}
              set={s}
              offerId={offer.offerId}
              offerDisabled={disabled}
              checked={selectedKey === `set:${s.offerSetId}`}
              isLast={i === visibleSets.length - 1}
              detailsShown={detailsOpen.has(s.offerSetId)}
              onToggleDetails={() => onToggleDetails(s.offerSetId)}
              onSelect={onSelect}
              ctx={ctx}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** One existing set inside an offer, as a selectable destination (append the copy → a series). */
function SetPickRow({
  set,
  offerId,
  offerDisabled,
  checked,
  isLast,
  detailsShown,
  onToggleDetails,
  onSelect,
  ctx,
}: {
  set: ComposeTargetSet;
  offerId: string;
  offerDisabled: boolean;
  checked: boolean;
  isLast: boolean;
  detailsShown: boolean;
  onToggleDetails: () => void;
  onSelect: (t: Target) => void;
  ctx: RowCtx;
}) {
  // Only the *offer* disables a set: an offer never lists a copy twice, so a set already holding
  // one of the picked copies can still take the others.
  const disabled = offerDisabled;
  // The set's copies, enriched only once the collector opens them (#867) — the picker no longer
  // arrives holding every copy in the collection's offers. Kept by React Query, so a set opened a
  // second time is instant. Rendered in the set's own copy order, which is what the list of ids
  // carries; a copy the read did not return is simply skipped, as it was before.
  const { data: fetched, isLoading: copiesLoading } = useComposeTargetSetCopies(
    ctx.collectionId,
    set.offerSetId,
    detailsShown
  );
  const byId = useMemo(() => new Map((fetched ?? []).map((c) => [c.id, c])), [fetched]);
  const detailCopies = useMemo(
    () => set.itemIds.map((id) => byId.get(id)).filter((c): c is ItemListItem => !!c),
    [set.itemIds, byId]
  );
  return (
    <div style={{ borderBottom: isLast && !detailsShown ? undefined : "1px solid var(--color-border)" }}>
      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.625rem",
          padding: "0.5rem 1rem 0.5rem 2.5rem",
          cursor: disabled ? "default" : "pointer",
          opacity: disabled ? 0.6 : 1,
        }}
      >
        <input
          type="radio"
          name="add-to-offer-target"
          checked={checked}
          disabled={disabled}
          onChange={() => onSelect({ kind: "set", offerId, offerSetId: set.offerSetId })}
          style={{ flexShrink: 0 }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--color-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {set.label}
          </div>
          <div style={{ marginTop: "0.2rem", display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <span style={{ fontSize: "0.75rem", color: MUTED }}>
              {set.itemIds.length} cop{set.itemIds.length === 1 ? "y" : "ies"}
            </span>
            {set.itemIds.length > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleDetails();
                }}
                style={{ background: "none", border: "none", padding: 0, cursor: "pointer", color: "var(--color-accent)", fontSize: "0.75rem", fontWeight: 600 }}
              >
                <>
                  <Icon name={detailsShown ? "collapse" : "expand"} size="xs" />{" "}
                  {detailsShown ? "Hide contents" : "Show contents"}
                </>
              </button>
            )}
            {set.containsItemIds.length > 0 && (
              <span style={{ fontSize: "0.75rem", color: MUTED, fontStyle: "italic" }}>
                {set.containsItemIds.length === 1
                  ? "— copy already here"
                  : `— ${set.containsItemIds.length} of them already here`}
              </span>
            )}
          </div>
        </div>
      </label>

      {/* Expandable contents: the exact copies in this set, as full inventory rows — fetched when
          the toggle is opened (#867). */}
      {detailsShown && copiesLoading && (
        <div
          style={{
            padding: "0.5rem 1rem 0.5rem 2.5rem",
            fontSize: "0.75rem",
            color: MUTED,
            background: "var(--color-bg-page)",
          }}
        >
          Loading copies…
        </div>
      )}
      {/* The toggle is drawn from the set's own copy count, so an empty result here is the read
          having failed rather than a set with nothing in it — say so instead of opening onto
          nothing. */}
      {detailsShown && !copiesLoading && detailCopies.length === 0 && (
        <div
          style={{
            padding: "0.5rem 1rem 0.5rem 2.5rem",
            fontSize: "0.75rem",
            color: MUTED,
            background: "var(--color-bg-page)",
          }}
        >
          Couldn&apos;t load this set&apos;s copies.
        </div>
      )}
      {detailsShown && !copiesLoading && detailCopies.length > 0 && (
        <div style={{ background: "var(--color-bg-page)", paddingLeft: "2.5rem" }}>
          {detailCopies.map((copy, i) => {
            const primaryVendorId = copy.areaId ? (ctx.primaryVendorByArea.get(copy.areaId) ?? null) : null;
            const vendorMap = ctx.vendorMapFor(copy.areaId, copy.issueId);
            return (
              <InventoryItemRow
                key={copy.id}
                collectionId={ctx.collectionId}
                item={copy}
                areas={ctx.areas}
                locations={ctx.locations}
                baseCurrency={ctx.baseCurrency}
                primaryVendorId={primaryVendorId}
                vendorMap={vendorMap}
                isLast={i === detailCopies.length - 1}
                readOnly
                showCostBasis
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

/** `amount` in `to`, converted from `from` at the collection's current rate; the amount itself when
 * the two currencies agree, and null when there is no amount or no rate. */
function useConvertedAmount(collectionId: string, amount: string, from: string, to: string): string | null {
  const same = from === to;
  const { data } = useQuery({
    queryKey: ["convert-price", collectionId, amount, from, to],
    queryFn: async () => {
      const { convertPriceAction } = await import("@/app/actions/exchange-rates");
      const result = await convertPriceAction(collectionId, amount, from, to);
      return result.status === "success" ? result.value : null;
    },
    enabled: !!amount && !same,
    staleTime: 60_000,
  });
  if (!amount) return null;
  return same ? amount : (data ?? null);
}
