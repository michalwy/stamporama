"use client";

import { useCallback, useRef, useState } from "react";
import {
  atSameScale,
  carryView,
  fitAt,
  pairedFitScales,
  type PairedLayout,
  type PictureSize,
} from "@/lib/compare-scale";
import { fitScale, type Viewport, type ViewportSize } from "@/lib/scan-viewport";
import type { ViewerPairing } from "./tile-zoom-view";

// Two viewers of the tile viewer drawn as a pair (#1641): what each reports, what *Fit* means in
// each, and — while linked — each move carried to the other. Moved out of *Compare with the copies
// you hold* so the buyer's copy choice page can pair two of its copies the same way (#2898). The keys
// keep that dialog's names: `piece` is the left viewer, `held` the right.

export type PairKey = "piece" | "held";

interface ReportedLayout {
  photoId: string;
  picture: PictureSize;
  viewport: ViewportSize;
}

type Incoming = NonNullable<ViewerPairing["incoming"]>;

const OTHER: Record<PairKey, PairKey> = { piece: "held", held: "piece" };

/**
 * The two viewers' pairing (#1641): what each reports, what *Fit* means in each, and — while linked —
 * each move carried to the other. The arithmetic is `compare-scale.ts`'s; this only holds the two
 * layouts it needs.
 */
export function useViewerPair(
  dpiByPhoto: Map<string, number | null>,
  linked: boolean,
) {
  const [layouts, setLayouts] = useState<
    Record<PairKey, ReportedLayout | null>
  >({
    piece: null,
    held: null,
  });
  const [incoming, setIncoming] = useState<Record<PairKey, Incoming | null>>({
    piece: null,
    held: null,
  });
  const [keys, setKeys] = useState<PairKey>("piece");
  const seqRef = useRef(0);

  const paired = useCallback(
    (
      key: PairKey,
      all: Record<PairKey, ReportedLayout | null>,
    ): PairedLayout | null => {
      const layout = all[key];
      if (!layout) return null;
      return {
        picture: layout.picture,
        viewport: layout.viewport,
        dpi: dpiByPhoto.get(layout.photoId) ?? null,
      };
    },
    [dpiByPhoto],
  );

  /** What *Fit* means in each, from both layouts — the pair's scale, or each viewer's own. */
  const fitsOf = useCallback(
    (all: Record<PairKey, ReportedLayout | null>) => {
      const piece = paired("piece", all);
      const held = paired("held", all);
      const shared = piece && held ? pairedFitScales(piece, held) : null;
      return {
        piece,
        held,
        shared: shared ? { piece: shared.a, held: shared.b } : null,
      };
    },
    [paired],
  );

  const onPieceLayout = useCallback((layout: ReportedLayout | null) => {
    setLayouts((all) =>
      sameLayout(all.piece, layout) ? all : { ...all, piece: layout },
    );
  }, []);
  const onHeldLayout = useCallback((layout: ReportedLayout | null) => {
    setLayouts((all) =>
      sameLayout(all.held, layout) ? all : { ...all, held: layout },
    );
  }, []);

  const carry = useCallback(
    (from: PairKey, move: { view: Viewport; fitted: boolean }) => {
      if (!linked) return;
      const to = OTHER[from];
      const target = layouts[to];
      const fits = fitsOf(layouts);
      const source = fits[from];
      const dest = fits[to];
      if (!source || !dest || !target) return;
      const fitIn = (key: PairKey, layout: PairedLayout) =>
        fits.shared?.[key] ?? fitScale(layout.picture, layout.viewport);
      const view = move.fitted
        ? fitAt(dest.picture, dest.viewport, fitIn(to, dest))
        : carryView(
            move.view,
            { ...source, fit: fitIn(from, source) },
            { ...dest, fit: fitIn(to, dest) },
          );
      seqRef.current += 1;
      const next: Incoming = {
        seq: seqRef.current,
        photoId: target.photoId,
        view,
        fitted: move.fitted,
      };
      setIncoming((all) => ({ ...all, [to]: next }));
    },
    [fitsOf, layouts, linked],
  );
  const onPieceMove = useCallback(
    (move: { view: Viewport; fitted: boolean }) => carry("piece", move),
    [carry],
  );
  const onHeldMove = useCallback(
    (move: { view: Viewport; fitted: boolean }) => carry("held", move),
    [carry],
  );

  const fits = fitsOf(layouts);
  const both = fits.piece !== null && fits.held !== null;
  const unknown = !both
    ? ""
    : fits.piece!.dpi === null && fits.held!.dpi === null
      ? "neither picture's scan resolution is known"
      : fits.piece!.dpi === null
        ? "this piece's scan resolution is not known"
        : "your copy's picture has no known scan resolution";

  return {
    pairing: {
      piece: {
        fitScale: fits.shared?.piece ?? null,
        incoming: incoming.piece,
        onLayout: onPieceLayout,
        onMove: onPieceMove,
        keys: keys === "piece",
      },
      held: {
        fitScale: fits.shared?.held ?? null,
        incoming: incoming.held,
        onLayout: onHeldLayout,
        onMove: onHeldMove,
        keys: keys === "held",
      },
    } satisfies Record<PairKey, ViewerPairing>,
    /** Both viewers are up — the only case the scale is a claim about anything. */
    both,
    /** Whether the two are at one scale, or null while there are not two viewers to compare. */
    same: both ? atSameScale(fits.piece!, fits.held!) : null,
    /** Which picture's resolution is missing, worded for the footer. */
    unknown,
    setKeys,
    /** A viewer about to show another picture: a move carried for the last one is dropped. */
    forget: (key: PairKey) => setIncoming((all) => ({ ...all, [key]: null })),
  };
}

function sameLayout(
  a: ReportedLayout | null,
  b: ReportedLayout | null,
): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.photoId === b.photoId &&
    a.picture.width === b.picture.width &&
    a.picture.height === b.picture.height &&
    a.viewport.width === b.viewport.width &&
    a.viewport.height === b.viewport.height
  );
}
