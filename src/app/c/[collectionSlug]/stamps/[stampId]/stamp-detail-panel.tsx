"use client";

import { CatalogPriceMarkText } from "@/app/c/[collectionSlug]/shared/catalog-price-mark-text";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { StampIssueMembership, StampListItem } from "@/lib/stamps";
import type { StampRelatives } from "@/lib/shell/stamp-reads";
import type { IssueListItem } from "@/lib/issues";
import type { CollectionAreaData } from "@/lib/areas";
import { formatIssuedDate, moneyPrimaryText, moneySecondaryText } from "@/app/stamp-display";
import {
  DetailCard,
  DetailFullRow,
  DetailLayout,
  DetailColumn,
  DetailColumns,
  DETAIL_BUTTON,
  Field,
  FieldGrid,
} from "@/app/c/[collectionSlug]/shared/detail-page";
import { StampIdentity } from "@/app/c/[collectionSlug]/shared/stamp-identity";
import { stampPicture } from "@/app/c/[collectionSlug]/shared/colnect-photo-panel";
import { EntityNoChip } from "@/app/c/[collectionSlug]/shared/entity-no-chip";
import {
  STAMP_ATTRIBUTE_FIELDS,
  statedStampAttributes,
} from "@/lib/stamp-attribute-kinds";
import { formatStampSize } from "@/lib/stamp-size";
import { NO_ISSUE_FORMAT_LABEL } from "@/lib/stamp-issue-format-defaults";
import { tagColorTokens } from "@/lib/tag-colors";
import { CatalogPricesCard } from "@/app/c/[collectionSlug]/shared/catalog-prices-card";
import { CopyCountBadge, dispositionParts } from "@/app/c/[collectionSlug]/shared/copy-count-badge";
import { ROW_OPEN_STYLE, useRowOpen } from "@/app/c/[collectionSlug]/shared/row-open";
import { StalePriceIcon } from "@/app/c/[collectionSlug]/shared/stale-price-icon";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { buildAreaPath } from "@/app/c/[collectionSlug]/shared/area-helpers";
import { PhotoStrip } from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import type { PhotoSummary } from "@/lib/photos";
import { RelatedCopiesCard } from "@/app/c/[collectionSlug]/inventory/related-copies-card";
import { RelatedOffersCard } from "@/app/c/[collectionSlug]/offers/related-offers-card";
import { PRICE_MAIN, PRICE_CONVERTED } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { StampFormDialog } from "@/app/c/[collectionSlug]/shared/stamp-form-dialog";
import { useInvalidateStampsAndIssues } from "@/app/c/[collectionSlug]/shared/use-invalidate-stamps-and-issues";
import { Icon } from "@/app/icons";
import { TagChips } from "@/app/c/[collectionSlug]/shared/tag-chip";
import { GoalMark } from "@/app/c/[collectionSlug]/goals/goal-mark";
import { StampVariantsCard } from "./stamp-variants-card";
import { useUmbrellaPricesQuestion, withUmbrellaAnswer } from "@/app/c/[collectionSlug]/shared/umbrella-prices-question";
import { markedChecklistName } from "@/lib/checklist-kind";

// The stamp detail screen (#518). Everything the flat list row hints at, at full size — and the
// two relationships a row cannot draw at all: the variant tree around it (#54) and the copies
// held of it (#348). The tree is also **worked** here (#630) — see `stamp-variants-card.tsx` for
// why that is not the page becoming a second editor.
//
// **Edit** on the identity band (#751) is #673's rule applied to this record: it opens the very
// dialog the Issues list opens, so there is still exactly one editor per stamp and not one field on
// this page becomes typeable in place. It closes an odd gap the Variants card left — that card has
// edited every stamp *under* this one since #630, while the stamp the page is actually about could
// only be reached by going back to a list and finding its row again. It sits on the band rather
// than on the Details card, because it is about the stamp as a whole and a button per card would be
// several of them saying the same thing.

