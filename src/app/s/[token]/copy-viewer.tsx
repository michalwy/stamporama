"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { DIALOG_MAX_HEIGHT, DIALOG_MAX_WIDTH, DialogShell } from "@/app/dialog-shell";
import { pictureDpi } from "@/lib/compare-scale";
import type { ScanningSetup } from "@/lib/scanning-profile";
import type { SaleShareCopyView } from "@/lib/sale-share-choice";
import type { SaleShareLabels } from "@/lib/sale-share-labels";
import { viewerWords } from "@/lib/viewer-words";
import { TileZoomView, type ZoomSide } from "@/app/c/[collectionSlug]/shared/tile-zoom-view";
import { useViewerPair, type PairKey } from "@/app/c/[collectionSlug]/shared/use-viewer-pair";

// **A copy looked at properly** (#2898) — the app's own viewer, on the buyer's page.
//
// Two copies open side by side from *Compare*; a click on a picture opens the line's own viewer
// (`choice-viewer.tsx`, #3150), which draws one copy with the same viewer and the helpers below. Either way it is
// the tile viewer the collector measures with (`TileZoomView`), handed the token's photo route and
// told it is **look only**: the sides, the zoom, and the Ruler, Size, Perforation and Watermark
// tools, but none of the marks or the snapshot — those are the collector's and the only part of the
// viewer that writes. Nothing a buyer does here is stored or sent anywhere.
//
// **Two copies are drawn at one scale** where both pictures' scales are known, by the pairing
// *Compare with the copies you hold* uses (`useViewerPair`): equal sizes on screen are equal sizes on
// paper, which is the point of putting two copies of one stamp next to each other.
//
// **Measuring is for a mouse.** On a touch screen the viewers stack and keep the zoom and the sides;
// the tools are left out, since a mark placed by a fingertip gives a figure more precise-looking than
// it is (the owner, 2026-12-08).

/** The sides of one copy as the viewer takes them; a side that cannot be measured has no frame, and
 *  `measure` false drops every frame — touch screens. */
export function zoomSides(copy: SaleShareCopyView, labels: SaleShareLabels, measure: boolean): ZoomSide[] {
  return copy.sides.map((side) => ({
    side: side.side,
    label: side.side === "front" ? labels.front : labels.back,
    photoId: side.photoId,
    box: null,
    frame: measure ? side.frame : null,
    turn: 0,
    sheetId: null,
    scanningProfileId: side.scanningProfileId,
  }));
}

/** Whether the pointer is a fine one — a mouse or a pen — as opposed to a finger. Read after mount, so
 *  the server's render and the first client render agree. */
export function useFinePointer(): boolean {
  const [fine, setFine] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(pointer: fine)");
    const coarse = window.matchMedia("(pointer: coarse)");
    const update = () => setFine(query.matches && !coarse.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return fine;
}

/** The scales as the page names them. They go out under plain English names (*Scan*, *Stated
 *  resolution*); the page says them in its own language (#2913). A stated resolution is the one whose
 *  id is its dpi. */
export function useLocalScanning(scanning: ScanningSetup, labels: SaleShareLabels): ScanningSetup {
  return useMemo(
    (): ScanningSetup => ({
      ...scanning,
      profiles: scanning.profiles.map((profile) => ({
        ...profile,
        name: profile.id.startsWith("dpi:") ? labels.scaleStated : labels.scaleScan,
      })),
    }),
    [scanning, labels]
  );
}

export function CopyViewer({
  token,
  copies,
  scanning,
  labels,
  language,
  onClose,
}: {
  token: string;
  /** The page's language, for the viewer's own words (#2913). */
  language: string;
  /** One copy, or the two to compare. */
  copies: SaleShareCopyView[];
  scanning: ScanningSetup;
  labels: SaleShareLabels;
  onClose: () => void;
}) {
  const measure = useFinePointer();
  const photoBase = `/api/s/${encodeURIComponent(token)}/photos`;
  const pairedKeys: PairKey[] = ["piece", "held"];
  const words = useMemo(() => viewerWords(language), [language]);
  const localScanning = useLocalScanning(scanning, labels);

  // What each picture's scale says, for the pair's one scale. A side without a frame cannot be
  // measured and is not drawn to scale either.
  const dpiByPhoto = useMemo(() => {
    const dpi = new Map<string, number | null>();
    for (const copy of copies) {
      for (const side of copy.sides) {
        dpi.set(
          side.photoId,
          side.frame && side.scanningProfileId
            ? pictureDpi(scanning, { scanningProfileId: side.scanningProfileId })
            : null
        );
      }
    }
    return dpi;
  }, [copies, scanning]);
  const pair = useViewerPair(dpiByPhoto, false);
  const two = copies.length === 2;

  if (typeof document === "undefined") return null;
  return createPortal(
    <DialogShell
      title={copies.map((copy) => copy.label).join(" · ")}
      onClose={onClose}
      maxWidth={DIALOG_MAX_WIDTH}
      height={DIALOG_MAX_HEIGHT}
    >
      <div className="ss-viewer" data-two={two ? "true" : undefined}>
        {copies.map((copy, index) => (
          <div key={copy.label || index} className="ss-viewer-pane">
            {two && <p className="ss-viewer-label">{copy.label}</p>}
            <TileZoomView
              collectionId=""
              photoBase={photoBase}
              lookOnly
              words={words}
              largeWindow
              sides={zoomSides(copy, labels, measure)}
              position={index}
              scanning={localScanning}
              subject="photo"
              pairing={two ? pair.pairing[pairedKeys[index]] : undefined}
            />
          </div>
        ))}
      </div>
      {two && pair.same !== null && (
        <p className="ss-viewer-note">{pair.same ? labels.sameScale : labels.notSameScale}</p>
      )}
    </DialogShell>,
    document.body
  );
}
