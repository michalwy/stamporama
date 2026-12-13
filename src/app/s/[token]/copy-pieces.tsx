"use client";

import { useState } from "react";
import type { SaleSharePieceView } from "@/lib/sale-share-choice";
import type { ScanningSetup } from "@/lib/scanning-profile";
import type { SaleShareLabels } from "@/lib/sale-share-labels";
import { openViewerAt, type ViewerAt } from "@/lib/sale-share-viewer";
import { SharePhotos } from "@/app/share/share-photos";
import { ChoiceViewer } from "./choice-viewer";

// **Every copy of a set, side by side** (#3120; the owner, 2026-12-13). A lot of a series is the whole
// run, and a buyer choosing between two runs has to see every stamp of each — not the first copy's
// scans with the rest behind a `+n`. So each copy is a column: its front over its back, then which
// stamp of the series it is and its own number. The lot is still picked whole, by the one radio under
// it: nothing here picks a copy.
//
// A copy filed under a stamp whose variant is not settled says so under its pictures (*Variant not
// determined*): per copy, because copies of one listing can differ in it. A copy not found at the
// packing table (#3162) says *Not found*, framed in the error colour.

/** The columns, one per copy. Clicking a picture opens the line's viewer on the whole set (#3150)
 *  where the copy has a front or a back; a copy with only other scans keeps the plain lightbox. */
export function SetPieces({
  token,
  pieces,
  labels,
  onOpen,
}: {
  token: string;
  pieces: SaleSharePieceView[];
  labels: SaleShareLabels;
  onOpen: () => void;
}) {
  return (
    <div className="ss-set">
      {pieces.map((piece) => (
        <div key={piece.label} className="ss-set-copy" data-missing={piece.missing ? "true" : undefined}>
          <div className="ss-set-pics">
            {piece.photoIds.length > 0 ? (
              <SharePhotos
                base={`/api/s/${encodeURIComponent(token)}/photos`}
                photoIds={piece.photoIds}
                onOpen={piece.copy ? () => onOpen() : undefined}
              />
            ) : (
              <span className="ts-choice-nopic">{labels.noScan}</span>
            )}
          </div>
          <div className="ss-set-cap">
            {piece.caption && <b>{piece.caption}</b>}
            <span>{piece.label}</span>
            {piece.unknownVariant && <UnknownVariant labels={labels} />}
            {piece.missing && <MissingPill labels={labels} />}
          </div>
        </div>
      ))}
    </div>
  );
}

/** *Variant not determined* (#3120): a dashed pill, quieter than a warning — it is a fact about the
 *  copy, not a fault. */
export function UnknownVariant({ labels }: { labels: SaleShareLabels }) {
  return <span className="ss-unk">? {labels.unknownVariant}</span>;
}

/** *Not found* (#3162): the copy was not found at the packing table. Solid, in the error colours —
 *  louder than *Variant not determined*, because it is about what the buyer will receive. */
export function MissingPill({ labels }: { labels: SaleShareLabels }) {
  return <span className="ss-miss">✕ {labels.missingPill}</span>;
}

/** A line with nothing to choose (#3120): its copies to look at, in the line's viewer (#3150) — the
 *  whole set and each stamp alone, with nothing to step to and nothing to pick. */
export function OtherLinePieces({
  token,
  title,
  pieces,
  scanning,
  labels,
  language,
}: {
  token: string;
  /** The line's stamp names, for the viewer's title. */
  title: string;
  pieces: SaleSharePieceView[];
  scanning: ScanningSetup;
  labels: SaleShareLabels;
  language: string;
}) {
  const [viewing, setViewing] = useState<ViewerAt | null>(null);
  const shapes = [{ stamps: pieces.map((piece) => ({ canOpen: !!piece.copy })) }];
  return (
    <>
      <SetPieces token={token} pieces={pieces} labels={labels} onOpen={() => setViewing(openViewerAt(shapes, 0))} />
      {viewing && (
        <ChoiceViewer
          token={token}
          title={title}
          choices={[{ key: "line", label: pieces.map((piece) => piece.label).join(" · "), pieces }]}
          start={viewing}
          chosen={null}
          scanning={scanning}
          labels={labels}
          language={language}
          onClose={() => setViewing(null)}
        />
      )}
    </>
  );
}
