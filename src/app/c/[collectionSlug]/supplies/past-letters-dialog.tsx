"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DIALOG_MAX_WIDTH, DialogActions, DialogSecondaryButton, DialogShell, PICKER_DIALOG_HEIGHT } from "@/app/dialog-shell";
import { INPUT_STYLE } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { PostageStampTile } from "@/app/c/[collectionSlug]/shared/postage-stamp-tile";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { Icon } from "@/app/icons";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { frankingTotalCents, fromCents, postageStampLabel, toCents, type FrankingPick } from "@/lib/franking-rules";
import type { PostageStampData } from "@/lib/postage-stamps";
import type { PastLetter } from "@/lib/sales/letters";

// *Past letters* (#3747): what letters sent before their stamps were recorded were franked with. One letter
// at a time, by clicking stamps or from the keyboard: *Enter* saves it and goes to the next, *=* takes the
// stamps of the one before, *D* says that it is not remembered, for good. Each is saved as it is left, so
// the window can be closed at any letter. Nothing leaves the stock.
//
// Nothing in it moves while it is filled in (#3768): the columns have fixed widths, the total has a column of
// its own, and the bar of stamps keeps its height.

type Answer =
  | { state: "open" }
  | { state: "saving" }
  | { state: "saved"; lines: FrankingPick[] }
  | { state: "unknown" };

const OPEN: Answer = { state: "open" };
const CELL: React.CSSProperties = { padding: "0.5rem 0.75rem", borderTop: "1px solid var(--color-border)", verticalAlign: "middle" };
const HEAD: React.CSSProperties = { padding: "0.625rem 0.75rem", textAlign: "left", fontWeight: 600 };
// *Service* takes what the others leave.
const COLUMN_WIDTHS = ["5rem", "7.5rem", undefined, "9.5rem", "28%", "8rem", "8.5rem"];
const MUTED: React.CSSProperties = { fontSize: "0.8125rem", color: "var(--color-text-muted)" };
const BARE: React.CSSProperties = { border: "none", background: "none", padding: 0, cursor: "pointer", font: "inherit" };

