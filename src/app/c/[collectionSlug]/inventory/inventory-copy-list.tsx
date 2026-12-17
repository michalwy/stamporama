"use client";

import { useState } from "react";
import type { ItemIssueRef, ItemListItem } from "@/lib/holdings/copy-list";
import type { CollectionAreaData } from "@/lib/areas";
import type { LocationData } from "@/lib/locations";
import { InfiniteScrollSentinel } from "@/app/c/[collectionSlug]/shared/infinite-scroll-sentinel";
import { useAreaVendorMaps } from "@/app/c/[collectionSlug]/shared/use-area-vendor-maps";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { InventoryItemRow } from "./inventory-item-row";
import type { RowsInView } from "./use-rows-in-view";
import { CheckCell } from "@/app/c/[collectionSlug]/shared/cell-target";
import type { GroupSelectState } from "@/lib/select-all";

const EMPTY_LOCATIONS: LocationData[] = [];

/** The marking on a copy that differs from the rest of its duplicate group (#372/#398). */
const DIFFERS_CHIP: React.CSSProperties = {
  fontSize: "0.6875rem",
  fontWeight: 600,
  padding: "0.05rem 0.375rem",
  borderRadius: "0.25rem",
  color: "var(--color-warning)",
  border: "1px solid var(--color-warning-border, var(--color-border))",
  background: "var(--color-warning-soft, var(--color-bg-page))",
  whiteSpace: "nowrap",
};

/**
 * The gutter a copy's selection checkbox lives in — the whole strip is the control, not the box: it
 * is the width of a `CheckCell` (`shared/cell-target.tsx`, #1589), which supplies the target, the
 * hover and the hand.
 * Full row height (the parent stretches it) with the box centred in it: a copy row is four lines
 * tall, so a top-aligned box reads as belonging to the first line rather than to the row, and a
 * 13-pixel hit area is a poor target for a list one works through by ticking.
 *
 * Every surface that puts a checkbox beside an `InventoryItemRow` uses it — this list, the offer
 * composition picker and the duplicate-group listing picker — since they are the same control over
 * the same row and had no business behaving differently. (The sale-line picker is not one of them:
 * there the *whole row* toggles, which is more than a strip, not less.)
 */
export const SELECT_STRIP: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "2.5rem",
  flexShrink: 0,
};

/**
 * Everything a copy row's `⋮` menu (#125) is made of, as **one** object.
 *
 * The flat list takes these thirteen one by one, which is fine where the panel renders the rows
 * itself. A **grouped** list (#372/#421/#424) does not: two layers of group components sit between
 * the panel and the member rows, and repeating thirteen props at each of them three times over is
 * how #516 happened in the first place — the grouped branches simply passed `readOnly` instead and
 * the menu disappeared the moment a grouping was switched on. One bundle threads through in one
 * prop, so a new action reaches the grouped views without anyone remembering to plumb it.
 */
