"use client";

import type {
  PackingFormatSummary,
  PackingListData,
  PackingListGroup,
  PackingListRow,
} from "@/lib/packing-list";
import {
  usePersistentString,
  usePersistentToggle,
} from "@/app/c/[collectionSlug]/shared/lot-view-prefs";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { PrintGroup } from "@/app/c/[collectionSlug]/shared/print-group";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { formatItemNo } from "@/lib/item-number";
import { formatEntityNo } from "@/lib/quick-jump";
import { CrowdedSpotLegend } from "@/app/c/[collectionSlug]/shared/crowded-spot-legend";
import { Icon, type IconName } from "@/app/icons";
import { THUMB_OBJECT_FIT } from "@/app/c/[collectionSlug]/inventory/photo-thumb";

// The packing sheet's body (#330): the sections plus the screen-only column picker.
// Which columns are printed is the collector's call — some pack by shelf ref alone, some want the
// picture — so each column is a chip that toggles it. The choice is stored **globally** (not per
// collection or per transaction): it describes how this person likes to pack, not a property of the
// data.
//
// **Shared between three printouts** (#643): a sale's packing list, a trade's packing checklist, and
// the parcel enclosure that goes in the envelope. What each one *is* is its column set, its division
// of the paper and — on the checklist — what a tick writes; all of it comes in as props, because the
// header, the tick box, the rows and the print behaviour are the same sheet in every case and a
// second copy of them would be a second sheet to keep in step.
//
// The column **preference key comes in with the columns**: a stored list names the columns that
// existed when it was saved, so each printout keeps its own key and its own versioning rather than
// three sheets fighting over one list of names that means something different in each.

export interface PackingCellContext {
  collectionId: string;
  /** The sheet's *Issue format* switch (#2444): print each row's issue format beside its catalogue
   *  number. */
  issueFormat: boolean;
  /** Mark the lines whose spot also holds other copies of their stamp (#3368, #3383) — a sale's
   *  packing list. */
  sameRefWarning?: boolean;
}

/** A line whose location and ref also hold other copies of its stamp (#3383), where the sheet marks
 *  them. */
function crowdedSpot(row: PackingListRow, ctx: PackingCellContext): boolean {
  return (ctx.sameRefWarning ?? false) && row.lookAlikes.length > 0;
}

/** What a marked line says on hover: which copies of the same stamp stay in the spot (#3383). */
function lookAlikeTitle(row: PackingListRow): string {
  return `Also on this ref: ${row.lookAlikes.map(formatItemNo).join(", ")} — same stamp, leave ${
    row.lookAlikes.length === 1 ? "it" : "them"
  }`;
}

export interface PackingColumnSpec {
  key: string;
  /** Chip label in the picker. */
  label: string;
  /** Column header on the sheet. */
  header: string;
  /** Shown when the collector has never chosen. */
  defaultOn: boolean;
  align?: "left" | "right" | "center";
  /** Columns whose value is short and shouldn't wrap (a ref, a count). */
  nowrap?: boolean;
  /** Figures, and therefore set in tabular figures so a column of them lines up digit under digit. */
  numeric?: boolean;
  /** Drawn heavier — the one column a row is *called by*. */
  strong?: boolean;
  /** The full-text hover hint for the cell, where the printed value is an abbreviation. */
  title?: (row: PackingListRow) => string | undefined;
  /** What the cell draws. The shared columns below carry their own; a printout adding a column of
   *  its own brings the renderer with it, so no switch anywhere has to know every sheet's columns. */
  render: (row: PackingListRow, ctx: PackingCellContext) => React.ReactNode;
}

const MUTED_DASH = <span style={{ color: "var(--color-text-muted)" }}>—</span>;

/**
 * The columns every packing sheet can draw, by key.
 *
 * Each printout composes its own array from these plus whatever is its own, in **print order** —
 * left to right, the walk-order of the eye: find the piece (photo, shelf ref, copy and catalog
 * number), then place it (area, series, name), then check its state.
 */
