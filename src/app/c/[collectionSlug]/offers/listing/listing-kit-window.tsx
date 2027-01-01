"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useState } from "react";
import { DialogShell } from "@/app/dialog-shell";
import Link from "next/link";
import { CopyButton } from "@/app/c/[collectionSlug]/shared/copy-button";
import { RenderedDescription } from "@/app/c/[collectionSlug]/shared/rendered-description";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { TextLengthCounter } from "@/app/c/[collectionSlug]/shared/text-length-counter";
import {
  PhotoLightbox,
  ThumbPreview,
  THUMB_OBJECT_FIT,
} from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import { formatBytes } from "@/lib/format-bytes";
import { normalizeDescriptionFormat } from "@/lib/description-format";
import type { ListingCardBlocker } from "@/lib/offer-photo-readiness";
import type { OfferPhotoImage } from "@/lib/offer-photo-generation";
import { PLAN_IMAGE_SIDE_LABELS } from "@/lib/offer-photo-plan";
import { useOfferDetail, useOfferPhotoPlan, useInvalidateOffers } from "../use-offers-query";
import { useVariantPriceGrid } from "@/app/c/[collectionSlug]/shared/use-variant-price-grid";
import { Icon } from "@/app/icons";
import { ESTIMATE_EXPLANATION_WIDTH, EstimateExplanation } from "../estimate-explanation";

// A Ready offer's posting kit (#322), in a window since #2811 merged Bulk listing into the Listing
// screen: everything that has to reach the platform's own form — the title, the asking price, the
// description in the format the platform reads (#319), the private note, and the generated images
// (#311) as numbered downloads plus the whole upload set as one ZIP (#314) — each with its Copy.
//
// Loaded when the window opens, through the offer-detail and photo-plan reads the offer's own screen
// uses: a list of forty Ready offers should not fetch forty descriptions and forty photo plans to draw
// forty rows. The **listing preconditions** (#406) head it, as the detail's `listingBlockers` — the
// same evaluation the listing-kit endpoint refuses on (#405) — each naming where it is fixed.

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

const SMALL_BTN: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  padding: "0.1875rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border-strong)",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-elevated)",
  cursor: "pointer",
  whiteSpace: "nowrap",
  textDecoration: "none",
};

const FIELD_LABEL: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.03em",
  color: "var(--color-text-muted)",
};

const BODY: React.CSSProperties = {
  fontSize: "0.8125rem",
  lineHeight: 1.5,
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  margin: 0,
};

function photoUrl(collectionId: string, photoId: string, variant: "thumb" | "full"): string {
  return `/api/collections/${collectionId}/photos/${photoId}/${variant}`;
}

/** The bytes asked for as a file, named by the server (#324) — the `download` attribute alone loses
 * against a storage backend that redirects to another origin. */
function photoDownloadUrl(collectionId: string, photoId: string, fileName: string): string {
  return `${photoUrl(collectionId, photoId, "full")}?download=${encodeURIComponent(fileName)}`;
}

