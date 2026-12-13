"use client";

import { useState } from "react";
import type { SaleShareCopyView, SaleSharePieceView } from "@/lib/sale-share-choice";
import type { ScanningSetup } from "@/lib/scanning-profile";
import type { SaleShareLabels } from "@/lib/sale-share-labels";
import { SharePhotos } from "@/app/share/share-photos";
import { CopyViewer } from "./copy-viewer";

// **Every copy of a set, side by side** (#3120; the owner, 2026-12-13). A lot of a series is the whole
// run, and a buyer choosing between two runs has to see every stamp of each — not the first copy's
// scans with the rest behind a `+n`. So each copy is a column: its front over its back, then which
// stamp of the series it is and its own number. The lot is still picked whole, by the one radio under
// it: nothing here picks a copy.
//
// A copy filed under a stamp whose variant is not settled says so under its pictures (*Variant not
// determined*): per copy, because copies of one listing can differ in it.

/** The columns, one per copy. Clicking a picture opens that copy in the measuring viewer where it has
 *  a front or a back (#2898); a copy with only other scans keeps the plain lightbox. */
export function SetPieces({
  token,
  pieces,
  labels,
  onOpen,
}: {
  token: string;
  pieces: SaleSharePieceView[];
  labels: SaleShareLabels;
  onOpen: (copy: SaleShareCopyView) => void;
}) {
  return (
    <div className="ss-set">
      {pieces.map((piece) => (
        <div key={piece.label} className="ss-set-copy">
          <div className="ss-set-pics">
            {piece.photoIds.length > 0 ? (
              <SharePhotos
                base={`/api/s/${encodeURIComponent(token)}/photos`}
                photoIds={piece.photoIds}
                onOpen={piece.copy ? () => onOpen(piece.copy!) : undefined}
              />
            ) : (
              <span className="ts-choice-nopic">{labels.noScan}</span>
            )}
          </div>
          <div className="ss-set-cap">
            {piece.caption && <b>{piece.caption}</b>}
            <span>{piece.label}</span>
            {piece.unknownVariant && <UnknownVariant labels={labels} />}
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

/** A line with nothing to choose (#3120): its copies to look at, with the viewer of its own. */
export function OtherLinePieces({
  token,
  pieces,
  scanning,
  labels,
  language,
}: {
  token: string;
  pieces: SaleSharePieceView[];
  scanning: ScanningSetup;
  labels: SaleShareLabels;
  language: string;
}) {
  const [viewing, setViewing] = useState<SaleShareCopyView[] | null>(null);
  return (
    <>
      <SetPieces token={token} pieces={pieces} labels={labels} onOpen={(copy) => setViewing([copy])} />
      {viewing && (
        <CopyViewer
          token={token}
          copies={viewing}
          scanning={scanning}
          labels={labels}
          language={language}
          onClose={() => setViewing(null)}
        />
      )}
    </>
  );
}