export const PACKING_COLUMN = {
  photo: {
    key: "photo",
    label: "Photo",
    header: "",
    defaultOn: true,
    align: "center",
    // A plain <img>, not the interactive `PhotoThumb`: the sheet is a printout, so there is no
    // carousel or lightbox to offer, and an inline image prints where a background would not.
    render: (row, ctx) =>
      row.photoId ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/collections/${ctx.collectionId}/photos/${row.photoId}/thumb`}
          alt=""
          style={{
            width: "2.5rem",
            height: "2.5rem",
            objectFit: THUMB_OBJECT_FIT,
            display: "block",
            margin: "0 auto",
            border: "1px solid var(--color-border)",
            borderRadius: "0.25rem",
          }}
        />
      ) : (
        MUTED_DASH
      ),
  },
  ref: {
    key: "ref",
    label: "Ref",
    header: "Ref",
    defaultOn: true,
    nowrap: true,
    numeric: true,
    // A spot shared with another copy of the stamp (#3383) prints its ref boxed and bold, in black and white, so
    // it reads as "check here" on paper as well as on screen.
    render: (row, ctx) =>
      row.locationRef == null ? (
        MUTED_DASH
      ) : crowdedSpot(row, ctx) ? (
        <span
          title={lookAlikeTitle(row)}
          style={{
            fontWeight: 700,
            padding: "0 0.25rem",
            border: "1.5px solid var(--color-text-primary)",
            borderRadius: "0.25rem",
          }}
        >
          {row.locationRef}
        </span>
      ) : (
        row.locationRef
      ),
  },
  location: {
    key: "location",
    label: "Location",
    header: "Location",
    defaultOn: true,
    render: (row) => row.location ?? MUTED_DASH,
  },
  // The copy's own internal number (#268/#474), beside the shelf ref: both are identifiers read off
  // the piece rather than descriptions of it, and this is the one written on the piece itself. One
  // number per row, since every copy is its own row (#2708).
  itemNo: {
    key: "itemNo",
    label: "Copy no.",
    header: "Copy",
    defaultOn: true,
    nowrap: true,
    numeric: true,
    render: (row) => formatItemNo(row.itemNo),
  },
  catalog: {
    key: "catalog",
    label: "Catalog",
    header: "Catalog",
    defaultOn: true,
    nowrap: true,
    strong: true,
    // A free extra (#2408) is marked where the row is named, so no column choice can drop the mark.
    // The issue format (#2444), when the sheet's switch is on, is printed beside the number as plain
    // text — no chip colour, so it reads the same in black and white. An ordinary stamp prints none.
    render: (row, ctx) => {
      const format = ctx.issueFormat ? row.issueFormat : null;
      if (!format && !row.freeExtra && !row.missing && !row.damaged) return row.catalog;
      return (
        <>
          {row.catalog}
          {format && (
            <>
              {" "}
              <Tooltip content={row.issueFormatName ?? format}>
                <span style={{ fontWeight: 500 }}>{format}</span>
              </Tooltip>
            </>
          )}
          {row.freeExtra && (
            <>
              {" "}
              <span style={{ fontWeight: 500, fontSize: "0.75em", color: "var(--color-text-secondary)" }}>
                (free)
              </span>
            </>
          )}
          {/* Found missing (#3162) or damaged (#3718): a word, so it reads in black and white too. */}
          {(row.missing || row.damaged) && (
            <>
              {" "}
              <span style={{ fontWeight: 700, fontSize: "0.75em", color: "var(--color-error)" }}>
                {row.missing ? "MISSING" : "DAMAGED"}
              </span>
            </>
          )}
        </>
      );
    },
  },
  area: {
    key: "area",
    label: "Area",
    header: "Area",
    defaultOn: true,
    render: (row) => row.areaPath ?? MUTED_DASH,
  },
  issue: {
    key: "issue",
    label: "Series",
    header: "Series",
    defaultOn: true,
    render: (row) => row.issueName ?? MUTED_DASH,
  },
  stamp: {
    key: "stamp",
    label: "Stamp",
    header: "Stamp",
    defaultOn: true,
    render: (row) => row.stampName ?? MUTED_DASH,
  },
  condition: {
    key: "condition",
    label: "Condition",
    header: "Cond.",
    defaultOn: true,
    nowrap: true,
    // A piece has no condition (#2383): its cell is the dash a missing value prints.
    title: (row) => row.conditionName ?? undefined,
    render: (row) => row.condition ?? MUTED_DASH,
  },
  certificate: {
    key: "certificate",
    label: "Certificate",
    header: "Cert.",
    defaultOn: true,
    render: (row) => row.certificateStatusName ?? MUTED_DASH,
  },
  // Which listing the line came through (#416/#474). Last, and after the piece is described: it is
  // what the line is quoted as in correspondence with the marketplace, not something read off a
  // shelf while packing.
  offerNo: {
    key: "offerNo",
    label: "Offer no.",
    header: "Offer",
    defaultOn: true,
    numeric: true,
    render: (row) => (row.offerNo == null ? MUTED_DASH : formatEntityNo(row.offerNo)),
  },
} satisfies Record<string, PackingColumnSpec>;

/** The default selection a column set implies, as the stored comma-separated list. */
export function defaultPackingColumns(columns: readonly PackingColumnSpec[]): string {
  return columns
    .filter((c) => c.defaultOn)
    .map((c) => c.key)
    .join(",");
}

/** A sheet's column heading and cell — exported for a printout that draws its own table from the
 *  same columns (the order summary, #2512), so the two read as one family on paper. */
export const TH: React.CSSProperties = {
  textAlign: "left",
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--color-text-muted)",
  borderBottom: "1px solid var(--color-border-strong)",
  padding: "0.25rem 0.5rem",
};

export const TD: React.CSSProperties = {
  fontSize: "0.8125rem",
  color: "var(--color-text-primary)",
  borderBottom: "1px solid var(--color-border)",
  padding: "0.3rem 0.5rem",
  // Rows vary in height (a thumbnail is taller than text, a long series name wraps), so every
  // cell centres against the tallest one rather than hanging from the top.
  verticalAlign: "middle",
};

const CHIP: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 500,
  padding: "0.125rem 0.5rem",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-page)",
  whiteSpace: "nowrap",
  cursor: "pointer",
};

/** The caption of a row of screen-only chips (*Columns*, a sheet's own *Group by*). */
export function SheetChipsLabel({ children }: { children: React.ReactNode }) {
  return (
    <span
      style={{
        fontSize: "0.6875rem",
        fontWeight: 600,
        color: "var(--color-text-muted)",
        textTransform: "uppercase",
        letterSpacing: "0.04em",
      }}
    >
      {children}
    </span>
  );
}

const OPTIONS_PANEL: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "max-content 1fr",
  alignItems: "center",
  gap: "0.625rem 1rem",
  margin: "1rem 0 0",
  padding: "0.75rem 1rem",
  border: "1px solid var(--color-border)",
  borderRadius: "0.625rem",
  background: "var(--color-bg-elevated)",
};

/** One row of a sheet's options panel (#2838): its caption, then its controls on one wrapping line. */
export function SheetOptionRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <SheetChipsLabel>{label}</SheetChipsLabel>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>{children}</div>
    </>
  );
}

/** The thin rule between two groups of screen-only chips. */
export function SheetChipsDivider() {
  return <span style={{ width: "1px", height: "1rem", background: "var(--color-border)", margin: "0 0.25rem" }} />;
}

/** One screen-only toggle chip over the sheet — a column, or a sheet's own switch. */
export function SheetChip({
  on,
  disabled = false,
  onClick,
  children,
}: {
  on: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      style={{
        ...CHIP,
        cursor: disabled ? "default" : "pointer",
        fontWeight: on ? 600 : 500,
        color: on ? "var(--color-accent)" : "var(--color-text-secondary)",
        borderColor: on ? "var(--color-accent)" : "var(--color-border)",
        background: on ? "var(--color-accent-soft)" : "var(--color-bg-page)",
      }}
    >
      {children}
    </button>
  );
}

const BOX: React.CSSProperties = {
  display: "inline-block",
  width: "0.9rem",
  height: "0.9rem",
  lineHeight: "0.85rem",
  fontSize: "0.75rem",
  textAlign: "center",
  border: "1px solid var(--color-text-secondary)",
  borderRadius: "0.125rem",
};

export interface PackingSheetProps {
  collectionId: string;
  list: PackingListData;
  /** This printout's columns, in print order. */
  columns: readonly PackingColumnSpec[];
  /** Columns printed whatever the stored selection says — their chip is drawn on and cannot be
   *  pressed. For a division that no longer says what the column does (a sale by set, #2187, has no
   *  shelf in its headings). The stored selection is left alone, so leaving that division restores
   *  the collector's own choice. */
  pinnedColumns?: readonly string[];
  /** Screen-only option rows drawn at the head of the options panel, above *Show* and *Columns* — a
   *  sheet's own switches (#2187, #2838), each captioned by its label. */
  optionRows?: readonly { label: string; content: React.ReactNode }[];
  /** The columns one division prints, where they differ from the sheet's — the free extras on a
   *  sheet by shelf name no shelf in their heading, so they print the location (#2838). */
  sectionColumns?: (group: PackingListGroup, enabled: readonly PackingColumnSpec[]) => readonly PackingColumnSpec[];
  /** The heading's icon for one division, where it differs from {@link groupIcon}. */
  sectionIcon?: (group: PackingListGroup) => IconName | null;
  /** Where this printout's column selection is remembered. **Versioned** by the caller: a stored
   *  list names the columns that existed when it was saved, so a column added later would silently
   *  never appear for anyone who had ever touched the chips. */
  prefKey: string;
  /** Where this printout's *Issue format* switch (#2444) is remembered — off until the collector
   *  turns it on, and kept per printout, globally, as the columns are. */
  issueFormatKey: string;
  /** The sheet's pieces counted by issue format (#2571), drawn as a box above the first division,
   *  and where its *By issue format* switch is remembered — on until the collector turns it off.
   *  Absent where the printout is not used for packing (the parcel enclosure). */
  formatSummary?: { summary: PackingFormatSummary; key: string };
  /** Said in place of the table when there is nothing on the transaction to print. */
  empty: string;
  /** The heading's icon — the shelf for a walk-order sheet, the transaction's own division for a
   *  sheet divided by that. */
  groupIcon?: IconName;
  /**
   * What the tick boxes show.
   *
   * `source` prints what is already ticked in the app — packed on a sale (#192), fulfilled on a
   * trade line (#642). `blank` prints them all empty: a sheet somebody **else** ticks as they unpack
   * has nothing to learn from the sender's own ticks.
   */
  ticks?: "source" | "blank";
  /** Hover hint on the box, per row. */
  tickTitle?: (row: PackingListRow) => string;
  /** Screen-only: flip this row at source. Absent leaves the box a paper snapshot. */
  onTick?: (row: PackingListRow) => void;
  /** Screen-only row menu (`⋮`), the one place a row's actions live. */
  rowActions?: (row: PackingListRow) => RowAction[];
  /** The row a write is in flight for, drawn inert while it is. */
  busyKey?: string | null;
  /** A word under the heading's counts, per division — what a sheet wants to say about a section
   *  that is not a copy count. */
  groupNote?: (group: PackingListGroup) => string | null;
  /** Drawn at the heading's far end, per division — a figure the division is matched by (a sold
   *  set's price, #2187). */
  groupAside?: (group: PackingListGroup) => string | null;
  /** A muted line under the heading, cut to one line — a sold set's catalogue numbers (#2189). */
  groupSubline?: (group: PackingListGroup) => string | null;
  /** Drawn under a row, spanning the table — a verdict's reason, a remark. */
  rowNote?: (row: PackingListRow) => string | null;
  /** Print the divisions' headings (the default). Off (#3368), the divisions follow one another in
   *  one table under one column header, each after the first opening with a heavier rule. */
  headings?: boolean;
  /** Mark every line whose location and ref hold more than one stamp of the sheet (#3368). */
  sameRefWarning?: boolean;
  /** Drawn beside the format summary, above the first division — a warning the whole sheet carries —
   *  with its own chip under *Show* (#3379), labelled `label` and remembered under `key`, on until the
   *  collector turns it off. The chip is drawn only while there is something to show. */
  notice?: { content: React.ReactNode | null; label: string; key: string };
}

export function PackingSheet({
  collectionId,
  list,
  columns,
  pinnedColumns = [],
  optionRows = [],
  sectionColumns,
  sectionIcon,
  prefKey,
  issueFormatKey,
  formatSummary,
  empty,
  groupIcon = "location",
  ticks = "source",
  tickTitle,
  onTick,
  rowActions,
  busyKey,
  groupNote,
  groupAside,
  groupSubline,
  rowNote,
  headings = true,
  sameRefWarning = false,
  notice,
}: PackingSheetProps) {
  const [raw, setRaw] = usePersistentString(prefKey, defaultPackingColumns(columns));
  const [issueFormat, setIssueFormat] = usePersistentToggle(issueFormatKey, false);
  // The key is only a fallback's: a hook cannot be called conditionally, and a sheet without the box
  // never reads the value.
  const [byFormat, setByFormat] = usePersistentToggle(formatSummary?.key ?? `${issueFormatKey}:byFormat`, true);
  // As above: a fallback key for a sheet that has no notice.
  const [showNotice, setShowNotice] = usePersistentToggle(notice?.key ?? `${issueFormatKey}:notice`, true);
  const selected = new Set(raw.split(",").filter(Boolean));
  const pinned = new Set(pinnedColumns);
  const enabled = columns.filter((c) => selected.has(c.key) || pinned.has(c.key));

  /** Flip one column, rewriting the stored list in the sheet's own column order. A pinned column is
   *  written as it was stored, not as it prints. */
  function toggle(key: string) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setRaw(
      columns
        .filter((c) => next.has(c.key))
        .map((c) => c.key)
        .join(",")
    );
  }

  if (list.groups.length === 0) {
    return <p style={{ fontSize: "0.875rem", color: "var(--color-text-muted)" }}>{empty}</p>;
  }

  return (
    <>
      {/* The options panel (#2838): one labelled row per kind of option, the captions in one column,
          so a choice of one (a sheet's segmented switches) and a set of on/off chips never share a
          wrapping line. Screen-only. */}
      <div className="no-print" style={OPTIONS_PANEL}>
        {optionRows.map((row) => (
          <SheetOptionRow key={row.label} label={row.label}>
            {row.content}
          </SheetOptionRow>
        ))}
        <SheetOptionRow label="Show">
          {formatSummary && (
            <SheetChip on={byFormat} onClick={() => setByFormat(!byFormat)}>
              {byFormat && <Icon name="check" size="xs" />} Format summary
            </SheetChip>
          )}
          {notice?.content != null && (
            <SheetChip on={showNotice} onClick={() => setShowNotice(!showNotice)}>
              {showNotice && <Icon name="check" size="xs" />} {notice.label}
            </SheetChip>
          )}
          <SheetChip on={issueFormat} onClick={() => setIssueFormat(!issueFormat)}>
            {issueFormat && <Icon name="check" size="xs" />} Issue format beside catalog no.
          </SheetChip>
        </SheetOptionRow>
        <SheetOptionRow label="Columns">
          {columns.map((column) => {
            const locked = pinned.has(column.key);
            const on = locked || selected.has(column.key);
            return (
              <SheetChip key={column.key} on={on} disabled={locked} onClick={() => toggle(column.key)}>
                {on && <Icon name="check" size="xs" />} {column.label}
              </SheetChip>
            );
          })}
        </SheetOptionRow>
      </div>

      {formatSummary && byFormat && <FormatSummaryBox summary={formatSummary.summary} />}
      {notice != null && showNotice && notice.content}
      {sameRefWarning && <CrowdedSpotLegend groups={list.groups} />}

      {!headings && (
        <FlatSheet
          ctx={{ collectionId, issueFormat, sameRefWarning }}
          groups={list.groups}
          columns={enabled}
          ticks={ticks}
          tickTitle={tickTitle}
          onTick={onTick}
          rowActions={rowActions}
          busyKey={busyKey}
          rowNote={rowNote}
        />
      )}
      {headings && list.groups.map((group) => (
        <PackingSection
          key={group.key}
          ctx={{ collectionId, issueFormat, sameRefWarning }}
          icon={sectionIcon?.(group) ?? groupIcon}
          group={group}
          columns={sectionColumns ? sectionColumns(group, enabled) : enabled}
          ticks={ticks}
          tickTitle={tickTitle}
          onTick={onTick}
          rowActions={rowActions}
          busyKey={busyKey}
          groupNote={groupNote}
          groupAside={groupAside}
          groupSubline={groupSubline}
          rowNote={rowNote}
        />
      ))}
    </>
  );
}

/**
 * The sheet's pieces by issue format (#2571), under the header on the first page. Every line has a
 * box, the total's included, and they **always print empty**: the box is for the last count by hand
 * once the parcel is packed, kind by kind, not a reflection of the copies ticked in the app. Plain
 * text only, so it reads the same in black and white.
 */
function FormatSummaryBox({ summary }: { summary: PackingFormatSummary }) {
  const cell: React.CSSProperties = { ...TD, padding: "0.2rem 0.5rem" };
  const count: React.CSSProperties = {
    ...cell,
    textAlign: "right",
    fontVariantNumeric: "tabular-nums",
    paddingLeft: "1.5rem",
  };
  return (
    <section
      aria-label="By issue format"
      className="print-unbroken"
      style={{
        display: "inline-block",
        margin: "1rem 0 0",
        padding: "0.5rem 0.75rem",
        border: "1px solid var(--color-border-strong)",
        borderRadius: "0.375rem",
      }}
    >
      <h2 style={{ ...TH, borderBottom: "none", padding: "0 0.5rem 0.25rem", margin: 0 }}>By issue format</h2>
      <table style={{ borderCollapse: "collapse" }}>
        <tbody>
          {summary.lines.map((line) => (
            <tr key={line.key}>
              <td style={{ ...cell, textAlign: "center" }}>
                <span style={BOX} />
              </td>
              <td style={cell}>
                {line.label}
                {line.abbreviation && ` (${line.abbreviation})`}
              </td>
              <td style={count}>{line.count}</td>
            </tr>
          ))}
          <tr>
            <td style={{ ...cell, textAlign: "center", borderBottom: "none" }}>
              <span style={BOX} />
            </td>
            <td style={{ ...cell, borderBottom: "none", fontWeight: 600 }}>Total pieces</td>
            <td style={{ ...count, borderBottom: "none", fontWeight: 600 }}>{summary.total}</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}

interface SectionProps {
  ctx: PackingCellContext;
  icon: IconName;
  group: PackingListGroup;
  columns: readonly PackingColumnSpec[];
  ticks: "source" | "blank";
  tickTitle?: (row: PackingListRow) => string;
  onTick?: (row: PackingListRow) => void;
  rowActions?: (row: PackingListRow) => RowAction[];
  busyKey?: string | null;
  groupNote?: (group: PackingListGroup) => string | null;
  groupAside?: (group: PackingListGroup) => string | null;
  groupSubline?: (group: PackingListGroup) => string | null;
  rowNote?: (row: PackingListRow) => string | null;
}

/** One division as a section: its heading, then its copies as tick rows. */
function PackingSection({ ctx, icon, group, columns, groupNote, groupAside, groupSubline, ...rest }: SectionProps) {
  const note = groupNote?.(group) ?? null;
  return (
    <PrintGroup
      heading={{
        title: (
          <>
            <Icon name={icon} size="sm" /> {group.location}
          </>
        ),
        meta: `${group.copyCount} ${group.copyCount === 1 ? "copy" : "copies"}${note ? ` · ${note}` : ""}`,
        aside: groupAside?.(group) ?? null,
        subline: groupSubline?.(group) ?? null,
      }}
      columns={columns.length + (rest.rowActions ? 2 : 1)}
      columnHeader={<ColumnHeader columns={columns} rowActions={!!rest.rowActions} />}
    >
      {group.rows.map((r) => (
        <CopyRow key={r.key} ctx={ctx} row={r} columns={columns} {...rest} />
      ))}
    </PrintGroup>
  );
}

function ColumnHeader({ columns, rowActions }: { columns: readonly PackingColumnSpec[]; rowActions: boolean }) {
  return (
    <tr>
      {/* The tick box is the point of the sheet, so it is never optional. */}
      <th style={TH} aria-label="Ticked" />
      {columns.map((c) => (
        <th key={c.key} style={{ ...TH, textAlign: c.align ?? "left", whiteSpace: "nowrap" }}>
          {c.header}
        </th>
      ))}
      {rowActions && <th className="no-print" style={TH} aria-label="Row actions" />}
    </tr>
  );
}

/**
 * The sheet without division headings (#3368): one table, its column header repeated on every page
 * by the browser as any `<thead>` is, and the divisions in their order — each after the first opening
 * with a heavier rule, so a parcel's sets still read apart without a heading's height between them.
 */
function FlatSheet({
  groups,
  ...rest
}: Omit<SectionProps, "group" | "icon" | "groupNote" | "groupAside" | "groupSubline"> & {
  groups: readonly PackingListGroup[];
}) {
  return (
    <section style={{ marginTop: "1.25rem" }}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <ColumnHeader columns={rest.columns} rowActions={!!rest.rowActions} />
        </thead>
        <tbody>
          {groups.flatMap((group, g) =>
            group.rows.map((r, i) => (
              <CopyRow key={`${group.key}|${r.key}`} row={r} divider={g > 0 && i === 0} {...rest} />
            ))
          )}
        </tbody>
      </table>
    </section>
  );
}

function CopyRow({
  ctx,
  row,
  columns,
  ticks,
  tickTitle,
  onTick,
  rowActions,
  busyKey,
  rowNote,
  divider = false,
}: Omit<SectionProps, "group" | "icon" | "groupNote" | "groupAside" | "groupSubline"> & {
  row: PackingListRow;
  /** The first line of a division on a sheet without headings (#3368): a stronger rule above it. */
  divider?: boolean;
}) {
  const checked = ticks === "source" && row.packed;
  const crowded = crowdedSpot(row, ctx);
  // Borders print where background tints do not, so the division's rule and the crowded spot's bar
  // are both drawn as borders (#3368). Both are grey and thin: black, thick rules read too heavy on
  // paper (#3381); the strong border colour still stands out against the light row rules.
  const cell: React.CSSProperties = divider ? { ...TD, borderTop: "1.5px solid var(--color-border-strong)" } : TD;
  const busy = busyKey === row.key;
  const actions = rowActions?.(row) ?? null;
  const note = rowNote?.(row) ?? null;
  const span = columns.length + (actions ? 2 : 1);
  return (
    <>
      <tr>
        <td
          style={{
            ...cell,
            textAlign: "center",
            whiteSpace: "nowrap",
            borderLeft: crowded ? "2px solid var(--color-border-strong)" : undefined,
          }}
          title={crowded ? `Check the copy number — ${lookAlikeTitle(row)}` : tickTitle?.(row)}
        >
          {/* A drawn box rather than a real checkbox: this is paper, and a box prints reliably
              where form controls and background tints do not. On screen the same box is the
              **fastest gesture on the sheet** where the caller gives it something to write —
              packing is where a line is answered for, so it is answered for here. */}
          {onTick ? (
            <button
              type="button"
              aria-pressed={checked}
              aria-label={tickTitle?.(row) ?? "Tick this line"}
              disabled={busy}
              onClick={() => onTick(row)}
              style={{
                ...BOX,
                padding: 0,
                background: "transparent",
                cursor: busy ? "progress" : "pointer",
                opacity: busy ? 0.5 : 1,
              }}
            >
              {checked && <Icon name="check" size="xs" />}
            </button>
          ) : (
            <span style={BOX}>{checked && <Icon name="check" size="xs" />}</span>
          )}
          {/* A drawn sign, not a colour, so it survives a black-and-white print (#3368). */}
          {crowded && (
            <>
              {" "}
              <Icon name="warning" size="sm" title={lookAlikeTitle(row)} />
            </>
          )}
        </td>
        {columns.map((c) => (
          <td
            key={c.key}
            style={{
              ...cell,
              textAlign: c.align ?? "left",
              fontVariantNumeric: c.numeric ? "tabular-nums" : undefined,
              fontWeight: c.strong ? 600 : undefined,
              whiteSpace: c.nowrap ? "nowrap" : undefined,
            }}
            title={c.title?.(row)}
          >
            {c.render(row, ctx)}
          </td>
        ))}
        {actions && (
          <td className="no-print" style={{ ...cell, textAlign: "right" }}>
            {actions.length > 0 && <RowActionsMenu actions={actions} ariaLabel="Line actions" />}
          </td>
        )}
      </tr>
      {note && (
        <tr>
          <td />
          <td
            colSpan={span - 1}
            style={{
              ...TD,
              paddingTop: 0,
              fontSize: "0.75rem",
              color: "var(--color-text-muted)",
              fontStyle: "italic",
            }}
          >
            {note}
          </td>
        </tr>
      )}
    </>
  );
}
