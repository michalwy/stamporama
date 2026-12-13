"use client";

import type { ScanningSetup } from "@/lib/scanning-profile";
import { useCallback, useMemo, useState } from "react";
import {
  DIALOG_MAX_HEIGHT,
  DIALOG_MAX_WIDTH,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogShell,
} from "@/app/dialog-shell";
import { useReplaceableCopies } from "@/app/c/[collectionSlug]/inventory/replacements/replaces-field";
import { Icon } from "@/app/icons";
import {
  PhotoLightbox as PhotoLightboxView,
  THUMB_OBJECT_FIT,
} from "@/app/photo-viewer";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import type { StampConditionData } from "@/lib/conditions";
import { pictureDpi } from "@/lib/compare-scale";
import {
  differingCompareLines,
  heldCopyDetails,
  heldCopyPlace,
  type CompareCopyDetails,
  orderHeldCopyPictures,
  type HeldCopyPhoto,
  type HeldCopyPicture,
} from "@/lib/held-copies";
import { formatItemNo } from "@/lib/item-number";
import { useHeldCopyPictures } from "@/app/c/[collectionSlug]/inventory/use-inventory-query";
import type { PhotoEditorPreview } from "@/app/c/[collectionSlug]/inventory/photo-editor";
import {
  PhotoLightbox,
  photoThumbUrl,
} from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import { COPY_BUCKET_COLOR } from "@/app/c/[collectionSlug]/shared/copy-bucket-color";
import {
  CertificateStatusChip,
  ConditionChip,
} from "@/app/c/[collectionSlug]/shared/dictionary-chip";
import {
  IdentifiedPieceAside,
  TileZoomView,
  type IdentifiedPiece,
  type ViewerPairing,
  type ZoomSide,
} from "@/app/c/[collectionSlug]/shared/tile-zoom-view";
import { CompareDetails } from "./compare-details";
import { HeldCopyPageLink } from "./held-copy-page-link";
import { useViewerPair } from "@/app/c/[collectionSlug]/shared/use-viewer-pair";

/** Edge of each photo of the piece when there is no tile — the photos added in the step, which are
 * not saved yet and so are not a picture the viewer can open. A click opens the lightbox. */
const PICTURE_SIZE = "15rem";
const STRIP_THUMB = "3rem";

/**
 * *Is this one better than mine?* — the piece being identified, beside the copies already held of
 * the stamp it is being identified as (#1207).
 *
 * #562's line says *you hold 2: 1 in collection (MNH) · 1 for sale (U)*, and that settles whether a
 * copy is **needed**. It cannot settle whether the piece in the tweezers is **better** — fresher
 * colour, better centred, full perforations, a cleaner cancel — because that is judged by looking,
 * not by reading a condition code. Answering it meant leaving the identification for Inventory and
 * coming back. So this opens over the intake step, and closing it returns there with every answer
 * as it was left.
 *
 * **Only looking — and, where the step offers it, *Replaces*.** Nothing here is written, and nothing
 * ranks the copies: which one is better is the collector's call. The one answer this screen can give
 * is the step's own *Replaces…* (#1937) for the held copy in the viewer (#2883): the comparison is
 * where that is decided, so it is chosen here rather than by going back and picking the same copy
 * again from pictures. It sets exactly what *Choose* in the *Replaces…* picker sets — the step's
 * choice, and *In collection* alone as its disposition — and closes the comparison as *Choose* closes
 * the picker. Nothing else of the step is touched (#562's reasoning for not presetting it holds).
 *
 * **As large as the window, in two equal viewers** (#1641; the size settled with the collector on
 * 2026-10-04, the rest taken as written in the issue). The window takes `DIALOG_MAX_WIDTH` ×
 * `DIALOG_MAX_HEIGHT`, as *Set condition* does (#1613), and splits it in half: the piece on the left,
 * the side the intake step draws it on, and one held copy on the right, each in the tile viewer with
 * its front/back switch, zoom and *Fit*. Small thumbnails beside a large piece could not be compared,
 * which is what the issue was raised for.
 *
 * **One scale where both are known** (`compare-scale.ts`): with both resolutions known the two are
 * drawn so that equal sizes on screen are equal sizes on paper, and *Fit* fits the larger of them;
 * otherwise each fits its own viewer and the footer says the scales differ. **Linked**, a zoom or a pan
 * in either puts the other on the same place of its stamp — off until switched on, since looking at
 * one copy's corner while the piece stays whole is the other half of comparing.
 *
 * The held copies are `heldCopiesWhere`'s set, the one the line counts: **every** copy still his,
 * the ones in the collection first, each with its condition and disposition — or, for a copy not yet
 * filed, the line's own clause for where it is and no disposition. With several, a strip above the
 * held viewer picks which one is shown, opened on the one clicked in the step (#1621). A copy with
 * no photo is in the strip and says so: hiding it would read as *not held*, which is the wrong answer
 * to this question.
 *
 * With no tile the piece is the photos added in the step, unsaved and so outside the viewer; with no
 * picture at all the held copies are still shown — the collector may have the stamp in hand.
 *
 * The copy in the held viewer is named by its number above it, which opens its own page in a new tab
 * (#2072): where it is filed, its faults, its offers — what a picture does not say.
 *
 * **The details of both, line by line** (#3012): above each viewer, the same lines in the same order —
 * condition, certificate, format, faults, tags, location — for the piece as the identification has
 * answered it so far (`pieceDetails`) and for the held copy in the viewer, with the lines that differ
 * tinted. A picture does not say a certificate or a thin; the strip's chip said the copy's condition
 * and nothing said the piece's.
 *
 * Not the reference comparison (#1004/#1005), which aligns a stamp against a reference for
 * screening forgeries. This compares the collector's own copies, and measures nothing it writes.
 */
