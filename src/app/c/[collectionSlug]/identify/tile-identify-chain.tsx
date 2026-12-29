"use client";

import type { ScanningSetup } from "@/lib/scanning-profile";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { replacementKeys } from "@/app/c/[collectionSlug]/inventory/replacements/record-replacement-dialog";
import {
  CandidateStampsPicker,
  pickedSetLabel,
} from "@/app/c/[collectionSlug]/inventory/candidate-stamps-picker";
import { invalidateWithoutActionItems } from "@/app/c/[collectionSlug]/action-items-refresh";
import type { CollectionAreaData } from "@/lib/areas";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import type { StampConditionData } from "@/lib/conditions";
import type { LocationData } from "@/lib/locations";
import {
  StampPickerBrowser,
} from "@/app/c/[collectionSlug]/inventory/stamp-picker-browser";
import {
  pickedCatalogLabels,
  pickedChipLabels,
  type PickedStamp,
} from "@/app/c/[collectionSlug]/inventory/stamp-picker-shared";
import {
  PieceStampsPicker,
  type ItemStampRow,
} from "@/app/c/[collectionSlug]/inventory/item-stamps-field";
import { useCollectionFormats } from "@/app/c/[collectionSlug]/inventory/use-inventory-query";
import type { CatalogLabelSubject } from "@/lib/area-vendor";
import { describesMoreThanTheStamp } from "@/lib/item-stamp-entries";
import {
  carriedStampAnswers,
  stampAnswers,
  type CarriedStampAnswer,
} from "@/lib/tile-identify-history";
import { rowsInTickOrder } from "@/lib/item-stamp-additions";
import type { IdentifyAs } from "@/lib/piece-valuation";
import { useAreaVendorMaps, type AreaVendorMaps } from "../shared/use-area-vendor-maps";
import { TileStampsDialog } from "./tile-stamps-dialog";
import {
  IntakeConditionDialog,
  pickedSelection,
  type CarriedStampLine,
  type IntakeConditionDialogProps,
  type PendingSelection,
} from "../shared/intake-condition-dialog";
import { IdentifiedPieceAside, type IdentifiedPiece } from "../shared/tile-zoom-view";
import {
  ReferenceCompareDialog,
  piecePictures,
  type ReferenceSubject,
} from "../shared/reference-compare-dialog";
import type { ScanTileData } from "@/lib/scan-sheets";
import type { ArrivingCopy } from "@/lib/arriving-copy";
import type { ScanActionState, TilesOutcomeActionState } from "@/app/actions/scans";
import type { IntakeWriteScope } from "@/app/c/[collectionSlug]/purchases/[purchaseId]/lot-copies-keys";
import type { IdentifyHistoryAnswers } from "@/lib/tile-identify-history";
import type { TileStampPick } from "./tile-identify-dialog";
import type { IssueListItem } from "@/lib/issues";
import { IssueRunDialog } from "../issue-run/issue-run-dialog";
import { AiPickerHint } from "./ai-picker-hint";
import {
  runBackTarget,
  runCorrectionFormFields,
  runCorrectionOf,
  tileIdentifiesThroughRun,
} from "@/lib/issue-run";

/**
 * The chain a **scan tile** is identified through (#567): the stamp picker, then the identify screen
 * and the write at the end of it — including a repeat off the identification history (#757, #595
 * before it) and *Identify again* (#584).
 *
 * **The identify screen is the run** (`IssueRunDialog`, #3216–#3218): a stamp picked for the ticked
 * tiles opens it whether one tile is ticked or several, and one tile is a run with one row. The
 * condition step (`IntakeConditionDialog`) is what a piece (#2401) and a copy that carries more than
 * its stamp (#750) are identified through — always one tile.
 *
 * It was moved out of `purchase-detail-panel.tsx` by #725, for a Card scans screen that ran it with
 * no order behind it; that screen was retired onto opening balances (#1326), and the chain stays its
 * own module because it is one.
 *
 * The chain owns no writing. `run` is the caller's — the purchase screen's version refreshes the
 * order and invalidates its copy pages — so what happens after a copy is created stays where the
 * knowledge of it is.
 */

/**
 * A correction in flight: which tile is being identified again, and what its copy answers **now**.
 *
 * The prefill is built where the tile is — from `ScanTileData.item`, which the scans card already
 * holds — rather than fetched at the far end of the chain: it is the copy as the strip last read it,
 * and a second read three dialogs later would be a second answer to a question already in hand.
 * `stampId` rides along for the picker's *current* mark, so the tree says where the copy already
 * sits instead of leaving the collector to check it on the other side of the screen.
 */
interface TileCorrection {
  tileId: string;
  /** The copy the tile already became — the piece being re-identified, so never one of the held
   * copies it is compared with (#1207). */
  itemId: string;
  stampId: string;
  prefill: NonNullable<IntakeConditionDialogProps["prefill"]>;
}

/**
 * One stamp on the piece being identified (#750) — a row of the stamp editor the copy dialog uses
 * (#746), carried through the chain.
 *
 * It is named in one of two ways, and resolved to a label only where the vendor maps are: `picked`
 * when the stamp came off the picker (which already words it), `subject` when it came off a copy —
 * a correction, or a repeat off the history — which holds the numbers raw.
 */
interface PieceStampDraft {
  key: string;
  stampId: string;
  quantity: number;
  /** The component's format, `""` for a single. */
  formatId: string;
  picked?: PickedStamp;
  subject?: CatalogLabelSubject;
}

function draftsFromAnswers(answers: readonly CarriedStampAnswer[]): PieceStampDraft[] | null {
  if (answers.length === 0) return null;
  return answers.map((answer, i) => ({
    key: `carried-${i}-${answer.stampId}-${answer.formatId}`,
    stampId: answer.stampId,
    quantity: answer.quantity,
    formatId: answer.formatId,
    subject: answer.subject,
  }));
}

/** A draft's stamp as the editor's rows draw one — the picker's own words where there are some. */
function pickedOf(draft: PieceStampDraft, maps: AreaVendorMaps): PickedStamp {
  if (draft.picked) return draft.picked;
  const subject = draft.subject;
  return {
    stampId: draft.stampId,
    ...(subject
      ? pickedCatalogLabels(
          subject.catalogNumbers,
          maps.vendorMapFor(subject.areaId, subject.issueId),
          subject.areaId ? (maps.primaryVendorByArea.get(subject.areaId) ?? null) : null
        )
      : { catalogLabels: [] }),
    name: subject?.name ?? null,
    secondary: null,
    unknownVariant: false,
  };
}

