"use client";

import { Fragment } from "react";

import type { StampConditionData } from "@/lib/conditions";
import { heldCopyPlace, orderHeldCopyPictures } from "@/lib/held-copies";
import { formatItemNo } from "@/lib/item-number";
import { useHeldCopyPictures } from "@/app/c/[collectionSlug]/inventory/use-inventory-query";
import {
  PhotoThumb,
  THUMB_OBJECT_FIT,
  ThumbPreview,
  photoFullUrl,
  photoThumbUrl,
} from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import {
  CertificateStatusChip,
  ConditionChip,
} from "@/app/c/[collectionSlug]/shared/dictionary-chip";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import { COPY_BUCKET_COLOR } from "@/app/c/[collectionSlug]/shared/copy-bucket-color";
import { HeldCopyPageLink } from "./held-copy-page-link";

/** How many thumbnails the line draws before *+N more* takes over. */
const SHOWN = 6;
const THUMB_SIZE = "3.5rem";

/**
 * The stamp's **in-collection** copies as thumbnails, under #562's line in *Set condition* (#1621),
 * followed by its copies **being sorted** (#1728).
 *
 * The line says *You hold 1: 1 in collection (MH)*, and the decision the step is taken for is
 * whether the piece in hand should take that copy's place — which a count and a condition code do
 * not settle, and #1207's comparison settles one click away. This puts the copies the piece would
 * replace in the box itself, so the glance answers most of it and the click is for the rest.
 *
 * **In-collection copies, then copies being sorted**: copies for sale, for trade, with no disposition,
 * in the post or on their way are not what the piece competes with, and the line and the comparison
 * still name them. A copy being sorted is not filed yet (#562), but working a large intake it is
 * often the very copy the piece in hand has to be compared with — the other one from the same
 * stockbook — so it is drawn too, after the in-collection ones and marked *sorting* in the line's
 * own hue for that clause, with the disposition it was given at identification beside it (#2685):
 * *sorting · collection*. One going to the collection is framed in the collection's colour, since
 * that is the copy the piece in hand most likely duplicates. The set is the comparison's own query
 * (same key, so opening it reads nothing again), narrowed to those two kinds. The piece itself is
 * never among them: before it is saved it is no copy at all, and a re-identified tile's own copy is
 * `excludeItemId`.
 *
 * Ordered as the comparison orders them — in-collection before being sorted, and inside each the
 * collection's own condition order and then copy number:
 * condition order is display order and not a quality scale (ADR-0032), so the first is the
 * collection's first condition rather than a claim that it is the best copy. A copy with no photo
 * draws the usual placeholder, so the number of thumbnails is the number of copies. Each opens the
 * comparison on itself; *+N more* opens it on the whole list. Under each, its copy number opens the
 * copy's own page in a new tab (#2072) — the thumbnail stays the way into the comparison, the number
 * is the way out to the copy.
 *
 * **An in-collection copy says so** (#3020): its own status line, *in collection*, in the collection's
 * colour, on a soft collection-coloured card with a solid frame round the picture — before, it was
 * the one thumbnail with no status line, so the strip did not say which copy was in the collection. A
 * thin divider separates the in-collection copies from those being sorted, and a copy being sorted
 * that is going to the collection keeps its collection-coloured frame but dashed, so it is not
 * mistaken for one already filed.
 *
 * Out of the Tab order, the numbers too: *Compare with it…* on the line above is the keyboard's way
 * into the same window — whose copy number is reachable by Tab — and six more stops between the pick
 * and the condition would be six more Tabs per piece.
 */
