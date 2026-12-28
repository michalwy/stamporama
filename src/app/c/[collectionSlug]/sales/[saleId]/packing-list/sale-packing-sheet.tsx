"use client";

import { useMemo } from "react";
import { formatItemNo } from "@/lib/item-number";
import {
  FREE_EXTRAS_KEY,
  LEFT_OUT_KEY,
  packingLookAlikeLines,
  parsePackingRowOrder,
  sortPackingList,
  type PackingFormatSummary,
  type PackingListData,
  type PackingListGroup,
  type PackingRowOrder,
} from "@/lib/packing-list";
import {
  PACKING_COLUMN,
  PackingSheet,
  TD,
  TH,
  type PackingColumnSpec,
} from "@/app/c/[collectionSlug]/shared/packing-sheet";
import { Icon } from "@/app/icons";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import { usePersistentString } from "@/app/c/[collectionSlug]/shared/lot-view-prefs";

// The sale's packing list (#330) as a column set over the shared sheet (#643). What was this file is
// now `shared/packing-sheet.tsx`; what stayed behind is the part that is actually a sale's — its
// columns, and the key its selection is remembered under.

// The enabled columns, stored as a comma-separated list of keys under one **global** key. A stored
// empty string is a real answer ("everything off"), which is why this isn't a set of booleans.
//
// The key is **versioned**: a stored list names the columns that existed when it was saved, so a
// column added later would silently never appear for anyone who had ever touched the chips. Bumping
// the suffix reinstates the defaults once — a row of chips is a few seconds to set again, whereas a
// number that never prints is invisible.
//
// `v2` and staying there: extracting the sheet moved no column of this one, so a bump would reset
// every collector's chips for a refactor they cannot see.
const PREF_KEY = "stamporama:packingList:columns:v2";

const COLUMNS: PackingColumnSpec[] = [
  PACKING_COLUMN.photo,
  PACKING_COLUMN.ref,
  PACKING_COLUMN.itemNo,
  PACKING_COLUMN.catalog,
  PACKING_COLUMN.area,
  PACKING_COLUMN.issue,
  PACKING_COLUMN.stamp,
  PACKING_COLUMN.condition,
  PACKING_COLUMN.certificate,
  PACKING_COLUMN.offerNo,
];

// Divided by sold set (#2187) a section no longer says which shelf it is, so every line says it: the
// location prints beside the ref, and neither can be turned off while the sheet is by set. The
// location is **not** one of the stored columns — a sheet by shelf prints it in its headings — so
// adding it here resets nobody's chips. Like the headings it prints the location's code (#2192).
const SET_COLUMNS: PackingColumnSpec[] = COLUMNS.flatMap((c) =>
  c.key === PACKING_COLUMN.ref.key ? [PACKING_COLUMN.location, c] : [c]
);
const SET_PINNED = [PACKING_COLUMN.location.key, PACKING_COLUMN.ref.key];

/** The free extras' own section on a sheet by shelf (#2838) is no shelf, so it prints the location
 *  beside the ref, as a sheet by set does. */
function locationSectionColumns(group: PackingListGroup, enabled: readonly PackingColumnSpec[]) {
  if (group.key !== FREE_EXTRAS_KEY || enabled.some((c) => c.key === PACKING_COLUMN.location.key)) return enabled;
  const at = enabled.findIndex((c) => c.key === PACKING_COLUMN.ref.key);
  if (at < 0) return enabled;
  return [...enabled.slice(0, at), PACKING_COLUMN.location, ...enabled.slice(at)];
}

// How the sheet is divided, remembered **globally** like the columns and for their reason: it is how
// this person packs, not a property of one sale.
const GROUP_BY_KEY = "stamporama:packingList:groupBy:v1";

// The *Issue format* switch (#2444), remembered the same way.
const ISSUE_FORMAT_KEY = "stamporama:packingList:issueFormat:v1";

// The *By issue format* box's switch (#2571), on by default and remembered the same way.
const FORMAT_SUMMARY_KEY = "stamporama:packingList:formatSummary:v1";

