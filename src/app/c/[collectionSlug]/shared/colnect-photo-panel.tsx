"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "@/app/icons";
import { THUMB_OBJECT_FIT } from "@/app/photo-viewer";
import type { PhotoSummary } from "@/lib/photos";
import { photoFullUrl, photoThumbUrl } from "./photo-url";
import { askAssistantForColnectPhoto } from "./assistant-photo-handoff";
import { createColnectPhotoReads, type ColnectPhotoView, type ColnectVariants } from "./colnect-photo-reads";

/** One for the page, so a picture read on one row is there for every other row of the stamp. */
const reads = createColnectPhotoReads({ ask: askAssistantForColnectPhoto });

/** Pressing the *Colnect* link opens Colnect, which is where its challenge is answered. */
export const noteColnectOpened = () => reads.openedColnect();

/** Each picture's box. Fixed, so the panel keeps its place when the picture arrives; the two and their
 *  lines under them stay under half of an ordinary window's height, which is what lets the panel open above or
 *  below the spot rather than over it. */
export const OWN_PICTURE_REM = 22;
const PICTURE_SIZE = `${OWN_PICTURE_REM}rem`;

/** The collector's own picture, as the panel shows it beside Colnect's. */
export interface OwnPicture {
  src: string;
  thumbSrc: string;
  label: string;
}

/** A part of a picture, drawn by whoever has it (#3817) at {@link OWN_PICTURE_REM} a side. */
export interface DrawnPicture {
  drawn: ReactNode;
  label: string;
}

/** One photo as the panel's own picture. */
function ownPictureOf(collectionId: string, photoId: string, label: string): OwnPicture {
  return { src: photoFullUrl(collectionId, photoId), thumbSrc: photoThumbUrl(collectionId, photoId), label };
}

/** A tile's scan, its front where it has one; null for a tile with no picture left. */
export function scanPicture(
  collectionId: string,
  sides: readonly { side: string; photoId: string }[],
  label = "Your scan"
): OwnPicture | null {
  const shown = sides.find((side) => side.side === "front") ?? sides[0];
  return shown ? ownPictureOf(collectionId, shown.photoId, label) : null;
}

/** The picture a row shows first, which is the one its thumbnail opens on; null where it has none. */
function firstOf(collectionId: string, photos: readonly PhotoSummary[], label: string): OwnPicture | null {
  return photos.length > 0 ? ownPictureOf(collectionId, photos[0].id, label) : null;
}

/** A copy's own photo (#3818), for a *Colnect* button on a copy. */
export const copyPicture = (collectionId: string, photos: readonly PhotoSummary[]) =>
  firstOf(collectionId, photos, "Your copy");

/** The stamp's catalogue photo (#3818), for a *Colnect* button on a stamp. */
export const stampPicture = (collectionId: string, photos: readonly PhotoSummary[]) =>
  firstOf(collectionId, photos, "Catalogue photo");

/**
 * The collector's own picture and **Colnect's picture of the stamp, side by side** (#3788) — what the
 * icon of a *Colnect* button shows, in place of opening the page, looking and closing it.
 *
 * It is drawn exactly while it is looked at, hovered or pinned: being drawn is what asks for the
 * picture, and being taken away is what stops asking.
 */
export function ColnectPhotoPanel({
  colnectId,
  own = null,
  nameOf = () => null,
}: {
  colnectId: string;
  /** What the catalogue here calls the stamp with this Colnect item-ID, where it is at hand. */
  nameOf?: (colnectId: string) => string | null;
  /** Null where there is none: Colnect's is then shown alone. */
  own?: OwnPicture | DrawnPicture | null;
}) {
  const view = useSyncExternalStore(
    reads.subscribe,
    () => reads.view(colnectId),
    () => reads.view(colnectId)
  );
  useEffect(() => reads.look(colnectId), [colnectId]);

  return (
    <span style={{ display: "flex", gap: "0.625rem" }}>
      {own &&
        ("drawn" in own ? (
          <Picture drawn={own.drawn} caption={own.label} />
        ) : (
          <Picture src={own.src} behind={own.thumbSrc} caption={own.label} />
        ))}
      <span style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
        {view.state === "photo" ? (
          <ColnectPicture key={view.imageUrl} imageUrl={view.imageUrl} />
        ) : (
          <Picture caption="Colnect">{wordsFor(view)}</Picture>
        )}
        {/* Its line is there from the start, so the panel keeps its size when the answer comes. */}
        <span
          style={{
            display: "flex",
            justifyContent: "center",
            gap: "0.375rem",
            width: PICTURE_SIZE,
            height: "1.5rem",
          }}
        >
          {(view.state === "photo" || view.state === "none") && (
            <VariantMarks variants={view.variants} nameOf={nameOf} />
          )}
        </span>
      </span>
    </span>
  );
}