/** The stamp a selection names, as the editor's summary shape — a candidate pressed off a
 * shortlist, a repeat's leading stamp. Its chips when the step that chose it had them (#1525);
 * otherwise the label is the whole of what is known, so it stands as the name. */
function pickedFromSelection(
  selection: Extract<PendingSelection, { kind: "stamp" }>
): PickedStamp {
  const chips = selection.chips ?? [];
  if (chips.length === 0 && !selection.name) {
    return {
      stampId: selection.stampId,
      catalogLabels: [],
      name: selection.label,
      secondary: null,
      unknownVariant: false,
    };
  }
  return {
    stampId: selection.stampId,
    catalogLabels: chips.map((c) => c.label),
    primaryFirst: chips[0]?.primary ?? false,
    name: selection.name ?? null,
    secondary: null,
    unknownVariant: false,
  };
}

/** Which dialog of the chain is up. `picker` picks the stamp; `condition` is the condition step, kept
 * by a piece and by a copy that carries more than its stamp, a correction of either included — one
 * tile each (#3216, #3217, #3218); `piece-picker` is *Identify as a piece*'s picker, ticking every
 * stamp on it (#2401); `issue-picker` browses for a checklist (#1220, #1225); `issue-run` is the run
 * itself — the stamps of a checklist over several tiles, or one stamp over one tile or several
 * (#3008, #3216), a repeat off the history and a set of possible stamps included (#3217), and a
 * loose stamp's correction as its one row (#3218). */
export type TileStep = "none" | "picker" | "piece-picker" | "condition" | "issue-picker" | "issue-run";

/** The checklist a run is built on (#1225), and the issue row it was picked from. */
export interface TileRunChecklist {
  /** Null for a run of one stamp. */
  checklistId: string | null;
  issue: IssueListItem | null;
  /**
   * Tiles identified as **one stamp** — one tile or several (#3008, #3216) — go through the run's
   * form rather than the condition step's single answer, so each copy can have its own details: the
   * series view, every tile on this stamp, one row for one tile.
   */
  oneStampId?: string;
  /**
   * The run was opened from an AI action (#3433) — *Identify as the set…* or *Its stamps, as the AI
   * read them* — so it starts placed by the AI's reads, in catalogue order (#3411, #3417). Absent for
   * a checklist picked by hand, which starts as it always did (#1526), in tick order.
   */
  openedFromAi?: true;
}

/** Where the chain is and what it is carrying. Held by {@link useTileIdentifyChain} and handed
 * straight to {@link TileIdentifyChainDialogs}; the three fields a screen actually reads are the
 * handlers at the bottom, which are what `ScansCard` takes. */
export interface TileIdentifyChainState {
  tileStep: TileStep;
  setTileStep: (step: TileStep) => void;
  tileIntake: IdentifiedPiece[];
  setTileIntake: (pieces: IdentifiedPiece[]) => void;
  tileSelection: PendingSelection | null;
  setTileSelection: (selection: PendingSelection | null) => void;
  tileRepeat: IdentifyHistoryAnswers | null;
  setTileRepeat: (answers: IdentifyHistoryAnswers | null) => void;
  /** Whether the tile is being identified as a loose stamp or as a piece (#2401). */
  tileIdentifyAs: IdentifyAs;
  tileCorrection: TileCorrection | null;
  setTileCorrection: (correction: TileCorrection | null) => void;
  /** Every stamp on the piece (#750), or null for a piece that is simply the stamp picked. */
  tileStamps: PieceStampDraft[] | null;
  setTileStamps: (stamps: PieceStampDraft[] | null) => void;
  /** The picker's own summary of the stamp picked, so the editor's first row is worded as the picker
   * worded it. Null on every route that skipped the picker. */
  tileLeadPick: PickedStamp | null;
  setTileLeadPick: (picked: PickedStamp | null) => void;
  /** The checklist a run is being identified as (#1225), once picked, and the issue row it was
   * picked from. */
  tileRunChecklist: TileRunChecklist | null;
  setTileRunChecklist: (picked: TileRunChecklist | null) => void;
  /** How to get back to the tile dialog a stamp was picked in (#3236) — set only when the chain
   * was entered with the stamp already known, off that dialog's *It could be* shortlist. */
  tileBackToDialog: (() => void) | null;
  resetTileIntake: () => void;
  /** What `ScansCard.onIdentifyTiles` is given. `backToDialog` reopens the tile dialog the pick was
   * made in, for *Back* on the step the pick leads to (#3236). */
  onIdentifyTiles: (
    pieces: IdentifiedPiece[],
    pick?: TileStampPick,
    backToDialog?: () => void
  ) => void;
  /** What `ScansCard.onIdentifyAsPiece` is given (#2401) — one tile, identified as a piece. */
  onIdentifyAsPiece: (pieces: IdentifiedPiece[]) => void;
  /** What `ScansCard.onIdentifyIssueRun` is given (#1220) — the run, in the order it was ticked.
   * With `on`, the checklist is already chosen (#3412, a set on the card's AI band) and the run
   * opens on it, skipping the picker. */
  onIdentifyIssueRun: (pieces: IdentifiedPiece[], on?: TileRunChecklist) => void;
  /** What `ScansCard.onReidentifyTile` is given. */
  onReidentifyTile: (piece: IdentifiedPiece, copy: NonNullable<ScanTileData["item"]>) => void;
  /** What `ScansCard.onRepeatIdentification` is given (#757) — a row of the history, pressed. */
  onRepeatIdentification: (answers: IdentifyHistoryAnswers, pieces: IdentifiedPiece[]) => void;
}

