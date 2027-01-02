"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import type { ScanningSetup } from "@/lib/scanning-profile";
import {
  exclusiveIdentifyDisposition,
  toggleIdentifyDisposition,
} from "@/lib/disposition-choice";
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { createPortal } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ConfirmDialog,
  DIALOG_MAX_HEIGHT,
  DIALOG_MAX_WIDTH,
  DialogActions,
  DialogSecondaryButton,
  DialogShell,
  LabelWithError,
} from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import {
  LocationTreeSelect,
  buildLocationTree,
} from "@/app/location-tree-select";
import { defaultTreeSelectButtonClassName } from "@/app/tree-select";
import { addStampToIssueAction, addVariantRangeAction } from "@/app/actions/issues";
import { addVariantsParentId, runVariantFamily } from "@/lib/run-variant-family";
import { AddVariantRangeDialog } from "../shared/add-variant-range-dialog";
import { scanPicture, type OwnPicture } from "../shared/colnect-photo-panel";
import type { CollectionAreaData } from "@/lib/areas";
import { formatsToIdentifyAs } from "@/lib/piece-valuation";
import { piecesSpanCards, tileName, tileTitle } from "@/lib/scan-tile-view";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import type { StampConditionData } from "@/lib/conditions";
import type { IssueListItem } from "@/lib/issues";
import type { StampNodeData } from "@/lib/shell/issue-reads";
import type { LocationData } from "@/lib/locations";
import { perforationMatches } from "@/lib/perforation";
import { perforationLine } from "@/lib/tile-perforation";
import {
  perforationGroups,
  tilePerforationMatches,
  tilesStandingOut,
} from "@/lib/tile-perforation-compare";
import {
  assignInTurn,
  branchFolded,
  changedRunPrices,
  clearedAssignments,
  nextWithoutStamp,
  overriddenFields,
  repeatedStamps,
  resolveRunCopyDetails,
  hasOwnTags,
  ownTagsFrom,
  runBlockers,
  runChoices,
  runPriceSubjects,
  runSubjectsToRead,
  runUmbrellaVariants,
  isUnsettledSlot,
  emptyRunValues,
  firstMissingValueKey,
  mergeRunValues,
  refreshRunValues,
  runStampPhotoAnswers,
  runStampPhotoTiles,
  runStart,
  runTileTags,
  runValueEnter,
  canTakeOutOfRun,
  runWords,
  runSharedFromRepeat,
  runValueKeys,
  runValueSlots,
  runValueTabTarget,
  tilesOnUmbrella,
  unfoldedRows,
  withoutAssigned,
  RUN_DETAIL_FIELDS,
  RUN_PIECE_FIELDS,
  type IssueRunIdentification,
  type RunCopyDetails,
  type RunCopyOverrides,
  type RunCorrections,
  type RunDetailField,
  type RunRepeat,
  type RunRow,
  type RunTileOwnTags,
  type RunVariantSlot,
  type RunVariantsOf,
} from "@/lib/issue-run";
import {
  AI_LIKELIHOOD_TEXT,
  type AiLikelihood,
} from "@/lib/ai-suggestions/tile-ai";
import {
  aiPickFor,
  aiPickText,
  aiPlacedCounts,
  aiRunOrder,
  aiToCheck,
  inRunOrder,
  runCanAssign,
  runStartPlacements,
  type RunTileAiPick,
} from "@/lib/ai-suggestions/run-placements";
import {
  cellMark,
  parseCellAmount,
  summarizeUmbrellaCell,
  type UmbrellaCellSummary,
} from "@/lib/variant-price-cells";
import type { VariantPriceRow } from "@/lib/variant-prices";
import type { BulkQuickPriceCatalog, BulkQuickPriceRow } from "@/lib/stamps";
import {
  useCollectionFormats,
  useInvalidateInventory,
  useIssuesMembers,
} from "@/app/c/[collectionSlug]/inventory/use-inventory-query";
import {
  issueLabel,
  pickedStampText,
} from "@/app/c/[collectionSlug]/inventory/stamp-picker-shared";
import { catalogChipLabels } from "@/lib/area-vendor";
import {
  PhotoCompareLightbox,
  PhotoThumb,
  THUMB_OBJECT_FIT,
  ThumbPreview,
  photoFullUrl,
  photoThumbUrl,
  type CompareSlide,
} from "@/app/c/[collectionSlug]/inventory/photo-thumb";
import { catalogValueSubjectKey } from "@/lib/intake-catalog-value";
import { HeldCopiesCompareDialog } from "@/app/c/[collectionSlug]/purchases/[purchaseId]/held-copies-compare-dialog";
import { HeldCopyThumbs } from "@/app/c/[collectionSlug]/purchases/[purchaseId]/held-copy-thumbs";
import {
  IntakeCatalogValuesOnFile,
  type PreviousEditionValue,
} from "@/app/c/[collectionSlug]/purchases/[purchaseId]/intake-catalog-values-on-file";
import { useStampPhotos } from "@/app/c/[collectionSlug]/stamps/use-stamps-query";
import { effectiveStampPhotoChoice } from "@/lib/tile-stamp-photo";
import {
  EMPTY_VALUE_MODIFIER_DRAFT,
  parseValueModifierInput,
  type ValueModifierDraft,
} from "@/lib/value-modifier";
import { modifyValue } from "@/lib/valuation";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { compareLocation, entriesAsSummaries } from "@/lib/held-copies";
import { buildLocationPath } from "@/lib/location-path";
import { IntakeHoldingsLine } from "@/app/c/[collectionSlug]/purchases/[purchaseId]/intake-holdings-line";
import {
  IntakeGoalHintLines,
  goalsAskCertificate,
  useIntakeGoalHints,
} from "@/app/c/[collectionSlug]/purchases/[purchaseId]/intake-goal-hints";
import { ReplacesButton } from "@/app/c/[collectionSlug]/inventory/replacements/replaces-field";
import { REPLACING_DISPOSITION } from "@/lib/replacement-rules";
import { CREATE_LINK_STYLE, ROW_CHIP } from "../shared/chip-styles";
import {
  markFaultIds,
  markTagIds,
  markedCertificate,
  sameFaults,
} from "@/lib/tile-marks";
import type { FaultEntry } from "@/lib/fault-entry";
import { moreDetailsSummary } from "@/lib/more-details";
import { tagEntryKey, type TagEntry } from "@/lib/tag-entry";
import { FaultEntryField } from "../shared/fault-entry-field";
import { TagEntryField } from "../shared/tag-entry-field";
import { FoldLine } from "../shared/fold-line";
import { useCollectionFaults } from "../shared/use-faults";
import { useCollectionTags } from "../shared/use-tags";
import { CatalogNumberChips } from "../shared/catalog-number-chips";
import {
  CertificateStatusChip,
  ConditionCertificateChips,
  ConditionChip,
} from "../shared/dictionary-chip";
import { NumericInput } from "../shared/numeric-input";
import { StampDetailLine, StampTitle } from "../shared/issue-view";
import { StampFormDialog } from "../shared/stamp-form-dialog";
import { TileStampPhotoField, pieceFrontPhotoId } from "../shared/tile-stamp-photo-field";
import {
  ValueModifierFields,
  ValueModifierResult,
  valueModifierDraftSummary,
} from "../shared/value-modifier-fields";
import { useEditPickedStamp } from "../shared/use-edit-picked-stamp";
import { Tooltip } from "../shared/tooltip";
import { useAreaVendorMaps } from "../shared/use-area-vendor-maps";
import { useInvalidateStampsAndIssues } from "../shared/use-invalidate-stamps-and-issues";
import {
  DispositionChips,
  INPUT_STYLE,
  THREE_COLUMNS,
  type IntakeConditionDialogProps,
  SeedOriginNote,
} from "../shared/intake-condition-dialog";
import { MeasuredMark, MeasuredNarrowing } from "../shared/measured-marks";
import { PerforationWarning } from "../shared/tile-perforation-panel";
import { TileZoomView, type IdentifiedPiece } from "../shared/tile-zoom-view";
import {
  readLast,
  writeLast,
  LS_LAST_CERT,
  LS_LAST_CONDITION,
  LS_LAST_DISPOSITION,
  LS_LAST_SCAN_LOT,
  readLastLocation,
  writeLastLocation,
} from "../shared/add-copy-defaults";
import { TextInput } from "../shared/text-input";
import { usePersistedFlag } from "../shared/use-persisted-flag";
import {
  useUmbrellaPricesQuestion,
  withUmbrellaAnswer,
} from "@/app/c/[collectionSlug]/shared/umbrella-prices-question";
import { useVariantPriceGrid } from "../shared/use-variant-price-grid";
import {
  CaretCell,
  CARET_GLYPH_WIDTH,
} from "@/app/c/[collectionSlug]/shared/cell-target";
import { markedChecklistName } from "@/lib/checklist-kind";

/**
 * A ticked run of scan tiles identified **as the stamps of a checklist, in turn** (#1220, #1225).
 *
 * The step after the checklist is picked, and the whole of what is new: the tiles have already taken
 * the checklist's stamps, in its own order, in the order they were ticked (`issue-run.ts` decides
 * which), so what the collector does here is **correct** — the tile that skips a value, the one that
 * is another stamp of the issue, the stray ticked by mistake — and answer the copy details once,
 * overriding them on the pieces that differ. That is when the tiles are as many as the checklist's
 * stamps; with any other count the run starts with nothing assigned, to be picked tile by tile (#1526).
 *
 * **Three columns, because three things are looked at together.** The piece, at the size and with
 * the tools a single tile has (#585's viewer, #598's measuring, #625's watermark) — never a reduced
 * version for the bulk case, since telling `240a` from `240b` is the same act on the fifth tile of a
 * set as on a tile alone. The run, which is the sequence and every answer in it at a glance, with each
 * catalogue value typed on its own row (#1229) — an umbrella's row asking for its variants' (#2161).
 * And the tile in hand: its stamp — the checklist's
 * first, then the rest of its issues' — marked by what was read off it (#740), and its own copy
 * details.
 *
 * **Nothing is created until every tile in the run has a stamp**, and the count is stated before
 * anything is. The write re-checks all of it and refuses the whole pass rather than half of it.
 */

export interface IssueRunDialogProps {
  collectionId: string;
  areas: CollectionAreaData[];
  scanning: ScanningSetup;
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  locations: LocationData[];
  /** The checklist the run takes its stamps from (#1225) — null for a run of one stamp. */
  checklistId: string | null;
  /** The issue row the checklist was picked from — where a stamp added during the run goes, when the
   * checklist is that issue's own. Null for a run of one stamp. */
  issue: IssueListItem | null;
  /**
   * The run was opened from an AI action (#3433) — *Identify as the set…*, *Its stamps, as the AI
   * read them* — and so starts with each tile placed by its read, in catalogue order (#3411, #3417).
   * False for a checklist the collector picked by hand: the run starts as before #3411 (#1526), in
   * tick order, and offers no *Place as the AI read*.
   */
  openedFromAi?: boolean;
  /**
   * **One stamp** for every tile (#3008): several tiles identified as the same stamp, through this
   * form so each copy can have its own details — condition, certificate, format, faults, tags, lot,
   * location, disposition and *Replaces…*. No checklist, no stamp list to correct a tile to, no
   * *Assign in turn*: every tile is this stamp, and one that is not is taken out of the run.
   */
  oneStampId?: string | null;
  /**
   * A **set of possible stamps** in place of the one stamp (#1651, #3217) — *Several possible
   * variants…*: `oneStampId` is then its first, which the stamp's tools on the right act on, and
   * every copy is created as one of the set. `label` names the set, *Mi 123aI or 123bI*. No
   * *Replaces…*: a piece that is one of several stamps is not yet a copy of any one of them (#1937).
   */
  candidates?: { stampIds: readonly string[]; label: string } | null;
  /**
   * Turns a run of one stamp to another stamp of its family (#3407) — *Which one is it?*, or a
   * variant just added with *Add variants…*. The caller re-renders the run on that stamp; everything
   * typed for the copies stays. Absent, the run offers no switch.
   */
  onSwitchStamp?: (stampId: string) => void;
  /**
   * The identification being **repeated** (#757, #3217) — a row of *Just identified*, pressed. *For
   * all tiles* opens on its answers instead of the remembered ones, each labelled **as repeated**
   * where the remembered one is labelled *last used*; the tiles' own marks still become their own
   * details on the right. Absent on every other way in, which is what keeps a repeat an action and
   * not a default.
   */
  repeat?: RunRepeat | null;
  /**
   * The copy being **corrected** (#584, #3218) — *Identify again* on a tile that already became one,
   * as the run with one row. *For all tiles* opens on what the copy is (`answers`), labelled from
   * nowhere, and nothing is seeded from the tile's marks. What a correction does not change is not
   * asked: no lot, no faults, no tags, no value modifier and no *Replaces…*. The copy is left out of
   * the copies held beside the piece — it is the piece (#1207) — and every sentence says the copy is
   * changed, never created. The caller writes through the correction's own write
   * (`runCorrectionOf`), and passes no `lotChoice`.
   */
  correction?: { itemId: string; answers: RunRepeat } | null;
  /** The run, in the order the tiles were ticked. */
  pieces: IdentifiedPiece[];
  /** The lot question (#586), or absent where there is none — a card that belongs to no order. */
  lotChoice?: IntakeConditionDialogProps["lotChoice"];
  isPending: boolean;
  error?: string;
  /** Back to the checklist picker. */
  onBack: () => void;
  onClose: () => void;
  onSubmit: (input: IssueRunIdentification) => void;
}

const LOCATION_SELECT_BUTTON_CLASS = defaultTreeSelectButtonClassName
  .replace("min-h-8", "min-h-9")
  .replace("py-1", "py-2");

const FIELD_LABEL: Record<RunDetailField, string> = {
  conditionId: "Condition",
  certificateStatusId: "Certificate",
  formatId: "Format",
  lotId: "Lot",
  location: "Location",
  disposition: "Disposition",
};

const SECTION_HEADING: React.CSSProperties = {
  margin: 0,
  fontSize: "0.8125rem",
  fontWeight: 600,
  color: "var(--color-text-secondary)",
};

/** A section heading with its one action at the far end — *Edit stamp…* beside the stamp (#3212). */
const HEADING_ROW: React.CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: "0.75rem",
};

const MUTED: React.CSSProperties = {
  margin: 0,
  fontSize: "0.75rem",
  color: "var(--color-text-muted)",
};

/** A heading's text action — *Add variants…* beside *Edit stamp…* (#3407), drawn as that one is. */
const HEADING_LINK: React.CSSProperties = {
  padding: 0,
  border: "none",
  background: "none",
  font: "inherit",
  fontSize: "0.8125rem",
  color: "var(--color-accent)",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

/** *Hide assigned* (#1579), above the tile in hand's stamp list. */
const SWITCH_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "0.375rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-secondary)",
};

/** A run row's warning flag (#1247) — the row chip in the warning hue, as the trade line's *unknown
 * variant* flag wears it. A flag rather than a tint, since the row's colour is its selection. */
const WARNING_FLAG: React.CSSProperties = {
  ...ROW_CHIP,
  flexShrink: 0,
  padding: "0 0.375rem",
  fontSize: "0.6875rem",
  color: "var(--color-warning)",
  borderColor: "var(--color-warning-border, var(--color-border))",
};

/** The AI's word beside a run row's stamp (#3411) — violet, as every AI mark is (#3181). */
const AI_ROW_WORD: React.CSSProperties = {
  flexShrink: 0,
  fontSize: "0.6875rem",
  color: "var(--color-tag-violet)",
  whiteSpace: "nowrap",
};

/** The AI's read of the tile in hand (#3411), above its stamp list: what it put first, how sure it
 * was, and its one-line reason — the same words the tile dialog shows (#3181). */
function RunTileAiLine({
  tile,
  picks,
  labelOf,
}: {
  /** The tile's name in the run — *tile 5*, or *Batch 2 · tile 5* over two cards (#3418). */
  tile: string;
  picks: readonly RunTileAiPick[];
  labelOf: (stampId: string | null) => string | null;
}) {
  const first = picks[0];
  const others = picks.slice(1);
  return (
    <p
      style={{
        margin: 0,
        padding: "0.375rem 0.5rem",
        borderRadius: "0.375rem",
        border: "1px solid var(--color-tag-violet-border)",
        background: "var(--color-tag-violet-soft)",
        fontSize: "0.8125rem",
        color: "var(--color-text-secondary)",
      }}
    >
      <span style={{ color: "var(--color-tag-violet)", fontWeight: 600 }}>
        <AiSpark /> The AI on {tile}
      </span>{" "}
      — {AI_LIKELIHOOD_TEXT[first.likelihood]} {labelOf(first.stampId) ?? first.label}
      {others.length === 0
        ? ", its only suggestion"
        : `; it also listed ${others
            .map((p) => `${labelOf(p.stampId) ?? p.label} (${AI_LIKELIHOOD_TEXT[p.likelihood]})`)
            .join(", ")}`}
      .{first.reason ? ` ${first.reason}` : ""}
    </p>
  );
}

/** The violet ✦ every AI mark carries (#3181). */
function AiSpark() {
  return (
    <span style={{ color: "var(--color-tag-violet)" }} aria-hidden>
      <Icon name="aiSuggestion" size="sm" />
    </span>
  );
}

/** Taking a tile out of the run (#1246): a bare × that takes only an icon's room, where a secondary
 * button drew a box as large as the value field and read as a second input. Out of the Tab order, so
 * Tab goes from one row's value straight to the next (#1223). */
const TAKE_OUT_BUTTON: React.CSSProperties = {
  flexShrink: 0,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0.125rem",
  border: "none",
  background: "none",
  borderRadius: "0.25rem",
  color: "var(--color-text-muted)",
  cursor: "pointer",
  lineHeight: 1,
};