export interface CopyRowActions {
  onEdit?: (item: ItemListItem) => void;
  /** When provided, each row gains an "Edit stamp" action for its underlying stamp (#243). */
  onEditStamp?: (item: ItemListItem) => void;
  onIdentify?: (item: ItemListItem) => void;
  onViewHistory?: (item: ItemListItem) => void;
  onDelete?: (item: ItemListItem) => void;
  onAddToOffer?: (item: ItemListItem) => void;
  /** When provided, each eligible row gains an "Add to new offer" action that skips the offer
   * picker and opens offer creation seeded with the copy (#277). */
  onAddToNewOffer?: (item: ItemListItem) => void;
  /** Set while quick offer mode is armed (#537): the entry above creates the offer outright, on
   * on this platform, so it says so rather than reading as an invitation to a dialog that will not
   * open. */
  quickOffer?: { platformName: string };
  /** When provided, each row gains a "View offers" action opening the read-only popup of every
   * offer that references the copy (#276). */
  onViewOffers?: (item: ItemListItem) => void;
  /** When provided, each row gains *Show this issue's copies* (#2308), once per issue it carries —
   * the Copies list's own, which narrows itself to that issue. */
  onShowIssueCopies?: (issue: ItemIssueRef) => void;
  /** When provided, a row whose copy came from a purchase order gains a "Go to purchase"
   * link (#387/#557) — the address, so the entry is a real anchor. */
  purchaseHref?: (item: ItemListItem) => string | null;
  /** When provided, each row gains the disposal entry (#395) — *No longer held* on a copy still in
   * hand, *Mark as held again* on one already disposed of. */
  onDispose?: (item: ItemListItem) => void;
  onRestore?: (item: ItemListItem) => void;
  /** When provided, each held copy gains *Replaces…* and *Replaced by…* (#1936): recording that a
   * new copy replaces an old one. `side` is the side this row's copy takes. */
  onRecordReplacement?: (item: ItemListItem, side: "new" | "old") => void;
  /** The platform the list is working through (#506), and the writer behind each row's one-click
   * *Never list on X*. Absent on every surface that is not the Copies list — the decision belongs
   * to the worklist it exists for. */
  exclusionPlatform?: { id: string; name: string } | null;
  onSetPlatformExclusion?: (item: ItemListItem, platformId: string, excluded: boolean) => void;
  /** When provided, each row's catalog-value cell becomes the quick-price trigger (#228): a
   * "+ catalog value" link when unpriced, click-to-edit when priced — mirroring the purchase
   * intake view (#121). The dialog itself is owned by the caller. */
  onSetCatalogPrice?: (item: ItemListItem) => void;
}

interface InventoryCopyListProps extends CopyRowActions {
  /** Owning collection, for building each row's collection-scoped photo URLs (#112). */
  collectionId: string;
  copies: ItemListItem[];
  areas: CollectionAreaData[];
  /** Storage locations, for resolving each copy's location path (#56). Defaults to
   * empty (e.g. read-only popup contexts that don't load locations). */
  locations?: LocationData[];
  baseCurrency: string;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  onLoadMore: () => void;
  /** Read-only mode hides per-row actions (inventory popup, #110). */
  readOnly?: boolean;
  /** When provided, each row gains a selection checkbox (#373). Only *eligible* copies get one, and
   * what that means is the **caller's** question — the Copies list ticks every copy still held
   * (#682), where it used to tick only the ones an offer could be made of. A copy that fails gets
   * no box rather than a disabled one — its disposition, delivery and disposal chips are already on the
   * row — and the column keeps its width so nothing jumps. */
  selection?: CopySelection;
  /** Copies that **differ from the rest of the duplicate group** they are listed under (#372/#398):
   * warning-tinted and marked, so the odd one out is visible in the group's own member list rather
   * than only inside a dialog of its own. Empty/absent everywhere else. */
  differingIds?: ReadonlySet<string>;
}

