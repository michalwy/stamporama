"use client";

import type { CollectionAreaData } from "@/lib/areas";
import type { AreaFacet } from "@/lib/area-facets";
import { AreaFilterSidebar, type AreaExtraEntry } from "./area-filter-sidebar";
import type { NumberFacets } from "@/lib/catalog-number-ranges";
import type { YearsBesideRail } from "@/lib/copies-list-url";
import { YearFilterPanel, type YearFacet } from "./year-filter-panel";
import { GoalFilterControl } from "@/app/c/[collectionSlug]/goals/goal-filter-control";
import { GoalsOnlyToggle, useGoalFacets } from "@/app/c/[collectionSlug]/goals/goal-facet-marks";

interface ListFilterSidebarProps {
  // ── Area tree ──
  areas: CollectionAreaData[];
  filterAreaId: string | null;
  onNavigateArea: (areaId: string | null) => void;
  /** A list-specific bucket alongside the areas — the listing workspace's "Mixed" group (#322). */
  areaExtraEntry?: AreaExtraEntry;
  /** Per-area row counts (#843), counted like the year facets but with the area selection left out
   *  — see `@/lib/area-facets`. Omitted on a screen that has no such facet to read. */
  areaFacets?: AreaFacet[];
  /**
   * Turn on the area tree's quick-add shortcut (#776) by naming the collection. The three list
   * screens (issues, stamps, copies) and the four pickers (#977) pass it; the composition
   * workbenches do not — see `AreaFilterSidebar`.
   */
  quickAddCollectionId?: string;
  /** The collection whose **Goal filter** (#3128) heads the area panel — the Copies, Stamps, Issues
   *  and Completeness screens pass it. The control keeps its own state in the address and draws
   *  nothing while the collection has no goal. */
  goalFilterCollectionId?: string;
  /** Mark what the collecting goals cover on the area tree and offer *Only areas and years in
   *  goals* (#3169) on a screen without the Goal filter — the copy and stamp pickers. A screen with
   *  `goalFilterCollectionId` gets the marks with it, following the goal chosen there. */
  goalMarksCollectionId?: string;

  // ── Year filter ──
  /** null represents "no facets loaded yet". */
  yearFacets: YearFacet[] | undefined;
  yearsLoading: boolean;
  /** The same rows by catalogue number (#3822). A screen fetching the two apart asks `useRailAxis`
   *  which of them is on screen, and passes the other undefined. */
  numberFacets: NumberFacets | undefined;
  numbersLoading: boolean;
  /** What the column is narrowed to — years or catalogue numbers, see `YearFilterPanel` — or null. */
  selectedYear: string | null;
  onSelectYear: (year: string | null) => void;
  /** A span of years in force instead of one (#1401) — see `YearFilterPanel`. */
  yearSpan?: YearsBesideRail | null;

  /** "page" (default): panels manage their own full-height / sticky layout.
   *  "dialog": each panel is wrapped in a bounded scroll box so long trees scroll
   *  inside a constrained dialog rather than against the viewport. */
  variant?: "page" | "dialog";
}

/**
 * The shared left filter rail for every list screen (issues, stamps, inventory)
 * and the inventory stamp picker: the area tree plus the year filter, side by
 * side. Composing them here means a new filter panel is added in one place and
 * appears on every list automatically — callers render a single element and only
 * supply the data + selection wiring, which differs per list (server-side facets
 * for the lists, client-side for the picker).
 */
export function ListFilterSidebar({
  areas,
  filterAreaId,
  onNavigateArea,
  areaExtraEntry,
  areaFacets,
  quickAddCollectionId,
  goalFilterCollectionId,
  goalMarksCollectionId,
  yearFacets,
  yearsLoading,
  numberFacets,
  numbersLoading,
  selectedYear,
  onSelectYear,
  yearSpan,
  variant = "page",
}: ListFilterSidebarProps) {
  const goalFacets = useGoalFacets(
    goalFilterCollectionId ?? goalMarksCollectionId,
    areas,
    goalFilterCollectionId !== undefined
  );
  // The switch sits under the Goal filter, or alone where the screen has none; absent while no
  // goal speaks, as the marks are.
  const toggle = goalFacets.marks ? (
    <GoalsOnlyToggle checked={goalFacets.goalsOnly} onChange={goalFacets.setGoalsOnly} />
  ) : null;
  const header = goalFilterCollectionId ? (
    <GoalFilterControl collectionId={goalFilterCollectionId} footer={toggle} />
  ) : toggle ? (
    <div style={{ padding: "0.4rem 0.75rem", borderBottom: "1px solid var(--color-border)" }}>{toggle}</div>
  ) : undefined;

  const area = (
    <AreaFilterSidebar
      areas={areas}
      filterAreaId={filterAreaId}
      onNavigate={onNavigateArea}
      extraEntry={areaExtraEntry}
      counts={areaFacets}
      quickAddCollectionId={quickAddCollectionId}
      header={header}
      goalMarks={goalFacets.marks ?? undefined}
      goalsOnly={goalFacets.goalsOnly}
    />
  );
  const years = (
    <YearFilterPanel
      facets={yearFacets}
      isLoading={yearsLoading}
      numberFacets={numberFacets}
      numbersLoading={numbersLoading}
      selectedYear={selectedYear}
      onSelect={onSelectYear}
      span={yearSpan}
      goalsOnly={goalFacets.goalsOnly}
    />
  );

  if (variant === "dialog") {
    // The panels are authored for the page (sticky, max-height: 100vh); in a
    // constrained dialog, wrap each so its contents scroll within the dialog.
    // `display: flex` makes the wrapper stretch its panel to full height (a plain
    // block wrapper would leave the panel — and its dividing border — only as tall
    // as its content), matching the page layout where the panel is a direct flex
    // child of the row.
    const wrap: React.CSSProperties = {
      height: "100%",
      overflowY: "auto",
      flexShrink: 0,
      display: "flex",
    };
    return (
      <>
        <div style={wrap}>{area}</div>
        <div style={wrap}>{years}</div>
      </>
    );
  }

  return (
    <>
      {area}
      {years}
    </>
  );
}
