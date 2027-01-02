"use client";

import { useMemo, useRef } from "react";
import { CollapsibleFilterPanel } from "./collapsible-filter-panel";
import { NumberBounds, NumberFilterColumn } from "./number-filter-column";
import {
  RailAllRow,
  RailBounds,
  RailGoalsNote,
  RailGroup,
  RailNote,
  RailRow,
  RailSpanRow,
  useOpenGroups,
} from "./rail-filter-rows";
import { Segmented } from "./segmented";
import { useRailAxis } from "./use-rail-axis";
import type { NumberFacets } from "@/lib/catalog-number-ranges";
import type { YearsBesideRail } from "@/lib/copies-list-url";
import {
  decadeStretchEnd,
  groupYearsByDecade,
  readYearSelection,
  selectionTouchesDecade,
  selectsWholeDecade,
  yearRangeLabel,
  yearRangeValue,
  yearSelects,
  type YearSelection,
} from "@/lib/list-area-year-filter";
import { goalYearsToShow, yearFacetsCountGoals } from "@/lib/collecting-goal-facet-rules";

const STORAGE_KEY = "stamporama:year-filter-collapsed";
/**
 * The decades the collector has opened (#2553), by first year — per browser, like the panel's own
 * collapsed state. The set holds the *open* ones: every decade starts closed, and one appearing on
 * a list for the first time stays closed rather than inheriting a default nobody chose.
 */
const OPEN_DECADES_KEY = "stamporama:year-filter-open-decades";

export interface YearFacet {
  /** null represents the "No year" bucket. */
  year: number | null;
  count: number;
  /** Of `count`, the rows inside a speaking collecting goal's scope (#3169) — drawn as the goal
   *  mark. Absent while no goal speaks, or on a screen whose facets do not count goals. */
  goalCount?: number;
}

interface YearFilterPanelProps {
  facets: YearFacet[] | undefined;
  isLoading: boolean;
  /** The same rows by catalogue number (#3822). A screen that fetches the two apart asks
   *  `useRailAxis` which of them is on screen. */
  numberFacets: NumberFacets | undefined;
  numbersLoading: boolean;
  /**
   * Active URL value: a numeric year string, "none", a span of years such as `1945-1960` (#2258),
   * catalogue numbers such as `no.100-199` (#3822), or null when unfiltered — read by
   * `readYearSelection`.
   */
  selectedYear: string | null;
  onSelect: (year: string | null) => void;
  /**
   * Years in force instead of one picked here — the Copies list's decade (#1401), which the collection
   * structure screen opens its year dimension by. Drawn as a selected row under *All years*, so a
   * list narrowed to the fifties says so on the rail rather than showing every year unselected;
   * *All years* clears it, and so does picking a single year. `from` / `to` are its years, so the
   * decade rows can mark and open it as they do a span picked on the rail (#2553).
   */
  span?: YearsBesideRail | null;
  /** *Only areas and years in goals* (#3169): keep the years with rows in a goal, and the selected
   *  ones. Has no effect while the facets carry no goal figures. */
  goalsOnly?: boolean;
}

/** The selection value a facet maps to in the URL. */
function facetValue(year: number | null): string {
  return year === null ? "none" : String(year);
}

/**
 * The year a Shift-click stretches a span from (#2258): the year selected, or the end of the span
 * in force that the collector last clicked — remembered so a second Shift-click re-stretches from
 * the same end rather than from wherever the span happens to start. Nothing to stretch from with
 * every year, or No year, selected.
 */
function anchorOf(selection: YearSelection, remembered: number | null): number | null {
  if (selection.kind === "year") return selection.year;
  if (selection.kind !== "range") return null;
  if (remembered !== null && (remembered === selection.from || remembered === selection.to))
    return remembered;
  return selection.from ?? selection.to;
}

/** A typed bound read as a year. */
function readYearBound(text: string): { value: number; text: string } | null {
  if (!/^\d+$/.test(text)) return null;
  const value = parseInt(text, 10);
  return { value, text: String(value) };
}

/**
 * The rail's counted column: by year, or — switched at its top (#3822) — by catalogue number. **The
 * two are one choice**: switching clears what was picked on the other side, since a filter with no row
 * lit for it reads as a broken list.
 */