export interface CopySelection {
  selected: Set<string>;
  /** The **item**, not its id: a grouped list (#398) selects copies its own member query loaded, and
   * the panel has no flat page to resolve an id against. */
  onToggle: (item: ItemListItem) => void;
  /** Tick or untick a whole batch at once — a duplicate group's quick select-all (#398). */
  onSetMany: (items: ItemListItem[], selected: boolean) => void;
  isEligible: (item: ItemListItem) => boolean;
  /**
   * Report the rows a **group** is holding, so the bar can count and act on the ticked rows *in
   * view* (#1021, `use-rows-in-view.ts`).
   *
   * It rides here rather than on `InventoryCopyList` because this is the prop that already reaches
   * every grouped branch and nothing else — the read-only inventory popup passes no `selection` at
   * all, and has no bar to be right about. The flat list needs no reporter: the panel holds its
   * pages itself.
   */
  onRowsInView: RowsInView["register"];
  /**
   * The **selection's** actions as a menu, opened from the gutter of a ticked row under the cursor
   * (#991) — the shortcut to the bar's buttons, drawn from the same array they are
   * (`selection-actions.ts`), so nothing can be on one and missing from the other.
   *
   * On this prop for the reason `onRowsInView` is: it is what reaches every grouped branch, so
   * member rows inside a group get the trigger without a prop threaded through each of them. Absent
   * on surfaces with no selection bar to shortcut — the pickers and purchase intake.
   */
  menu?: { label: string; actions: RowAction[] };
  /**
   * The list's **header box** speaking to every loaded group (#2538): each change of `nonce` asks
   * each group mounted at that moment to tick (`select`) or untick its copies by the rule its own
   * box follows — an outlier stays out (#398). A group loaded afterwards is not asked, as a copy
   * scrolled to after a select-all is not ticked. On this prop for `onRowsInView`'s reason.
   */
  selectAllRequest?: { nonce: number; select: boolean };
  /** Each group reports how ticked its copies are, so the header box can say *all*, *some* or
   * none of the loaded groups (#2538, `use-select-all.ts`). */
  onGroupSelectState?: (token: string, state: GroupSelectState | null) => void;
}

/** Where the selection menu's trigger sits: centred in the gutter, just under the checkbox. */
const SELECTION_MENU_SLOT: React.CSSProperties = {
  position: "absolute",
  left: 0,
  right: 0,
  top: "calc(50% + 0.75rem)",
  display: "flex",
  justifyContent: "center",
};

/**
 * A copy row with its selection gutter.
 *
 * While the row is ticked and under the cursor, the gutter also carries the **selection menu**
 * (#991): the bar's actions, twenty pixels from the checkbox the hand is already on, instead of the
 * width of the list away. It is the shortcut and the bar stays the statement — the relation a row's
 * promoted icons have to its `⋮`.
 *
 * Three things keep it from costing the row anything:
 *  - **It reserves nothing.** It is placed over the gutter, which already has its width and height,
 *    so the checkbox does not move when it appears and nothing shifts with zero selected (#885).
 *  - **It is an ordinary element in the row**, not an overlay tracking one — only the opened menu is
 *    portaled, and that closes on scroll like every other menu here.
 *  - **Nothing animates** in or out (#877). Hovering a ticked row shows it; leaving hides it — unless
 *    its menu is open, since the pointer leaves the row on its way into the portaled menu and hiding
 *    the trigger would take the menu with it.
 *
 * It sits beside the `<label>` rather than inside it, so pressing it never toggles the box.
 */
function SelectableCopyRow({
  item,
  selection,
  checked,
  differs,
  children,
}: {
  item: ItemListItem;
  selection: CopySelection;
  checked: boolean;
  differs: boolean;
  children: React.ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const eligible = selection.isEligible(item);
  const menu = selection.menu;
  const showMenu = eligible && checked && !!menu && menu.actions.length > 0 && (hovered || menuOpen);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: "flex",
        // Stretch, so the checkbox strip runs the full height of the row it belongs to and
        // can centre the box in it — a row is four lines tall and a top-aligned box reads as
        // belonging to the first of them.
        alignItems: "stretch",
        // A ticked copy leads: what is selected is what the bulk action is about to act on,
        // while differing from the group is a caution about one of them.
        background: checked
          ? "var(--color-accent-soft)"
          : differs
            ? "var(--color-warning-soft, var(--color-bg-page))"
            : undefined,
      }}
    >
      {eligible ? (
        <div style={{ position: "relative", display: "flex" }}>
          {/* The whole strip is the hit area rather than the 13px box in it (#1589). */}
          <CheckCell style={SELECT_STRIP}>
            <input
              type="checkbox"
              checked={checked}
              onChange={() => selection.onToggle(item)}
              aria-label="Select this copy"
              style={{ cursor: "pointer" }}
            />
          </CheckCell>
          {showMenu && (
            <div style={SELECTION_MENU_SLOT}>
              <RowActionsMenu
                actions={menu.actions}
                ariaLabel={menu.label}
                trigger={{ icon: "selectionActions", accent: true, size: "1.5rem" }}
                align="start"
                onOpenChange={setMenuOpen}
              />
            </div>
          )}
        </div>
      ) : (
        <span style={{ ...SELECT_STRIP, cursor: "default" }} />
      )}
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
    </div>
  );
}

