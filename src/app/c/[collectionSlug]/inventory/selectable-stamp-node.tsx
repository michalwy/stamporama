"use client";

import type { ColnectPicture } from "@/app/c/[collectionSlug]/shared/colnect-chip";
import { useState } from "react";
import type { StampNodeData } from "@/lib/shell/issue-reads";
import {
  StampTitle,
  StampDetailLine,
  type VendorMap,
  type StampTreeNodeData,
} from "@/app/c/[collectionSlug]/shared/issue-view";
import { CREATE_LINK_STYLE } from "@/app/c/[collectionSlug]/shared/chip-styles";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import {
  ChecklistChips,
  type ChecklistChipData,
} from "@/app/c/[collectionSlug]/shared/checklist-chip";
import { PhotoThumb } from "./photo-thumb";
import { Icon } from "@/app/icons";
import { CaretCell, CARET_GLYPH_WIDTH } from "@/app/c/[collectionSlug]/shared/cell-target";

/** The row's press picks the stamp, so a press on the picture half of its *Colnect* button does (#3818). */
const PICKED_BY_THE_ROW: ColnectPicture = { press: "row" };

/** A selectable stamp/variant row in a rich picker tree (catalog chips, dates, prices, and
 * the "— unknown variant" marker on a node that still has variant children). Shared by the
 * area→issue→stamp Browse popup (#104) and the issue-scoped stamp picker for adding a copy
 * from the issue list (#111). Clicking the row selects it; the caret toggles children.
 *
 * `onNewVariant` / `onNewVariantRange` are optional: the Browse popup passes them to expose the
 * inline "+ variant" and "+ range" creates (#105); the selection-only issue picker omits both. */