export function IssueRunDialog({
  collectionId,
  areas,
  scanning,
  conditions,
  certificateStatuses,
  locations,
  checklistId,
  issue,
  openedFromAi = false,
  oneStampId = null,
  candidates = null,
  onSwitchStamp,
  repeat = null,
  correction = null,
  pieces: ticked,
  lotChoice,
  isPending,
  error,
  onBack,
  onClose,
  onSubmit,
}: IssueRunDialogProps) {
  // A correction opens on what the copy is (#584, #3218), never on what was marked on the tile
  // before it became that copy: the marks seed nothing here — no own details, no faults, no tags.
  // Keyed on whether, not on the object the caller builds anew each render: the pieces keep their
  // identity for as long as the tiles do.
  const correcting = correction !== null;
  /** The rows' order when the run started placed by the AI (#3417): the catalogue's, decided once
   * with the start below. Null — the order the tiles were ticked in — for every other start. */
  const [aiOrder, setAiOrder] = useState<readonly string[] | null>(null);
  const pieces = useMemo(
    () =>
      inRunOrder(
        correcting ? ticked.map((p) => ({ ...p, mark: null })) : ticked,
        aiOrder,
      ),
    [correcting, ticked, aiOrder],
  );
  const maps = useAreaVendorMaps(areas, collectionId);
  /** The checklist as the run reads it: its stamps in its own order, and the issues it covers — or,
   * for a run of one stamp (#3008), that stamp and the issues it is on, read the same way. */
  const runChecklist = useQuery({
    queryKey: oneStampId
      ? (["checklists", collectionId, "oneStampRun", oneStampId] as const)
      : (["checklists", collectionId, "run", checklistId] as const),
    queryFn: async () => {
      const { getRunChecklistAction, getOneStampRunAction } =
        await import("@/app/actions/checklists");
      if (oneStampId) return getOneStampRunAction(collectionId, oneStampId);
      return checklistId ? getRunChecklistAction(collectionId, checklistId) : null;
    },
  });
  const checklist = runChecklist.data ?? null;
  const coveredIssues = useMemo(() => checklist?.issues ?? [], [checklist]);
  const coveredIssueIds = useMemo(
    () => coveredIssues.map((i) => i.id),
    [coveredIssues],
  );
  const { members: membersByIssue, isLoading: issuesLoading, retry: retryMembers } =
    useIssuesMembers(collectionId, coveredIssueIds);
  const membersLoading = runChecklist.isLoading || issuesLoading;
  const checklistGone =
    !runChecklist.isLoading && !runChecklist.isError && checklist === null;
  /** Asks again for what the run's stamps are read from, after a read that failed (#3691). */
  const retryStamps =
    runChecklist.isError && checklist === null
      ? () => void runChecklist.refetch()
      : membersLoading
        ? null
        : retryMembers;
  const { data: formats = [], isSuccess: formatsLoaded } =
    useCollectionFormats(collectionId);
  // What the Format fields offer (#2401, #3216): the run identifies loose stamps, so none of a piece
  // kind — a cover or a fragment is identified through *Identify as a piece*, as the condition step
  // has it. `formats` stays the dictionary every name is read from.
  const offeredFormats = formatsToIdentifyAs(formats, "loose");
  const locationTree = useMemo(() => buildLocationTree(locations), [locations]);

  /** Every stamp of the covered issues, once, with the issue it is read under. */
  const members: StampNodeData[] = [];
  const issueOfStamp = new Map<string, (typeof coveredIssues)[number]>();
  for (const group of membersByIssue) {
    const owner = coveredIssues.find((i) => i.id === group.issueId);
    for (const m of group.members) {
      if (issueOfStamp.has(m.stampId) || !owner) continue;
      issueOfStamp.set(m.stampId, owner);
      members.push(m);
    }
  }
  const memberById = new Map(members.map((m) => [m.stampId, m]));
  /** A stamp's catalogue labels read through its own issue's area and prefix (#377) — a checklist
   * spanning issues may span areas too. */
  const vendorsOf = (stampId: string | null) => {
    const owner =
      (stampId ? issueOfStamp.get(stampId) : undefined) ?? coveredIssues[0];
    const areaId = owner?.collectionAreaId ?? issue?.collectionAreaId ?? "";
    return {
      vendorMap: maps.vendorMapFor(areaId, owner?.id ?? issue?.id ?? ""),
      primaryVendorId: maps.primaryVendorByArea.get(areaId) ?? null,
    };
  };
  /** The stamps tiles take in turn — the checklist's own, in its own order, variants included; for a
   * run of one stamp (#3008), that stamp for every tile. */
  const sequence = oneStampId
    ? pieces.map(() => oneStampId)
    : (checklist?.stampIds ?? []);
  /** Every stamp a tile can be corrected to: the checklist's first, then the rest of its issues'. */
  const choices = runChoices(sequence, membersByIssue);
  /** A stamp's numbers as the chips the stamp rows draw (#1525) — the main catalogue's first and
   * highlighted — with its name beside them. */
  const chipsOf = (stampId: string | null) => {
    const node = stampId ? memberById.get(stampId) : undefined;
    if (!node) return null;
    const { vendorMap, primaryVendorId } = vendorsOf(node.stampId);
    return {
      stampId: node.stampId,
      chips: catalogChipLabels(node.catalogNumbers, vendorMap, primaryVendorId),
      name: node.name,
    };
  };
  const labelOf = (stampId: string | null): string | null => {
    const named = chipsOf(stampId);
    if (!named) return null;
    return pickedStampText({
      stampId: named.stampId,
      catalogLabels: named.chips.map((c) => c.label),
      name: named.name,
      secondary: null,
      unknownVariant: false,
    });
  };
  const ownIssue = coveredIssues[0] ?? issue;
  // A run built on a specialised checklist works whatever the switch says (#1617), and its title
  // says what it is built on.
  const runTitle = !checklist
    ? "a checklist"
    : checklist.issueId && ownIssue
      ? `“${markedChecklistName(checklist)}” — ${issueLabel(ownIssue.name, ownIssue.year)}`
      : `“${markedChecklistName(checklist)}” — spanning ${coveredIssues.length} ${coveredIssues.length === 1 ? "issue" : "issues"}`;
  /** A stamp added during the run joins the checklist, which only the checklist's own issue can do —
   * and a run of one stamp has no checklist to add to. */
  const canAddStamp =
    !oneStampId &&
    issue !== null &&
    checklist?.issueId != null &&
    checklist.issueId === issue.id;

  // ── The run ──────────────────────────────────────────────────────────────────────────────────
  /** Tiles taken out of the run — kept in hand so one can be put back. */
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  /** A tile's stamp, where the collector chose it rather than the tile taking its turn — or none, for a
   * tile cleared to be assigned by hand (#1523). */
  const [corrections, setCorrections] = useState<RunCorrections>(new Map());
  /**
   * A tile's own copy details — only the fields it overrides.
   *
   * **A tile's marks start here** (#1550): the condition and certificate marked before identifying
   * become that tile's own details, so its row says *own condition* as an override does, and a tile
   * without marks follows the run's shared value. They are ordinary overrides from then on — changed
   * or taken back on the row like any other. A tile marked with a condition and no certificate holds
   * *no certificate* of its own (#2159, `markedCertificate`), not the run's.
   */
  const [overrides, setOverrides] = useState<
    ReadonlyMap<string, RunCopyOverrides>
  >(() => {
    const seeded = new Map<string, RunCopyOverrides>();
    for (const p of pieces) {
      const own: RunCopyOverrides = {};
      const conditionId = p.mark?.conditionId;
      const certificateStatusId = p.mark?.certificateStatusId;
      if (conditionId && conditions.some((c) => c.id === conditionId))
        own.conditionId = conditionId;
      const certificate = markedCertificate({
        conditionId: own.conditionId ?? null,
        certificateStatusId:
          certificateStatusId &&
          certificateStatuses.some((c) => c.id === certificateStatusId)
            ? certificateStatusId
            : null,
      });
      if (certificate !== null) own.certificateStatusId = certificate;
      if (Object.keys(own).length > 0) seeded.set(p.tileId, own);
    }
    return seeded;
  });
  /**
   * A tile's faults (#1558) — **only ever the tile's own**: a fault belongs to one piece, so the run
   * has no shared answer for it. Absent while the tile still holds the faults marked on it, which is
   * what it opens on; set once the collector changes them.
   */
  const [faults, setFaults] = useState<ReadonlyMap<string, FaultEntry[]>>(
    new Map(),
  );
  /**
   * The copy each row replaces (#1937), held against the stamp it was chosen for: a row re-pointed at
   * another stamp no longer replaces anything, rather than carrying a copy of the old stamp over.
   */
  const [replaces, setReplaces] = useState<
    ReadonlyMap<string, { stampId: string; itemId: string }>
  >(new Map());
  const replacesOf = (tileId: string, stampId: string | null) => {
    const chosen = replaces.get(tileId);
    return chosen && chosen.stampId === stampId ? chosen.itemId : null;
  };
  /**
   * A tile's value modifier (#3215, the copy dialog's #2357) as typed — **the tile's own and nothing
   * else**, as its faults are: a modifier is a catalogue exception read off one piece, so the run has
   * no shared answer for it. Empty to start, never the last run's (#2398).
   */
  const [modifiers, setModifiers] = useState<
    ReadonlyMap<string, ValueModifierDraft>
  >(new Map());
  /** Why a tile's modifier does not read as one — said on that tile when *Identify* is pressed. */
  const [modifierError, setModifierError] = useState<{
    tileId: string;
    message: string;
  } | null>(null);
  const modifierDraftOf = (tileId: string) =>
    modifiers.get(tileId) ?? EMPTY_VALUE_MODIFIER_DRAFT;
  const parsedModifierOf = (tileId: string) => {
    const draft = modifierDraftOf(tileId);
    return parseValueModifierInput(draft.percent, draft.amount, draft.note);
  };
  const { data: faultDictionary } = useCollectionFaults(collectionId);
  /** The faults a tile's copy is created with: the collector's, or the ones marked on the tile. */
  const faultsOf = (piece: IdentifiedPiece): FaultEntry[] =>
    faults.get(piece.tileId) ??
    markFaultIds(piece.mark).map((id) => ({ id, name: "" }));
  /**
   * The run's tags (#1599) — reaching every tile, and starting empty: tags are never carried over
   * from the previous identification (settled with the collector).
   */
  const [sharedTags, setSharedTags] = useState<TagEntry[]>([]);
  /**
   * A tile's own tags (#1599): what it adds to the run's and which of the run's it drops. **A tile's
   * marked tags start here**, as its marked condition does in `overrides`, so its row says *own tags*.
   */
  const [ownTags, setOwnTags] = useState<ReadonlyMap<string, RunTileOwnTags>>(
    () => {
      const seeded = new Map<string, RunTileOwnTags>();
      for (const p of pieces) {
        const marked = markTagIds(p.mark);
        if (marked.length > 0) {
          seeded.set(p.tileId, {
            add: marked.map((id) => ({ id, name: "", color: null })),
            drop: [],
          });
        }
      }
      return seeded;
    },
  );
  /** Tiles whose tags the collector has changed — until then a tile's own tags are its marks. */
  const [tagsTouched, setTagsTouched] = useState<ReadonlySet<string>>(
    new Set(),
  );
  /** Bumped by *As for all*, so the tile's field opens afresh on the run's tags. Never by an edit in
   * the field itself, which reports half-typed words and must keep its text. */
  const [tagResets, setTagResets] = useState(0);
  const { data: tagDictionary } = useCollectionTags(collectionId);
  /** The tags a tile's copy is created with: the run's, less what it drops, plus its own. */
  const tagsOf = (piece: IdentifiedPiece): TagEntry[] =>
    runTileTags(sharedTags, ownTags.get(piece.tileId));
  /** Chips named and coloured from the dictionary — a marked tag arrives as its id alone, and one
   * deleted since is left out. */
  const namedTags = (entries: readonly TagEntry[]): TagEntry[] =>
    entries.flatMap((t) => {
      if (t.id === null) return [t];
      const tag = tagDictionary?.find((d) => d.id === t.id);
      return tag ? [{ id: tag.id, name: tag.name, color: tag.color }] : [];
    });
  const inRun = pieces.filter((p) => !removed.has(p.tileId));
  /** The same refusal for the footer, naming the row — said only while that tile is in the run. */
  const modifierRefusal = (() => {
    if (!modifierError) return undefined;
    const index = inRun.findIndex((p) => p.tileId === modifierError.tileId);
    return index === -1 ? undefined : `#${index + 1}: ${modifierError.message}`;
  })();
  /** Where the AI's reads place the tiles on this checklist (#3411): each on the first row of its
   * read, when the run can assign that stamp — and only when an AI action opened the run (#3433); a
   * checklist picked by hand is placed by nothing. Read off what the tiles already carry — nothing is
   * asked of the AI here. Never for a run of one stamp, which has its stamp. */
  const aiPlaced: ReadonlyMap<string, string> =
    !oneStampId && checklist
      ? runStartPlacements(
          pieces,
          (p) => runCanAssign(checklist, p),
          openedFromAi,
        )
      : new Map();
  /** Whether the run stands on the AI's placements (#3411) — its start when any tile is placed, left
   * by *Assign in turn*, taken again by *Place as the AI read*. */
  const [aiPlacing, setAiPlacing] = useState(false);
  const placedNow = aiPlacing ? aiPlaced : null;
  const aiOf = (tileId: string) =>
    pieces.find((p) => p.tileId === tileId)?.ai ?? null;
  const assignments = assignInTurn(
    inRun.map((p) => p.tileId),
    sequence,
    corrections,
    placedNow,
  );
  // Every tile of a run of one stamp is that stamp (#3008): the same stamp twice is the point there,
  // not a slip to flag.
  const repeated = oneStampId ? new Set<string>() : repeatedStamps(assignments);
  /** Tiles on a stamp with variants of its own rather than a final variant (#1247) — flagged, never
   * refused: a copy of an umbrella is a legitimate unknown-variant copy. */
  const onUmbrella = tilesOnUmbrella(
    assignments,
    (id) => memberById.get(id)?.isUmbrella ?? false,
  );
  const blockers = runBlockers(assignments);
  const turnOf = new Map(inRun.map((p, i) => [p.tileId, i + 1]));
  /** Tile numbers start again on every card: a run over two names each tile's card (#3418). */
  const spansCards = piecesSpanCards(pieces);

  /** The tile in hand. Follows the run when that tile is taken out of it. */
  const [activeId, setActiveId] = useState(pieces[0]?.tileId ?? "");
  const active = inRun.find((p) => p.tileId === activeId) ?? inRun[0] ?? null;
  const activeIndex = active ? inRun.indexOf(active) : -1;
  const activeAssignment = active ? assignments[activeIndex] : null;
  /** *Hide assigned* (#1579): the tile in hand's list without the stamps other tiles have taken, so a
   * long checklist assigned by hand shows what is still left. Off by default, remembered per
   * collection for the next run. */
  const [hideAssigned, setHideAssigned] = usePersistedFlag(
    `stamporama:intake:runHideAssigned:${collectionId}`,
  );
  const unassigned = withoutAssigned(
    choices,
    assignments,
    active?.tileId ?? "",
  );
  const listed = hideAssigned ? unassigned.choices : choices;
  /** The branches folded in the stamp list (#1584), each with the stamp the tile in hand had when it
   * was folded — so the branch holding the current stamp opens when another tile comes into hand. */
  const [folds, setFolds] = useState<ReadonlyMap<string, string | null>>(
    () => new Map(),
  );

  /** How the run starts (#1526), decided once, as the checklist is first read: in turn when the ticked
   * tiles are as many as its stamps, otherwise as after *Clear assignments*, the first tile in hand.
   * Adjusted while rendering rather than in an effect, so no frame is drawn with the in-turn answers;
   * a refetch after a stamp is added does not decide it again. */
  const [startDecided, setStartDecided] = useState(false);
  /** The checklist's stamp count, while the run stands on the unassigned start — what the note above
   * the run says. Gone once the collector assigns in turn after all. */
  const [unassignedStart, setUnassignedStart] = useState<number | null>(null);
  if (!startDecided && checklist) {
    setStartDecided(true);
    const start = oneStampId
      ? "in-turn"
      : runStart(pieces.length, checklist.stampIds.length, aiPlaced.size);
    if (start === "ai") {
      // Placed by the AI (#3411): each tile on its read's first row, the rest without a stamp — and
      // the rows in catalogue order (#3417), so the values are typed down the price list, whatever
      // order the set sits on the card in. The first of them is the tile in hand.
      setAiPlacing(true);
      const order = aiRunOrder(
        pieces.map((p) => p.tileId),
        aiPlaced,
        checklist.stampIds,
      );
      setAiOrder(order);
      setActiveId(order[0] ?? "");
    } else if (start === "unassigned") {
      setUnassignedStart(checklist.stampIds.length);
      setCorrections(clearedAssignments(pieces.map((p) => p.tileId)));
      setActiveId(pieces[0]?.tileId ?? "");
    }
  }

  /** What the open viewer is gauging (#740), and the watermark the collector says they can see. */
  const [gauge, setGauge] = useState<number | null>(null);
  const [watermarkPick, setWatermarkPick] = useState("");
  const watermarks: { id: string; name: string }[] = [];
  for (const m of members) {
    const name = m.attributes.watermark;
    if (name && !watermarks.some((w) => w.id === name))
      watermarks.push({ id: name, name });
  }
  const watermarkSeen = watermarks.some((w) => w.id === watermarkPick)
    ? watermarkPick
    : "";
  const anyPerforation = members.some((m) => m.attributes.perforation);
  /** The perforations among the tiles of a run of one stamp (#3806): more than one is a warning above
   * the rows. Tiles given a checklist's stamps are different stamps to begin with, so each is compared
   * with its own stamp instead, on its row. */
  const perforations = oneStampId
    ? perforationGroups(inRun.map((p) => ({ id: p.tileId, perforation: p.perforation })))
    : [];
  const perforationStandsOut = tilesStandingOut(perforations);

  // ── The shared details, remembered the way the condition step remembers them ────────────────
  const lotOptions = lotChoice?.lots ?? [];
  /** A repeat's answers (#757, #3217), or the corrected copy's own (#584, #3218), as *For all tiles*
   * opens on them — null on every other way in. Read once, as the dialog opens: the formats may not
   * be in yet, so such a format stands until it can be checked, below. */
  const [openingAnswers] = useState(() => {
    const opening = correction ? correction.answers : repeat;
    return opening
      ? runSharedFromRepeat(opening, {
          conditionIds: conditions.map((c) => c.id),
          certificateStatusIds: certificateStatuses.map((c) => c.id),
          formatIds: null,
          locationIds: locations.filter((l) => l.assignable).map((l) => l.id),
          lotIds: lotOptions.map((l) => l.id),
        })
      : null;
  });
  const [conditionId, setSharedConditionId] = useState(() => {
    if (openingAnswers) return openingAnswers.conditionId;
    const last = readLast(LS_LAST_CONDITION, collectionId);
    return conditions.some((c) => c.id === last) ? last : "";
  });
  const [certificateStatusId, setSharedCertificateStatusId] = useState(() => {
    if (openingAnswers) return openingAnswers.certificateStatusId;
    const last = readLast(LS_LAST_CERT, collectionId);
    return certificateStatuses.some((c) => c.id === last) ? last : "";
  });
  /** Whether each shared field still holds the value it opened on (#1550) — said beside it as *last
   * used*, or *as repeated* on a repeat (#3217), as the condition step says it, until the collector
   * changes it. An empty one is labelled neither way: it was not seeded from anywhere — and neither
   * is a correction's (#3218), which is what the copy is. */
  const [sharedFromLast, setSharedFromLast] = useState({
    condition: !correction && conditionId !== "",
    certificate: !correction && certificateStatusId !== "",
  });
  const sharedOrigin = openingAnswers ? ("repeated" as const) : ("last-used" as const);
  const setConditionId = (value: string) => {
    setSharedConditionId(value);
    setSharedFromLast((s) => ({ ...s, condition: false }));
  };
  const setCertificateStatusId = (value: string) => {
    setSharedCertificateStatusId(value);
    setSharedFromLast((s) => ({ ...s, certificate: false }));
  };
  // Never remembered (#573): a sticky format would mark every later single as a block. A repeat
  // brings its own (#757) — the collector pressed a row that named it, so it was asked for — and a
  // correction opens on the copy's (#3218).
  const [formatId, setFormatId] = useState(openingAnswers?.formatId ?? "");
  // A repeated format this screen does not offer — deleted since, or of a piece kind — is no
  // answer: it falls back to none, as the condition step has it. Adjusted while rendering, once the
  // dictionary is in, rather than in an effect that would draw the stale one first.
  if (
    formatsLoaded &&
    formatId &&
    !offeredFormats.some((f) => f.id === formatId)
  ) {
    setFormatId("");
  }
  // The run is identification, so it opens on — and writes back — identification's own remembered
  // location (#3408): storing in Sort mode never changes it.
  const [location, setSharedLocation] = useState(() => {
    if (openingAnswers) return openingAnswers.location;
    return {
      locationId: readLastLocation("identify", collectionId, locations),
      locationRef: "",
    };
  });
  /** Labelled like the condition above (#3408) while the location is the one it opened on. A typed
   * ref leaves the place as it was, so only a change of place clears it. */
  const [locationFromLast, setLocationFromLast] = useState(
    !correction && location.locationId !== "",
  );
  const setLocation = (value: { locationId: string; locationRef: string }) => {
    if (value.locationId !== location.locationId) setLocationFromLast(false);
    setSharedLocation(value);
  };
  const [disposition, setDisposition] = useState(() => {
    if (openingAnswers) return openingAnswers.disposition;
    const flags = new Set(
      readLast(LS_LAST_DISPOSITION, collectionId).split(",").filter(Boolean),
    );
    return exclusiveIdentifyDisposition({
      inCollection: flags.has("inCollection"),
      forSale: flags.has("forSale"),
      forTrade: flags.has("forTrade"),
    });
  });
  const [lotId, setLotId] = useState(() => {
    if (!lotChoice || lotOptions.length === 0) return "";
    if (openingAnswers) return openingAnswers.lotId;
    const last = readLast(
      LS_LAST_SCAN_LOT,
      `${collectionId}:${lotChoice.purchaseId}`,
    );
    return lotOptions.some((l) => l.id === last) ? last : lotOptions[0].id;
  });
  const asksForLot = lotChoice != null && lotOptions.length > 1;
  // What the run's *More details* holds (#3017), named on its folded line.
  const runMoreDetails = moreDetailsSummary({
    certificate: certificateStatuses.find((c) => c.id === certificateStatusId)
      ?.abbreviation,
    format: formats.find((f) => f.id === formatId)?.name,
    tags: sharedTags.map((e) => e.name),
  });
  const shared: RunCopyDetails = {
    conditionId,
    certificateStatusId,
    formatId,
    lotId,
    location,
    disposition,
  };
  /** The fields this collection and this card ask at all. */
  const fields = RUN_DETAIL_FIELDS.filter(
    (f) =>
      (f !== "formatId" || offeredFormats.length > 0) && (f !== "lotId" || asksForLot),
  );

  const resolved = assignments.map((a) =>
    resolveRunCopyDetails(shared, overrides.get(a.tileId)),
  );
  const withoutCondition = assignments.filter(
    (_, i) => !resolved[i].conditionId,
  );
  // What the collecting goals say about each row (#3126): **one read for the whole run**, worked
  // out per row from its own answers. Nothing is read past one query while no goal covers a stamp.
  const { data: goalHints } = useIntakeGoalHints(
    collectionId,
    assignments.flatMap((a) => (a.stampId ? [a.stampId] : [])),
  );
  const pieceFormat = (formatId: string) =>
    formats.some((f) => f.id === formatId && f.pieceKind !== null);
  /** A row as the hint reads it. The value a threshold is compared with is the one on file — a
   *  figure typed in the row counts once it is saved. */
  const hintFormOf = (i: number) => ({
    conditionId: resolved[i].conditionId,
    certificateStatusId: resolved[i].certificateStatusId,
    formatId: resolved[i].formatId,
    hasFaults: faultsOf(inRun[i]).length > 0,
  });
  // A goal asks some row for a certificate at its value: the run's certificate field is shown
  // outright rather than folded under *More details* (this amends #3017).
  const certificateAsked = assignments.some(
    (a, i) =>
      !pieceFormat(resolved[i].formatId) &&
      goalsAskCertificate(goalHints, a.stampId, hintFormOf(i)),
  );
  /** The hint's *Replace…* on a row with several replaceable copies: that row's own picker. */
  const [replacesOpenSignals, setReplacesOpenSignals] = useState<
    ReadonlyMap<string, number>
  >(new Map());

  // ── Catalogue values (#1220's scope change, #593's rules) ───────────────────────────────────
  /** The umbrellas the run lands on, each read as the variant grid's own subtree (#2161) — the tree
   * the single tile's section prices (#1337), so the two agree on which stamps are an umbrella's
   * variants, in which order, and which of them a catalogue prices directly. */
  const isUmbrella = (stampId: string) =>
    memberById.get(stampId)?.isUmbrella === true;
  /**
   * What the run has read of its values, kept across reads (#2260): the trees, what is on file per
   * subject and the catalogues they name. **One read answers the whole run** — every umbrella's tree,
   * its variants' prices and every row's — and a change to the run asks only for the subjects it
   * brings, so every other row keeps its field and what was typed in it meanwhile.
   */
  const [runValues, setRunValues] = useState(() =>
    emptyRunValues<
      VariantPriceRow[],
      BulkQuickPriceRow,
      BulkQuickPriceCatalog
    >(),
  );
  /** The rows' own subjects — what the run asks the read for; it adds the umbrellas' variants. */
  const toRead = runSubjectsToRead(
    runPriceSubjects(assignments, resolved),
    runValues,
  );
  const valuesRead = useQuery({
    queryKey: [
      "issueRunCatalogValues",
      runValues.generation,
      toRead.map((s) => s.key).join(","),
    ] as const,
    queryFn: async () => {
      const generation = runValues.generation;
      const asked = toRead.map(
        ({ stampId, conditionId, certificateStatusId }) => ({
          stampId,
          conditionId,
          certificateStatusId,
        }),
      );
      const { getRunCatalogValuesAction } =
        await import("@/app/actions/checklists");
      const r = await getRunCatalogValuesAction(collectionId, {
        subjects: asked,
        umbrellaIds: [
          ...new Set(
            asked.flatMap((s) => (isUmbrella(s.stampId) ? [s.stampId] : [])),
          ),
        ],
      });
      if (r.status === "error") throw new Error(r.message);
      setRunValues((prev) =>
        mergeRunValues(prev, generation, asked, r, (c) => c.catalogNameId),
      );
      return true;
    },
    // Not before the members are in: they say which stamps are umbrellas, and a subject read as
    // no umbrella would not be read again for its tree.
    enabled: toRead.length > 0 && !membersLoading,
    staleTime: Infinity,
    gcTime: 0,
  });
  /** A save makes what was read stale: the whole run is read again, its figures staying meanwhile. */
  const rereadValues = () => setRunValues(refreshRunValues);
  const treeOf = runValues.trees;
  /** Every stamp under an umbrella, in tree order — empty while its tree is being read, so the row
   * asks for nothing meanwhile rather than for a price of the umbrella. An umbrella that can also be
   * the main type asks for the main type's price first, on its own row of the tree (#3202), and for
   * its unsettled price under it (#3214). */
  const variantsOf: RunVariantsOf = (stampId) => {
    if (!isUmbrella(stampId)) return null;
    return runUmbrellaVariants(treeOf.get(stampId) ?? [], stampId);
  };
  /** The prices this run can record — one per stamp × condition × certificate, never per tile, and
   * on an umbrella's row its variants' (#2161). */
  const priceSubjects = runPriceSubjects(assignments, resolved, variantsOf);
  /** Whether a subject is still to be read — the rows the read is out for show it. */
  const valueReading = (key: string | null) =>
    key != null && !runValues.fresh.has(key) && !valuesRead.isError;
  /** What was typed, by subject — so a figure typed on one tile is the figure of every tile sharing
   * its stamp and condition, and a change of condition leaves it under the subject it was typed for
   * rather than moving it onto another. */
  const [typedPrices, setTypedPrices] = useState<ReadonlyMap<string, string>>(
    new Map(),
  );
  const [savingPrices, setSavingPrices] = useState(false);
  const [priceError, setPriceError] = useState<string | undefined>();
  /** The field for one subject, or null where there is none — no primary catalogue, or the read for
   * it not in yet. `typed` is what was typed, for a submit that cannot wait for the state (#2540). */
  const priceField = (
    key: string | null,
    typed: ReadonlyMap<string, string> = typedPrices,
  ) => {
    if (!key) return null;
    const row = runValues.rows.get(key);
    if (!row?.primaryCatalogNameId) return null;
    const catalog = runValues.catalogs.get(row.primaryCatalogNameId);
    const recorded = row.amounts[row.primaryCatalogNameId] ?? null;
    return {
      catalog,
      value: {
        catalogNameId: row.primaryCatalogNameId,
        amount: typed.get(key) ?? recorded ?? "",
        recorded,
        loading: !runValues.fresh.has(key),
      },
    };
  };
  const canConfirm =
    checklist !== null &&
    inRun.length > 0 &&
    blockers.length === 0 &&
    withoutCondition.length === 0 &&
    !membersLoading &&
    !savingPrices;

  /**
   * The values **on the run's own rows** (#1229): each row's field is the field — no row to select
   * first — and of the tiles sharing a stamp × condition × certificate only the first in run order
   * carries one, the rest showing its figure. All of them read and write `typedPrices` by subject.
   */
  const valueSlots = runValueSlots(assignments, resolved, variantsOf);
  const valueFields = valueSlots.map((slot) => priceField(slot.key));
  /** The editable fields in run order — what Tab walks: an umbrella's row walks its variants. */
  const valueKeys = runValueKeys(valueSlots, (key) => priceField(key) != null);
  /**
   * What an umbrella is worth in one condition and certificate, off the run's own fields (#2161):
   * a figure recorded on it plainly, else the lowest of its variants' as typed or on file, and how
   * many variants are still unpriced — `summarizeUmbrellaCell`, the single tile's section's own rule,
   * so the two cannot disagree. Null while its tree is being read.
   */
  const umbrellaValue = (
    umbrellaId: string,
    treeRootId: string,
    d: RunCopyDetails,
  ) => {
    const rows = treeOf.get(treeRootId);
    if (!rows) return null;
    const amountOf = (id: string) =>
      priceField(
        catalogValueSubjectKey(id, d.conditionId, d.certificateStatusId),
      )?.value.amount ?? "";
    return summarizeUmbrellaCell({
      rows,
      umbrellaId,
      own: amountOf(umbrellaId),
      amountOf: (id) => parseCellAmount(amountOf(id)),
      markOf: (id) => cellMark(amountOf(id)),
    });
  };
  // Written from the full grid (#2161): the run's read is stale once it closes having saved.
  const fullGrid = useVariantPriceGrid({ collectionId, onSaved: rereadValues });
  const priceInputs = useRef(new Map<string, HTMLInputElement | null>());
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  /** Tab walks the values and nothing else, and off the last one lands on Identify (#726). */
  function tabThroughValues(
    e: React.KeyboardEvent<HTMLInputElement>,
    key: string,
  ) {
    if (e.key !== "Tab") return;
    const confirm = confirmRef.current;
    const target = runValueTabTarget(
      valueKeys,
      key,
      e.shiftKey,
      confirm != null && !confirm.disabled,
    );
    if (target === null) return;
    e.preventDefault();
    if (target === "confirm") {
      confirm?.focus();
      return;
    }
    const input = priceInputs.current.get(target.key);
    input?.focus();
    input?.select();
  }
  /** The missing-values question Enter asks (#2540), open or not. */
  const [askingMissing, setAskingMissing] = useState(false);
  /**
   * Enter in a value field (#2540): identifies, as *Identify* does — or asks first while rows have no
   * value — and does nothing while identifying is not possible. The field settles its amount on
   * Enter before this runs, so what it now holds is passed on rather than read from a state that has
   * not caught up.
   */
  function enterInValue(e: React.KeyboardEvent<HTMLInputElement>, key: string) {
    if (e.nativeEvent.isComposing) return;
    e.preventDefault();
    const typed = new Map(typedPrices).set(key, e.currentTarget.value);
    switch (runValueEnter(canConfirm && !isPending, valuesMissing, inRun.length)) {
      case "identify":
        void submit(typed);
        return;
      case "ask":
        setTypedPrices(typed);
        setAskingMissing(true);
        return;
      case "nothing":
        return;
    }
  }
  /** *Go back*: the question closes and the cursor goes to the first value still missing. */
  function backToMissing() {
    setAskingMissing(false);
    const key = firstMissingValueKey(
      valueSlots,
      missingRows,
      (k) => priceField(k) != null,
      (k) => priceField(k)?.value.amount ?? "",
    );
    // After the question has gone, or its shell would take the focus back on the way out.
    requestAnimationFrame(() => {
      const input = key ? priceInputs.current.get(key) : null;
      input?.focus();
      input?.select();
    });
  }
  /**
   * The cursor starts in the first value field, its content selected (#2540) — once it is there:
   * the values may still be being read as the dialog opens. A press or a key anywhere before that
   * means the collector has put the focus somewhere of their own, and it is left there.
   */
  const initialFocus = useRef<"waiting" | "done">("waiting");
  useEffect(() => {
    const stop = () => {
      initialFocus.current = "done";
    };
    document.addEventListener("pointerdown", stop, true);
    document.addEventListener("keydown", stop, true);
    return () => {
      document.removeEventListener("pointerdown", stop, true);
      document.removeEventListener("keydown", stop, true);
    };
  }, []);
  const firstValueKey = valueKeys[0] ?? null;
  useEffect(() => {
    if (initialFocus.current === "done" || !firstValueKey) return;
    const input = priceInputs.current.get(firstValueKey);
    if (!input || input.disabled) return;
    initialFocus.current = "done";
    input.focus();
    input.select();
  }, [firstValueKey]);
  /** What every value field of the run is wired with — a row's own, or a variant's under an
   * umbrella's row: typed by subject, walked by Tab, confirmed by Enter. */
  const fieldProps = (key: string | null): RunFieldProps => ({
    disabled: isPending || savingPrices,
    inputRef: (el) => {
      if (key) priceInputs.current.set(key, el);
    },
    onChange: (v) => {
      if (key) setTypedPrices((prev) => new Map(prev).set(key, v));
    },
    onKeyDown: (e) => {
      if (!key) return;
      if (e.key === "Enter") enterInValue(e, key);
      else tabThroughValues(e, key);
    },
  });
  /** *Use* on a row's values-on-file line (#3213): the figure goes into the row's field as typing
   * would, and the cursor with it. */
  const takeValueOnFile = (key: string, price: string) => {
    setTypedPrices((prev) => new Map(prev).set(key, price));
    priceInputs.current.get(key)?.focus();
  };
  const subjectFields = priceSubjects.map((s) => priceField(s.key));
  const runCatalogs = new Set(
    subjectFields.flatMap((f) => (f ? [f.value.catalogNameId] : [])),
  );
  const runCatalog =
    runCatalogs.size === 1
      ? subjectFields.find((f) => f != null)?.catalog
      : undefined;
  /** The rows still without a value — on an umbrella's row, while none of its variants is priced
   * (#2161); a row whose fields are not read yet is not counted. */
  const missingRows = valueSlots.flatMap((slot, i) => {
    if (slot.entryIndex !== i) return [];
    const stampId = assignments[i].stampId;
    if (slot.variants && stampId) {
      const asked = slot.variants.some(
        (v) => v.entryIndex !== null && priceField(v.key),
      );
      return asked &&
        umbrellaValue(stampId, stampId, resolved[i])?.value == null
        ? [i]
        : [];
    }
    return valueFields[i]?.value.amount.trim() === "" ? [i] : [];
  });
  const valuesMissing = missingRows.length;
  /** Whether any row asks for an umbrella's variants — what the note above the run then says. */
  const asksForVariants = valueSlots.some(
    (slot) => slot.variants && slot.variants.length > 0,
  );

  const describe = (field: RunDetailField, d: RunCopyDetails): string => {
    switch (field) {
      case "conditionId":
        return (
          conditions.find((c) => c.id === d.conditionId)?.name ?? "none chosen"
        );
      case "certificateStatusId":
        return (
          certificateStatuses.find((c) => c.id === d.certificateStatusId)
            ?.name ?? "none"
        );
      case "formatId":
        return formats.find((f) => f.id === d.formatId)?.name ?? "single";
      case "lotId":
        return lotOptions.find((l) => l.id === d.lotId)?.label ?? "—";
      case "location": {
        const name = locations.find(
          (l) => l.id === d.location.locationId,
        )?.name;
        if (!name) return "none";
        return d.location.locationRef
          ? `${name} · ${d.location.locationRef}`
          : name;
      }
      case "disposition": {
        const on = [
          d.disposition.inCollection && "in collection",
          d.disposition.forSale && "for sale",
          d.disposition.forTrade && "for trade",
        ].filter(Boolean);
        return on.length > 0 ? on.join(", ") : "none";
      }
    }
  };

  function setOwn<K extends RunDetailField>(
    tileId: string,
    field: K,
    value: RunCopyDetails[K] | undefined,
  ) {
    setOverrides((prev) => {
      const next = new Map(prev);
      const own: RunCopyOverrides = { ...(next.get(tileId) ?? {}) };
      if (value === undefined) delete own[field];
      else own[field] = value;
      if (Object.keys(own).length === 0) next.delete(tileId);
      else next.set(tileId, own);
      return next;
    });
  }

  /** A row's *Replaces…* (#1937): choosing a copy makes *In collection* alone the row's own
   * disposition (#1972) — from the row's button and from the comparison alike (#2883). */
  function chooseReplaces(
    tileId: string,
    stampId: string,
    itemId: string | null,
  ) {
    setReplaces((prev) => {
      const next = new Map(prev);
      if (itemId) next.set(tileId, { stampId, itemId });
      else next.delete(tileId);
      return next;
    });
    if (itemId) setOwn(tileId, "disposition", { ...REPLACING_DISPOSITION });
  }

  /** A stamp picked for the tile in hand: it is assigned, and the next tile still without a stamp
   * comes into hand, so assigning by hand is one click per tile (#1523). With none left the tile in
   * hand stays. */
  function pick(tileId: string, stampId: string) {
    const next = new Map(corrections).set(tileId, stampId);
    setCorrections(next);
    const ahead = nextWithoutStamp(
      assignInTurn(
        inRun.map((p) => p.tileId),
        sequence,
        next,
        placedNow,
      ),
      tileId,
    );
    if (ahead) setActiveId(ahead);
  }

  /** *Back to its turn*: the tile takes its turn again, whether it was corrected or cleared. */
  function backToTurn(tileId: string) {
    setCorrections((prev) => {
      const next = new Map(prev);
      next.delete(tileId);
      return next;
    });
  }

  /** *Clear assignments* (#1523): every tile of the run without a stamp, the first one in hand. A tile
   * taken out is cleared too, so one put back waits to be assigned by hand like the rest. */
  function clearAll() {
    setCorrections(clearedAssignments(pieces.map((p) => p.tileId)));
    if (inRun[0]) setActiveId(inRun[0].tileId);
  }

  /** *Assign in turn*: the whole run back to the in-turn assignment, the counterpart of clearing. */
  function assignAllInTurn() {
    setCorrections(new Map());
    setUnassignedStart(null);
    setAiPlacing(false);
  }

  /** *Place as the AI read* (#3411): every tile back on its read's first row, every correction
   * dropped — the start a run placed by the AI had, after *Assign in turn* or a slip. */
  function placeByAi() {
    setCorrections(new Map());
    setUnassignedStart(null);
    setAiPlacing(true);
  }

  function takeOut(tileId: string) {
    const index = inRun.findIndex((p) => p.tileId === tileId);
    const neighbour = inRun[index + 1] ?? inRun[index - 1];
    setRemoved((prev) => new Set(prev).add(tileId));
    if (tileId === active?.tileId && neighbour) setActiveId(neighbour.tileId);
  }

  function putBack(tileId: string) {
    setRemoved((prev) => {
      const next = new Set(prev);
      next.delete(tileId);
      return next;
    });
  }

  /** The row whose held copies are open beside its tile (#1583) — the single tile's comparison
   * (#1207), reached from the run's held line. */
  const [comparingId, setComparingId] = useState<string | null>(null);
  /** The held copy the comparison opens on, when a thumbnail opened it (#3212) — null for the list. */
  const [comparingFocus, setComparingFocus] = useState<string | null>(null);
  const comparingIndex = comparingId
    ? inRun.findIndex((p) => p.tileId === comparingId)
    : -1;
  const comparingStampId =
    comparingIndex >= 0 ? assignments[comparingIndex].stampId : null;

  // ── The stamp in hand: its editor, its held copies, its picture (#3212) ───────────────────────
  /** The stamp the right column's tools act on: the run's one stamp, or the tile in hand's. */
  const stampInHand = oneStampId ?? activeAssignment?.stampId ?? null;
  // *Edit stamp…* (#3112's editor, beside the stamp): a save re-reads the members through the shared
  // invalidation — chips, names and pictures redraw — and the run's catalogue values, which the
  // editor can change. Nothing typed in the run is touched.
  const editStamp = useEditPickedStamp({
    collectionId,
    stampId: stampInHand,
    disabled: isPending || savingPrices,
    onSaved: () => {
      void runChecklist.refetch();
      rereadValues();
    },
  });
  // The stamp's picture (#1340, answered per stamp in a run): the collector's own answers, each held
  // against the stamp it was given for. A stamp nobody touched keeps its default — on when it has no
  // photo — which is the write's auto-seed.
  const [stampPhotoChoices, setStampPhotoChoices] = useState<
    ReadonlyMap<string, { on: boolean; tileId: string }>
  >(new Map());
  const { data: stampInHandPhotos } = useStampPhotos(collectionId, stampInHand);
  const stampPhotoTilesOf = (stampId: string) =>
    runStampPhotoTiles(stampId, assignments, resolved, (tileId) => {
      const piece = inRun.find((p) => p.tileId === tileId);
      return piece ? pieceFrontPhotoId(piece) !== null : false;
    });
  /** The tiles whose front the stamp in hand can take — singles of that stamp with a front. */
  const photoTiles = stampInHand ? stampPhotoTilesOf(stampInHand) : [];
  const stampPhoto = (() => {
    if (!stampInHand || photoTiles.length === 0) return null;
    const own = stampPhotoChoices.get(stampInHand);
    // An answer whose tile is no longer offered: *on* goes back to the default, *off* stands.
    const standing = !own
      ? null
      : photoTiles.includes(own.tileId)
        ? own
        : own.on
          ? null
          : { on: false, tileId: photoTiles[0] };
    return effectiveStampPhotoChoice({
      stampId: stampInHand,
      choice: standing ? { stampId: stampInHand, ...standing } : null,
      stampPhotoCount: stampInHandPhotos?.length,
      defaultTileId: photoTiles[0],
    });
  })();
  /** Under the stamp in hand: the copies held of it, to look at, and whether a tile's front becomes
   * its photo — what the single tile's step shows beside the stamp (#1621, #1340). */
  const stampTools =
    stampInHand && active ? (
      <>
        <HeldCopyThumbs
          // Per stamp, so another tile's stamp starts from its own read.
          key={stampInHand}
          collectionId={collectionId}
          stampId={stampInHand}
          conditions={conditions}
          certificateStatuses={certificateStatuses}
          // A run's tiles are not identified yet, so none has a copy of its own to leave out —
          // but a correction's has (#3218): the copy it re-answers is the piece on screen (#1207).
          excludeItemId={correction?.itemId ?? null}
          onOpen={(itemId) => {
            setComparingFocus(itemId);
            setComparingId(active.tileId);
          }}
        />
        <TileStampPhotoField
          collectionId={collectionId}
          // The tiles that can give the picture; with none, the stamp's own tiles, so the field can
          // say why it offers nothing.
          pieces={inRun.filter((p, i) =>
            photoTiles.length > 0
              ? photoTiles.includes(p.tileId)
              : assignments[i].stampId === stampInHand,
          )}
          stampPhotos={stampInHandPhotos}
          offered={photoTiles.length > 0}
          on={stampPhoto?.on}
          tileId={stampPhoto?.tileId ?? ""}
          disabled={isPending}
          onChange={(next) =>
            setStampPhotoChoices((prev) => new Map(prev).set(stampInHand, next))
          }
        />
      </>
    ) : null;

  async function submit(typed: ReadonlyMap<string, string> = typedPrices) {
    // A tile's value modifier that does not read as one (#3215) stops the run here, on that tile,
    // before anything is written — the condition step's own refusal (#2398).
    for (const a of assignments) {
      const parsed = parsedModifierOf(a.tileId);
      if (!parsed.ok) {
        setActiveId(a.tileId);
        setModifierError({ tileId: a.tileId, message: parsed.message });
        return;
      }
    }
    // The prices go **first** and on their own (#593's rule): a figure read off the paper catalogue
    // must not be dropped in silence, so a failed write stops here and nothing is created. A retry
    // after a later refusal writes nothing twice — the fields now prefill from what is on file.
    const changed = changedRunPrices(
      priceSubjects,
      (key) => priceField(key, typed)?.value ?? null,
    );
    if (changed.length > 0) {
      setSavingPrices(true);
      setPriceError(undefined);
      const { quickSetCatalogPricesBulkAction } =
        await import("@/app/actions/stamps");
      const r = await quickSetCatalogPricesBulkAction(collectionId, changed);
      setSavingPrices(false);
      if (r.savedRows > 0) rereadValues();
      if (r.status === "error") {
        setPriceError(r.message);
        return;
      }
    }
    writeLast(LS_LAST_CONDITION, collectionId, conditionId);
    writeLast(LS_LAST_CERT, collectionId, certificateStatusId);
    writeLastLocation("identify", collectionId, location.locationId);
    writeLast(
      LS_LAST_DISPOSITION,
      collectionId,
      (["inCollection", "forSale", "forTrade"] as const)
        .filter((k) => disposition[k])
        .join(","),
    );
    if (lotChoice && lotId) {
      writeLast(
        LS_LAST_SCAN_LOT,
        `${collectionId}:${lotChoice.purchaseId}`,
        lotId,
      );
    }
    onSubmit({
      checklistId: oneStampId ? null : checklistId,
      stampId: oneStampId,
      shared,
      tiles: assignments.map((a, i) => ({
        tileId: a.tileId,
        stampId: a.stampId,
        overrides: overrides.get(a.tileId) ?? null,
        faults: faultsOf(inRun[i]),
        tags: tagsOf(inRun[i]),
        // A piece that is one of several stamps replaces no copy (#1937), and neither does a
        // correction (#3218).
        replacesItemId: candidates || correction ? null : replacesOf(a.tileId, a.stampId),
        valueModifier: (() => {
          const parsed = parsedModifierOf(a.tileId);
          return parsed.ok ? parsed.value : null;
        })(),
      })),
      stampPhotos: runStampPhotoAnswers(stampPhotoChoices, assignments, stampPhotoTilesOf),
      // The stamps the tiles might be (#1651, #3217), the run's one stamp first.
      candidateStampIds: candidates ? [...candidates.stampIds] : null,
    });
  }

  // ── Adding a stamp to the checklist without leaving the pass ─────────────────────────────────
  const [addingStamp, setAddingStamp] = useState(false);
  const [stampError, setStampError] = useState<string | undefined>();
  const [creatingStamp, startCreatingStamp] = useTransition();
  const askUmbrella = useUmbrellaPricesQuestion();
  const { invalidatePickerData } = useInvalidateInventory();
  const { invalidateStampsAndIssues } = useInvalidateStampsAndIssues();
  function createStamp(issueId: string, fd: FormData) {
    startCreatingStamp(async () => {
      const result = await askUmbrella((answer) =>
        addStampToIssueAction(
          collectionId,
          issueId,
          withUmbrellaAnswer(fd, answer),
        ),
      );
      if (result.status === "success") {
        // The checklist and the members re-read, and a tile still waiting for its turn takes the new
        // stamp.
        setAddingStamp(false);
        setStampError(undefined);
        void runChecklist.refetch();
        invalidatePickerData(collectionId);
        void invalidateStampsAndIssues(collectionId);
      } else if (result.status === "error") {
        setStampError(result.message);
      }
    });
  }

  // ── Variants of the stamp, added and chosen without leaving the run (#3407) ───────────────────
  /** The stamp's family — the umbrella, then its variants — offered by *Which one is it?*. */
  const variantFamily = oneStampId ? runVariantFamily(members, oneStampId) : null;
  /** *Add variants…* adds under the stamp, or under its parent when the stamp is a variant. */
  const variantsParentId = oneStampId ? addVariantsParentId(members, oneStampId) : null;
  const variantsParent = variantsParentId ? (memberById.get(variantsParentId) ?? null) : null;
  const variantsIssue = variantsParentId ? (issueOfStamp.get(variantsParentId) ?? null) : null;
  const [addingVariants, setAddingVariants] = useState(false);
  const [variantsError, setVariantsError] = useState<string | undefined>();
  const [creatingVariants, startCreatingVariants] = useTransition();
  /** Variants added in this run: marked *new*, and several of them ask for a pick. */
  const [addedVariants, setAddedVariants] = useState<ReadonlySet<string>>(new Set());
  const queryClient = useQueryClient();
  /** A set of possible stamps stays as picked (#3217): it is not switched to one of its family. */
  const canSwitchStamp = !!onSwitchStamp && !candidates;
  function createVariants(fd: FormData) {
    if (!variantsIssue || !variantsParentId) return;
    const issueId = variantsIssue.id;
    const parentId = variantsParentId;
    startCreatingVariants(async () => {
      const result = await askUmbrella((answer) =>
        addVariantRangeAction(collectionId, issueId, parentId, withUmbrellaAnswer(fd, answer)),
      );
      if (result.status === "success") {
        const added = result.stampIds ?? [];
        // The members re-read before the run turns to a new stamp, so its chips are there to draw;
        // the issue lists and the Stamps list follow behind (#918).
        void queryClient.invalidateQueries({ queryKey: ["issues", collectionId] });
        void invalidateStampsAndIssues(collectionId);
        await queryClient.invalidateQueries({
          queryKey: ["inventory", collectionId, "issueMembers"],
        });
        setAddedVariants((prev) => new Set([...prev, ...added]));
        // The umbrella's tree has new variants: its values are read again, what was typed stays.
        rereadValues();
        setAddingVariants(false);
        setVariantsError(undefined);
        // One variant added is the answer it was added for; several are picked from on the line.
        if (added.length === 1 && canSwitchStamp) onSwitchStamp?.(added[0]);
      } else if (result.status === "error") {
        setVariantsError(result.message);
      }
    });
  }
  const addVariantsButton =
    oneStampId && variantsParent && variantsIssue ? (
      <button
        type="button"
        onClick={() => {
          setVariantsError(undefined);
          setAddingVariants(true);
        }}
        disabled={isPending || savingPrices}
        title={`Add variants under ${labelOf(variantsParent.stampId) ?? "this stamp"}`}
        style={HEADING_LINK}
      >
        Add variants…
      </button>
    ) : null;
  const variantChoice =
    oneStampId && canSwitchStamp && variantFamily ? (
      <VariantChoice
        family={variantFamily.map(({ stampId, depth }) => {
          const named = chipsOf(stampId);
          return {
            stampId,
            depth,
            label: named?.chips[0]?.label ?? named?.name ?? "?",
            umbrella: depth === 0 && (memberById.get(stampId)?.isUmbrella ?? false),
            added: addedVariants.has(stampId),
          };
        })}
        current={oneStampId}
        // Several just added and none of them picked yet: the line is where the run waits.
        asking={
          [...addedVariants].filter((id) => variantFamily.some((m) => m.stampId === id)).length >
            1 && !addedVariants.has(oneStampId)
        }
        disabled={isPending || savingPrices}
        onPick={(stampId) => {
          if (stampId !== oneStampId) onSwitchStamp?.(stampId);
        }}
      />
    ) : null;

  const rowName = (tileId: string) => {
    const piece = pieces.find((p) => p.tileId === tileId);
    return `#${turnOf.get(tileId) ?? "?"} (${tileName(piece ?? { position: 0 }, spansCards)})`;
  };
  // The words that follow the number of rows (#3216): one tile reads as one tile.
  const words = runWords(
    inRun.length,
    oneStampId ? labelOf(oneStampId) : null,
    oneStampId ? (candidates?.label ?? null) : null,
    correction !== null,
  );
  const oneRow = inRun.length === 1;
  const summary = checklistGone
    ? oneStampId
      ? "That stamp no longer exists. Go back and pick another."
      : "That checklist no longer exists. Go back and pick another."
    : inRun.length === 0
      ? "Every tile has been taken out of the run."
      : membersLoading
        ? "Reading the checklist's stamps…"
        : retryStamps
        ? "The checklist's stamps could not be loaded."
        : blockers.length > 0
          ? oneRow
            ? // The last row has no × (#3216), so taking it out is not offered.
              `${rowName(blockers[0])} has no stamp — give it one.`
            : `${blockers.map(rowName).join(", ")} ${blockers.length === 1 ? "has" : "have"} no stamp — give ${blockers.length === 1 ? "it one" : "each one"}, or take ${blockers.length === 1 ? "it" : "them"} out of the run.`
          : withoutCondition.length > 0
            ? words.conditionMissing
            : oneStampId
              ? words.oneStampOutcome
              : words.checklistOutcome;

  const activeOwn = active ? (overrides.get(active.tileId) ?? {}) : {};
  /** One of the active tile's own-details fields: its own value, or the shared one it follows. */
  const ownField = (field: RunDetailField, tileId: string) => {
    const isOwn = activeOwn[field] !== undefined;
    const value = resolveRunCopyDetails(shared, activeOwn);
    return (
      <OwnField
        key={`${tileId}-${field}`}
        label={FIELD_LABEL[field]}
        own={isOwn}
        sharedText={describe(field, shared)}
        disabled={isPending}
        onOwn={(on) => setOwn(tileId, field, on ? shared[field] : undefined)}
      >
        {field === "conditionId" ? (
          <ConditionSelect
            conditions={conditions}
            value={value.conditionId}
            onChange={(v) => setOwn(tileId, "conditionId", v)}
            disabled={isPending}
          />
        ) : field === "certificateStatusId" ? (
          <CertificateSelect
            certificateStatuses={certificateStatuses}
            value={value.certificateStatusId}
            onChange={(v) => setOwn(tileId, "certificateStatusId", v)}
            disabled={isPending}
          />
        ) : field === "formatId" ? (
          <FormatSelect
            formats={offeredFormats}
            value={value.formatId}
            onChange={(v) => setOwn(tileId, "formatId", v)}
            disabled={isPending}
          />
        ) : field === "lotId" ? (
          <select
            value={value.lotId}
            onChange={(e) => setOwn(tileId, "lotId", e.target.value)}
            disabled={isPending}
            style={INPUT_STYLE}
          >
            {lotOptions.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        ) : field === "location" ? (
          <LocationFields
            name={`run-location-${tileId}`}
            locations={locations}
            locationTree={locationTree}
            value={value.location}
            onChange={(v) => setOwn(tileId, "location", v)}
            disabled={isPending}
          />
        ) : (
          <DispositionChips
            values={value.disposition}
            disabled={isPending}
            onToggle={(flag, on) =>
              setOwn(
                tileId,
                "disposition",
                toggleIdentifyDisposition(value.disposition, flag, on),
              )
            }
          />
        )}
      </OwnField>
    );
  };

  /** The row whose pictures are open enlarged side by side (#1920), by tile so a row taken out or
   * re-pointed meanwhile is still the one shown — read from the run as it stands, so a new stamp or
   * tile on the row is what the overlay shows. */
  const [viewingId, setViewingId] = useState<string | null>(null);
  const viewingIndex = viewingId
    ? inRun.findIndex((p) => p.tileId === viewingId)
    : -1;
  /** The stamp's own picture — its main photo first — and never another stamp's (#1920). */
  const stampPhotoOf = (stampId: string | null) =>
    (stampId ? memberById.get(stampId)?.photos[0] : undefined) ?? null;
  const viewSlides: CompareSlide[] =
    viewingIndex < 0
      ? []
      : inRun.map((piece, i) => {
          const stampId = assignments[i].stampId;
          const stampPhoto = stampPhotoOf(stampId);
          const stampLabel = labelOf(stampId);
          return {
            key: piece.tileId,
            label: `#${i + 1} · ${tileName(piece, spansCards)} as ${stampLabel ?? "no stamp"}`,
            panels: [
              // What is in hand first, its back beside its front where one is paired (#1920), then
              // what it is being called.
              ...piece.sides.map((side) => ({
                key: `${side.side}:${side.photoId}`,
                label: `${tileTitle(piece, spansCards)} — ${side.side}`,
                src: photoFullUrl(collectionId, side.photoId),
              })),
              {
                key: `stamp:${stampId ?? ""}`,
                label: stampLabel ?? "No stamp",
                src: stampPhoto
                  ? photoFullUrl(collectionId, stampPhoto.id)
                  : null,
                empty: stampId
                  ? "This stamp has no picture of its own"
                  : "No stamp yet",
              },
            ],
          };
        });

  /** Whether the values are still being read — the run's, or an umbrella's tree (#2161), whose row
   * asks for nothing until it is in. */
  const valuesReading =
    toRead.length > 0 && !valuesRead.isError && valueKeys.length === 0;
  /** Whether any subject of the run can be recorded at all — a primary catalogue with an edition. */
  const anyValueField = subjectFields.some((f) => f != null);
  /** Whether the run's values note is drawn, which the run's counts then sit beside. */
  const valuesNoteShown =
    priceSubjects.length > 0 &&
    !valuesReading &&
    !valuesRead.isError &&
    anyValueField;
  /** The tiles still without a stamp (#1523) and the tiles on an umbrella (#1247), counted at the top
   * so a long run need not be scrolled to find them. */
  // Not for one row, which says it on the row (#3216), nor for a set of possible stamps, which is
  // the collector's own answer to *which variant* (#3217).
  const umbrellasCounted = onUmbrella.size > 0 && !oneRow && !candidates;
  const runCounts =
    (blockers.length > 0 && !membersLoading) || umbrellasCounted ? (
      <>
        {blockers.length > 0 && !membersLoading && (
          <span style={{ color: "var(--color-error)" }}>
            {" "}
            {blockers.length} without a stamp.
          </span>
        )}
        {umbrellasCounted && (
          <span style={{ color: "var(--color-warning)" }}>
            {" "}
            {onUmbrella.size} on an umbrella.
          </span>
        )}
      </>
    ) : null;
  /** Whether a run-wide action has anything to do: a stamp to clear, a tile not on its turn. */
  const anyAssigned = assignments.some((a) => a.stampId);
  const anyCorrected = assignments.some((a) => a.corrected);
  /** What the note above a run placed by the AI counts (#3411). */
  const aiCounts = aiPlacing ? aiPlacedCounts(assignments, aiOf) : null;

  return (
    <>
      <DialogShell
        title={
          oneStampId
            ? words.oneStampTitle
            : `Identify as the stamps of ${runTitle}`
        }
        onClose={onClose}
        // Wider since #1229, so a run row holds its value field on the same line as the rest, and
        // again since #1583, so its held line and disposition chips fit on the line below it, and
        // since #1584, so a variant nested in the stamp list keeps its chips and price on one line,
        // and since #1920 by the run rows' second picture. The window's own size since #3212, as the
        // tile dialog takes it (#1598): the picture gets whatever the two columns beside it leave.
        maxWidth={DIALOG_MAX_WIDTH}
        height={DIALOG_MAX_HEIGHT}
        // A stamp being created over this dialog owns Escape, as the picker hands it over — and so
        // does the missing-values question, whose Escape is *Go back*.
        dismissable={!addingStamp && !addingVariants && !askingMissing}
      >
        <div
          style={{
            display: "flex",
            flex: 1,
            minHeight: 0,
            gap: "1rem",
            padding: "1rem 1.25rem",
          }}
        >
          {/* The piece in hand, with every tool a single tile has. */}
          <div
            style={{
              flex: 1,
              minWidth: 0,
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
            }}
          >
            {active ? (
              <>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                    marginBottom: "0.5rem",
                    fontSize: "0.875rem",
                  }}
                >
                  <span>
                    <strong>#{activeIndex + 1}</strong> of {inRun.length} ·{" "}
                    {tileName(active, spansCards)}
                  </span>
                  <span style={{ flex: 1 }} />
                  <DialogSecondaryButton
                    onClick={() => setActiveId(inRun[activeIndex - 1].tileId)}
                    disabled={activeIndex <= 0}
                  >
                    <Icon name="previous" size="sm" /> Previous
                  </DialogSecondaryButton>
                  <DialogSecondaryButton
                    onClick={() => setActiveId(inRun[activeIndex + 1].tileId)}
                    disabled={activeIndex >= inRun.length - 1}
                  >
                    Next <Icon name="next" size="sm" />
                  </DialogSecondaryButton>
                </div>
                {active.sides.length > 0 ? (
                  <TileZoomView
                    // Remounted per piece, so each opens fitted and its gauge starts empty.
                    key={active.tileId}
                    collectionId={collectionId}
                    sides={active.sides}
                    position={active.position}
                    scanning={scanning}
                    onGauge={setGauge}
                  />
                ) : (
                  <p style={MUTED}>This tile has no picture left to show.</p>
                )}
              </>
            ) : (
              <p style={MUTED}>No tile is left in the run.</p>
            )}
          </div>

          {/* The answers given once, and the run. */}
          {/* 54rem since #1920 (48rem since #1583): a row's two pictures take the room its one
              small one did plus 6rem, and the stamp's chips keep theirs. */}
          <div
            style={{
              width: "54rem",
              flexShrink: 0,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: "1rem",
            }}
          >
            <p style={{ ...MUTED, fontSize: "0.8125rem" }}>
              {oneStampId ? (
                words.oneStampIntro
              ) : aiPlacing ? (
                <>
                  Each tile starts on the stamp the AI put first for it, and
                  the rows follow the catalogue, whatever order the tiles sit
                  in on the card. Look down the run at each pair, and press a
                  stamp on the right to change a tile.
                </>
              ) : unassignedStart === null ? (
                <>
                  The tiles take this checklist&rsquo;s stamps in its own order,
                  in the order you ticked them. Correct a tile that skips a
                  value, or is another stamp, on the right.
                </>
              ) : (
                <>
                  Pick each tile&rsquo;s stamp on the right; picking one moves
                  to the next tile without a stamp.
                </>
              )}
            </p>

            <section
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.625rem",
              }}
            >
              <h3 style={SECTION_HEADING}>{words.sharedHeading}</h3>
              {/* Condition and lot side by side, a column each (#3017), as in the condition step. */}
              <div style={THREE_COLUMNS}>
                <div style={{ minWidth: 0 }}>
                  <LabelWithError htmlFor="run-condition">
                    Condition
                    <SeedOriginNote
                      origin={sharedFromLast.condition ? sharedOrigin : null}
                    />
                  </LabelWithError>
                  <ConditionSelect
                    id="run-condition"
                    conditions={conditions}
                    value={conditionId}
                    onChange={setConditionId}
                    disabled={isPending}
                  />
                </div>
                {asksForLot && (
                  <div style={{ minWidth: 0 }}>
                    <LabelWithError htmlFor="run-lot">Lot</LabelWithError>
                    <select
                      id="run-lot"
                      value={lotId}
                      onChange={(e) => setLotId(e.target.value)}
                      disabled={isPending}
                      style={INPUT_STYLE}
                    >
                      {lotOptions.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              <div>
                <LabelWithError htmlFor="run-location-button">
                  Location (optional)
                  <SeedOriginNote
                    origin={locationFromLast ? sharedOrigin : null}
                  />
                </LabelWithError>
                <LocationFields
                  name="run-location"
                  locations={locations}
                  locationTree={locationTree}
                  value={location}
                  onChange={setLocation}
                  disabled={isPending}
                />
              </div>
              <div>
                <LabelWithError htmlFor="">
                  Disposition (optional)
                </LabelWithError>
                <div style={{ marginTop: "0.25rem" }}>
                  <DispositionChips
                    values={disposition}
                    disabled={isPending}
                    onToggle={(flag, value) =>
                      setDisposition((d) =>
                        toggleIdentifyDisposition(d, flag, value),
                      )
                    }
                  />
                </div>
              </div>
              {/* What most runs never take (#3017) — certificate, format and tags — behind one line
                  that names what they hold, as in the condition step; open on arriving when the
                  certificate carried over from the last run is one. */}
              <FoldLine
                title="More details"
                summary={
                  runMoreDetails ?? (
                    <span style={{ color: "var(--color-text-muted)" }}>
                      {offeredFormats.length > 0
                        ? "certificate, format, tags"
                        : "certificate, tags"}
                    </span>
                  )
                }
                defaultOpen={runMoreDetails !== null}
                forceOpen={certificateAsked}
                gap="0.625rem"
              >
                <div style={THREE_COLUMNS}>
                  <div style={{ minWidth: 0 }}>
                    <LabelWithError htmlFor="run-cert">
                      Certificate
                      <SeedOriginNote
                        origin={sharedFromLast.certificate ? sharedOrigin : null}
                      />
                    </LabelWithError>
                    <CertificateSelect
                      id="run-cert"
                      certificateStatuses={certificateStatuses}
                      value={certificateStatusId}
                      onChange={setCertificateStatusId}
                      disabled={isPending}
                    />
                  </div>
                  {offeredFormats.length > 0 && (
                    <div style={{ minWidth: 0 }}>
                      <LabelWithError htmlFor="run-format">Format</LabelWithError>
                      <FormatSelect
                        id="run-format"
                        formats={offeredFormats}
                        value={formatId}
                        onChange={setFormatId}
                        disabled={isPending}
                      />
                    </div>
                  )}
                </div>
                {/* The run's tags (#1599): every tile takes them, and a tile can add its own or drop
                    one of these under its own details. Empty to start — never the last run's. Not
                    on a correction (#3218): the copy's tags are changed on the copy. */}
                {!correction && (
                <div>
                  <LabelWithError htmlFor="run-tags">
                    Tags (optional)
                  </LabelWithError>
                  <TagEntryField
                    collectionId={collectionId}
                    name={null}
                    inputId="run-tags"
                    initialTags={[]}
                    disabled={isPending}
                    onChange={setSharedTags}
                  />
                </div>
                )}
              </FoldLine>
            </section>

            <section
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.375rem",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "0.375rem",
                }}
              >
                <h3 style={{ ...SECTION_HEADING, flex: 1, minWidth: 0 }}>
                  The run
                  {runCatalog && (
                    <span
                      style={{
                        fontWeight: 400,
                        color: "var(--color-text-muted)",
                      }}
                    >
                      {" "}
                      — values in {runCatalog.catalogLabel}{" "}
                      {runCatalog.editionYear} · {runCatalog.currency}
                    </span>
                  )}
                </h3>
                {/* The in-turn assignment is right for a whole set; for a few random stamps of it,
                    clearing lets each tile be assigned by hand, one click each (#1523). */}
                {/* Back to the AI's placements (#3411), after Assign in turn or a correction. */}
                {aiPlaced.size > 0 && (!aiPlacing || anyCorrected) && (
                  <Tooltip content="Put every tile back on the stamp the AI put first for it, every correction dropped">
                    <DialogSecondaryButton
                      onClick={placeByAi}
                      disabled={isPending}
                    >
                      <AiSpark /> Place as the AI read
                    </DialogSecondaryButton>
                  </Tooltip>
                )}
                {(anyCorrected || aiPlacing) && (
                  <Tooltip content="Give every tile its turn again — the checklist's stamps in order, every correction dropped">
                    <DialogSecondaryButton
                      onClick={assignAllInTurn}
                      disabled={isPending}
                    >
                      Assign in turn
                    </DialogSecondaryButton>
                  </Tooltip>
                )}
                {anyAssigned && !oneStampId && (
                  <Tooltip content="Leave every tile without a stamp and assign each by hand: picking a stamp moves to the next tile without one">
                    <DialogSecondaryButton
                      onClick={clearAll}
                      disabled={isPending}
                    >
                      Clear assignments
                    </DialogSecondaryButton>
                  </Tooltip>
                )}
              </div>
              {/* What the AI placed (#3411): the pairs to look at, the ones it was less sure of. */}
              {aiCounts && (
                <p
                  style={{
                    ...MUTED,
                    padding: "0.375rem 0.5rem",
                    borderRadius: "0.375rem",
                    border: "1px solid var(--color-tag-violet-border)",
                    background: "var(--color-tag-violet-soft)",
                    color: "var(--color-text-secondary)",
                  }}
                >
                  <span style={{ color: "var(--color-tag-violet)", fontWeight: 600 }}>
                    <AiSpark /> Placed by the AI:
                  </span>{" "}
                  {aiCounts.placed} of {inRun.length}{" "}
                  {inRun.length === 1 ? "tile" : "tiles"} —{" "}
                  {aiCounts.mostLikely} most likely,{" "}
                  <span
                    style={
                      aiCounts.toCheck > 0
                        ? { color: "var(--color-warning)" }
                        : undefined
                    }
                  >
                    {aiCounts.toCheck} to check
                  </span>
                  {aiCounts.withoutStamp > 0 && (
                    <>, {aiCounts.withoutStamp} without a stamp</>
                  )}
                  . Nothing is created until you press Identify.
                </p>
              )}
              {/* Why nothing is assigned (#1526), under the Assign in turn that undoes it. */}
              {unassignedStart !== null && (
                <p style={MUTED}>
                  {pieces.length} {pieces.length === 1 ? "tile" : "tiles"},{" "}
                  {unassignedStart} {unassignedStart === 1 ? "stamp" : "stamps"}{" "}
                  on the checklist, so the run starts with nothing assigned.
                </p>
              )}
              {/* The values are typed on the rows below (#1229); what the rows cannot say goes here. */}
              {priceSubjects.length > 0 ? (
                valuesReading ? (
                  <p style={MUTED}>Reading the catalog values on file…</p>
                ) : valuesRead.isError ? (
                  <p style={{ ...MUTED, color: "var(--color-error)" }}>
                    The catalog values on file could not be read:{" "}
                    {valuesRead.error.message}
                  </p>
                ) : !anyValueField ? (
                  <p style={MUTED}>
                    {oneStampId ? "This stamp" : "This checklist"}&rsquo;s area
                    has no primary catalog with an edition to record a value on.
                  </p>
                ) : (
                  <p style={MUTED}>
                    {oneRow ? (
                      // One row (#3216): nothing to Tab to and nothing shared, so the note says
                      // what the collector does with one tile — type the value, press Enter.
                      <>
                        Type the catalog value on the row and press Enter to
                        identify.
                      </>
                    ) : (
                      <>
                        Type each catalog value on its row and press Tab for the
                        next; Tab from the last goes to <em>Identify</em>. Tiles
                        of one stamp in one condition share a value, typed on
                        the first of them.
                      </>
                    )}
                    {asksForVariants &&
                      (oneRow
                        ? " The tile is on an umbrella: its variants’ prices are asked under the row, which shows the lowest of them."
                        : " A tile on an umbrella asks for its variants’ prices under its row, and shows the lowest of them.")}
                    {valuesMissing > 0 && (
                      <span style={{ color: "var(--color-warning)" }}>
                        {" "}
                        {oneRow
                          ? "It has no value yet."
                          : `${valuesMissing} ${valuesMissing === 1 ? "has" : "have"} no value yet.`}
                      </span>
                    )}
                    {runCounts}
                  </p>
                )
              ) : assignments.some((a) => a.stampId) &&
                withoutCondition.length > 0 ? (
                <p style={MUTED}>
                  Choose a condition to record the run&rsquo;s catalog values.
                </p>
              ) : null}
              {/* Where the values note is not drawn, the counts still are — at the top, so a long run
                  need not be scrolled to find them (#1247, #1523). */}
              {!valuesNoteShown && runCounts && (
                <p style={MUTED}>{runCounts}</p>
              )}
              {retryStamps && (
                <LoadFailed onRetry={retryStamps} style={{ fontSize: MUTED.fontSize }}>
                  {oneStampId ? "The stamp could not be loaded." : "The checklist's stamps could not be loaded."}
                </LoadFailed>
              )}
              {!membersLoading && !retryStamps && !oneStampId && checklist && sequence.length === 0 && (
                <p style={{ ...MUTED, color: "var(--color-warning)" }}>
                  This checklist has no stamps yet. Add them, and the tiles take
                  them in turn.
                </p>
              )}
              {checklistGone && (
                <p style={{ ...MUTED, color: "var(--color-error)" }}>
                  {oneStampId
                    ? "This stamp no longer exists."
                    : "This checklist no longer exists."}
                </p>
              )}
              <PerforationWarning
                groups={perforations}
                nameOf={(tileId) => `#${turnOf.get(tileId)}`}
              />
              {assignments.map((a, i) => {
                const piece = inRun[i];
                const front =
                  piece.sides.find((s) => s.side === "front") ?? piece.sides[0];
                const back = piece.sides.find((s) => s.side === "back") ?? null;
                const thumb = front
                  ? photoThumbUrl(collectionId, front.photoId)
                  : null;
                const stampPhoto = stampPhotoOf(a.stampId);
                const ownDetails = overrides.get(a.tileId);
                const own = overriddenFields(ownDetails);
                // Own details that are still the tile's marks (#1550), said as such: the row reads
                // where the value came from, as the condition step's labels do.
                const tileFaults = faultsOf(piece);
                const markedFaults = markFaultIds(piece.mark);
                const faultsFromMarks =
                  markedFaults.length > 0 &&
                  sameFaults(
                    tileFaults.map((f) => f.id ?? `new:${f.name}`),
                    markedFaults,
                  );
                const ownTagsHere = hasOwnTags(
                  sharedTags,
                  ownTags.get(piece.tileId),
                );
                const tagsFromMarks =
                  ownTagsHere &&
                  !tagsTouched.has(piece.tileId) &&
                  markTagIds(piece.mark).length > 0;
                const fromMarks =
                  (ownDetails?.conditionId !== undefined &&
                    ownDetails.conditionId === piece.mark?.conditionId) ||
                  (ownDetails?.certificateStatusId !== undefined &&
                    ownDetails.certificateStatusId ===
                      markedCertificate(piece.mark)) ||
                  faultsFromMarks ||
                  tagsFromMarks;
                const isActive = piece.tileId === active?.tileId;
                /** The tile's value modifier as its row names it (#3215), or that it is not one. */
                const modifierText = valueModifierDraftSummary(
                  modifierDraftOf(a.tileId),
                  valueFields[i]?.catalog?.currency ?? null,
                ).text;
                const sameAs = a.stampId
                  ? assignments
                      .filter(
                        (b) => b.tileId !== a.tileId && b.stampId === a.stampId,
                      )
                      .map((b) => `#${turnOf.get(b.tileId)}`)
                  : [];
                const d = resolved[i];
                const condition = conditions.find(
                  (c) => c.id === d.conditionId,
                );
                const certificate = certificateStatuses.find(
                  (c) => c.id === d.certificateStatusId,
                );
                const notes = [
                  // A cleared tile says *No stamp*, which is the whole of it.
                  a.corrected && a.stampId ? "corrected" : null,
                  own.length > 0 || ownTagsHere
                    ? `own ${[
                        ...own.map((f) => FIELD_LABEL[f].toLowerCase()),
                        ...(ownTagsHere ? ["tags"] : []),
                      ].join(", ")}`
                    : null,
                  tileFaults.length > 0
                    ? `${tileFaults.length} ${tileFaults.length === 1 ? "fault" : "faults"}`
                    : null,
                  // The tile's value modifier (#3215), named so a set one is never out of sight.
                  modifierText ? `value modifier ${modifierText}` : null,
                  fromMarks ? "marked on the tile" : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
                const slot = valueSlots[i];
                const field = valueFields[i];
                const label = labelOf(a.stampId) ?? "…";
                const named = chipsOf(a.stampId);
                const umbrella = onUmbrella.has(a.tileId);
                /** What the AI read on this tile (#3411): its row for the stamp the tile is on, and
                 * whether a placement it was less than sure of is to be checked. */
                const tileAi = piece.ai ?? null;
                const aiPick = candidates ? null : aiPickFor(tileAi, a.stampId);
                const aiCheck = aiToCheck(a, tileAi);
                /** The subject whose values on file the row shows under its field (#3213): its own,
                 * where the row carries the field and is not an umbrella's. */
                const onFileKey =
                  !umbrella && slot.key != null && slot.entryIndex === i
                    ? slot.key
                    : null;
                const onFile = onFileKey
                  ? (runValues.rows.get(onFileKey)?.onFile ?? null)
                  : null;
                /** What was read of the tile's perforation (#3806), and what its stamp states where the
                 * two do not fit. A set of possible stamps states no one perforation. */
                const perforation = piece.perforation ? perforationLine(piece.perforation) : null;
                const stated = candidates
                  ? null
                  : (memberById.get(a.stampId ?? "")?.attributes.perforation ?? null);
                const perforationOff =
                  tilePerforationMatches(piece.perforation, stated) === "differs";
                const subjectLabel = `${condition?.abbreviation ?? ""}${certificate ? ` ${certificate.abbreviation}` : ""}`;
                return (
                  // The row's frame holds both of its lines (#1583): the tile, its stamp and value
                  // above, and below them what is already held of that stamp beside the tile's
                  // disposition — the two read together when deciding whether the piece is kept.
                  // Focus landing anywhere in the row — its value by Tab, Shift+Tab or a click, a
                  // variant's value, a disposition chip — takes its tile in hand (#2214), so the
                  // highlighted row and the viewer always show the stamp being typed for. Nothing
                  // else changes: the focus stays where it landed.
                  <div
                    key={a.tileId}
                    onFocus={() => setActiveId(a.tileId)}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      borderRadius: "0.375rem",
                      border: `1px solid ${isActive ? "var(--color-accent)" : "var(--color-border)"}`,
                      background: isActive
                        ? "var(--color-accent-soft)"
                        : "var(--color-bg-elevated)",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.375rem",
                        paddingRight: "0.25rem",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setActiveId(a.tileId)}
                        aria-pressed={isActive}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          alignSelf: "stretch",
                          display: "flex",
                          alignItems: "center",
                          gap: "0.5rem",
                          textAlign: "left",
                          padding: "0.3rem 0.5rem",
                          borderRadius: "0.375rem",
                          border: "none",
                          background: "none",
                          color: "var(--color-text-primary)",
                          font: "inherit",
                          fontSize: "0.8125rem",
                          cursor: "pointer",
                        }}
                      >
                        <strong
                          style={{
                            width: "1.75rem",
                            flexShrink: 0,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          #{i + 1}
                        </strong>
                        {/* The tile beside the stamp it is being called (#1920): what is in hand first,
                            at one size, so a wrong pairing shows down the column. A press on either
                            takes this tile in hand — leaving the cursor in the value being typed
                            (#1223) — and opens both enlarged together. */}
                        <span
                          onMouseDown={(e) => e.preventDefault()}
                          style={{
                            display: "flex",
                            gap: "0.25rem",
                            flexShrink: 0,
                          }}
                        >
                          <RunPicture
                            src={
                              front
                                ? photoFullUrl(collectionId, front.photoId)
                                : null
                            }
                            thumbSrc={thumb}
                            label={`${tileTitle(piece, spansCards)}${back ? " — front; a press shows its back too" : ""}`}
                            empty="No picture"
                            onOpen={() => setViewingId(a.tileId)}
                          />
                          <RunPicture
                            src={
                              stampPhoto
                                ? photoFullUrl(collectionId, stampPhoto.id)
                                : null
                            }
                            thumbSrc={
                              stampPhoto
                                ? photoThumbUrl(collectionId, stampPhoto.id)
                                : null
                            }
                            label={a.stampId ? label : "No stamp yet"}
                            empty={a.stampId ? "No picture" : "No stamp"}
                            onOpen={() => setViewingId(a.tileId)}
                          />
                        </span>
                        <span
                          style={{
                            flex: 1,
                            minWidth: 0,
                            display: "flex",
                            flexDirection: "column",
                          }}
                        >
                          {a.stampId ? (
                            <span
                              style={{
                                display: "flex",
                                flexWrap: "wrap",
                                alignItems: "center",
                                gap: "0.3rem",
                                minWidth: 0,
                              }}
                            >
                              {/* Inert: the row is the button that takes this tile in hand. A set
                                  of possible stamps (#3217) is named as a set, as the copy will
                                  be — never by its first stamp alone. */}
                              {candidates ? (
                                <span
                                  style={{
                                    overflow: "hidden",
                                    textOverflow: "ellipsis",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  One of {candidates.label}
                                </span>
                              ) : (
                                <>
                                  {named && (
                                    <CatalogNumberChips chips={named.chips} />
                                  )}
                                  {(!named ||
                                    named.name ||
                                    named.chips.length === 0) && (
                                    <span
                                      style={{
                                        overflow: "hidden",
                                        textOverflow: "ellipsis",
                                        whiteSpace: "nowrap",
                                      }}
                                    >
                                      {named
                                        ? named.name || "(unnamed stamp)"
                                        : label}
                                    </span>
                                  )}
                                </>
                              )}
                              {onUmbrella.has(a.tileId) && !candidates && (
                                <Tooltip content="This stamp has variants of its own. Pick the variant the tile is, or Identify creates an unknown-variant copy.">
                                  <span style={WARNING_FLAG}>umbrella</span>
                                </Tooltip>
                              )}
                              {/* The AI's word on this pair (#3411); less than sure is to check. */}
                              {aiPick &&
                                (aiCheck ? (
                                  <Tooltip content="The AI put this stamp first but was not sure of it. Compare the tile with the stamp, and press another stamp on the right if it is not this one.">
                                    <span style={WARNING_FLAG}>
                                      ✦ {aiPickText(aiPick, true)}
                                    </span>
                                  </Tooltip>
                                ) : (
                                  <span style={AI_ROW_WORD}>
                                    ✦ {aiPickText(aiPick, false)}
                                  </span>
                                ))}
                            </span>
                          ) : (
                            <span style={{ color: "var(--color-error)" }}>
                              No stamp
                              {/* What the AI put first, when the run could not place it (#3411). */}
                              {tileAi?.[0] && !candidates && (
                                <span style={{ color: "var(--color-text-secondary)" }}>
                                  {" "}
                                  — <span style={AI_ROW_WORD}>✦ the AI put first</span>{" "}
                                  {labelOf(tileAi[0].stampId) ?? tileAi[0].label}
                                  {checklist && runCanAssign(checklist, tileAi[0])
                                    ? ""
                                    : " (not on this checklist's issues)"}
                                </span>
                              )}
                            </span>
                          )}
                          {notes && (
                            <span
                              style={{
                                fontSize: "0.6875rem",
                                color: "var(--color-text-muted)",
                              }}
                            >
                              {notes}
                            </span>
                          )}
                          {perforation && (
                            <span
                              style={{
                                fontSize: "0.6875rem",
                                color:
                                  perforationOff || perforationStandsOut.has(a.tileId)
                                    ? "var(--color-warning)"
                                    : "var(--color-text-muted)",
                              }}
                            >
                              {perforationOff && <Icon name="warning" size="xs" />} {perforation}
                              {perforationOff && ` — the stamp states ${stated}`}
                            </span>
                          )}
                          {a.stampId && repeated.has(a.stampId) && (
                            <span
                              style={{
                                fontSize: "0.6875rem",
                                color: "var(--color-warning)",
                              }}
                            >
                              <Icon name="warning" size="xs" /> Same stamp as{" "}
                              {sameAs.join(", ")}
                            </span>
                          )}
                        </span>
                        <span
                          style={{
                            flexShrink: 0,
                            fontSize: "0.75rem",
                            color: "var(--color-text-muted)",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {tileName(piece, spansCards)}
                        </span>
                        {/* The condition and certificate in the colours the collector knows them by on
                            every list (#728), so a run of mixed conditions (#1550) reads down the
                            column at a glance (#1578). A tile on the shared condition draws the same
                            chip as one with its own; the note above says which is which. */}
                        <span
                          style={{
                            width: "6.5rem",
                            flexShrink: 0,
                            display: "flex",
                            alignItems: "center",
                            gap: "0.25rem",
                            fontSize: "0.75rem",
                            color: "var(--color-warning)",
                            overflow: "hidden",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {condition ? (
                            <>
                              <ConditionChip
                                collectionId={collectionId}
                                conditionId={condition.id}
                                label={condition.abbreviation}
                              />
                              {certificate && (
                                <CertificateStatusChip
                                  collectionId={collectionId}
                                  certificateStatusId={certificate.id}
                                  label={certificate.abbreviation}
                                  tooltip={certificate.name}
                                />
                              )}
                            </>
                          ) : (
                            "no condition"
                          )}
                        </span>
                      </button>
                      {umbrella ? (
                        // Not a field (#2161): the umbrella's figure follows from its variants'.
                        <UmbrellaValue
                          value={
                            a.stampId && field
                              ? umbrellaValue(a.stampId, a.stampId, d)
                              : null
                          }
                          entryTurn={
                            slot.entryIndex != null && slot.entryIndex !== i
                              ? slot.entryIndex + 1
                              : null
                          }
                          currency={
                            runCatalog
                              ? null
                              : (field?.catalog?.currency ?? null)
                          }
                        />
                      ) : (
                        <RowValue
                          entry={slot.key != null && slot.entryIndex === i}
                          entryTurn={
                            slot.entryIndex != null && slot.entryIndex !== i
                              ? slot.entryIndex + 1
                              : null
                          }
                          amount={field?.value.amount ?? null}
                          reading={valueReading(slot.key)}
                          currency={
                            runCatalog
                              ? null
                              : (field?.catalog?.currency ?? null)
                          }
                          label={`#${i + 1} ${label} ${subjectLabel} catalog value`}
                          {...fieldProps(slot.key)}
                        />
                      )}
                      {canTakeOutOfRun(inRun.length) ? (
                      <Tooltip content="Take this tile out of the run — nothing is deleted, and it stays ticked on the card">
                        <button
                          type="button"
                          onClick={() => takeOut(a.tileId)}
                          // Not focused by the press, so taking a row out does not first take it in
                          // hand and move the hand to its neighbour (#2214).
                          onMouseDown={(e) => e.preventDefault()}
                          disabled={isPending}
                          tabIndex={-1}
                          aria-label={`Take #${i + 1} out of the run`}
                          style={{
                            ...TAKE_OUT_BUTTON,
                            cursor: isPending ? "not-allowed" : "pointer",
                          }}
                        >
                          <Icon name="close" size="sm" />
                        </button>
                      </Tooltip>
                      ) : (
                        // The last row left has no × (#3216): there is nothing to take out, and
                        // *Back* leaves the run. Its room is kept, so the row is laid out as every
                        // row of a longer run is.
                        <span
                          aria-hidden
                          style={{ ...TAKE_OUT_BUTTON, visibility: "hidden" }}
                        >
                          <Icon name="close" size="sm" />
                        </span>
                      )}
                    </div>
                    {/* What is already on file for the row's value (#3213), under its field as the
                        single tile's step has it (#3115): the previous edition with *Use*, and every
                        value in the popover. Only on the row that carries the field — a row saying
                        *as #n* shows that row's figure, and an umbrella's row has no field at all. */}
                    {onFileKey && onFile && a.stampId && condition && field?.catalog && (
                      <RunValuesOnFile
                        // Per subject, so a row given another stamp or condition starts closed.
                        key={onFileKey}
                        collectionId={collectionId}
                        stampId={a.stampId}
                        conditionId={d.conditionId}
                        certificateStatusId={d.certificateStatusId || null}
                        generation={runValues.generation}
                        // Not beside a current-edition value already on file (#3204).
                        previous={
                          field.value.recorded != null
                            ? null
                            : onFile.previousEdition
                        }
                        count={onFile.count}
                        primaryCatalogNameId={field.value.catalogNameId}
                        currentEditionYear={field.catalog.editionYear}
                        currency={field.catalog.currency}
                        subject={
                          <ConditionCertificateChips
                            collectionId={collectionId}
                            condition={condition}
                            certificate={certificate}
                          />
                        }
                        disabled={isPending || savingPrices}
                        onUse={(price) => takeValueOnFile(onFileKey, price)}
                      />
                    )}
                    {/* An umbrella's variants, priced on its row (#2161) as the single tile prices
                        them (#1337): a field per variant down the tree, under the row and lined up
                        with its value, so Tab goes through them and on to the next row. */}
                    {/* Only where the umbrella has a catalogue to be priced in, as a row's field. */}
                    {slot.variants &&
                      a.stampId &&
                      (field || valueReading(slot.key)) && (
                        <RunVariantPrices
                          rows={treeOf.get(a.stampId) ?? null}
                          error={
                            valuesRead.isError && !treeOf.has(a.stampId)
                              ? valuesRead.error.message
                              : null
                          }
                          rootId={a.stampId}
                          variants={slot.variants}
                          index={i}
                          summary={umbrellaValue(a.stampId, a.stampId, d)}
                          valueOf={(vkey) =>
                            priceField(vkey)?.value.amount ?? null
                          }
                          readingOf={valueReading}
                          currencyOf={(vkey) =>
                            runCatalog
                              ? null
                              : (priceField(vkey)?.catalog?.currency ?? null)
                          }
                          umbrellaValueOf={(id) =>
                            umbrellaValue(id, a.stampId as string, d)
                          }
                          labelOf={(row) =>
                            `#${i + 1} ${row.label}${row.mainType ? " main type" : ""}${isUnsettledSlot(row) ? " unsettled" : ""} ${subjectLabel} catalog value`
                          }
                          fieldProps={fieldProps}
                          onFullGrid={() =>
                            fullGrid.open({
                              kind: "stamp",
                              stampId: a.stampId as string,
                              subtree: true,
                            })
                          }
                          disabled={isPending}
                        />
                      )}
                    {/* What is already held of the row's stamp, worded as the single tile's line
                        (#562), and the tile's disposition beside it (#1583): keeping or selling the
                        piece is decided here, on the row. Gone with the stamp. Copies this run creates
                        are not there until it is confirmed, and two tiles of one stamp each show the
                        same holdings, under the *Same stamp as* mark above. A chip pressed here makes
                        the disposition the tile's own, exactly as its own details would. */}
                    {a.stampId && (
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          alignItems: "center",
                          columnGap: "0.75rem",
                          rowGap: "0.25rem",
                          // Under the stamp, past the row's number and its two pictures.
                          padding: `0 0.5rem 0.375rem calc(3.25rem + 2 * ${RUN_PICTURE} + 0.25rem)`,
                        }}
                      >
                        <div style={{ flex: "1 1 14rem", minWidth: 0 }}>
                          <IntakeHoldingsLine
                            // Per stamp, so a reassigned row reads its new stamp from the start.
                            key={a.stampId}
                            collectionId={collectionId}
                            stampId={a.stampId}
                            conditions={conditions}
                            onCompare={() => setComparingId(a.tileId)}
                            inRun
                          />
                          {/* What the goals say about this row (#3126). Not for a format of a
                              piece kind: a piece has no condition and fills no position. */}
                          {!pieceFormat(d.formatId) && (
                          <IntakeGoalHintLines
                            collectionId={collectionId}
                            hints={goalHints}
                            stampId={a.stampId}
                            conditions={conditions}
                            form={hintFormOf(i)}
                            // The other rows of the same stamp already going to the collection:
                            // the best of the batch is what a row is compared with.
                            batch={assignments.flatMap((other, j) =>
                              j !== i &&
                              other.stampId === a.stampId &&
                              resolved[j].disposition.inCollection &&
                              !pieceFormat(resolved[j].formatId)
                                ? [hintFormOf(j)]
                                : [],
                            )}
                            // Not for a set of possible stamps (#1937, #3217), nor on a
                            // correction (#3218), which re-answers what a copy is.
                            canReplace={!candidates && !correction}
                            // The copy being corrected is the piece in hand (#1207).
                            excludeItemId={correction?.itemId ?? null}
                            inCollection={d.disposition.inCollection}
                            replacesItemId={replacesOf(a.tileId, a.stampId)}
                            takenItemIds={assignments.flatMap((other, j) => {
                              const taken =
                                j !== i ? replacesOf(other.tileId, other.stampId) : null;
                              return taken ? [taken] : [];
                            })}
                            inRun
                            onToCollection={() =>
                              setOwn(
                                a.tileId,
                                "disposition",
                                toggleIdentifyDisposition(
                                  d.disposition,
                                  "inCollection",
                                  true,
                                ),
                              )
                            }
                            onReplace={(itemId) =>
                              chooseReplaces(a.tileId, a.stampId as string, itemId)
                            }
                            onChooseReplace={() =>
                              setReplacesOpenSignals((prev) =>
                                new Map(prev).set(
                                  a.tileId,
                                  (prev.get(a.tileId) ?? 0) + 1,
                                ),
                              )
                            }
                            onCompare={() => setComparingId(a.tileId)}
                          />
                          )}
                        </div>
                        <span
                          style={{
                            marginLeft: "auto",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: "0.25rem",
                          }}
                        >
                          <DispositionChips
                            values={d.disposition}
                            disabled={isPending}
                            tabIndex={-1}
                            onToggle={(flag, on) =>
                              setOwn(
                                a.tileId,
                                "disposition",
                                toggleIdentifyDisposition(
                                  d.disposition,
                                  flag,
                                  on,
                                ),
                              )
                            }
                          />
                          {/* Each row its own *Replaces…* (#1937), beside the dispositions it
                              decides (#1972): choosing a copy makes *In collection* alone the row's
                              own. Not for a set of possible stamps (#3217): such a piece is not
                              yet a copy of any one of them. Nor on a correction (#3218). */}
                          {!candidates && !correction && (
                          <ReplacesButton
                            collectionId={collectionId}
                            stampId={a.stampId}
                            value={replacesOf(a.tileId, a.stampId)}
                            disabled={isPending}
                            tabIndex={-1}
                            openSignal={replacesOpenSignals.get(a.tileId)}
                            onChange={(itemId) =>
                              chooseReplaces(
                                a.tileId,
                                a.stampId as string,
                                itemId,
                              )
                            }
                          />
                          )}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
              {removed.size > 0 && (
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: "0.375rem",
                  }}
                >
                  <span style={MUTED}>Taken out:</span>
                  {pieces
                    .filter((p) => removed.has(p.tileId))
                    .map((p) => (
                      <DialogSecondaryButton
                        key={p.tileId}
                        onClick={() => putBack(p.tileId)}
                        disabled={isPending}
                      >
                        <Icon name="restore" size="sm" />{" "}
                        {tileTitle(p, spansCards)}
                      </DialogSecondaryButton>
                    ))}
                </div>
              )}
              {canAddStamp && (
                <div>
                  <button
                    type="button"
                    onClick={() => setAddingStamp(true)}
                    disabled={isPending}
                    style={CREATE_LINK_STYLE}
                  >
                    + New stamp on this checklist
                  </button>
                </div>
              )}
            </section>
          </div>

          {/* The tile in hand: its stamp, and what it holds of its own. */}
          <div
            style={{
              width: "33rem",
              flexShrink: 0,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: "1rem",
            }}
          >
            {active && activeAssignment ? (
              <>
                {oneStampId ? (
                  // A run of one stamp (#3008): no list to correct a tile to — every tile is this stamp.
                  <OneStampSection
                    named={chipsOf(oneStampId)}
                    photoUrl={(() => {
                      const photo = stampPhotoOf(oneStampId);
                      return photo ? photoThumbUrl(collectionId, photo.id) : null;
                    })()}
                    loading={membersLoading}
                    action={
                      addVariantsButton ? (
                        <span style={{ display: "inline-flex", gap: "0.375rem", alignItems: "baseline" }}>
                          {addVariantsButton}
                          <span style={MUTED}>·</span>
                          {editStamp.button}
                        </span>
                      ) : (
                        editStamp.button
                      )
                    }
                    candidateSet={candidates?.label ?? null}
                    variantChoice={variantChoice}
                  >
                    {stampTools}
                  </OneStampSection>
                ) : (
                <section
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.375rem",
                  }}
                >
                  <div style={HEADING_ROW}>
                    <h3 style={SECTION_HEADING}>
                      #{activeIndex + 1} — its stamp
                    </h3>
                    {editStamp.button}
                  </div>
                  {activeAssignment.corrected && (
                    <div>
                      <button
                        type="button"
                        onClick={() => backToTurn(active.tileId)}
                        disabled={isPending}
                        style={CREATE_LINK_STYLE}
                      >
                        {placedNow
                          ? // A run placed by the AI (#3411): the tile's start is the AI's stamp.
                            `Back to the AI's stamp (${labelOf(placedNow.get(active.tileId) ?? null) ?? "no stamp"})`
                          : `Back to its turn (${labelOf(sequence[activeIndex] ?? null) ?? "no stamp"})`}
                      </button>
                    </div>
                  )}
                  {/* What the AI read on the tile in hand (#3411): its first row and why. */}
                  {active.ai && active.ai.length > 0 && (
                    <RunTileAiLine
                      tile={tileName(active, spansCards)}
                      picks={active.ai}
                      labelOf={labelOf}
                    />
                  )}
                  {stampTools}
                  {(anyPerforation || watermarks.length > 0) && (
                    <MeasuredNarrowing
                      gauge={gauge}
                      marked={
                        members.some(
                          (m) =>
                            tilePerforationMatches(active.perforation, m.attributes.perforation) !==
                            "unknown",
                        )
                          ? "Marked by this tile’s perforation."
                          : null
                      }
                      anyPerforation={anyPerforation}
                      watermarks={watermarks}
                      watermarkId={watermarkSeen}
                      onWatermark={setWatermarkPick}
                    />
                  )}
                  {membersLoading && (
                    <p style={MUTED}>Loading the checklist&rsquo;s stamps…</p>
                  )}
                  <label style={SWITCH_STYLE}>
                    <input
                      type="checkbox"
                      checked={hideAssigned}
                      onChange={(e) => setHideAssigned(e.target.checked)}
                    />
                    Hide assigned ({unassigned.hidden})
                  </label>
                  {(() => {
                    const current = activeAssignment.stampId;
                    const choice = (
                      { node, depth, offChecklist }: RunRow<StampNodeData>,
                      hasBranch: boolean,
                      folded: boolean,
                    ) => {
                      const { vendorMap, primaryVendorId } = vendorsOf(
                        node.stampId,
                      );
                      return (
                        <StampChoice
                          key={node.stampId}
                          collectionId={collectionId}
                          node={node}
                          scan={scanPicture(collectionId, active.sides)}
                          depth={depth}
                          offChecklist={offChecklist}
                          fold={
                            hasBranch
                              ? {
                                  folded,
                                  onToggle: () =>
                                    setFolds((prev) => {
                                      const next = new Map(prev);
                                      if (folded) next.delete(node.stampId);
                                      else next.set(node.stampId, current);
                                      return next;
                                    }),
                                }
                              : null
                          }
                          chosen={node.stampId === current}
                          ai={aiPickFor(active.ai, node.stampId)?.likelihood ?? null}
                          takenBy={assignments
                            .filter(
                              (b) =>
                                b.tileId !== active.tileId &&
                                b.stampId === node.stampId,
                            )
                            .map((b) => `#${turnOf.get(b.tileId)}`)}
                          // A gauge taken by hand wins over what the scan read (#3806).
                          perforation={
                            gauge !== null
                              ? perforationMatches(gauge, node.attributes.perforation)
                              : tilePerforationMatches(
                                  active.perforation,
                                  node.attributes.perforation,
                                )
                          }
                          watermark={
                            !watermarkSeen || !node.attributes.watermark
                              ? "unknown"
                              : node.attributes.watermark === watermarkSeen
                                ? "fits"
                                : "differs"
                          }
                          vendorMap={vendorMap}
                          primaryVendorId={primaryVendorId}
                          disabled={isPending}
                          onChoose={() => pick(active.tileId, node.stampId)}
                        />
                      );
                    };
                    // The checklist's stamps first, then every other stamp of the issues it covers
                    // (#1225): a tile that is not on the checklist still has somewhere to go. A part
                    // that *Hide assigned* (#1579) leaves empty keeps its heading and says so. Each
                    // part is a tree, its branches folding (#1584).
                    const tree = (rows: RunRow<StampNodeData>[]) =>
                      unfoldedRows(rows, (id, branch) =>
                        branchFolded(folds, id, branch, current),
                      ).map(({ row, hasBranch, folded }) =>
                        choice(row, hasBranch, folded),
                      );
                    const allAssigned = (
                      <p style={{ ...MUTED, fontStyle: "italic" }}>
                        all assigned
                      </p>
                    );
                    return (
                      <>
                        {choices.onChecklist.length > 0 && (
                          <p style={MUTED}>On the checklist</p>
                        )}
                        {choices.onChecklist.length > 0 &&
                          listed.onChecklist.length === 0 &&
                          allAssigned}
                        {tree(listed.onChecklist)}
                        {choices.others.map((group, i) => {
                          if (group.nodes.length === 0) return null;
                          const shown = listed.others[i].nodes;
                          const owner = coveredIssues.find(
                            (o) => o.id === group.issueId,
                          );
                          return (
                            <Fragment key={group.issueId}>
                              <p style={{ ...MUTED, marginTop: "0.5rem" }}>
                                Other stamps of{" "}
                                {owner
                                  ? issueLabel(owner.name, owner.year)
                                  : "the issue"}
                              </p>
                              {shown.length === 0 && allAssigned}
                              {tree(shown)}
                            </Fragment>
                          );
                        })}
                      </>
                    );
                  })()}
                </section>
                )}

                <section
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.5rem",
                  }}
                >
                  <h3 style={SECTION_HEADING}>
                    #{activeIndex + 1} — its own details
                  </h3>
                  <p style={MUTED}>
                    Everything follows <em>For all tiles</em> unless this tile
                    has its own value — and its own value stays when the shared
                    one changes.
                  </p>
                  {/* What describes the piece first, then its faults and tags with it, then where it
                      goes (#1593, #1599). */}
                  {fields
                    .filter((f) => RUN_PIECE_FIELDS.includes(f))
                    .map((field) => ownField(field, active.tileId))}
                  {/* The tile's faults and tags side by side, each half the row (#1640), as in the
                      condition step: both are short lists of chips. Not on a correction (#3218),
                      which re-answers what the copy is: its faults and tags are changed on it. */}
                  {!correction && (
                  <div
                    style={{
                      display: "flex",
                      gap: "0.5rem",
                      alignItems: "flex-start",
                    }}
                  >
                    {/* The tile's faults (#1558) — its own and nothing else, so no *as for all*: a
                        fault belongs to one piece. Opened on the faults marked on the tile. */}
                    <div
                      style={{
                        flex: 1,
                        minWidth: 0,
                        padding: "0.375rem 0.5rem",
                        borderRadius: "0.375rem",
                        border: "1px solid var(--color-border)",
                      }}
                    >
                      <div
                        style={{
                          fontSize: "0.8125rem",
                          color: "var(--color-text-secondary)",
                          marginBottom: "0.375rem",
                        }}
                      >
                        <strong>Faults</strong>
                        <span style={{ color: "var(--color-text-muted)" }}>
                          {" "}
                          — this tile&apos;s only
                        </span>
                        <SeedOriginNote
                          origin={
                            !faults.has(active.tileId) &&
                            markFaultIds(active.mark).length > 0
                              ? "marked"
                              : null
                          }
                        />
                      </div>
                      {faultDictionary ? (
                        <FaultEntryField
                          key={active.tileId}
                          collectionId={collectionId}
                          inputId={`run-faults-${active.tileId}`}
                          name={null}
                          initialFaults={faultsOf(active).flatMap((f) => {
                            if (f.id === null) return [f];
                            const fault = faultDictionary.find(
                              (d) => d.id === f.id,
                            );
                            return fault
                              ? [{ id: fault.id, name: fault.name }]
                              : [];
                          })}
                          disabled={isPending}
                          onChange={(entries) =>
                            setFaults((prev) =>
                              new Map(prev).set(active.tileId, entries),
                            )
                          }
                        />
                      ) : (
                        <p style={MUTED}>Loading…</p>
                      )}
                    </div>
                    {/* The tile's tags (#1599): the run's, with its own added and any of the run's
                        dropped — the field shows the whole of what the copy gets. Opened on the run's
                        tags and the ones marked on the tile. */}
                    {(() => {
                      const tileId = active.tileId;
                      const isOwn = hasOwnTags(sharedTags, ownTags.get(tileId));
                      return (
                        <div
                          style={{
                            flex: 1,
                            minWidth: 0,
                            padding: "0.375rem 0.5rem",
                            borderRadius: "0.375rem",
                            border: `1px solid ${isOwn ? "var(--color-accent)" : "var(--color-border)"}`,
                            background: isOwn
                              ? "var(--color-accent-soft)"
                              : "transparent",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "baseline",
                              gap: "0.375rem",
                              fontSize: "0.8125rem",
                              color: "var(--color-text-secondary)",
                              marginBottom: "0.375rem",
                            }}
                          >
                            <span style={{ flex: 1, minWidth: 0 }}>
                              <strong>Tags</strong>
                              <span
                                style={{ color: "var(--color-text-muted)" }}
                              >
                                {isOwn ? " — this tile's own" : " — as for all"}
                              </span>
                              <SeedOriginNote
                                origin={
                                  isOwn &&
                                  !tagsTouched.has(tileId) &&
                                  markTagIds(active.mark).length > 0
                                    ? "marked"
                                    : null
                                }
                              />
                            </span>
                            {isOwn && (
                              <button
                                type="button"
                                disabled={isPending}
                                onClick={() => {
                                  setOwnTags((prev) => {
                                    const next = new Map(prev);
                                    next.delete(tileId);
                                    return next;
                                  });
                                  setTagsTouched((prev) =>
                                    new Set(prev).add(tileId),
                                  );
                                  setTagResets((n) => n + 1);
                                }}
                                style={{
                                  ...CREATE_LINK_STYLE,
                                  border: "none",
                                  padding: 0,
                                }}
                              >
                                As for all
                              </button>
                            )}
                          </div>
                          {tagDictionary ? (
                            <TagEntryField
                              // Opened afresh when the run's tags change, so it always shows what
                              // this tile's copy gets.
                              key={`${tileId}|${sharedTags.map(tagEntryKey).join(",")}|${tagResets}`}
                              collectionId={collectionId}
                              name={null}
                              inputId={`run-tags-${tileId}`}
                              initialTags={namedTags(tagsOf(active))}
                              disabled={isPending}
                              hint={null}
                              onChange={(entries) => {
                                setOwnTags((prev) =>
                                  new Map(prev).set(
                                    tileId,
                                    ownTagsFrom(sharedTags, entries),
                                  ),
                                );
                                setTagsTouched((prev) =>
                                  new Set(prev).add(tileId),
                                );
                              }}
                            />
                          ) : (
                            <p style={MUTED}>Loading…</p>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  )}
                  {/* The tile's value modifier (#3215) — its own and nothing else, with its faults:
                      a catalogue exception read off this piece. The condition step's three fields
                      (#2398), and what they come to under them. Asked with the faults, so not on a
                      correction either (#3218). */}
                  {!correction && (() => {
                    const tileId = active.tileId;
                    const draft = modifierDraftOf(tileId);
                    const parsed = parsedModifierOf(tileId);
                    const modifier = parsed.ok ? parsed.value : null;
                    const refusal =
                      modifierError?.tileId === tileId
                        ? modifierError.message
                        : undefined;
                    // What it comes to, where the tile has one catalogue figure to adjust: a single
                    // of a stamp that is no umbrella, as in the condition step.
                    const field = valueFields[activeIndex];
                    const typed = field?.value.amount.trim() ?? "";
                    const figure = Number(normalizeDecimalInput(typed));
                    const result =
                      modifier &&
                      field &&
                      !onUmbrella.has(tileId) &&
                      resolved[activeIndex].formatId === "" &&
                      typed !== "" &&
                      Number.isFinite(figure)
                        ? {
                            from: "Catalog value",
                            fullAmount: figure.toFixed(2),
                            amount: modifyValue(figure, modifier).toFixed(2),
                            currency: field.catalog?.currency ?? null,
                            modifier,
                          }
                        : null;
                    const set = modifier !== null || !parsed.ok;
                    return (
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.375rem",
                          padding: "0.375rem 0.5rem",
                          borderRadius: "0.375rem",
                          border: `1px solid ${set ? "var(--color-accent)" : "var(--color-border)"}`,
                          background: set
                            ? "var(--color-accent-soft)"
                            : "transparent",
                        }}
                      >
                        <div
                          style={{
                            fontSize: "0.8125rem",
                            color: "var(--color-text-secondary)",
                          }}
                        >
                          <strong>Value modifier</strong>
                          <span style={{ color: "var(--color-text-muted)" }}>
                            {" "}
                            — this tile&apos;s only
                          </span>
                        </div>
                        <ValueModifierFields
                          idPrefix={`run-value-modifier-${tileId}`}
                          percentLabel="Percent"
                          value={draft}
                          onChange={(next) => {
                            setModifiers((prev) =>
                              new Map(prev).set(tileId, next),
                            );
                            setModifierError(null);
                          }}
                          disabled={isPending}
                          inputStyle={INPUT_STYLE}
                          error={refusal}
                        />
                        {result && <ValueModifierResult {...result} />}
                      </div>
                    );
                  })()}
                  {fields
                    .filter((f) => !RUN_PIECE_FIELDS.includes(f))
                    .map((field) => ownField(field, active.tileId))}
                </section>
              </>
            ) : null}
          </div>
        </div>
        <DialogActions
          actionLabel={
            isPending
              ? "Working…"
              : savingPrices
                ? "Saving the catalog values…"
                : words.confirmLabel
          }
          cancelLabel="Back"
          onCancel={onBack}
          onAction={() => void submit()}
          actionRef={confirmRef}
          disabled={isPending || !canConfirm}
          cancelDisabled={isPending}
          error={modifierRefusal ?? priceError ?? error}
          leading={
            <span
              style={{
                fontSize: "0.8125rem",
                color: canConfirm
                  ? "var(--color-text-secondary)"
                  : "var(--color-warning)",
              }}
            >
              {summary}
              {aiCounts && aiCounts.placed > 0 && (
                <span style={{ color: "var(--color-tag-violet)" }}>
                  {" "}
                  · ✦ {aiCounts.placed} placed by the AI
                </span>
              )}
            </span>
          }
        />
      </DialogShell>

      {askingMissing && (
        <ConfirmDialog
          title="Some values are missing"
          message={`${valuesMissing} ${valuesMissing === 1 ? "row has" : "rows have"} no catalogue value yet.`}
          actionLabel="Identify anyway"
          cancelLabel="Go back"
          variant="primary"
          actionAutoFocus
          onConfirm={() => {
            setAskingMissing(false);
            void submit();
          }}
          onClose={backToMissing}
        />
      )}

      {addingStamp && issue && checklistId && (
        <StampFormDialog
          mode="add"
          collectionId={collectionId}
          issues={[issue]}
          areaVendors={[
            ...maps.vendorMapFor(issue.collectionAreaId, issue.id).values(),
          ]}
          prefilledIssueId={issue.id}
          prefilledParentStampId={null}
          prefilledChecklistIds={[checklistId]}
          prefilledParentIssuedYear={null}
          isPending={creatingStamp}
          error={stampError}
          onClose={() => {
            if (!creatingStamp) {
              setAddingStamp(false);
              setStampError(undefined);
            }
          }}
          onSubmit={createStamp}
        />
      )}

      {/* *Add variants…* (#3407): the picker's range dialog (#722), under the stamp in hand, with the
          tile beside it. Portalled to the body, as the stamp editor is (#3112): the shell's panel is
          transformed, and a submit must not bubble into a form the run may sit in. */}
      {addingVariants &&
        variantsParent &&
        variantsIssue &&
        typeof document !== "undefined" &&
        createPortal(
          <div style={{ display: "contents" }} onSubmit={(e) => e.stopPropagation()}>
            <AddVariantRangeDialog
              aside={(() => {
                const front = active ? pieceFrontPhotoId(active) : null;
                return front ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photoFullUrl(collectionId, front)}
                    alt="The tile"
                    style={{ width: "100%", height: "100%", objectFit: "contain" }}
                  />
                ) : undefined;
              })()}
              asideWidth="16rem"
              collectionId={collectionId}
              issueId={variantsIssue.id}
              issueName={issueLabel(variantsIssue.name, variantsIssue.year)}
              areaId={variantsIssue.collectionAreaId}
              parent={{
                stampId: variantsParent.stampId,
                name: variantsParent.name,
                catalogNumbers: variantsParent.catalogNumbers,
              }}
              vendors={[
                ...maps.vendorMapFor(variantsIssue.collectionAreaId, variantsIssue.id).values(),
              ]}
              primaryVendorId={maps.primaryVendorByArea.get(variantsIssue.collectionAreaId) ?? null}
              isPending={creatingVariants}
              error={variantsError}
              onClose={() => {
                if (!creatingVariants) {
                  setAddingVariants(false);
                  setVariantsError(undefined);
                }
              }}
              onSubmit={createVariants}
            />
          </div>,
          document.body,
        )}

      {viewingIndex >= 0 && (
        <PhotoCompareLightbox
          slides={viewSlides}
          index={viewingIndex}
          onIndex={(i) => {
            const tileId = inRun[i]?.tileId;
            if (!tileId) return;
            setViewingId(tileId);
            setActiveId(tileId);
          }}
          onClose={() => setViewingId(null)}
        />
      )}

      {/* Portalled to the body: the shell's panel is transformed and would otherwise crop the
          comparison's fixed overlay to this dialog — the condition step's own reason (#1207). */}
      {comparingStampId &&
        createPortal(
          <HeldCopiesCompareDialog
            collectionId={collectionId}
            stampId={comparingStampId}
            stampLabel={labelOf(comparingStampId) ?? ""}
            conditions={conditions}
            certificateStatuses={certificateStatuses}
            // A run's tiles are not identified yet, so none has a copy of its own to leave out —
            // but a correction's has (#3218).
            excludeItemId={correction?.itemId ?? null}
            pieces={[inRun[comparingIndex]]}
            // The row's answers as they stand, line by line beside the held copy's (#3012).
            pieceDetails={(() => {
              const d = resolved[comparingIndex];
              return {
                conditionId: d.conditionId || null,
                certificateStatusId: d.certificateStatusId || null,
                format: formats.find((f) => f.id === d.formatId)?.name ?? null,
                // A marked fault arrives as its id alone: named from the dictionary.
                faults: entriesAsSummaries(
                  faultsOf(inRun[comparingIndex]).flatMap((f) => {
                    if (f.id === null) return [f];
                    const fault = faultDictionary?.find((x) => x.id === f.id);
                    return fault ? [{ id: fault.id, name: fault.name }] : [];
                  }),
                ),
                tags: entriesAsSummaries(
                  namedTags(tagsOf(inRun[comparingIndex])),
                ),
                location: compareLocation(
                  buildLocationPath(locations, d.location.locationId || null),
                  d.location.locationRef,
                ),
              };
            })()}
            previews={[]}
            scanning={scanning}
            // The row's own *Replaces…*, from the comparison where the choice is made (#2883) —
            // not for a set of possible stamps (#3217), nor on a correction (#3218).
            replaces={
              candidates || correction
                ? undefined
                : {
                    value: replacesOf(
                      inRun[comparingIndex].tileId,
                      comparingStampId,
                    ),
                    onChange: (itemId) =>
                      chooseReplaces(
                        inRun[comparingIndex].tileId,
                        comparingStampId,
                        itemId,
                      ),
                  }
            }
            focusItemId={comparingFocus}
            onClose={() => {
              setComparingId(null);
              setComparingFocus(null);
            }}
          />,
          document.body,
        )}
      {/* An umbrella row's *Full grid…* (#2161) — the grid portals itself out of the panel. */}
      {fullGrid.dialog}
      {/* The stamp in hand's editor (#3212) — portalled to the body by its own hook. */}
      {editStamp.dialog}
    </>
  );
}

// ── Pieces ───────────────────────────────────────────────────────────────────────────────────────

/** Edge of each of a run row's two pictures (#1920): the list thumbnail's size, large enough to
 * compare a design with — the tile's 2.5rem before it was not. */
const RUN_PICTURE = "4rem";

/** One of a run row's two pictures — the tile, or the stamp it is linked to (#1920). Hovering enlarges
 * it as any thumbnail does; a press opens both enlarged together. With nothing to show it is an empty
 * frame that says so, never another picture standing in. */
/**
 * *The stamp* (#3008) — the right column's head in a run of one stamp, where a checklist's run has
 * the tile in hand's stamp list: every tile is this stamp, so it is named once, with its picture.
 */
/**
 * *Which one is it?* (#3407): the stamp's family as pills — the umbrella, read as *not sure*, then
 * its variants — the one the run is on pressed. Pressing another turns the run to it.
 */
function VariantChoice({
  family,
  current,
  asking,
  disabled,
  onPick,
}: {
  family: {
    stampId: string;
    depth: number;
    label: string;
    /** The umbrella at the head of the family: a copy of it is a variant not yet settled. */
    umbrella: boolean;
    /** Added in this run, with *Add variants…*. */
    added: boolean;
  }[];
  current: string;
  /** Several variants were just added and none is picked yet. */
  asking: boolean;
  disabled: boolean;
  onPick: (stampId: string) => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.375rem",
        ...(asking
          ? {
              padding: "0.375rem",
              margin: "-0.375rem",
              borderRadius: "0.5rem",
              outline: "2px dashed var(--color-warning)",
              outlineOffset: "-2px",
            }
          : null),
      }}
    >
      <span style={{ fontSize: "0.8125rem", color: "var(--color-text-secondary)" }}>
        Which one is it?
        {asking && <span style={{ ...MUTED, marginLeft: "0.375rem" }}>Pick the variant this is.</span>}
      </span>
      <div role="radiogroup" aria-label="Which one is it?" style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem" }}>
        {family.map((m) => {
          const on = m.stampId === current;
          return (
            <button
              key={m.stampId}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={disabled}
              onClick={() => onPick(m.stampId)}
              title={
                m.umbrella
                  ? "The stamp without settling the variant"
                  : `Identify as ${m.label}`
              }
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.3rem",
                padding: "0.125rem 0.625rem",
                marginLeft: m.depth > 1 ? `${(m.depth - 1) * 0.75}rem` : undefined,
                borderRadius: "999px",
                border: `1px solid ${on ? "var(--color-accent)" : "var(--color-border-strong)"}`,
                background: on ? "var(--color-accent-soft)" : "var(--color-bg-elevated)",
                color: on ? "var(--color-accent)" : "var(--color-text-primary)",
                fontSize: "0.8125rem",
                fontWeight: on ? 600 : 400,
                cursor: disabled ? "default" : "pointer",
              }}
            >
              {on && <span aria-hidden>✓</span>}
              {m.label}
              {m.umbrella && (
                <span style={{ fontSize: "0.75rem", opacity: 0.75, fontWeight: 400 }}>not sure</span>
              )}
              {m.added && (
                <span
                  style={{
                    fontSize: "0.6875rem",
                    fontWeight: 700,
                    padding: "0 0.25rem",
                    borderRadius: "0.1875rem",
                    color: "var(--color-warning)",
                    background: "var(--color-warning-soft)",
                  }}
                >
                  new
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function OneStampSection({
  named,
  photoUrl,
  loading,
  action,
  candidateSet,
  variantChoice,
  children,
}: {
  named: {
    stampId: string;
    chips: React.ComponentProps<typeof CatalogNumberChips>["chips"];
    name: string | null;
  } | null;
  photoUrl: string | null;
  loading: boolean;
  /** *Edit stamp…*, at the heading's end (#3212). */
  action?: React.ReactNode;
  /** A set of possible stamps (#1651, #3217), named — the card is then its first stamp's. */
  candidateSet?: string | null;
  /** *Which one is it?* (#3407): the stamp's family, above its card, when it has variants. */
  variantChoice?: React.ReactNode;
  /** The stamp's tools, under its card (#3212): the copies held of it and its photo choice. */
  children?: React.ReactNode;
}) {
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
      <div style={HEADING_ROW}>
        <h3 style={SECTION_HEADING}>
          {candidateSet ? "The possible stamps" : "The stamp"}
        </h3>
        {action}
      </div>
      {candidateSet && (
        <p style={{ ...MUTED, fontSize: "0.8125rem" }}>
          One of <strong>{candidateSet}</strong>. Which one is settled later, on
          the copy; the card, the copies held and the picture below are the
          first one&rsquo;s.
        </p>
      )}
      {variantChoice}
      {loading && !named ? (
        <p style={MUTED}>Loading the stamp…</p>
      ) : (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "0.625rem",
            padding: "0.5rem",
            border: "1px solid var(--color-border)",
            borderRadius: "0.375rem",
          }}
        >
          {photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={photoUrl}
              alt=""
              style={{ width: "3.5rem", height: "3.5rem", objectFit: "contain", flexShrink: 0 }}
            />
          ) : null}
          {/* One wrapping line, chips then the name, as every other stamp row names a stamp —
              a column stretched each chip into a box of its own (#3403). */}
          <div
            style={{
              minWidth: 0,
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "0.3rem",
              fontSize: "0.8125rem",
            }}
          >
            {named && <CatalogNumberChips chips={named.chips} />}
            {named?.name && <span style={{ color: "var(--color-text-primary)" }}>{named.name}</span>}
          </div>
        </div>
      )}
      {!candidateSet && <p style={MUTED}>Every tile of the run is this stamp.</p>}
      {children}
    </section>
  );
}

function RunPicture({
  src,
  thumbSrc,
  label,
  empty,
  onOpen,
}: {
  src: string | null;
  thumbSrc: string | null;
  label: string;
  empty: string;
  onOpen: () => void;
}) {
  const frame: React.CSSProperties = {
    width: RUN_PICTURE,
    height: RUN_PICTURE,
    flexShrink: 0,
    borderRadius: "0.375rem",
    overflow: "hidden",
    background: "var(--color-bg-page)",
  };
  if (!src || !thumbSrc) {
    return (
      <span
        onClick={onOpen}
        style={{
          ...frame,
          cursor: "zoom-in",
          border: "1px dashed var(--color-border)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          fontSize: "0.625rem",
          lineHeight: 1.2,
          color: "var(--color-text-muted)",
          padding: "0.25rem",
          boxSizing: "border-box",
        }}
      >
        {empty}
      </span>
    );
  }
  return (
    <ThumbPreview src={src} thumbSrc={thumbSrc} label={label} style={frame}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={thumbSrc}
        alt={label}
        draggable={false}
        onClick={onOpen}
        style={{
          width: "100%",
          height: "100%",
          objectFit: THUMB_OBJECT_FIT,
          display: "block",
          cursor: "zoom-in",
        }}
      />
    </ThumbPreview>
  );
}

/** The column a run row's value takes, and an umbrella's variants' under it (#2161). */
const ROW_VALUE_WIDTH = "9.5rem";

/** What a value field of the run is wired with (`fieldProps` in the dialog). */
interface RunFieldProps {
  disabled: boolean;
  inputRef: (el: HTMLInputElement | null) => void;
  onChange: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}

/**
 * A run row's catalogue value (#1229).
 *
 * **The entry row** — the first tile in run order of its stamp × condition × certificate — carries the
 * field, framed in amber while it is empty. **A sharing row** shows the same figure read-only and
 * names the row it is typed on, so nothing asks for one value twice. A row with nothing to record, or
 * whose field is not read yet, keeps the slot empty so the rows stay aligned.
 */
function RowValue({
  entry,
  entryTurn,
  amount,
  reading,
  currency,
  label,
  optional = false,
  disabled,
  inputRef,
  onChange,
  onKeyDown,
}: {
  entry: boolean;
  /** The position of the row the value is typed on, for a sharing row; null otherwise. */
  entryTurn: number | null;
  /** Null where there is no field — nothing to record, or the read not in yet. */
  amount: string | null;
  /** The read for this subject is out (#2260): with no field yet, the row says so rather than
   * standing empty. */
  reading: boolean;
  /** Named per row only where the run's catalogs differ; otherwise it is in the heading. */
  currency: string | null;
  label: string;
  /** A field whose empty state is an answer (#3214's unsettled price): never framed as missing. */
  optional?: boolean;
} & RunFieldProps) {
  const blank = amount != null && amount.trim() === "";
  /** Blank where a value is expected — what the amber frame and the warning dash say. */
  const empty = blank && !optional;
  return (
    <span
      style={{
        width: ROW_VALUE_WIDTH,
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        gap: "0.375rem",
        fontSize: "0.75rem",
      }}
    >
      {amount == null ? (
        reading && (entry || entryTurn != null) ? (
          <span
            style={{
              width: "6.5rem",
              flexShrink: 0,
              boxSizing: "border-box",
              padding: "0 0.5rem",
              textAlign: "right",
              color: "var(--color-text-muted)",
            }}
          >
            Reading…
          </span>
        ) : null
      ) : entry ? (
        <>
          <NumericInput
            kind="amount"
            priceMark
            ref={inputRef}
            aria-label={label}
            value={amount}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={disabled}
            placeholder=""
            autoComplete="off"
            style={{
              ...INPUT_STYLE,
              width: "6.5rem",
              padding: "0.375rem 0.5rem",
              textAlign: "right",
              border: `1px solid ${empty ? "var(--color-warning)" : "var(--color-border-strong)"}`,
            }}
          />
          {currency && (
            <span style={{ color: "var(--color-text-muted)" }}>{currency}</span>
          )}
        </>
      ) : entryTurn != null ? (
        <>
          <span
            style={{
              width: "6.5rem",
              flexShrink: 0,
              boxSizing: "border-box",
              padding: "0 0.5rem",
              textAlign: "right",
              fontSize: "0.875rem",
              fontVariantNumeric: "tabular-nums",
              color: empty
                ? "var(--color-warning)"
                : "var(--color-text-secondary)",
            }}
          >
            {blank ? "—" : amount}
          </span>
          <span
            style={{ color: "var(--color-text-muted)", whiteSpace: "nowrap" }}
          >
            as #{entryTurn}
          </span>
        </>
      ) : null}
    </span>
  );
}

/**
 * An umbrella's value on the run (#2161) — on the umbrella's own row, and on an umbrella further
 * down its tree. **Text, not a field**, as in the single tile's section (#1337, #627): a figure
 * recorded on the umbrella plainly, else the lowest of its variants' `≈`-marked. A row sharing an
 * earlier row's umbrella names the row its variants are typed on.
 */
function UmbrellaValue({
  value,
  entryTurn,
  currency,
}: {
  /** Null while the umbrella's tree is being read. */
  value: UmbrellaCellSummary | null;
  entryTurn: number | null;
  currency: string | null;
}) {
  const figure = value?.value ?? null;
  return (
    <span
      style={{
        width: ROW_VALUE_WIDTH,
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        gap: "0.375rem",
        fontSize: "0.75rem",
      }}
    >
      {value && (
        <>
          <Tooltip
            content={
              figure === null
                ? "None of this umbrella's variants is priced here yet."
                : value.rolledUp
                  ? "The lowest price among this umbrella's variants — computed, not recorded."
                  : "Recorded on this umbrella directly, so it overrides the lowest-variant figure. Change it in the full grid."
            }
          >
            <span
              style={{
                width: "6.5rem",
                flexShrink: 0,
                boxSizing: "border-box",
                padding: "0 0.5rem",
                textAlign: "right",
                fontSize: "0.875rem",
                fontVariantNumeric: "tabular-nums",
                fontStyle: value.rolledUp ? "italic" : undefined,
                color:
                  figure === null
                    ? "var(--color-warning)"
                    : value.rolledUp
                      ? "var(--color-text-muted)"
                      : "var(--color-text-secondary)",
              }}
            >
              {figure === null ? "—" : value.rolledUp ? `≈${figure}` : figure}
            </span>
          </Tooltip>
          {entryTurn != null ? (
            <span
              style={{ color: "var(--color-text-muted)", whiteSpace: "nowrap" }}
            >
              as #{entryTurn}
            </span>
          ) : (
            currency && (
              <span style={{ color: "var(--color-text-muted)" }}>
                {currency}
              </span>
            )
          )}
        </>
      )}
    </span>
  );
}

/** The take-out ×'s room, kept empty — so a field under a row lines up with the row's own. */
function TakeOutSpacer() {
  return (
    <span aria-hidden style={{ ...TAKE_OUT_BUTTON, visibility: "hidden" }}>
      <Icon name="close" size="sm" />
    </span>
  );
}

/**
 * The values already on file for one row's value (#3213) — the single tile's line (#3115) under the
 * row's field, right-aligned with it. The shortcut and the count come with the run's one read of its
 * values; **the list is read when the popover is first opened**, by the single tile's own read, and
 * again after anything the run saves (`generation`).
 */
function RunValuesOnFile({
  collectionId,
  stampId,
  conditionId,
  certificateStatusId,
  generation,
  previous,
  count,
  primaryCatalogNameId,
  currentEditionYear,
  currency,
  subject,
  disabled,
  onUse,
}: {
  collectionId: string;
  stampId: string;
  conditionId: string;
  certificateStatusId: string | null;
  /** The run's read generation: a save starts a new one, and the list is read again. */
  generation: number;
  previous: PreviousEditionValue | null;
  count: number;
  primaryCatalogNameId: string;
  currentEditionYear: number;
  currency: string;
  subject: React.ReactNode;
  disabled: boolean;
  onUse: (price: string) => void;
}) {
  const [opened, setOpened] = useState(false);
  const list = useQuery({
    queryKey: [
      "issueRunValuesOnFile",
      generation,
      stampId,
      conditionId,
      certificateStatusId ?? "",
    ] as const,
    queryFn: async () => {
      const { getQuickCatalogPriceContextAction } =
        await import("@/app/actions/stamps");
      const r = await getQuickCatalogPriceContextAction(
        collectionId,
        stampId,
        conditionId,
        certificateStatusId,
        null,
      );
      if (r.status !== "success") throw new Error(r.message);
      return r.context.otherPrices;
    },
    enabled: opened,
    staleTime: Infinity,
    gcTime: 0,
  });
  if (!previous && count === 0) return null;
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "flex-end",
        // Under the value, short of the row's take-out button.
        padding: "0 2rem 0.375rem 0.5rem",
        marginTop: "-0.25rem",
      }}
    >
      <IntakeCatalogValuesOnFile
        values={list.data ?? null}
        count={count}
        onOpen={() => setOpened(true)}
        error={list.isError ? list.error.message : null}
        previous={previous}
        primaryCatalogNameId={primaryCatalogNameId}
        currentEditionYear={currentEditionYear}
        currency={currency}
        subject={subject}
        conditionChosen
        disabled={disabled}
        onUse={onUse}
      />
    </div>
  );
}

/**
 * An umbrella's variants, priced on the umbrella's row of the run (#2161) — the single tile's
 * section (#1337) in the run's shape. One line per stamp down the tree, indented as the tree is and
 * labelled by its catalogue number, each with a field in the row's value column for the row's
 * condition and certificate; an umbrella further down shows what its own variants roll up to. A
 * variant whose price an earlier row already asks for shows it and names that row, as a sharing row
 * does. Above them, how many variants are still unpriced and **Full grid…** for every other
 * condition, certificate and format — out of the Tab order, so Tab goes from one variant's price to
 * the next and on to the next row.
 */
function RunVariantPrices({
  rows,
  error,
  rootId,
  variants,
  index,
  summary,
  valueOf,
  readingOf,
  currencyOf,
  umbrellaValueOf,
  labelOf,
  fieldProps,
  onFullGrid,
  disabled,
}: {
  /** The umbrella's tree as the grid reads it; null while it is being read. */
  rows: readonly VariantPriceRow[] | null;
  /** Why the tree could not be read, where it could not. */
  error: string | null;
  rootId: string;
  variants: readonly RunVariantSlot[];
  /** The row's own index in the run. */
  index: number;
  summary: UmbrellaCellSummary | null;
  valueOf: (key: string) => string | null;
  /** Whether a variant's subject is still to be read (#2260). */
  readingOf: (key: string) => boolean;
  currencyOf: (key: string) => string | null;
  umbrellaValueOf: (stampId: string) => UmbrellaCellSummary | null;
  labelOf: (row: VariantPriceRow) => string;
  fieldProps: (key: string) => RunFieldProps;
  onFullGrid: () => void;
  disabled: boolean;
}) {
  const rootDepth = rows?.find((r) => r.stampId === rootId)?.depth ?? 0;
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "0.125rem",
        // Under the stamp, past the row's number and its two pictures, as the held line below.
        padding: `0 0.25rem 0.375rem calc(3.25rem + 2 * ${RUN_PICTURE} + 0.25rem)`,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.375rem",
          fontSize: "0.75rem",
          color: "var(--color-text-muted)",
        }}
      >
        <span style={{ flex: 1, minWidth: 0 }}>
          {error && !rows ? (
            <span style={{ color: "var(--color-error)" }}>
              Its variants could not be read: {error}
            </span>
          ) : !rows ? (
            "Reading its variants…"
          ) : summary && summary.variantCount > 0 ? (
            summary.unpricedCount === 0 ? (
              `Variant prices · all ${summary.variantCount} priced`
            ) : (
              `Variant prices · ${summary.unpricedCount} of ${summary.variantCount} unpriced`
            )
          ) : (
            "Variant prices"
          )}
        </span>
        <Tooltip content="Every condition, certificate and format of this tree, and the umbrella's own override.">
          <DialogSecondaryButton
            onClick={onFullGrid}
            disabled={disabled || !rows}
            // Out of the Tab order: nothing sits between two values (#1223).
            tabIndex={-1}
            style={{
              minHeight: "1.5rem",
              padding: "0 0.5rem",
              fontSize: "0.75rem",
            }}
          >
            <Icon name="prices" size="xs" /> Full grid…
          </DialogSecondaryButton>
        </Tooltip>
        <TakeOutSpacer />
      </div>
      {rows &&
        variants.map((v) => {
          const row = rows.find((r) => r.stampId === v.stampId);
          if (!row) return null;
          return (
            <div
              key={v.stampId}
              style={{ display: "flex", alignItems: "center", gap: "0.375rem" }}
            >
              <span
                style={{
                  flex: 1,
                  minWidth: 0,
                  paddingLeft: `${Math.max(0, row.depth - rootDepth - 1) * 1.1}rem`,
                  fontSize: "0.8125rem",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                <span style={{ fontWeight: 500 }}>{row.label}</span>
                {isUnsettledSlot(row) ? (
                  // The umbrella's unsettled price (#3214): what a copy not yet settled between the
                  // main type and its variants is worth. Empty is an answer, and the row says which.
                  <Tooltip content="What a copy not yet settled between the main type and its variants is worth. Left empty, such a copy is worth the lowest of them.">
                    <span
                      style={{
                        color: "var(--color-text-muted)",
                        fontStyle: "italic",
                      }}
                    >
                      {" "}
                      unsettled — empty means the cheapest of the rest
                    </span>
                  </Tooltip>
                ) : (
                  row.name && (
                    <span style={{ color: "var(--color-text-muted)" }}>
                      {" "}
                      {row.name}
                    </span>
                  )
                )}
                {row.mainType && (
                  <span style={{ color: "var(--color-text-muted)" }}>
                    {" "}
                    main type
                  </span>
                )}
                {!row.identified && (
                  <span
                    style={{
                      color: "var(--color-text-muted)",
                      fontStyle: "italic",
                    }}
                  >
                    {" "}
                    umbrella
                  </span>
                )}
              </span>
              {v.entryIndex === null ? (
                <UmbrellaValue
                  value={umbrellaValueOf(v.stampId)}
                  entryTurn={null}
                  currency={null}
                />
              ) : (
                <RowValue
                  entry={v.entryIndex === index}
                  entryTurn={v.entryIndex !== index ? v.entryIndex + 1 : null}
                  amount={valueOf(v.key)}
                  reading={readingOf(v.key)}
                  currency={currencyOf(v.key)}
                  label={labelOf(row)}
                  // An empty unsettled price is an answer, not a value still missing (#3214).
                  optional={isUnsettledSlot(v)}
                  {...fieldProps(v.key)}
                />
              )}
              <TakeOutSpacer />
            </div>
          );
        })}
    </div>
  );
}

/** One field of a tile's own details: the shared value while it follows the run, the control once
 * it is the tile's own. */
function OwnField({
  label,
  own,
  sharedText,
  disabled,
  onOwn,
  children,
}: {
  label: string;
  own: boolean;
  sharedText: string;
  disabled: boolean;
  onOwn: (own: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        padding: "0.375rem 0.5rem",
        borderRadius: "0.375rem",
        border: `1px solid ${own ? "var(--color-accent)" : "var(--color-border)"}`,
        background: own ? "var(--color-accent-soft)" : "transparent",
      }}
    >
      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.375rem",
          fontSize: "0.8125rem",
          color: "var(--color-text-secondary)",
        }}
      >
        <input
          type="checkbox"
          checked={own}
          disabled={disabled}
          onChange={(e) => onOwn(e.target.checked)}
        />
        <strong>{label}</strong>
        <span style={{ color: "var(--color-text-muted)" }}>
          {own ? "— this tile's own" : `— as for all: ${sharedText}`}
        </span>
      </label>
      {own && <div style={{ marginTop: "0.375rem" }}>{children}</div>}
    </div>
  );
}