export function useTileIdentifyChain(input: {
  /** The screen's own error slot, cleared as the chain opens and moves. Shared rather than owned
   * here, because the write at the end is the caller's `run` and its refusal has to land in the
   * same place every other refusal on that screen does. */
  setError: (message: string | undefined) => void;
}): TileIdentifyChainState {
  const { setError } = input;
  /**
   * Identifying a scan tile into a **new copy** (#567), which since #586 is the order's job rather
   * than a lot card's — the card the tile came from belongs to the parcel, so the chain that turns
   * one of its tiles into a copy has to start here.
   *
   * It is the same picker → condition chain every other intake goes through, deliberately: a second
   * pair of those dialogs would be a second set of remembered choices. What rides with it is the
   * tile and, once the condition step asks it, **which lot** the copy belongs to — the one question
   * the re-parenting left to be answered at identification, where it is answerable at all.
   */
  const [tileStep, setTileStep] = useState<TileStep>("none");
  /**
   * The pieces this identification is about — one, or a whole run ticked on the strip (#596).
   *
   * A **list** rather than a piece, all the way down the chain, because with several ticked there is
   * no single piece the step is about and picking the first to stand for the rest is exactly the
   * mistake the aside exists to prevent. One tile is a list of one, so there is one path and not two.
   */
  const [tileIntake, setTileIntake] = useState<IdentifiedPiece[]>([]);
  const [tileSelection, setTileSelection] = useState<PendingSelection | null>(null);
  /**
   * The answers of the identification being **repeated** (#757), in the fields of the condition
   * step, for the tile they are being repeated onto. Non-null only on the repeat path — the
   * ordinary picker → condition chain must keep arriving at the remembered defaults and nothing
   * else.
   *
   * Nothing here remembers *which* identification is repeatable any more, and that is #757's whole
   * change: the history is the screen's consumed tiles, read from the same batches the strip draws,
   * so it survives the reload that #595's one-deep screen state did not — which is exactly the
   * sitting a half-worked card is returned to.
   */
  const [tileRepeat, setTileRepeat] = useState<IdentifyHistoryAnswers | null>(null);
  /**
   * **Loose stamp or piece** (#2401), decided before the chain starts and held through it. The
   * ordinary identification is a loose stamp's only — no further stamps, no format of a kind — and a
   * cover or a fragment is identified through *Identify as a piece*, whose picker ticks every stamp
   * on it and whose condition step opens as a piece's. A correction follows what the copy is.
   */
  const [tileIdentifyAs, setTileIdentifyAs] = useState<IdentifyAs>("loose");
  /**
   * The tile whose identification is being **corrected** — *Identify again* on a tile that already
   * became a copy. Null on every ordinary intake, and what it changes is only the chain's two ends:
   * the last step opens on the copy's own answers instead of the remembered defaults, and the
   * submit re-answers that copy instead of creating one. The last step is the identification's own
   * (#3218): the run with one row for a loose stamp, the condition step for a piece and for a copy
   * that carries more than its stamp — and either way the write is the correction's one write.
   *
   * The whole middle — the picker, the issue and stamp dialogs it can open, the last step's own
   * fields, the catalogue value (#593), the piece beside all of them (#592) — is the identification's
   * unchanged. Being wrong about which stamp a piece is usually means being wrong about what was
   * read off it, so the correction has to be able to say everything the identification said; a
   * stamp-only re-point would have sent the collector to the copies list for the other half of the
   * same mistake.
   */
  const [tileCorrection, setTileCorrection] = useState<TileCorrection | null>(null);
  /**
   * **Every stamp on the piece** (#750) — null while the piece is simply the stamp picked, which is
   * nearly always.
   *
   * A tile is one piece of paper and becomes one copy whatever is on it (ADR-0044 §1), so a cover is
   * not a second path through the chain: it is this list, riding beside the answers the chain
   * already carries, and written as the copy's entries in the same save. Once a list exists it
   * stays one — a correction that takes a cover back down to a single stamp still has to send the
   * one entry, or the others would stay on the copy.
   */
  const [tileStamps, setTileStamps] = useState<PieceStampDraft[] | null>(null);
  const [tileLeadPick, setTileLeadPick] = useState<PickedStamp | null>(null);
  /**
   * The checklist a ticked run takes its stamps from (#1225). Held here rather than in the run's
   * dialog so *Back* to the picker and a second pick land on the same chain; what the dialog holds —
   * the corrections, the overrides — is about one checklist and is rightly lost when it changes.
   */
  const [tileRunChecklist, setTileRunChecklist] = useState<TileRunChecklist | null>(null);
  /**
   * The way back to the tile dialog (#3236), when the stamp was pressed on its shortlist — an AI
   * suggestion, a candidate, or the parent offered in a candidate's place. The picker was skipped,
   * so *Back* returns to where the pick was made rather than to a picker never seen. Null on every
   * other way in.
   */
  const [tileBackToDialog, setTileBackToDialog] = useState<(() => void) | null>(null);
  function resetTileIntake() {
    setTileStep("none");
    setTileIntake([]);
    setTileSelection(null);
    setTileRepeat(null);
    setTileIdentifyAs("loose");
    setTileCorrection(null);
    setTileStamps(null);
    setTileLeadPick(null);
    setTileRunChecklist(null);
    setTileBackToDialog(null);
    setError(undefined);
  }
  return {
    tileStep,
    setTileStep,
    tileIntake,
    setTileIntake,
    tileSelection,
    setTileSelection,
    tileRepeat,
    setTileRepeat,
    tileIdentifyAs,
    tileCorrection,
    setTileCorrection,
    tileStamps,
    setTileStamps,
    tileLeadPick,
    setTileLeadPick,
    tileRunChecklist,
    setTileRunChecklist,
    tileBackToDialog,
    resetTileIntake,
    // A ticked run as the stamps of a checklist (#1220, #1225): the checklist is asked first, through
    // the picker that can create its issue, and the run's own dialog follows. Nothing an ordinary identification
    // carries rides along — no repeat, no cover, no correction — since each tile gets its own stamp.
    onIdentifyIssueRun: (pieces, on) => {
      setTileIntake(pieces);
      setTileSelection(null);
      setTileRepeat(null);
      setTileIdentifyAs("loose");
      setTileCorrection(null);
      setTileStamps(null);
      setTileLeadPick(null);
      setTileRunChecklist(on ?? null);
      setTileBackToDialog(null);
      setError(undefined);
      setTileStep(on ? "issue-run" : "issue-picker");
    },
    // *Identify as a piece* (#2401): the picker ticks every stamp on it, the first ticked leading,
    // and the condition step opens as a piece's. One tile only — a piece is one piece of paper.
    onIdentifyAsPiece: (pieces) => {
      setTileIntake(pieces);
      setTileSelection(null);
      setTileRepeat(null);
      setTileIdentifyAs("piece");
      setTileCorrection(null);
      setTileStamps(null);
      setTileLeadPick(null);
      setTileBackToDialog(null);
      setError(undefined);
      setTileStep("piece-picker");
    },
    onIdentifyTiles: (pieces, pick, backToDialog) => {
      setTileIntake(pieces);
      setTileRepeat(null);
      setTileIdentifyAs("loose");
      setTileStamps(null);
      setTileLeadPick(null);
      // Wrapped: a function handed to a state setter is called as an updater.
      setTileBackToDialog(pick && backToDialog ? () => backToDialog : null);
      setError(undefined);
      if (pick) {
        // The stamp is already known (#607): a candidate pressed on a parked tile's shortlist, or
        // the parent offered in place of one. So the chain enters at the step the picker would have
        // led to — with **no** prefill, unlike a repeat off the history (#757): what has been
        // answered is the stamp and nothing else, and the condition, the format and the ref must
        // arrive at the ordinary remembered defaults rather than at another tile's answers.
        setTileSelection({
          kind: "stamp",
          stampId: pick.stampId,
          label: pick.label,
          chips: pick.chips,
          name: pick.name,
        });
        // One tile or several as one stamp (#3008, #3216): the run's form, every tile on this
        // stamp — one tile is a run with one row.
        setTileRunChecklist({ checklistId: null, issue: null, oneStampId: pick.stampId });
        setTileStep("issue-run");
        return;
      }
      setTileStep("picker");
    },
    // *Identify again*: the same chain, over a tile that already became a copy. It enters at the
    // picker like an ordinary identification — the stamp is the answer being corrected, so it is
    // asked first — and what it carries is the copy's current answers, so the step after it opens
    // on what the copy *is* rather than on defaults remembered from another card.
    onReidentifyTile: (piece, copy) => {
      setTileIntake([piece]);
      setTileRepeat(null);
      // A piece is corrected as a piece (#2401) — read off its condition, which a piece alone has
      // none of (#2383) — opening on its whole list in the piece picker; a loose stamp in the
      // ordinary flow.
      const isPieceCopy = copy.conditionId === null;
      setTileIdentifyAs(isPieceCopy ? "piece" : "loose");
      // A cover is corrected as a cover (#750): the editor opens on the stamps the copy carries, and
      // the save sends the whole list back, so a stamp struck off here comes off the copy.
      setTileStamps(draftsFromAnswers(isPieceCopy ? stampAnswers(copy) : carriedStampAnswers(copy)));
      setTileLeadPick(null);
      setTileBackToDialog(null);
      setError(undefined);
      setTileCorrection({
        tileId: piece.tileId,
        itemId: copy.id,
        stampId: copy.stampId,
        prefill: {
          // A piece has none (#2383): the step reads "not chosen" as the empty string.
          conditionId: copy.conditionId ?? "",
          certificateStatusId: copy.certificateStatusId ?? "",
          formatId: copy.formatId ?? "",
          locationId: copy.locationId ?? "",
          locationRef: copy.locationRef ?? "",
          disposition: {
            inCollection: copy.inCollection,
            forSale: copy.forSale,
            forTrade: copy.forTrade,
          },
          // The lot is not asked on a correction — the copy has one, and moving it is a decision
          // about money rather than about what the piece is — so this is the field `lotChoice`
          // being absent leaves unread.
          lotId: "",
        },
      });
      setTileSelection(null);
      setTileStep(isPieceCopy ? "piece-picker" : "picker");
    },
    // A row of the history, pressed (#757, #595 before it): the picker is skipped, because its
    // answer is the record being repeated, and the chain resumes at the step that would have
    // followed it — with the fields filled and the ordinary confirm still to press. Which row it
    // was is the caller's to know; the chain is handed the answers and nothing else.
    //
    // That step is the run (#3217), *For all tiles* filled from the repeated identification — one
    // tile or several, as a stamp picked is (#3216). Only a copy that carries more than its stamp
    // still repeats through the condition step, and the history offers that row for one tile alone
    // (`historyRowRepeats`).
    onRepeatIdentification: (answers, pieces) => {
      setTileIntake(pieces);
      setTileSelection({
        kind: "stamp",
        stampId: answers.stampId,
        label: answers.label,
        chips: answers.chips,
        name: answers.name,
      });
      setTileRepeat(answers);
      // A piece is never repeated (#2401): its row in the history is listed, not offered.
      setTileIdentifyAs("loose");
      setTileCorrection(null);
      setTileLeadPick(null);
      setTileBackToDialog(null);
      setError(undefined);
      if (tileIdentifiesThroughRun({ carriedStamps: answers.stamps.length })) {
        setTileStamps(null);
        setTileRunChecklist({ checklistId: null, issue: null, oneStampId: answers.stampId });
        setTileStep("issue-run");
        return;
      }
      // The stamps on the piece are part of what is repeated (#750): the next piece described the
      // same way is identified the way this one was, rather than as its first stamp alone.
      setTileStamps(draftsFromAnswers(answers.stamps));
      setTileStep("condition");
    },
  };
}


