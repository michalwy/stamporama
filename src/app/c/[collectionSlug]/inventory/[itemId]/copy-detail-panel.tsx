"use client";

import { StalePriceIcon } from "@/app/c/[collectionSlug]/shared/stale-price-icon";
import { CatalogPriceMarkText } from "@/app/c/[collectionSlug]/shared/catalog-price-mark-text";
import { CopyApiReviewChip } from "@/app/c/[collectionSlug]/shared/copy-api-review-chip";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { ItemListItem } from "@/lib/holdings/copy-list";
import type { ItemSaleRecord } from "@/lib/sales/sale-profit";
import type { CollectionAreaData } from "@/lib/areas";
import type { LocationData } from "@/lib/locations";
import { formatItemNo } from "@/lib/item-number";
import { deliveryStateLabel, deliveryStateToken } from "@/lib/delivery-state";
import { resolveCostBasis } from "@/lib/cost-basis";
import {
  COST_ESTIMATE_HINT,
  COST_ESTIMATE_STYLE,
  costPendingHint,
} from "@/app/c/[collectionSlug]/shared/cost-estimate-text";
import { disposalReasonLabel } from "@/lib/disposal";
import { saleStatusMeta } from "@/app/c/[collectionSlug]/sales/sale-status";
import {
  DetailCard,
  DetailFullRow,
  DetailLayout,
  DetailColumn,
  DetailColumns,
  DETAIL_BUTTON,
  Field,
  FieldGrid,
  FieldGroup,
  FieldGroups,
} from "@/app/c/[collectionSlug]/shared/detail-page";
import { StampCatalogChips, StampIdentity } from "@/app/c/[collectionSlug]/shared/stamp-identity";
import { copyPicture } from "@/app/c/[collectionSlug]/shared/colnect-photo-panel";
import { CatalogPricesCard } from "@/app/c/[collectionSlug]/shared/catalog-prices-card";
import { RelatedOffersCard } from "@/app/c/[collectionSlug]/offers/related-offers-card";
import { GoalMark } from "@/app/c/[collectionSlug]/goals/goal-mark";
import { CopyReplacementsCard } from "@/app/c/[collectionSlug]/inventory/replacements/copy-replacements-card";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { buildAreaPath } from "@/app/c/[collectionSlug]/shared/area-helpers";
import { buildLocationPath } from "@/app/c/[collectionSlug]/shared/location-helpers";
import { CopyPhotosCard } from "./copy-photos-card";
import { OtherCopiesCard, type OtherCopiesGroup } from "./other-copies-card";
import { CopyLocationHistoryCard } from "./copy-location-history-card";
import type { LocationMoveEntry } from "@/lib/location-moves";
import {
  useCollectionCertificateStatuses,
  useInvalidateInventory,
  useItemStamps,
} from "@/app/c/[collectionSlug]/inventory/use-inventory-query";
import { useCollectionConditions } from "@/app/c/[collectionSlug]/shared/use-display-condition";
import { InventoryItemFormDialog } from "@/app/c/[collectionSlug]/inventory/inventory-item-form-dialog";
import { IdentifyVariantDialog } from "@/app/c/[collectionSlug]/inventory/identify-variant-dialog";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  CertificateStatusChip,
  ConditionChip,
} from "@/app/c/[collectionSlug]/shared/dictionary-chip";
import { TagChips } from "@/app/c/[collectionSlug]/shared/tag-chip";
import { FaultChips } from "@/app/c/[collectionSlug]/shared/fault-chip";
import { FaultReductionMark } from "@/app/c/[collectionSlug]/shared/fault-reduction-mark";
import { faultReductionHint } from "@/lib/fault-reduction";
import { ValueModifierMark } from "@/app/c/[collectionSlug]/shared/value-modifier-mark";
import { valueModifierHint, valueModifierLabel } from "@/lib/value-modifier";
import type { CopyValuation } from "@/lib/valuation";
import { Icon } from "@/app/icons";
import { candidateSetLabel } from "@/lib/candidate-set-rules";
import { catalogLabel, type AreaVendorMaps } from "@/lib/area-vendor";
import { useToast } from "@/app/toast-provider";
import {
  CERTIFICATE_VERDICT_LABELS,
  hasCertificateDetails,
  type CopyCertificateDetails,
} from "@/lib/certificate-details";
import { useAiAvailable } from "@/app/c/[collectionSlug]/shared/use-ai-available";
import { CertificateReadDialog } from "./certificate-read-dialog";

