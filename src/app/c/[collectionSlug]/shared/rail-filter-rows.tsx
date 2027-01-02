"use client";

import { useState } from "react";
import { Icon } from "@/app/icons";
import { GoalFacetMarkIcon } from "@/app/c/[collectionSlug]/goals/goal-facet-marks";
import { countGoalMark, countGoalText } from "@/lib/collecting-goal-facet-rules";
import { NumericInput } from "./numeric-input";
import { TextInput } from "./text-input";
import { Tooltip } from "./tooltip";
import { useCollapsedSet } from "./use-collapsed-set";

// The rows the rail's counted column is drawn with, the same for its years (#2553) and its catalogue
// numbers (#3822): a group that opens into rows, a row, the two rows above them and the From / To pair.

/** What every row of the column shares, a group's name and a row inside it alike. */
const ROW_STYLE: React.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  width: "100%",
  textAlign: "left",
  border: "none",
  cursor: "pointer",
  fontSize: "0.8125rem",
};

const COUNT_STYLE: React.CSSProperties = {
  flexShrink: 0,
  fontSize: "0.75rem",
  fontWeight: 400,
  color: "var(--color-text-muted)",
  fontVariantNumeric: "tabular-nums",
};

/** With goal marks drawn (#3169) the counts take one width, right-aligned, so the marks before them
 *  stand in one column whatever the number of digits. */
const ALIGNED_COUNT_STYLE: React.CSSProperties = {
  ...COUNT_STYLE,
  minWidth: "2.5rem",
  textAlign: "right",
};

const FIELD_STYLE: React.CSSProperties = {
  flex: 1,
  minWidth: 0,
  width: 0,
  padding: "0.3rem 0.4rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.3rem",
  fontSize: "0.8125rem",
  fontVariantNumeric: "tabular-nums",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-primary)",
};

const NAME_STYLE: React.CSSProperties = {
  minWidth: 0,
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

/** What a row counts: its rows, and of them those inside a speaking collecting goal (#3169). */
export interface RailCount {
  count: number;
  goalCount?: number;
}

/** The goal mark and the count at the end of a row. `aligned` while any row of the column has marks. */
function Count({ count, goalCount, aligned }: RailCount & { aligned: boolean }) {
  const mark = countGoalMark(count, goalCount);
  return (
    <>
      {mark && goalCount !== undefined && (
        <span style={{ marginLeft: "auto", display: "inline-flex" }}>
          <GoalFacetMarkIcon mark={mark} hint={countGoalText(count, goalCount)} />
        </span>
      )}
      <span style={aligned ? ALIGNED_COUNT_STYLE : COUNT_STYLE}>{count}</span>
    </>
  );
}

/** The handlers every clickable row shares. `picked` rows do nothing on a plain click (#843): the
 *  panel has its own *All …* row, so a second click never widens the list back to everything. */
function rowHandlers(lit: boolean, picked: boolean, onPick: (stretch: boolean) => void) {
  return {
    // A Shift-click would otherwise select the text of every row between the two clicks.
    onMouseDown: (e: React.MouseEvent<HTMLButtonElement>) => {
      if (e.shiftKey) e.preventDefault();
    },
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
      if (e.shiftKey) onPick(true);
      else if (!picked) onPick(false);
    },
    onMouseEnter: (e: React.MouseEvent<HTMLButtonElement>) => {
      if (!lit) e.currentTarget.style.background = "var(--color-bg-muted)";
    },
    onMouseLeave: (e: React.MouseEvent<HTMLButtonElement>) => {
      if (!lit) e.currentTarget.style.background = "transparent";
    },
  };
}

/** One row: a year, ten numbers, or the bucket of what has neither. */
export function RailRow({
  label,
  counts,
  aligned,
  indented = false,
  bucket = false,
  picked,
  selected,
  onPick,
}: {
  label: string;
  counts: RailCount;
  aligned: boolean;
  /** Under its group's name, past the arrow. */
  indented?: boolean;
  /** *No year*, *No number*. */
  bucket?: boolean;
  /** Chosen on its own, as against lying inside a span that is (#2258). */
  picked: boolean;
  selected: boolean;
  onPick: (stretch: boolean) => void;
}) {
  return (
    <button
      type="button"
      {...rowHandlers(selected, picked, onPick)}
      style={{
        ...ROW_STYLE,
        padding: indented ? "0.35rem 1rem 0.35rem 2.25rem" : "0.4rem 1rem",
        background: selected ? "var(--color-accent-soft)" : "transparent",
        fontWeight: selected ? 600 : 400,
        fontStyle: bucket ? "italic" : "normal",
        color: selected ? "var(--color-accent)" : "var(--color-text-secondary)",
      }}
    >
      <span style={NAME_STYLE}>{label}</span>
      <Count {...counts} aligned={aligned} />
    </button>
  );
}

