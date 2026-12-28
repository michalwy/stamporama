"use client";

import { useMemo, useState } from "react";
import type { SaleShareCopyView, SaleShareLineView } from "@/lib/sale-share-choice";
import type { ScanningSetup } from "@/lib/scanning-profile";
import { saleChoicePrompt } from "@/lib/sale-share-rules";
import type { SaleShareLabels } from "@/lib/sale-share-labels";
import { SharePhotos } from "@/app/share/share-photos";
import { openViewerAt, viewerTitle, type ViewerAt } from "@/lib/sale-share-viewer";
import { CopyViewer } from "./copy-viewer";
import { ChoiceViewer, type ViewerChoice } from "./choice-viewer";
import { useChoiceProgress } from "./confirm-choice";
import { SetPieces } from "./copy-pieces";
import { LeftOutPill, UnknownVariant } from "./copy-pills";

// **Which of these copies would you like?** (#699) — the buyer's half, and the only client code on
// this page.
//
// **The pictures are the control's whole point.** The three copies of a quantity listing are the
// same thing only as far as the listing was concerned: the centring, a corner perf, the exact shade
// differ, and none of that can be read out of words. So each option is its scans — enlarging on
// hover and opening the line's viewer on click (#666, #3150) — with the radio beside them rather than
// around them, because a picture that picked the copy when all the reader wanted was a closer look
// would be a picker that answers before it is asked. The viewer picks only on its own *Choose* button.
//
// **What it saves is the swap itself**, unlike the trade page's proposal (#658): the copies move and
// the line stops being pending the moment this lands. The buyer may change it until the parcel is
// packed, which is what the hint at the top of the page says (#2770), and the seller can override it afterwards
// — the parcel is still theirs to pack.
//
// **Nothing is picked until the buyer picks.** While nobody has chosen, the line names a set an
// automatic pick took (#697), and pre-selecting that one would present it as a decision the buyer
// had already taken part in.

type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "error"; message: string };

async function postChoice(
  token: string,
  lineId: string,
  offerSetId: string,
  failed: string
): Promise<string> {
  const res = await fetch(`/api/s/${encodeURIComponent(token)}/choice`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lineId, offerSetId }),
  });
  const data = await res.json().catch(() => ({}));
  // The server's reasons are English; the buyer reads the page's own words (#2759), and a closed
  // question is already said on the page by its notice.
  if (!res.ok) throw new Error(failed);
  return data.offerSetId as string;
}