/** What the image is, in one line — the same wording the offer's Photos card uses. */
function imageTitle(image: OfferPhotoImage): string {
  const side =
    image.side && image.side in PLAN_IMAGE_SIDE_LABELS
      ? PLAN_IMAGE_SIDE_LABELS[image.side as keyof typeof PLAN_IMAGE_SIDE_LABELS]
      : null;
  const what = image.copyLabels.length > 0 ? image.copyLabels.join(" + ") : image.setLabels.join(", ");
  return [image.fileName.replace(/\.[^.]+$/, ""), side, what || "Attachment"]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The posting kit of one Ready offer in a window (#2811): what used to unfold under a Bulk listing
 * card, opened from a Listing row's **Kit…**. Loaded when opened, through the offer-detail and
 * photo-plan reads the offer's own screen uses.
 */
export function ListingKitWindow({
  collectionId,
  collectionSlug,
  offerId,
  title,
  onClose,
}: {
  collectionId: string;
  collectionSlug: string;
  offerId: string;
  /** The window's heading — the offer's number and title. */
  title: string;
  onClose: () => void;
}) {
  return (
    <DialogShell title={title} onClose={onClose} maxWidth="56rem">
      <div style={{ overflowY: "auto", minHeight: 0, flex: 1 }}>
        <PostingKit collectionId={collectionId} collectionSlug={collectionSlug} offerId={offerId} />
      </div>
    </DialogShell>
  );
}

/** Everything that has to be carried into the platform's listing form, loaded on expand. */
function PostingKit({
  collectionId,
  collectionSlug,
  offerId,
}: {
  collectionId: string;
  collectionSlug: string;
  offerId: string;
}) {
  const { data: offer, isLoading, isError, refetch } = useOfferDetail(collectionId, offerId);
  const { data: plan, isLoading: planLoading, isError: planFailed, refetch: refetchPlan } = useOfferPhotoPlan(collectionId, offerId);
  const [lightbox, setLightbox] = useState<number | null>(null);

  if (isLoading) return <Note>Loading the listing…</Note>;
  if (isError || !offer) {
    return (
      <LoadFailed onRetry={() => void refetch()} style={{ padding: "0.75rem" }}>
        The offer could not be loaded.
      </LoadFailed>
    );
  }

  const format = normalizeDescriptionFormat(offer.descriptionFormat);
  const images = plan?.images ?? [];
  // The upload set: what the ZIP holds and what the platform is meant to receive (#313). The rest is
  // still shown — held back or over the limit — because leaving it out silently would read as though
  // it had never been generated.
  const uploadable = images.filter((i) => i.publish && !i.overLimit);

  return (
    <div
      style={{
        borderTop: "1px solid var(--color-border)",
        padding: "0.75rem",
        display: "flex",
        flexDirection: "column",
        gap: "0.75rem",
        background: "var(--color-bg-page)",
      }}
    >
      <ListingBlockers blockers={offer.listingBlockers} collectionId={collectionId} inset />

      {/* The platform's cap on the title (#610), read live like the two below it. On Delcampe this
          is the figure the Easy Uploader export refuses over, so the batch it refuses is the batch
          this counter has been reporting on all along. */}
      <Field label="Title" copyValue={offer.name} limit={offer.platformTextLimits.maxTitleLength}>
        <p style={{ ...BODY, color: offer.name ? "var(--color-text-primary)" : "var(--color-text-muted)" }}>
          {offer.name ?? "No title yet — the derived label is used instead."}
        </p>
      </Field>

      <Field label="Price" copyValue={offer.price}>
        <p style={{ ...BODY, fontVariantNumeric: "tabular-nums" }}>
          {offer.price} {offer.currency}
          {/* The suggestion is Estimated value (#1829), named with the ratio it rests on. Lowered
              for some copies' faults (#1560), it is said in the warning tone. */}
          {offer.suggestedPrice && offer.suggestedEstimate && (
            <Tooltip
              maxWidth={ESTIMATE_EXPLANATION_WIDTH}
              content={
                <EstimateExplanation
                  estimate={offer.suggestedEstimate}
                  setCount={offer.setsTotals.setCount}
                  currency={offer.currency}
                  faultReducedCount={offer.catalogFaultReducedCount}
                />
              }
            >
              <span
                style={{
                  marginLeft: "0.5rem",
                  color:
                    offer.catalogFaultReducedCount > 0 ? "var(--color-warning)" : "var(--color-text-muted)",
                }}
              >
                suggested ≈ {offer.suggestedPrice} {offer.currency}
              </span>
            </Tooltip>
          )}
        </p>
      </Field>

      {/* The platform's cap on this text (#403), read live off the offer's platform. This is the
          last screen before the wording is pasted into the platform's own form, so an over-long
          text has to be visible here rather than in the form that refuses it. */}
      <Field
        label="Description"
        copyValue={offer.description}
        copyFormat={format}
        limit={offer.platformTextLimits.maxDescriptionLength}
      >
        {format === "plain" ? (
          <p
            style={{
              ...BODY,
              color: offer.description ? "var(--color-text-primary)" : "var(--color-text-muted)",
            }}
          >
            {offer.description ?? "No description yet."}
          </p>
        ) : (
          <RenderedDescription
            text={offer.description}
            format={format}
            placeholder="No description yet."
          />
        )}
      </Field>

      {offer.privateNote && (
        <Field
          label="Private note"
          copyValue={offer.privateNote}
          limit={offer.platformTextLimits.maxPrivateNoteLength}
        >
          <p style={BODY}>{offer.privateNote}</p>
        </Field>
      )}

      {/* Photos: numbered in upload order, each downloadable on its own, plus the whole set as one
          ZIP for a platform with a bulk uploader. */}
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.375rem" }}>
          <span style={FIELD_LABEL}>Photos</span>
          <span style={{ fontSize: "0.6875rem", color: "var(--color-text-muted)" }}>
            {planLoading
              ? "· loading…"
              : planFailed && !plan
                ? ""
                : images.length === 0
                ? "· none generated yet"
                : `· ${uploadable.length} to upload${
                    images.length > uploadable.length
                      ? `, ${images.length - uploadable.length} held back`
                      : ""
                  }`}
          </span>
          <span style={{ flex: 1 }} />
          {plan?.outOfDate && (
            <Tooltip content="The offer changed after these images were rendered — regenerate them on the offer screen">
              <span
                style={{ ...CHIP, color: "var(--color-warning)", borderColor: "var(--color-warning)" }}
              >
                Out of date
              </span>
            </Tooltip>
          )}
          {uploadable.length > 0 && (
            <Tooltip content="Download the upload set as a ZIP, numbered in upload order">
              <a
                href={`/api/collections/${collectionId}/offers/${offerId}/photos/zip`}
                download
                style={{ ...SMALL_BTN, color: "var(--color-accent)" }}
              >
                ↓ ZIP
              </a>
            </Tooltip>
          )}
          <Tooltip content="Open the offer to edit its texts, photos or composition" align="end">
            <Link href={`/c/${collectionSlug}/offers/${offerId}`} style={SMALL_BTN}>
              Open offer <Icon name="open" size="sm" />
            </Link>
          </Tooltip>
        </div>

        {planFailed && !plan && (
          <LoadFailed onRetry={() => void refetchPlan()} style={{ fontSize: "0.8125rem" }}>
            The photos could not be loaded.
          </LoadFailed>
        )}
        {plan && images.length === 0 && (
          <Note tone="warn">
            No images generated yet — generate them on the offer screen before posting.
          </Note>
        )}

        {images.length > 0 && (
          <ul
            style={{
              listStyle: "none",
              margin: 0,
              padding: 0,
              display: "flex",
              flexWrap: "wrap",
              gap: "0.5rem",
            }}
          >
            {images.map((image, index) => (
              <li
                key={image.photoId}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: "0.25rem",
                  // Held back or past the platform's limit: shown, but visibly not part of the run.
                  opacity: image.publish && !image.overLimit ? 1 : 0.5,
                }}
              >
                <ThumbPreview
                  src={photoUrl(collectionId, image.photoId, "full")}
                  thumbSrc={photoUrl(collectionId, image.photoId, "thumb")}
                  label={imageTitle(image)}
                >
                  <button
                    type="button"
                    onClick={() => setLightbox(index)}
                    aria-label={`View ${imageTitle(image)}`}
                    style={{
                      width: "4.5rem",
                      height: "4.5rem",
                      padding: 0,
                      borderRadius: "0.375rem",
                      overflow: "hidden",
                      border: "1px solid var(--color-border)",
                      background: "var(--color-bg-elevated)",
                      cursor: "pointer",
                    }}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photoUrl(collectionId, image.photoId, "thumb")}
                      alt={imageTitle(image)}
                      style={{ width: "100%", height: "100%", objectFit: THUMB_OBJECT_FIT, display: "block" }}
                    />
                  </button>
                </ThumbPreview>
                <Tooltip
                  content={`Download as ${image.fileName} · ${formatBytes(image.sizeBytes)}`}
                  placement="bottom"
                >
                  <a
                    href={photoDownloadUrl(collectionId, image.photoId, image.fileName)}
                    download={image.fileName}
                    style={{
                      fontSize: "0.6875rem",
                      fontWeight: 600,
                      color: "var(--color-accent)",
                      textDecoration: "none",
                    }}
                  >
                    ↓ {image.fileName.replace(/\.[^.]+$/, "")}
                  </a>
                </Tooltip>
              </li>
            ))}
          </ul>
        )}
      </div>

      {lightbox !== null && (
        <PhotoLightbox
          collectionId={collectionId}
          photos={images.map((image) => ({
            id: image.photoId,
            role: null,
            title: imageTitle(image),
            sortOrder: image.sortOrder,
          }))}
          index={lightbox}
          onIndex={setLightbox}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}

/**
 * Why the Assistant cannot post this offer (#406), named one reason at a time — a count would say
 * only that something is wrong, and each of these is fixed in a different place. Rendering nothing
 * when there is nothing to say keeps the caller a single code path.
 *
 * A reason offers the fix only where the app can actually carry it out, which is **one** of them
 * (#617): an unpriced variant tree is priced on the variant price grid (#618), so each named variant
 * is a button that opens it over that variant's whole tree — the grid, rather than the stamp's own
 * screen, because what is missing is a *tree* of prices and the umbrella's page prices one stamp. An
 * unmatched stamp is matched on the platform's own catalog pages through the Assistant, which the app
 * cannot navigate to, and a condition is mapped in Settings — so those messages name where they are
 * fixed and nothing more.
 */
function ListingBlockers({
  blockers,
  collectionId,
  inset,
}: {
  blockers: ListingCardBlocker[];
  collectionId: string;
  inset?: boolean;
}) {
  const { invalidateAll } = useInvalidateOffers();
  const variantPrices = useVariantPriceGrid({
    collectionId,
    onSaved: () => void invalidateAll(collectionId),
  });
  if (blockers.length === 0) return null;
  return (
    <div
      style={{
        margin: inset ? 0 : "0.75rem",
        padding: "0.5rem 0.75rem",
        borderRadius: "0.375rem",
        border: "1px solid var(--color-error)",
        background: "var(--color-error-soft)",
        display: "flex",
        flexDirection: "column",
        gap: "0.25rem",
      }}
    >
      {/* Neutral about *who* is refusing (#636): the Assistant's own preconditions land here on a
          platform that has a module, and a text over the platform's cap lands here on every platform
          — including Delcampe, where nothing is posted by an Assistant at all and the refusal is an
          upload file the marketplace rejects whole. Each reason names where it is fixed. */}
      <span style={{ ...FIELD_LABEL, color: "var(--color-error)" }}>Cannot be listed yet</span>
      <ul
        style={{
          listStyle: "disc",
          margin: 0,
          paddingLeft: "1.125rem",
          display: "flex",
          flexDirection: "column",
          gap: "0.25rem",
        }}
      >
        {blockers.map((blocker) => (
          <li
            key={blocker.code}
            style={{
              fontSize: "0.8125rem",
              lineHeight: 1.5,
              color: "var(--color-text-primary)",
            }}
          >
            {/* The fault leads in strong type and the sentence that says what to do about it follows
                muted underneath: three or four of these are read by scanning for the one to deal with
                next, and a paragraph per reason is scanned by nobody. Same split as the ready gate's
                hover hint, which has room for the titles alone. */}
            <span style={{ display: "block", fontWeight: 600 }}>{blocker.title}</span>
            <span style={{ display: "block", color: "var(--color-text-secondary)" }}>
              {blocker.message}
            </span>
            {/* The one reason with a screen here to go and fix it on (#617): the umbrella's own page
                carries both its catalog prices and its variants. */}
            {(blocker.code === "no-variant-price" || blocker.code === "missing-catalogue-price") &&
              "stampSubjects" in blocker &&
              (blocker.stampSubjects ?? []).length > 0 && (
              <span style={{ display: "block", marginTop: "0.125rem" }}>
                {(blocker.stampSubjects ?? []).map((stamp, index) => (
                  <span key={stamp.stampId}>
                    {index > 0 && " · "}
                    <button
                      type="button"
                      // At the very axes the blocker was raised on (#633) — the copy this variant
                      // was reported for, which is the one cell that unblocks the listing — over the
                      // **umbrella being listed** and nothing above it (#679). The variant names the
                      // link, its umbrella is the tree: pricing that one variant alone would never
                      // say which is cheapest, and the umbrella's ancestors are not the question.
                      onClick={() =>
                        variantPrices.open(
                          {
                            kind: "stamp",
                            stampId: stamp.treeStampId ?? stamp.stampId,
                            subtree: true,
                          },
                          // A piece's axes name no condition (#2383); the grid then opens unnarrowed.
                          stamp.axes?.conditionId
                            ? { ...stamp.axes, conditionId: stamp.axes.conditionId }
                            : undefined
                        )
                      }
                      style={{
                        padding: 0,
                        border: "none",
                        background: "none",
                        font: "inherit",
                        color: "var(--color-accent)",
                        textDecoration: "underline",
                        cursor: "pointer",
                      }}
                    >
                      {stamp.label}
                    </button>
                  </span>
                ))}
              </span>
            )}
          </li>
        ))}
      </ul>
      {variantPrices.dialog}
    </div>
  );
}

/** One copyable field of the kit: its label, its copy control, and the value as the platform sees it.
 * `limit` is the platform's cap on this text (#403), or null/undefined where it states none — the
 * counter renders itself away in that case, so a field passes it unconditionally. */
function Field({
  label,
  copyValue,
  copyFormat,
  limit,
  children,
}: {
  label: string;
  copyValue: string | null;
  copyFormat?: Parameters<typeof CopyButton>[0]["format"];
  limit?: number | null;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.25rem" }}>
        <span style={FIELD_LABEL}>{label}</span>
        <CopyButton value={copyValue} label={label.toLowerCase()} format={copyFormat} />
        <TextLengthCounter text={copyValue} limit={limit} what={label.toLowerCase()} />
      </div>
      {children}
    </div>
  );
}

function Note({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone?: "warn";
}) {
  return (
    <p
      style={{
        margin: 0,
        padding: "0.5rem 0.75rem",
        fontSize: "0.8125rem",
        color:
          tone === "warn" ? "var(--color-warning)" : "var(--color-text-muted)",
      }}
    >
      {children}
    </p>
  );
}