// The copy detail screen (#517). Read-only by design: every field here is edited through the copy
// form dialog the list already opens, and a second editing surface for one record is two places to
// keep honest. What this page adds is *everything in one place* — the identity, the physical facts,
// the money, the photos, and the three relationships (purchase, offers, sale) that a list row can
// only hint at.
//
// The two acts a copy's own screen **starts** (#673) are the exception that proves it: **Edit** and
// **Identify variant** open the very dialogs the Copies list opens, so there is still exactly one
// editor per record and no field here becomes typeable in place. What they save is the trip back to
// the list to hunt down the row this page was opened from — the whole reason for the screen. They
// sit on the identity band rather than on the cards they would change, because they are about the
// copy as a whole and a per-card button would be four of them saying the same thing.
//
// Identify variant follows the row's own rule and shows only on an unknown-variant copy: elsewhere
// there is nothing to decide.

const ITEM_NO: React.CSSProperties = {
  fontSize: "0.8125rem",
  fontFamily: "monospace",
  fontVariantNumeric: "tabular-nums",
  padding: "0.125rem 0.4rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  background: "var(--color-bg-page)",
  color: "var(--color-text-muted)",
  whiteSpace: "nowrap",
};

/** {@link StateChip}'s shape untinted, for a chip that brings its own tint. */
const STATE_CHIP_BASE: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 600,
  padding: "0.125rem 0.5rem",
  borderRadius: "0.375rem",
  whiteSpace: "nowrap",
  borderWidth: 1,
  borderStyle: "solid",
  borderColor: "var(--color-border)",
};

function StateChip({ label, token }: { label: string; token?: string }) {
  return (
    <span
      style={{
        fontSize: "0.75rem",
        fontWeight: 600,
        padding: "0.125rem 0.5rem",
        borderRadius: "0.375rem",
        whiteSpace: "nowrap",
        border: `1px solid ${token ? `var(--color-${token}-border)` : "var(--color-border)"}`,
        color: token ? `var(--color-${token})` : "var(--color-text-secondary)",
        background: token ? `var(--color-${token}-soft)` : "var(--color-bg-page)",
      }}
    >
      {label}
    </span>
  );
}