export function YearFilterPanel({
  facets,
  isLoading,
  numberFacets,
  numbersLoading,
  selectedYear,
  onSelect,
  span = null,
  goalsOnly = false,
}: YearFilterPanelProps) {
  const { byNumber, setByNumber } = useRailAxis(selectedYear, span !== null);
  // Picking keeps the side it was picked on, so clearing the pick does not turn the column over.
  const select = (value: string | null) => {
    setByNumber(byNumber);
    onSelect(value);
  };
  const turn = (next: boolean) => {
    if (next === byNumber) return;
    setByNumber(next);
    if (selectedYear !== null || span) onSelect(null);
  };

  return (
    <CollapsibleFilterPanel
      title={byNumber ? "Number" : "Year"}
      storageKey={STORAGE_KEY}
      expandedWidth="12rem"
      borderLeft
      subheader={
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "0.4rem",
            padding: "0.5rem 0.75rem 0.4rem",
            borderBottom: "1px solid var(--color-border)",
          }}
        >
          <Segmented
            inline
            value={byNumber ? "number" : "year"}
            onChange={(v) => turn(v === "number")}
            options={[
              { value: "year", label: "By year" },
              { value: "number", label: "By number" },
            ]}
          />
          {byNumber ? (
            <NumberBounds selected={selectedYear} onSelect={select} />
          ) : (
            <YearBounds selected={selectedYear} onSelect={select} />
          )}
        </div>
      }
    >
      {byNumber ? (
        <NumberFilterColumn
          facets={numberFacets}
          isLoading={numbersLoading}
          selected={selectedYear}
          onSelect={select}
          years={span?.label ?? null}
          goalsOnly={goalsOnly}
        />
      ) : (
        <YearColumn
          facets={facets}
          isLoading={isLoading}
          selectedYear={selectedYear}
          onSelect={select}
          span={span}
          goalsOnly={goalsOnly}
        />
      )}
    </CollapsibleFilterPanel>
  );
}

/** The From / To pair over years. It and the column say the same thing (#2258): one year selected is
 *  a span of that one year in both fields, so typing the other end stretches it. */
function YearBounds({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (value: string | null) => void;
}) {
  const selection = readYearSelection(selected);
  const range = selection.kind === "range" ? selection : null;
  const from = selection.kind === "year" ? selection.year : (range?.from ?? null);
  const to = selection.kind === "year" ? selection.year : (range?.to ?? null);
  return (
    <RailBounds
      noun="year"
      from={from === null ? "" : String(from)}
      to={to === null ? "" : String(to)}
      digits
      read={readYearBound}
      onFrom={(year) => onSelect(yearRangeValue(year, to))}
      onTo={(year) => onSelect(yearRangeValue(from, year))}
    />
  );
}