/** A decade or a hundred (#2553, #3822): the name selects it whole, only the arrow opens it. */
export function RailGroup({
  name,
  counts,
  aligned,
  isOpen,
  onToggle,
  isWhole,
  holdsSelection,
  onPick,
  children,
}: {
  name: string;
  counts: RailCount;
  aligned: boolean;
  isOpen: boolean;
  onToggle: () => void;
  /** Selected whole. */
  isWhole: boolean;
  /** Marked, not filled: some of the selection is in here. */
  holdsSelection: boolean;
  onPick: (stretch: boolean) => void;
  children: React.ReactNode;
}) {
  const marked = isWhole || holdsSelection;
  const toggleText = isOpen ? `Close ${name}` : `Open ${name}`;
  return (
    <div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          paddingLeft: "0.5rem",
          background: isWhole ? "var(--color-accent-soft)" : "transparent",
        }}
      >
        <Tooltip content={toggleText} placement="bottom">
          <button
            type="button"
            aria-label={toggleText}
            aria-expanded={isOpen}
            onClick={onToggle}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: "1rem",
              height: "1rem",
              marginRight: "0.25rem",
              flexShrink: 0,
              padding: 0,
              border: "none",
              borderRadius: "2px",
              background: "transparent",
              color: "var(--color-text-muted)",
              cursor: "pointer",
            }}
          >
            <Icon name={isOpen ? "collapse" : "expand"} size="sm" />
          </button>
        </Tooltip>
        <button
          type="button"
          {...rowHandlers(isWhole, isWhole, onPick)}
          style={{
            ...ROW_STYLE,
            flex: 1,
            minWidth: 0,
            padding: "0.4rem 1rem 0.4rem 0",
            background: "transparent",
            fontWeight: marked ? 600 : 400,
            color: marked ? "var(--color-accent)" : "var(--color-text-secondary)",
          }}
        >
          <span style={NAME_STYLE}>{name}</span>
          <Count {...counts} aligned={aligned} />
        </button>
      </div>
      {isOpen && children}
    </div>
  );
}

/** *All years*, *All numbers*: the row that clears. */
export function RailAllRow({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={(e) => {
        if (!active) e.currentTarget.style.background = "var(--color-bg-muted)";
      }}
      onMouseLeave={(e) => {
        if (!active) e.currentTarget.style.background = "transparent";
      }}
      style={{
        display: "block",
        width: "100%",
        textAlign: "left",
        padding: "0.5rem 1rem",
        background: active ? "var(--color-accent-soft)" : "transparent",
        border: "none",
        borderBottom: "1px solid var(--color-border)",
        cursor: "pointer",
        fontSize: "0.875rem",
        fontWeight: active ? 600 : 400,
        color: active ? "var(--color-text-primary)" : "var(--color-text-secondary)",
      }}
    >
      {label}
    </button>
  );
}

/** The span in force, named, with its clear button. */
export function RailSpanRow({
  label,
  hint,
  clearLabel,
  onClear,
}: {
  label: string;
  hint: string;
  clearLabel: string;
  onClear: () => void;
}) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "0.5rem",
        padding: "0.4rem 0.5rem 0.4rem 1rem",
        background: "var(--color-accent-soft)",
        borderBottom: "1px solid var(--color-border)",
        fontSize: "0.8125rem",
        fontWeight: 600,
        color: "var(--color-accent)",
      }}
    >
      <span style={NAME_STYLE}>{label}</span>
      <Tooltip content={hint} placement="bottom">
        <button
          type="button"
          aria-label={clearLabel}
          onClick={onClear}
          style={{
            display: "inline-flex",
            flexShrink: 0,
            padding: "0.15rem",
            border: "none",
            borderRadius: "0.25rem",
            background: "transparent",
            color: "inherit",
            cursor: "pointer",
          }}
        >
          <Icon name="clear" size="sm" />
        </button>
      </Tooltip>
    </div>
  );
}

/** A line of the column that is not a row: loading, nothing here. */
export function RailNote({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ padding: "0.75rem 1rem", fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
      {children}
    </div>
  );
}

