"use client";

import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "@/app/icons";
import { THUMB_OBJECT_FIT } from "@/app/photo-viewer";
import { photoFullUrl, photoThumbUrl } from "../inventory/photo-thumb";
import { askAssistantForColnectPhoto } from "./assistant-photo-handoff";
import { createColnectPhotoReads, type ColnectPhotoView } from "./colnect-photo-reads";

/** One for the page, so a picture read for one tile is there for the rest of the card — and for the
 *  next card. */
const reads = createColnectPhotoReads({ ask: askAssistantForColnectPhoto });

/** Pressing the *Colnect* link opens Colnect, which is where its challenge is answered. */
export const noteColnectOpened = () => reads.openedColnect();

/** Each picture's box. Fixed, so the panel keeps its place when the picture arrives; the two and their
 *  captions stay under half of an ordinary window's height, which is what lets the panel open above or
 *  below the spot rather than over it. */
const PICTURE_SIZE = "22rem";

/** The piece in hand, as the panel shows it beside Colnect's picture. */
export interface PanelScan {
  photoId: string;
  label: string;
}

/**
 * The piece's scan and **Colnect's picture of the suggested stamp, side by side** (#3788) — what hovering
 * a suggestion's *Photo* spot shows, in place of opening the page, looking and closing it.
 *
 * It is the content of that spot's tooltip, so it exists exactly while the pointer rests there: being
 * drawn is what asks for the picture, and being taken away is what stops asking.
 */
export function ColnectPhotoPanel({
  collectionId,
  colnectId,
  scan,
}: {
  collectionId: string;
  colnectId: string;
  /** Null for a piece with no picture left: Colnect's is then shown alone. */
  scan: PanelScan | null;
}) {
  const view = useSyncExternalStore(
    reads.subscribe,
    () => reads.view(colnectId),
    () => reads.view(colnectId)
  );
  useEffect(() => reads.look(colnectId), [colnectId]);

  return (
    <span style={{ display: "flex", gap: "0.625rem" }}>
      {scan && (
        <Picture
          src={photoFullUrl(collectionId, scan.photoId)}
          behind={photoThumbUrl(collectionId, scan.photoId)}
          caption={scan.label}
        />
      )}
      {view.state === "photo" ? (
        <ColnectPicture key={view.imageUrl} imageUrl={view.imageUrl} />
      ) : (
        <Picture caption="Colnect">{wordsFor(view)}</Picture>
      )}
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
  behind,
  caption,
  onError,
  children,
}: {
  src?: string;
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
        {src ? (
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