export function HeldCopiesCompareDialog({
  collectionId,
  stampId,
  stampLabel,
  conditions,
  certificateStatuses,
  excludeItemId,
  focusItemId = null,
  pieces,
  previews,
  scanning,
  replaces,
  pieceReplaces,
  pieceDetails = null,
  onClose,
}: {
  collectionId: string;
  stampId: string;
  /** The pick as the intake step names it. */
  stampLabel: string;
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  /** The copy a re-identified tile already became: the piece itself, never one to compare it with. */
  excludeItemId: string | null;
  /** The copy whose thumbnail was clicked in the step (#1621): the one the held viewer opens on. */
  focusItemId?: string | null;
  /** The scan tiles being identified, when there are any. */
  pieces?: IdentifiedPiece[];
  /** The photos added in the intake step, for an intake with no tile. */
  previews: PhotoEditorPreview[];
  scanning: ScanningSetup;
  /** The step's *Replaces…* (#1937), when it offers one: the copy chosen, and choosing one — which
   * the step handles exactly as its own picker's *Choose* (#2883). */
  replaces?: {
    value: string | null;
    onChange: (itemId: string | null) => void;
  };
  /** Each piece's own *Replaces…* (#2969), when several pieces are identified as one stamp: offered
   * for the piece open in this piece column, the step handling it as the choice under that piece. */
  pieceReplaces?: {
    valueOf: (tileId: string) => string | null;
    onChange: (tileId: string, itemId: string | null) => void;
    /** The copies the other pieces replace, by the piece's name. */
    takenBy: (tileId: string) => ReadonlyMap<string, string>;
    pieceName: (tileId: string) => string;
  };
  /** The piece's answers in the identification as they stand (#3012), shown line by line beside the
   * held copy's; null where the step has none to give. */
  pieceDetails?: CompareCopyDetails | null;
  onClose: () => void;
}) {
  const { data, isLoading, isError } = useHeldCopyPictures(
    collectionId,
    stampId,
    excludeItemId,
  );
  const copies = useMemo(
    () =>
      orderHeldCopyPictures(
        data ?? [],
        conditions.map((c) => c.id),
      ),
    [conditions, data],
  );
  const [chosenId, setChosenId] = useState<string | null>(focusItemId);
  const chosen = copies.find((c) => c.id === chosenId) ?? copies[0] ?? null;
  const chosenDetails =
    chosen && !isLoading && !isError ? heldCopyDetails(chosen) : null;
  // Tinted only with both sides up: one side alone differs from nothing.
  const differing =
    pieceDetails && chosenDetails
      ? differingCompareLines(pieceDetails, chosenDetails)
      : NOTHING_DIFFERS;
  // The copies *Replaces…* offers (#2883) — the picker's own list, so a copy it would not take (not in
  // the collection, or already being replaced) is not offered here either.
  const { data: replaceable } = useReplaceableCopies(
    collectionId,
    replaces || pieceReplaces ? stampId : null,
    excludeItemId,
  );
  const replaceCandidate =
    (replaces || pieceReplaces) && chosen && !isLoading && !isError
      ? (replaceable?.find((c) => c.id === chosen.id) ?? null)
      : null;
  // The piece open in the piece column (#2969) — the one a per-piece *Replaces* is for.
  const [openPieceId, setOpenPieceId] = useState<string | null>(null);

  const shownPieces = useMemo(
    () => (pieces ?? []).filter((p) => p.sides.length > 0),
    [pieces],
  );

  /** Each picture's resolution, by photo: a tile side's from its card, a held copy's photo's from the
   * card it was cut from while it is still that crop — and only with the frame the scale applies to. */
  const dpiByPhoto = useMemo(() => {
    const dpi = new Map<string, number | null>();
    for (const piece of shownPieces) {
      for (const side of piece.sides) {
        dpi.set(
          side.photoId,
          side.box
            ? pictureDpi(scanning, {
                scanningProfileId: side.scanningProfileId,
              })
            : null,
        );
      }
    }
    for (const copy of copies) {
      for (const photo of copy.photos) {
        dpi.set(
          photo.id,
          photo.frame ? pictureDpi(scanning, photo.scan) : null,
        );
      }
    }
    return dpi;
  }, [copies, scanning, shownPieces]);

  const [linked, setLinked] = useState(false);
  // Only the lines that differ until asked for all (#3014) — and every line while there is no other
  // side to differ from.
  const [allDetails, setAllDetails] = useState(false);
  const bothDetails = pieceDetails !== null && chosenDetails !== null;
  const onlyDiffering = bothDetails && !allDetails;
  const pair = useViewerPair(dpiByPhoto, linked);

  const choose = (id: string) => {
    setChosenId(id);
    pair.forget("held");
  };

  // Only with two viewers up: with one, there is no pair of sizes to make a claim about.
  const scaleNote =
    pair.same === null
      ? null
      : pair.same
        ? "Same scale: equal sizes on screen are equal sizes on paper."
        : `Not to the same scale — ${pair.unknown}, so each fits its own viewer.`;

  return (
    <DialogShell
      title="Compare with the copies you hold"
      onClose={onClose}
      // Over the intake step, which is itself a dialog at the base stacking order.
      zIndexBase={110}
      // All the room the window has, as *Set condition* takes (#1613, #1641).
      maxWidth={DIALOG_MAX_WIDTH}
      height={DIALOG_MAX_HEIGHT}
    >
      {/* Two equal columns on one grid whose rows both share (#2883): the headings, the held
          copies' strip, each side's details (#3012), the viewers and the line under a viewer. The strip and that line take
          their height in both columns, so the two viewers always have the same size — and *Fit*
          opens two pictures of one stamp at the same scale rather than the held copy's smaller. */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
          gridTemplateRows: "auto auto auto minmax(0, 1fr) auto",
          columnGap: "1.5rem",
          padding: "1.5rem",
        }}
      >
        <div onPointerEnter={() => pair.setKeys("piece")} style={COLUMN}>
          <IncomingColumn
            collectionId={collectionId}
            pieces={shownPieces.length > 0 ? shownPieces : undefined}
            previews={previews}
            scanning={scanning}
            pairing={pair.pairing.piece}
            onOpenChange={pieceReplaces ? setOpenPieceId : undefined}
          />
          {pieceDetails && (
            <div style={{ gridRow: DETAILS_ROW, minWidth: 0 }}>
              <CompareDetails
                collectionId={collectionId}
                details={pieceDetails}
                conditions={conditions}
                certificateStatuses={certificateStatuses}
                differing={differing}
                onlyDiffering={onlyDiffering}
                label="This piece's details"
              />
            </div>
          )}
        </div>
        <div onPointerEnter={() => pair.setKeys("held")} style={COLUMN}>
          <div
            style={{
              ...HEADING_ROW,
              display: "flex",
              alignItems: "baseline",
              gap: "0.75rem",
              flexWrap: "wrap",
            }}
          >
            <h3 style={{ ...COLUMN_HEADING, margin: 0 }}>
              {copies.length > 1
                ? `The ${copies.length} copies you hold`
                : "The copy you hold"}
            </h3>
            <span
              style={{
                fontSize: "0.8125rem",
                color: "var(--color-text-secondary)",
              }}
            >
              {stampLabel}
            </span>
            {/* The copy in the viewer on its own page, in a new tab so this window and the step under
              it stay as they are (#2072). The strip's cards are buttons choosing a copy, so the
              link is the chosen one's, here, rather than a link inside each card. */}
            {chosen && !isLoading && !isError && (
              <span style={{ marginLeft: "auto" }}>
                <HeldCopyPageLink
                  itemId={chosen.id}
                  itemNo={formatItemNo(chosen.itemNo)}
                  named
                  focusable
                  fontSize="0.8125rem"
                />
              </span>
            )}
          </div>
          {isLoading ? (
            <p style={{ ...MUTED, gridRow: VIEWER_ROW }}>
              Loading the copies you hold…
            </p>
          ) : isError ? (
            // Named as a failed read, never left blank — an empty column reads as "you hold none".
            <p style={{ ...MUTED, gridRow: VIEWER_ROW }}>
              Could not load the copies you hold.
            </p>
          ) : copies.length === 0 || !chosen ? (
            <p style={{ ...MUTED, gridRow: VIEWER_ROW }}>
              {excludeItemId
                ? "You hold no other copy of this stamp — the only one is the copy this piece already became."
                : "You hold no copy of this stamp."}
            </p>
          ) : (
            <>
              <HeldCopyStrip
                collectionId={collectionId}
                copies={copies}
                chosenId={chosen.id}
                conditions={conditions}
                certificateStatuses={certificateStatuses}
                onChoose={choose}
              />
              {chosenDetails && (
                <div style={{ gridRow: DETAILS_ROW, minWidth: 0 }}>
                  <CompareDetails
                    collectionId={collectionId}
                    details={chosenDetails}
                    conditions={conditions}
                    certificateStatuses={certificateStatuses}
                    differing={differing}
                    onlyDiffering={onlyDiffering}
                    label={`Copy ${formatItemNo(chosen.itemNo)}'s details`}
                  />
                </div>
              )}
              <HeldCopyViewer
                // Remounted per copy, so the viewer opens fitted on the copy chosen rather than carrying
                // the last one's zoom onto a different picture.
                key={chosen.id}
                collectionId={collectionId}
                copy={chosen}
                scanning={scanning}
                pairing={pair.pairing.held}
              />
            </>
          )}
        </div>
      </div>
      <DialogFooter>
        {scaleNote && (
          <span
            style={{
              fontSize: "0.8125rem",
              color: "var(--color-text-secondary)",
            }}
          >
            {scaleNote}
          </span>
        )}
        {pair.both && (
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.375rem",
              fontSize: "0.8125rem",
              color: "var(--color-text-primary)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={linked}
              onChange={(e) => setLinked(e.target.checked)}
            />
            Link zoom and pan
          </label>
        )}
        {bothDetails && (
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "0.375rem",
              fontSize: "0.8125rem",
              color: "var(--color-text-primary)",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={allDetails}
              onChange={(e) => setAllDetails(e.target.checked)}
            />
            Show all details
          </label>
        )}
        <span style={{ flex: 1 }} />
        {replaces && replaceCandidate && (
          <ReplacesAction
            itemNo={formatItemNo(replaceCandidate.itemNo)}
            unavailable={replaceCandidate.unavailable ?? null}
            chosen={replaces.value === replaceCandidate.id}
            onChoose={() => {
              replaces.onChange(replaceCandidate.id);
              onClose();
            }}
            onClear={() => replaces.onChange(null)}
          />
        )}
        {pieceReplaces && replaceCandidate && (
          <PieceReplacesAction
            itemNo={formatItemNo(replaceCandidate.itemNo)}
            pieceId={openPieceId}
            unavailable={
              replaceCandidate.unavailable ??
              (openPieceId
                ? (() => {
                    const other = pieceReplaces
                      .takenBy(openPieceId)
                      .get(replaceCandidate.id);
                    return other ? `Chosen for ${other}` : null;
                  })()
                : null)
            }
            replaces={pieceReplaces}
            candidateId={replaceCandidate.id}
            onChosen={onClose}
          />
        )}
        <DialogSecondaryButton onClick={onClose}>
          Back to the identification
        </DialogSecondaryButton>
      </DialogFooter>
    </DialogShell>
  );
}