/** What a narrowing by *Only areas and years in goals* (#3169) leaves, said over the column. */
export function RailGoalsNote({ children }: { children: React.ReactNode }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.35rem",
        padding: "0.35rem 1rem",
        borderBottom: "1px solid var(--color-border)",
        fontSize: "0.75rem",
        color: "var(--color-accent)",
      }}
    >
      <Icon name="goals" size="sm" />
      {children}
    </div>
  );
}

/**
 * One end of the From / To pair (#2258). Commits when it is left — Tab, a click away, or Enter —
 * never while typing, so `19` on the way to `1945` narrows nothing. Emptied, the end is open; an
 * entry `read` refuses falls back to what is in force rather than sitting there looking like a bound.
 */
function BoundField<T>({
  ariaLabel,
  placeholder,
  text,
  digits,
  read,
  onCommit,
}: {
  ariaLabel: string;
  placeholder: string;
  /** The bound in force as the field shows it; empty for an open end. */
  text: string;
  /** The bound is digits alone. */
  digits: boolean;
  read: (text: string) => { value: T; text: string } | null;
  onCommit: (value: T | null) => void;
}) {
  const [draft, setDraft] = useState(text);
  // The bound changes from outside the field — a Shift-click, *All years*, another list — and the
  // draft follows it, adjusted during render as `NumberField` in the lot builder does.
  const [seen, setSeen] = useState(text);
  if (seen !== text) {
    setSeen(text);
    setDraft(text);
  }

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === "") {
      if (text !== "") onCommit(null);
      return;
    }
    const entry = read(trimmed);
    if (!entry) {
      setDraft(text);
      return;
    }
    setDraft(entry.text);
    if (entry.text !== text) onCommit(entry.value);
  };

  const field = {
    "aria-label": ariaLabel,
    placeholder,
    style: FIELD_STYLE,
    value: draft,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDraft(e.currentTarget.value),
    onBlur: (e: React.FocusEvent<HTMLInputElement>) => commit(e.currentTarget.value),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.currentTarget.blur();
      }
    },
  };
  return digits ? <NumericInput kind="number" inputMode="numeric" {...field} /> : <TextInput {...field} />;
}

/** The From / To pair. */
export function RailBounds<T>({
  noun,
  from,
  to,
  digits,
  read,
  onFrom,
  onTo,
}: {
  /** What a bound is, for a screen reader: *year*, *number*. */
  noun: string;
  from: string;
  to: string;
  digits: boolean;
  read: (text: string, end: "from" | "to") => { value: T; text: string } | null;
  onFrom: (value: T | null) => void;
  onTo: (value: T | null) => void;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0.3rem" }}>
      <BoundField ariaLabel={`From ${noun}`} placeholder="From" text={from} digits={digits} read={(t) => read(t, "from")} onCommit={onFrom} />
      <span style={{ color: "var(--color-text-muted)", fontSize: "0.8125rem" }}>–</span>
      <BoundField ariaLabel={`To ${noun}`} placeholder="To" text={to} digits={digits} read={(t) => read(t, "to")} onCommit={onTo} />
    </div>
  );
}

/**
 * Which groups are open (#2553). The collector's own opening and closing is remembered per browser,
 * under `storageKey`, as the set of *open* ones: every group starts closed. On top of it **the groups
 * the selection falls in are drawn open** — after a reload, when another list put the selection there,
 * and on every new pick. The collector can still close one: that holds until `selectionKey` changes,
 * and is not written down, so a group opened only because something in it was picked closes again.
 */
export function useOpenGroups(storageKey: string, touched: ReadonlySet<string>, selectionKey: string) {
  const { collapsed: storedOpen, toggle: flipStored } = useCollapsedSet(storageKey);
  const [closed, setClosed] = useState<{ key: string; ids: Set<string> }>({
    key: selectionKey,
    ids: new Set(),
  });
  // A new selection opens its groups again — adjusted during render, as a bound's field follows it.
  if (closed.key !== selectionKey) setClosed({ key: selectionKey, ids: new Set() });
  const closedNow = closed.key === selectionKey ? closed.ids : new Set<string>();
  const isOpen = (id: string) => storedOpen.has(id) || (touched.has(id) && !closedNow.has(id));
  const toggle = (id: string) => {
    const opening = !isOpen(id);
    if (opening !== storedOpen.has(id)) flipStored(id);
    if (touched.has(id)) {
      const ids = new Set(closedNow);
      if (opening) ids.delete(id);
      else ids.add(id);
      setClosed({ key: selectionKey, ids });
    }
  };
  return { isOpen, toggle };
}
