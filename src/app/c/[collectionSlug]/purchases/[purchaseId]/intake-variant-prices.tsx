"use client";

import { catalogPriceMarkInput } from "@/lib/catalog-price-mark";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { DialogSecondaryButton } from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { InfoHint } from "@/app/c/[collectionSlug]/shared/info-hint";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { useVariantPriceGrid } from "@/app/c/[collectionSlug]/shared/use-variant-price-grid";
import {
  LS_VARIANT_PRICES_CLOSED,
  readLast,
  writeLast,
} from "@/app/c/[collectionSlug]/shared/add-copy-defaults";
import { variantGridRestriction } from "@/lib/intake-catalog-value";
import {
  cellMark,
  cellWriteValue,
  derivedCellAmount,
  lowestVariantAmount,
  rolledUpCellMark,
  settleCellInput,
  shownCellAmount,
  summarizeUmbrellaCell,
  variantDescendantMap,
  unsettledRowStampId,
  variantPriceCellKey,
  type UmbrellaCellSummary,
} from "@/lib/variant-price-cells";
import type {
  VariantPriceGridData,
  VariantPriceRow,
  VariantPriceScope,
} from "@/lib/variant-prices";

/**
 * *An umbrella's variant prices, in the identification step itself* (#1337) — the section that
 * replaced #1317's **Price variants…** button.
 *
 * #1317 put #618's grid one press away, and every tile landing on an umbrella then meant opening a
 * second dialog, typing and closing it, with the figures out of sight of the rest of the step. The
 * catalogue page open at an umbrella prices each variant, so each variant gets a price field here,
 * down the tree and indented as the tree is, narrowed exactly as #1317 narrowed the grid: the step's
 * condition, certificate **and** format, on the primary catalogue's latest edition (the grid's
 * default). A change of any of the three re-narrows it, since the cells are read off the axes on
 * every render.
 *
 * **The heading carries what matters while the section is closed**: the umbrella's value — its own
 * recorded figure, else the lowest of its variants', the grid's locked-row rule (#627, #238) — and
 * how many variants still have none. Both follow the typing, off `summarizeUmbrellaCell`, which is
 * the grid's own arithmetic rather than a second statement of it. Whether it was last left open is
 * remembered per collection, so a run of umbrellas does not cost a click each.
 *
 * **Umbrella rows are not editable** — the stamp being identified and any intermediate umbrella
 * below it. An umbrella that **can also be the main type** (#2873) is the exception (#3202): its own
 * row is the main type's price, drawn with a field and labelled *main type*, above its *unsettled*
 * row, and the heading then shows the main type's price — what the copy, filed as the main type by
 * default, is worth — and counts the main type with the variants. Their value follows from their variants; the unlock that records an umbrella's own
 * override (#616) stays in the full grid, which the heading still opens for every other condition,
 * certificate and format.
 *
 * **Saving is #1317's**: each price is written as its field is left, independently of the
 * identification — a catalogue price is a fact about a stamp (#593), so cancelling the tile takes
 * nothing back. A figure still in a field when the dialog goes away (Escape closes it without a
 * blur) is written on the way out for the same reason.
 *
 * **Tab walks the variant prices and nothing else** (#626): the umbrella rows are text, not
 * controls, and the full-grid button sits in the heading, so the browser's own order goes from one
 * price to the next. **Enter** writes the field and then submits the step, which is what Enter in
 * the one catalogue-value field does — and only once the write is in, so a refusal stays on screen.
 *
 * **The quick catalogue-value dialog draws the same section** (#1901) when the copy it was opened on
 * is an umbrella: `pinnedOpen`, since there the section is the whole dialog rather than a part of a
 * step, and `flush` plus `onWritten`, so that dialog's **Done** writes what is still in a field and
 * then refreshes the screen behind it only when something was written.
 */

/** What the dialog's focus claim reaches for (#534): see {@link IntakeVariantPricesSection}. */
export interface IntakeVariantPricesHandle {
  /** Put the cursor in the first variant price, or on the heading while the section is closed. Once
   *  the tree is read — until then the claim waits for it. */
  claimFocus: () => void;
  /** Write every field typed into and not yet left — true once all of them are in, false when any
   *  was refused (the refusal stays under the section, and the field stays queued for the next try). */
  flush: () => Promise<boolean>;
}