export function LineSetChoice({
  token,
  line,
  open,
  language,
  labels,
  scanning,
}: {
  token: string;
  line: SaleShareLineView;
  /** The scales the page's pictures were taken at, for the viewer (#2898). */
  scanning: ScanningSetup;
  /** The page's language, for the prompt's wording. */
  language: string;
  labels: SaleShareLabels;
  open: boolean;
}) {
  const answered = line.options.find((option) => option.chosen) ?? null;
  const [picked, setPicked] = useState<string | null>(answered?.offerSetId ?? null);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  /** The confirm panel (#2910), told of each saved pick so its *no pick yet* warning stays true. */
  const progress = useChoiceProgress();
  /** The two copies side by side (#2898), null while closed. */
  const [comparing, setComparing] = useState<SaleShareCopyView[] | null>(null);
  /** Where the line's viewer stands (#3150), null while closed. */
  const [viewerAt, setViewerAt] = useState<ViewerAt | null>(null);
  const choices: ViewerChoice[] = useMemo(
    () => line.options.map((o) => ({ key: o.offerSetId, label: o.label, pieces: o.pieces })),
    [line.options]
  );
  const shapes = useMemo(
    () => choices.map((c) => ({ stamps: c.pieces.map((piece) => ({ canOpen: !!piece.copy })) })),
    [choices]
  );
  const chosenIndex = line.options.findIndex((o) => o.offerSetId === picked);
  /** The options put in the comparison, in the order pressed, at most two. Offered only where every option
   *  is one copy with a picture: two sets of a series are not two things to put side by side. */
  const [ticked, setTicked] = useState<string[]>([]);
  const comparable =
    line.options.length > 1 && line.options.every((option) => option.copies.length === 1);
  const tickedCopies = ticked.flatMap((id) => line.options.find((o) => o.offerSetId === id)?.copies ?? []);

  function toggleTick(offerSetId: string) {
    setTicked((current) =>
      current.includes(offerSetId)
        ? current.filter((id) => id !== offerSetId)
        : // A third tick takes the place of the oldest, so the pair is always the last two asked for.
          [...current, offerSetId].slice(-2)
    );
  }

  /** The line's viewer, opened on the choice whose picture was clicked: a set whole, a copy on
   *  itself (#3150). */
  function openChoice(index: number) {
    const at = openViewerAt(shapes, index);
    if (at) setViewerAt(at);
  }

  async function save(offerSetId: string) {
    const previous = picked;
    // Moved before the write comes back: a pick that waited reads as a pick that did not register,
    // and the buyer presses it again.
    setPicked(offerSetId);
    setState({ kind: "saving" });
    try {
      const saved = await postChoice(token, line.lineId, offerSetId, labels.saveFailed);
      setPicked(saved);
      setState({ kind: "saved" });
      progress?.markAnswered(line.lineId);
    } catch (error) {
      // Back to what the server last said, so the page does not keep a choice the order never took.
      setPicked(previous);
      setState({
        kind: "error",
        message: error instanceof Error ? error.message : labels.saveFailed,
      });
    }
  }

  // The question and the hint are said once, at the top of the page (#2770); a row speaks only when
  // it has a single copy to confirm.
  const prompt = saleChoicePrompt(line.options.length, language);

  return (
    <div className="ts-choice">
      {prompt && <p className="ts-choice-prompt">{prompt}</p>}

      <div className="ts-choice-opts">
        {line.options.map((option, optionIndex) => {
          const isPicked = picked === option.offerSetId;
          const isTicked = ticked.includes(option.offerSetId);
          return (
            <div
              key={option.offerSetId}
              className="ts-choice-opt"
              data-picked={isPicked ? "true" : undefined}
              data-closed={open ? undefined : "true"}
              // A single copy not found (#3162) or damaged (#3718) at the packing table is framed in the error colour;
              // a set's copies say it in their own columns.
              data-missing={
                option.pieces.length === 1 && (option.pieces[0].missing || option.pieces[0].damaged)
                  ? "true"
                  : undefined
              }
            >
              <div className="ts-choice-pics">
                {/* On the picture rather than beside the radio (#2897): a caption there widened the
                    frame past its pictures. */}
                {(isPicked || comparable) && (
                  // One row for both pills (#2922): each in its own corner while they fit, and
                  // Compare wraps under the badge when they do not, so neither ever covers the other.
                  <div className="ss-pic-badges">
                    {isPicked && <span className="ss-answered">✓ {labels.picked}</span>}
                    {comparable && (
                      // On the picture, never beside the radio (#2909): a tick there read as the
                      // choice itself. A text button that says what it does, and what it did once
                      // pressed.
                      <button
                        type="button"
                        className="ss-compare-btn"
                        aria-pressed={isTicked}
                        data-on={isTicked ? "true" : undefined}
                        onClick={() => toggleTick(option.offerSetId)}
                        aria-label={`${isTicked ? labels.inComparison : labels.compare} ${option.label}`}
                      >
                        <span aria-hidden="true">⇄</span>{" "}
                        {isTicked ? (
                          <>
                            {labels.inComparison}{"\u00a0"}<span aria-hidden="true">✕</span>
                          </>
                        ) : (
                          labels.compare
                        )}
                      </button>
                    )}
                  </div>
                )}
                {option.pieces.length > 1 ? (
                  // A set of several copies shows every one of them (#3120), a column each; the lot
                  // is still picked whole by the radio below.
                  <SetPieces
                    token={token}
                    pieces={option.pieces}
                    labels={labels}
                    onOpen={() => openChoice(optionIndex)}
                  />
                ) : (
                  <SharePhotos
                    base={`/api/s/${encodeURIComponent(token)}/photos`}
                    photoIds={option.photoIds}
                    // A copy with a front or back opens in the line's viewer; one whose pictures are
                    // other scans only keeps the plain lightbox.
                    onOpen={
                      option.copies.length > 0 && option.pieces.length === 1
                        ? () => openChoice(optionIndex)
                        : undefined
                    }
                  />
                )}
                {option.pieces.length <= 1 && option.photoIds.length === 0 && (
                  // Said rather than left as a gap: a copy with no scan is a copy the buyer cannot
                  // judge, and knowing that is itself worth knowing.
                  <span className="ts-choice-nopic">{labels.noScan}</span>
                )}
              </div>
              <div className="ss-opt-foot">
              {open ? (
                <label className="ts-choice-pick">
                  <input
                    type="radio"
                    name={`ss-choice-${line.lineId}`}
                    checked={isPicked}
                    disabled={state.kind === "saving"}
                    onChange={() => void save(option.offerSetId)}
                  />
                  {option.label}
                </label>
              ) : (
                // Closed (#2828): no radio at all, so nothing looks like it could still be pressed;
                // the copy's number stays, and the pick keeps its badge.
                <span className="ts-choice-pick ss-choice-closed">{option.label}</span>
              )}
              {/* A set's copies say it under their own column; a single copy says it here (#3120). */}
              {option.pieces.length === 1 && option.pieces[0].unknownVariant && (
                <UnknownVariant labels={labels} />
              )}
              {option.pieces.length === 1 && <LeftOutPill piece={option.pieces[0]} labels={labels} />}
              </div>
            </div>
          );
        })}
      </div>

      {tickedCopies.length === 2 && (
        // At the bottom of the window while two copies wait (#2909), so the next step is in sight
        // wherever the buyer scrolled to.
        <div className="ss-compare-bar">
          <span>
            {labels.comparing
              .replace("{a}", tickedCopies[0].label)
              .replace("{b}", tickedCopies[1].label)}
          </span>
          <span className="ss-compare-gap" />
          <button type="button" className="ss-btn" onClick={() => setTicked([])}>
            {labels.clearCompare}
          </button>
          <button
            type="button"
            className="ss-btn ss-btn-primary"
            onClick={() => setComparing(tickedCopies)}
          >
            {labels.compareBoth}
          </button>
        </div>
      )}

      {comparing && (
        <CopyViewer
          token={token}
          copies={comparing}
          scanning={scanning}
          labels={labels}
          language={language}
          onClose={() => setComparing(null)}
        />
      )}

      {viewerAt && (
        <ChoiceViewer
          token={token}
          title={viewerTitle(line.stamps)}
          choices={choices}
          start={viewerAt}
          chosen={chosenIndex >= 0 ? chosenIndex : null}
          // The same save as the radio, and only while the radio is offered.
          onChoose={open ? (index) => void save(line.options[index].offerSetId) : undefined}
          saving={state.kind === "saving"}
          saveNote={
            state.kind === "saved"
              ? { text: labels.saved, bad: false }
              : state.kind === "error"
                ? { text: state.message, bad: true }
                : null
          }
          scanning={scanning}
          labels={labels}
          language={language}
          onClose={() => setViewerAt(null)}
        />
      )}

      {state.kind !== "idle" && (
        <span className={state.kind === "error" ? "ts-fb-state ts-fb-bad" : "ts-fb-state"}>
          {state.kind === "error"
            ? state.message
            : state.kind === "saving"
              ? labels.saving
              : labels.saved}
        </span>
      )}
    </div>
  );
}