/**
 * Renders a list of copy rows plus the infinite-scroll sentinel, resolving each row's
 * catalog-vendor display from its area. Shared by the inventory list panel (editable)
 * and the stamp/issue inventory popup (read-only) so the row-mapping logic lives once.
 * Callers own the surrounding container and the loading / empty states.
 */
export function InventoryCopyList({
  collectionId,
  copies,
  areas,
  locations = EMPTY_LOCATIONS,
  baseCurrency,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  readOnly,
  onEdit,
  onEditStamp,
  onIdentify,
  onViewHistory,
  onDelete,
  onAddToOffer,
  onAddToNewOffer,
  quickOffer,
  onViewOffers,
  onShowIssueCopies,
  purchaseHref,
  onDispose,
  onRestore,
  onRecordReplacement,
  exclusionPlatform,
  onSetPlatformExclusion,
  onSetCatalogPrice,
  selection,
  differingIds,
}: InventoryCopyListProps) {
  const { primaryVendorByArea, vendorMapFor } = useAreaVendorMaps(areas, collectionId);

  return (
    <>
      {copies.map((item, idx) => {
        const areaId = item.areaId;
        const primaryVendorId = areaId
          ? (primaryVendorByArea.get(areaId) ?? null)
          : null;
        // The copy's stamp may sit in an issue that overrides its area's prefix (#377).
        const vendorMap = vendorMapFor(areaId, item.issueId);
        const checked = !!selection?.selected.has(item.id);
        const differs = !!differingIds?.has(item.id);
        const row = (
          <InventoryItemRow
            key={item.id}
            collectionId={collectionId}
            item={item}
            areas={areas}
            locations={locations}
            baseCurrency={baseCurrency}
            primaryVendorId={primaryVendorId}
            vendorMap={vendorMap}
            isLast={idx === copies.length - 1 && !hasNextPage}
            readOnly={readOnly}
            opensPage
            showCostBasis
            onEdit={onEdit}
            onEditStamp={onEditStamp}
            onIdentify={onIdentify}
            onViewHistory={onViewHistory}
            onDelete={onDelete}
            onAddToOffer={onAddToOffer}
            onAddToNewOffer={onAddToNewOffer}
            quickOffer={quickOffer}
            onViewOffers={onViewOffers}
            onShowIssueCopies={onShowIssueCopies}
            purchaseHref={purchaseHref}
            onDispose={onDispose}
            onRestore={onRestore}
            onRecordReplacement={onRecordReplacement}
            exclusionPlatform={exclusionPlatform}
            onSetPlatformExclusion={onSetPlatformExclusion}
            onSetCatalogPrice={onSetCatalogPrice ? () => onSetCatalogPrice(item) : undefined}
            trailingChips={
              differs ? (
                <Tooltip content="This copy differs from the rest of its group — listing it with them would make the quantity misleading.">
                  <span style={DIFFERS_CHIP}>differs from the group</span>
                </Tooltip>
              ) : undefined
            }
          />
        );
        if (!selection) return row;
        return (
          <SelectableCopyRow
            key={item.id}
            item={item}
            selection={selection}
            checked={checked}
            differs={differs}
          >
            {row}
          </SelectableCopyRow>
        );
      })}
      <InfiniteScrollSentinel
        onLoadMore={onLoadMore}
        hasMore={hasNextPage}
        isLoading={isFetchingNextPage}
      />
    </>
  );
}