/**
 * What identifying tiles touched (#1409): the copies it made or re-answered — their lot is the one
 * the order re-reads — and the stamps they were identified as, since the condition step prices
 * those and their variants on the way (#593, #1337) and a price reaches every lot holding a copy it
 * values. The order's own figures move too: a lot's count, the tiles waiting, the issue headings.
 */
function identifiedScope(
  itemIds: string[],
  stampIds: (string | null | undefined)[]
): IntakeWriteScope {
  return {
    itemIds,
    stampIds: [...new Set(stampIds.filter((id): id is string => !!id))],
    orderChanged: true,
    whenSettled: true,
  };
}

export interface TileIdentifyChainDialogsProps {
  chain: TileIdentifyChainState;
  collectionId: string;
  areas: CollectionAreaData[];
  scanning: ScanningSetup;
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  locations: LocationData[];
  isPending: boolean;
  error?: string;
  setError: (message: string | undefined) => void;
  /** The lot question (#586), or absent where there is none to ask — a purchase with one lot. A
   * correction never asks it whatever this says; see the condition step below. */
  lotChoice?: IntakeConditionDialogProps["lotChoice"];
  /** The screen's own runner: what happens after a copy exists. The purchase screen refreshes the
   * order and invalidates its copy pages. */
  run: (
    fn: () => Promise<{
      status: string;
      message?: string;
      id?: string;
      outcomes?: ArrivingCopy[];
      /** What the identification touched (#1409), so the order re-reads that lot and not all. */
      refresh?: IntakeWriteScope;
    }>,
    onDone?: (result: { status: string; message?: string; id?: string }) => void
  ) => void;
  /** Re-read the strip after a tile has become — or stopped being — a copy. Identifying touches
   * both namespaces: `run` invalidates the copies, and this is the scans half, without which the
   * strip keeps showing a tile that is already a copy. */
  onIdentified: () => void;
}

