"use client";

import { useRef } from "react";
import {
  NO_NUMBER_VALUE,
  NUMBER_BLOCK_SIZE,
  NUMBER_PART_SIZE,
  numberFacetsInGoals,
  numberLabel,
  numberRangeLabel,
  numberRangeValue,
  parseTypedNumber,
  rangeOf,
  readNumberSelection,
  selectionTouchesNumberRange,
  selectsWholeNumberRange,
  stretchNumberRange,
  type NumberFacets,
  type NumberSelection,
  type NumberSpan,
} from "@/lib/catalog-number-ranges";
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

/** The hundreds the collector has opened (#3822), apart from the decades. */
const OPEN_RANGES_KEY = "stamporama:number-filter-open-ranges";

type NumberRange = ReturnType<typeof rangeOf>;

/** The From / To pair over catalogue numbers. A number typed without its series takes the one in
 *  force at the other end; one of another series leaves the other end open. */
export function NumberBounds({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (value: string | null) => void;
}) {
  const selection = readNumberSelection(selected);
  const span: NumberSpan =
    selection?.kind === "span" ? selection : { kind: "span", series: "", from: null, to: null };
  const text = (bound: number | null) => (bound === null ? "" : numberLabel(span.series, bound));
  const otherEnd = (end: "from" | "to") => (end === "from" ? span.to : span.from);
  const commit = (end: "from" | "to") => (typed: { series: string; number: number } | null) => {
    const series = typed?.series ?? span.series;
    const other = series === span.series ? otherEnd(end) : null;
    const number = typed?.number ?? null;
    onSelect(end === "from" ? numberRangeValue(series, number, other) : numberRangeValue(series, other, number));
  };
  return (
    <RailBounds
      noun="number"
      from={text(span.from)}
      to={text(span.to)}
      digits={false}
      read={(raw, end) => {
        const typed = parseTypedNumber(raw);
        if (!typed) return null;
        const series = typed.series || (otherEnd(end) === null ? "" : span.series);
        return { value: { ...typed, series }, text: numberLabel(series, typed.number) };
      }}
      onFrom={commit("from")}
      onTo={commit("to")}
    />
  );
}

/**
 * The rail's column by catalogue number (#3822): hundreds that open into tens, each series after the
 * basic numbers, *No number* last. The mirror of the years, row for row.
 */
export function NumberFilterColumn({
  facets,
  isLoading,
  selected,
  onSelect,
  years,
  goalsOnly,
}: {
  facets: NumberFacets | undefined;
  isLoading: boolean;
  selected: string | null;
  onSelect: (value: string | null) => void;
  /** Years in force beside the numbers, which the structure screen's link can name. */
  years: string | null;
  goalsOnly: boolean;
}) {
  const selection = readNumberSelection(selected);
  // The range a Shift-click stretches from: the one last clicked, while it is still in the selection.
  const anchorRef = useRef<NumberRange | null>(null);

  const pick = (range: NumberRange, stretch: boolean) => {
    const last = anchorRef.current;
    const anchor: NumberSelection | null =
      last && selectionTouchesNumberRange(selection, last) ? last : selection;
    const stretched = stretch ? stretchNumberRange(anchor, range) : null;
    if (stretched === null) anchorRef.current = range;
    onSelect(stretched ?? numberRangeValue(range.series, range.from, range.to));
  };

  const all = facets ?? { blocks: [], none: null };
  const countsGoals = [...all.blocks, ...(all.none ? [all.none] : [])].some((f) => f.goalCount !== undefined);
  const narrowed = goalsOnly && countsGoals;
  const shown = narrowed ? numberFacetsInGoals(all, selection) : all;

  const blocks = shown.blocks.map((block) => ({
    ...block,
    id: `${block.series}${block.start}`,
    range: rangeOf(block.series, block.start, NUMBER_BLOCK_SIZE),
  }));
  const touched = new Set(
    blocks.filter((b) => selectionTouchesNumberRange(selection, b.range)).map((b) => b.id)
  );
  const { isOpen, toggle } = useOpenGroups(OPEN_RANGES_KEY, touched, selected ?? "");

  return (
    <>
      <RailAllRow label="All numbers" active={!selection} onClick={() => onSelect(null)} />
      {selection?.kind === "span" && (
        <RailSpanRow
          label={numberRangeLabel(selection)}
          hint="Back to all numbers"
          clearLabel="Clear the numbers"
          onClear={() => onSelect(null)}
        />
      )}
      {years !== null && (
        <RailSpanRow
          label={years}
          hint="Back to all years"
          clearLabel="Clear the years"
          // The rail's own choice said again: the screen drops what stood beside it.
          onClear={() => onSelect(selected)}
        />
      )}
      {narrowed && <RailGoalsNote>Goal numbers only</RailGoalsNote>}
      {isLoading && <RailNote>Loading…</RailNote>}

      {!isLoading &&
        blocks.map((block) => {
          const isWhole = selectsWholeNumberRange(selection, block.range);
          return (
            <RailGroup
              key={block.id}
              name={numberRangeLabel(block.range)}
              counts={block}
              aligned={countsGoals}
              isOpen={isOpen(block.id)}
              onToggle={() => toggle(block.id)}
              isWhole={isWhole}
              holdsSelection={!isWhole && touched.has(block.id)}
              onPick={(stretch) => pick(block.range, stretch)}
            >
              {block.parts.map((part) => {
                const range = rangeOf(block.series, part.start, NUMBER_PART_SIZE);
                return (
                  <RailRow
                    key={part.start}
                    label={numberRangeLabel(range)}
                    counts={part}
                    aligned={countsGoals}
                    indented
                    picked={selectsWholeNumberRange(selection, range)}
                    selected={selectionTouchesNumberRange(selection, range)}
                    onPick={(stretch) => pick(range, stretch)}
                  />
                );
              })}
            </RailGroup>
          );
        })}

      {!isLoading && shown.none && (
        <RailRow
          label="No number"
          counts={shown.none}
          aligned={countsGoals}
          bucket
          picked={selection?.kind === "none"}
          selected={selection?.kind === "none"}
          onPick={() => onSelect(NO_NUMBER_VALUE)}
        />
      )}

      {!isLoading && blocks.length === 0 && !shown.none && <RailNote>No numbers.</RailNote>}
    </>
  );
}
