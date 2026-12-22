"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { DialogShell, DialogBody, DialogFooter, DialogPrimaryButton } from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { catalogPriceMarkInput } from "@/lib/catalog-price-mark";
import { fillCertificateCell, formatPricePercent } from "@/lib/certificate-price-fill";
import {
  factorFromSetPrices,
  formatPriceFactor,
  parsePriceFactor,
  planConditionFill,
} from "@/lib/condition-price-fill";
import {
  cellMark,
  cellWriteValue,
  derivedCellAmount,
  lowestVariantAmount,
  rolledUpCellMark,
  settleCellInput,
  shownCellAmount,
  variantDescendantMap,
  variantPriceCellKey as cellKey,
} from "@/lib/variant-price-cells";
import type {
  VariantPriceGridData,
  VariantPriceRestriction,
  VariantPriceScope,
} from "@/lib/variant-prices";
import { formControl } from "@/app/control-style";
import { ROW_CHIP } from "./chip-styles";
import { CertificateStatusChip, ConditionChip } from "./dictionary-chip";

/**
 * The variant price grid (#618): a grid over a **tree**, because that is the shape of the source.
 *
 * `quick-price-dialog` covers one stamp × condition × certificate and the stamp editor's price grid
 * covers one stamp, so a Michel tree of the `309 → 309A → 309AP → 309APa` shape is eight dialogs
 * opened one after another — while the printed catalogue those figures are copied from prints them
 * side by side on one line. Rows are therefore the stamp tree, indented as the Issues list draws it,
 * columns are the collection's conditions, and cells are inline-editable prices.
 *
 * **No draft and no Save**: one write per cell, the Colnect condition-mapping panel's idiom (#404),
 * which is the only one that survives a grid this size — a lost draft here is a page of typing.
 *
 * **Tab walks down a condition column** (#626), the per-stamp grid's convention (#232) rather than
 * the browser's left-to-right default. It was built the other way round on the argument that a row
 * is one stamp and a printed catalogue prints that line across; in use it is the column that is
 * filled, because a tree is worked one condition at a time from a catalogue that lists the variants
 * down the page — and a grid whose two price surfaces disagree about Tab is a grid whose muscle
 * memory is wrong half the time. Locked umbrella rows are not in it: it walks the cells that can be
 * typed in.
 *
 * **Tab off the last cell lands on Done** (#753). Auto-saving per cell left the dialog with no
 * button in its own tab order at all — the shell's close is drawn *above* the body — so a fast
 * price → Tab → price → Tab pass eventually walked focus out of the dialog and into the browser's
 * address bar. Done catches it. It submits nothing (there is nothing to submit) and closes, which
 * is what Enter on a cell already does: the way out is the same act however it is reached.
 *
 * **Enter saves the cell and closes the dialog** (#634), superseding #626's second half, where it
 * followed Tab down the same column. Tab is still that walk, so there is still one movement rule —
 * and Enter is now the way *out* of a grid opened to fill one gap, which is how most of them are
 * opened. A refused write keeps the dialog open with the error on its cell: closing on a failure
 * would throw the typed figure away at the one moment it is not recorded anywhere.
 *
 * **The first cell takes focus** (#634) once the payload is in. `DialogShell`'s own autofocus runs
 * on mount, while the grid is still loading, so it lands on the close button — and the first act
 * after opening a dialog opened to type into was always reaching for the mouse. It is the first cell
 * of the walk, so a locked umbrella row is skipped here exactly as it is by Tab.
 *
 * **An offer-opened grid is narrowed to the copy's own axes** (#633, `restrict`). A listing blocked
 * on an unpriced tree (#617) is blocked at one `condition × certificate × format` — the copy's — so
 * the grid drawn from an offer is one condition column with the other two axes fixed, and the
 * certificate select and the format tabs are *gone* rather than disabled: they would be three ways
 * to walk off the axis the question was asked on. The edition stays switchable, a copy fixing none.
 * Every other entry point draws the whole grid: those are opened to work a tree through.
 *
 * It is narrowed in **rows** as well (#679, `scope.subtree`): the item being listed is one umbrella,
 * so the grid starts at that umbrella rather than at its tree's root. The two narrowings travel
 * together for the same reason — an opening made for one copy is one question.
 *
 * **An umbrella row is read-only until unlocked** (#627). Its value is the lowest of its variants'
 * (#238), so an open input on it reads as one more gap to fill while what it would record is an
 * override of a computed figure. The cell therefore shows that rolled-up figure `≈`-prefixed —
 * #238's own vocabulary for *inferred, not recorded* — and the row's 🔓 turns the cells back into
 * inputs, because an umbrella's own price does outrank the rollup (#616) and recording one is a
 * legitimate act. Read-only, never removed: the lock is about which act is the default, not about
 * forbidding the other one.
 *
 * **A certificate with a percentage can be filled from None** (#1242). The certificate is not a
 * column here but the select above the grid, so the fill is for the certificate chosen in it: every
 * empty cell on screen — this edition, this format, every row that can be typed in — from the same
 * cell's *None* figure at the status's percentage, written cell by cell exactly as typing them would
 * be. One status at a time, and nothing off screen: what it wrote is what the grid then shows.
 *
 * **A condition can be filled from another by a factor** (#1529), for the catalogue that prices a
 * set's stamps one by one in MNH and gives only the set's total in MH. The factor is the two set
 * prices (MH 10 ÷ MNH 30) or typed outright, and the fill is *Fill from None*'s in every other
 * respect: empty target cells on screen only, a cell with no source price left empty, locked
 * umbrella rows skipped, each one written through the cell's own commit. It needs two columns on
 * screen, so a narrowed grid does not offer it.
 *
 * The three axes a cell is keyed on beyond stamp × condition are chosen **once above the grid**:
 * the catalog edition (which fixes the vendor and the currency), the certificate (defaulting to
 * none, which is what a catalogue quotes) and the format (tabs, ADR-0020's own choice — a third
 * dimension inline is unreadable).
 *
 * It **writes `StampCatalogPrice` rows and invents nothing**: an empty cell stays empty, and
 * clearing one deletes the row rather than storing a zero. On a format tab a value derived from the
 * single by that format's multiplier renders as the cell's **placeholder**, exactly as the
 * per-stamp grid has it, so it stores nothing until typed over.
 */