function ConditionSelect({
  id,
  conditions,
  value,
  onChange,
  disabled,
}: {
  id?: string;
  conditions: StampConditionData[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      style={INPUT_STYLE}
    >
      <option value="">— Select —</option>
      {conditions.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name} ({c.abbreviation})
        </option>
      ))}
    </select>
  );
}

function CertificateSelect({
  id,
  certificateStatuses,
  value,
  onChange,
  disabled,
}: {
  id?: string;
  certificateStatuses: CertificateStatusData[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      style={INPUT_STYLE}
    >
      <option value="">— None —</option>
      {certificateStatuses.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name} ({c.abbreviation})
        </option>
      ))}
    </select>
  );
}

function FormatSelect({
  id,
  formats,
  value,
  onChange,
  disabled,
}: {
  id?: string;
  formats: { id: string; name: string; abbreviation: string }[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      style={INPUT_STYLE}
    >
      <option value="">— Single —</option>
      {formats.map((f) => (
        <option key={f.id} value={f.id}>
          {f.name} ({f.abbreviation})
        </option>
      ))}
    </select>
  );
}

/** A location and the ref inside it — one answer, since a ref means nothing without its place. */
function LocationFields({
  name,
  locations,
  locationTree,
  value,
  onChange,
  disabled,
}: {
  name: string;
  locations: LocationData[];
  locationTree: ReturnType<typeof buildLocationTree>;
  value: { locationId: string; locationRef: string };
  onChange: (value: { locationId: string; locationRef: string }) => void;
  disabled: boolean;
}) {
  if (locations.length === 0) {
    return (
      <p style={MUTED}>
        No locations defined yet. Add some on the Locations screen to file
        copies away.
      </p>
    );
  }
  return (
    <div style={{ display: "flex", gap: "0.5rem", alignItems: "flex-start" }}>
      <div style={{ flex: 3, minWidth: 0 }}>
        <LocationTreeSelect
          locations={locations}
          locationTree={locationTree}
          name={name}
          selectedId={value.locationId}
          onSelectedIdChange={(locationId) =>
            onChange({
              locationId,
              locationRef: locationId ? value.locationRef : "",
            })
          }
          onlyAssignableSelectable
          disabled={disabled}
          noneOptionLabel="— None"
          buttonClassName={LOCATION_SELECT_BUTTON_CLASS}
        />
      </div>
      <TextInput
        placeholder="Ref, e.g. A234"
        value={value.locationRef}
        onChange={(e) => onChange({ ...value, locationRef: e.target.value })}
        disabled={disabled || !value.locationId}
        autoComplete="off"
        style={{ ...INPUT_STYLE, flex: 1, minWidth: 0 }}
      />
    </div>
  );
}

/** One stamp a tile can be given — drawn as the picker draws it, indented, folding and marked as an
 * umbrella the way the issues list's tree is (#1584), with what was read off the piece marked on it
 * (#740). A press gives the tile in hand this stamp; the caret only folds. */
function StampChoice({
  collectionId,
  node,
  scan,
  depth,
  offChecklist,
  fold,
  chosen,
  ai,
  takenBy,
  perforation,
  watermark,
  vendorMap,
  primaryVendorId,
  disabled,
  onChoose,
}: {
  collectionId: string;
  node: StampNodeData;
  /** The tile in hand, drawn beside Colnect's picture of this stamp (#3818). */
  scan: OwnPicture | null;
  depth: number;
  /** In *On the checklist* only as a variant of a stamp that is (#1584). */
  offChecklist: boolean;
  /** The row's caret, when something is drawn under it. */
  fold: { folded: boolean; onToggle: () => void } | null;
  chosen: boolean;
  /** How likely the AI's read of the tile in hand found this stamp (#3411), or null when it is not
   * on the read. */
  ai: AiLikelihood | null;
  /** The other tiles of the run already on this stamp — still pickable, since two tiles on one stamp
   * are allowed (#1523). */
  takenBy: string[];
  perforation: ReturnType<typeof perforationMatches>;
  watermark: ReturnType<typeof perforationMatches>;
  vendorMap: ReturnType<ReturnType<typeof useAreaVendorMaps>["vendorMapFor"]>;
  primaryVendorId: string | null;
  disabled: boolean;
  onChoose: () => void;
}) {
  // The caret sits beside the row's button rather than in it, so folding never picks the stamp.
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.25rem",
        marginLeft: `${depth * 1.25}rem`,
      }}
    >
      {/* The caret's cell runs the row's full height (#1589). */}
      {fold ? (
        <CaretCell expanded={!fold.folded} onToggle={fold.onToggle} />
      ) : (
        <span style={{ width: CARET_GLYPH_WIDTH, flexShrink: 0 }} />
      )}
      <button
        type="button"
        onClick={onChoose}
        disabled={disabled}
        aria-pressed={chosen}
        style={{
          flex: 1,
          minWidth: 0,
          textAlign: "left",
          padding: "0.35rem 0.5rem",
          borderRadius: "0.375rem",
          border: `1px solid ${chosen ? "var(--color-accent)" : "var(--color-border)"}`,
          background: chosen
            ? "var(--color-accent-soft)"
            : "var(--color-bg-elevated)",
          color: "var(--color-text-primary)",
          font: "inherit",
          fontSize: "0.8125rem",
          cursor: disabled ? "not-allowed" : "pointer",
        }}
      >
        <div
          style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem" }}
        >
          <PhotoThumb
            collectionId={collectionId}
            photos={node.photos}
            reserveWhenEmpty
          />
          <div style={{ flex: 1, minWidth: 0 }}>
            <span
              style={{
                display: "block",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              <StampTitle node={node} />
              {node.isUmbrella && (
                <span style={{ color: "var(--color-text-muted)" }}>
                  {" "}
                  — unknown variant
                </span>
              )}
              {chosen && (
                <span style={{ color: "var(--color-accent)" }}>
                  {" "}
                  — this tile
                </span>
              )}
            </span>
            {(offChecklist || takenBy.length > 0 || ai) && (
              <span
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "0.25rem",
                  marginTop: "0.2rem",
                }}
              >
                {ai && (
                  <span style={AI_ROW_WORD}>✦ {AI_LIKELIHOOD_TEXT[ai]}</span>
                )}
                {offChecklist && (
                  <span style={{ ...ROW_CHIP, fontSize: "0.6875rem" }}>
                    not on the checklist
                  </span>
                )}
                {takenBy.length > 0 && (
                  <span style={{ ...ROW_CHIP, fontSize: "0.6875rem" }}>
                    taken by {takenBy.join(", ")}
                  </span>
                )}
              </span>
            )}
            <StampDetailLine
              collectionId={collectionId}
              node={node}
              vendorMap={vendorMap}
              primaryVendorId={primaryVendorId}
              colnectPicture={{ own: scan, press: "row" }}
            />
            {(perforation !== "unknown" || watermark !== "unknown") && (
              <span
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "0.25rem",
                  marginTop: "0.2rem",
                }}
              >
                {perforation !== "unknown" && node.attributes.perforation && (
                  <MeasuredMark
                    match={perforation}
                    label={node.attributes.perforation}
                    what="perforation"
                  />
                )}
                {watermark !== "unknown" && node.attributes.watermark && (
                  <MeasuredMark
                    match={watermark}
                    label={node.attributes.watermark}
                    what="watermark"
                  />
                )}
              </span>
            )}
          </div>
        </div>
      </button>
    </div>
  );
}