// The *Same-ref check* box's switch (#3379), on by default and remembered the same way. It hides the
// box only: the marks on the lines themselves stay, being part of the line.
const SAME_REF_NOTICE_KEY = "stamporama:packingList:sameRefNotice:v1";
// `setFlat` (#3368) is the sheet by set without the set headings, which take a printout's room: the
// sets follow one another, a heavier rule between them.
type GroupBy = "location" | "set" | "setFlat" | "card" | "none";
const GROUP_BY_OPTIONS: { value: GroupBy; label: string }[] = [
  { value: "location", label: "Location" },
  { value: "set", label: "Set" },
  { value: "setFlat", label: "Set, no headings" },
  { value: "card", label: "Card" },
  { value: "none", label: "None" },
];

// The order inside each section (#2838), and of the sets themselves (#3621), remembered the same way. `ref` is the walk the sheet always
// read in — by location, then ref — so nobody's sheet changes until they pick another.
const SORT_BY_KEY = "stamporama:packingList:sortBy:v1";
// Ref is location then ref, Issue date and Series fall back to the catalogue number — the user guide
// says so; a hint per button would be one line too many (`packingRowComparator`).
const SORT_BY_OPTIONS: { value: PackingRowOrder; label: string }[] = [
  { value: "ref", label: "Ref" },
  { value: "catalog", label: "Catalog no." },
  { value: "issueDate", label: "Issue date" },
  { value: "series", label: "Series" },
  { value: "itemNo", label: "Copy no." },
  { value: "packed", label: "As packed" },
];

function packedNote(group: PackingListGroup): string | null {
  // On a card everything is packed, and what is not in the parcel says so in its heading (#3719).
  if (group.card || group.key === LEFT_OUT_KEY) return null;
  return group.packedCount > 0 ? `${group.packedCount} packed` : null;
}

/** That a set went out on no offer (#2021), as the sale screen's line says — the heading names the
 *  offer of every other one (#2189). The free extras (#2408) are on no offer too, but their line's
 *  heading already says what they are (#2420). */
function setNote(group: PackingListGroup): string | null {
  const how = group.set?.freeExtra ? null : group.set?.onNoOffer ? "on no offer" : null;
  return [how, packedNote(group)].filter(Boolean).join(" · ") || null;
}