/**
 * Whether the stamp may be picked at once or its variants have to be followed first (#3812). Green is
 * said only of a page that was read and names none; what could not be told is plain grey words.
 */
function VariantMarks({
  variants,
  nameOf,
}: {
  variants: ColnectVariants;
  nameOf: (colnectId: string) => string | null;
}) {
  if (variants.state === "outdated") {
    return <VariantMark tone="unknown">Update the Assistant to see variants here</VariantMark>;
  }
  if (variants.state === "unread") {
    return <VariantMark tone="unknown">Could not tell whether it has variants</VariantMark>;
  }
  const { variants: has, minorVariants, minorVariantOf } = variants;
  if (!has && minorVariants === 0 && minorVariantOf === null) {
    return <VariantMark tone="none">No variants on Colnect</VariantMark>;
  }
  return (
    <>
      {has && <VariantMark tone="some">Has variants</VariantMark>}
      {minorVariants > 0 && (
        <VariantMark tone="some">
          {minorVariants === 1 ? "1 minor variant" : `${minorVariants} minor variants`}
        </VariantMark>
      )}
      {minorVariantOf !== null && (
        <VariantMark tone="some">Minor variant of {nameOf(minorVariantOf) ?? `#${minorVariantOf}`}</VariantMark>
      )}
    </>
  );
}

const VARIANT_TONE = {
  some: { color: "var(--color-warning)", background: "var(--color-warning-soft)", border: "1px solid var(--color-warning-border)" },
  none: { color: "var(--color-success)", background: "var(--color-success-soft)", border: "1px solid var(--color-success-border)" },
  unknown: { color: "var(--color-text-muted)", background: "transparent", border: "1px dashed var(--color-border-strong)" },
} as const;

function VariantMark({ tone, children }: { tone: keyof typeof VARIANT_TONE; children: ReactNode }) {
  return (
    <span
      style={{
        ...VARIANT_TONE[tone],
        display: "inline-flex",
        alignItems: "center",
        gap: "0.25rem",
        minWidth: 0,
        padding: "0 0.5rem",
        borderRadius: "999px",
        fontWeight: tone === "unknown" ? 400 : 600,
        whiteSpace: "nowrap",
      }}
    >
      {tone === "none" && <Icon name="check" size="xs" />}
      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{children}</span>
    </span>
  );
}

function wordsFor(view: Exclude<ColnectPhotoView, { state: "photo" }>): ReactNode {
  switch (view.state) {
    case "waiting":
      return "Reading Colnect…";
    case "none":
      return "Colnect has no picture of this stamp.";
    case "challenged":
      return (
        <>
          <Icon name="warning" size="sm" /> Colnect wants to check that you are not a robot, so the
          Assistant stopped asking it. Press the Colnect link and answer it there, then come back.
        </>
      );
    case "error":
      return `Colnect’s picture could not be read. ${view.message}`;
  }
}

function ColnectPicture({ imageUrl }: { imageUrl: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Picture caption="Colnect">Colnect’s picture could not be loaded.</Picture>;
  return <Picture src={imageUrl} caption="Colnect" onError={() => setFailed(true)} />;
}

function Picture({
  src,
  drawn,
  behind,
  caption,
  onError,
  children,
}: {
  src?: string;
  /** In place of `src`: what fills the box. */
  drawn?: ReactNode;
  /** The thumbnail, drawn until the picture itself is there. */
  behind?: string;
  caption: string;
  onError?: () => void;
  /** What stands in the box where there is no picture to draw. */
  children?: ReactNode;
}) {
  return (
    <span style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
      <span
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: PICTURE_SIZE,
          height: PICTURE_SIZE,
          borderRadius: "0.375rem",
          overflow: "hidden",
          background: "var(--color-bg-page)",
          backgroundImage: behind ? `url("${behind}")` : undefined,
          backgroundRepeat: "no-repeat",
          backgroundPosition: "center",
          backgroundSize: "contain",
        }}
      >
        {drawn ? (
          drawn
        ) : src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt=""
            // Colnect's picture server is not told which installation is looking.
            referrerPolicy="no-referrer"
            onError={onError}
            style={{ width: "100%", height: "100%", objectFit: THUMB_OBJECT_FIT, display: "block" }}
          />
        ) : (
          <span style={{ maxWidth: "16rem", textAlign: "center", color: "var(--color-text-muted)" }}>
            {children}
          </span>
        )}
      </span>
      <span style={{ textAlign: "center" }}>{caption}</span>
    </span>
  );
}