export function CopyDetailPanel({
  collectionId,
  collectionSlug,
  baseCurrency,
  item,
  areas,
  locations,
  sale,
  otherCopies,
  locationMoves,
  photosReducedAt,
  certificate,
}: {
  collectionId: string;
  collectionSlug: string;
  baseCurrency: string;
  item: ItemListItem;
  areas: CollectionAreaData[];
  locations: LocationData[];
  sale: ItemSaleRecord | null;
  /** The Other copies card's groups (#2090, #2282): one per stamp the copy is of, each with its
   *  family. None for a copy that is no one stamp's. */
  otherCopies: OtherCopiesGroup[];
  /** Where the copy has been, newest first (#2277). */
  locationMoves: LocationMoveEntry[];
  /** When the copy's photos were reduced, it having left (#2547), or null. */
  photosReducedAt: string | null;
  /** The certificate's details (#3270): expert, number, date and verdict. */
  certificate: CopyCertificateDetails;
}) {
  const maps = useAreaVendorMaps(areas, collectionId);
  const vendorMap = maps.vendorMapFor(item.areaId, item.issueId);
  const primaryVendorId = maps.primaryVendorByArea.get(item.areaId ?? "") ?? null;

  // The two dialogs this screen opens (#673). The dictionaries the copy form needs are fetched
  // here rather than loaded on the server beside the copy: both are cached per collection and
  // shared with every other screen that opens the same dialog, and a page that is read far more
  // often than it is edited should not pay for them on the way in.
  const router = useRouter();
  const { data: conditions = [] } = useCollectionConditions(collectionId);
  const { data: certificateStatuses = [] } = useCollectionCertificateStatuses(collectionId);
  const [dialog, setDialog] = useState<"none" | "edit" | "identify" | "certificate">("none");
  // *Read certificate* (#3270) is offered once AI suggestions are on and a key is saved.
  const aiAvailable = useAiAvailable(collectionId);
  const [actionError, setActionError] = useState<string | undefined>();
  const [isPending, startTransition] = useTransition();
  const closeDialog = () => {
    if (isPending) return;
    setDialog("none");
    setActionError(undefined);
  };
  // The page is server-rendered, so a save is shown by re-reading it. The Copies list's own cached
  // pages are marked stale in the same breath — the collector arrived here from one of its rows and
  // **Back to copies** is the way out, so a row still reading the way it read before the edit is the
  // one thing this page must not leave behind.
  const { invalidateList: invalidateInventory } = useInvalidateInventory();
  const { toast } = useToast();
  // *Keep this one* (#3127), set and cleared in place.
  const [isKeeping, startKeeping] = useTransition();
  const toggleKeepThisOne = () =>
    startKeeping(async () => {
      const { setItemKeepThisOneAction } = await import("@/app/actions/collecting-goals");
      const result = await setItemKeepThisOneAction(collectionId, item.id, !item.keepThisOne);
      if (result.status === "error") {
        toast({ message: result.message, tone: "error" });
        return;
      }
      router.refresh();
      void invalidateInventory(collectionId);
    });
  const onSaved = () => {
    setDialog("none");
    setActionError(undefined);
    router.refresh();
    void invalidateInventory(collectionId);
  };
  // The collector's *Confirm* on what the agent API wrote on this copy (#2985) — the only door that
  // takes the marker off, the same one the purchase screen's row and the Copies list use.
  const confirmReview = () => {
    startTransition(async () => {
      const { confirmCopyApiReviewsAction } = await import("@/app/actions/purchases");
      const result = await confirmCopyApiReviewsAction(collectionId, { itemIds: [item.id] });
      if (result.status === "error") {
        toast({ message: result.message, tone: "error" });
        return;
      }
      toast({ message: `Copy ${formatItemNo(item.itemNo)} confirmed` });
      onSaved();
    });
  };

  // The stamps this piece carries (#746). Read here rather than on the server beside the copy for
  // the same reason the dictionaries are: it is the dialog's own query, so opening the editor from
  // this page costs nothing more, and a save re-reads both.
  const { data: itemStamps } = useItemStamps(collectionId, item.id);
  const carried = itemStamps?.entries ?? [];

  const areaPath = buildAreaPath(areas, item.areaId);
  const locationPath = item.locationId ? buildLocationPath(locations, item.locationId) : null;

  const value = item.value;

  return (
    <>

      <DetailLayout>
        <DetailFullRow style={{ display: "flex", alignItems: "center", gap: "0.625rem", flexWrap: "wrap" }}>
          <Tooltip content="Internal copy number — never changes, never reused">
            <span style={ITEM_NO}>{formatItemNo(item.itemNo)}</span>
          </Tooltip>
          <StampIdentity
            collectionId={collectionId}
            stamp={{
              name: item.stampName,
              catalogNumbers: item.catalogNumbers,
              colnectId: item.colnectId,
              subtype: item.subtype,
              // A several-stamp piece names each stamp on its own line below, each with its own chip.
              issueFormatId: item.multiStamp ? null : item.issueFormatId,
            }}
            vendorMap={vendorMap}
            primaryVendorId={primaryVendorId}
            href={`/c/${collectionSlug}/stamps/${item.stampId}`}
            picture={copyPicture(collectionId, item.photos)}
          />
          {item.candidates.length > 1 ? (
            // One of several stamps (#1651): named as the set, marked as still to settle.
            <Tooltip content="This copy is one of these stamps — which one has still to be settled. It is valued and offered at the cheapest.">
              <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
                <span style={{ fontWeight: 600 }}>
                  {candidateSetLabel(item.candidates.map((c) => candidateNumber(c, maps)))}
                </span>
                <StateChip label="Variant to settle" token="warning" />
              </span>
            </Tooltip>
          ) : item.unknownVariant && (
            <Tooltip content="Linked to a base stamp that has variants — which variant this copy is has not been decided">
              <span>
                <StateChip label="Variant unknown" token="warning" />
              </span>
            </Tooltip>
          )}
          {/* The collector's own labels on this copy (#1181), on the line that says which copy this
              is — the same chips the Copies list draws, from the same source. */}
          <TagChips tags={item.tags} size="row" />
          {/* What this screen can start (#673), at the end of the line that says which copy it is
              about. Both open the Copies list's own dialogs. */}
          <span style={{ marginLeft: "auto", display: "inline-flex", gap: "0.375rem" }}>
            {item.apiReview && (
              <Tooltip content="Confirm what the agent API wrote on this copy, once you have checked it. The To review chip goes.">
                <button type="button" style={DETAIL_BUTTON} disabled={isPending} onClick={confirmReview}>
                  <Icon name="check" size="sm" /> Confirm review
                </button>
              </Tooltip>
            )}
            {item.variantToSettle && (
              <Tooltip content="Say which variant this copy is — from the variants under its current stamp, or from the stamps it might be.">
                <button type="button" style={DETAIL_BUTTON} onClick={() => setDialog("identify")}>
                  <Icon name="variant" size="sm" /> Identify variant
                </button>
              </Tooltip>
            )}
            <Tooltip content="Edit this copy — condition, filing, disposition, notes, tags and photos.">
              <button type="button" style={DETAIL_BUTTON} onClick={() => setDialog("edit")}>
                <Icon name="edit" size="sm" /> Edit
              </button>
            </Tooltip>
          </span>
        </DetailFullRow>

        <DetailFullRow style={{ display: "flex", gap: "0.375rem", flexWrap: "wrap" }}>
          {/* Several catalogue positions on one indivisible piece (#745, ADR-0044 §3). Stated on the
              copy's own screen because it is what takes the piece out of every copy count and checklist
              for the stamps above — a fact the collector has to be able to see where they
              are reading the copy, not only infer from a number that failed to move. */}
          {itemStamps?.multiStamp && (
            <Tooltip content="This piece carries more than one stamp, so it is a copy of none of them: it counts towards no stamp. It is still an ordinary copy for offers, sales, trades and storage.">
              <span>
                <StateChip label="Several stamps" token="accent" />
              </span>
            </Tooltip>
          )}
          {/* Added to a purchase lot or corrected there (#2551), or edited or filed (#2985), through the
              agent API and not yet confirmed — the purchase screen's and the Copies list's row chip,
              from the same columns. */}
          <CopyApiReviewChip mark={item.apiReview} chipStyle={STATE_CHIP_BASE} />
          {item.inCollection && <StateChip label="In collection" token="disposition-collection" />}
          {/* *Keep this one* (#3127; ADR-0087 §9): shown where it is set, and set or cleared here
              for a copy in the collection — the collecting goals then never propose replacing it
              and never list it under *To certify*. */}
          {(item.inCollection || item.keepThisOne) && !item.sold && !item.disposedAt && (
            <Tooltip
              content={
                item.keepThisOne
                  ? "Keep this one: your goals never propose replacing this copy or list it under To certify. Click to clear."
                  : "Mark keep this one: your goals will never propose replacing this copy or list it under To certify."
              }
            >
              <button
                type="button"
                aria-pressed={item.keepThisOne}
                disabled={isKeeping}
                onClick={toggleKeepThisOne}
                style={{
                  ...STATE_CHIP_BASE,
                  cursor: "pointer",
                  font: "inherit",
                  fontSize: STATE_CHIP_BASE.fontSize,
                  ...(item.keepThisOne
                    ? {
                        color: "var(--color-accent)",
                        background: "var(--color-accent-soft)",
                        borderColor: "var(--color-accent-border)",
                      }
                    : {
                        color: "var(--color-text-muted)",
                        background: "transparent",
                        borderColor: "var(--color-border)",
                        borderStyle: "dashed",
                      }),
                }}
              >
                {item.keepThisOne ? "Keep this one ✓" : "Keep this one"}
              </button>
            </Tooltip>
          )}
          {/* Where its stamp stands in the collecting goals, ringed when this copy is the one a
              goal reads (#3128). */}
          <GoalMark collectionId={collectionId} stampId={item.stampId} itemId={item.id} formatId={item.formatId} />
          {item.forSale && <StateChip label="For sale" token="disposition-sale" />}
          {item.forTrade && <StateChip label="For trade" token="disposition-trade" />}
          <StateChip
            label={deliveryStateLabel(item.deliveryState)}
            token={deliveryStateToken(item.deliveryState)}
          />
          {item.sold && <StateChip label="Sold" token="success" />}
          {item.disposedAt && (
            <StateChip
              label={`Disposed — ${disposalReasonLabel(item.disposalReason ?? "other")}`}
              token="error"
            />
          )}
          {/* Promised in an agreed trade (#639) — the same fact the Copies list chips, from the same
              source, because a flag shown on a list is shown on the thing's own screen too. Here it
              is a link: the collector reading a copy's page and finding it committed wants the trade,
              and the number alone would leave them to go and search for it. */}
          {item.promisedTo && (
            <Tooltip
              content={`Promised to ${item.promisedTo.partnerName} in an agreed trade. It cannot go live on a marketplace while that stands.`}
            >
              <Link
                href={`/c/${collectionSlug}/trades/${item.promisedTo.tradeId}`}
                style={{ textDecoration: "none" }}
              >
                <StateChip label={`Promised — trade #${item.promisedTo.tradeNo}`} token="accent" />
              </Link>
            </Tooltip>
          )}
          {/* Gone to a partner (#644). The same source and the same link as the promise above, one
              stage further on: this copy is not in the collection any more, and the page it left
              through is the one that says what it was exchanged for. */}
          {item.tradedAway && (
            <Tooltip
              content={`Traded to ${item.tradedAway.partnerName} in a closed trade. It left the collection with no sale and no proceeds — what it cost was carried over into what came back.`}
            >
              <Link
                href={`/c/${collectionSlug}/trades/${item.tradedAway.tradeId}`}
                style={{ textDecoration: "none" }}
              >
                <StateChip label={`Traded away — trade #${item.tradedAway.tradeNo}`} token="success" />
              </Link>
            </Tooltip>
          )}
        </DetailFullRow>

        <DetailColumns>
          {/* Left: the copy itself — its facts, what was written about it, what it looks
              like, what its stamp is worth. */}
          <DetailColumn>
            {/* The copy's facts in four titled groups, general to specific (#2434): first where it
                sits in the catalogue, then what state it is in, what it is worth, and where it is
                kept. One ungrouped grid put Condition beside Value reduction and Ref beside Catalog
                value, and finding one fact meant reading the whole card. */}
            <DetailCard title="Details">
              <FieldGroups>
                <FieldGroup title="Catalogue">
                  <Field label="Area">{areaPath}</Field>
                  <Field label="Issue">
                    {item.issueId ? (
                      <Link
                        href={`/c/${collectionSlug}/issues/${item.issueId}`}
                        style={{ color: "var(--color-accent)", textDecoration: "none" }}
                      >
                        {[item.issueYear, item.issueName].filter(Boolean).join(", ") || "(unnamed issue)"}
                      </Link>
                    ) : null}
                  </Field>
                  {/* The stamp and its numbers repeat the identity band on purpose: the group is
                      where the copy is placed in the catalogue, and it reads whole without the band.
                      A piece carrying several stamps is a copy of none of them — the Stamps card
                      below lists them, so the group stops at its area and issue. */}
                  {!item.multiStamp && (
                    <Field label="Stamp">
                      <Link
                        href={`/c/${collectionSlug}/stamps/${item.stampId}`}
                        style={{
                          textDecoration: "none",
                          color: item.stampName ? "var(--color-accent)" : "var(--color-text-muted)",
                          fontStyle: item.stampName ? undefined : "italic",
                        }}
                      >
                        {item.stampName ?? "(unnamed)"}
                      </Link>
                    </Field>
                  )}
                  {!item.multiStamp && (
                    <Field label="Catalog numbers">
                      {item.catalogNumbers.length > 0 ? (
                        <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "0.3rem" }}>
                          <StampCatalogChips
                            catalogNumbers={item.catalogNumbers}
                            vendorMap={vendorMap}
                            primaryVendorId={primaryVendorId}
                          />
                        </span>
                      ) : null}
                    </Field>
                  )}
                </FieldGroup>

                <FieldGroup title="State">
                  {/* Coloured exactly as the copies list colours it (#728) — a chip a collector
                      learned to recognise on the list has to be the same chip on the copy's own
                      screen, or the colour is a list convention rather than the entry's own. */}
                  {/* A piece has no condition (#2383): its state is its franking and its faults. */}
                  {item.conditionId && (
                    <Field label="Condition">
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}>
                        <ConditionChip
                          collectionId={collectionId}
                          conditionId={item.conditionId}
                          label={item.conditionAbbreviation}
                          tooltip={item.conditionName}
                        />
                        {item.conditionName}
                      </span>
                    </Field>
                  )}
                  <Field label="Certificate">
                    {item.certificateStatusName || aiAvailable ? (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", flexWrap: "wrap" }}>
                        {item.certificateStatusName ? (
                          <CertificateStatusChip
                            collectionId={collectionId}
                            certificateStatusId={item.certificateStatusId}
                            label={item.certificateStatusName}
                          />
                        ) : (
                          <span style={{ color: "var(--color-text-muted)" }}>—</span>
                        )}
                        {/* The AI reads a photo or PDF of the certificate into a proposal (#3270). */}
                        {aiAvailable && (
                          <button
                            type="button"
                            onClick={() => setDialog("certificate")}
                            style={{ ...DETAIL_BUTTON, fontSize: "0.75rem", padding: "0.1rem 0.5rem" }}
                          >
                            ✦ Read certificate
                          </button>
                        )}
                      </span>
                    ) : null}
                  </Field>
                  {/* The certificate's details (#3270), shown once any is set; edited in the copy
                      dialog or accepted from *Read certificate*. */}
                  {hasCertificateDetails(certificate) && (
                    <>
                      <Field label="Expert">{certificate.expert}</Field>
                      <Field label="Certificate no.">{certificate.number}</Field>
                      <Field label="Certificate date">{certificate.date}</Field>
                      <Field label="Verdict">
                        {certificate.verdict ? CERTIFICATE_VERDICT_LABELS[certificate.verdict] : null}
                      </Field>
                    </>
                  )}
                  <Field label="Format">{item.formatName ?? "Single"}</Field>
                  {/* What is wrong with the piece (#1557) — the chips the Copies row draws, from the
                      same source. Edited in the copy dialog. */}
                  <Field label="Faults">
                    {item.faults.length > 0 ? (
                      <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "0.3rem" }}>
                        <FaultChips faults={item.faults} size="medium" />
                      </span>
                    ) : null}
                  </Field>
                </FieldGroup>

                <FieldGroup title="Value">
                  {/* A piece's figure is computed by its valuation method (#2359), not read off one
                      catalogue cell, and the label must not say otherwise. */}
                  <Field label={value.piece ? "Computed value" : "Catalog value"}>
                    {value.unpriced ? (
                      value.mark ? (
                        <CatalogPriceMarkText mark={value.mark} full rolledUp={value.uncertain} />
                      ) : null
                    ) : value.faultReduction || value.valueModifier ? (
                      // Adjusted by the copy's value modifier (#2357) and lowered for its faults
                      // (#1560): the Copies row's marks, and the figures before each in the hover,
                      // from the same valuation.
                      <Tooltip
                        content={[
                          value.valueModifier
                            ? valueModifierHint(
                                value.valueModifier.fullAmount,
                                value.currency,
                                value.valueModifier
                              )
                            : null,
                          value.faultReduction
                            ? `Full ${faultReductionHint(
                                value.faultReduction.fullAmount,
                                value.currency,
                                value.faultReduction.percent
                              )}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" — ")}
                      >
                        <span style={{ display: "inline-flex", alignItems: "baseline", gap: "0.35rem" }}>
                          {copyValueText(value, baseCurrency)}
                          {value.valueModifier && (
                            <ValueModifierMark modifier={value.valueModifier} currency={value.currency} />
                          )}
                          {value.faultReduction && (
                            <FaultReductionMark percent={value.faultReduction.percent} />
                          )}
                        </span>
                      </Tooltip>
                    ) : (
                      copyValueText(value, baseCurrency)
                    )}
                    {/* Read from an older catalogue edition (#3070). */}
                    {value.olderEdition && (
                      <>
                        {" "}
                        <StalePriceIcon />
                      </>
                    )}
                  </Field>
                  {/* What the faults take off the copy's value (#1560). */}
                  <Field label="Value reduction">
                    {item.faultReductionPercent !== null ? `${item.faultReductionPercent} %` : null}
                  </Field>
                  {/* The catalogue exception on this piece (#2357): the modifier with its note, and
                      the catalogue figure it adjusts — the result is the Catalog value beside it. */}
                  <Field label="Value modifier">
                    {item.valueModifier
                      ? [
                          valueModifierLabel(
                            item.valueModifier,
                            value.valueModifier ? value.currency : null
                          ),
                          item.valueModifier.note,
                          value.valueModifier
                            ? `catalogue ${value.valueModifier.fullAmount} ${value.currency}`
                            : "no catalogue value to adjust",
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : null}
                  </Field>
                  <Field label="Cost basis">
                    {item.costBasis ? (
                      `${item.costBasis} ${baseCurrency}`
                    ) : resolveCostBasis(item).state === "pending" ? (
                      <PendingCost item={item} baseCurrency={baseCurrency} />
                    ) : item.lotId ? (
                      <MissingFigure label="Pending" reason={costPendingHint(null)} />
                    ) : null}
                  </Field>
                </FieldGroup>

                <FieldGroup title="Storage">
                  <Field label="Location">{locationPath}</Field>
                  <Field label="Ref">{item.locationRef}</Field>
                  <Field label="Delivery">{deliveryStateLabel(item.deliveryState)}</Field>
                  <Field label="Added">{new Date(item.createdAt).toLocaleDateString()}</Field>
                  {item.disposedAt && (
                    <Field label="Disposed">
                      {new Date(item.disposedAt).toLocaleDateString()}
                      {item.disposalNote ? ` — ${item.disposalNote}` : ""}
                    </Field>
                  )}
                </FieldGroup>
              </FieldGroups>
            </DetailCard>

            {/* Beside the location it answers for: where the copy was before (#2277). */}
            <CopyLocationHistoryCard collectionSlug={collectionSlug} moves={locationMoves} />

            {/* Every stamp on the piece, in the collector's own order — which is the order they
                sit on it, and the order `{catalog}` enumerates them in (ADR-0044 §8). Drawn only for
                a carrier: on an ordinary copy the identity band above already says which stamp it is,
                and a card repeating it would be a second answer to one question. Read-only, like
                everything else here — the copy dialog is the editor.

                Drawn on the same test as the chip, never on the number of rows: a piece bearing one
                stamp **twice** is a carrier with a single entry, and a chip saying *Several stamps*
                over no card at all would be the one place this screen could not explain itself. */}
            {itemStamps?.multiStamp && (
              <DetailCard title="Stamps on this piece" count={carried.length}>
                <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                  {carried.map((entry) => (
                    <div
                      key={entry.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.5rem",
                        flexWrap: "wrap",
                      }}
                    >
                      <StampIdentity
                        collectionId={collectionId}
                        stamp={{
                          name: entry.stampName,
                          catalogNumbers: entry.catalogNumbers,
                          colnectId: entry.colnectId,
                          subtype: entry.subtype,
                          issueFormatId: entry.issueFormatId,
                        }}
                        vendorMap={maps.vendorMapFor(entry.areaId, entry.issueId)}
                        primaryVendorId={maps.primaryVendorByArea.get(entry.areaId ?? "") ?? null}
                        size="small"
                        href={`/c/${collectionSlug}/stamps/${entry.stampId}`}
                        picture={copyPicture(collectionId, item.photos)}
                      />
                      {/* The component's own format — a block of four *on* this piece — and how many
                          of it there are. Both stay quiet at their defaults: a single, once. */}
                      {entry.formatName && (
                        <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                          {entry.formatName}
                        </span>
                      )}
                      {entry.quantity > 1 && (
                        <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                          ×{entry.quantity}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </DetailCard>
            )}

            <DetailCard title="Notes" empty={!item.notes}>
              <div style={{ fontSize: "0.875rem", whiteSpace: "pre-wrap" }}>{item.notes}</div>
            </DetailCard>

            <CopyPhotosCard collectionId={collectionId} itemId={item.id} photos={item.photos} reducedAt={photosReducedAt} />

            <CatalogPricesCard target={{ kind: "stamp", collectionId, stampId: item.stampId }} />
          </DetailColumn>

          {/* Right: the copies beside it, then its trade history, in the order it happens — bought,
              sold, listed. */}
          <DetailColumn>
            {/* The other copies of its stamp's family (#2090, #2282): reading a copy is when it is
                weighed against the rest — the better keeper, or the duplicate to sell. A cover or fragment gets a group per stamp on it;
                a copy possibly in several variant trees, none. */}
            {otherCopies.length > 0 && (
              <OtherCopiesCard
                collectionId={collectionId}
                areas={areas}
                baseCurrency={baseCurrency}
                itemId={item.id}
                groups={otherCopies}
              />
            )}

            {/* The copy's replacement pairs (#1936): what it replaces or is replaced by, and where
                each pair stands. Omitted for a copy in none. */}
            <CopyReplacementsCard
              collectionId={collectionId}
              collectionSlug={collectionSlug}
              itemId={item.id}
            />

            <DetailCard title="Purchase" empty={!item.purchase}>
              {item.purchase && (
                <Link
                  href={`/c/${collectionSlug}/purchases/${item.purchase.id}`}
                  style={{ ...DETAIL_BUTTON, color: "var(--color-accent)" }}
                >
                  <Icon name="receipt" size="sm" /> {item.purchase.label}
                </Link>
              )}
            </DetailCard>

            <DetailCard title="Sale" empty={!sale}>
              {sale && (
                <FieldGrid>
                  <Field label="Sale">
                    <Link
                      href={`/c/${collectionSlug}/sales/${sale.saleId}`}
                      style={{ color: "var(--color-accent)", textDecoration: "none" }}
                    >
                      #{sale.saleNo}
                    </Link>
                  </Field>
                  <Field label="Sold on">{new Date(sale.soldAt).toLocaleDateString()}</Field>
                  <Field label="Status">{saleStatusMeta(sale.status).label}</Field>
                  <Field label="Platform">{sale.platformName}</Field>
                  <Field label="Buyer">{sale.buyerName}</Field>
                  <Field label={sale.lineItemCount > 1 ? `Line price (${sale.lineItemCount} copies)` : "Line price"}>
                    {sale.linePrice} {sale.currency}
                  </Field>
                  {/* What this piece earned (#168). A copy sold in a set takes the share the sale splits
                      the set's net into; each figure that cannot be had says why rather than "0". */}
                  <Field label={sale.lineItemCount > 1 ? "Share of net proceeds" : "Net proceeds"}>
                    {sale.profit.share != null ? (
                      `${sale.profit.share} ${sale.baseCurrency}`
                    ) : (
                      <MissingFigure
                        label={sale.profit.shareGap === "no-rate" ? "No exchange rate" : "Cannot be split"}
                        reason={
                          sale.profit.shareGap === "no-rate"
                            ? `No exchange rate to ${sale.baseCurrency} is known for this sale or its shipping`
                            : "A copy sold in this set has no catalogue price, so the set's net cannot be split between its copies"
                        }
                      />
                    )}
                  </Field>
                  <Field label="Cost basis">
                    {sale.profit.cost.state === "known" ? (
                      `${sale.profit.cost.amount} ${sale.baseCurrency}`
                    ) : sale.profit.cost.state === "pending" ? (
                      // The same copy, so the same estimate (#1696) — beside a profit that stays
                      // unworked until the lot closes, since an estimate is not a cost basis.
                      <PendingCost item={item} baseCurrency={sale.baseCurrency} />
                    ) : sale.profit.cost.reason === "no_opening_value" ? (
                      <MissingFigure
                        label="No opening value"
                        reason="This copy came in on an opening balance whose lot has no opening value, so no profit can be worked out on its sale"
                      />
                    ) : (
                      <MissingFigure
                        label="None recorded"
                        reason="This copy carries no cost basis — it was added by hand or came through no purchase lot"
                      />
                    )}
                  </Field>
                  <Field label="Profit / loss">
                    {sale.profit.profit != null ? (
                      <span
                        style={{
                          fontVariantNumeric: "tabular-nums",
                          color:
                            Number(sale.profit.profit) > 0
                              ? "var(--color-success)"
                              : Number(sale.profit.profit) < 0
                                ? "var(--color-error)"
                                : undefined,
                        }}
                      >
                        {Number(sale.profit.profit) < 0
                          ? `−${Math.abs(Number(sale.profit.profit)).toFixed(2)}`
                          : `+${Number(sale.profit.profit).toFixed(2)}`}{" "}
                        {sale.baseCurrency}
                      </span>
                    ) : (
                      <MissingFigure
                        label="Cannot be computed"
                        reason={
                          sale.profit.share == null
                            ? "The copy's share of the net is not known"
                            : "The copy's cost basis is not known"
                        }
                      />
                    )}
                  </Field>
                  <Field label="Through offer">{sale.offerNo != null ? `#${sale.offerNo}` : null}</Field>
                  <Field label="Packed">{sale.packed ? "Yes" : "Not yet"}</Field>
                </FieldGrid>
              )}
            </DetailCard>

            <RelatedOffersCard collectionId={collectionId} target={{ kind: "item", itemId: item.id }} />
          </DetailColumn>
        </DetailColumns>
      </DetailLayout>

      {/* The Copies list's own dialogs (#99, #100), opened over this one copy. */}
      {dialog === "edit" && (
        <InventoryItemFormDialog
          mode="edit"
          collectionId={collectionId}
          areas={areas}
          locations={locations}
          conditions={conditions}
          certificateStatuses={certificateStatuses}
          item={item}
          certificateDetails={certificate}
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onSubmit={(fd) => {
            setActionError(undefined);
            startTransition(async () => {
              const { updateItemAction } = await import("@/app/actions/items");
              const result = await updateItemAction(collectionId, item.id, fd);
              if (result.status === "success") onSaved();
              else if (result.status === "error") setActionError(result.message);
            });
          }}
        />
      )}

      {dialog === "certificate" && (
        <CertificateReadDialog
          collectionId={collectionId}
          itemId={item.id}
          statuses={certificateStatuses}
          current={{ statusId: item.certificateStatusId, details: certificate }}
          onClose={closeDialog}
          onSaved={onSaved}
        />
      )}

      {dialog === "identify" && (
        <IdentifyVariantDialog
          collectionId={collectionId}
          areas={areas}
          item={item}
          isPending={isPending}
          error={actionError}
          onClose={closeDialog}
          onSubmit={(fd) => {
            setActionError(undefined);
            startTransition(async () => {
              const { resolveItemVariantAction } = await import("@/app/actions/items");
              const result = await resolveItemVariantAction(collectionId, item.id, fd);
              if (result.status === "success") onSaved();
              else if (result.status === "error") setActionError(result.message);
            });
          }}
        />
      )}
    </>
  );
}

