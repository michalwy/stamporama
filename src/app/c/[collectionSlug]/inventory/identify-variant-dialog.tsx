"use client";

import { LoadFailed } from "@/app/c/[collectionSlug]/shared/load-failed";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  DialogShell,
  DialogBody,
  DialogActions,
  DialogFormColumns,
  DIALOG_FORM_SPAN_COLUMNS,
  FORM_DIALOG_COLUMNS_WIDTH,
  LabelWithError,
} from "@/app/dialog-shell";
import type { ItemListItem } from "@/lib/holdings/copy-list";
import { buildTree, type TreeNode } from "@/app/tree-picker-utils";
import { useIssueMembers, useItemVariantHistory } from "./use-inventory-query";
import { VariantHistoryList } from "./variant-history-list";
import { VariantPickList, splitCatalogNumbers, type VariantPickItem } from "./variant-pick-list";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { CatalogNumberChip } from "@/app/c/[collectionSlug]/shared/catalog-number-chip";
import { STAMP_PRIMARY_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { PhotoStrip } from "./photo-thumb";
import { Icon } from "@/app/icons";
import {
  ReferenceCompareDialog,
  copyPictures,
} from "@/app/c/[collectionSlug]/shared/reference-compare-dialog";
import { TextArea } from "@/app/c/[collectionSlug]/shared/text-input";
import type { CollectionAreaData } from "@/lib/areas";
import { CandidateStampsPicker, pickedSetLabel } from "./candidate-stamps-picker";
import type { PickedStamp } from "./stamp-picker-shared";
import { formControl, multiLineFormControl } from "@/app/control-style";

/** Edge of each picture in the dialog (#1003). Two of them side by side fill the left column's
 * width (#1931), which is as large as a front and a back can be drawn there without the strip
 * scrolling sideways. */
const PICTURE_SIZE = "14rem";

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
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "var(--color-text-muted)",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  marginBottom: "0.5rem",
};

type VariantItem = VariantPickItem & { parentId: string | null };

export interface IdentifyVariantDialogProps {
  collectionId: string;
  /** For *Several possible variants…* (#1651), whose picker browses the area tree. */
  areas: CollectionAreaData[];
  item: ItemListItem;
  isPending: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: (formData: FormData) => void;
}

/** First-class "Identify variant" flow (#100, ADR-0007 §6). Lists only the descendant
 * variants of the copy's current base stamp, so an unknown-variant copy can be resolved to
 * a more specific variant — never re-pointed elsewhere. Shows the copy's refinement history
 * for context. One logical save: the picked variant + optional reason submit together.
 *
 * The copy's own front and back are shown above the picker (#1003): a variant is told apart by
 * looking, and this is the one place a copy already in the collection is re-identified. They are
 * the copy's attached photos through the shared `PhotoStrip` — never a scan tile, since a photo
 * uploaded straight onto the copy (#112) never came off a card. */
