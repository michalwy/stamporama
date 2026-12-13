"use client";

import { useEffect, useMemo, useCallback, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import type { CollectionAreaData } from "@/lib/areas";
import { rollUpAreaCounts, type AreaFacet } from "@/lib/area-facets";
import { searchAreas, stepAreaMatch } from "@/lib/area-search";
import { getDescendantIds, flattenAreaTree, hasChildAreas } from "./area-helpers";
import { CollapsibleFilterPanel } from "./collapsible-filter-panel";
import { Tooltip } from "./tooltip";
import { TextInput } from "./text-input";
import { useEscapeLayer } from "@/app/escape-stack";
import { SubtreeScopeToggle, useSubtreeScope } from "./subtree-scope";
import { QuickAddAreaDialog } from "./quick-add-area-dialog";
import { Icon } from "@/app/icons";
import {
  areaGoalText,
  goalAreaIdsToShow,
  type AreaGoalMarks,
} from "@/lib/collecting-goal-facet-rules";
import { GoalFacetMarkIcon } from "@/app/c/[collectionSlug]/goals/goal-facet-marks";

const STORAGE_KEY = "stamporama:area-tree-collapsed";

// The persisted collapsed set lives in localStorage (not a cookie, which would
// be sent on every request). It's exposed as an external store so it can be read
// with useSyncExternalStore: the server snapshot is null — a "not yet loaded"
// sentinel that lets the tree hold off rendering until the real state is known,
// avoiding a flash of the wrong expansion on refresh.
const collapsedListeners = new Set<() => void>();

function subscribeCollapsed(onChange: () => void) {
  collapsedListeners.add(onChange);
  return () => collapsedListeners.delete(onChange);
}

/** Client snapshot: the raw JSON string, or "" when nothing is saved yet. */
function getCollapsedRaw(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Server / pre-hydration snapshot: null means "not loaded yet". */
function getCollapsedServerRaw(): string | null {
  return null;
}

function writeCollapsed(ids: Set<string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // ignore
  }
  for (const listener of collapsedListeners) listener();
}

/**
 * A list-specific bucket that sits with the areas without being one — the bulk listing workspace's
 * **Mixed** group (#322), for offers whose copies span areas or years and so belong under no single
 * pair. It is a selection at the same level as "All areas" (it answers the same question about
 * scope), which is why it is rendered here rather than as a control elsewhere on the screen.
 */
export interface AreaExtraEntry {
  label: string;
  title?: string;
  count?: number;
  selected: boolean;
  onSelect: () => void;
}

interface AreaFilterSidebarProps {
  areas: CollectionAreaData[];
  filterAreaId: string | null;
  onNavigate: (areaId: string | null) => void;
  extraEntry?: AreaExtraEntry;
  /** A control drawn at the head of the panel, above the area search — the list screens' Goal
   *  filter (#3128), which narrows beside area and years and so sits with them. */
  header?: React.ReactNode;
  /**
   * Per-area row counts (#843), each area's **own** rows — the roll-up onto parents happens here,
   * following the subtree-scope toggle. Counted against every filter on the screen except the area
   * selection itself, so a row promises what selecting it would list; see `@/lib/area-facets`.
   * Omit it and the rows carry no count, which is the honest rendering for a screen with no facet
   * to read (`ui-patterns.md`: a control promising a number it cannot compute is worse than a bare
   * one).
   */
  counts?: AreaFacet[];
  /**
   * Turn on the **quick-add** shortcut (#776): a `＋` in the panel header that opens the same
   * create-area dialog the areas management screen uses, with the selected area pre-filled as the
   * parent. Pass the collection the areas belong to; omit it and the panel is read-only.
   *
   * The four list screens pass it, and so do the stamp picker and the three copy pickers (#977) — a
   * collector mid-selection who meets a country that is not in the tree yet adds it there rather
   * than abandoning the picker. The listing workspace and the lot builder do not: there the tree
   * narrows a working set rather than describing the collection, and a control that creates an
   * area belongs where the collection is being described.
   *
   * The refresh after a successful create is owned here rather than by the caller. `areas` reaches
   * every one of these screens as a server-component prop, so the new area appears on a
   * `router.refresh()` and on nothing else — and a shortcut that each screen had to remember to
   * refresh is the arrangement that produced #918.
   */
  quickAddCollectionId?: string;
  /** What the collecting goals cover (#3169), drawn as a ◎ before each row's count — the area with
   *  everything under it, or the area alone, following the subtree scope as the counts do. */
  goalMarks?: AreaGoalMarks;
  /** *Only areas and years in goals*: the tree keeps the areas a goal reaches, the parents leading
   *  to them, and the selected area. It narrows what is drawn, never the selection. */
  goalsOnly?: boolean;
}

export function AreaFilterSidebar({
  areas,
  filterAreaId,
  onNavigate,
  extraEntry,
  counts,
  quickAddCollectionId,
  header,
  goalMarks,
  goalsOnly = false,
}: AreaFilterSidebarProps) {
  const router = useRouter();
  const [addingArea, setAddingArea] = useState(false);

  // The areas drawn (#3169): every one, or under *Only areas and years in goals* those a goal reaches
  // with the path to them and to the selection. Selection, scope and quick-add keep reading `areas`.
  const shownAreas = useMemo(() => {
    if (!goalsOnly || !goalMarks) return areas;
    const show = goalAreaIdsToShow(areas, goalMarks.subtree, filterAreaId);
    return areas.filter((a) => show.has(a.id));
  }, [areas, goalsOnly, goalMarks, filterAreaId]);

  const flatTree = useMemo(() => flattenAreaTree(shownAreas), [shownAreas]);

  const parentIds = useMemo(() => {
    const set = new Set<string>();
    for (const a of shownAreas) {
      if (a.parentId) set.add(a.parentId);
    }
    return set;
  }, [shownAreas]);

  // null until localStorage has been read on the client (see server snapshot).
  const collapsedRaw = useSyncExternalStore(
    subscribeCollapsed,
    getCollapsedRaw,
    getCollapsedServerRaw
  );
  const loaded = collapsedRaw !== null;

  const collapsed = useMemo<Set<string>>(() => {
    if (collapsedRaw) {
      try {
        return new Set<string>(JSON.parse(collapsedRaw));
      } catch {
        // fall through to defaults
      }
    }
    // Default: collapse all nested parents.
    const defaults = new Set<string>();
    for (const { area, depth } of flatTree) {
      if (depth > 0 && parentIds.has(area.id)) {
        defaults.add(area.id);
      }
    }
    return defaults;
  }, [collapsedRaw, flatTree, parentIds]);

  const toggleCollapse = useCallback(
    (id: string, e: React.MouseEvent) => {
      e.stopPropagation();
      const next = new Set(collapsed);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      writeCollapsed(next);
    },
    [collapsed]
  );

  const visibleTree = useMemo(() => {
    const hidden = new Set<string>();
    for (const { area } of flatTree) {
      if (collapsed.has(area.id)) {
        for (const id of getDescendantIds(shownAreas, area.id)) {
          hidden.add(id);
        }
      }
    }
    return flatTree.filter(({ area }) => !hidden.has(area.id));
  }, [flatTree, collapsed, shownAreas]);

  // The scope the selection actually filters by (#385) — also what the in-scope shading below
  // marks, so the tree shows the same set the list is showing.
  const [includeDescendants, setIncludeDescendants] = useSubtreeScope("area");
  const showScopeToggle = hasChildAreas(areas, filterAreaId);

  const activeIds = useMemo(() => {
    if (!filterAreaId) return null;
    if (!includeDescendants) return new Set([filterAreaId]);
    const desc = getDescendantIds(areas, filterAreaId);
    desc.add(filterAreaId);
    return desc;
  }, [areas, filterAreaId, includeDescendants]);

  // The number on each row (#843). It follows the same toggle the shading above does, because the
  // count and the shading are two renderings of one claim: this is the set selecting this row shows.
  const countByArea = useMemo(
    () => rollUpAreaCounts(areas, counts, includeDescendants),
    [areas, counts, includeDescendants]
  );

  // The search (#1436). It narrows what is **drawn** and never what is selected: `filterAreaId` is
  // not read or written by any of it, so an area selected earlier stays selected while the search
  // hides it and is there, still selected, when the box is cleared — the app's rule that a filter
  // never unticks anything (`ui-patterns.md`).
  const [query, setQuery] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const search = useMemo(() => searchAreas(shownAreas, query), [shownAreas, query]);

  // Under a search the collapsed branches are ignored — a match inside one would otherwise be
  // found and not shown — and the tree is re-flattened over what is drawn, so the guide rails join
  // the rows that are actually on screen rather than siblings the search has hidden.
  const drawnTree = useMemo(
    () =>
      search ? flattenAreaTree(shownAreas.filter((a) => search.shownIds.has(a.id))) : visibleTree,
    [search, shownAreas, visibleTree]
  );

  // The arrow keys walk the **matches**, in the order they are drawn; the dimmed ancestors are
  // context and are stepped over. With nothing chosen yet the first match is in hand, so typing a
  // name and pressing Enter selects it.
  const matchOrder = useMemo(
    () =>
      search
        ? drawnTree.filter(({ area }) => search.matchIds.has(area.id)).map(({ area }) => area.id)
        : [],
    [search, drawnTree]
  );
  const [cursorId, setCursorId] = useState<string | null>(null);
  const activeMatchId = search
    ? cursorId !== null && search.matchIds.has(cursorId)
      ? cursorId
      : (matchOrder[0] ?? null)
    : null;

  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  useEffect(() => {
    if (activeMatchId) rowRefs.current.get(activeMatchId)?.scrollIntoView({ block: "nearest" });
  }, [activeMatchId]);

  // Escape empties the box before it closes anything else — inside a picker the panel sits in a
  // dialog, and one Escape meant for the search must not throw the dialog away with it. A layer
  // only while there is something to clear and the box has the keyboard: with the focus elsewhere,
  // Escape belongs to whatever surface the collector is in.
  useEscapeLayer(() => setQuery(""), query !== "" && searchFocused);

  function onSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setCursorId(stepAreaMatch(matchOrder, activeMatchId, e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Enter") {
      // Always swallowed: the stamp picker renders this panel inside a copy's `<form>`, and an
      // Enter in a text field would otherwise submit it.
      e.preventDefault();
      if (activeMatchId && activeMatchId !== filterAreaId) onNavigate(activeMatchId);
    }
  }

  return (
    <>
      <CollapsibleFilterPanel
        title="Filter by area"
        collapsedLabel="Areas"
        storageKey="stamporama:area-filter-panel-collapsed"
        expandedWidth="22rem"
        subheader={
          areas.length > 0 ? (
            <>
            {header}
            <div
              style={{
                padding: "0.4rem 0.75rem",
                borderBottom: "1px solid var(--color-border)",
              }}
            >
              <TextInput
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setCursorId(null);
                }}
                onKeyDown={onSearchKeyDown}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setSearchFocused(false)}
                placeholder="Search areas…"
                aria-label="Search areas"
                style={{
                  width: "100%",
                  padding: "0.35rem 0.5rem",
                  border: "1px solid var(--color-border-strong)",
                  borderRadius: "0.3rem",
                  fontSize: "0.8125rem",
                  background: "var(--color-bg-elevated)",
                  color: "var(--color-text-primary)",
                }}
              />
            </div>
            </>
          ) : (
            header
          )
        }
        headerAction={
          quickAddCollectionId ? (
            <Tooltip
              content={
                filterAreaId
                  ? "Add an area under the selected one"
                  : "Add a top-level area"
              }
              placement="bottom"
              align="end"
            >
              <button
                type="button"
                onClick={() => setAddingArea(true)}
                aria-label="Add area"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  background: "transparent",
                  border: "none",
                  cursor: "pointer",
                  color: "var(--color-text-muted)",
                  fontSize: "0.75rem",
                  padding: "0 0.25rem",
                }}
              >
                <Icon name="add" size="sm" />
              </button>
            </Tooltip>
          ) : undefined
        }
      >
        <button
          type="button"
          onClick={() => onNavigate(null)}
          onMouseEnter={(e) => {
            if (filterAreaId)
              e.currentTarget.style.background = "var(--color-bg-muted)";
          }}
          onMouseLeave={(e) => {
            if (filterAreaId) e.currentTarget.style.background = "transparent";
          }}
          style={{
            display: "block",
            width: "100%",
            textAlign: "left",
            padding: "0.5rem 1rem",
            background: !filterAreaId ? "var(--color-accent-soft)" : "transparent",
            border: "none",
            borderBottom: "1px solid var(--color-border)",
            cursor: "pointer",
            fontSize: "0.875rem",
            fontWeight: !filterAreaId ? 600 : 400,
            color: !filterAreaId
              ? "var(--color-text-primary)"
              : "var(--color-text-secondary)",
          }}
        >
          All areas
        </button>

        {/* Scope of the current selection (#385). Rendered only when the selected area has
            children — on a leaf both states pick out the same areas. It sits here, under
            "All areas" and above the tree, because it qualifies the selection rather than any one
            row of it, and the tree below can be far taller than the panel. */}
        {showScopeToggle && (
          <div
            style={{
              padding: "0.4rem 1rem",
              borderBottom: "1px solid var(--color-border)",
            }}
          >
            <SubtreeScopeToggle
              axis="area"
              includeDescendants={includeDescendants}
              onChange={setIncludeDescendants}
            />
          </div>
        )}

        {extraEntry && (
          <Tooltip content={extraEntry.title} placement="bottom" style={{ width: "100%" }}>
            <button
              type="button"
              // A click on the row already chosen does nothing (#843) — the rule is enforced here
              // rather than left to each caller, so a screen wiring up a toggling `onSelect` cannot
              // reintroduce the clear-on-second-click this issue exists to remove.
              onClick={() => {
                if (!extraEntry.selected) extraEntry.onSelect();
              }}
              onMouseEnter={(e) => {
                if (!extraEntry.selected)
                  e.currentTarget.style.background = "var(--color-bg-muted)";
              }}
              onMouseLeave={(e) => {
                if (!extraEntry.selected) e.currentTarget.style.background = "transparent";
              }}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "0.5rem",
                width: "100%",
                textAlign: "left",
                padding: "0.4rem 1rem",
                background: extraEntry.selected ? "var(--color-accent-soft)" : "transparent",
                border: "none",
                borderBottom: "1px solid var(--color-border)",
                cursor: "pointer",
                fontSize: "0.8125rem",
                fontStyle: "italic",
                fontWeight: extraEntry.selected ? 600 : 400,
                color: extraEntry.selected
                  ? "var(--color-accent)"
                  : "var(--color-text-secondary)",
              }}
            >
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
                {extraEntry.label}
              </span>
              {extraEntry.count !== undefined && (
                <span
                  style={{
                    flexShrink: 0,
                    fontSize: "0.75rem",
                    fontWeight: 400,
                    fontStyle: "normal",
                    color: "var(--color-text-muted)",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {extraEntry.count}
                </span>
              )}
            </button>
          </Tooltip>
        )}

        {search && search.matchIds.size === 0 && (
          <div
            style={{
              padding: "0.5rem 1rem",
              fontSize: "0.8125rem",
              color: "var(--color-text-muted)",
            }}
          >
            No areas match
          </div>
        )}

        {loaded &&
          drawnTree.map(({ area, depth, isLast, ancestorHasNextSibling }) => {
          const isSelected = filterAreaId === area.id;
          const isInScope = activeIds ? activeIds.has(area.id) : false;
          // No chevrons under a search: every branch holding a match is open, and folding one shut
          // would hide the very rows the search found.
          const hasChildren = !search && parentIds.has(area.id);
          const isCollapsed = collapsed.has(area.id);
          // An ancestor drawn only so its match is seen where it belongs (#531's rule).
          const isContext = search !== null && !search.matchIds.has(area.id);
          const isActive = activeMatchId === area.id;
          const restBackground = isSelected
            ? "var(--color-accent-soft)"
            : isActive
              ? "var(--color-bg-muted)"
              : "transparent";
          // `undefined` — this screen supplies no facet — is not the same claim as `0`, and only
          // the second one gets a number drawn.
          const rowCount = countByArea?.get(area.id);
          // The goal mark (#3169), read as the count is: with everything under the area, or alone.
          const goalMark = goalMarks
            ? (includeDescendants ? goalMarks.subtree : goalMarks.own).get(area.id)
            : undefined;

          return (
            <button
              key={area.id}
              ref={(el) => {
                if (el) rowRefs.current.set(area.id, el);
                else rowRefs.current.delete(area.id);
              }}
              type="button"
              // Selected already: nothing to do (#843). Toggle-off is the idiom for a chip standing
              // alone; this list carries an explicit "All areas" row, so the way to clear is already
              // on screen — and an accidental double click that silently widened the list back to
              // everything read as the filter failing rather than as something the collector did.
              onClick={() => {
                if (!isSelected) onNavigate(area.id);
              }}
              onMouseEnter={(e) => {
                if (!isSelected)
                  e.currentTarget.style.background = "var(--color-bg-muted)";
              }}
              onMouseLeave={(e) => {
                if (!isSelected) e.currentTarget.style.background = restBackground;
              }}
              style={{
                display: "flex",
                alignItems: "stretch",
                width: "100%",
                textAlign: "left",
                paddingLeft: "0.75rem",
                background: restBackground,
                border: "none",
                // The match in hand is marked by an outline as well as the tint, so it stays
                // findable on the selected row, whose tint is already taken.
                outline: isActive ? "1px solid var(--color-accent)" : "none",
                outlineOffset: "-1px",
                cursor: "pointer",
                fontSize: "0.8125rem",
                fontWeight: isSelected ? 600 : 400,
                color: isSelected
                  ? "var(--color-accent)"
                  : isContext
                    ? "var(--color-text-muted)"
                    : isInScope
                      ? "var(--color-text-primary)"
                      : "var(--color-text-secondary)",
              }}
            >
              {Array.from({ length: depth }).map((_, i) => {
                const isNodeLevel = i === depth - 1;
                // Cell i sits under the depth-i ancestor's chevron, so its
                // pass-through rail continues while the next ancestor on the
                // path (i+1) still has siblings below. Node level: draw the
                // elbow — a rail down to the tick (stopping there when this
                // node is the last child).
                const showRail = isNodeLevel || ancestorHasNextSibling[i + 1];
                return (
                  <span
                    key={i}
                    aria-hidden
                    style={{
                      position: "relative",
                      display: "block",
                      width: "1.25rem",
                      flexShrink: 0,
                    }}
                  >
                    {/* Vertical rail, centered under the parent's chevron */}
                    {showRail && (
                      <span
                        style={{
                          position: "absolute",
                          top: 0,
                          bottom: isNodeLevel && isLast ? "50%" : 0,
                          left: "0.5rem",
                          borderLeft: "1px solid var(--color-border-strong)",
                        }}
                      />
                    )}
                    {/* Horizontal tick connecting the rail to this node */}
                    {isNodeLevel && (
                      <span
                        style={{
                          position: "absolute",
                          top: "50%",
                          left: "0.5rem",
                          width: "0.75rem",
                          borderTop: "1px solid var(--color-border-strong)",
                        }}
                      />
                    )}
                  </span>
                );
              })}
              <span
                style={{
                  display: "flex",
                  alignItems: "center",
                  flex: 1,
                  minWidth: 0,
                  padding: "0.4rem 1rem 0.4rem 0",
                }}
              >
                {hasChildren ? (
                  <span
                    role="button"
                    tabIndex={-1}
                    onClick={(e) => toggleCollapse(area.id, e)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      width: "1rem",
                      height: "1rem",
                      marginRight: "0.25rem",
                      flexShrink: 0,
                      fontSize: "0.625rem",
                      color: "var(--color-text-muted)",
                      borderRadius: "2px",
                      cursor: "pointer",
                    }}
                  >
                    <Icon name={isCollapsed ? "expand" : "collapse"} size="sm" />
                  </span>
                ) : (
                  <span
                    style={{
                      width: "1rem",
                      marginRight: "0.25rem",
                      flexShrink: 0,
                    }}
                  />
                )}
                {/* Wrapped only so the count below can be pushed to the right edge. No overflow
                    rule of its own: a long area name still wraps exactly as it did as a bare text
                    node, rather than being truncated to make room for a number. */}
                <span style={{ minWidth: 0 }}>{area.name}</span>
                {goalMark && (
                  <span style={{ marginLeft: "auto", paddingLeft: "0.5rem", display: "inline-flex" }}>
                    <GoalFacetMarkIcon mark={goalMark.mark} hint={areaGoalText(area.name, goalMark)} />
                  </span>
                )}
                {rowCount !== undefined && (
                  <span
                    style={{
                      marginLeft: goalMark ? undefined : "auto",
                      paddingLeft: "0.5rem",
                      flexShrink: 0,
                      // With goal marks drawn (#3169) every count takes one width, right-aligned, so
                      // the marks before them stand in one column whatever the number of digits.
                      ...(goalMarks ? { minWidth: "3.25rem", textAlign: "right" as const } : {}),
                      fontSize: "0.75rem",
                      fontWeight: 400,
                      color: "var(--color-text-muted)",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {rowCount}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </CollapsibleFilterPanel>

      {/* The new area's parent is whatever the tree is filtered to, matching the management
          screen's per-row *Add sub-area*; with nothing selected it is a top-level area. The
          selection is deliberately left alone afterwards — a brand-new area holds nothing, so
          jumping the filter onto it would empty the list the collector is working in.

          Portaled to <body> (#977): inside a picker this panel sits in the picker's own dialog,
          whose panel is `transform`-centered and so the containing block for every `position:
          fixed` descendant — un-portaled, this dialog's backdrop and panel would be clipped to the
          picker's box. And contained for `submit`: React bubbles events along the React tree, not
          the DOM, and the stamp picker lives inside a copy's `<form>`, so saving the area would
          otherwise reach that form's own submit. The stamp picker's create dialogs do the same. */}
      {addingArea &&
        quickAddCollectionId &&
        createPortal(
          <div style={{ display: "contents" }} onSubmit={(e) => e.stopPropagation()}>
            <QuickAddAreaDialog
              collectionId={quickAddCollectionId}
              areas={areas}
              defaultParentId={filterAreaId ?? undefined}
              onClose={() => setAddingArea(false)}
              onCreated={() => {
                setAddingArea(false);
                // `areas` is a server-component prop on every screen that renders this panel, so
                // this is what puts the new area in the tree — see `quickAddCollectionId`.
                router.refresh();
              }}
            />
          </div>,
          document.body
        )}
    </>
  );
}