export function VariantPriceGridDialog({
  collectionId,
  scope,
  restrict,
  onClose,
  onSaved,
}: {
  collectionId: string;
  scope: VariantPriceScope;
  /** The copy's own axes, where the grid was opened from an offer (#633). Omitted everywhere else,
   *  which draws the whole grid. */
  restrict?: VariantPriceRestriction;
  onClose: () => void;
  /** Called once on close, and only when something was actually written — whatever list shows these
   *  prices is stale then, and refetching after every cell would refetch on every keystroke. */
  onSaved?: () => void;
}) {
  const scopeKey = scope.kind === "issue" ? scope.issueId : scope.stampId;
  // The subtree flag is part of the key: the same stamp answers with a different tree under it
  // (#679), and one cached payload serving both would draw whichever was opened first.
  const scopeSubtree = scope.kind === "stamp" && scope.subtree === true;
  // And the checklist, for the same reason: one issue answers with its own branch's rows (#1520).
  const scopeChecklist = scope.kind === "issue" ? (scope.checklistId ?? null) : null;
  const { data, isLoading, error } = useQuery({
    queryKey: ["variantPriceGrid", scope.kind, scopeKey, scopeSubtree, scopeChecklist] as const,
    queryFn: async () => {
      const { getVariantPriceGridAction } = await import("@/app/actions/variant-prices");
      const r = await getVariantPriceGridAction(collectionId, scope);
      if (r.status === "error") throw new Error(r.message);
      return r.grid;
    },
    staleTime: 0,
    gcTime: 0,
  });

  const wroteRef = useRef(false);
  /** The Done button, so the grid's Tab walk can end on it (#753) rather than off the dialog. It
   *  lives out here because the button is the footer's and the walk is the grid's. */
  const doneRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    if (wroteRef.current) onSaved?.();
    onClose();
  }, [onClose, onSaved]);

  // Portalled to the document, the way every dialog that can be opened **from inside another
  // dialog** is: a fixed-position panel inside one of `DialogShell`'s own panels is positioned
  // against that panel — the shell centres itself with a transform, which makes it the containing
  // block — and clipped by its `overflow: hidden`. Portalled, the panel is fixed against the viewport
  // wherever it is opened from.
  if (typeof document === "undefined") return null;

  // The app's wide-dialog width (#3405): the condition columns fit without a sideways scroll on an
  // ordinary desktop window; a narrower one still scrolls the grid.
  return createPortal(
    <DialogShell title="Variant prices" onClose={close} maxWidth="min(96vw, 100rem)">
      <DialogBody>
        {isLoading ? (
          <p style={MUTED}>Loading…</p>
        ) : error ? (
          <p style={{ ...MUTED, color: "var(--color-error)" }}>
            {error instanceof Error ? error.message : "Failed to load the price grid."}
          </p>
        ) : data ? (
          <VariantPriceGrid
            collectionId={collectionId}
            grid={data}
            restrict={restrict}
            onWrote={() => (wroteRef.current = true)}
            onDone={close}
            doneRef={doneRef}
          />
        ) : null}
      </DialogBody>
      {/* One button, and it is the primary: closing is the only act this dialog has left once every
          cell writes itself. Drawn while the grid is still loading too — a dialog whose only button
          appears late is a dialog with nothing to press at the moment it is opened by mistake. */}
      <DialogFooter>
        <DialogPrimaryButton type="button" ref={doneRef} onClick={close}>
          Done
        </DialogPrimaryButton>
      </DialogFooter>
    </DialogShell>,
    document.body
  );
}