export function TileIdentifyChainDialogs({
  chain,
  collectionId,
  areas,
  scanning,
  conditions,
  certificateStatuses,
  locations,
  isPending,
  error,
  setError,
  lotChoice,
  run,
  onIdentified,
}: TileIdentifyChainDialogsProps) {
  const {
    tileStep,
    setTileStep,
    tileIntake,
    tileSelection,
    setTileSelection,
    tileRepeat,
    setTileRepeat,
    tileIdentifyAs,
    tileCorrection,
    tileStamps,
    setTileStamps,
    tileLeadPick,
    setTileLeadPick,
    tileRunChecklist,
    setTileRunChecklist,
    tileBackToDialog,
    resetTileIntake,
  } = chain;
  // What names a stamp the chain holds only as numbers — a cover's other stamps, come off a copy —
  // and the component formats the summary names. The same shared queries every catalogue label and
  // the condition step's own format field already go through.
  const maps = useAreaVendorMaps(areas, collectionId);
  const { data: formats = [] } = useCollectionFormats(collectionId);
  // A pair recorded with the copy (#1937) is on Replacements at once, whenever that screen was last read.
  const queryClient = useQueryClient();
  const replacementsChanged = () =>
    void invalidateWithoutActionItems(queryClient, { queryKey: replacementKeys(collectionId).all });
  /** Whether the stamp editor (#750) is open over the condition step. Over it rather than instead of
   * it, so the answers already given there — a condition read off the piece, a location — are still
   * there when the stamps are settled. */
  const [editingStamps, setEditingStamps] = useState(false);
  /** The stamp whose references the piece is being compared with (#1005), opened from a row of the
   * picker. Over the picker rather than instead of it, so closing the comparison is back at the tree
   * with the row still where it was. */
  const [comparing, setComparing] = useState<ReferenceSubject | null>(null);
  /** The stamps the piece **might be** (#1651), picked with *Several possible variants…* in place of
   *  one stamp, and the popup that picks them. Cleared whenever the chain closes or a single stamp is
   *  picked, so a set never rides into the next identification. */
  const [candidates, setCandidates] = useState<PickedStamp[] | null>(null);
  const [pickingSet, setPickingSet] = useState(false);
  // Reset as the chain closes — during render, on the step changing, as derived state is reset
  // elsewhere on these screens, rather than in an effect that would draw the stale set once first.
  const [stepSeen, setStepSeen] = useState(tileStep);
  if (stepSeen !== tileStep) {
    setStepSeen(tileStep);
    if (tileStep === "none") {
      setCandidates(null);
      setPickingSet(false);
    }
  }

  /** The piece's stamps as they stand: the list when there is one, and otherwise the stamp picked. */
  const currentDrafts = (): PieceStampDraft[] =>
    tileStamps ??
    (tileSelection?.kind === "stamp"
      ? [
          {
            key: `lead-${tileSelection.stampId}`,
            stampId: tileSelection.stampId,
            quantity: 1,
            formatId: "",
            picked:
              tileLeadPick?.stampId === tileSelection.stampId
                ? tileLeadPick
                : pickedFromSelection(tileSelection),
          },
        ]
      : []);
  /** The summary the condition step draws — only when the list says more than the stamp, or always
   * for a piece (#2401), whose list is the piece's even when it is one stamp. */
  const carriedSummary: CarriedStampLine[] | undefined =
    tileStamps &&
    tileStamps.length > 0 &&
    (tileIdentifyAs === "piece" || describesMoreThanTheStamp(tileStamps))
      ? tileStamps.map((draft) => {
          const picked = pickedOf(draft, maps);
          const format = formats.find((f) => f.id === draft.formatId);
          return {
            chips: pickedChipLabels(picked),
            name: picked.name,
            detail:
              [
                draft.quantity > 1 ? `×${draft.quantity}` : null,
                // Named in full (#2390): the entry's price is read at this format.
                format ? (format.abbreviation ? `${format.name} (${format.abbreviation})` : format.name) : null,
              ]
                .filter(Boolean)
                .join(" ") || null,
            entry: {
              stampId: draft.stampId,
              quantity: draft.quantity,
              formatId: draft.formatId || null,
            },
          };
        })
      : undefined;

  return (
    <>
      {/* Identifying a tile: pick the stamp (#567) */}
      {tileStep === "picker" && tileIntake.length > 0 && (
        <StampPickerBrowser
          collectionId={collectionId}
          areas={areas}
          // The piece, for the whole of the identification and not only its first dialog (#592).
          // The picker passes it on to the issue and stamp dialogs it opens, which is the deepest
          // point of the chain and the one the collector reaches furthest from where they started.
          // With a run ticked (#596) it is all of them, small — one stamp is being picked for every
          // piece on screen, and this is where a wrong assertion is still free to be corrected.
          aside={
            <div style={{ display: "flex", flexDirection: "column", flex: 1, minWidth: 0, minHeight: 0, gap: "0.625rem" }}>
              <IdentifiedPieceAside
                collectionId={collectionId}
                pieces={tileIntake}
                scanning={scanning}
              />
              {/* The stamp cannot be told from the piece, but it can be narrowed to a few (#1651).
                  Not for a piece carrying several stamps, which takes no set. */}
              {!(tileStamps && tileStamps.length > 1) && (
                <button
                  type="button"
                  onClick={() => setPickingSet(true)}
                  style={{
                    flexShrink: 0,
                    alignSelf: "flex-start",
                    background: "none",
                    border: "none",
                    padding: 0,
                    fontSize: "0.8125rem",
                    color: "var(--color-action-primary)",
                    cursor: "pointer",
                  }}
                >
                  Several possible variants…
                </button>
              )}
            </div>
          }
          asideWidth="26rem"
          // Correcting an identification, the stamp the copy is pointing at now is marked on its own
          // row: the tree is being read *against* that answer, and one that said nothing about where
          // the copy already sits sends the collector to check on the other side of the screen.
          // Pressing it is a complete answer — the condition and the rest may be what was wrong.
          marked={
            tileCorrection
              ? {
                  stampIds: new Set([tileCorrection.stampId]),
                  label: "current",
                  hint: "What this copy is identified as now",
                }
              : undefined
          }
          onPick={(picked: PickedStamp) => {
            setCandidates(null);
            setTileSelection(pickedSelection(picked));
            setTileLeadPick(picked);
            // With the piece already described as carrying several (#750) — a correction of a cover,
            // or the collector back at the picker after listing them — a pick re-answers **the
            // first** stamp and leaves the others on the piece, which is what re-identifying one
            // stamp of a cover means. The editor is where the rest are changed.
            if (tileStamps && tileStamps.length > 0) {
              setTileStamps([
                { ...tileStamps[0], stampId: picked.stampId, picked, subject: undefined },
                ...tileStamps.slice(1),
              ]);
            }
            setError(undefined);
            // A loose stamp goes through the series view — its form, every tile on the stamp
            // picked — whether one tile is being identified or several (#3008, #3216): one tile is
            // a run with one row, and a correction (#3218) is that row opened on its copy. A piece
            // carrying more than its stamp keeps the condition step, a correction of one included.
            if (tileIdentifiesThroughRun({ carriedStamps: tileStamps?.length ?? 0 })) {
              setTileRunChecklist({ checklistId: null, issue: null, oneStampId: picked.stampId });
              setTileStep("issue-run");
              return;
            }
            setTileStep("condition");
          }}
          // A tile is one piece — one region of one card — so a whole-checklist expansion has
          // nothing to attach its images to. Omitted rather than refused: the picker only draws the
          // "add this whole set" buttons when it is given somewhere to send them, so entering from
          // a tile simply never offers the answer that could not work.
          // The piece beside a stamp's references and its variants' (#1005), from the row itself.
          onCompare={setComparing}
          onClose={resetTileIntake}
        />
      )}
      {tileStep === "picker" && tileIntake.length > 0 && pickingSet && (
        <CandidateStampsPicker
          collectionId={collectionId}
          areas={areas}
          initial={candidates ?? []}
          aside={
            <IdentifiedPieceAside collectionId={collectionId} pieces={tileIntake} scanning={scanning} />
          }
          onDone={(stamps) => {
            setCandidates(stamps);
            // The step names the set; the copy is filed under its first candidate until the write
            // re-points it.
            setTileSelection({
              kind: "stamp",
              stampId: stamps[0].stampId,
              label: `One of ${pickedSetLabel(stamps)}`,
              chips: [],
              name: null,
            });
            setTileLeadPick(null);
            setPickingSet(false);
            setError(undefined);
            // A set goes where a stamp picked goes (#3217): the run, in one-stamp mode on the set's
            // first stamp, the set in place of the stamp — a correction to a set too (#3218).
            if (tileIdentifiesThroughRun({ carriedStamps: tileStamps?.length ?? 0 })) {
              setTileRunChecklist({
                checklistId: null,
                issue: null,
                oneStampId: stamps[0].stampId,
              });
              setTileStep("issue-run");
              return;
            }
            setTileStep("condition");
          }}
          onClose={() => setPickingSet(false)}
        />
      )}
      {tileStep === "picker" && tileIntake.length > 0 && comparing && (
        <ReferenceCompareDialog
          collectionId={collectionId}
          pictures={piecePictures(tileIntake)}
          subjects={[comparing]}
          initialStampId={comparing.stampId}
          onClose={() => setComparing(null)}
        />
      )}

      {/* Identifying a tile as a piece (#2401): tick every stamp on it, the first ticked leading.
          Opened on the list the piece already has — coming back from the condition step, or
          correcting a piece — so ticking one more keeps what the list was given. */}
      {tileStep === "piece-picker" && tileIntake.length > 0 && (
        <PieceStampsPicker
          collectionId={collectionId}
          areas={areas}
          title="Stamps on this piece — the first ticked leads"
          emptyHint="Tick every stamp on the piece, from any issue — the first one ticked leads the piece."
          actionLabel={(n) => `Continue with ${n} ${n === 1 ? "stamp" : "stamps"}`}
          inTickOrder
          initial={[
            ...new Map(
              (tileStamps ?? []).map((draft) => [draft.stampId, pickedOf(draft, maps)] as const)
            ).values(),
          ]}
          // The piece, for the whole of the identification (#592).
          leading={
            <IdentifiedPieceAside collectionId={collectionId} pieces={tileIntake} scanning={scanning} />
          }
          asideWidth="26rem"
          onAdd={(ticked) => {
            // Each new tick a single of quantity 1; a stamp already listed keeps its rows.
            const drafts = rowsInTickOrder(tileStamps ?? [], ticked, (picked) => ({
              key: `ticked-${picked.stampId}`,
              stampId: picked.stampId,
              quantity: 1,
              formatId: "",
              picked,
            }));
            const lead = pickedOf(drafts[0], maps);
            setTileStamps(drafts);
            setTileSelection(pickedSelection(lead));
            setTileLeadPick(lead);
            setError(undefined);
            setTileStep("condition");
          }}
          onClose={resetTileIntake}
        />
      )}

      {/* …then its condition, its lot, and everything else intake asks */}
      {tileStep === "condition" && tileIntake.length > 0 && tileSelection && (
        <IntakeConditionDialog
          selection={tileSelection}
          collectionId={collectionId}
          locationMemory="identify"
          scanning={scanning}
          conditions={conditions}
          certificateStatuses={certificateStatuses}
          locations={locations}
          isPending={isPending}
          error={error}
          // The tile's crops **are** this copy's front and back, so the uploader is out of the way:
          // a second front would collide with the copy's one front slot.
          hidePhotos
          // *Used or mint?* is read off the piece, and gum and hinge marks are on its back — so the
          // piece is beside the field asking, both sides, at the size the tile dialog showed it
          // (#592). Only here: the two other entries into this dialog have no picture of the piece.
          // One piece: every route into this step hands it one tile (#3216–#3218) — several tiles as
          // one stamp are the run's.
          pieces={tileIntake}
          // What is about to exist, said before anything is created — the rule every bulk action on
          // this screen follows.
          copyCount={tileIntake.length}
          submitLabel={
            tileCorrection
              ? // Never *Identify the tile*: nothing is created here, and a correction that read
                // like an intake would leave the collector wondering whether they now hold two
                // copies of the piece in their tweezers.
                "Save the identification"
              : "Identify the tile"
          }
          // A repeat off the history (#757) arrives here with another tile's answers rather than
          // through the picker. Null on every other route in, which is what keeps this an action and
          // not a default.
          prefill={tileCorrection ? tileCorrection.prefill : (tileRepeat ?? undefined)}
          // An umbrella's catalogue page lists a price per variant, and this is the moment it is
          // open (#1317) — so the one figure gives way to the variant grid. Here and not on the
          // purchase screen's intake, which has no piece in hand to identify.
          priceVariantsInGrid
          // A better picture of the stamp than the one it has is found here, with the piece in hand
          // (#1340) — on a correction too, which is the same dialog and the same moment.
          offerStampPhoto
          // No *Replaces…* (#1937) here: the piece in hand taking a held copy's place is a loose
          // stamp's question, and a loose stamp is identified on the run (#3216–#3218), which asks
          // it per row.
          // The tiles' marks (#1550) — given with the card in hand before identifying — seed the
          // condition and certificate, each labelled with where it came from. Not on a correction,
          // which opens on what the copy already is.
          seedFromMarks={!tileCorrection}
          // The new copies' faults (#1558), opened on the faults marked on the tiles. Not on a
          // correction: it re-answers what the copy is, and the copy's faults are edited on the copy.
          askFaults={!tileCorrection}
          // And their tags (#1599), opened on the tags marked on the tiles — never the last used.
          askTags={!tileCorrection}
          // The one question #586 left to identification. Only the order's **open** lots, since a
          // closed one takes no new copy at all (ADR-0009 §3) and offering it would be offering a
          // refusal.
          // **Not asked on a correction.** The copy already belongs to a lot and takes its cost
          // basis from it (ADR-0009 §3), so which lot it is on is a question about money rather
          // than about what the piece is — and the identification is what is being corrected here.
          // Offering the question would also mean quietly moving a copy off a closed lot, since
          // only open ones can be offered. Absent is the shape this dialog already has for *the lot
          // is not in question* — the stockbook case.
          lotChoice={tileCorrection ? undefined : lotChoice}
          // The copy a correction re-answers is the piece on screen, not one of the copies held to
          // compare it with (#1207).
          correctedCopyId={tileCorrection?.itemId}
          // The stamps on the piece (#750): listed in the summary once there is more than the stamp
          // itself, and one press from the editor that lists them.
          carriedStamps={carriedSummary}
          // A loose stamp or a piece (#2401): the list of stamps is a piece's only, so the ordinary
          // identification offers no *Another stamp on this piece…*.
          identifyAs={tileIdentifyAs}
          onEditStamps={tileIdentifyAs === "piece" ? () => setEditingStamps(true) : undefined}
          onBack={() => {
            if (!isPending) {
              setError(undefined);
              // Backing out of a repeat retires it (#595). *Back* from here is the collector saying
              // this tile is **not** the same as the last, so the stamp they pick next must arrive
              // at the ordinary remembered defaults — a format left standing from the previous tile
              // would be exactly the inherited value #573 refused. The repeated cover's stamps go
              // with it for the same reason (#750).
              if (tileRepeat) setTileStamps(null);
              setTileRepeat(null);
              // A piece goes back to its own picker, with its stamps still ticked (#2401).
              setTileStep(tileIdentifyAs === "piece" ? "piece-picker" : "picker");
            }
          }}
          onClose={resetTileIntake}
          onSubmit={(fd) => {
            setError(undefined);
            if (tileSelection.kind === "stamp") fd.set("stampId", tileSelection.stampId);
            // The stamps the piece might be (#1651); a correction without one drops a set.
            if (candidates) fd.set("candidateStampIds", JSON.stringify(candidates.map((c) => c.stampId)));
            // Every stamp on the piece (#750), the stamp picked first — the copy dialog's own list
            // shape (#746), read by the same parser on the other side.
            if (tileStamps) {
              fd.set(
                "stamps",
                JSON.stringify(
                  tileStamps.map((draft) => ({
                    stampId: draft.stampId,
                    quantity: draft.quantity,
                    formatId: draft.formatId || null,
                  }))
                )
              );
            }
            // The step's one tile (#3216–#3218), as the list the action takes; the write hands the
            // copy its own tile's images.
            const tileIds = tileIntake.map((p) => p.tileId);
            const correction = tileCorrection;
            run(
              async () => {
                const scans = await import("@/app/actions/scans");
                // The same form either way, and the only thing that differs is what it lands on: a
                // correction re-answers the copy the tile already became, an identification creates
                // one. Both consume the same fields, which is what keeps the two one vocabulary.
                let r: ScanActionState | TilesOutcomeActionState;
                let made: ArrivingCopy[] = [];
                if (correction) r = await scans.reidentifyTileAction(collectionId, correction.tileId, fd);
                else {
                  const identified = await scans.identifyTilesAction(collectionId, tileIds, fd);
                  if (identified.status === "success") made = identified.outcomes;
                  r = identified;
                }
                if (r.status === "error") setError(r.message);
                // Identifying a tile touches **both** — it creates a copy *and* consumes the tile —
                // so both namespaces are re-read: the shared runner invalidates the copies, and this
                // adds the scans, without which the strip keeps showing a tile that is already a
                // copy. (`scans/scans-card.tsx` states the rule the other outcomes follow.) A
                // correction touches both for the same reason: the copy changed, and the tile's
                // square is what says what it became.
                else void onIdentified();
                return {
                  ...r,
                  refresh: identifiedScope(
                    correction ? [correction.itemId] : made.map((c) => c.itemId),
                    [
                      correction?.stampId,
                      fd.get("stampId")?.toString(),
                      ...(tileStamps ?? []).map((draft) => draft.stampId),
                      ...(candidates ?? []).map((c) => c.stampId),
                    ]
                  ),
                };
              },
              () => {
                // Nothing is recorded here for the *next* tile to repeat (#757). What can be
                // repeated is the screen's own consumed tiles, re-read by `onIdentified` above — so
                // an intake the server refused leaves no offer behind, without this end having to
                // know it, and a correction is simply not an identification the history lists.
                resetTileIntake();
              }
            );
          }}
        />
      )}

      {/* A run as the stamps of a checklist (#1220, #1225): pick the checklist… */}
      {tileStep === "issue-picker" && tileIntake.length > 0 && (
        <StampPickerBrowser
          collectionId={collectionId}
          areas={areas}
          title={`Pick the checklist — its stamps go onto the ${tileIntake.length} ticked tiles in turn`}
          // The pieces, in the order they will take the stamps (#592's rule, for the run).
          aside={
            <IdentifiedPieceAside
              collectionId={collectionId}
              pieces={tileIntake}
              scanning={scanning}
              runOrder
            />
          }
          asideWidth="26rem"
          // The issue the ticked tiles' AI reads agree on (#3413), one press from the placed run.
          banner={
            <AiPickerHint
              collectionId={collectionId}
              pieces={tileIntake}
              onOpen={(checklistId, issue) => {
                setTileRunChecklist({ checklistId, issue, openedFromAi: true });
                setError(undefined);
                setTileStep("issue-run");
              }}
            />
          }
          // Never reached while browsing for a checklist — a stamp pressed names one instead.
          onPick={() => undefined}
          issueRun={{
            tileCount: tileIntake.length,
            onPick: (checklistId, issue) => {
              setTileRunChecklist({ checklistId, issue });
              setError(undefined);
              setTileStep("issue-run");
            },
          }}
          onClose={resetTileIntake}
        />
      )}

      {/* …then give each tile its stamp, and the copies their details */}
      {tileStep === "issue-run" && tileIntake.length > 0 && tileRunChecklist && (
        <IssueRunDialog
          collectionId={collectionId}
          areas={areas}
          scanning={scanning}
          conditions={conditions}
          certificateStatuses={certificateStatuses}
          locations={locations}
          checklistId={tileRunChecklist.checklistId}
          issue={tileRunChecklist.issue}
          oneStampId={tileRunChecklist.oneStampId ?? null}
          // Placed by the AI only when an AI action opened the run (#3433); a checklist picked by
          // hand starts as before #3411.
          openedFromAi={tileRunChecklist.openedFromAi === true}
          // The stamps the tiles might be (#1651, #3217), in place of the one stamp — only on the
          // run they were picked for, which is the one their first stamp names.
          candidates={
            candidates && tileRunChecklist.oneStampId === candidates[0]?.stampId
              ? {
                  stampIds: candidates.map((c) => c.stampId),
                  label: pickedSetLabel(candidates),
                }
              : null
          }
          // *Which one is it?* and a variant just added (#3407): the run turns to another stamp of the
          // family: the same run, on that stamp, with every answer, own detail and tile kept. The
          // write and a correction read the stamp off the run, so nothing else follows it here.
          onSwitchStamp={
            tileRunChecklist.oneStampId
              ? (stampId) => setTileRunChecklist({ ...tileRunChecklist, oneStampId: stampId })
              : undefined
          }
          // A repeat off the history (#757, #3217): *For all tiles* opens on that identification's
          // answers. Null on every other way in.
          repeat={tileRunChecklist.oneStampId !== undefined ? tileRepeat : null}
          // *Identify again* (#584, #3218): the one row opens on what the copy is, and the submit
          // below re-answers that copy. Only a run of one stamp is ever a correction's.
          correction={
            tileCorrection && tileRunChecklist.oneStampId !== undefined
              ? { itemId: tileCorrection.itemId, answers: tileCorrection.prefill }
              : null
          }
          pieces={tileIntake}
          // Not asked on a correction, for the condition step's reason: the copy has a lot, and
          // which one is a question about money rather than about what the piece is.
          lotChoice={tileCorrection ? undefined : lotChoice}
          isPending={isPending}
          error={error}
          onBack={() => {
            if (!isPending) {
              setError(undefined);
              // Back to where the run was entered from (#3236). A stamp pressed on the tile
              // dialog's shortlist — an AI suggestion included — skipped the picker, so the chain
              // closes and that dialog opens again on the same tiles. A run of one stamp otherwise
              // goes back to the stamp picker (#3008) — a repeat too, which skipped it: *Back* is
              // the collector saying this tile is **not** the same as the last (#595), so the
              // repeat is retired and the stamp picked next arrives at the ordinary remembered
              // defaults.
              const target = runBackTarget({
                oneStampId: tileRunChecklist.oneStampId,
                fromTileDialog: tileBackToDialog !== null,
              });
              if (target === "tile-dialog" && tileBackToDialog) {
                const reopen = tileBackToDialog;
                resetTileIntake();
                reopen();
                return;
              }
              setTileRepeat(null);
              setTileRunChecklist(null);
              setTileStep(target === "picker" ? "picker" : "issue-picker");
            }
          }}
          onClose={resetTileIntake}
          onSubmit={(input) => {
            setError(undefined);
            // A correction (#584, #3218) re-answers the copy the tile already became, through the
            // correction's own write and the very fields the condition step submits to it — built
            // from the run's one row — so the copy is corrected whichever screen gave the answers,
            // and never made twice.
            const correction = tileCorrection;
            if (correction) {
              const answers = runCorrectionOf(input);
              if (!answers) {
                setError("A correction re-answers one copy. Go back and pick its stamp again.");
                return;
              }
              const fd = new FormData();
              for (const [name, value] of runCorrectionFormFields(answers)) fd.set(name, value);
              run(
                async () => {
                  const scans = await import("@/app/actions/scans");
                  const r = await scans.reidentifyTileAction(collectionId, correction.tileId, fd);
                  if (r.status === "error") setError(r.message);
                  // Both namespaces, as the condition step's correction re-reads them: the copy
                  // changed, and the tile's square is what says what it became.
                  else void onIdentified();
                  return {
                    ...r,
                    refresh: identifiedScope(
                      [correction.itemId],
                      // The stamp the copy was, the one it is now, and every stamp of a set.
                      [correction.stampId, answers.stampId, ...(answers.candidateStampIds ?? [])]
                    ),
                  };
                },
                () => resetTileIntake()
              );
              return;
            }
            run(
              async () => {
                const scans = await import("@/app/actions/scans");
                const r = await scans.identifyTilesAsChecklistStampsAction(collectionId, input);
                if (r.status === "error") setError(r.message);
                // Both namespaces, for `identifyTilesAction`'s reason: copies were created and
                // tiles consumed.
                else {
                  void onIdentified();
                  if (input.tiles.some((t) => t.replacesItemId)) replacementsChanged();
                }
                const made = r.status === "success" ? r.outcomes : [];
                return {
                  ...r,
                  refresh: identifiedScope(
                    made.map((c) => c.itemId),
                    // …and every stamp of a set (#3217): a copy that might be one is shown under each.
                    [...made.map((c) => c.stampId), ...(input.candidateStampIds ?? [])]
                  ),
                };
              },
              () => resetTileIntake()
            );
          }}
        />
      )}

      {/* …and the stamps on the piece, over it (#750) */}
      {tileStep === "condition" && editingStamps && tileSelection?.kind === "stamp" && (
        <TileStampsDialog
          collectionId={collectionId}
          areas={areas}
          pieces={tileIntake}
          scanning={scanning}
          formats={formats}
          initialRows={currentDrafts().map(
            (draft): ItemStampRow => ({
              key: draft.key,
              stampId: draft.stampId,
              quantity: draft.quantity,
              formatId: draft.formatId,
              picked: pickedOf(draft, maps),
            })
          )}
          onClose={() => setEditingStamps(false)}
          onSave={(rows) => {
            setEditingStamps(false);
            if (rows.length === 0) return;
            setTileStamps(
              rows.map((row) => ({
                key: row.key,
                stampId: row.stampId,
                quantity: row.quantity,
                formatId: row.formatId,
                picked: row.picked,
              }))
            );
            // The first row is the stamp the piece is identified as (ADR-0044 §2). Only a different
            // one re-answers the selection: a new selection is also what clears the condition
            // step's format, and reordering the others must not take the piece's own format away.
            if (rows[0].stampId !== tileSelection.stampId) {
              setTileSelection(pickedSelection(rows[0].picked));
              setTileLeadPick(rows[0].picked);
            }
          }}
        />
      )}
    </>
  );
}
