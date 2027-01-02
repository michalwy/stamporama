"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { IssueListItem } from "@/lib/issues";
import type { StampListItem } from "@/lib/stamps";
import type { StampRelatives } from "@/lib/shell/stamp-reads";
import { moveInOrder } from "@/lib/issue-member-order";
import { DetailCard, EmptyNote, DETAIL_BUTTON } from "@/app/c/[collectionSlug]/shared/detail-page";
import { StampIdentity } from "@/app/c/[collectionSlug]/shared/stamp-identity";
import { stampPicture } from "@/app/c/[collectionSlug]/shared/colnect-photo-panel";
import { CopyCountBadge } from "@/app/c/[collectionSlug]/shared/copy-count-badge";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { RowQuickActions, pickRowActions } from "@/app/c/[collectionSlug]/shared/row-quick-actions";
import { ROW_OPEN_STYLE, useRowOpen } from "@/app/c/[collectionSlug]/shared/row-open";
import { StampFormDialog } from "@/app/c/[collectionSlug]/shared/stamp-form-dialog";
import { useInvalidateStampsAndIssues } from "@/app/c/[collectionSlug]/shared/use-invalidate-stamps-and-issues";
import { AddVariantRangeDialog } from "@/app/c/[collectionSlug]/shared/add-variant-range-dialog";
import { AddVariantTreeDialog } from "@/app/c/[collectionSlug]/shared/add-variant-tree-dialog";
import { DeleteStampDialog } from "@/app/c/[collectionSlug]/shared/delete-stamp-dialog";
import { ReorderModeButton } from "@/app/c/[collectionSlug]/shared/stamp-tree-reorder";
import {
  DragGrip,
  InsertionLine,
  dragStyle,
  showLineAt,
  useReorderList,
} from "@/app/c/[collectionSlug]/shared/reorder-list";
import type { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { Icon } from "@/app/icons";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { useUmbrellaPricesQuestion, withUmbrellaAnswer } from "@/app/c/[collectionSlug]/shared/umbrella-prices-question";

// The variant tree, managed from the stamp's own screen (#630).
//
// #518 left this card as navigation — parent above, children below, a link each way — because *a
// detail page reads; it does not become a second editor*. That rule is about a record's **fields**:
// a second form over one stamp's name and dates is a second place to keep honest. A variant tree is
// not a field of anything. It is the relationship *between* stamps, it has no other home on this
// screen, and working one out (`309 → 309A → 309AP → 309APa`) means adding four stamps one under
// the next — which until now meant leaving for the Issues list, finding the row again, and
// expanding back to where you were. So the card gains the tree's own operations and **not one
// field of its own**: every write here goes through the very dialog the Issues list opens (#54),
// so there is still exactly one editor per record.
//
// Everything a tree operation touches is scoped to an **issue** — `IssueMember.sortOrder` is
// per-issue (#549), and a new stamp is filed under one — so the card settles on the stamp's *first*
// issue membership, `toStampListItem`'s own rule and the one the edit dialog already picks
// checklists by. It **names** that issue in the header rather than assuming it, so a stamp on two
// issues says which one is about to change; a stamp on none keeps the read-only card it had.

/** An issue named the way every other surface names it: year first, then name. */
function issueLabel(issue: IssueListItem): string {
  return [issue.year, issue.name].filter(Boolean).join(", ") || "(unnamed issue)";
}

export function StampVariantsCard({
  collectionId,
  collectionSlug,
  stamp,
  relatives,
  treeIssue,
  maps,
}: {
  collectionId: string;
  collectionSlug: string;
  stamp: StampListItem;
  relatives: StampRelatives;
  /** The issue named by {@link StampRelatives.treeIssueId}, enriched as its list row so the add
   *  dialog offers the same checklists and range prompt it does on the Issues list. */
  treeIssue: IssueListItem | null;
  maps: ReturnType<typeof useAreaVendorMaps>;
}) {
  const router = useRouter();
  const { invalidateStampsAndIssues } = useInvalidateStampsAndIssues();
  const [isPending, startTransition] = useTransition();
  const askUmbrella = useUmbrellaPricesQuestion();
  const [error, setError] = useState<string | undefined>();
  const [dialog, setDialog] = useState<
    | { kind: "none" }
    | { kind: "add" }
    | { kind: "add-range" }
    | { kind: "add-tree" }
    | { kind: "edit"; child: StampListItem }
    | { kind: "delete"; child: StampListItem }
  >({ kind: "none" });

  const [reordering, setReordering] = useState(false);
  // The server's answer, and the order on screen. Kept apart so a rejected save can put the rows
  // back — a row that snapped into place and then out again reads as a drag that failed silently —
  // and so a fresh load *replaces* the optimistic copy rather than being shadowed by it. Adjusted
  // during render against the array's identity, the documented "state from props" pattern that
  // `useStampTreeReorder` follows for the issue tree; an effect would draw the stale order first.
  const [serverChildren, setServerChildren] = useState(relatives.children);
  const [children, setChildren] = useState(relatives.children);
  if (serverChildren !== relatives.children) {
    setServerChildren(relatives.children);
    setChildren(relatives.children);
  }

  const canWrite = !!treeIssue;

  // Variants flagged *on Colnect as its parent item* (#3053) — what the header's toggle reads. Any
  // flagged one turns it into the way back: the server flags only the children that act as variants,
  // so "every child" would never hold beside a plate flaw or a forgery.
  const allColnectAsParent = children.some((c) => c.colnectAsParent);
  const setColnectAsParent = (value: boolean) => {
    setError(undefined);
    startTransition(async () => {
      const { setVariantsColnectAsParentAction } = await import("@/app/actions/stamps");
      const result = await setVariantsColnectAsParentAction(collectionId, stamp.id, value);
      if (result.status === "error") {
        setError(result.message);
        return;
      }
      afterWrite();
    });
  };
  const canReorder = relatives.childrenOrderable;

  function closeDialog() {
    setDialog({ kind: "none" });
    setError(undefined);
  }

  /**
   * A write landed. The page is a server component, so the tree comes back through a refresh — and
   * the Stamps list's cached pages go stale in the same breath, because `buildStampListWhere` puts
   * no `parentId` restriction on that list: a variant is an ordinary row there, and the collector
   * who edits one here goes back to the Stamps list next. A row still reading the way it read before the
   * edit is the one thing this must not leave behind — the identity-band Edit's own rule (#751),
   * which this card was missing (#914).
   *
   * Both write paths go through here rather than each calling `router.refresh()` for itself. That
   * is the whole of the defect being fixed: the dialogs and the reorder refreshed separately, and
   * only one of them was ever taught the second half.
   */
  function afterWrite() {
    router.refresh();
    void invalidateStampsAndIssues(collectionId);
  }

  function onSaved() {
    closeDialog();
    afterWrite();
  }

  const move = (from: number, to: number) => {
    if (!treeIssue) return;
    const previous = children;
    const next = moveInOrder(previous, from, to);
    setChildren(next);
    setError(undefined);
    startTransition(async () => {
      const { reorderIssueStampsAction } = await import("@/app/actions/issues");
      const result = await reorderIssueStampsAction(
        collectionId,
        treeIssue.id,
        next.map((c) => c.id)
      );
      if (result.status === "error") {
        setChildren(previous);
        setError(result.message);
        return;
      }
      afterWrite();
    });
  };
  const drag = useReorderList(reordering && canReorder && !isPending, move, { handleOnly: true });

  // Resolved through the tree issue, so a per-issue prefix override (#377) labels the catalog-number
  // inputs with the prefix the numbers will actually carry — the Issues list' own resolution.
  const areaVendors = [
    ...maps
      .vendorMapFor(treeIssue?.collectionAreaId ?? stamp.areaId, treeIssue?.id ?? null)
      .values(),
  ];

  const empty = !relatives.parent && children.length === 0 && !canWrite;

  return (
    <>
      <DetailCard
        title="Variants"
        count={children.length || null}
        empty={empty}
        actions={
          canWrite ? (
            <>
              {canReorder && (
                <ReorderModeButton
                  active={reordering}
                  onToggle={() => {
                    setReordering((on) => !on);
                    setError(undefined);
                  }}
                  disabled={isPending}
                />
              )}
              {!reordering && (
                <>
                  <button
                    type="button"
                    onClick={() => setDialog({ kind: "add" })}
                    disabled={isPending}
                    style={DETAIL_BUTTON}
                  >
                    <Icon name="add" size="sm" />
                    Add variant
                  </button>
                  {/* A whole lettered run at once (#722) — the same card, because it is the same
                      operation typed once instead of six times. */}
                  <button
                    type="button"
                    onClick={() => setDialog({ kind: "add-range" })}
                    disabled={isPending}
                    style={DETAIL_BUTTON}
                  >
                    <Icon name="range" size="sm" />
                    Add range
                  </button>
                  {/* Colnect has no item for these variants, only this stamp (#3053): flag them all at
                      once, or take the flag off them all. */}
                  {children.length > 0 && (
                    <Tooltip
                      content={
                        allColnectAsParent
                          ? "Variants here are listed on Colnect under this stamp's item. Take the flag off them all, so each needs its own Colnect item-ID again."
                          : "Colnect has only this stamp, not its variants: list, read and price every variant here under this stamp's Colnect item while it has no item-ID of its own."
                      }
                    >
                      <button
                        type="button"
                        onClick={() => setColnectAsParent(!allColnectAsParent)}
                        disabled={isPending}
                        style={DETAIL_BUTTON}
                      >
                        {allColnectAsParent ? "Colnect: own items" : "Colnect: as this item"}
                      </button>
                    </Tooltip>
                  )}
                  {/* The whole tree, several levels at once, as indented text (#1447). */}
                  <button
                    type="button"
                    onClick={() => setDialog({ kind: "add-tree" })}
                    disabled={isPending}
                    style={DETAIL_BUTTON}
                  >
                    <Icon name="variantTree" size="sm" />
                    Enter tree
                  </button>
                </>
              )}
            </>
          ) : undefined
        }
      >
        {/* Where this stamp sits among the variants beside it, and — because every operation below
            is filed under one issue — which issue that is. Both are one muted line: a stamp on one
            issue (the ordinary case) has nothing to choose, and a control there would be a question
            asked on every stamp to be answered on almost none. */}
        {(relatives.position || treeIssue) && (
          <div
            style={{
              marginBottom: "0.625rem",
              fontSize: "0.75rem",
              color: "var(--color-text-muted)",
            }}
          >
            {[
              relatives.position
                ? `Variant ${relatives.position.index} of ${relatives.position.total}`
                : null,
              treeIssue ? `Filed under ${issueLabel(treeIssue)}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        )}

        {error && (
          <div
            role="alert"
            style={{ marginBottom: "0.5rem", fontSize: "0.8125rem", color: "var(--color-error)" }}
          >
            {error}
          </div>
        )}

        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          {relatives.parent && (
            <RelativeRow
              role="Base stamp"
              stamp={relatives.parent}
              collectionId={collectionId}
              collectionSlug={collectionSlug}
              maps={maps}
            />
          )}
          <div {...(drag?.containerProps ?? {})}>
            {children.map((child, i) => (
              <div key={child.id}>
                {showLineAt(drag, i) && <InsertionLine inset={relatives.parent ? 16 : 0} />}
                <RelativeRow
                  role="Variant"
                  stamp={child}
                  collectionId={collectionId}
                  collectionSlug={collectionSlug}
                  maps={maps}
                  indented={!!relatives.parent}
                  showCopies
                  onEdit={canWrite ? () => setDialog({ kind: "edit", child }) : undefined}
                  onDelete={canWrite ? () => setDialog({ kind: "delete", child }) : undefined}
                  drag={
                    drag
                      ? {
                          item: drag.itemProps(i),
                          handle: drag.handleProps(i),
                          style: dragStyle(drag, i),
                        }
                      : null
                  }
                  reordering={reordering && canReorder}
                />
              </div>
            ))}
            {showLineAt(drag, children.length) && (
              <InsertionLine inset={relatives.parent ? 16 : 0} />
            )}
          </div>
          {children.length === 0 && (
            <EmptyNote>
              {relatives.parent
                ? "No variants under this stamp yet."
                : "No variants yet — add one to start the tree."}
            </EmptyNote>
          )}
          {/* Said only where it is the reason a control is missing: a tree whose variants sit on
              some other issue (or on none) cannot be reordered here, because the server takes a
              whole sibling group of one issue and would be handed a partial one. */}
          {canWrite && children.length > 1 && !canReorder && (
            <div style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
              Reordering is done on the issue these variants belong to — not all of them are on{" "}
              {treeIssue ? issueLabel(treeIssue) : "this issue"}.
            </div>
          )}
        </div>
      </DetailCard>

      {dialog.kind === "add" && treeIssue && (
        <StampFormDialog
          mode="add"
          collectionId={collectionId}
          issues={[treeIssue]}
          areaVendors={areaVendors}
          prefilledIssueId={treeIssue.id}
          prefilledParentStampId={stamp.id}
          // A variant is dated from the stamp it hangs under, not from the issue (#360).
          prefilledParentIssuedYear={stamp.issuedYear}
          // And numbered off it (`309` → `309A`), so the inputs open on this stamp's numbers for
          // the collector to suffix — the Issues list' own prefill (#386).
          defaultCatalogNumbers={stamp.catalogNumbers}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onSubmit={(issueId, fd) =>
            startTransition(async () => {
              const { addStampToIssueAction } = await import("@/app/actions/issues");
              const result = await askUmbrella((answer) =>
                addStampToIssueAction(collectionId, issueId, withUmbrellaAnswer(fd, answer))
              );
              if (result.status === "success") onSaved();
              else if (result.status === "error") setError(result.message);
            })
          }
        />
      )}

      {dialog.kind === "add-range" && treeIssue && (
        <AddVariantRangeDialog
          collectionId={collectionId}
          issueId={treeIssue.id}
          issueName={issueLabel(treeIssue)}
          areaId={treeIssue.collectionAreaId}
          parent={{
            stampId: stamp.id,
            name: stamp.name,
            catalogNumbers: stamp.catalogNumbers,
          }}
          vendors={areaVendors}
          primaryVendorId={maps.primaryVendorByArea.get(treeIssue.collectionAreaId) ?? null}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onSubmit={(fd) =>
            startTransition(async () => {
              const { addVariantRangeAction } = await import("@/app/actions/issues");
              const result = await askUmbrella((answer) =>
                addVariantRangeAction(collectionId, treeIssue.id, stamp.id, withUmbrellaAnswer(fd, answer))
              );
              if (result.status === "success") onSaved();
              else if (result.status === "error") setError(result.message);
            })
          }
        />
      )}

      {dialog.kind === "add-tree" && treeIssue && (
        <AddVariantTreeDialog
          collectionId={collectionId}
          issueId={treeIssue.id}
          issueName={issueLabel(treeIssue)}
          areaId={treeIssue.collectionAreaId}
          parent={{
            stampId: stamp.id,
            name: stamp.name,
            catalogNumbers: stamp.catalogNumbers,
          }}
          vendors={areaVendors}
          primaryVendorId={maps.primaryVendorByArea.get(treeIssue.collectionAreaId) ?? null}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onSubmit={(input) =>
            startTransition(async () => {
              const { addVariantTreeAction } = await import("@/app/actions/issues");
              const result = await askUmbrella((answer) =>
                addVariantTreeAction(collectionId, treeIssue.id, stamp.id, { ...input, umbrellaPrices: answer })
              );
              if (result.status === "success") onSaved();
              else if (result.status === "error") setError(result.message);
            })
          }
        />
      )}

      {dialog.kind === "edit" && (
        <StampFormDialog
          mode="edit"
          stampId={dialog.child.id}
          collectionId={collectionId}
          stamp={{
            name: dialog.child.name,
            issuedDay: dialog.child.issuedDay,
            issuedMonth: dialog.child.issuedMonth,
            issuedYear: dialog.child.issuedYear,
            catalogNumbers: dialog.child.catalogNumbers,
            colnectId: dialog.child.colnectId,
            // Its memberships as they are: the dialog edits the first one's checklists, which is
            // the issue this card is working in.
            issues: dialog.child.issues.map((m) => ({
              issueId: m.issueId,
              checklists: m.checklists,
            })),
          }}
          areaVendors={areaVendors}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onSubmit={(fd) =>
            startTransition(async () => {
              const { updateStampWithCatalogAction } = await import("@/app/actions/stamps");
              const result = await askUmbrella((answer) =>
                updateStampWithCatalogAction(collectionId, dialog.child.id, withUmbrellaAnswer(fd, answer))
              );
              if (result.status === "success") onSaved();
              else if (result.status === "error") setError(result.message);
            })
          }
        />
      )}

      {dialog.kind === "delete" && (
        <DeleteStampDialog
          collectionId={collectionId}
          stampId={dialog.child.id}
          stampName={dialog.child.name ?? "(unnamed)"}
          isPending={isPending}
          error={error}
          onClose={closeDialog}
          onConfirm={(mode) =>
            startTransition(async () => {
              const { deleteStampAction } = await import("@/app/actions/stamps");
              const result = await deleteStampAction(collectionId, dialog.child.id, mode);
              if (result.status === "success") onSaved();
              else if (result.status === "error") setError(result.message);
            })
          }
        />
      )}
    </>
  );
}

/**
 * A neighbour in the variant tree: what it is to this stamp and its identity, opening that stamp's
 * own screen on a click anywhere on it, as every list row does (#1591). A child also carries the
 * tree's own operations — in one `⋮` menu, with *Edit* promoted to the hover icon through
 * `pickRowActions`, so a shortcut and its menu entry cannot drift.
 */
function RelativeRow({
  role,
  stamp,
  collectionId,
  collectionSlug,
  maps,
  indented = false,
  showCopies = false,
  onEdit,
  onDelete,
  drag = null,
  reordering = false,
}: {
  /** How this stamp relates to the one on screen — "Base stamp" or "Variant". */
  role: string;
  stamp: StampListItem;
  collectionId: string;
  collectionSlug: string;
  maps: ReturnType<typeof useAreaVendorMaps>;
  indented?: boolean;
  showCopies?: boolean;
  /** Absent on the parent row and on a stamp whose tree this card may not write to. */
  onEdit?: () => void;
  onDelete?: () => void;
  drag?: {
    item: React.HTMLAttributes<HTMLElement> & { ref: (el: HTMLElement | null) => void };
    handle: { onMouseDown: () => void; onMouseUp: () => void };
    style: React.CSSProperties;
  } | null;
  reordering?: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const pageHref = `/c/${collectionSlug}/stamps/${stamp.id}`;
  // Not while reordering, where a press on the row is the start of a drag.
  const rowOpen = useRowOpen(reordering ? null : pageHref);
  const vendorMap = maps.vendorMapFor(stamp.areaId, stamp.issues[0]?.issueId ?? null);
  const primaryVendorId = maps.primaryVendorByArea.get(stamp.areaId ?? "") ?? null;

  const actions: RowAction[] = [
    ...(onEdit ? [{ key: "edit", label: "Edit", icon: "edit" as const, onSelect: onEdit }] : []),
    ...(onDelete
      ? [
          {
            key: "delete",
            label: "Delete",
            icon: "delete" as const,
            danger: true,
            separatorBefore: true,
            onSelect: onDelete,
          },
        ]
      : []),
  ];

  return (
    <div
      {...(drag?.item ?? {})}
      {...rowOpen}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        ...(rowOpen ? ROW_OPEN_STYLE : {}),
        display: "flex",
        alignItems: "center",
        gap: "0.5rem",
        padding: "0.125rem 0",
        paddingLeft: indented ? "1rem" : 0,
        background: hovered && rowOpen ? "var(--color-bg-row-hover)" : undefined,
        transition: "background 0.1s ease",
        ...(drag?.style ?? {}),
      }}
    >
      {/* Kept in the row whether or not it can move, so the list does not shift sideways as the
          mode goes on and off — `StampDragGrip`'s own rule on the issue tree. */}
      {reordering && (
        <span
          {...(drag?.handle ?? {})}
          style={{ cursor: drag ? "grab" : "default", display: "inline-flex", flexShrink: 0 }}
        >
          <DragGrip label="Drag to reorder" />
        </span>
      )}
      <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", flexShrink: 0 }}>
        {role}
      </span>
      <StampIdentity
        collectionId={collectionId}
        stamp={{ ...stamp, issueFormatId: stamp.issueFormat?.id ?? null }}
        vendorMap={vendorMap}
        primaryVendorId={primaryVendorId}
        size="small"
        href={pageHref}
        picture={stampPicture(collectionId, stamp.photos)}
      />
      {showCopies && (
        <CopyCountBadge
          collectionId={collectionId}
          copies={stamp.copies}
          variantCopies={stamp.variantCopies}
          possibleCopies={stamp.possibleCopies}
        />
      )}
      <span
        style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: "0.25rem" }}
      >
        {actions.length > 0 && (
          <>
            <RowQuickActions actions={pickRowActions(actions, ["edit"])} visible={hovered} />
            <RowActionsMenu actions={actions} ariaLabel="Variant actions" />
          </>
        )}
      </span>
    </div>
  );
}