export function SalePackingSheet({
  collectionId,
  byLocation,
  bySet,
  byCard,
  undivided,
  formatSummary,
}: {
  collectionId: string;
  byLocation: PackingListData;
  bySet: PackingListData;
  /** By the card each copy was packed onto (#3719), named as the buyer may read it. */
  byCard: PackingListData;
  /** The sheet not divided (#2838): one section, the free extras apart as on the other two. */
  undivided: PackingListData;
  /** The sale's pieces by issue format — one count, whichever division the sheet is in. */
  formatSummary: PackingFormatSummary;
}) {
  const [stored, setGroupBy] = usePersistentString(GROUP_BY_KEY, "location");
  const groupBy: GroupBy = GROUP_BY_OPTIONS.find((o) => o.value === stored)?.value ?? "location";
  const flat = groupBy === "setFlat";
  const set = groupBy === "set" || flat;
  const card = groupBy === "card";
  const shelf = groupBy === "location";
  const [storedSort, setSortBy] = usePersistentString(SORT_BY_KEY, "ref");
  const sortBy = parsePackingRowOrder(storedSort);

  const source = set ? bySet : card ? byCard : shelf ? byLocation : undivided;
  const list = useMemo(() => sortPackingList(source, sortBy), [source, sortBy]);
  // The same lines whatever the division, so read off the one sheet every mode has (#3383).
  const crowded = useMemo(() => packingLookAlikeLines(undivided), [undivided]);

  const optionRows = [
    {
      label: "Group by",
      content: (
        <>
          <Segmented inline value={groupBy} onChange={setGroupBy} options={GROUP_BY_OPTIONS} />
          <SheetHint>
            {flat
              ? "Sets follow one another, a grey line between them; free extras come last."
              : card
                ? "Cards as packed in Packing mode; what is not in the parcel comes last."
                : "Free extras always print as their own section at the end."}
          </SheetHint>
        </>
      ),
    },
    {
      label: "Sort by",
      content: (
        <>
          <Segmented
            inline
            value={sortBy}
            onChange={setSortBy}
            options={SORT_BY_OPTIONS}
          />
          <SheetHint>{set ? "Within each set, and the sets by their first stamp." : "Within each section."}</SheetHint>
        </>
      ),
    },
  ];

  return (
    <PackingSheet
      collectionId={collectionId}
      list={list}
      // A sheet that is not by shelf says where each piece is on its own line (#2187, #2838).
      columns={shelf ? COLUMNS : SET_COLUMNS}
      pinnedColumns={shelf ? undefined : SET_PINNED}
      sectionColumns={shelf ? locationSectionColumns : undefined}
      sectionIcon={(group) => (group.key === FREE_EXTRAS_KEY ? "parcel" : null)}
      optionRows={optionRows}
      prefKey={PREF_KEY}
      issueFormatKey={ISSUE_FORMAT_KEY}
      formatSummary={{ summary: formatSummary, key: FORMAT_SUMMARY_KEY }}
      empty="Nothing to pack — this sale has no copies on it yet."
      headings={!flat}
      sameRefWarning
      notice={{
        content: crowded.length > 0 ? <SameRefNotice lines={crowded} /> : null,
        label: "Same-ref check",
        key: SAME_REF_NOTICE_KEY,
      }}
      groupIcon={set ? "offers" : card ? "parcel" : shelf ? "location" : "list"}
      tickTitle={(row) => (row.packed ? "Packed" : "Not packed")}
      groupNote={set ? setNote : packedNote}
      groupAside={set ? (group) => group.set?.price ?? null : undefined}
      groupSubline={set ? (group) => group.set?.numbers ?? null : undefined}
    />
  );
}

function SheetHint({ children }: { children: React.ReactNode }) {
  return <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>{children}</span>;
}

/**
 * The lines whose spot also holds other copies of their stamp (#3383), boxed above the first
 * division: the spot, the stamp, the copy to pack and the copies to leave there. Black and white only
 * — a heavy border and a drawn sign — so it reads the same on paper.
 */
function SameRefNotice({ lines }: { lines: ReturnType<typeof packingLookAlikeLines> }) {
  const cell: React.CSSProperties = { ...TD, padding: "0.2rem 0.5rem" };
  return (
    <section
      aria-label="Check these refs"
      className="print-unbroken"
      style={{
        display: "inline-block",
        verticalAlign: "top",
        margin: "1rem 0 0 1rem",
        padding: "0.5rem 0.75rem",
        border: "2px solid var(--color-text-primary)",
        borderRadius: "0.375rem",
      }}
    >
      <h2
        style={{
          ...TH,
          color: "var(--color-text-primary)",
          borderBottom: "none",
          padding: "0 0.5rem 0.25rem",
          margin: 0,
        }}
      >
        <Icon name="warning" size="sm" /> Same stamp twice on one ref — pack the right copy
      </h2>
      <table style={{ borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={{ ...TH, borderBottom: "none" }}>Ref</th>
            <th style={{ ...TH, borderBottom: "none" }}>Stamp</th>
            <th style={{ ...TH, borderBottom: "none" }}>Pack</th>
            <th style={{ ...TH, borderBottom: "none" }}>Leave</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.itemNo}>
              <td style={{ ...cell, fontWeight: 700, whiteSpace: "nowrap" }}>
                {line.location ? `${line.location} · ${line.ref}` : line.ref}
              </td>
              <td style={cell}>{line.catalog}</td>
              <td style={{ ...cell, fontWeight: 700, whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                {formatItemNo(line.itemNo)}
              </td>
              <td style={{ ...cell, fontVariantNumeric: "tabular-nums" }}>
                {line.lookAlikes.map(formatItemNo).join(", ")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