/** A money figure that does not exist, named with why (#168) — muted, never a zero. */
/** A cost basis still pending on an open lot (#1696): the copy's estimated share of the lot, marked as
 *  an estimate, as its purchase order shows it — or *Pending* with the reason there is none. */
function PendingCost({ item, baseCurrency }: { item: ItemListItem; baseCurrency: string }) {
  if (item.costEstimate == null) {
    return <MissingFigure label="Pending" reason={costPendingHint(item.costEstimateGap)} />;
  }
  return (
    <Tooltip content={COST_ESTIMATE_HINT}>
      <span style={COST_ESTIMATE_STYLE}>
        ~{item.costEstimate} {baseCurrency}
      </span>
    </Tooltip>
  );
}

function MissingFigure({ label, reason }: { label: string; reason: string }) {
  return (
    <Tooltip content={reason}>
      <span style={{ color: "var(--color-text-muted)" }}>{label}</span>
    </Tooltip>
  );
}

/** A copy's figure as the page prints it: in its own currency, the base beside it when converted. */
function copyValueText(value: CopyValuation, baseCurrency: string): string {
  return `${value.amount} ${value.currency}${
    value.baseAmountDisplay && value.currency !== baseCurrency
      ? ` ≈ ${value.baseAmountDisplay} ${baseCurrency}`
      : ""
  }${value.uncertain ? " (estimate)" : ""}`;
}

/** One candidate's leading number, prefixed as its own area and issue prefix it (#1651). */
function candidateNumber(c: ItemListItem["candidates"][number], maps: AreaVendorMaps): string {
  return catalogLabel(
    { areaId: c.areaId, issueId: c.issueId, catalogNumbers: c.catalogNumbers, name: c.stampName },
    maps
  );
}