/** Each piece's own *Replaces* for the held copy in the viewer (#2969): for the piece open in the
 * piece column — none open asks for one, since which of several pieces replaces it is the question. */
function PieceReplacesAction({
  itemNo,
  pieceId,
  unavailable,
  replaces,
  candidateId,
  onChosen,
}: {
  itemNo: string;
  pieceId: string | null;
  unavailable: string | null;
  replaces: NonNullable<Parameters<typeof HeldCopiesCompareDialog>[0]["pieceReplaces"]>;
  candidateId: string;
  onChosen: () => void;
}) {
  const note: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.375rem",
    fontSize: "0.8125rem",
    color: "var(--color-text-secondary)",
  };
  if (unavailable) return <span style={note}>{unavailable}</span>;
  if (!pieceId) {
    return (
      <span style={note}>
        <Icon name="replace" size="xs" /> Open a piece to choose which one replaces {itemNo}
      </span>
    );
  }
  const name = replaces.pieceName(pieceId);
  if (replaces.valueOf(pieceId) === candidateId) {
    return (
      <>
        <span style={note}>
          <Icon name="replace" size="xs" /> {name} replaces {itemNo}
        </span>
        <DialogSecondaryButton onClick={() => replaces.onChange(pieceId, null)}>
          Replaces nothing
        </DialogSecondaryButton>
      </>
    );
  }
  return (
    <DialogPrimaryButton
      type="button"
      onClick={() => {
        replaces.onChange(pieceId, candidateId);
        onChosen();
      }}
    >
      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
        <Icon name="replace" size="xs" /> {name} replaces {itemNo}
      </span>
    </DialogPrimaryButton>
  );
}

