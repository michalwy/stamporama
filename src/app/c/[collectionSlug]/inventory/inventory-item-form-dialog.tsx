"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  DialogFormColumns,
  DIALOG_FORM_SPAN_COLUMNS,
  FORM_DIALOG_COLUMNS_WIDTH,
  LabelWithError,
} from "@/app/dialog-shell";
import type { StampConditionData } from "@/lib/conditions";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import { useQuery } from "@tanstack/react-query";
import {
  CERTIFICATE_VERDICTS,
  CERTIFICATE_VERDICT_LABELS,
  EMPTY_CERTIFICATE_DETAILS,
  MAX_CERTIFICATE_TEXT,
  type CopyCertificateDetails,
} from "@/lib/certificate-details";
import { useCollectionFormats, useItemStamps } from "./use-inventory-query";
import type { ItemListItem } from "@/lib/holdings/copy-list";
import { formatItemNo } from "@/lib/item-number";
import { DELIVERY_STATES, deliveryStateLabel } from "@/lib/delivery-state";
import { describeDisposal } from "@/lib/disposal";
import type { CollectionAreaData } from "@/lib/areas";
import {
  effectiveVendorsForArea,
  effectivePrimaryVendorId,
} from "@/app/c/[collectionSlug]/shared/area-helpers";
import type { LocationData } from "@/lib/locations";
import { StampSelect } from "./stamp-select";
import { CandidateStampsPicker, pickedSetLabel } from "./candidate-stamps-picker";
import { ItemStampsField, type ItemStampRow } from "./item-stamps-field";
import { issueLabel, orderedCatalogLabels, type PickedStamp } from "./stamp-picker-shared";
import type { ItemStampSummary } from "@/lib/holdings/copies";
import type { IssuePickerContext } from "./issue-stamp-picker-dialog";
import { LocationTreeSelect, buildLocationTree } from "@/app/location-tree-select";
import { defaultTreeSelectButtonClassName } from "@/app/tree-select";
import { PhotoEditor, type PhotoEditorValue, type PhotoRole } from "./photo-editor";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import { TagEntryField } from "@/app/c/[collectionSlug]/shared/tag-entry-field";
import { FaultEntryField } from "@/app/c/[collectionSlug]/shared/fault-entry-field";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  VALUE_MODIFIER_HINT,
  ValueModifierDisclosure,
} from "@/app/c/[collectionSlug]/shared/value-modifier-fields";
import { valueModifierDraftOf, type ValueModifierDraft } from "@/lib/value-modifier";
import { MultiSelectFilter } from "@/app/c/[collectionSlug]/shared/multi-select-filter";
import { usePlatforms } from "@/app/c/[collectionSlug]/shared/use-platforms";
import {
  readAddCopyDefaults,
  writeAddCopyDefaults,
  type AddCopyDefaults,
} from "@/app/c/[collectionSlug]/shared/add-copy-defaults";
import { Icon } from "@/app/icons";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import { SeedOriginNote } from "@/app/c/[collectionSlug]/shared/seed-origin-note";
import {
  DEFAULT_FRANKING,
  FRANKINGS,
  FRANKING_LABELS,
  VALUATION_METHODS,
  VALUATION_METHOD_LABELS,
  isPiece,
} from "@/lib/piece-valuation";
import { TextArea, TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { dispositionToggleColors } from "@/app/c/[collectionSlug]/shared/disposition-colors";
import { formControl, multiLineFormControl } from "@/app/control-style";

// The tree-select trigger defaults to a compact toolbar height (min-h-8). Inside this
// dialog it sits beside INPUT_STYLE inputs (~2.25rem, 0.5rem vertical padding), so bump
// its min-height and vertical padding to line the Storage row up.
const LOCATION_SELECT_BUTTON_CLASS = defaultTreeSelectButtonClassName
  .replace("min-h-8", "min-h-9")
  .replace("py-1", "py-2");

const SET_LINK: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  fontSize: "0.8125rem",
  color: "var(--color-action-primary)",
  cursor: "pointer",
};

const INPUT_STYLE: React.CSSProperties = {
  ...formControl,
  width: "100%",
  padding: "0.5rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
};

const SECTION_LABEL: React.CSSProperties = {
  display: "block",
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "var(--color-text-muted)",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  marginBottom: "0.5rem",
};

// The dialog is laid out as a wide, few-row grid (wider than tall): each row packs related
// fields side by side rather than stacking one per line. `alignItems: start` lets cells of
// unequal height (a wrapping chip group next to a single select) top-align cleanly.
const ROW: React.CSSProperties = {
  display: "grid",
  gap: "0.875rem",
  alignItems: "start",
};

/** Above this dialog's own panel (`zIndexBase + 1` = 101), so the *Never list on* menu is not
 *  painted behind it — `MultiSelectFilter`'s own note. */
const MENU_Z_INDEX = 200;

/** One of the dialog's two columns (#1931): its sections stacked, each whole. */
const FORM_COLUMN: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "1.25rem",
};

/** A uniform group heading for a field cell — a `<label>` when it targets a control, so all
 * rows share the same small-caps header regardless of field type. */
/** The value reduction's hover (#1560): the field is one word, and what it does is a sentence. */
const FAULT_REDUCTION_HINT =
  "How much this copy's faults take off its value, in percent. Every value of the copy — catalog and market, and every total built from them — is lowered by it. Leave empty for none.";

const FRANKING_HINT =
  "How the piece was posted. Rate-correct: franked for the postal rate. Philatelic, posted: overfranked, a set cover and the like, genuinely posted. Read only for a piece on a cover.";