export function HeldCopyThumbs({
  collectionId,
  stampId,
  conditions,
  certificateStatuses,
  excludeItemId,
  onOpen,
}: {
  collectionId: string;
  stampId: string;
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  /** The copy a re-identified tile already became — the piece itself, as in the comparison. */
  excludeItemId: string | null;
  /** Opens the comparison on that copy, or on the whole list with null. */
  onOpen: (itemId: string | null) => void;
}) {
  const { data } = useHeldCopyPictures(collectionId, stampId, excludeItemId);
  // Nothing while loading or on a failed read: the line above already says what is held, or that
  // it could not check, and an empty strip here is no claim either way.
  const copies = orderHeldCopyPictures(
    (data ?? []).filter((copy) => {
      const place = heldCopyPlace(copy);
      return place.kind === "held"
        ? copy.inCollection
        : place.state === "to_sort";
    }),
    conditions.map((c) => c.id),
  );
  if (copies.length === 0) return null;

  const shown = copies.slice(0, SHOWN);
  const more = copies.length - shown.length;

  return (
    <div
      style={{
        marginTop: "0.375rem",
        display: "flex",
        alignItems: "flex-start",
        gap: "0.5rem",
        flexWrap: "wrap",
      }}
    >
      {shown.map((copy, index) => {
        const condition = conditions.find((c) => c.id === copy.conditionId);
        const certificate = copy.certificateStatusId
          ? certificateStatuses.find((c) => c.id === copy.certificateStatusId)
          : undefined;
        const photo = copy.photos[0];
        const itemNo = formatItemNo(copy.itemNo);
        const place = heldCopyPlace(copy);
        // A copy being sorted says the disposition it was given at identification (#2685) beside
        // *sorting* — *sorting · collection* — so the strip tells which of them is already going to
        // the collection without opening each.
        const sorting =
          place.kind === "inFlight" ? (place.markers ?? []) : null;
        const toCollection =
          sorting?.some((m) => m.key === "inCollection") ?? false;
        // Ordered in-collection first (#1621), so the first copy being sorted after an in-collection
        // one is where the divider goes (#3020).
        const previous = index > 0 ? shown[index - 1] : null;
        const divider =
          !!sorting &&
          !!previous &&
          heldCopyPlace(previous).kind !== "inFlight";
        const label = `${itemNo} · ${condition?.name ?? "?"}${
          sorting
            ? ` · ${["sorting", ...sorting.map((m) => m.short)].join(" · ")}`
            : " · in collection"
        }`;
        return (
          <Fragment key={copy.id}>
            {divider && (
              <div
                aria-hidden
                data-testid="held-copy-divider"
                style={{
                  width: 1,
                  alignSelf: "stretch",
                  margin: "0.25rem 0",
                  background: "var(--color-border)",
                }}
              />
            )}
            <div
              data-in-collection={sorting ? undefined : "true"}
              style={{
                width: THUMB_SIZE,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: "0.25rem",
                // An in-collection copy sits on a soft collection-coloured card (#3020); the padding
                // is drawn outward so its thumbnail lines up with the others.
                ...(sorting
                  ? {}
                  : {
                      boxSizing: "content-box",
                      padding: "0.25rem 0.1875rem 0.375rem",
                      margin: "-0.25rem -0.1875rem -0.375rem",
                      borderRadius: "0.5rem",
                      background: "var(--color-disposition-collection-soft)",
                      boxShadow:
                        "inset 0 0 0 1px var(--color-disposition-collection-border)",
                    }),
              }}
            >
              <ThumbPreview
                src={photo ? photoFullUrl(collectionId, photo.id) : null}
                thumbSrc={photo ? photoThumbUrl(collectionId, photo.id) : null}
                label={label}
              >
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => onOpen(copy.id)}
                  aria-label={`Compare with ${label}`}
                  style={{
                    display: "block",
                    width: THUMB_SIZE,
                    height: THUMB_SIZE,
                    padding: 0,
                    // In the collection, a copy is framed in the collection's colour (#3020); going to
                    // the collection, a copy being sorted wears it dashed, so it stands out in the strip
                    // (#2685) without passing for one already filed.
                    border: !sorting
                      ? "2px solid var(--color-disposition-collection)"
                      : toCollection
                        ? "2px dashed var(--color-disposition-collection)"
                        : photo
                          ? "1px solid var(--color-border)"
                          : "none",
                    borderRadius: "0.375rem",
                    overflow: "hidden",
                    background: "var(--color-bg-page)",
                    cursor: "pointer",
                  }}
                >
                  {photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={photoThumbUrl(collectionId, photo.id)}
                      alt=""
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: THUMB_OBJECT_FIT,
                        display: "block",
                      }}
                    />
                  ) : (
                    <PhotoThumb
                      collectionId={collectionId}
                      photos={[]}
                      reserveWhenEmpty
                      size={THUMB_SIZE}
                    />
                  )}
                </button>
              </ThumbPreview>
              <HeldCopyPageLink itemId={copy.id} itemNo={itemNo} />
              <div
                style={{
                  display: "flex",
                  gap: "0.125rem",
                  flexWrap: "wrap",
                  justifyContent: "center",
                }}
              >
                <ConditionChip
                  collectionId={collectionId}
                  conditionId={copy.conditionId}
                  label={
                    condition ? condition.abbreviation || condition.name : "?"
                  }
                />
                {certificate && (
                  <CertificateStatusChip
                    collectionId={collectionId}
                    certificateStatusId={certificate.id}
                    label={certificate.abbreviation || certificate.name}
                    tooltip={certificate.name}
                  />
                )}
              </div>
              {!sorting && (
                <span
                  style={{
                    fontSize: "0.625rem",
                    lineHeight: 1.1,
                    textAlign: "center",
                    fontWeight: 600,
                    color: "var(--color-disposition-collection)",
                  }}
                >
                  in collection
                </span>
              )}
              {sorting && (
                <span
                  style={{
                    fontSize: "0.625rem",
                    lineHeight: 1.1,
                    textAlign: "center",
                    fontWeight: 500,
                    color: COPY_BUCKET_COLOR.to_sort,
                  }}
                >
                  sorting
                  {sorting.map((m) => (
                    <span key={m.key}>
                      {" · "}
                      <span
                        style={{
                          color: m.token
                            ? `var(--color-disposition-${m.token})`
                            : "var(--color-text-muted)",
                        }}
                      >
                        {m.short}
                      </span>
                    </span>
                  ))}
                </span>
              )}
            </div>
          </Fragment>
        );
      })}
      {more > 0 && (
        <button
          type="button"
          tabIndex={-1}
          onClick={() => onOpen(null)}
          style={{
            alignSelf: "center",
            padding: 0,
            border: "none",
            background: "none",
            font: "inherit",
            fontSize: "0.75rem",
            color: "var(--color-accent)",
            cursor: "pointer",
          }}
        >
          +{more} more
        </button>
      )}
    </div>
  );
}