function VariantPriceGrid({
  collectionId,
  grid,
  restrict,
  onWrote,
  onDone,
  doneRef,
}: {
  collectionId: string;
  grid: VariantPriceGridData;
  restrict?: VariantPriceRestriction;
  onWrote: () => void;
  /** Close the dialog — what Enter does once the cell it was pressed in is written (#634). */
  onDone: () => void;
  /** The footer's Done button, where the Tab walk ends (#753). */
  doneRef: React.RefObject<HTMLButtonElement | null>;
}) {
  /**
   * The restriction, or nothing — applied only when **every** axis of it is one this collection
   * still holds (#633). A condition renamed out of the dictionary between the offer being read and
   * the grid being opened would otherwise draw a table with no columns at all, and a grid that is
   * merely wider than asked for is the harmless failure of the two.
   */
  const narrowed = useMemo(() => {
    if (!restrict) return null;
    const has = (list: { id: string }[], id: string | null) =>
      id === null || list.some((entry) => entry.id === id);
    if (!grid.conditions.some((c) => c.id === restrict.conditionId)) return null;
    if (!has(grid.certificateStatuses, restrict.certificateStatusId)) return null;
    if (!has(grid.formats, restrict.formatId)) return null;
    return restrict;
  }, [restrict, grid.conditions, grid.certificateStatuses, grid.formats]);

  /** The columns this grid draws: the collection's conditions, or the one the copy is listed at. */
  const conditions = useMemo(
    () => (narrowed ? grid.conditions.filter((c) => c.id === narrowed.conditionId) : grid.conditions),
    [grid.conditions, narrowed]
  );

  const [editionId, setEditionId] = useState<string | null>(grid.defaultEditionId);
  const [certId, setCertId] = useState<string | null>(narrowed?.certificateStatusId ?? null);
  const [formatId, setFormatId] = useState<string | null>(narrowed?.formatId ?? null);

  // What the server holds, and what is on screen. They part company only between a keystroke and
  // the write that follows it, which is what lets a failed write keep the typed figure on screen
  // instead of silently reverting to a number the collector did not mean.
  const [saved, setSaved] = useState<Map<string, string>>(() => {
    const map = new Map<string, string>();
    for (const p of grid.prices) {
      map.set(
        cellKey(p.stampId, p.catalogEditionId, p.conditionId, p.certificateStatusId, p.formatId),
        p.mark ? catalogPriceMarkInput(p.mark) : p.amount
      );
    }
    return map;
  });
  const [values, setValues] = useState<Map<string, string>>(() => new Map(saved));
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const [errors, setErrors] = useState<Map<string, string>>(() => new Map());
  /** Umbrella rows the collector has opened for editing (#627). Per stamp and not per cell: the
   *  decision is about the row — "I am pricing this umbrella directly" — and a lock per cell would
   *  be a dozen of them to click through for one such act. Reset by nothing: an unlocked row stays
   *  unlocked for the life of the dialog, since re-locking it under the typing hand is a surprise. */
  const [unlocked, setUnlocked] = useState<Set<string>>(() => new Set());
  /** While the fill's writes are going out (#1242) — one press must not start a second pass over the
   *  same cells. */
  const [filling, setFilling] = useState(false);
  /** *Fill from another condition* (#1529): the panel, its two conditions and how the factor is
   *  given. The set prices are typed here only to work the factor out and are never stored. */
  const [conditionFillOpen, setConditionFillOpen] = useState(false);
  const [fillSourceId, setFillSourceId] = useState<string>(() => conditions[0]?.id ?? "");
  const [fillTargetId, setFillTargetId] = useState<string>(() => conditions[1]?.id ?? "");
  const [factorMode, setFactorMode] = useState<"set" | "factor">("set");
  const [setSourcePrice, setSetSourcePrice] = useState("");
  const [setTargetPrice, setSetTargetPrice] = useState("");
  const [factorText, setFactorText] = useState("");

  const factorFor = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of grid.formatFactors) {
      map.set(`${f.stampId}~${f.formatId}~${f.conditionId}`, f.factor);
    }
    return map;
  }, [grid.formatFactors]);

  /** The variant-kind descendants of every row, at any depth — whose lowest price an umbrella row
   *  is worth (#238). The rule is `variantDescendantMap`'s, shared with the identification step's
   *  variant section (#1337) so the two cannot disagree about an umbrella's value. */
  const variantDescendants = useMemo(() => variantDescendantMap(grid.rows), [grid.rows]);

  const isLocked = (row: VariantPriceGridData["rows"][number]) =>
    !row.identified && !unlocked.has(row.stampId);

  const inputRefs = useRef<Map<string, HTMLInputElement | null>>(new Map());

  /** Every cell that can be typed in, **down each condition column in turn** (#626/#232). Locked
   *  umbrella rows are absent, so unlocking one puts its cells into the walk and nothing else has
   *  to know about the lock. */
  const navOrder = useMemo(() => {
    if (!editionId) return [];
    const order: string[] = [];
    for (const cond of conditions) {
      for (const row of grid.rows) {
        if (!row.identified && !unlocked.has(row.stampId)) continue;
        order.push(cellKey(row.stampId, editionId, cond.id, certId, formatId));
      }
    }
    return order;
  }, [grid.rows, conditions, editionId, certId, formatId, unlocked]);

  /** Focus (and select) the first cell that can be typed in, once — the grid is opened to type into
   *  (#634). Not re-run when the walk changes: switching a tab or unlocking a row under the typing
   *  hand must not pull focus back to the top of the grid. */
  useEffect(() => {
    const first = navOrder[0] ? inputRefs.current.get(navOrder[0]) : null;
    first?.focus();
    first?.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setIn = <T,>(
    setter: React.Dispatch<React.SetStateAction<Map<string, T>>>,
    key: string,
    value: T | undefined
  ) =>
    setter((prev) => {
      const next = new Map(prev);
      if (value === undefined) next.delete(key);
      else next.set(key, value);
      return next;
    });

  /**
   * One cell's write, on blur or on Enter. A value equal to what the server already holds writes
   * nothing — walking a filled row with Tab is the ordinary way to read one, and it must not
   * rewrite every cell it passes through.
   *
   * Answers whether the cell is **settled**: true when it was written or had nothing to write, false
   * when the server refused it. Only Enter reads it, and only to decide whether it may close (#634).
   */
  async function commit(stampId: string, conditionId: string, raw: string): Promise<boolean> {
    if (!editionId) return false;
    const key = cellKey(stampId, editionId, conditionId, certId, formatId);
    const typed = raw.trim();
    // `-` records *does not exist* and `?` *not determinable* (#1615), settled to the catalogue's
    // own signs; anything else is an amount, or blank to clear the cell.
    const normalized = settleCellInput(typed);
    if (normalized !== typed) setIn(setValues, key, normalized);
    if (normalized === (saved.get(key) ?? "")) return true;

    setPending((prev) => new Set(prev).add(key));
    setIn(setErrors, key, undefined);
    const { setVariantCatalogPriceAction } = await import("@/app/actions/variant-prices");
    const r = await setVariantCatalogPriceAction(collectionId, {
      stampId,
      catalogEditionId: editionId,
      conditionId,
      certificateStatusId: certId,
      formatId,
      amount: cellWriteValue(normalized),
    });
    setPending((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    if (r.status === "error") {
      setIn(setErrors, key, r.message);
      return false;
    }
    onWrote();
    setSaved((prev) => {
      const next = new Map(prev);
      if (normalized === "") next.delete(key);
      else next.set(key, normalized);
      return next;
    });
    return true;
  }

  /**
   * **Tab** steps through {@link navOrder} — down the condition column, then on to the next column
   * (#626). Shift reverses. It commits nothing here: its own blur does that, and committing twice
   * for one keystroke is how a cell gets written on the way past it.
   *
   * Off the **last** cell it goes to Done (#753), the last step of the walk being the way out of a
   * grid that has just been filled. Nothing else in this dialog comes after the grid in the
   * document — the shell draws its close above the body — so without that step Tab left the dialog
   * altogether and landed in the browser's chrome, which a fast price → Tab → price → Tab pass
   * reaches within a column. Backwards off the **first** cell the browser still takes over, into
   * the edition and format controls above the grid: those are the dialog's own, and focus leaving
   * upwards leaves it by a route that still has something to press.
   *
   * **Enter** writes the cell and closes the dialog (#634) — and closes only once the write is in,
   * since `onDone` is what tells the surface behind to refetch. A refusal leaves the dialog open
   * with the message on the cell.
   */
  function handleKeyDown(
    e: KeyboardEvent<HTMLInputElement>,
    stampId: string,
    conditionId: string
  ) {
    if ((e.key !== "Enter" && e.key !== "Tab") || !editionId) return;
    if (e.key === "Enter") {
      e.preventDefault();
      const raw = e.currentTarget.value;
      void commit(stampId, conditionId, raw).then((settled) => {
        if (settled) onDone();
      });
      return;
    }
    const idx = navOrder.indexOf(cellKey(stampId, editionId, conditionId, certId, formatId));
    if (idx === -1) return;
    const nextIdx = e.shiftKey ? idx - 1 : idx + 1;
    if (nextIdx >= navOrder.length) {
      const done = doneRef.current;
      if (!done) return;
      e.preventDefault();
      done.focus();
      return;
    }
    if (nextIdx < 0) return;
    const target = inputRefs.current.get(navOrder[nextIdx]);
    if (!target) return;
    e.preventDefault();
    target.focus();
    target.select();
  }

  const certStatus = certId ? (grid.certificateStatuses.find((c) => c.id === certId) ?? null) : null;

  /**
   * The cells *Fill from None* writes (#1242): every empty cell of the chosen certificate that can be
   * typed in — a locked umbrella row is not, just as Tab skips it — from the same stamp × condition's
   * *None* figure on this edition and format tab, at the status's percentage. The rule is
   * `fillCertificateCell`'s; a derived placeholder is not a figure, so it fills nothing.
   */
  const certificateFills = (() => {
    if (!editionId || !certId || certStatus?.pricePercent == null) return [];
    const fills: { stampId: string; conditionId: string; value: string }[] = [];
    for (const cond of conditions) {
      for (const row of grid.rows) {
        if (isLocked(row)) continue;
        const value = fillCertificateCell({
          plain: values.get(cellKey(row.stampId, editionId, cond.id, null, formatId)) ?? "",
          current: values.get(cellKey(row.stampId, editionId, cond.id, certId, formatId)) ?? "",
          percent: certStatus.pricePercent,
        });
        if (value !== null) fills.push({ stampId: row.stampId, conditionId: cond.id, value });
      }
    }
    return fills;
  })();

  /** Puts every fill on screen at once, then writes them one after another through the cell's own
   *  commit — so a refused one keeps its figure and its message exactly as a typed one would. */
  async function fillFromNone() {
    if (!editionId || certificateFills.length === 0) return;
    setFilling(true);
    setValues((prev) => {
      const next = new Map(prev);
      for (const f of certificateFills) {
        next.set(cellKey(f.stampId, editionId, f.conditionId, certId, formatId), f.value);
      }
      return next;
    });
    for (const f of certificateFills) {
      await commit(f.stampId, f.conditionId, f.value);
    }
    setFilling(false);
  }

  const fillSource = conditions.find((c) => c.id === fillSourceId) ?? null;
  const fillTarget = conditions.find((c) => c.id === fillTargetId) ?? null;
  const factorParse =
    factorMode === "set"
      ? factorFromSetPrices(setSourcePrice, setTargetPrice)
      : parsePriceFactor(factorText);
  /** Nothing typed yet — the message is a prompt then, not a refusal. */
  const factorBlank =
    factorMode === "set"
      ? setSourcePrice.trim() === "" || setTargetPrice.trim() === ""
      : factorText.trim() === "";

  /**
   * The cells *Fill from another condition* writes (#1529): every empty target cell that can be
   * typed in, from the same stamp's source cell on this edition, certificate and format tab, times
   * the factor. The rule is `planConditionFill`'s; a derived placeholder is not a figure, so it is
   * neither a source nor a filled target.
   */
  const conditionFills =
    editionId && fillSource && fillTarget && fillSource.id !== fillTarget.id && factorParse.ok
      ? planConditionFill({
          rows: grid.rows.map((row) => ({ stampId: row.stampId, locked: isLocked(row) })),
          source: (id) => values.get(cellKey(id, editionId, fillSource.id, certId, formatId)) ?? "",
          current: (id) => values.get(cellKey(id, editionId, fillTarget.id, certId, formatId)) ?? "",
          factor: factorParse.factor,
        })
      : [];

  /** As {@link fillFromNone}: every fill on screen at once, then each through the cell's commit. */
  async function fillFromCondition() {
    if (!editionId || !fillTarget || conditionFills.length === 0) return;
    const targetId = fillTarget.id;
    setFilling(true);
    setValues((prev) => {
      const next = new Map(prev);
      for (const f of conditionFills) {
        next.set(cellKey(f.stampId, editionId, targetId, certId, formatId), f.value);
      }
      return next;
    });
    for (const f of conditionFills) {
      await commit(f.stampId, targetId, f.value);
    }
    setFilling(false);
  }

  /** What an empty cell would be worth on this format tab: the single's figure times the stamp's
   *  multiplier. Null on the Single tab (there is nothing to derive from), with no multiplier, and
   *  with no single price — a derived figure is an inference from two facts and says nothing
   *  without both. */
  function derivedFor(stampId: string, conditionId: string): string | null {
    if (!formatId || !editionId) return null;
    return derivedCellAmount(
      values.get(cellKey(stampId, editionId, conditionId, certId, null)) ?? "",
      factorFor.get(`${stampId}~${formatId}~${conditionId}`)
    );
  }

  /** What a stamp's cell is worth in this column as the grid draws it: the figure typed into it, or
   *  failing that the one derived from the single by this format's multiplier. */
  function shownAmount(stampId: string, conditionId: string): number | null {
    if (!editionId) return null;
    const own = values.get(cellKey(stampId, editionId, conditionId, certId, formatId)) ?? "";
    return shownCellAmount(own, own.trim() === "" ? derivedFor(stampId, conditionId) : null);
  }

  /**
   * What an umbrella row is worth when it records no price of its own (#238): the **lowest** of its
   * variant descendants', read straight off the column below it — including a derived one, since
   * `valuateCopy` rolls up derived format prices too (ADR-0020 §5).
   *
   * Taken over the grid's own edition rather than #238's newest-with-a-price fallback, which is the
   * one place this figure may differ from the headline the lists print. That is the honest reading
   * of a grid the collector has just named an edition for: every other cell on screen is that
   * edition's, and a rollup quietly taken from another one would not line up with the column it
   * sits above.
   */
  function rollupFor(stampId: string, conditionId: string): string | null {
    return (
      lowestVariantAmount(variantDescendants.get(stampId) ?? [], (id) =>
        shownAmount(id, conditionId)
      ) ?? rolledUpCellMark(grid.rows, stampId, (id) => shownMark(id, conditionId))
    );
  }

  /** The mark a stamp's cell holds in this column as drawn (#1615): its own, or — empty on a format
   *  tab — the one its single carries over. */
  function shownMark(stampId: string, conditionId: string) {
    if (!editionId) return null;
    const own = values.get(cellKey(stampId, editionId, conditionId, certId, formatId)) ?? "";
    if (own.trim() !== "") return cellMark(own);
    return cellMark(derivedFor(stampId, conditionId) ?? "");
  }

  if (grid.rows.length === 0) {
    return <p style={MUTED}>Nothing to price here — this has no stamps yet.</p>;
  }
  if (grid.conditions.length === 0) {
    return (
      <p style={MUTED}>
        No conditions defined. Add them under Settings → Conditions before recording
        prices.
      </p>
    );
  }
  if (grid.editions.length === 0) {
    return (
      <p style={MUTED}>
        No catalog with an edition is set up for this area. Add one under Settings → Catalogs first.
      </p>
    );
  }

  const activeFormat = grid.formats.find((f) => f.id === formatId) ?? null;

  /** What a narrowed grid is scoped to (#633), drawn as chips (#2870): the fixed axes have no
   *  controls left to read them off, and a single column says nothing about which certificate or
   *  format its figures are for. Null is *no certificate* and *single*, each named rather than left
   *  blank — a blank reads as "not answered". */
  const narrowedCertificate = narrowed?.certificateStatusId
    ? (grid.certificateStatuses.find((c) => c.id === narrowed.certificateStatusId) ?? null)
    : null;
  const narrowedFormat = narrowed?.formatId
    ? (grid.formats.find((f) => f.id === narrowed.formatId) ?? null)
    : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {/* The scope, then the condition / certificate / format a narrowed grid is fixed to (#633),
          as the app's own chips (#2870) — the condition in its colour, as on every list row. */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.375rem" }}>
        <strong style={{ fontSize: "0.875rem" }}>{grid.scopeLabel}</strong>
        {narrowed && conditions[0] && (
          <>
            <span style={MUTED}>for</span>
            <ConditionChip
              collectionId={grid.collectionId}
              conditionId={conditions[0].id}
              label={conditions[0].abbreviation || conditions[0].name}
              tooltip={conditions[0].name}
            />
            <CertificateStatusChip
              collectionId={grid.collectionId}
              certificateStatusId={narrowed.certificateStatusId}
              label={
                narrowed.certificateStatusId
                  ? narrowedCertificate?.abbreviation || narrowedCertificate?.name || "Certificate"
                  : "No cert."
              }
              tooltip={
                narrowed.certificateStatusId
                  ? (narrowedCertificate?.name ?? "Certificate")
                  : "No certificate"
              }
            />
            {/* Formats have no colour of their own: the neutral row chip. */}
            <Tooltip content={narrowedFormat ? narrowedFormat.name : "Single stamp"}>
              <span style={ROW_CHIP}>
                {narrowedFormat ? narrowedFormat.abbreviation || narrowedFormat.name : "Single"}
              </span>
            </Tooltip>
          </>
        )}
      </div>

      {/* One line, the details behind the ⓘ (#2870): the paragraph this replaces was read once and
          then scrolled past on every opening. Not focusable — the grid's Tab walk is its own (#626). */}
      <p style={{ ...MUTED, margin: 0, display: "flex", alignItems: "center", gap: "0.375rem" }}>
        Saved as you leave each cell.
        <Tooltip content={HELP_TIP} align="start">
          <span
            role="img"
            aria-label="How this grid works"
            style={{ display: "inline-flex", cursor: "help" }}
          >
            <Icon name="info" size="xs" />
          </span>
        </Tooltip>
      </p>
      {narrowed?.formatId && (
        // A grid fixed to a multiple still draws derived cells, so it says what the grey means.
        <p style={{ ...MUTED, margin: 0, fontSize: "0.75rem" }}>
          Greyed values are derived from the single&apos;s price — nothing is stored until you type
          over one.
        </p>
      )}

      {/* The axes a cell is keyed on beyond stamp x condition, chosen once for the whole grid. The
          edition carries the vendor and the currency with it, so there is no separate currency to
          choose and no way for two cells of one column to disagree about what they are in. */}
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: "1rem" }}>
        <label style={CONTROL_LABEL}>
          Catalog edition
          <select
            value={editionId ?? ""}
            onChange={(e) => setEditionId(e.target.value || null)}
            style={SELECT_STYLE}
          >
            {grid.editions.map((ed) => (
              <option key={ed.editionId} value={ed.editionId}>
                {ed.vendorAbbreviation} · {ed.catalogLabel} · {ed.year} · {ed.currency}
                {ed.isPrimary ? " (primary)" : ""}
              </option>
            ))}
          </select>
        </label>
        {/* Gone rather than disabled in a narrowed grid (#633): the copy fixes it, and a control
            that cannot be used is a control still asked about. The edition above stays, a copy
            fixing none. */}
        {!narrowed && (
          <label style={CONTROL_LABEL}>
            Certificate
            <select
              value={certId ?? ""}
              onChange={(e) => setCertId(e.target.value || null)}
              style={SELECT_STYLE}
            >
              {/* None leads and is the default: a printed catalogue quotes the plain figure, and it
                  is the price the headline rollup and a listing are read on. */}
              <option value="">None</option>
              {grid.certificateStatuses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {/* The status's percentage (#1242) — this grid's certificate "column" is this
                      select, so it is read here before the fill is pressed. */}
                  {c.pricePercent != null ? ` · ${formatPricePercent(c.pricePercent)}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        {certStatus?.pricePercent != null && (
          <Tooltip
            content={
              certificateFills.length > 0
                ? `Fill ${certificateFills.length === 1 ? "1 empty cell" : `${certificateFills.length} empty cells`} with the None price at ${formatPricePercent(certStatus.pricePercent)}, on this edition and format. Cells already priced stay as they are.`
                : `Nothing to fill: every cell is already priced for ${certStatus.name}, or has no None price.`
            }
          >
            <button
              type="button"
              onClick={() => void fillFromNone()}
              disabled={filling || certificateFills.length === 0}
              style={{
                ...FILL_BTN,
                opacity: filling || certificateFills.length === 0 ? 0.5 : 1,
                cursor: filling || certificateFills.length === 0 ? "default" : "pointer",
              }}
            >
              <Icon name="factors" size="xs" /> Fill from None at{" "}
              {formatPricePercent(certStatus.pricePercent)}
            </button>
          </Tooltip>
        )}
        {/* Two columns at least (#1529): one condition has nothing to be filled from, which is
            also what keeps it out of a grid narrowed to the copy in hand. */}
        {conditions.length >= 2 && (
          <button
            type="button"
            aria-expanded={conditionFillOpen}
            onClick={() => setConditionFillOpen((open) => !open)}
            style={{ ...FILL_BTN, cursor: "pointer" }}
          >
            <Icon name="factors" size="xs" /> Fill from another condition
          </button>
        )}
      </div>

      {conditionFillOpen && conditions.length >= 2 && (
        <div style={FILL_PANEL}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: "1rem" }}>
            <label style={CONTROL_LABEL}>
              From
              <select
                value={fillSourceId}
                onChange={(e) => setFillSourceId(e.target.value)}
                style={SELECT_STYLE}
              >
                {conditions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.abbreviation} · {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label style={CONTROL_LABEL}>
              To
              <select
                value={fillTargetId}
                onChange={(e) => setFillTargetId(e.target.value)}
                style={SELECT_STYLE}
              >
                {conditions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.abbreviation} · {c.name}
                  </option>
                ))}
              </select>
            </label>
            <Segmented
              label="Factor from"
              value={factorMode}
              onChange={setFactorMode}
              options={[
                { value: "set", label: "Set prices" },
                { value: "factor", label: "Factor" },
              ]}
            />
            {factorMode === "set" ? (
              <>
                <label style={CONTROL_LABEL}>
                  Set in {fillSource?.abbreviation ?? "source"}
                  <NumericInput
                    kind="amount"
                    value={setSourcePrice}
                    onChange={(e) => setSetSourcePrice(e.target.value)}
                    placeholder="30.00"
                    style={FACTOR_INPUT}
                  />
                </label>
                <label style={CONTROL_LABEL}>
                  Set in {fillTarget?.abbreviation ?? "target"}
                  <NumericInput
                    kind="amount"
                    value={setTargetPrice}
                    onChange={(e) => setSetTargetPrice(e.target.value)}
                    placeholder="10.00"
                    style={FACTOR_INPUT}
                  />
                </label>
              </>
            ) : (
              <label style={CONTROL_LABEL}>
                Factor
                <TextInput
                  value={factorText}
                  onChange={(e) => setFactorText(e.target.value)}
                  placeholder="0.333 or 33.3%"
                  style={FACTOR_INPUT}
                />
              </label>
            )}
            {factorParse.ok && (
              // The factor the set prices give, read before anything is filled (#1529).
              <span style={{ ...MUTED, paddingBottom: "0.45rem", fontFamily: "monospace" }}>
                = {formatPriceFactor(factorParse.factor)}
              </span>
            )}
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.75rem" }}>
            {fillSourceId === fillTargetId ? (
              <span style={{ ...MUTED, color: "var(--color-error)" }}>
                Choose two different conditions.
              </span>
            ) : !factorParse.ok ? (
              <span style={{ ...MUTED, ...(factorBlank ? null : { color: "var(--color-error)" }) }}>
                {factorParse.message}
              </span>
            ) : conditionFills.length === 0 ? (
              <span style={MUTED}>
                Nothing to fill: every {fillTarget?.abbreviation} cell on screen is already priced,
                or has no {fillSource?.abbreviation} price.
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void fillFromCondition()}
                disabled={filling}
                style={{
                  ...FILL_BTN,
                  opacity: filling ? 0.5 : 1,
                  cursor: filling ? "default" : "pointer",
                }}
              >
                Fill{" "}
                {conditionFills.length === 1
                  ? "1 empty"
                  : `${conditionFills.length} empty`}{" "}
                {fillTarget?.abbreviation} {conditionFills.length === 1 ? "cell" : "cells"} from{" "}
                {fillSource?.abbreviation} {formatPriceFactor(factorParse.factor)}
              </button>
            )}
            <span style={{ ...MUTED, fontSize: "0.6875rem" }}>
              Empty cells only, on this edition, certificate and format.
            </span>
          </div>
        </div>
      )}

      {!narrowed && grid.formats.length > 0 && (
        <div>
          <div
            role="tablist"
            aria-label="Format"
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "0.25rem",
              borderBottom: "1px solid var(--color-border)",
              paddingBottom: "0.5rem",
            }}
          >
            {[
              { id: null as string | null, label: "Single" },
              ...grid.formats.map((f) => ({ id: f.id as string | null, label: f.abbreviation })),
            ].map((tab) => {
              const active = tab.id === formatId;
              return (
                <button
                  key={tab.id ?? "single"}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFormatId(tab.id)}
                  style={{
                    padding: "0.25rem 0.625rem",
                    fontSize: "0.8125rem",
                    fontWeight: active ? 600 : 400,
                    color: active ? "var(--color-text-primary)" : "var(--color-text-muted)",
                    background: active ? "var(--color-bg-page)" : "transparent",
                    border: `1px solid ${active ? "var(--color-border-strong)" : "transparent"}`,
                    borderRadius: "0.375rem",
                    cursor: "pointer",
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          {/* Every tab carries a line, Single included — one tab explaining itself while its
              neighbour says nothing moves the whole grid up and down as they are flicked between,
              and these are flicked constantly. Single's line is the one fact the format tabs rest
              on: it is what a catalogue quotes, and every multiple is derived from it (ADR-0020
              §5). */}
          <p style={{ ...MUTED, margin: "0.5rem 0 0", fontSize: "0.6875rem" }}>
            {activeFormat ? (
              <>
                {activeFormat.name}. Greyed values are derived from the single&apos;s price — nothing
                is stored until you type over one.
              </>
            ) : (
              <>
                Single — what the catalogue quotes; other formats derive from it.
              </>
            )}
          </p>
        </div>
      )}

      <div style={{ overflowX: "auto" }}>
        <table style={{ borderCollapse: "collapse", fontSize: "0.8125rem" }}>
          <thead>
            <tr>
              <th style={thStampStyle}>Stamp</th>
              {conditions.map((cond) => (
                <th key={cond.id} style={thCondStyle}>
                  <ConditionChip
                    collectionId={grid.collectionId}
                    conditionId={cond.id}
                    label={cond.abbreviation || cond.name}
                    tooltip={cond.name}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.rows.map((row) => (
              <tr key={row.stampId}>
                <td style={tdStampStyle}>
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "baseline",
                      gap: "0.4rem",
                      // The tree's own indentation, the Issues list's shape: a variant is read
                      // through its ancestors, and a flat list of numbers names none of them.
                      paddingLeft: `${row.depth * 1.1}rem`,
                    }}
                  >
                    <span style={{ fontWeight: 500, whiteSpace: "nowrap" }}>{row.label}</span>
                    {row.name && (
                      <span style={{ color: "var(--color-text-muted)" }}>{row.name}</span>
                    )}
                    {row.mainType && (
                      // Its cells are the main type's prices (#2873); said, because the unsettled
                      // row beneath carries the same number (#3202).
                      <Tooltip content="This stamp can also be the main type: this row is the main type's price, the row beneath it a copy not yet settled.">
                        <span style={{ ...MUTED, whiteSpace: "nowrap" }}>main type</span>
                      </Tooltip>
                    )}
                    {!row.identified && (
                      // An intermediate node is an umbrella of its own (ADR-0010 §3): its value is
                      // the lowest of its children, which is what the row's cells now show — the
                      // word is still here because a row of figures says nothing about where they
                      // came from.
                      <Tooltip content="This stamp has variants of its own, so its value is the lowest of theirs. Unlock the row to price it directly instead.">
                        <span style={{ ...MUTED, fontStyle: "italic", whiteSpace: "nowrap" }}>
                          umbrella
                        </span>
                      </Tooltip>
                    )}
                    {!row.identified && (
                      // The lock, and it is a toggle both ways: unlocking is a deliberate act, and
                      // a row locked again is a row whose rolled-up figure is legible once more.
                      <Tooltip
                        content={
                          unlocked.has(row.stampId)
                            ? "Locking this row again shows the rolled-up figure. Anything already recorded on it stays recorded."
                            : "Unlock to price this umbrella directly. Its own price overrides the lowest-variant figure shown here."
                        }
                      >
                        <button
                          type="button"
                          aria-label={`${unlocked.has(row.stampId) ? "Lock" : "Unlock"} ${row.label}`}
                          aria-pressed={unlocked.has(row.stampId)}
                          onClick={() =>
                            setUnlocked((prev) => {
                              const next = new Set(prev);
                              if (!next.delete(row.stampId)) next.add(row.stampId);
                              return next;
                            })
                          }
                          style={LOCK_BTN}
                        >
                          <Icon name={unlocked.has(row.stampId) ? "unlocked" : "locked"} size="xs" />
                        </button>
                      </Tooltip>
                    )}
                  </span>
                </td>
                {conditions.map((cond) => {
                  const key = editionId
                    ? cellKey(row.stampId, editionId, cond.id, certId, formatId)
                    : "";
                  const value = values.get(key) ?? "";

                  // A locked umbrella cell is a **span, not a disabled input** (#627): it is not a
                  // control at all, which is also what keeps it out of the Tab walk without a
                  // second rule saying so. A price recorded on the umbrella is printed plainly —
                  // it is the operative figure (#616) — and only an empty one falls back to the
                  // `≈` rollup, muted and italic, #238's marking for inferred rather than recorded.
                  if (isLocked(row)) {
                    const rolled = value.trim() === "" ? rollupFor(row.stampId, cond.id) : null;
                    const marked = cellMark(value.trim() !== "" ? value : (rolled ?? "")) !== null;
                    return (
                      <td key={cond.id} style={tdCellStyle}>
                        <Tooltip
                          content={
                            value.trim() !== ""
                              ? "Recorded on this umbrella directly, so it overrides the lowest-variant figure. Unlock the row to change it."
                              : rolled && marked
                                ? "No variant of this stamp has a price here: the catalogue marks every one of them — or ? when any cannot be determined."
                                : rolled
                                  ? "The lowest price among this stamp's variants on this edition — computed, not recorded."
                                  : "No variant of this stamp is priced at this condition yet."
                          }
                        >
                          <span
                            style={{
                              ...CELL_READONLY,
                              ...(rolled ? CELL_ROLLED_UP : null),
                              ...(marked ? CELL_MARK : null),
                            }}
                          >
                            {value.trim() !== "" ? value : rolled ? `≈${rolled}` : ""}
                          </span>
                        </Tooltip>
                      </td>
                    );
                  }

                  const derived = derivedFor(row.stampId, cond.id);
                  const cellError = errors.get(key);
                  return (
                    <td key={cond.id} style={tdCellStyle}>
                      <Tooltip content={cellError ?? ""}>
                        <NumericInput
                          kind="amount"
                          priceMark
                          ref={(el) => {
                            inputRefs.current.set(key, el);
                          }}
                          aria-label={`${row.label} ${cond.name}`}
                          value={value}
                          onChange={(e) => setIn(setValues, key, e.target.value)}
                          onBlur={(e) => void commit(row.stampId, cond.id, e.currentTarget.value)}
                          onKeyDown={(e) => handleKeyDown(e, row.stampId, cond.id)}
                          // Blank when empty: `—` is the catalogue's *does not exist* (#1615), and an
                          // empty cell must not read as one.
                          placeholder={derived ?? ""}
                          style={{
                            ...CELL_INPUT,
                            ...(derived && value.trim() === "" ? CELL_DERIVED : null),
                            ...(cellMark(value) ? CELL_MARK : null),
                            ...(cellError ? CELL_ERROR : null),
                            opacity: pending.has(key) ? 0.6 : 1,
                          }}
                        />
                      </Tooltip>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

    </div>
  );
}

/** The ⓘ's text (#2870): everything the dialog used to say up front, one fact per line. */
const HELP_TIP = (
  <ul style={{ margin: 0, paddingLeft: "1rem", maxWidth: "22rem" }}>
    <li>Saved when you leave a cell; Done only closes. Clear a cell to remove its price.</li>
    <li>Type - or ? where the catalogue prints them; neither is asked for again.</li>
    <li>Tab goes down a condition column, then to Done. Enter saves the cell and closes.</li>
    <li>Umbrella rows show the lowest of their variants and are read-only until unlocked.</li>
    <li>Other conditions, certificates and formats: Issues list or Catalog → Variant prices.</li>
  </ul>
);

const MUTED: React.CSSProperties = {
  color: "var(--color-text-muted)",
  fontSize: "0.8125rem",
};

const CONTROL_LABEL: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
  fontSize: "0.6875rem",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--color-text-muted)",
};

const SELECT_STYLE: React.CSSProperties = {
  ...formControl,
  padding: "0.375rem 0.5rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  fontWeight: 400,
  textTransform: "none",
  letterSpacing: "normal",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  cursor: "pointer",
};

/** *Fill from None* (#1242): sits on the controls row, so it takes the select's height. */
const FILL_BTN: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "0.375rem 0.625rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.8125rem",
  fontWeight: 500,
  color: "var(--color-text-secondary)",
  background: "var(--color-bg-elevated)",
};

/** *Fill from another condition* (#1529): the panel the toggle opens under the controls row. */
const FILL_PANEL: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "0.75rem",
  padding: "0.75rem",
  border: "1px solid var(--color-border)",
  borderRadius: "0.5rem",
  background: "var(--color-bg-page)",
};

const FACTOR_INPUT: React.CSSProperties = {
  ...formControl,
  padding: "0.375rem 0.5rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.375rem",
  fontSize: "0.875rem",
  fontWeight: 400,
  textTransform: "none",
  letterSpacing: "normal",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  width: "7rem",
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

/** A cell showing a derived value rather than a stored one — the per-stamp grid's own marking. */
const CELL_DERIVED: React.CSSProperties = { borderStyle: "dashed" };

/** A cell the catalogue marks as giving no price (#1615) — `—` or `?`, muted: a statement, not a
 *  figure. */
const CELL_MARK: React.CSSProperties = { color: "var(--color-text-muted)" };

/** A locked umbrella cell (#627). Every box metric the input has, and a transparent border in place
 *  of its visible one: locking a row must not shift the columns beside it, or the grid jumps every
 *  time one is opened. */
const CELL_READONLY: React.CSSProperties = {
  display: "block",
  padding: "0.25rem 0.375rem",
  border: "1px solid transparent",
  fontSize: "0.8125rem",
  color: "var(--color-text-primary)",
  boxSizing: "border-box",
  minHeight: "1.75rem",
  width: "5.5rem",
  textAlign: "right",
};

/** The rolled-up figure itself: `≈`, muted and italic — #238's vocabulary for inferred, not
 *  recorded, so an umbrella's computed value is never read as one the collector typed. */
const CELL_ROLLED_UP: React.CSSProperties = {
  color: "var(--color-text-muted)",
  fontStyle: "italic",
};

const LOCK_BTN: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "0.1rem",
  border: "none",
  background: "transparent",
  color: "var(--color-text-muted)",
  cursor: "pointer",
  lineHeight: 1,
};

const CELL_ERROR: React.CSSProperties = {
  borderColor: "var(--color-error)",
  background: "var(--color-error-soft)",
};

const thStampStyle: React.CSSProperties = {
  textAlign: "left",
  padding: "0.25rem 1rem 0.375rem 0",
  color: "var(--color-text-muted)",
  fontWeight: 500,
  whiteSpace: "nowrap",
};

const thCondStyle: React.CSSProperties = {
  textAlign: "center",
  padding: "0.25rem 0.375rem 0.375rem",
  color: "var(--color-text-muted)",
  fontWeight: 500,
  fontFamily: "monospace",
  whiteSpace: "nowrap",
};

const tdStampStyle: React.CSSProperties = {
  padding: "0.15rem 1rem 0.15rem 0",
  whiteSpace: "nowrap",
  color: "var(--color-text-primary)",
};

const tdCellStyle: React.CSSProperties = {
  padding: "0.15rem 0.375rem",
};