/** *Replaces* for the held copy in the viewer (#2883): the choice, the copy already chosen with a way
 * to undo it, or why this copy cannot be replaced — the picker's own reason. */
function ReplacesAction({
  itemNo,
  unavailable,
  chosen,
  onChoose,
  onClear,
}: {
  itemNo: string;
  unavailable: string | null;
  chosen: boolean;
  onChoose: () => void;
  onClear: () => void;
}) {
  const note: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.375rem",
    fontSize: "0.8125rem",
    color: "var(--color-text-secondary)",
  };
  if (unavailable) return <span style={note}>{unavailable}</span>;
  if (chosen) {
    return (
      <>
        <span style={note}>
          <Icon name="replace" size="xs" /> This piece replaces {itemNo}
        </span>
        <DialogSecondaryButton onClick={onClear}>
          Replaces nothing
        </DialogSecondaryButton>
      </>
    );
  }
  return (
    <DialogPrimaryButton type="button" onClick={onChoose}>
      <span
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "0.375rem",
        }}
      >
        <Icon name="replace" size="xs" /> Replaces {itemNo}
      </span>
    </DialogPrimaryButton>
  );
}

const MUTED: React.CSSProperties = {
  margin: 0,
  fontSize: "0.8125rem",
  color: "var(--color-text-muted)",
};