interface Axes {
  conditionId: string;
  certId: string | null;
  formatId: string | null;
}

export const IntakeVariantPricesSection = forwardRef<
  IntakeVariantPricesHandle,
  {
    collectionId: string;
    stampId: string;
    conditionId: string;
    certificateStatusId: string;
    /** The step's format, blank for a single. */
    formatId: string;
    /** All three axes the section is narrowed to, worded by the dialog — for the inputs' names. */
    subjectLabel: string;
    /** The same, drawn: the condition and certificate as their chips, the format as a word (#1657). */
    subject: React.ReactNode;
    disabled: boolean;
    /** Always open, with no fold — for the quick catalogue-value dialog, where nothing else is on
     *  screen to fold it away for (#1901). The remembered fold is neither read nor written. */
    pinnedOpen?: boolean;
    /** Told after each price that reaches the server, from a field or from the full grid. */
    onWritten?: () => void;
  }
>(function IntakeVariantPricesSection(
  {
    collectionId,
    stampId,
    conditionId,
    certificateStatusId,
    formatId,
    subjectLabel,
    subject,
    disabled,
    pinnedOpen = false,
    onWritten,
  },
  ref
) {
  const scope: VariantPriceScope = useMemo(
    () => ({ kind: "stamp", stampId, subtree: true }),
    [stampId]
  );
  const { data: grid, refetch } = useQuery({
    queryKey: ["intakeVariantPrices", stampId] as const,
    queryFn: async () => {
      const { getVariantPriceGridAction } = await import("@/app/actions/variant-prices");
      const r = await getVariantPriceGridAction(collectionId, scope);
      if (r.status === "error") throw new Error(r.message);
      return r.grid;
    },
    staleTime: 0,
    gcTime: 0,
  });
  // Written from the full grid: what this section holds is stale once it closes having saved.
  const fullGrid = useVariantPriceGrid({
    collectionId,
    onSaved: () => {
      void refetch();
      onWritten?.();
    },
  });

  const [foldedOpen, setOpen] = useState(
    () => pinnedOpen || readLast(LS_VARIANT_PRICES_CLOSED, collectionId) === ""
  );
  const open = pinnedOpen || foldedOpen;
  const toggle = () => {
    const next = !open;
    setOpen(next);
    writeLast(LS_VARIANT_PRICES_CLOSED, collectionId, next ? "" : "closed");
  };

  // What the server holds and what is on screen, as in the grid: they part company only between a
  // keystroke and the write that follows it. Re-seeded whenever a new payload arrives — the render
  // that receives it, not an effect a render later.
  const [seeded, setSeeded] = useState<VariantPriceGridData | undefined>(undefined);
  const [saved, setSaved] = useState<Map<string, string>>(() => new Map());
  const [values, setValues] = useState<Map<string, string>>(() => new Map());
  const [errors, setErrors] = useState<Map<string, string>>(() => new Map());
  if (grid && grid !== seeded) {
    const map = new Map<string, string>();
    for (const p of grid.prices) {
      map.set(
        variantPriceCellKey(
          p.stampId,
          p.catalogEditionId,
          p.conditionId,
          p.certificateStatusId,
          p.formatId
        ),
        p.mark ? catalogPriceMarkInput(p.mark) : p.amount
      );
    }
    setSeeded(grid);
    setSaved(map);
    setValues(new Map(map));
    setErrors(new Map());
  }

  const editionId = grid?.defaultEditionId ?? null;
  const edition = grid?.editions.find((e) => e.editionId === editionId) ?? null;
  const restriction = variantGridRestriction(conditionId, certificateStatusId, formatId);
  const axes: Axes | null = restriction
    ? {
        conditionId: restriction.conditionId,
        certId: restriction.certificateStatusId,
        formatId: restriction.formatId,
      }
    : null;
  const keyOf = (id: string, a: Axes, format: string | null = a.formatId) =>
    variantPriceCellKey(id, editionId ?? "", a.conditionId, a.certId, format);

  const factorFor = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of grid?.formatFactors ?? []) {
      map.set(`${f.stampId}~${f.formatId}~${f.conditionId}`, f.factor);
    }
    return map;
  }, [grid]);
  const descendants = useMemo(() => variantDescendantMap(grid?.rows ?? []), [grid]);

  const derivedFor = (id: string, a: Axes): string | null =>
    a.formatId
      ? derivedCellAmount(
          values.get(keyOf(id, a, null)) ?? "",
          factorFor.get(`${id}~${a.formatId}~${a.conditionId}`)
        )
      : null;
  const amountOf = (id: string, a: Axes): number | null => {
    const own = values.get(keyOf(id, a)) ?? "";
    return shownCellAmount(own, own.trim() === "" ? derivedFor(id, a) : null);
  };
  /** The mark a cell holds as drawn (#1615): its own, or a marked single's on a format. */
  const markOf = (id: string, a: Axes) => {
    const own = values.get(keyOf(id, a)) ?? "";
    return cellMark(own.trim() === "" ? (derivedFor(id, a) ?? "") : own);
  };

  const summary =
    grid && axes && editionId
      ? summarizeUmbrellaCell({
          rows: grid.rows,
          umbrellaId: stampId,
          own: values.get(keyOf(stampId, axes)) ?? "",
          amountOf: (id) => amountOf(id, axes),
          markOf: (id) => markOf(id, axes),
        })
      : null;

  // Every cell typed into and not yet written, with the axes it was typed under — what the unmount
  // below writes when the dialog goes away without the field being left.
  const dirty = useRef(new Map<string, { stampId: string; axes: Axes; raw: string }>());
  const editionRef = useRef(editionId);
  useEffect(() => {
    editionRef.current = editionId;
  }, [editionId]);

  /** One cell's write — the grid's `commit`, at the step's axes. True when it is settled: written,
   *  or nothing to write. */
  async function commit(id: string, a: Axes, raw: string): Promise<boolean> {
    if (!editionId) return false;
    const key = keyOf(id, a);
    dirty.current.delete(key);
    const typed = raw.trim();
    const normalized = settleCellInput(typed);
    if (normalized !== typed) setIn(setValues, key, normalized);
    if (normalized === (saved.get(key) ?? "")) return true;
    setIn(setErrors, key, undefined);
    const r = await writeCell(collectionId, id, editionId, a, normalized);
    if (r !== null) {
      setIn(setErrors, key, r);
      // Still owed: the next flush, or the way out, tries it again.
      dirty.current.set(key, { stampId: id, axes: a, raw: normalized });
      return false;
    }
    setIn(setSaved, key, normalized === "" ? undefined : normalized);
    onWritten?.();
    return true;
  }

  /** Every queued field written, one after another — the quick dialog's Done (#1901). */
  async function flush(): Promise<boolean> {
    let settled = true;
    for (const { stampId: id, axes: a, raw } of [...dirty.current.values()]) {
      if (!(await commit(id, a, raw))) settled = false;
    }
    return settled;
  }

  // The way out that is not a blur: Escape, Back or a submit unmount the dialog with the caret still
  // in a field, and the figure in it was read off the catalogue all the same.
  useEffect(() => {
    const pending = dirty.current;
    return () => {
      const ed = editionRef.current;
      if (!ed) return;
      for (const { stampId: id, axes: a, raw } of pending.values()) {
        void writeCell(collectionId, id, ed, a, settleCellInput(raw));
      }
    };
  }, [collectionId]);

  /** Enter: write the field, then submit the step as Enter in any of its fields would — unless its
   *  submit is disabled, which is when implicit submission would not happen either. */
  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>, id: string, a: Axes) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const form = e.currentTarget.form;
    void commit(id, a, e.currentTarget.value).then((settled) => {
      if (!settled || !form) return;
      const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (submit && !submit.disabled) form.requestSubmit(submit);
    });
  }

  const firstInput = useRef<HTMLInputElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const claim = useRef(false);
  const takeFocus = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
    const target = open ? firstInput.current : null;
    if (target) {
      target.focus();
      target.select();
    } else {
      toggleRef.current?.focus();
    }
  }, [open]);
  useImperativeHandle(
    ref,
    () => ({
      claimFocus: () => {
        if (grid) takeFocus();
        else claim.current = true;
      },
      flush,
    })
    // No dependency list: `flush` reaches `saved` and the edition through `commit`, so the handle is
    // renewed on every render rather than holding a stale one.
  );
  // A claim made before the tree was read is taken the moment it is — once, and still only if
  // nothing has started typing meanwhile (`takeFocus`' own guard).
  useEffect(() => {
    if (!grid || !claim.current) return;
    claim.current = false;
    takeFocus();
  }, [grid, takeFocus]);

  const rows = grid?.rows ?? [];
  /** The umbrella's own row when it can also be the main type (#2873) — drawn, with a field. */
  const mainTypeRow = rows.find((r) => r.stampId === stampId && r.mainType) ?? null;
  /** The rows drawn: the umbrella itself is not one (#2894) — its value is the heading's — unless it
   *  can also be the main type, whose price is typed on it (#3202). */
  const drawnRows = rows.filter((row) => row.stampId !== stampId || row.mainType);
  /** Where the focus claim lands: the first field **drawn**. Taken over every row, it named the
   *  main-type umbrella's own row while that row was not drawn, so the claim found no field (#3202). */
  const firstEditable = drawnRows.find((r) => r.identified)?.stampId ?? null;
  const cellErrors = axes
    ? rows.flatMap((r) => {
        const message = errors.get(keyOf(r.stampId, axes));
        return message ? [{ label: rowName(r), message }] : [];
      })
    : [];

  return (
    <div style={{ marginTop: "0.75rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minHeight: "1.75rem" }}>
        {pinnedOpen ? (
          <span style={{ ...TOGGLE_BTN, cursor: "default" }}>Variant prices</span>
        ) : (
          <button
            ref={toggleRef}
            type="button"
            aria-expanded={open}
            aria-controls={open ? "intake-variant-prices" : undefined}
            onClick={toggle}
            style={TOGGLE_BTN}
          >
            <Icon name={open ? "collapse" : "expand"} size="xs" />
            Variant prices
          </button>
        )}
        {/* What matters while closed (#1337): the umbrella's value and the gaps behind it. */}
        {/* One line, always (#3200): only the catalogue name gives way, with an ellipsis and its
            full name on hover. `pre` keeps the separators' spaces, which flex items would trim. */}
        <span
          style={{
            ...MUTED,
            flex: 1,
            minWidth: 0,
            display: "flex",
            alignItems: "center",
            whiteSpace: "pre",
          }}
        >
          {summary ? (
            <>
              <span style={{ flexShrink: 0 }}>
                {summary.value !== null ? (
                  <strong
                    style={{
                      color: "var(--color-text-primary)",
                      fontStyle: summary.rolledUp ? "italic" : undefined,
                    }}
                  >
                    {summary.rolledUp ? "≈" : ""}
                    {summary.value} {edition?.currency}
                  </strong>
                ) : (
                  "no value yet"
                )}
                {" · "}
                {/* The main type counts with the variants (#3202), so the noun covers both. */}
                {summary.unpricedCount === 0
                  ? `all ${summary.variantCount} ${typeNoun(summary)} priced`
                  : `${summary.unpricedCount} of ${summary.variantCount} ${typeNoun(summary)} unpriced`}
                {edition && axes && " · "}
              </span>
              {/* The catalogue the prices are typed from, in the heading rather than a line of its
                  own under it (#2894). */}
              {edition && axes && (
                <>
                  <Tooltip
                    content={`${edition.catalogLabel} ${edition.year}`}
                    style={{ minWidth: 0, flexShrink: 1 }}
                  >
                    <span
                      style={{
                        minWidth: 0,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {edition.catalogLabel}
                    </span>
                  </Tooltip>
                  <span style={{ flexShrink: 0, display: "inline-flex", alignItems: "center" }}>
                    {` ${edition.year} · ${edition.currency} · for `}
                    {subject}
                  </span>
                </>
              )}
            </>
          ) : grid && !axes ? (
            "pick a condition first"
          ) : null}
        </span>
        {/* How the section works, in an ⓘ rather than a paragraph under the list (#2894). */}
        <InfoHint>
          {mainTypeRow
            ? "This stamp can also be the main type: a copy identified as it is the main type and is worth the main type's price. The unsettled price is for a copy not yet settled between the main type and its variants; left empty, such a copy is worth the lowest of them."
            : "This stamp's value is the lowest of its variants'."}{" "}
          Each price is saved as you leave its field
          {pinnedOpen ? "." : ", even if you don't finish identifying."}
          {axes?.formatId
            ? " Dashed fields show the value derived from the single's price by this format's multiplier — nothing is stored until you type over one."
            : ""}
        </InfoHint>
        <Tooltip content="Every condition, certificate and format of this tree, and the umbrella's own override.">
          <DialogSecondaryButton
            // Unnarrowed: the section already is the narrowed grid, and this is the way to the
            // conditions, certificates and formats it does not draw.
            onClick={() => fullGrid.open(scope)}
            disabled={!grid}
            style={{ minHeight: "1.75rem", padding: "0.125rem 0.625rem", fontSize: "0.8125rem" }}
          >
            <Icon name="prices" size="xs" /> Full grid…
          </DialogSecondaryButton>
        </Tooltip>
      </div>

      {open && (
        <div id="intake-variant-prices" style={{ marginTop: "0.375rem" }}>
          {!grid ? (
            <p style={MUTED}>Loading…</p>
          ) : (
            <div style={SCROLL_BOX}>
              <table style={{ borderCollapse: "collapse", width: "100%", fontSize: "0.8125rem" }}>
                <tbody>
                  {drawnRows.map((row) => {
                    const key = axes ? keyOf(row.stampId, axes) : "";
                    const value = values.get(key) ?? "";
                    return (
                      <tr key={row.stampId}>
                        <td style={TD_STAMP}>
                          <span style={{ paddingLeft: `${Math.max(0, row.depth - 1) * 1.1}rem` }}>
                            <span style={{ fontWeight: 500 }}>{row.label}</span>
                            {row.name && <span style={MUTED}> {row.name}</span>}
                            {row.mainType && <span style={MUTED}> main type</span>}
                            {!row.identified && (
                              <span style={{ ...MUTED, fontStyle: "italic" }}> umbrella</span>
                            )}
                          </span>
                        </td>
                        <td style={TD_CELL}>
                          {!row.identified ? (
                            // Not a control (#627): text, which also keeps it out of the Tab walk.
                            <UmbrellaCell
                              own={axes ? value : ""}
                              rolled={
                                axes && value.trim() === ""
                                  ? (lowestVariantAmount(descendants.get(row.stampId) ?? [], (id) =>
                                      amountOf(id, axes)
                                    ) ??
                                    rolledUpCellMark(grid.rows, row.stampId, (id) => markOf(id, axes)))
                                  : null
                              }
                            />
                          ) : (
                            <NumericInput
                              kind="amount"
                              priceMark
                              ref={row.stampId === firstEditable ? firstInput : undefined}
                              aria-label={`${rowName(row)} ${subjectLabel}`}
                              value={value}
                              disabled={disabled || !axes}
                              placeholder={(axes && derivedFor(row.stampId, axes)) ?? ""}
                              onChange={(e) => {
                                if (!axes) return;
                                const raw = e.target.value;
                                setIn(setValues, key, raw);
                                dirty.current.set(key, { stampId: row.stampId, axes, raw });
                              }}
                              onBlur={(e) => {
                                if (axes) void commit(row.stampId, axes, e.currentTarget.value);
                              }}
                              onKeyDown={(e) => {
                                if (axes) handleKeyDown(e, row.stampId, axes);
                              }}
                              style={{
                                ...CELL_INPUT,
                                ...(axes && value.trim() === "" && derivedFor(row.stampId, axes)
                                  ? { borderStyle: "dashed" }
                                  : null),
                                ...(errors.has(key)
                                  ? {
                                      borderColor: "var(--color-error)",
                                      background: "var(--color-error-soft)",
                                    }
                                  : null),
                              }}
                            />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {cellErrors.map((err) => (
            <p key={err.label} style={{ ...MUTED, margin: "0.25rem 0 0", color: "var(--color-error)" }}>
              {err.label}: {err.message}
            </p>
          ))}
        </div>
      )}
      {fullGrid.dialog}
    </div>
  );
});

/** A row as its field is named: the main type's and the unsettled row share the umbrella's number
 *  (#2873), so each says which it is (#3202). */
function rowName(row: VariantPriceRow): string {
  if (row.mainType) return `${row.label} main type`;
  if (unsettledRowStampId(row.stampId) !== null) return `${row.label} unsettled`;
  return row.label;
}

/** What the heading's count is of: variants, or types once the main type counts with them (#3202). */
function typeNoun(summary: UmbrellaCellSummary): string {
  const one = summary.variantCount === 1;
  if (summary.mainType) return one ? "type" : "types";
  return one ? "variant" : "variants";
}

/** An umbrella's cell: the figure recorded on it plainly, else its rollup `≈`-prefixed (#627). */
function UmbrellaCell({ own, rolled }: { own: string; rolled: string | null }) {
  const recorded = own.trim() !== "";
  return (
    <Tooltip
      content={
        recorded
          ? "Recorded on this umbrella directly, so it overrides the lowest-variant figure. Change it in the full grid."
          : rolled
            ? "The lowest price among this stamp's variants — computed, not recorded."
            : "No variant of this stamp is priced here yet."
      }
    >
      <span
        style={{
          ...CELL_READONLY,
          ...(!recorded && rolled
            ? { color: "var(--color-text-muted)", fontStyle: "italic" }
            : null),
        }}
      >
        {recorded ? own : rolled ? `≈${rolled}` : ""}
      </span>
    </Tooltip>
  );
}

/** One cell's write; the refusal's message, or null once it is in. */
async function writeCell(
  collectionId: string,
  stampId: string,
  catalogEditionId: string,
  a: Axes,
  normalized: string
): Promise<string | null> {
  const { setVariantCatalogPriceAction } = await import("@/app/actions/variant-prices");
  const r = await setVariantCatalogPriceAction(collectionId, {
    stampId,
    catalogEditionId,
    conditionId: a.conditionId,
    certificateStatusId: a.certId,
    formatId: a.formatId,
    amount: cellWriteValue(normalized),
  });
  return r.status === "error" ? r.message : null;
}

function setIn<T>(
  setter: React.Dispatch<React.SetStateAction<Map<string, T>>>,
  key: string,
  value: T | undefined
) {
  setter((prev) => {
    const next = new Map(prev);
    if (value === undefined) next.delete(key);
    else next.set(key, value);
    return next;
  });
}

const MUTED: React.CSSProperties = {
  color: "var(--color-text-muted)",
  fontSize: "0.75rem",
};

const TOGGLE_BTN: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  padding: 0,
  border: "none",
  background: "transparent",
  fontSize: "0.875rem",
  fontWeight: 500,
  color: "var(--color-text-secondary)",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

/** A long tree scrolls inside the section rather than pushing the location and the rest of the step
 *  off the dialog; the focused field is scrolled into view by the browser as Tab walks it. */
const SCROLL_BOX: React.CSSProperties = {
  maxHeight: "16rem",
  overflowY: "auto",
  border: "1px solid var(--color-border)",
  borderRadius: "0.375rem",
  padding: "0.25rem 0.5rem",
};

const TD_STAMP: React.CSSProperties = {
  padding: "0.15rem 0.75rem 0.15rem 0",
  color: "var(--color-text-primary)",
  verticalAlign: "middle",
};

const TD_CELL: React.CSSProperties = {
  padding: "0.15rem 0",
  width: "6rem",
  textAlign: "right",
};

const CELL_INPUT: React.CSSProperties = {
  padding: "0.25rem 0.375rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.25rem",
  fontSize: "0.8125rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  boxSizing: "border-box",
  minHeight: "1.75rem",
  width: "5.5rem",
  textAlign: "right",
};

/** The input's box metrics with a transparent border, so an umbrella row lines up with its
 *  variants' fields. */
const CELL_READONLY: React.CSSProperties = {
  display: "inline-block",
  padding: "0.25rem 0.375rem",
  border: "1px solid transparent",
  fontSize: "0.8125rem",
  color: "var(--color-text-primary)",
  boxSizing: "border-box",
  minHeight: "1.75rem",
  width: "5.5rem",
  textAlign: "right",
};