function GroupLabel({
  htmlFor,
  children,
}: {
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return htmlFor ? (
    <label htmlFor={htmlFor} style={SECTION_LABEL}>
      {children}
    </label>
  ) : (
    <div style={SECTION_LABEL}>{children}</div>
  );
}

const DISPOSITIONS = [
  { key: "inCollection", label: "In collection" },
  { key: "forSale", label: "For sale" },
  { key: "forTrade", label: "For trade" },
] as const;

type DispositionKey = (typeof DISPOSITIONS)[number]["key"];

/** Physical delivery axis (ADR-0009 §5, #121), orthogonal to disposition — the shared
 * vocabulary in lifecycle order, with `delivered` spelled out because in this dialog it sits
 * next to the disposition toggles it is easily confused with. */
const DELIVERY_OPTIONS = DELIVERY_STATES.map((value) => ({
  value,
  label: value === "delivered" ? "Delivered (sorted / in collection)" : deliveryStateLabel(value),
}));

export interface InventoryItemFormDialogProps {
  mode: "add" | "edit";
  collectionId: string;
  areas: CollectionAreaData[];
  locations: LocationData[];
  conditions: StampConditionData[];
  certificateStatuses: CertificateStatusData[];
  item?: ItemListItem;
  /** The copy's certificate details (#3270) when the opener already has them (the copy page); read
   *  here otherwise. Add mode starts with none. */
  certificateDetails?: CopyCertificateDetails;
  /** Add mode: pre-select this stamp (opened from a stamp list row, #111). */
  initialStamp?: PickedStamp;
  initialStampId?: string;
  /** Add mode: constrain the stamp picker to this issue's stamps (opened from an issue
   * list row, #111). */
  scopeIssue?: IssuePickerContext;
  /** Add mode: seed the disposition toggles, overriding the last-used defaults. Used by the
   * quick-offer flow to start the copy as *For sale* so it's immediately listable (#241). */
  initialDisposition?: Record<DispositionKey, boolean>;
  /** Add mode: override the submit button label (e.g. "Save & continue to offer" in the
   * quick-offer flow, #241). Defaults to "Add copy". */
  addActionLabel?: string;
  /** Add mode: whether to remember this copy's condition/location/disposition as the last-used
   * add-copy defaults (#234). Defaults to true; the quick-offer flow (#241) turns it off so its
   * seeded *For sale* disposition doesn't leak into the regular Add copy default. */
  persistDefaults?: boolean;
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (formData: FormData) => void;
}

/** Add/edit an inventory item (physical copy). One logical save (ADR-0007, AGENTS.md
 * dialog rules): the stamp/variant picker, condition, certificate, disposition,
 * storage, and notes all submit together. Acquisition/cost live on the purchase model
 * (ADR-0009) and are captured there, not here. */
export function InventoryItemFormDialog({
  mode,
  collectionId,
  areas,
  locations,
  conditions,
  certificateStatuses,
  item,
  certificateDetails,
  initialStamp,
  initialStampId,
  scopeIssue,
  initialDisposition,
  addActionLabel,
  persistDefaults = true,
  isPending,
  error,
  onClose,
  onSubmit,
}: InventoryItemFormDialogProps) {
  // Formats are fetched here rather than threaded in: this dialog is opened from four screens,
  // and each would otherwise have to carry one more dictionary it makes no other use of.
  const { data: formats = [] } = useCollectionFormats(collectionId);
  // The certificate's details (#3270), read for an edit opened from a list — the copy page passes
  // them in. Until they arrive the four fields are not drawn, so a save made meanwhile leaves them
  // alone rather than clearing them.
  const certificateQuery = useQuery<CopyCertificateDetails>({
    queryKey: ["copyCertificate", item?.id],
    queryFn: async () => {
      const { getCopyCertificateAction } = await import("@/app/actions/items");
      return getCopyCertificateAction(collectionId, item!.id);
    },
    enabled: mode === "edit" && !!item && !certificateDetails,
    // Read fresh at every open: the fields are uncontrolled, so a cached answer drawn first would stay.
    staleTime: 0,
    gcTime: 0,
  });
  const certificate: CopyCertificateDetails | null =
    mode === "add" ? EMPTY_CERTIFICATE_DETAILS : (certificateDetails ?? certificateQuery.data ?? null);
  // The format chosen now (#2359): a format on cover or on piece makes the copy a piece, valued by
  // its method — so its franking and method are asked for as soon as one is picked.
  const [formatChoice, setFormatChoice] = useState(item?.formatId ?? "");
  // What the value modifier's fields hold (#2404), only so their folded line can name it — the fields
  // themselves stay uncontrolled, submitted with the form.
  const [modifierDraft, setModifierDraft] = useState<ValueModifierDraft>(() =>
    valueModifierDraftOf(item?.valueModifier ?? null)
  );
  // Last-used condition / location / disposition, remembered globally across every add-copy
  // entry point (#234). Add mode only; edit mode always reflects the item being edited. Computed
  // once at mount so the fields stay stable while the dialog is open.
  const [addDefaults] = useState<AddCopyDefaults | null>(() =>
    mode === "add" ? readAddCopyDefaults(collectionId, conditions, locations) : null
  );

  const [stampId, setStampId] = useState(item?.stampId ?? initialStampId ?? "");
  const [locationId, setLocationIdNow] = useState(item?.locationId ?? addDefaults?.locationId ?? "");
  // *last used* beside Location while it holds the remembered one (#3408) — add mode only.
  const [locationFromLast, setLocationFromLast] = useState(
    item?.locationId == null && !!addDefaults?.locationId
  );
  const setLocationId = (id: string) => {
    setLocationIdNow(id);
    setLocationFromLast(false);
  };
  // Auto-focus the in-location ref after a location is picked (#222): the Ref input is disabled
  // until a location is set, so focus after the re-render that enables it, driven by a flag the
  // select's change handler raises.
  const locationRefInputRef = useRef<HTMLInputElement>(null);
  const focusRefOnEnable = useRef(false);
  useEffect(() => {
    if (focusRefOnEnable.current && locationId) {
      focusRefOnEnable.current = false;
      locationRefInputRef.current?.focus();
    }
  }, [locationId]);
  // Cursor straight in the Ref field when the Add copy dialog opens (#534). Intake is bulk entry:
  // condition, location and disposition come back remembered (#234), so the in-location ref is the
  // one field that differs per copy and typing should start there. Add mode only — an edit is
  // opened to change some particular field, and edit mode remembers nothing to make Ref the likely
  // one. Mount-only, so nothing later pulls the cursor out from under the collector; a dialog
  // opened with no remembered location leaves the field disabled and the focus alone.
  useEffect(() => {
    if (mode !== "add") return;
    locationRefInputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [deliveryState, setDeliveryState] = useState(item?.deliveryState ?? "delivered");
  // Null for a copy still held, which is every copy in add mode.
  const disposalSummary = item ? describeDisposal(item) : null;
  const locationTree = useMemo(() => buildLocationTree(locations), [locations]);
  // Platforms this copy is deliberately never listed on (#506), fetched here for the same reason
  // the formats are: this dialog is opened from four screens. Add mode starts with none — a copy
  // being added is normally being added *to* sell, and the exception is one tick away.
  const { data: allPlatforms = [] } = usePlatforms(collectionId);
  const [excludedPlatformIds, setExcludedPlatformIds] = useState<string[]>(
    item?.excludedPlatformIds ?? []
  );
  // The switched-on platforms (#1955), and any switched off that this copy is already kept off.
  const platforms = useMemo(
    () =>
      allPlatforms.filter((p) => p.enabled || (item?.excludedPlatformIds ?? []).includes(p.id)),
    [allPlatforms, item?.excludedPlatformIds]
  );
  const [keepThisOne, setKeepThisOne] = useState(item?.keepThisOne ?? false);
  const [disposition, setDisposition] = useState<Record<DispositionKey, boolean>>(
    item
      ? { inCollection: item.inCollection, forSale: item.forSale, forTrade: item.forTrade }
      : (initialDisposition ??
          addDefaults?.disposition ?? { inCollection: true, forSale: false, forTrade: false })
  );

  // A stamp as a picker summary. Catalog numbers are stored raw (vendor id + number), so they are
  // prefix-formatted against **that stamp's own** area — the same labels a fresh pick produces
  // (#357). One builder, because the copy's leading stamp and every other stamp on the piece are the
  // same kind of summary and a second spelling would print two different labels for one stamp.
  const pickedFor = useCallback(
    (stamp: {
      stampId: string;
      catalogNumbers: { catalogVendorId: string; number: string }[];
      areaId: string | null;
      name: string | null;
      issueName: string | null;
      issueYear: number | null;
      unknownVariant: boolean;
    }): PickedStamp => ({
      stampId: stamp.stampId,
      // An area-less stamp keeps the bare numbers: there is no vendor context to prefix with.
      catalogLabels: orderedCatalogLabels(
        stamp.catalogNumbers,
        stamp.areaId
          ? new Map(effectiveVendorsForArea(areas, stamp.areaId).map((v) => [v.catalogVendorId, v]))
          : undefined,
        stamp.areaId ? effectivePrimaryVendorId(areas, stamp.areaId) : null
      ),
      name: stamp.name,
      secondary:
        stamp.issueName || stamp.issueYear ? issueLabel(stamp.issueName, stamp.issueYear) : null,
      unknownVariant: stamp.unknownVariant,
    }),
    [areas]
  );

  /** One stored entry as the editor's row. The entry's id is the row key: it is stable across a
   *  reorder, which is what keeps React from re-mounting a row the collector is typing in. */
  const rowFromEntry = useCallback(
    (entry: ItemStampSummary): ItemStampRow => ({
      key: entry.id,
      stampId: entry.stampId,
      quantity: entry.quantity,
      formatId: entry.formatId ?? "",
      picked: pickedFor({
        stampId: entry.stampId,
        catalogNumbers: entry.catalogNumbers,
        areaId: entry.areaId,
        name: entry.stampName,
        issueName: entry.issueName,
        issueYear: entry.issueYear,
        unknownVariant: entry.unknownVariant,
      }),
    }),
    [pickedFor]
  );

  // Add mode only: a caller may pre-select the stamp (adding a copy from a stamp list row, #111).
  // Edit mode has no single stamp to prefill — the stamps a copy carries are a list, and
  // `ItemStampsField` below is what draws them.
  const pickerInitial: PickedStamp | undefined = initialStamp;

  // The stamps this copy carries (#746, ADR-0044), in edit mode only: a copy is not *born* a
  // carrier, so the add dialog keeps its single Stamp field and a cover is made by editing the copy
  // that was recorded when the piece arrived.
  const { data: itemStamps } = useItemStamps(collectionId, item?.id ?? null, mode === "edit");
  const [stampRows, setStampRows] = useState<ItemStampRow[] | null>(null);
  // Seeded once per copy, not on every settle of the query: the collector may already have added a
  // stamp and reordered the list, and a refetch (a window focus, a sibling invalidation) must not
  // take that back. The ref is the copy the rows were seeded from.
  const seededFor = useRef<string | null>(null);
  useEffect(() => {
    if (!itemStamps || !item || seededFor.current === item.id) return;
    seededFor.current = item.id;
    setStampRows(
      itemStamps.entries.length > 0
        ? itemStamps.entries.map(rowFromEntry)
        : // A copy with no entry at all is not a state this app can produce any more (#744), but one
          // recorded by an older build could be: it is a copy whose stamps are *unknown* rather than
          // a copy of none. So the row is seeded from the copy's own pointer, which is the repair
          // `repointLeadingStampTx` makes on the same evidence — and saving writes the entry that
          // should have been there, rather than leaving the dialog with no stamp to submit.
          [
            {
              key: item.stampId,
              stampId: item.stampId,
              quantity: 1,
              formatId: "",
              picked: pickedFor({
                stampId: item.stampId,
                catalogNumbers: item.catalogNumbers,
                areaId: item.areaId,
                name: item.stampName,
                issueName: item.issueName,
                issueYear: item.issueYear,
                unknownVariant: item.unknownVariant,
              }),
            },
          ]
    );
  }, [itemStamps, item, rowFromEntry, pickedFor]);

  // Pending photo change-set (#112): staged uploads to add + removals/reorders/retitles of
  // already-committed photos. Held in a ref so the derive-on-change loop in PhotoEditor never
  // re-renders this dialog, then serialized into the form on Save (one logical action).
  const photoValueRef = useRef<PhotoEditorValue>({
    changeSet: { add: [], update: [], remove: [] },
    uploading: false,
  });
  const [photosUploading, setPhotosUploading] = useState(false);
  // A stamp picker popup stacks above this dialog; while one is up this dialog must stop dismissing
  // itself, or one Esc would close both (and the create dialogs the browser itself stacks on top).
  const [pickerOpen, setPickerOpen] = useState(false);
  // The *Never list on* menu keeps its own Escape and is not a layer (#361), so the same holds while
  // it is open: one Esc closes the menu, not the dialog under it.
  const [platformMenuOpen, setPlatformMenuOpen] = useState(false);

  // The stamps the copy **might be** (#1651, ADR-0065), in place of one stamp. Seeded from the copy's
  // own set in edit mode. `setTouched` records that the collector changed it here, which is what
  // makes the save send it — dropping a set is sending an empty list.
  const [candidateSet, setCandidateSet] = useState<PickedStamp[] | null>(() =>
    item && item.candidates.length > 1
      ? item.candidates.map((c) =>
          pickedFor({
            stampId: c.stampId,
            catalogNumbers: c.catalogNumbers,
            areaId: c.areaId,
            name: c.stampName,
            issueName: null,
            issueYear: null,
            unknownVariant: false,
          })
        )
      : null
  );
  const [setTouched, setSetTouched] = useState(false);
  const [pickingSet, setPickingSet] = useState(false);
  // Whether the copy, as the form now describes it, is a piece (#2359): several stamps on it, or a
  // format on cover or on piece. A piece has no condition (#2383), so the control goes, and comes
  // back the moment the copy is a loose stamp again — the save refusing it empty.
  const piece = isPiece(
    stampRows ? stampRows.reduce((n, row) => n + row.quantity, 0) : item?.multiStamp ? 2 : 1,
    formats.find((f) => f.id === formatChoice)?.pieceKind ?? null
  );
  /** A carrier of several stamps takes no set (decided with the collector, 2026-10-05). */
  const offersSet = !(stampRows && stampRows.length > 1);

  // Main type or unsettled (#2873): asked only of a loose copy filed under one umbrella that can also
  // be the main type. The umbrella's option is read fresh whenever the copy's stamp changes; a copy
  // re-filed under it starts as the main type, and one already there keeps what it said.
  const leadingStampId = candidateSet
    ? null
    : mode === "edit"
      ? stampRows
        ? stampRows.length === 1
          ? stampRows[0].stampId
          : null
        : (item?.stampId ?? null)
      : stampId || null;
  const [mainTypeOffered, setMainTypeOffered] = useState<string | null>(null);
  useEffect(() => {
    if (!leadingStampId) return;
    let cancelled = false;
    import("@/app/actions/stamps")
      .then((m) => m.getStampMainTypeOptionAction(collectionId, leadingStampId))
      .then((option) => {
        if (cancelled) return;
        setMainTypeOffered(option.isUmbrella && option.canBeMainType ? leadingStampId : null);
      });
    return () => { cancelled = true; };
  }, [collectionId, leadingStampId]);
  const [mainTypeChoice, setMainTypeChoice] = useState<{ stampId: string; asMainType: boolean } | null>(
    null
  );
  const asMainType =
    mainTypeChoice && mainTypeChoice.stampId === leadingStampId
      ? mainTypeChoice.asMainType
      : mode === "edit" && item && leadingStampId === item.stampId
        ? !item.unknownVariant
        : true;
  const showMainType = !piece && leadingStampId !== null && mainTypeOffered === leadingStampId;
  // Where a photo promoted from this dialog goes (#1878): the stamp chosen **here**, never the one the
  // copy had when the dialog opened. While a change of the copy's stamp is unsaved, the server still
  // has the old one, so a promotion is held and sent with the Save — which re-points the copy first
  // — and Cancel drops it, leaving untouched a stamp the copy never ends up on. With no change
  // pending it is carried out at once, as it always was.
  const leadingStamp = stampRows?.[0]?.picked;
  const stampChangePending =
    mode === "edit" &&
    !!item &&
    (setTouched || (!!leadingStamp && leadingStamp.stampId !== item.stampId));
  const leadingLabel = leadingStamp
    ? (leadingStamp.catalogLabels[0] ?? leadingStamp.name ?? "(unnamed stamp)")
    : "this copy's stamp";
  const promoteTarget = {
    // A set is filed under one stamp the server works out (ADR-0065), so it is named by the set.
    label:
      candidateSet && setTouched
        ? `the stamp of ${pickedSetLabel(candidateSet)}`
        : leadingLabel,
    onSave: stampChangePending,
  };
  const [heldPromotions, setHeldPromotions] = useState<
    ReadonlyMap<string, { role: PhotoRole; title: string | null }>
  >(new Map());
  const heldPromotionIds = useMemo(() => new Set(heldPromotions.keys()), [heldPromotions]);

  const [photoScaleInvalid, setPhotoScaleInvalid] = useState(false);
  const handlePhotoChange = useCallback((value: PhotoEditorValue) => {
    photoValueRef.current = value;
    setPhotosUploading(value.uploading);
    setPhotoScaleInvalid(!!value.invalidScale);
  }, []);

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    formData.set("photoChangeSet", JSON.stringify(photoValueRef.current.changeSet));
    if (heldPromotions.size > 0) {
      formData.set(
        "photoPromotions",
        JSON.stringify([...heldPromotions].map(([photoId, t]) => ({ photoId, ...t })))
      );
    }
    // Remember the choices for the next add-copy, shared across every entry point (#234).
    if (mode === "add" && persistDefaults) {
      writeAddCopyDefaults(collectionId, {
        conditionId: piece ? null : ((formData.get("conditionId") as string) ?? ""),
        locationId,
        disposition,
      });
    }
    onSubmit(formData);
  }

  // The internal copy number (#268) rides in the title rather than in a form field: it is
  // assigned automatically and never editable, so a disabled input would only take up space in a
  // dialog that is otherwise all editable fields. In add mode there is no number yet.
  const title =
    mode === "add"
      ? "Add copy"
      : `Edit copy ${item ? formatItemNo(item.itemNo) : ""}`.trim();
  const actionLabel = isPending
    ? mode === "add" ? "Adding…" : "Saving…"
    : photosUploading
      ? "Uploading photos…"
      : mode === "add" ? (addActionLabel ?? "Add copy") : "Save changes";
  // In edit mode the stamp comes from the entry list (or, while it loads, from the copy itself), so
  // the add-mode picker's own state says nothing about whether there is one.
  const haveStamp = mode === "edit" ? true : !!stampId || !!candidateSet;
  const actionDisabled = isPending || !haveStamp || photosUploading || photoScaleInvalid;

  return (
    <>
    <DialogShell title={title} onClose={onClose} maxWidth={FORM_DIALOG_COLUMNS_WIDTH} dismissable={!pickerOpen && !pickingSet && !platformMenuOpen}>
      <form
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        onSubmit={handleSubmit}
      >
        <DialogBody>
          <DialogFormColumns>
            {/* The stamp, or the stamps, across both columns (#1973): the picker is taller than a plain
                select, and a cover's list of stamps reads as a table.

                In **edit** mode it is the list of stamps the piece carries (#746): one row on an
                ordinary copy, several on a cover, in the collector's own order. Add mode keeps the
                single picker, because a copy is not born a carrier (ADR-0044). */}
            <div style={{ ...DIALOG_FORM_SPAN_COLUMNS, marginBottom: "1.25rem" }}>
              <GroupLabel>
                {stampRows && stampRows.length > 1
                  ? "Stamps on this piece"
                  : candidateSet
                    ? "Possible variants"
                    : "Stamp"}
              </GroupLabel>
              {candidateSet ? (
                // One of several stamps (#1651): named as the set, changed or dropped here.
                <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", fontSize: "0.875rem" }}>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    One of <strong>{pickedSetLabel(candidateSet)}</strong>
                  </span>
                  <button type="button" disabled={isPending} onClick={() => setPickingSet(true)} style={SET_LINK}>
                    Change…
                  </button>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => {
                      setCandidateSet(null);
                      setSetTouched(true);
                    }}
                    style={SET_LINK}
                  >
                    One stamp instead
                  </button>
                </div>
              ) : mode === "edit" ? (
                stampRows ? (
                  <ItemStampsField
                    collectionId={collectionId}
                    areas={areas}
                    formats={formats}
                    rows={stampRows}
                    onRowsChange={setStampRows}
                    disabled={isPending}
                    onPickerOpenChange={setPickerOpen}
                  />
                ) : (
                  // Until they arrive the field submits nothing for them, which the domain reads as
                  // *leave the entries alone* — so a save made in this moment still saves every
                  // other field and touches no stamp.
                  <p
                    style={{
                      margin: 0,
                      fontSize: "0.8125rem",
                      color: "var(--color-text-muted)",
                    }}
                  >
                    Loading the stamps on this copy…
                  </p>
                )
              ) : (
                <StampSelect
                  collectionId={collectionId}
                  areas={areas}
                  selectedStampId={stampId}
                  onSelectedStampIdChange={setStampId}
                  initial={pickerInitial}
                  scopeIssue={scopeIssue}
                  disabled={isPending}
                  onPickerOpenChange={setPickerOpen}
                />
              )}
              {!candidateSet && offersSet && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => setPickingSet(true)}
                  style={{ ...SET_LINK, marginTop: "0.375rem" }}
                >
                  Several possible variants…
                </button>
              )}
              {/* The set, when there is one or it was dropped here (#1651). Add mode files the copy
                  under its first candidate until the set re-points it, in the same save. */}
              {candidateSet && mode === "add" && (
                <input type="hidden" name="stampId" value={candidateSet[0].stampId} />
              )}
              {(candidateSet || setTouched) && (
                <input
                  type="hidden"
                  name="candidateStampIds"
                  value={JSON.stringify(candidateSet ? candidateSet.map((c) => c.stampId) : [])}
                />
              )}
              {/* In edit mode `StampSelect` is not there to carry these, and both are read by the
                  save: `stampId` is the copy's denormalised pointer — the first entry, which is what
                  re-points the copy and records a refinement when it names a stamp the piece was not
                  carrying — and `itemStamps` is the whole list. Absent while the list is still
                  loading, which is what leaves the entries alone. */}
              {mode === "edit" && stampRows && stampRows.length > 0 && (
                <>
                  <input type="hidden" name="stampId" value={stampRows[0].stampId} />
                  <input
                    type="hidden"
                    name="itemStamps"
                    value={JSON.stringify(
                      stampRows.map((row) => ({
                        stampId: row.stampId,
                        quantity: row.quantity,
                        formatId: row.formatId || null,
                      }))
                    )}
                  />
                </>
              )}
              {mode === "edit" && !stampRows && item && (
                <input type="hidden" name="stampId" value={item.stampId} />
              )}
              {showMainType && (
                <div style={{ marginTop: "0.5rem" }}>
                  <input type="hidden" name="asMainType" value={asMainType ? "true" : "false"} />
                  <Segmented
                    label="Filed as"
                    inline
                    value={asMainType ? "main" : "unsettled"}
                    onChange={(v) =>
                      setMainTypeChoice({ stampId: leadingStampId!, asMainType: v === "main" })
                    }
                    disabled={isPending}
                    options={[
                      {
                        value: "main",
                        label: "Main type",
                        title: "This copy is the main type itself, priced as the stamp's own number",
                      },
                      {
                        value: "unsettled",
                        label: "Unsettled",
                        title: "Which variant this copy is has not been settled yet",
                      },
                    ]}
                  />
                </div>
              )}
            </div>

            {/* What the copy is (#1931, #1973): how it is described, what is wrong with it, and the
                collector's own tags and notes on it. */}
            <div style={FORM_COLUMN}>
              {/* Condition · certificate · format — the three axes a copy is described by,
                  and the same three a catalog price is recorded against. Three across while the column
                  holds them at 9rem each; on a narrower window they wrap rather than squeeze. */}
              <div style={{ ...ROW, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 9rem), 1fr))" }}>
                {/* A piece has no condition (#2383): its state is its franking and its faults. */}
                {!piece && (
                  <div>
                    <GroupLabel htmlFor="copy-condition">Condition</GroupLabel>
                    <select
                      id="copy-condition"
                      name="conditionId"
                      defaultValue={item?.conditionId ?? addDefaults?.conditionId ?? ""}
                      disabled={isPending}
                      style={INPUT_STYLE}
                    >
                      <option value="">— Select —</option>
                      {conditions.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.abbreviation})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <GroupLabel htmlFor="copy-cert">Certificate</GroupLabel>
                  <select
                    id="copy-cert"
                    name="certificateStatusId"
                    defaultValue={item?.certificateStatusId ?? ""}
                    disabled={isPending}
                    style={INPUT_STYLE}
                  >
                    <option value="">— None —</option>
                    {certificateStatuses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.abbreviation})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <GroupLabel htmlFor="copy-format">Format</GroupLabel>
                  <select
                    id="copy-format"
                    name="formatId"
                    defaultValue={item?.formatId ?? ""}
                    onChange={(e) => setFormatChoice(e.target.value)}
                    disabled={isPending}
                    style={INPUT_STYLE}
                  >
                    {/* No "single" row exists in the dictionary — a copy with no format *is* the
                        single, exactly as no certificate means none. */}
                    <option value="">— Single —</option>
                    {formats.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.abbreviation})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* The certificate's details (#3270): who signed it, its number, its date and its verdict.
                  Drawn once known, all four together — the expert field stands for the set. */}
              {certificate && (
                <div
                  key={item?.id ?? "new"}
                  style={{ ...ROW, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 9rem), 1fr))" }}
                >
                  <div>
                    <GroupLabel htmlFor="copy-cert-expert">Expert</GroupLabel>
                    <TextInput
                      id="copy-cert-expert"
                      name="certificateExpert"
                      defaultValue={certificate.expert ?? ""}
                      maxLength={MAX_CERTIFICATE_TEXT}
                      disabled={isPending}
                      style={INPUT_STYLE}
                      {...NO_AUTOFILL}
                    />
                  </div>
                  <div>
                    <GroupLabel htmlFor="copy-cert-number">Certificate no.</GroupLabel>
                    <TextInput
                      id="copy-cert-number"
                      name="certificateNumber"
                      defaultValue={certificate.number ?? ""}
                      maxLength={MAX_CERTIFICATE_TEXT}
                      disabled={isPending}
                      style={INPUT_STYLE}
                      {...NO_AUTOFILL}
                    />
                  </div>
                  <div>
                    <GroupLabel htmlFor="copy-cert-date">Certificate date</GroupLabel>
                    <input
                      id="copy-cert-date"
                      type="date"
                      name="certificateDate"
                      defaultValue={certificate.date ?? ""}
                      disabled={isPending}
                      style={INPUT_STYLE}
                    />
                  </div>
                  <div>
                    <GroupLabel htmlFor="copy-cert-verdict">Verdict</GroupLabel>
                    <select
                      id="copy-cert-verdict"
                      name="certificateVerdict"
                      defaultValue={certificate.verdict ?? ""}
                      disabled={isPending}
                      style={INPUT_STYLE}
                    >
                      <option value="">— None —</option>
                      {CERTIFICATE_VERDICTS.map((v) => (
                        <option key={v} value={v}>
                          {CERTIFICATE_VERDICT_LABELS[v]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* How a piece is valued (#2359): its franking and its own method, asked only while the
                  copy is one — several stamps on it, or a format on cover or on piece. Absent
                  otherwise, which leaves both as they are. */}
              {piece && (
                <div style={{ ...ROW, gridTemplateColumns: "1fr 1fr" }}>
                  <div>
                    <Tooltip content={FRANKING_HINT} style={{ display: "flex", width: "fit-content" }}>
                      <GroupLabel htmlFor="copy-franking">Franking</GroupLabel>
                    </Tooltip>
                    <select
                      id="copy-franking"
                      name="franking"
                      defaultValue={item?.franking ?? DEFAULT_FRANKING}
                      disabled={isPending}
                      style={INPUT_STYLE}
                    >
                      {FRANKINGS.map((f) => (
                        <option key={f} value={f}>
                          {FRANKING_LABELS[f]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <GroupLabel htmlFor="copy-valuation-method">Valuation method</GroupLabel>
                    <select
                      id="copy-valuation-method"
                      name="valuationMethod"
                      defaultValue={item?.valuationMethod ?? ""}
                      disabled={isPending}
                      style={INPUT_STYLE}
                    >
                      <option value="">Same as its area</option>
                      {VALUATION_METHODS.map((m) => (
                        <option key={m} value={m}>
                          {VALUATION_METHOD_LABELS[m]}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* What is wrong with this piece (#1557), right under the condition it qualifies — chosen
                  from the collection's fault list, saved with the rest of the copy — and beside it how
                  much that takes off the copy's value (#1560), typed here rather than per fault. */}
              <div style={{ ...ROW, gridTemplateColumns: "1fr 8.5rem" }}>
                <div>
                  <GroupLabel htmlFor="copy-faults">Faults</GroupLabel>
                  <FaultEntryField
                    collectionId={collectionId}
                    inputId="copy-faults"
                    initialFaults={item?.faults ?? []}
                    disabled={isPending}
                  />
                </div>
                <div>
                  {/* The label is a block; the tooltip's default `inline-flex` wrapper would sit it on a
                      line box of its own and drop it, and the field under it, below Faults (#1752). */}
                  <Tooltip content={FAULT_REDUCTION_HINT} style={{ display: "flex", width: "fit-content" }}>
                    <GroupLabel htmlFor="copy-fault-reduction">Value reduction</GroupLabel>
                  </Tooltip>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                    <NumericInput
                      kind="number"
                      inputMode="numeric"
                      id="copy-fault-reduction"
                      name="faultReductionPercent"
                      placeholder="None"
                      defaultValue={item?.faultReductionPercent ?? ""}
                      disabled={isPending}
                      {...NO_AUTOFILL}
                      style={{ ...INPUT_STYLE, textAlign: "right" }}
                    />
                    <span style={{ color: "var(--color-text-muted)" }}>%</span>
                  </div>
                </div>
              </div>

              {/* A catalogue exception on this piece (#2357): its catalog value × (1 + %) + amount,
                  before the faults' reduction above, with a note saying why. Folded to one line next to
                  the faults (#2404) — most copies never take one — and open on a copy that has one. */}
              <ValueModifierDisclosure
                draft={modifierDraft}
                currency={null}
                defaultOpen={item?.valueModifier != null}
              >
                <div style={{ ...ROW, gridTemplateColumns: "6.5rem 7.5rem 1fr" }}>
                  <div>
                    <Tooltip content={VALUE_MODIFIER_HINT} style={{ display: "flex", width: "fit-content" }}>
                      <GroupLabel htmlFor="copy-value-modifier-percent">Value modifier</GroupLabel>
                    </Tooltip>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                      <NumericInput
                        kind="number"
                        inputMode="text"
                        id="copy-value-modifier-percent"
                        name="valueModifierPercent"
                        placeholder="None"
                        defaultValue={item?.valueModifier?.percent ?? ""}
                        onChange={(e) => setModifierDraft((d) => ({ ...d, percent: e.target.value }))}
                        disabled={isPending}
                        {...NO_AUTOFILL}
                        style={{ ...INPUT_STYLE, textAlign: "right" }}
                      />
                      <span style={{ color: "var(--color-text-muted)" }}>%</span>
                    </div>
                  </div>
                  <div>
                    <GroupLabel htmlFor="copy-value-modifier-amount">Amount</GroupLabel>
                    <NumericInput
                      kind="amount"
                      inputMode="text"
                      id="copy-value-modifier-amount"
                      name="valueModifierAmount"
                      placeholder="None"
                      defaultValue={item?.valueModifier?.amount ?? ""}
                      onChange={(e) => setModifierDraft((d) => ({ ...d, amount: e.target.value }))}
                      disabled={isPending}
                      {...NO_AUTOFILL}
                      style={{ ...INPUT_STYLE, textAlign: "right" }}
                    />
                  </div>
                  <div>
                    <GroupLabel htmlFor="copy-value-modifier-note">Modifier note</GroupLabel>
                    <TextInput
                      id="copy-value-modifier-note"
                      name="valueModifierNote"
                      placeholder="e.g. Stempel Danzig +200 %"
                      defaultValue={item?.valueModifier?.note ?? ""}
                      onChange={(e) => setModifierDraft((d) => ({ ...d, note: e.target.value }))}
                      disabled={isPending}
                      {...NO_AUTOFILL}
                      style={INPUT_STYLE}
                    />
                  </div>
                </div>
              </ValueModifierDisclosure>

              {/* The collector's own labels on this copy (#1192), saved with the rest of it. The
                  copy's own: nothing comes from the stamp it is linked to. */}
              <div>
                <GroupLabel htmlFor="copy-tags">Tags</GroupLabel>
                <TagEntryField
                  collectionId={collectionId}
                  name="copyTags"
                  inputId="copy-tags"
                  initialTags={item?.tags ?? []}
                  disabled={isPending}
                />
              </div>

              {/* Notes, under the tags (#1973). */}
              <div>
                <GroupLabel htmlFor="copy-notes">Notes</GroupLabel>
                <TextArea
                  id="copy-notes"
                  name="notes"
                  rows={2}
                  placeholder="Per-copy detail (e.g. postmark type)"
                  defaultValue={item?.notes ?? ""}
                  disabled={isPending}
                  style={{ ...INPUT_STYLE, ...multiLineFormControl, resize: "vertical" }}
                />
              </div>
            </div>

            {/* What is done with it: where it is filed, how it arrived, what it is for, where it is
                never listed, and its photos. */}
            <div style={FORM_COLUMN}>
              {/* Storage (#56) — the column's full width so the location tree-select breathes; the
                  in-location ref sits beside it. */}
              <div>
                <GroupLabel>Storage</GroupLabel>
                {locations.length === 0 ? (
                  <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
                    No locations defined yet. Add some on the Locations screen to file copies away.
                  </p>
                ) : (
                  <div style={{ display: "flex", gap: "0.75rem" }}>
                    <div style={{ flex: 3 }}>
                      <LabelWithError htmlFor="copy-location-button">
                        Location
                        <SeedOriginNote origin={locationFromLast ? "last-used" : null} />
                      </LabelWithError>
                      <LocationTreeSelect
                        locations={locations}
                        locationTree={locationTree}
                        name="locationId"
                        selectedId={locationId}
                        onSelectedIdChange={(id) => {
                          // Selecting a concrete location moves focus to the Ref field (#222);
                          // clearing to "None" leaves focus alone.
                          if (id) focusRefOnEnable.current = true;
                          setLocationId(id);
                        }}
                        onlyAssignableSelectable
                        disabled={isPending}
                        noneOptionLabel="— None"
                        // Taller trigger so it matches the sibling text/select inputs
                        // in this dialog (INPUT_STYLE), not the compact toolbar default.
                        buttonClassName={LOCATION_SELECT_BUTTON_CLASS}
                      />
                    </div>
                    <div style={{ flex: 1 }}>
                      <LabelWithError htmlFor="copy-location-ref">Ref</LabelWithError>
                      <TextInput
                        ref={locationRefInputRef}
                        id="copy-location-ref"
                        name="locationRef"
                        placeholder="e.g. A234"
                        defaultValue={item?.locationRef ?? ""}
                        disabled={isPending || !locationId}
                        {...NO_AUTOFILL}
                        style={INPUT_STYLE}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Delivery status (ADR-0009 §5, #121): physical arrival/sort state of the copy. Its own
                  section above the disposition rather than beside it: in the dialog's ~30rem column the
                  joined toggle would not fit half of it. */}
              <div>
                <GroupLabel htmlFor="copy-delivery">Delivery</GroupLabel>
                <select
                  id="copy-delivery"
                  name="deliveryState"
                  value={deliveryState}
                  onChange={(e) => setDeliveryState(e.target.value)}
                  disabled={isPending}
                  style={INPUT_STYLE}
                >
                  {DELIVERY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                {/* Disposal (#394/#395) sits *beside* the delivery state, never instead of it:
                    the two axes are independent — how the copy arrived, and that it has since
                    gone — and both stay legible. Read-only here, because marking and reversing a
                    disposal is its own action with its own guards, not a field on this form. */}
                {disposalSummary && (
                  <p
                    style={{
                      margin: "0.375rem 0 0",
                      fontSize: "0.8125rem",
                      color: "var(--color-error)",
                    }}
                  >
                    <Icon name="disposed" size="sm" /> {disposalSummary}
                  </p>
                )}
              </div>

              <DispositionField
                disposition={disposition}
                onToggle={(key) =>
                  setDisposition((d) => ({ ...d, [key]: !d[key] }))
                }
                disabled={isPending}
              />
              {/* *Keep this one* (#3127; ADR-0087 §9): a marker on a held copy, so on the edit
                  form only — and offered for a copy in the collection, or to clear one set. */}
              {item && (disposition.inCollection || keepThisOne) && (
                <div>
                  <input type="hidden" name="keepThisOneField" value="1" />
                  <input type="hidden" name="keepThisOne" value={keepThisOne ? "true" : "false"} />
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.5rem",
                      fontSize: "0.875rem",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={keepThisOne}
                      disabled={isPending}
                      onChange={(e) => setKeepThisOne(e.target.checked)}
                    />
                    Keep this one
                  </label>
                  <div style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                    Your collecting goals never propose replacing this copy and never list it
                    under To certify.
                  </div>
                </div>
              )}

              {/* Platforms this copy is never listed on (#506). The whole set is edited
                  here, unlike the list's row and bulk entries, which turn one platform on or off —
                  this is the only surface that asks the question without a platform already in
                  scope. Absent until the collection has a platform to name. */}
              {platforms.length > 0 && (
                <div>
                  <GroupLabel>Never list on</GroupLabel>
                  <PlatformExclusionField
                    platforms={platforms}
                    excluded={excludedPlatformIds}
                    onChange={setExcludedPlatformIds}
                    disabled={isPending}
                    onOpenChange={setPlatformMenuOpen}
                  />
                </div>
              )}

              {/* Photos (#112) — front/back slots + reorderable titled extras. Eager
                  staged uploads; the pending change-set applies on Save with the copy fields.
                  In edit mode each committed photo can be promoted to this copy's stamp (#137):
                  an independent duplicated stamp photo; the copy's own photo is untouched. Held
                  for the Save while the copy's stamp change is unsaved (#1878).
                  Offered on every copy regardless of physical format — only the *automatic*
                  seeding is restricted to singles (#346). */}
              <PhotoEditor
                collectionId={collectionId}
                initialPhotos={item?.photos ?? []}
                disabled={isPending}
                recordScale
                onChange={handlePhotoChange}
                onPromotePhoto={
                  mode === "edit"
                    ? async (photoId, target) => {
                        if (stampChangePending) {
                          setHeldPromotions((held) => new Map(held).set(photoId, target));
                          return { ok: true };
                        }
                        const { promoteCopyPhotoAction } = await import(
                          "@/app/actions/stamps"
                        );
                        const result = await promoteCopyPhotoAction(
                          collectionId,
                          photoId,
                          target.role,
                          target.title
                        );
                        return result.status === "success"
                          ? { ok: true }
                          : {
                              ok: false,
                              error:
                                result.status === "error"
                                  ? result.message
                                  : undefined,
                            };
                      }
                    : undefined
                }
                promoteTarget={mode === "edit" ? promoteTarget : undefined}
                heldPromotions={heldPromotionIds}
                onDropPromotion={(photoId) =>
                  setHeldPromotions((held) => {
                    const next = new Map(held);
                    next.delete(photoId);
                    return next;
                  })
                }
              />
            </div>
          </DialogFormColumns>
        </DialogBody>
        <DialogActions
          actionLabel={actionLabel}
          onCancel={onClose}
          disabled={actionDisabled}
          cancelDisabled={isPending}
          error={error}
        />
      </form>
    </DialogShell>
    {pickingSet && (
      <CandidateStampsPicker
        collectionId={collectionId}
        areas={areas}
        initial={
          candidateSet ??
          (mode === "edit" && stampRows && stampRows.length === 1 ? [stampRows[0].picked] : [])
        }
        onDone={(stamps) => {
          setCandidateSet(stamps);
          setSetTouched(true);
          setPickingSet(false);
        }}
        onClose={() => setPickingSet(false)}
      />
    )}
    </>
  );
}

/**
 * The platforms this copy is deliberately never listed on (#506) — a multi-select (#1973), the shared
 * `MultiSelectFilter`, because a row of chips wrapped onto a second line as platforms were added. Its
 * closed state names the platforms picked, in the collection's platform order, rather than counting
 * them: there are a handful, and the names are the answer. One hidden field carries the whole set
 * comma-separated, so an empty one **clears** it: this form owns the answer, unlike the row and bulk
 * toggles which change a single platform.
 *
 * Ticking one says nothing about the copy itself — it is for sale exactly as before, just not there.
 */
function PlatformExclusionField({
  platforms,
  excluded,
  onChange,
  disabled,
  onOpenChange,
}: {
  platforms: { id: string; name: string }[];
  excluded: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const picked = platforms.filter((p) => excluded.includes(p.id));
  return (
    <div>
      <MultiSelectFilter
        options={platforms.map((p) => ({ id: p.id, label: p.name }))}
        selected={excluded}
        onChange={onChange}
        allLabel="— None —"
        triggerLabel={
          picked.length > 0 ? `Never on ${picked.map((p) => p.name).join(", ")}` : undefined
        }
        itemNoun="platforms"
        ariaLabel="Platforms this copy is never listed on"
        disabled={disabled}
        fullWidth
        zIndex={MENU_Z_INDEX}
        onOpenChange={onOpenChange}
      />
      <p style={{ margin: "0.375rem 0 0", fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
        Keeps this copy out of the &quot;not offered on…&quot; worklist for the platforms picked. It
        stays for sale everywhere else.
      </p>
      <input type="hidden" name="excludedPlatformIds" value={excluded.join(",")} />
    </div>
  );
}

/** Disposition as a joined segmented multi-toggle (a copy can hold any combination). Reads as
 * one control the same height as the sibling selects — cleaner than free-floating pills that
 * wrap. Hidden inputs carry each flag's "true"/"false" so the action reads booleans. */
function DispositionField({
  disposition,
  onToggle,
  disabled,
}: {
  disposition: Record<DispositionKey, boolean>;
  onToggle: (key: DispositionKey) => void;
  disabled: boolean;
}) {
  return (
    <div>
      <GroupLabel>Disposition</GroupLabel>
      <div
        role="group"
        aria-label="Disposition"
        style={{
          display: "inline-flex",
          border: "1px solid var(--color-border-strong)",
          borderRadius: "0.375rem",
          overflow: "hidden",
        }}
      >
        {DISPOSITIONS.map(({ key, label }, i) => {
          const active = disposition[key];
          // The chosen ones take their disposition's colour (#1646); the joined box keeps its own
          // edges, so only the text and the fill are borrowed.
          const { color, background } = dispositionToggleColors(key, active);
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onToggle(key)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.35rem",
                padding: "0.5rem 0.85rem",
                border: "none",
                borderLeft: i === 0 ? undefined : "1px solid var(--color-border-strong)",
                background,
                color,
                fontSize: "0.8125rem",
                fontWeight: active ? 600 : 500,
                cursor: disabled ? "not-allowed" : "pointer",
                whiteSpace: "nowrap",
                transition: "background 0.1s ease, color 0.1s ease",
              }}
            >
              <span aria-hidden="true" style={{ fontSize: "0.7rem" }}>
                <Icon name={active ? "check" : "add"} size="sm" />
              </span>
              {label}
            </button>
          );
        })}
      </div>
      {DISPOSITIONS.map(({ key }) => (
        <input key={key} type="hidden" name={key} value={disposition[key] ? "true" : "false"} />
      ))}
    </div>
  );
}