export function IdentifyVariantDialog({
  collectionId,
  areas,
  item,
  isPending,
  error,
  onClose,
  onSubmit,
}: IdentifyVariantDialogProps) {
  const [selectedId, setSelectedId] = useState("");
  /** Whether the reference comparison is open over this dialog (#1005). */
  const [comparing, setComparing] = useState(false);
  /** The copy's candidate set, when it has one (#1651): the first thing offered, since settling it
   *  is choosing among exactly these. */
  const candidates = useMemo(() => item.candidates.map(candidatePick), [item.candidates]);
  /** A set picked with *Several possible variants…* or *Narrow…*, saved in place of one stamp. */
  const [pendingSet, setPendingSet] = useState<PickedStamp[] | null>(null);
  const [pickingSet, setPickingSet] = useState(false);

  const { data: members = [], isLoading: membersLoading, isError: membersFailed, refetch: refetchMembers } = useIssueMembers(
    collectionId,
    item.issueId ?? ""
  );
  const { data: history, isLoading: historyLoading, refetch: refetchHistory } = useItemVariantHistory(
    collectionId,
    item.id,
    true
  );

  // The subtree of variants beneath the copy's current stamp — the only valid targets.
  const descendantTree = useMemo(() => {
    const items: VariantItem[] = members.map((m) => ({
      id: m.stampId,
      parentId: m.parentId,
      name: m.name ?? "",
      subtypeName: m.subtype && !m.subtype.isDefault ? m.subtype.name : null,
      catalogNumbers: m.catalogNumbers,
    }));
    const tree = buildTree(items);
    const base = findNode(tree, item.stampId);
    return base ? base.children : [];
  }, [members, item.stampId]);

  const hasVariants = descendantTree.length > 0;

  // Catalogue numbers drawn with their prefixes, the main catalogue's first (#2973).
  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);
  const vendorMap = vendorMapFor(item.areaId, item.issueId);
  const primaryVendorId = item.areaId ? (primaryVendorByArea.get(item.areaId) ?? null) : null;
  const filedAs = splitCatalogNumbers(item.catalogNumbers, primaryVendorId).main;

  // An umbrella that can also be the main type (#2873) offers that as an answer too: the copy stays
  // filed where it is and stops being an unknown variant. Read fresh, as the copy row carries no flag.
  const [mainTypeOffered, setMainTypeOffered] = useState(false);
  useEffect(() => {
    if (!item.unknownVariant || item.candidates.length > 1) return;
    let cancelled = false;
    import("@/app/actions/stamps")
      .then((m) => m.getStampMainTypeOptionAction(collectionId, item.stampId))
      .then((option) => {
        if (!cancelled) setMainTypeOffered(option.isUmbrella && option.canBeMainType);
      });
    return () => { cancelled = true; };
  }, [collectionId, item.stampId, item.unknownVariant, item.candidates.length]);
  const hasCandidates = candidates.length > 1;
  const pictures = item.photos.filter((p) => p.role === "front" || p.role === "back");

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSubmit(new FormData(e.currentTarget));
  }

  const actionLabel = isPending
    ? "Saving…"
    : pendingSet
      ? "Save possible variants"
      : "Identify variant";
  /** The copy's front and back laid beside the references of its stamp and everything under it
   * (#1004/#1005) — only with a picture to compare and a tree to read the references from. */
  const canCompare = pictures.length > 0 && item.issueId != null;

  return (
    <>
    <DialogShell title="Identify variant" onClose={onClose} minHeight="26rem" maxWidth={FORM_DIALOG_COLUMNS_WIDTH}>
      <form
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        onSubmit={handleSubmit}
      >
        <DialogBody>
          <DialogFormColumns>
            <p style={{ ...DIALOG_FORM_SPAN_COLUMNS, fontSize: "0.875rem", color: "var(--color-text-secondary)", marginTop: 0, marginBottom: "1rem" }}>
              Pick the specific variant this copy actually is. The copy is re-pointed and the
              change is recorded in its refinement history.
            </p>

            {/* The copy on the left (#1931); on the right, what it is identified as and why. */}
            <div>
              {/* The copy's picture — front and back */}
              <div style={{ marginBottom: "1.25rem" }}>
                <div style={SECTION_LABEL}>Picture</div>
                {pictures.length === 0 ? (
                  <p style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)", margin: 0 }}>
                    This copy has no front or back photo. Use <strong>Edit</strong> to add one.
                  </p>
                ) : (
                  <PhotoStrip collectionId={collectionId} photos={pictures} size={PICTURE_SIZE} />
                )}
              </div>
            </div>

            <div>
              {/* The stamps it might be (#1651): settling is choosing one of them, so they come first. */}
              {hasCandidates && !pendingSet && (
                <div style={{ marginBottom: "1.25rem" }}>
                  <div style={SECTION_LABEL}>It is one of</div>
                  <div role="radiogroup" style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    {candidates.map((c) => (
                      <label key={c.stampId} style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
                        <input
                          type="radio"
                          name="candidate"
                          checked={selectedId === c.stampId}
                          onChange={() => setSelectedId(c.stampId)}
                          disabled={isPending}
                        />
                        {[c.catalogLabels[0], c.name].filter(Boolean).join(" · ") || "(unnamed stamp)"}
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* A set picked in the popup, saved instead of one stamp (#1651). */}
              {pendingSet && (
                <div style={{ marginBottom: "1.25rem" }}>
                  <div style={SECTION_LABEL}>Possible variants</div>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
                    <span style={{ flex: 1 }}>{pickedSetLabel(pendingSet)}</span>
                    <button type="button" onClick={() => setPendingSet(null)} style={LINK_BUTTON}>
                      <Icon name="clear" size="sm" /> Discard
                    </button>
                  </div>
                  <input type="hidden" name="candidateStampIds" value={JSON.stringify(pendingSet.map((s) => s.stampId))} />
                </div>
              )}

              {/* Variant picker — descendants of the current stamp only */}
              {!pendingSet && (
              <div style={{ marginBottom: "1.25rem" }}>
                <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "0.5rem" }}>
                  <div style={SECTION_LABEL}>{hasCandidates ? "" : "Variant"}</div>
                  {canCompare && !hasCandidates && (
                    <button
                      type="button"
                      onClick={() => setComparing(true)}
                      style={{
                        background: "none",
                        border: "none",
                        padding: 0,
                        fontSize: "0.8125rem",
                        color: "var(--color-action-primary)",
                        cursor: "pointer",
                      }}
                    >
                      {/* Opens on the variant picked, when one is, so the doubt about a row is one
                          press from its references. */}
                      <Icon name="compare" size="sm" /> Compare with references…
                    </button>
                  )}
                </div>
                {hasCandidates ? null : item.issueId == null ? (
                  <p style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
                    This copy&apos;s stamp is not part of an issue, so its variants can&apos;t be
                    listed here. Use <strong>Edit</strong> to re-point it.
                  </p>
                ) : membersLoading ? (
                  <p style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
                    Loading variants…
                  </p>
                ) : membersFailed && !hasVariants ? (
                  <LoadFailed onRetry={() => void refetchMembers()} style={{ fontSize: "0.8125rem" }}>
                    The variants could not be loaded.
                  </LoadFailed>
                ) : !hasVariants ? (
                  <p style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
                    This stamp has no variants to resolve to.
                  </p>
                ) : (
                  <>
                    {/* What the variants are variants of (#2973). */}
                    <p style={{ display: "flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap", fontSize: "0.8125rem", color: "var(--color-text-muted)", margin: "0 0 0.5rem" }}>
                      Now filed as
                      {filedAs && (
                        <CatalogNumberChip
                          number={filedAs.number}
                          vendor={vendorMap.get(filedAs.catalogVendorId)}
                          style={STAMP_PRIMARY_CHIP}
                        />
                      )}
                      <span style={{ color: "var(--color-text-secondary)", fontWeight: 600 }}>
                        {item.unknownVariant ? "· variant not known" : item.stampName ? `· ${item.stampName}` : ""}
                      </span>
                    </p>
                    <VariantPickList
                      nodes={descendantTree}
                      mainType={
                        mainTypeOffered
                          ? { id: item.stampId, name: item.stampName ?? "", subtypeName: null, catalogNumbers: item.catalogNumbers }
                          : null
                      }
                      selectedId={selectedId}
                      onSelect={setSelectedId}
                      disabled={isPending}
                      vendorMap={vendorMap}
                      primaryVendorId={primaryVendorId}
                    />
                  </>
                )}
                <input type="hidden" name="stampId" value={selectedId} />
                {/* The stamp cannot be told, but it can be narrowed to a few (#1651). */}
                <button
                  type="button"
                  onClick={() => setPickingSet(true)}
                  disabled={isPending}
                  style={SEVERAL_BOX}
                >
                  <span aria-hidden style={{ color: "var(--color-action-primary)", fontWeight: 700 }}>⋯</span>
                  <span>
                    <span style={{ display: "block", fontSize: "0.8125rem", fontWeight: 600, color: "var(--color-action-primary)" }}>
                      {hasCandidates ? "Narrow the possible variants…" : "Can't tell? Mark several as possible…"}
                    </span>
                    <span style={{ display: "block", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                      {hasCandidates
                        ? "Take off the ones it cannot be, to settle later."
                        : "Keeps the copy as one of a few variants, to settle later."}
                    </span>
                  </span>
                </button>
              </div>
              )}

              {/* Optional reason */}
              <div style={{ marginBottom: "1.25rem" }}>
                <LabelWithError htmlFor="identify-note">
                  Reason{" "}
                  <span style={{ fontSize: "0.75rem", fontWeight: 400, color: "var(--color-text-muted)" }}>optional</span>
                </LabelWithError>
                <TextArea
                  id="identify-note"
                  name="variantChangeNote"
                  rows={2}
                  placeholder="e.g. watermark confirmed under UV"
                  disabled={isPending}
                  style={{ ...INPUT_STYLE, ...multiLineFormControl, resize: "vertical" }}
                />
              </div>

              {/* Refinement history */}
              <div>
                <div style={SECTION_LABEL}>Refinement history</div>
                <VariantHistoryList entries={history} isLoading={historyLoading} onRetry={() => void refetchHistory()} />
              </div>
            </div>
          </DialogFormColumns>
        </DialogBody>
        <DialogActions
          actionLabel={actionLabel}
          onCancel={onClose}
          disabled={isPending || (!selectedId && !pendingSet)}
          error={error}
        />
      </form>
    </DialogShell>
    {pickingSet && (
      <CandidateStampsPicker
        collectionId={collectionId}
        areas={areas}
        initial={candidates}
        aside={
          pictures.length > 0 ? (
            <PhotoStrip collectionId={collectionId} photos={pictures} size="10rem" />
          ) : undefined
        }
        onDone={(stamps) => {
          setPendingSet(stamps);
          setSelectedId("");
          setPickingSet(false);
        }}
        onClose={() => setPickingSet(false)}
      />
    )}
    {comparing && item.issueId && (
      <ReferenceCompareDialog
        collectionId={collectionId}
        pictures={copyPictures(pictures)}
        subjects={[{ stampId: item.stampId, issueId: item.issueId }]}
        initialStampId={selectedId || item.stampId}
        onClose={() => setComparing(false)}
      />
    )}
    </>
  );
}

/** *Several possible variants…* as a dashed box under the list (#2973), so it reads as the third
 *  answer — "none of these for sure" — rather than a stray link. */
const SEVERAL_BOX: React.CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: "0.625rem",
  width: "100%",
  marginTop: "0.5rem",
  padding: "0.5rem 0.75rem",
  textAlign: "left",
  background: "none",
  border: "1px dashed var(--color-border-strong)",
  borderRadius: "0.5rem",
  cursor: "pointer",
};

const LINK_BUTTON: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  fontSize: "0.8125rem",
  color: "var(--color-action-primary)",
  cursor: "pointer",
};

/** A candidate of the copy, as the picker and this dialog name it. The numbers are raw, as the
 *  variant tree beside them names its stamps. */
function candidatePick(c: ItemListItem["candidates"][number]): PickedStamp {
  return {
    stampId: c.stampId,
    catalogLabels: c.catalogNumbers.map((n) => n.number),
    name: c.stampName,
    secondary: null,
    unknownVariant: false,
  };
}

function findNode(
  tree: TreeNode<VariantItem>[],
  id: string
): TreeNode<VariantItem> | null {
  for (const node of tree) {
    if (node.id === id) return node;
    const found = findNode(node.children, id);
    if (found) return found;
  }
  return null;
}
