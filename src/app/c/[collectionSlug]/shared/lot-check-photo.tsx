"use client";

import { useState, type CSSProperties } from "react";
import type { LotCheckPhotoView, LotCheckStampView } from "@/lib/ai-suggestions/lot-check";
import type { LotGroup } from "@/lib/ai-suggestions/lot-check-verdict";
import { photoFullUrl } from "./photo-url";

// The photo of a lot with its stamps numbered (#3816, #3817), and one stamp cut out of it.

/** A group's colour, the same on the photo, the counts and the rows. */
export const LOT_GROUP_TONE: Record<LotGroup, { strong: string; soft: string; border: string }> = {
  wanted: { strong: "var(--color-tag-teal)", soft: "var(--color-tag-teal-soft)", border: "var(--color-tag-teal-border)" },
  better: { strong: "var(--color-tag-blue)", soft: "var(--color-tag-blue-soft)", border: "var(--color-tag-blue-border)" },
  check: { strong: "var(--color-tag-amber)", soft: "var(--color-tag-amber-soft)", border: "var(--color-tag-amber-border)" },
  no: { strong: "var(--color-tag-slate)", soft: "var(--color-tag-slate-soft)", border: "var(--color-tag-slate-border)" },
};

/** A stamp's number, in its group's colour. */
export function LotNumber({ n, group, faint = false }: { n: number; group: LotGroup; faint?: boolean }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        minWidth: "1.5rem",
        height: "1.5rem",
        padding: "0 0.3rem",
        borderRadius: "0.75rem",
        boxSizing: "border-box",
        fontSize: "0.8125rem",
        fontWeight: 600,
        fontVariantNumeric: "tabular-nums",
        background: LOT_GROUP_TONE[group].strong,
        color: "var(--color-bg-elevated)",
        opacity: faint ? 0.75 : 1,
        flexShrink: 0,
      }}
    >
      {n}
    </span>
  );
}

const percent = (fraction: number) => `${fraction * 100}%`;

/** The frame of one stamp on its photo. */
export const lotPlaceId = (entryId: string) => `lot-place-${entryId}`;

/** A light line round a frame: a photo is as light or dark as it is, whatever the theme. */
const EDGE = "0 0 0 1px rgba(255, 255, 255, 0.85)";

/**
 * One photo with a frame round each of its stamps. A press on a stamp goes to its row. What is not needed is
 * drawn faintly, so that what matters stands out on a page of sixty.
 */
export function LotPhoto({
  collectionId,
  photo,
  stamps,
  numberOf,
  picked,
  onPick,
}: {
  collectionId: string;
  photo: LotCheckPhotoView;
  stamps: readonly LotCheckStampView[];
  numberOf: ReadonlyMap<string, number>;
  picked: string | null;
  onPick: (entryId: string) => void;
}) {
  if (photo.photoId === null) return null;
  return (
    <div style={{ position: "relative", borderRadius: "0.5rem", overflow: "hidden", lineHeight: 0, background: "var(--color-bg-muted)" }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- the collection's own photo route */}
      <img
        src={photoFullUrl(collectionId, photo.photoId)}
        alt={`Photo ${photo.position} of the lot`}
        width={photo.width || undefined}
        height={photo.height || undefined}
        style={{ display: "block", width: "100%", height: "auto" }}
      />
      {stamps.map((e) => {
        const tone = LOT_GROUP_TONE[e.group];
        const faint = e.group === "no" || e.leftOut || e.sameAs !== null;
        const number = numberOf.get(e.id) ?? 0;
        const frame: CSSProperties =
          e.id === picked
            ? { border: `3px solid ${tone.strong}`, boxShadow: `${EDGE}, 0 0 0 5px var(--color-ring-strong)` }
            : faint
              ? { border: "1.5px solid rgba(255, 255, 255, 0.45)" }
              : { border: `3px ${e.group === "check" ? "dashed" : "solid"} ${tone.strong}`, boxShadow: EDGE };
        return (
          <button
            key={e.id}
            id={lotPlaceId(e.id)}
            type="button"
            aria-label={`Stamp ${number}`}
            onClick={() => onPick(e.id)}
            style={{
              ...frame,
              position: "absolute",
              left: percent(e.place.x),
              top: percent(e.place.y),
              width: percent(e.place.width),
              height: percent(e.place.height),
              boxSizing: "border-box",
              padding: 0,
              borderRadius: "0.1875rem",
              background: "transparent",
              cursor: "pointer",
            }}
          >
            <span style={{ position: "absolute", left: "-0.5rem", top: "-0.625rem", lineHeight: 1 }}>
              <LotNumber n={number} group={e.group} faint={faint} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** One stamp, cut from its photo where it stands and shown whole in a box of the given size. */
export function LotStampCut({
  collectionId,
  photo,
  place,
  size,
}: {
  collectionId: string;
  photo: LotCheckPhotoView | undefined;
  place: LotCheckStampView["place"];
  /** The box's sides in rem. */
  size: number;
}) {
  const [failed, setFailed] = useState(false);
  const shown = photo && photo.photoId !== null && photo.width > 0 && !failed;
  const wide = shown ? place.width * photo.width : 1;
  const tall = shown ? place.height * photo.height : 1;
  const scale = size / Math.max(wide, tall);
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: `${size}rem`,
        height: `${size}rem`,
        borderRadius: "0.25rem",
        background: "var(--color-bg-muted)",
        flexShrink: 0,
      }}
    >
      {shown && (
        <span style={{ position: "relative", overflow: "hidden", width: `${wide * scale}rem`, height: `${tall * scale}rem` }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the lot's photo, already on the screen */}
          <img
            src={photoFullUrl(collectionId, photo.photoId!)}
            alt=""
            loading="lazy"
            onError={() => setFailed(true)}
            style={{
              position: "absolute",
              maxWidth: "none",
              width: `${photo.width * scale}rem`,
              height: `${photo.height * scale}rem`,
              left: `${-place.x * photo.width * scale}rem`,
              top: `${-place.y * photo.height * scale}rem`,
            }}
          />
        </span>
      )}
    </span>
  );
}