function day(date: Date): string {
  return new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function PastLettersDialog({
  collectionId,
  stamps: known,
  initialLetters,
  onClose,
}: {
  collectionId: string;
  stamps: readonly PostageStampData[];
  /** As they were when the window opened: a letter filled in stays in sight, and can be taken back. */
  initialLetters: readonly PastLetter[];
  onClose: () => void;
}) {
  const { collectionSlug } = useParams<{ collectionSlug: string }>();
  const [letters] = useState(initialLetters);
  const [stamps, setStamps] = useState<readonly PostageStampData[]>(known);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [at, setAt] = useState(0);
  const [lines, setLines] = useState<FrankingPick[]>([]);
  const [last, setLast] = useState<FrankingPick[] | null>(null);
  const [setPostage, setSetPostage] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const rowRef = useRef<HTMLTableRowElement>(null);

  const answerOf = (saleId: string): Answer => answers[saleId] ?? OPEN;
  const current = letters[at] && answerOf(letters[at].saleId).state === "open" ? letters[at] : null;
  const left = letters.filter((l) => answerOf(l.saleId).state === "open").length;
  // Stamps of the letter's own currency: another one cannot have been on it.
  const usable = stamps.filter((s) => s.currency === current?.currency);
  // Once every letter is answered the bar keeps its stamps, unseen, and so its height.
  const offered = current ? usable : stamps.filter((s) => s.currency === letters[0]?.currency);
  const lastFits = !!last && last.every((l) => usable.some((s) => s.id === l.stampId));

  useEffect(() => {
    rowRef.current?.scrollIntoView({ block: "nearest" });
    // A button just pressed keeps the focus, and once disabled it swallows every key.
    if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
  }, [at]);

  function goTo(index: number) {
    setAt(index);
    setLines([]);
  }

  async function answer(letter: PastLetter, given: FrankingPick[] | null) {
    setError(undefined);
    setAnswers((a) => ({ ...a, [letter.saleId]: { state: "saving" } }));
    if (given) setLast(given);
    // The next one can be filled in while this is saved. From the last, back to one passed over.
    const open = (l: PastLetter) => l.saleId !== letter.saleId && answerOf(l.saleId).state === "open";
    const after = letters.findIndex((l, i) => i > at && open(l));
    const next = after >= 0 ? after : letters.findIndex(open);
    goTo(next >= 0 ? next : letters.length);
    const failed = await write(async () => {
      const { recordPastFrankingAction } = await import("@/app/actions/postage-stamps");
      return recordPastFrankingAction(collectionId, letter.saleId, given, given !== null && setPostage);
    });
    if (failed) setError(`Sale #${letter.saleNo}: ${failed}`);
    setAnswers((a) => ({
      ...a,
      [letter.saleId]: failed ? OPEN : given ? { state: "saved", lines: given } : { state: "unknown" },
    }));
  }

  async function undo(letter: PastLetter, index: number) {
    const before = answerOf(letter.saleId);
    setError(undefined);
    setAnswers((a) => ({ ...a, [letter.saleId]: { state: "saving" } }));
    const failed = await write(async () => {
      const { undoFrankingAction } = await import("@/app/actions/postage-stamps");
      return undoFrankingAction(collectionId, letter.saleId);
    });
    setAnswers((a) => ({ ...a, [letter.saleId]: failed ? before : OPEN }));
    if (failed) setError(`Sale #${letter.saleNo}: ${failed}`);
    else {
      setAt(index);
      setLines(before.state === "saved" ? before.lines : []);
    }
  }

  const change = (stampId: string, by: number) =>
    setLines((now) => {
      const quantity = (now.find((l) => l.stampId === stampId)?.quantity ?? 0) + by;
      const others = now.some((l) => l.stampId === stampId)
        ? now.map((l) => (l.stampId === stampId ? { stampId, quantity } : l))
        : [...now, { stampId, quantity }];
      return others.filter((l) => l.quantity > 0);
    });

  /** *+ other value*: a stamp they no longer have, kept at none on hand. */
  async function addValue(value: string): Promise<boolean> {
    if (!current) return false;
    const have = usable.find((s) => s.mark === null && toCents(s.value) === toCents(value));
    if (have) {
      change(have.id, 1);
      return true;
    }
    setError(undefined);
    const { addPastPostageStampAction } = await import("@/app/actions/postage-stamps");
    const result = await addPastPostageStampAction(collectionId, value, current.currency);
    if (result.status === "error") {
      setError(result.message);
      return false;
    }
    setStamps((all) => [
      ...all,
      {
        id: result.stampId,
        mark: null,
        value: fromCents(toCents(value)),
        currency: current.currency,
        abroad: false,
        onHand: 0,
        service: null,
        used: true,
        batches: [],
        loose: 0,
        withoutPurchase: 0,
        costOnHand: "0.00",
      },
    ]);
    change(result.stampId, 1);
    return true;
  }

  const keys = {
    Enter: () => current && lines.length > 0 && void answer(current, lines),
    d: () => current && void answer(current, null),
    "=": () => last && lastFits && setLines(last),
    Backspace: () => lines.length > 0 && change(lines[lines.length - 1].stampId, -1),
  };
  const keysRef = useRef(keys);
  useEffect(() => {
    keysRef.current = keys;
  });
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      // A field keeps its keys, and Enter on a focused button presses that button.
      if (target?.closest("input:not([type=checkbox]), textarea, select")) return;
      if (e.key === "Enter" && target?.closest("button, a")) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (!(key in keysRef.current)) return;
      e.preventDefault();
      keysRef.current[key as keyof typeof keys]();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <DialogShell
      title={left > 0 ? `Past letters, ${left} to fill in` : "Past letters"}
      onClose={onClose}
      maxWidth={`min(92rem, ${DIALOG_MAX_WIDTH})`}
      height={PICKER_DIALOG_HEIGHT}
    >
      <div style={{ padding: "0.75rem 1.5rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
        <span style={MUTED}>
          Fill in what you remember. It tells how fast each stamp goes; your stock stays as it is. A letter you skip is
          counted like the others of the same amount.
        </span>
        <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
          <input type="checkbox" checked={setPostage} onChange={(e) => setSetPostage(e.target.checked)} />
          Also set each sale&apos;s postage to the stamps entered
        </label>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "0 0.75rem" }}>
        <table style={{ width: "100%", tableLayout: "fixed", borderCollapse: "collapse", fontSize: "0.875rem" }}>
          <colgroup>
            {COLUMN_WIDTHS.map((width, i) => (
              <col key={i} style={{ width }} />
            ))}
          </colgroup>
          <thead style={{ position: "sticky", top: 0, background: "var(--color-bg-elevated)", zIndex: 1 }}>
            <tr style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
              <th style={HEAD}>Sale</th>
              <th style={HEAD}>Sent</th>
              <th style={HEAD}>Service</th>
              <th style={{ ...HEAD, textAlign: "right" }}>Due</th>
              <th style={HEAD}>Stamps</th>
              <th style={{ ...HEAD, textAlign: "right" }}>Total</th>
              <th style={HEAD} aria-label="Answer" />
            </tr>
          </thead>
          <tbody>
            {letters.map((letter, index) => {
              const given = answerOf(letter.saleId);
              const here = letter === current;
              const shown = here ? lines : given.state === "saved" ? given.lines : [];
              const total = frankingTotalCents(shown, stamps);
              return (
                <tr
                  key={letter.saleId}
                  ref={here ? rowRef : undefined}
                  aria-current={here || undefined}
                  onClick={() => !here && given.state === "open" && goTo(index)}
                  style={{
                    background: here ? "var(--color-accent-soft)" : undefined,
                    cursor: !here && given.state === "open" ? "pointer" : undefined,
                    height: "3.75rem",
                  }}
                >
                  <td style={{ ...CELL, fontWeight: 600 }}>
                    <Link href={`/c/${collectionSlug}/sales/${letter.saleId}`} target="_blank" onClick={(e) => e.stopPropagation()}>
                      #{letter.saleNo}
                    </Link>
                  </td>
                  <td style={{ ...CELL, whiteSpace: "nowrap" }}>{day(letter.sentOn)}</td>
                  <td style={CELL}>{letter.service}</td>
                  <td style={{ ...CELL, textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    {letter.due} {letter.currency}
                    {letter.postage !== null && (letter.postage !== letter.due || letter.postageCurrency !== letter.currency) && (
                      <div style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                        on the sale {letter.postage} {letter.postageCurrency}
                      </div>
                    )}
                  </td>
                  <td style={CELL}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem", flexWrap: "wrap" }}>
                      {shown.map((line) => {
                        const stamp = stamps.find((s) => s.id === line.stampId)!;
                        const tile = (
                          <>
                            <PostageStampTile stamp={stamp} small />
                            {line.quantity > 1 && <strong>× {line.quantity}</strong>}
                          </>
                        );
                        const style = { display: "inline-flex", alignItems: "center", gap: "0.25rem" };
                        return here ? (
                          <Tooltip key={line.stampId} content="Take one off">
                            <button
                              type="button"
                              aria-label={`Take one ${postageStampLabel(stamp)} off`}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={() => change(line.stampId, -1)}
                              style={{ ...BARE, ...style }}
                            >
                              {tile}
                            </button>
                          </Tooltip>
                        ) : (
                          <span key={line.stampId} style={style}>
                            {tile}
                          </span>
                        );
                      })}
                      {given.state === "unknown" && <span style={MUTED}>not remembered</span>}
                    </span>
                  </td>
                  <td style={{ ...CELL, textAlign: "right", whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                    {shown.length > 0 && <strong>{fromCents(total)}</strong>}
                    {here && lines.length > 0 && total !== toCents(letter.due) && (
                      <div style={{ fontSize: "0.75rem", color: "var(--color-warning)" }}>
                        {fromCents(Math.abs(toCents(letter.due) - total))} {total < toCents(letter.due) ? "to go" : "over"}
                      </div>
                    )}
                  </td>
                  <td style={{ ...CELL, textAlign: "right", whiteSpace: "nowrap" }}>
                    {given.state === "saving" && <span style={MUTED}>saving…</span>}
                    {(given.state === "saved" || given.state === "unknown") && (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem" }}>
                        {given.state === "saved" && (
                          <span style={{ color: "var(--color-success)", display: "inline-flex", alignItems: "center", gap: "0.25rem" }}>
                            <Icon name="check" size="sm" /> saved
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => void undo(letter, index)}
                          style={{ ...BARE, color: "var(--color-accent)" }}
                        >
                          undo
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div
        style={{
          borderTop: "1px solid var(--color-border)",
          padding: "0.75rem 1.5rem",
          display: "flex",
          alignItems: "center",
          gap: "0.625rem",
          minHeight: "4.5rem",
        }}
      >
        <span style={{ ...MUTED, flex: "0 0 12rem" }}>
          {current ? "Click a stamp to add it:" : "Every letter here is answered."}
        </span>
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            alignItems: "center",
            gap: "0.625rem",
            flexWrap: "wrap",
            visibility: current ? undefined : "hidden",
          }}
        >
          {offered.map((stamp) => (
            <button
              key={stamp.id}
              type="button"
              aria-label={`Add one ${postageStampLabel(stamp)}`}
              // The focus stays where it was, so that Enter goes to the next letter and adds no stamp.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => change(stamp.id, 1)}
              style={BARE}
            >
              <PostageStampTile stamp={stamp} small />
            </button>
          ))}
          {/* As wide with its field open as closed, so that opening it wraps nothing. */}
          <span style={{ width: "11rem" }}>{current && <OtherValue currency={current.currency} onAdd={addValue} />}</span>
        </div>
      </div>
      <DialogActions
        cancelLabel="Close"
        onCancel={onClose}
        actionLabel="Next (Enter)"
        onAction={() => keys.Enter()}
        disabled={!current || lines.length === 0}
        error={error}
        beforeAction={
          <>
            <DialogSecondaryButton type="button" disabled={!current || !lastFits} onClick={() => keys["="]()}>
              Same as the one before (=)
            </DialogSecondaryButton>
            <DialogSecondaryButton type="button" disabled={!current} onClick={() => keys.d()}>
              Don&apos;t remember (D)
            </DialogSecondaryButton>
          </>
        }
      />
    </DialogShell>
  );
}

async function write(run: () => Promise<{ status: string; message?: string }>): Promise<string | null> {
  try {
    const result = await run();
    return result.status === "success" ? null : (result.message ?? "It was not saved.");
  } catch {
    return "It was not saved. Try again.";
  }
}

/** A value that is not in the list, because none are left and it was never entered. */
function OtherValue({ currency, onAdd }: { currency: string; onAdd: (value: string) => Promise<boolean> }) {
  const [text, setText] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  if (text === null) {
    return (
      <DialogSecondaryButton type="button" onClick={() => setText("")}>
        + other value
      </DialogSecondaryButton>
    );
  }
  const value = normalizeDecimalInput(text).trim();
  const add = async () => {
    if (adding) return;
    if (!(toCents(value) > 0)) return setText(null);
    setAdding(true);
    if (await onAdd(value)) setText(null);
    setAdding(false);
  };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
      <NumericInput
        kind="amount"
        aria-label={`Another value in ${currency}`}
        autoFocus
        value={text}
        disabled={adding}
        placeholder="0.00"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void add();
          }
        }}
        style={{ ...INPUT_STYLE, width: "5.5rem", textAlign: "right" }}
      />
      <DialogSecondaryButton type="button" disabled={adding} onClick={() => void add()}>
        Add
      </DialogSecondaryButton>
    </span>
  );
}