/** One column of the dialog's grid: it spans the five rows and takes them as its own (`subgrid`),
 * so what one column puts in a row sizes that row in the other too (#2883). */
const COLUMN: React.CSSProperties = {
  gridRow: "1 / span 5",
  display: "grid",
  gridTemplateRows: "subgrid",
  minWidth: 0,
  minHeight: 0,
};

const HEADING_ROW: React.CSSProperties = {
  gridRow: 1,
  marginBottom: "0.625rem",
};
const STRIP_ROW = 2;
/** Each side's details (#3012), in one row so the two panels start level. */
const DETAILS_ROW = 3;
const VIEWER_ROW = 4;
const UNDER_VIEWER_ROW = 5;

const NOTHING_DIFFERS: ReadonlySet<never> = new Set();

/** A cell holding a viewer, which fills it. */
const VIEWER_CELL: React.CSSProperties = {
  gridRow: VIEWER_ROW,
  display: "flex",
  flexDirection: "column",
  minWidth: 0,
  minHeight: 0,
};

const COLUMN_HEADING: React.CSSProperties = {
  margin: 0,
  fontWeight: 600,
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
};

/** The piece being identified — the tile's own viewer when there is a tile, otherwise the photos
 * added in the step, otherwise a sentence saying there is no picture of it yet. */
