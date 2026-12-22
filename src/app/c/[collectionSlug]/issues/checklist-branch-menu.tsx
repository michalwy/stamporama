"use client";

import type { IssueChecklistTotals, IssueListItem } from "@/lib/issues";
import type { AreaCatalogEntry, CollectionAreaData } from "@/lib/areas";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { useChecklistPriceActions } from "@/app/c/[collectionSlug]/shared/use-price-details-action";
import { useChecklistEditActions } from "@/app/c/[collectionSlug]/shared/use-checklists-action";
import { useApplySizePresetAction } from "@/app/c/[collectionSlug]/shared/apply-size-preset-dialog";
import { useVariantPriceGrid } from "@/app/c/[collectionSlug]/shared/use-variant-price-grid";
import { useCatalogNumberGrid } from "@/app/c/[collectionSlug]/shared/use-catalog-number-grid";
import { useInvalidateStampsAndIssues } from "@/app/c/[collectionSlug]/shared/use-invalidate-stamps-and-issues";
import { useOffersPopupAction } from "@/app/c/[collectionSlug]/offers/use-offers-popup-action";
import {
  useInventoryPopupAction,
  useInventoryAddAction,
} from "@/app/c/[collectionSlug]/inventory/use-inventory-copy-actions";
import { useInvalidateIssues } from "./use-issues-query";

// The `⋮` at the end of a checklist branch's heading on the Issues list. It lives apart from
// `checklist-branch` because it reaches the copy dialogs (`use-inventory-copy-actions`), and the
// stamp picker those dialogs open draws the branch itself: kept in one file, the two formed an
// import cycle (#3298).

export interface ChecklistBranchContext {
  issue: IssueListItem;
  collectionId: string;
  areas: CollectionAreaData[];
  baseCurrency: string;
  vendorMap: Map<string, AreaCatalogEntry>;
  primaryVendorId: string | null;
  /** The issue row's own add-stamp and add-range callbacks, here with this checklist to join. */
  onAddStamp: (checklistId: string) => void;
  onAddStampRange: (checklistId: string) => void;
}

/**
 * The branch's `⋮` (#1520): the issue row's actions that make sense for one checklist, each reaching
 * only this checklist's stamps, then the checklist's own. Not offered, as they belong to the issue
 * as a whole: moving or merging it, recomputing its declared range, its format multipliers, its own
 * edit and delete, and opening its page.
 */
export function ChecklistBranchMenu({
  checklist,
  context,
}: {
  checklist: IssueChecklistTotals;
  context: ChecklistBranchContext;
}) {
  const { issue, collectionId, areas, baseCurrency, vendorMap, primaryVendorId } = context;
  const { invalidateStampsAndIssues } = useInvalidateStampsAndIssues();
  const { invalidateMembers } = useInvalidateIssues();
  const issueLabel = issue.name ?? (issue.year ? String(issue.year) : "(unnamed issue)");
  const label = `${issueLabel} — ${checklist.name}`;
  const refresh = async () => {
    await invalidateStampsAndIssues(collectionId);
    await invalidateMembers(collectionId, issue.id);
  };

  const addCopy = useInventoryAddAction({
    collectionId,
    areas,
    target: {
      kind: "issue",
      issue: {
        id: issue.id,
        name: issue.name,
        year: issue.year,
        collectionAreaId: issue.collectionAreaId,
        checklist: { id: checklist.id, name: checklist.name },
      },
    },
  });
  const copies = useInventoryPopupAction({
    collectionId,
    areas,
    baseCurrency,
    target: { kind: "checklist", checklistId: checklist.id, label },
  });
  const offers = useOffersPopupAction({
    collectionId,
    target: { kind: "checklist", checklistId: checklist.id, label },
  });
  const prices = useChecklistPriceActions({ collectionId, checklists: [checklist] });
  const variantPrices = useVariantPriceGrid({
    collectionId,
    defaultScope: { kind: "issue", issueId: issue.id, checklistId: checklist.id },
    onSaved: refresh,
  });
  const catalogNumbers = useCatalogNumberGrid({
    collectionId,
    issueId: issue.id,
    checklistId: checklist.id,
    onSaved: refresh,
  });
  const sizePreset = useApplySizePresetAction({
    collectionId,
    subject: { kind: "checklist", checklistId: checklist.id },
    subjectLabel: checklist.name,
  });
  const own = useChecklistEditActions(
    { collectionId, issueId: issue.id, issueLabel, vendorMap, primaryVendorId },
    checklist.id
  );

  const actions: RowAction[] = [
    {
      key: "add-stamp",
      label: "Add stamp",
      icon: "add",
      onSelect: () => context.onAddStamp(checklist.id),
    },
    {
      key: "add-stamp-range",
      label: "Add stamp range…",
      icon: "more",
      onSelect: () => context.onAddStampRange(checklist.id),
    },
    addCopy.action,
    copies.action,
    offers.action,
    ...prices.actions,
    variantPrices.action,
    catalogNumbers.action,
    sizePreset.action,
    // The checklist's own, after a rule: everything above acts *through* the checklist on its
    // stamps, these act on the checklist itself.
    { ...own.actions[0], separatorBefore: true },
    ...own.actions.slice(1),
  ];

  return (
    <>
      <RowActionsMenu actions={actions} ariaLabel={`Actions for ${checklist.name}`} />
      {addCopy.dialog}
      {copies.dialog}
      {offers.dialog}
      {prices.dialog}
      {variantPrices.dialog}
      {catalogNumbers.dialog}
      {sizePreset.dialog}
      {own.dialog}
    </>
  );
}