function YearColumn({
  facets,
  isLoading,
  selectedYear,
  onSelect,
  span: beside,
  goalsOnly,
}: {
  facets: YearFacet[] | undefined;
  isLoading: boolean;
  selectedYear: string | null;
  onSelect: (year: string | null) => void;
  span: YearsBesideRail | null;
  goalsOnly: boolean;
}) {
  const label = beside?.label ?? null;
  const from = beside?.from;
  const to = beside?.to;
  const span = useMemo(
    () => (label !== null && from !== undefined && to !== undefined ? { label, from, to } : null),
    [label, from, to]
  );
  const selection = readYearSelection(selectedYear);
  const range = selection.kind === "range" ? selection : null;
  const everyYear = selection.kind === "all" && !span;
  // The end of the span the collector last clicked — see `anchorOf`.
  const anchorRef = useRef<number | null>(null);

  const pickYear = (year: number | null, stretch: boolean) => {
    const anchor = year === null || !stretch ? null : anchorOf(selection, anchorRef.current);
    if (year === null || anchor === null) {
      // A plain click, or a Shift-click with nothing to stretch from: that one year. No year is
      // outside every span, so it is always picked on its own.
      anchorRef.current = year;
      onSelect(facetValue(year));
      return;
    }
    anchorRef.current = anchor;
    onSelect(yearRangeValue(anchor, year));
  };

  // A decade's name (#2553): the decade whole, as typing its two ends into From / To would. A
  // Shift-click stretches from the anchor to the decade's near end; from inside the decade there
  // is no near end, and the decade is selected whole.
  const pickDecade = (start: number, stretch: boolean) => {
    const anchor = stretch ? anchorOf(selection, anchorRef.current) : null;
    const end = anchor === null ? null : decadeStretchEnd(anchor, start);
    if (anchor === null || end === null) {
      anchorRef.current = start;
      onSelect(yearRangeValue(start, start + 9));
      return;
    }
    anchorRef.current = anchor;
    onSelect(yearRangeValue(anchor, end));
  };

  // What the decade rows mark and open: the rail's own selection, or the span a screen put in force
  // instead (the structure screen's decade, #1401).
  const railSelection =
    selection.kind === "all" && span
      ? ({ kind: "range", from: span.from, to: span.to } as const)
      : selection;
  // Under *Only areas and years in goals* (#3169) the column keeps the years with rows in a goal and
  // whatever is selected — the rail's own selection or a span put in force instead.
  const countsGoals = yearFacetsCountGoals(facets);
  const narrowed = goalsOnly && countsGoals;
  const grouped = useMemo(() => {
    const all = facets ?? [];
    if (!narrowed) return groupYearsByDecade(all);
    const picked = readYearSelection(selectedYear);
    return groupYearsByDecade(
      goalYearsToShow(all, (year) => {
        if (selectedYear === facetValue(year)) return true;
        if (year === null) return false;
        if (picked.kind !== "all" && yearSelects(selectedYear, year)) return true;
        return !!span && year >= span.from && year <= span.to;
      })
    );
  }, [narrowed, facets, selectedYear, span]);

  const selectionDecades = new Set(
    grouped.decades
      .filter((d) => selectionTouchesDecade(railSelection, d.start))
      .map((d) => String(d.start))
  );
  const { isOpen, toggle } = useOpenGroups(
    OPEN_DECADES_KEY,
    selectionDecades,
    `${selectedYear ?? ""}|${span ? `${span.from}-${span.to}` : ""}`
  );

  const yearRow = (facet: YearFacet, indented: boolean) => {
    const value = facetValue(facet.year);
    // The one year chosen, as against a year highlighted for lying inside a span (#2258). A year
    // inside a span is not chosen on its own, so a plain click narrows to it.
    const picked = selectedYear === value;
    return (
      <RailRow
        key={value}
        label={facet.year === null ? "No year" : String(facet.year)}
        counts={facet}
        aligned={countsGoals}
        indented={indented}
        bucket={facet.year === null}
        picked={picked}
        selected={picked || (range !== null && yearSelects(selectedYear, facet.year))}
        onPick={(stretch) => pickYear(facet.year, stretch)}
      />
    );
  };

  const rangeLabel = range ? yearRangeLabel(range.from, range.to) : (span?.label ?? null);

  return (
    <>
      <RailAllRow label="All years" active={everyYear} onClick={() => onSelect(null)} />

      {rangeLabel !== null && (
        <RailSpanRow
          label={rangeLabel}
          hint="Back to all years"
          clearLabel="Clear the years"
          onClear={() => onSelect(null)}
        />
      )}

      {narrowed && <RailGoalsNote>Goal years only</RailGoalsNote>}
      {isLoading && <RailNote>Loading…</RailNote>}

      {!isLoading &&
        grouped.decades.map((decade) => {
          const id = String(decade.start);
          const isWhole = selectsWholeDecade(railSelection, decade.start);
          return (
            <RailGroup
              key={id}
              name={`${decade.start}s`}
              counts={{
                count: decade.count,
                ...(countsGoals
                  ? { goalCount: decade.years.reduce((sum, y) => sum + (y.goalCount ?? 0), 0) }
                  : {}),
              }}
              aligned={countsGoals}
              isOpen={isOpen(id)}
              onToggle={() => toggle(id)}
              isWhole={isWhole}
              holdsSelection={!isWhole && selectionDecades.has(id)}
              onPick={(stretch) => pickDecade(decade.start, stretch)}
            >
              {decade.years.map((facet) => yearRow(facet, true))}
            </RailGroup>
          );
        })}

      {!isLoading && grouped.noYear && yearRow(grouped.noYear, false)}

      {!isLoading && grouped.decades.length === 0 && !grouped.noYear && <RailNote>No years.</RailNote>}
    </>
  );
}