function IncomingColumn({
  collectionId,
  pieces,
  previews,
  scanning,
  pairing,
  onOpenChange,
}: {
  collectionId: string;
  pieces?: IdentifiedPiece[];
  previews: PhotoEditorPreview[];
  scanning: ScanningSetup;
  pairing: ViewerPairing;
  onOpenChange?: (tileId: string | null) => void;
}) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  return (
    <>
      <h3 style={{ ...COLUMN_HEADING, ...HEADING_ROW }}>This piece</h3>
      {pieces ? (
        <div style={VIEWER_CELL}>
          <IdentifiedPieceAside
            collectionId={collectionId}
            pieces={pieces}
            scanning={scanning}
            pairing={pairing}
            onOpenChange={onOpenChange}
          />
        </div>
      ) : previews.length > 0 ? (
        <div
          style={{
            gridRow: VIEWER_ROW,
            minHeight: 0,
            overflowY: "auto",
            display: "flex",
            flexWrap: "wrap",
            gap: "0.5rem",
            alignContent: "start",
          }}
        >
          {previews.map((preview, i) => (
            <PictureButton
              key={preview.key}
              src={preview.src}
              label={preview.label}
              turn={preview.turn}
              onOpen={() => setLightboxIndex(i)}
            />
          ))}
        </div>
      ) : (
        <p style={{ ...MUTED, gridRow: VIEWER_ROW }}>
          No picture of this piece yet. Add one under <strong>Photos</strong> in
          the identification to see it here.
        </p>
      )}
      {lightboxIndex !== null && (
        <PhotoLightboxView
          photos={previews}
          index={Math.min(lightboxIndex, previews.length - 1)}
          onIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}

/**
 * The held copies as a strip of cards (#1641), each saying what it is and where it is — its number,
 * its condition and certificate chips, its disposition or the clause for where it is — with the one
 * in the viewer outlined. One copy is still a card: it is where the copy is named.
 */
function HeldCopyStrip({
  collectionId,
  copies,
  chosenId,
  conditions,
  certificateStatuses,
  onChoose,
}: {
  collectionId: string;
  copies: HeldCopyPicture[];
  chosenId: string;
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  onChoose: (id: string) => void;
}) {
  // Once, as the chosen card first mounts — the copy clicked in the step may be far along the strip.
  const scrollTo = useCallback((el: HTMLButtonElement | null) => {
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);
  return (
    <div
      style={{
        gridRow: STRIP_ROW,
        display: "flex",
        gap: "0.5rem",
        overflowX: "auto",
        paddingBottom: "0.25rem",
        marginBottom: "0.625rem",
      }}
    >
      {copies.map((copy) => {
        const chosen = copy.id === chosenId;
        const condition = conditions.find((c) => c.id === copy.conditionId);
        const certificate = copy.certificateStatusId
          ? certificateStatuses.find((c) => c.id === copy.certificateStatusId)
          : undefined;
        const place = heldCopyPlace(copy);
        const photo = copy.photos[0];
        return (
          <button
            key={copy.id}
            ref={chosen ? scrollTo : undefined}
            type="button"
            onClick={() => onChoose(copy.id)}
            aria-pressed={chosen}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
              flexShrink: 0,
              padding: "0.375rem 0.625rem 0.375rem 0.375rem",
              borderRadius: "0.5rem",
              border: `1px solid var(--color-${chosen ? "accent" : "border"})`,
              boxShadow: chosen ? "0 0 0 1px var(--color-accent)" : undefined,
              background: "var(--color-bg-page)",
              font: "inherit",
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <span
              style={{
                width: STRIP_THUMB,
                height: STRIP_THUMB,
                flexShrink: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                borderRadius: "0.25rem",
                overflow: "hidden",
                background: "var(--color-bg-elevated)",
                color: "var(--color-text-muted)",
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
                  }}
                />
              ) : (
                <Icon name="noPhoto" size="md" />
              )}
            </span>
            <span
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.25rem",
              }}
            >
              <span
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.375rem",
                }}
              >
                <span
                  style={{
                    fontSize: "0.8125rem",
                    color: "var(--color-text-muted)",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {formatItemNo(copy.itemNo)}
                </span>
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
              </span>
              <span style={{ fontSize: "0.75rem", whiteSpace: "nowrap" }}>
                {place.kind === "held" ? (
                  place.markers.map((marker, i) => (
                    <span key={marker.key}>
                      {i > 0 && (
                        <span style={{ color: "var(--color-text-muted)" }}>
                          {" "}
                          ·{" "}
                        </span>
                      )}
                      <span
                        style={{
                          fontWeight: 500,
                          color: marker.token
                            ? `var(--color-disposition-${marker.token})`
                            : "var(--color-text-muted)",
                        }}
                      >
                        {marker.label}
                      </span>
                    </span>
                  ))
                ) : (
                  <span
                    style={{
                      fontWeight: 500,
                      color: COPY_BUCKET_COLOR[place.state],
                    }}
                  >
                    {place.label}
                  </span>
                )}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** A held copy's front and back as the viewer's sides — its other pictures are a click away. */
function heldCopySides(copy: HeldCopyPicture): ZoomSide[] {
  const side = (
    key: "front" | "back",
    label: string,
    photo: HeldCopyPhoto,
  ): ZoomSide => ({
    side: key,
    label,
    photoId: photo.id,
    box: null,
    frame: photo.frame,
    turn: 0,
    sheetId: null,
    // The card the picture was cut from, when it still is that crop — the profile the measuring bar
    // opens on, as it would for the tile (#1443).
    scanningProfileId: photo.scan?.scanningProfileId ?? null,
  });
  const front = copy.photos.find((p) => p.role === "front");
  const back = copy.photos.find((p) => p.role === "back");
  const sides: ZoomSide[] = [];
  if (front) sides.push(side("front", "Front", front));
  if (back) sides.push(side("back", "Back", back));
  if (sides.length === 0 && copy.photos[0]) {
    sides.push(side("front", copy.photos[0].title || "Photo", copy.photos[0]));
  }
  return sides;
}

/** The chosen held copy in the viewer, or a line saying it has no picture. */
function HeldCopyViewer({
  collectionId,
  copy,
  scanning,
  pairing,
}: {
  collectionId: string;
  copy: HeldCopyPicture;
  scanning: ScanningSetup;
  pairing: ViewerPairing;
}) {
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const sides = heldCopySides(copy);
  if (sides.length === 0) {
    return (
      <div
        style={{
          gridRow: VIEWER_ROW,
          alignSelf: "start",
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          fontSize: "0.8125rem",
          color: "var(--color-text-muted)",
        }}
      >
        <Icon name="noPhoto" size="md" />
        No picture of this copy.
      </div>
    );
  }
  const more = copy.photos.length - sides.length;
  return (
    <>
      <div style={VIEWER_CELL}>
        <TileZoomView
          collectionId={collectionId}
          sides={sides}
          position={0}
          scanning={scanning}
          subject="photo"
          pairing={pairing}
        />
      </div>
      {/* Under the viewer, in a row both columns share: the left viewer gives up the same line. */}
      {more > 0 && (
        <button
          type="button"
          onClick={() => setLightboxIndex(0)}
          style={{
            gridRow: UNDER_VIEWER_ROW,
            justifySelf: "start",
            marginTop: "0.375rem",
            padding: 0,
            border: "none",
            background: "none",
            font: "inherit",
            fontSize: "0.8125rem",
            color: "var(--color-accent)",
            cursor: "pointer",
          }}
        >
          All {copy.photos.length} pictures of this copy…
        </button>
      )}
      {lightboxIndex !== null && (
        <PhotoLightbox
          collectionId={collectionId}
          photos={copy.photos}
          index={Math.min(lightboxIndex, copy.photos.length - 1)}
          onIndex={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
        />
      )}
    </>
  );
}

/** A picture of the piece at a size to look at, captioned, opening the lightbox on a click. The full
 * derivative rather than the thumbnail: a 320 px thumbnail drawn at this size is too soft to judge a
 * perforation by, which is the one thing it is here for. */
function PictureButton({
  src,
  label,
  turn,
  onOpen,
}: {
  src: string;
  label: string;
  /** A turn still to be saved on an upload, previewed as the photo strip previews it. */
  turn?: number;
  onOpen: () => void;
}) {
  return (
    <figure style={{ margin: 0, width: PICTURE_SIZE }}>
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Enlarge ${label}`}
        style={{
          display: "block",
          width: PICTURE_SIZE,
          height: PICTURE_SIZE,
          padding: 0,
          borderRadius: "0.375rem",
          overflow: "hidden",
          border: "1px solid var(--color-border)",
          background: "var(--color-bg-elevated)",
          cursor: "zoom-in",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={label}
          loading="lazy"
          style={{
            width: "100%",
            height: "100%",
            objectFit: THUMB_OBJECT_FIT,
            display: "block",
            transform: turn ? `rotate(${turn}deg)` : undefined,
          }}
        />
      </button>
      <figcaption
        style={{
          marginTop: "0.25rem",
          fontSize: "0.75rem",
          color: "var(--color-text-secondary)",
          textAlign: "center",
        }}
      >
        {label}
      </figcaption>
    </figure>
  );
}