export function SelectableStampNode({
  treeNode,
  depth,
  collectionId,
  vendorMap,
  primaryVendorId,
  isLast,
  onPick,
  onEdit,
  onNewVariant,
  onNewVariantRange,
  narrowed,
  contextIds,
  marked,
  onCompare,
  checklistChips,
}: {
  treeNode: StampTreeNodeData;
  depth: number;
  collectionId: string;
  vendorMap: VendorMap;
  primaryVendorId: string | null;
  isLast: boolean;
  onPick: (node: StampNodeData, unknownVariant: boolean) => void;
  /** Open this stamp's own edit dialog over the picker (#2790) — a mistake spotted while picking is
   *  fixed where it was seen. A button of its own: the row's press picks, and edit never does. */
  onEdit?: (node: StampNodeData) => void;
  onNewVariant?: (parentStampId: string) => void;
  /** Adds a whole lettered run under this stamp in one save (#722) — the same addition as
   *  `onNewVariant`, for the case where the catalogue splits the stamp into `240a`…`240f`. Offered
   *  wherever the single create is, so a collector who is already off the beaten path in a picker
   *  does not have to leave it for the Issues list to type six suffixes. */
  onNewVariantRange?: (parentStampId: string) => void;
  /**
   * Stamps the **caller has already taken** (#607), marked on their own rows with a chip saying so.
   *
   * A picker normally closes on the pick, so *what have I already chosen* cannot arise; the tile
   * shortlist's does not, because listing *watermark A or B* is two picks and reopening the tree per
   * stamp is the cost that made the shortlist expensive in the first place. A chooser that stays
   * open has to answer that question on the rows, or the collector is left comparing the tree
   * against a list somewhere else on screen and pressing the same stamp twice to be sure.
   *
   * The row stays **pickable** while marked: pressing it again is what the caller says it is (for the
   * shortlist, a no-op upsert), and a row that went dead would read as *this stamp is not allowed*
   * rather than *this one is already in*.
   */
  marked?: { stampIds: ReadonlySet<string>; label: string; hint: string };
  /** True when the active filter narrowed this tree (#631) — the stamps it did not match are
   *  already gone, so everything left is a match or the numbering one hangs under, and a node
   *  with children starts open rather than collapsed. */
  narrowed?: boolean;
  /** Stamps a narrowing kept only as context for a matching descendant — the checklist filter
   *  (#531) or the search (#631). Dimmed: they are the numbering the match hangs under, not part
   *  of what was asked for. One faded state, not two. */
  contextIds?: Set<string>;
  /** Open the reference comparison on this stamp (#1005) — offered only where a piece is being
   *  identified, since there is nothing to compare a reference *with* anywhere else. */
  onCompare?: (node: StampNodeData) => void;
  /** The issue's checklists in its order, coloured, when it has more than one (#1519, #1585) — the
   *  row names the ones its stamp is on, as the Issues list's row does. */
  checklistChips?: ChecklistChipData[] | null;
}) {
  const { node, children } = treeNode;
  const hasChildren = children.length > 0;
  const [userCollapsed, setUserCollapsed] = useState(true);
  // A narrowed tree forces every node open (so the matches are visible) regardless of the user's
  // toggle; when the filter clears, the node falls back to the user's own collapsed state.
  const collapsed = userCollapsed && !narrowed;
  const [hovered, setHovered] = useState(false);
  // Dim a node a narrowing kept only as the numbering a match hangs under (#531/#631).
  const dimmed = !!contextIds?.has(treeNode.node.stampId);
  // A node is selectable as the "unknown variant" when at least one of its children acts as a
  // variant (ADR-0010 §3) — not when its children are all distinct entries (errors, overprints…).
  // At **any** depth (#239/#401): `3 → 3A → 3Aa` puts the same question on `3A` as on `3`, and the
  // tree is arbitrarily deep by design (#54).
  const isUnknownVariant = children.some((c) => c.node.actsAsVariant);
  const indent = `${depth * 1.25}rem`;
  /** Already on the caller's list. Said **twice on purpose**: a tint on the whole row, which is what
   * is legible while scanning a tree of forty, and a chip beside the title, which is what says *what*
   * it is already on. The hover hint takes the same news, since a marked row is the one a collector
   * stops on to check they have not pressed it twice. */
  const isMarked = !!marked?.stampIds.has(node.stampId);

  return (
    <>
      <Tooltip
        content={isMarked ? marked!.hint : "Select this stamp"}
        align="start"
        style={{ display: "block" }}
      >
        <div
          role="button"
          tabIndex={0}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
          onClick={() => onPick(node, isUnknownVariant)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onPick(node, isUnknownVariant);
            }
          }}
          style={{
            padding: `0.4rem 1rem 0.55rem calc(0.5rem + ${indent})`,
            fontSize: "0.8125rem",
            background: hovered
              ? "var(--color-bg-row-hover)"
              : isMarked
                ? "var(--color-accent-soft)"
                : undefined,
            transition: "background 0.1s ease, opacity 0.1s ease",
            borderBottom: isLast ? undefined : "1px solid var(--color-border)",
            cursor: "pointer",
            // De-emphasize a stamp kept only as context for a matching descendant (#631).
            opacity: dimmed ? 0.45 : 1,
          }}
        >
          <div style={{ display: "flex", alignItems: "flex-start", gap: "0.5rem" }}>
            {/* Expand/collapse toggle sits first, before the photo. */}
            {/* In a full-height cell (#1589), which keeps its click from picking the row. */}
            {hasChildren ? (
              <CaretCell
                expanded={!collapsed}
                onToggle={() => setUserCollapsed(!collapsed)}
                bleed={{ top: "0.4rem", bottom: "0.55rem", left: "0.5rem", right: "0.25rem" }}
              />
            ) : (
              <span style={{ width: CARET_GLYPH_WIDTH, flexShrink: 0 }} />
            )}

            {/* Catalog-level photo (#137) as a left column, matching the inventory list. Reserved
                even when empty for alignment. Stop click propagation so opening a thumbnail's
                lightbox doesn't also select the row. */}
            <div onClick={(e) => e.stopPropagation()}>
              <PhotoThumb collectionId={collectionId} photos={node.photos} reserveWhenEmpty />
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                {/* The title and, right after it, the checklists this stamp is on (#1519, #1585),
                    the Issues list's row layout. */}
                <span
                  style={{
                    flex: 1,
                    minWidth: 0,
                    display: "flex",
                    alignItems: "center",
                    gap: "0.5rem",
                  }}
                >
                  <span
                    style={{
                      minWidth: 0,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    <StampTitle node={node} />
                    {isUnknownVariant && (
                      <span style={{ color: "var(--color-text-muted)" }}> — unknown variant</span>
                    )}
                  </span>
                  {checklistChips && (
                    <ChecklistChips
                      checklists={checklistChips.filter((c) => node.checklistIds.includes(c.id))}
                    />
                  )}
                </span>

                {/* Already taken (#607). A filled accent chip, the app's own *this is in* mark, so it
                    reads the same over a row the filter has dimmed as over a plain one — and it
                    names the list rather than only showing a tick, since a bare ✓ on a catalogue row
                    would read as *held* or *complete*, which the badges beside it already mean. */}
                {isMarked && (
                  <span
                    style={{
                      flexShrink: 0,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "0.2rem",
                      fontSize: "0.6875rem",
                      fontWeight: 600,
                      padding: "0.05rem 0.4rem",
                      borderRadius: "0.25rem",
                      background: "var(--color-accent)",
                      color: "#fff",
                      whiteSpace: "nowrap",
                    }}
                  >
                    <Icon name="check" size="xs" /> {marked!.label}
                  </span>
                )}

                {/* A child hangs under a node at **any** depth (#401): the tree is `Issue → X → Xa →
                    Xay → XayI` by design (#54), so `3a` takes `3a1` exactly as `3` takes `3a`. The
                    issue list's own "Add child stamp" has always allowed this — only the picker
                    stopped at the first level. */}
                {/* Before the creates: correcting the stamp in front of you comes before adding
                    to it (#2790). */}
                {onEdit && (
                  <Tooltip content="Edit this stamp" style={{ flexShrink: 0 }}>
                    <button
                      type="button"
                      aria-label="Edit this stamp"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEdit(node);
                      }}
                      onKeyDown={(e) => e.stopPropagation()}
                      style={{ ...CREATE_LINK_STYLE, padding: "0.15rem 0.45rem" }}
                    >
                      <Icon name="edit" size="xs" /> edit
                    </button>
                  </Tooltip>
                )}

                {onNewVariant && (
                  <Tooltip content="Add a variant under this stamp" style={{ flexShrink: 0 }}>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNewVariant(node.stampId);
                      }}
                      style={{ ...CREATE_LINK_STYLE, padding: "0.15rem 0.45rem" }}
                    >
                      + variant
                    </button>
                  </Tooltip>
                )}

                {/* Right beside its one-at-a-time sibling, as on the Issues list' row menu (#722):
                    the same addition, for the case where the catalogue splits this stamp into a
                    lettered run. */}
                {onNewVariantRange && (
                  <Tooltip
                    content="Add a run of variants under this stamp"
                    style={{ flexShrink: 0 }}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNewVariantRange(node.stampId);
                      }}
                      style={{ ...CREATE_LINK_STYLE, padding: "0.15rem 0.45rem" }}
                    >
                      + range
                    </button>
                  </Tooltip>
                )}

                {/* The piece beside this stamp's references and its variants' (#1005). On the row
                    rather than only on the shortlist, because most pieces are identified straight
                    from this tree and the doubt arises while reading it. A button of its own, never
                    the row's press: the row identifies. */}
                {onCompare && (
                  <Tooltip
                    content="Compare the piece with this stamp's reference photos and those of every stamp under it — forgeries included"
                    style={{ flexShrink: 0 }}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCompare(node);
                      }}
                      style={{ ...CREATE_LINK_STYLE, padding: "0.15rem 0.45rem" }}
                    >
                      <Icon name="compare" size="xs" /> compare
                    </button>
                  </Tooltip>
                )}
              </div>

              <StampDetailLine
                collectionId={collectionId}
                node={node}
                vendorMap={vendorMap}
                primaryVendorId={primaryVendorId}
                colnectPicture={PICKED_BY_THE_ROW}
              />
            </div>
          </div>
        </div>
      </Tooltip>
      {!collapsed &&
        children.map((child, i) => (
          <SelectableStampNode
            key={child.node.stampId}
            treeNode={child}
            depth={depth + 1}
            collectionId={collectionId}
            vendorMap={vendorMap}
            primaryVendorId={primaryVendorId}
            isLast={isLast && i === children.length - 1}
            onPick={onPick}
            onEdit={onEdit}
            onNewVariant={onNewVariant}
            onNewVariantRange={onNewVariantRange}
            narrowed={narrowed}
            contextIds={contextIds}
            marked={marked}
            onCompare={onCompare}
            checklistChips={checklistChips}
          />
        ))}
    </>
  );
}