export function StampDetailPanel({
  collectionId,
  collectionSlug,
  baseCurrency,
  stamp,
  relatives,
  treeIssue,
  areas,
  copyPhotos,
}: {
  collectionId: string;
  collectionSlug: string;
  baseCurrency: string;
  stamp: StampListItem;
  relatives: StampRelatives;
  /** The photos of this stamp's copies (#1290), the first {@link STAMP_COPY_PHOTO_LIMIT} of `total`. */
  copyPhotos: { photos: PhotoSummary[]; total: number };
  /** The issue the Variants card writes against (#630) — {@link StampRelatives.treeIssueId}
   *  enriched as its list row, or null when this stamp belongs to no issue. */
  treeIssue: IssueListItem | null;
  areas: CollectionAreaData[];
}) {
  const maps = useAreaVendorMaps(areas, collectionId);
  const firstIssue = stamp.issues[0] ?? null;
  const vendorMap = maps.vendorMapFor(stamp.areaId, firstIssue?.issueId ?? null);
  const primaryVendorId = maps.primaryVendorByArea.get(stamp.areaId ?? "") ?? null;

  const areaPath = buildAreaPath(areas, stamp.areaId);
  const statedAttributes = statedStampAttributes(stamp.attributes);
  const statedSize = formatStampSize(stamp.size);
  const issuedDate = formatIssuedDate(stamp.issuedDay, stamp.issuedMonth, stamp.issuedYear);
  const price = stamp.mainCatalogPrice;

  // The edit dialog this screen opens (#751). Its catalog-number inputs are labelled through the
  // same resolution the band's chips use — the area's vendors as the stamp's first issue overrides
  // them (#377) — so the prefix on the form is the prefix the numbers will actually carry.
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [isPending, startTransition] = useTransition();
  const askUmbrella = useUmbrellaPricesQuestion();
  const areaVendors = [...vendorMap.values()];
  const { invalidateStampsAndIssues } = useInvalidateStampsAndIssues();
  function closeDialog() {
    if (isPending) return;
    setEditing(false);
    setError(undefined);
  }
  // The page is server-rendered, so a save is shown by re-reading it. The Stamps list's cached
  // pages go stale in the same breath: the collector arrived from one of its rows and **Back to
  // stamps** is the way out, so a row still reading the way it read before the edit is the one
  // thing this must not leave behind.
  function onSaved() {
    setEditing(false);
    setError(undefined);
    router.refresh();
    void invalidateStampsAndIssues(collectionId);
  }

  return (
    <>

      <DetailLayout>
        <DetailFullRow style={{ display: "flex", alignItems: "center", gap: "0.625rem", flexWrap: "wrap" }}>
          <EntityNoChip entity="stamp" no={stamp.stampNo} prefix="st" />
          <StampIdentity
            collectionId={collectionId}
            stamp={{ ...stamp, issueFormatId: stamp.issueFormat?.id ?? null }}
            vendorMap={vendorMap}
            primaryVendorId={primaryVendorId}
            picture={stampPicture(collectionId, stamp.photos)}
          />
          <CopyCountBadge
            collectionId={collectionId}
            copies={stamp.copies}
            variantCopies={stamp.variantCopies}
            possibleCopies={stamp.possibleCopies}
            size="medium"
          />
          {/* The collector's own labels (#152), on the line that says which stamp this is — the
              same chips the Stamps list draws, from the same source. */}
          <TagChips tags={stamp.tags} size="medium" />
          {/* Where the stamp stands in the collecting goals (#3128). */}
          <GoalMark collectionId={collectionId} stampId={stamp.id} />
          {!price && stamp.mainCatalogPriceMark && (
            <CatalogPriceMarkText mark={stamp.mainCatalogPriceMark} full />
          )}
          {price && (
            <span style={{ display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
              <span style={PRICE_MAIN}>{moneyPrimaryText(price)}</span>
              {moneySecondaryText(price) && (
                <span style={PRICE_CONVERTED}>{moneySecondaryText(price)}</span>
              )}
              {stamp.mainCatalogPriceStale && <StalePriceIcon />}
              {stamp.mainCatalogPriceDerived && (
                <Tooltip content="Derived from the single's price by a format multiplier, not read from a catalog">
                  <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>≈</span>
                </Tooltip>
              )}
            </span>
          )}
          {/* What this screen can start (#751), at the end of the line that says which stamp it is
              about — the Issues list's own dialog, over this stamp. */}
          <span style={{ marginLeft: "auto", display: "inline-flex", gap: "0.375rem" }}>
            <Tooltip content="Edit this stamp — name, issued date, catalog numbers, attributes, checklists and tags.">
              <button type="button" style={DETAIL_BUTTON} onClick={() => setEditing(true)}>
                <Icon name="edit" size="sm" /> Edit
              </button>
            </Tooltip>
          </span>
        </DetailFullRow>

        <DetailColumns>
          {/* Left: the stamp itself — what it is, where it belongs, what it looks like,
              what it is worth, and what hangs around it in the variant tree. */}
          <DetailColumn>
            <DetailCard title="Details">
              <FieldGrid>
                {stamp.aiFilledFields.includes("name") && stamp.name && (
                  <Field label="Design">
                    {stamp.name}
                    <AiFilledMark />
                  </Field>
                )}
                <Field label="Area">{areaPath}</Field>
                <Field label="Issued">{issuedDate}</Field>
                <Field label="Subtype">
                  {stamp.subtype ? stamp.subtype.name : stamp.parentId ? null : "Base stamp"}
                </Field>
                <Field label="Copies held">
                  {stamp.copies.total > 0 || stamp.variantCopies.total > 0 || stamp.possibleCopies > 0
                    ? [
                        stamp.copies.total > 0 ? `${stamp.copies.total} held` : null,
                        // Markers, not slices: they overlap, so they are listed after the total
                        // rather than presented as its parts.
                        ...dispositionParts(stamp.copies),
                        // The variants' copies (#528) are held of something else and are stated as
                        // their own figure, never folded into the number before them.
                        stamp.variantCopies.total > 0 ? `${stamp.variantCopies.total} in variants` : null,
                        // …and the copies that might be this stamp (#1651), apart from both.
                        stamp.possibleCopies > 0 ? `${stamp.possibleCopies} possibly` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : null}
                </Field>
              </FieldGrid>
            </DetailCard>

            {/* What the catalogue states about this stamp beyond its number (#736). Display only:
                the values are edited in the dialog that already owns the record, because a detail
                page reads and does not become a second editor. The card omits itself when the stamp
                states none — which is the normal case, and six em dashes on every stamp would push
                what the page does say further down the column (#536). Once it is here it lists all
                six, so what is *not* stated is visible too. */}
            <DetailCard
              title="Attributes"
              empty={
                statedAttributes.length === 0 && statedSize === null && stamp.issueFormat === null
              }
            >
              <FieldGrid min="9rem">
                {/* The form the stamp was issued in (#2439), first because it is catalogue identity.
                    None is an ordinary stamp, and reads as one rather than as a gap. */}
                <Field label="Issue format">
                  {stamp.issueFormat ? (
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
                      <span style={issueFormatChipStyle(stamp.issueFormat.color)}>
                        {stamp.issueFormat.abbreviation}
                      </span>
                      {stamp.issueFormat.name}
                    </span>
                  ) : (
                    <span style={{ color: "var(--color-text-muted)" }}>{NO_ISSUE_FORMAT_LABEL}</span>
                  )}
                </Field>
                {STAMP_ATTRIBUTE_FIELDS.map(({ key, label }) => (
                  <Field key={key} label={label}>
                    {stamp.attributes[key] && (
                      <>
                        {stamp.attributes[key]}
                        {/* Filled from an accepted AI catalogue-fill proposal (#3265) and not
                            edited since. */}
                        {stamp.aiFilledFields.includes(key) && <AiFilledMark />}
                      </>
                    )}
                  </Field>
                ))}
                {/* The size (#763) reads with the rest because it is the same kind of fact, but as
                    one figure rather than two fields: `21.5 × 25 mm` is how a catalogue prints it
                    and how a collector reads it back. Only what this stamp itself states — the
                    neighbour's figure a sizeless stamp borrows (`stamp-size.ts`) belongs to the
                    surfaces that cut hawids by it, not to a page reporting the record. */}
                <Field label="Size">
                  {/* With what it was measured with (#1443), where a profile was recorded; a blank
                      size stays blank so the field reads its em dash. */}
                  {statedSize && (
                    <>
                      {statedSize}
                      {stamp.sizeMeasuredWith && (
                        <span style={{ color: "var(--color-text-muted)" }}>
                          {" "}
                          — measured with {stamp.sizeMeasuredWith}
                        </span>
                      )}
                    </>
                  )}
                </Field>
              </FieldGrid>
            </DetailCard>


            <DetailCard
              title="Issues"
              count={stamp.issues.length}
              empty={stamp.issues.length === 0}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
                {stamp.issues.map((m) => (
                  <IssueMembershipRow
                    key={m.issueId}
                    membership={m}
                    collectionSlug={collectionSlug}
                  />
                ))}
              </div>
            </DetailCard>

            <DetailCard
              title="Photos"
              count={stamp.photos.length}
              empty={stamp.photos.length === 0}
            >
              <PhotoStrip
                collectionId={collectionId}
                photos={stamp.photos}
                size="7rem"
              />
            </DetailCard>

            {/* The pieces held of this stamp, pictured (#1290) — beside the catalogue's pictures of
                *a* specimen, so a copy's photo can be measured on the screen where the stamp's size
                is written. */}
            <DetailCard
              title="Copies' photos"
              count={copyPhotos.total}
              empty={copyPhotos.total === 0}
            >
              <PhotoStrip
                collectionId={collectionId}
                photos={copyPhotos.photos}
                size="7rem"
              />
              {copyPhotos.total > copyPhotos.photos.length && (
                <p style={{ margin: "0.375rem 0 0", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                  Showing the first {copyPhotos.photos.length} of {copyPhotos.total} — the rest are on
                  each copy&rsquo;s own page.
                </p>
              )}
            </DetailCard>

            <CatalogPricesCard target={{ kind: "stamp", collectionId, stampId: stamp.id }} />

            <StampVariantsCard
              collectionId={collectionId}
              collectionSlug={collectionSlug}
              stamp={stamp}
              relatives={relatives}
              treeIssue={treeIssue}
              maps={maps}
            />
          </DetailColumn>

          {/* Right: what the collection holds and does with it. */}
          <DetailColumn>
            {/* Every card here renders only when it has something on it (#536), so the column is
                what this stamp actually has, in order, and nothing else. */}
            <RelatedCopiesCard
              collectionId={collectionId}
              areas={areas}
              baseCurrency={baseCurrency}
              target={{ kind: "stamp", stampId: stamp.id }}
            />

            <RelatedOffersCard collectionId={collectionId} target={{ kind: "stamp", stampId: stamp.id }} />
          </DetailColumn>
        </DetailColumns>
      </DetailLayout>

      {/* The Issues list's own stamp dialog (#54), opened over this one stamp. Its memberships go in
          as they are — the dialog edits the first one's checklists, the same rule the Variants card
          and `toStampListItem` already follow. */}
      {editing && (
        <StampFormDialog
          mode="edit"
          stampId={stamp.id}
          collectionId={collectionId}
          stamp={{
            name: stamp.name,
            issuedDay: stamp.issuedDay,
            issuedMonth: stamp.issuedMonth,
            issuedYear: stamp.issuedYear,
            catalogNumbers: stamp.catalogNumbers,
            colnectId: stamp.colnectId,
            issues: stamp.issues.map((m) => ({
              issueId: m.issueId,
              checklists: m.checklists,
            })),
          }}
          areaVendors={areaVendors}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onSubmit={(fd) =>
            startTransition(async () => {
              const { updateStampWithCatalogAction } = await import("@/app/actions/stamps");
              const result = await askUmbrella((answer) =>
                updateStampWithCatalogAction(collectionId, stamp.id, withUmbrellaAnswer(fd, answer))
              );
              if (result.status === "success") onSaved();
              else if (result.status === "error") setError(result.message);
            })
          }
        />
      )}
    </>
  );
}

/**
 * Which of an issue's checklists claim this stamp (#531). Named when there is one — the ordinary
 * case, and the name is what the collector reads a set by — counted when there are several, and
 * *Optional* when there are none, which is the extra that belongs to the issue but to no set.
 */
function ChecklistMembershipChip({
  checklists,
}: {
  checklists: { id: string; name: string; kind?: string; on: boolean }[];
}) {
  const on = checklists.filter((c) => c.on);
  return (
    <Tooltip
      content={
        on.length > 0
          ? `Counted towards ${on.map((c) => markedChecklistName(c)).join(", ")}`
          : "An extra in this issue — on no checklist, so counted towards no set"
      }
    >
      <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
        {on.length === 0
          ? "Optional"
          : on.length === 1
            ? markedChecklistName(on[0])
            : `${on.length} checklists`}
      </span>
    </Tooltip>
  );
}

/** One issue the stamp is a member of, and which of its checklists count it. A click anywhere on
 *  it opens the issue's page, as a row does on every list (#1591). */
function IssueMembershipRow({
  membership,
  collectionSlug,
}: {
  membership: StampIssueMembership;
  collectionSlug: string;
}) {
  const [hovered, setHovered] = useState(false);
  const pageHref = `/c/${collectionSlug}/issues/${membership.issueId}`;
  const rowOpen = useRowOpen(pageHref);

  return (
    <div
      {...rowOpen}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        ...ROW_OPEN_STYLE,
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        background: hovered ? "var(--color-bg-row-hover)" : undefined,
        transition: "background 0.1s ease",
      }}
    >
      <Link
        href={pageHref}
        style={{ fontSize: "0.875rem", color: "var(--color-accent)", textDecoration: "none" }}
      >
        {[membership.issueYear, membership.issueName].filter(Boolean).join(", ") ||
          "(unnamed issue)"}
      </Link>
      <ChecklistMembershipChip checklists={membership.checklists} />
    </div>
  );
}

/** The issue format's abbreviation in the colour its settings row gives it (#2439, #728). */
function issueFormatChipStyle(color: string | null): React.CSSProperties {
  const tokens = tagColorTokens(color);
  return {
    fontSize: "0.75rem",
    fontWeight: 600,
    color: tokens.color,
    background: tokens.background,
    border: `1px solid ${tokens.border}`,
    borderRadius: "0.25rem",
    padding: "0.05rem 0.35rem",
  };
}

/** The mark beside a value an accepted AI catalogue-fill proposal wrote (#3265; ADR-0089 §12). */
function AiFilledMark() {
  return (
    <Tooltip content="Filled from the stamp's photo by AI, accepted by you. Editing the value makes it yours.">
      <span style={{ marginLeft: "0.375rem", color: "var(--color-tag-violet)", fontWeight: 600, fontSize: "0.75rem" }}>
        ✦ AI
      </span>
    </Tooltip>
  );
}
