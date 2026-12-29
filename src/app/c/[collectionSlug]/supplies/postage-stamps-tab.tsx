"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  ConfirmDialog,
  DialogActions,
  DialogBody,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogShell,
  LabelWithError,
} from "@/app/dialog-shell";
import { INPUT_STYLE } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { PostageStampTile } from "@/app/c/[collectionSlug]/shared/postage-stamp-tile";
import { RowActionsMenu } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { Icon } from "@/app/icons";
import type { CarrierData } from "@/lib/carriers";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { fromCents, postageStampLabel, toCents } from "@/lib/franking-rules";
import { lastsText, STAMP_BUY_WEEKS, STAMP_USE_WEEKS, STAMP_WARN_WEEKS } from "@/lib/postage-stamp-use";
import type { PostageStampAddition, PostageStampData, PostageStampWorth } from "@/lib/postage-stamps";
import type { PastLetter, PostageStampUse } from "@/lib/sales/letters";
import { PastLettersDialog } from "./past-letters-dialog";
import { CARD, CELL, HEAD, NUM, TABLE } from "./supplies-shared";

// The *Postage stamps* tab (#3746): what letters are franked with, how many of each are on hand, and what
// they are worth together. A sale's *Franking* card suggests from these and takes them when they are stuck
// on; here they are added, counted and named. How fast each goes, and which to buy, is read from the letters
// sent (#3747), those with no stamps recorded estimated; *Past letters* fills them in.

type Dialog =
  | { kind: "add" }
  | { kind: "past" }
  | { kind: "count"; stamp: PostageStampData }
  | { kind: "edit"; stamp: PostageStampData }
  | { kind: "delete"; stamp: PostageStampData };

const NOTE: React.CSSProperties = { margin: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)", lineHeight: 1.5 };

/** What is on hand at the value printed or given, one total for each currency. */
function totals(stamps: readonly PostageStampData[]): string {
  const byCurrency = new Map<string, number>();
  for (const s of stamps) {
    byCurrency.set(s.currency, (byCurrency.get(s.currency) ?? 0) + s.onHand * toCents(s.value));
  }
  return [...byCurrency].map(([currency, cents]) => `${fromCents(cents)} ${currency}`).join(" + ");
}

export function PostageStampsTab({
  collectionId,
  use,
  pastLetters,
  carriers,
  baseCurrency,
}: {
  collectionId: string;
  use: PostageStampUse;
  pastLetters: readonly PastLetter[];
  carriers: readonly CarrierData[];
  baseCurrency: string;
}) {
  const { stamps, warnWeeks } = use;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState<string | undefined>();

  function run(fn: () => Promise<{ status: string; message?: string }>) {
    setError(undefined);
    startTransition(async () => {
      const result = await fn();
      if (result.status === "success") {
        router.refresh();
        setDialog(null);
      } else {
        setError(result.message);
      }
    });
  }

  function open(next: Dialog) {
    setError(undefined);
    setDialog(next);
  }

  const close = () => {
    if (!isPending) setDialog(null);
  };
  const shared = { isPending, error, onClose: close };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
      <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
        <span style={{ fontSize: "0.9375rem", color: "var(--color-text-secondary)", fontVariantNumeric: "tabular-nums" }}>
          {stamps.length > 0
            ? `${stamps.reduce((sum, s) => sum + s.onHand, 0)} on hand, ${totals(stamps)}`
            : "Enter the postage stamps you have, and each sale says which to stick on its letter."}
        </span>
        {stamps.length > 0 && (
          <label style={{ ...NOTE, display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
            Warn when a stamp lasts less than
            <select
              value={warnWeeks}
              disabled={isPending}
              onChange={(e) => {
                const weeks = Number(e.target.value);
                run(async () => {
                  const { setPostageStampWarnWeeksAction } = await import("@/app/actions/postage-stamps");
                  return setPostageStampWarnWeeksAction(collectionId, weeks);
                });
              }}
              style={{ ...INPUT_STYLE, width: "auto", padding: "0.25rem 0.5rem", cursor: "pointer" }}
            >
              {STAMP_WARN_WEEKS.map((weeks) => (
                <option key={weeks} value={weeks}>
                  {weeks === 1 ? "1 week" : `${weeks} weeks`}
                </option>
              ))}
            </select>
          </label>
        )}
        {error && !dialog && <span style={{ fontSize: "0.8125rem", color: "var(--color-error)" }}>{error}</span>}
        <span style={{ flex: 1 }} />
        {pastLetters.length > 0 && stamps.length > 0 && (
          <DialogSecondaryButton type="button" onClick={() => open({ kind: "past" })}>
            Past letters · {pastLetters.length}
          </DialogSecondaryButton>
        )}
        <DialogPrimaryButton type="button" onClick={() => open({ kind: "add" })}>
          + Add stamps
        </DialogPrimaryButton>
      </div>

      {stamps.length > 0 && (
        <section style={CARD}>
          <table style={TABLE}>
            <thead>
              <tr>
                <th style={{ ...HEAD, width: "1%" }}>Stamp</th>
                <th style={HEAD}>Pays</th>
                <th style={{ ...HEAD, ...NUM }}>On hand</th>
                <th style={{ ...HEAD, ...NUM }}>Used in {STAMP_USE_WEEKS} weeks</th>
                <th style={{ ...HEAD, ...NUM }}>Lasts about</th>
                <th style={{ ...HEAD, ...NUM }}>Buy to last {STAMP_BUY_WEEKS} weeks</th>
                <th style={{ ...HEAD, width: "1%" }} aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {stamps.map((stamp) => (
                <tr key={stamp.id} style={{ background: stamp.runningLow ? "var(--color-warning-soft)" : undefined }}>
                  <td style={CELL}>
                    <PostageStampTile stamp={stamp} small />
                  </td>
                  <td style={CELL}>
                    <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>
                      {stamp.value} {stamp.currency}
                    </span>
                    {stamp.mark !== null && (
                      <span style={{ marginLeft: "0.625rem", fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
                        {[
                          `“${stamp.mark}”`,
                          stamp.service && `as ${stamp.service.label}`,
                          stamp.abroad && "also on letters abroad",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    )}
                  </td>
                  <td style={{ ...CELL, ...NUM, fontWeight: 600, color: stamp.onHand === 0 ? "var(--color-text-muted)" : undefined }}>
                    {stamp.onHand}
                  </td>
                  <td style={{ ...CELL, ...NUM, color: stamp.went === 0 ? "var(--color-text-muted)" : undefined }}>
                    {stamp.went}
                  </td>
                  <td
                    style={{
                      ...CELL,
                      ...NUM,
                      fontWeight: stamp.runningLow ? 600 : undefined,
                      color: stamp.runningLow
                        ? "var(--color-warning)"
                        : stamp.went === 0
                          ? "var(--color-text-muted)"
                          : undefined,
                    }}
                  >
                    {lastsText(stamp)}
                    {stamp.runningLow && stamp.onHand > 0 && " · running low"}
                  </td>
                  <td style={{ ...CELL, ...NUM, fontWeight: stamp.toBuy > 0 ? 600 : undefined }}>
                    {stamp.toBuy > 0 ? stamp.toBuy : <span style={{ color: "var(--color-text-muted)" }}>—</span>}
                  </td>
                  <td style={{ ...CELL, padding: "0.25rem 0.75rem" }}>
                    <RowActionsMenu
                      ariaLabel={`Actions for ${postageStampLabel(stamp)}`}
                      actions={[
                        { key: "count", label: "Correct count", icon: "check", onSelect: () => open({ kind: "count", stamp }) },
                        ...(stamp.mark === null
                          ? []
                          : [{ key: "edit", label: "Edit", icon: "edit" as const, onSelect: () => open({ kind: "edit", stamp }) }]),
                        {
                          key: "delete",
                          label: "Delete",
                          icon: "delete",
                          danger: true,
                          separatorBefore: true,
                          disabled: stamp.used,
                          hint: stamp.used ? "It is on a letter, so it stays. Its count can be 0." : undefined,
                          onSelect: () => open({ kind: "delete", stamp }),
                        },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {use.letters.length > 0 && (
            <p style={{ ...NOTE, padding: "0.625rem 0.75rem", borderTop: "1px solid var(--color-border)" }}>
              Your letters in the last {STAMP_USE_WEEKS} weeks:{" "}
              {use.letters.map((l) => `${l.count} at ${l.due} ${l.currency}`).join(", ")}.
              {use.estimated > 0 &&
                ` ${use.estimated} of them ${use.estimated === 1 ? "has" : "have"} no stamps recorded, and ${use.estimated === 1 ? "is" : "are"} counted like the others of the same amount.`}
            </p>
          )}
        </section>
      )}

      {dialog?.kind === "add" && (
        <AddStampsDialog
          {...shared}
          stamps={stamps}
          carriers={carriers}
          baseCurrency={baseCurrency}
          onAdd={(additions) =>
            run(async () => {
              const { addPostageStampsAction } = await import("@/app/actions/postage-stamps");
              return addPostageStampsAction(collectionId, additions);
            })
          }
        />
      )}
      {dialog?.kind === "past" && (
        <PastLettersDialog
          collectionId={collectionId}
          stamps={stamps}
          initialLetters={pastLetters}
          onClose={() => {
            setDialog(null);
            router.refresh();
          }}
        />
      )}
      {dialog?.kind === "count" && (
        <CountDialog
          {...shared}
          stamp={dialog.stamp}
          onSave={(count) =>
            run(async () => {
              const { setPostageStampCountAction } = await import("@/app/actions/postage-stamps");
              return setPostageStampCountAction(collectionId, dialog.stamp.id, count);
            })
          }
        />
      )}
      {dialog?.kind === "edit" && (
        <EditStampDialog
          {...shared}
          stamp={dialog.stamp}
          carriers={carriers}
          baseCurrency={baseCurrency}
          onSave={(change) =>
            run(async () => {
              const { updatePostageStampAction } = await import("@/app/actions/postage-stamps");
              return updatePostageStampAction(collectionId, dialog.stamp.id, change);
            })
          }
        />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          {...shared}
          title="Delete postage stamp"
          message={`This deletes ${postageStampLabel(dialog.stamp)} and the ${dialog.stamp.onHand} on hand.`}
          actionLabel="Delete stamp"
          pendingLabel="Deleting…"
          onConfirm={() =>
            run(async () => {
              const { deletePostageStampAction } = await import("@/app/actions/postage-stamps");
              return deletePostageStampAction(collectionId, dialog.stamp.id);
            })
          }
        />
      )}
    </div>
  );
}

interface FormProps {
  isPending: boolean;
  error: string | undefined;
  onClose: () => void;
}

/** A whole number as typed; null while it is none. */
function wholeNumber(text: string): number | null {
  const value = normalizeDecimalInput(text).trim();
  return /^\d+$/.test(value) ? Number(value) : null;
}

// ── A stamp without a printed value ──────────────────────────────────────────

interface MarkForm {
  mark: string;
  /** A service's id, or "" for an amount of its own. */
  serviceId: string;
  value: string;
  currency: string;
  abroad: boolean;
}

/** What it is worth as the form says it; null while the amount is missing. */
function worthOf(form: MarkForm): PostageStampWorth | null {
  if (form.serviceId) return { serviceId: form.serviceId };
  const value = normalizeDecimalInput(form.value).trim();
  return toCents(value) > 0 ? { value, currency: form.currency } : null;
}

function MarkFields({
  form,
  setForm,
  carriers,
  isPending,
}: {
  form: MarkForm;
  setForm: (form: MarkForm) => void;
  carriers: readonly CarrierData[];
  isPending: boolean;
}) {
  const set = (patch: Partial<MarkForm>) => setForm({ ...form, ...patch });
  return (
    <>
      <div>
        <LabelWithError htmlFor="postage-stamp-mark">What is on the stamp</LabelWithError>
        <TextInput
          id="postage-stamp-mark"
          value={form.mark}
          onChange={(e) => set({ mark: e.target.value })}
          placeholder="e.g. A, 1st, Priority"
          maxLength={40}
          autoFocus
          disabled={isPending}
          style={INPUT_STYLE}
        />
      </div>
      <div style={{ display: "flex", gap: "1rem" }}>
        <div style={{ flex: 2, minWidth: 0 }}>
          <LabelWithError htmlFor="postage-stamp-worth">Worth</LabelWithError>
          <select
            id="postage-stamp-worth"
            value={form.serviceId}
            onChange={(e) => set({ serviceId: e.target.value })}
            disabled={isPending}
            style={{ ...INPUT_STYLE, cursor: "pointer" }}
          >
            <option value="">An amount</option>
            {carriers
              .filter((c) => c.services.length > 0)
              .map((carrier) => (
                <optgroup key={carrier.id} label={`As much as, ${carrier.name}`}>
                  {carrier.services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.cost} {s.currency})
                    </option>
                  ))}
                </optgroup>
              ))}
          </select>
        </div>
        {!form.serviceId && (
          <div style={{ flex: 1 }}>
            <LabelWithError htmlFor="postage-stamp-value">Amount ({form.currency})</LabelWithError>
            <NumericInput
              kind="amount"
              id="postage-stamp-value"
              value={form.value}
              onChange={(e) => set({ value: e.target.value })}
              disabled={isPending}
              style={INPUT_STYLE}
            />
          </div>
        )}
      </div>
      <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
        <input
          type="checkbox"
          checked={form.abroad}
          onChange={(e) => set({ abroad: e.target.checked })}
          disabled={isPending}
        />
        Also suggest it on letters abroad
      </label>
    </>
  );
}

// ── Dialogs ──────────────────────────────────────────────────────────────────

interface ValueRow {
  key: number;
  value: string;
  count: string;
}

/** *Add postage stamps*: printed values, several at once, or one stamp without a printed value. */
function AddStampsDialog({
  stamps,
  carriers,
  baseCurrency,
  isPending,
  error,
  onClose,
  onAdd,
}: FormProps & {
  stamps: readonly PostageStampData[];
  carriers: readonly CarrierData[];
  baseCurrency: string;
  onAdd: (additions: PostageStampAddition[]) => void;
}) {
  const [printed, setPrinted] = useState(true);
  const [currency, setCurrency] = useState(stamps[0]?.currency ?? baseCurrency);
  const [rows, setRows] = useState<ValueRow[]>([0, 1, 2].map((key) => ({ key, value: "", count: "" })));
  const [form, setForm] = useState<MarkForm>({ mark: "", serviceId: "", value: "", currency, abroad: false });
  const [markCount, setMarkCount] = useState("");
  const setRow = (key: number, patch: Partial<ValueRow>) =>
    setRows(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const additions = printed ? printedAdditions() : markAdditions();

  function printedAdditions(): PostageStampAddition[] | null {
    const filled = rows.filter((row) => row.value.trim() || row.count.trim());
    const out: PostageStampAddition[] = [];
    for (const row of filled) {
      const value = normalizeDecimalInput(row.value).trim();
      const count = wholeNumber(row.count);
      if (!(toCents(value) > 0) || !count) return null;
      out.push({ mark: null, value, currency, count });
    }
    return out.length > 0 ? out : null;
  }

  function markAdditions(): PostageStampAddition[] | null {
    const count = wholeNumber(markCount);
    const worth = worthOf({ ...form, currency });
    return form.mark.trim() && worth && count !== null
      ? [{ mark: form.mark, worth, abroad: form.abroad, count }]
      : null;
  }

  return (
    <DialogShell title="Add postage stamps" onClose={onClose} maxWidth="34rem" height="min(36rem, calc(100vh - 4rem))">
      <DialogBody>
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <div style={{ display: "flex", gap: "1.25rem", alignItems: "center", fontSize: "0.875rem" }}>
            {[true, false].map((choice) => (
              <label key={String(choice)} style={{ display: "flex", gap: "0.375rem", alignItems: "center" }}>
                <input
                  type="radio"
                  name="postage-stamp-kind"
                  checked={printed === choice}
                  onChange={() => setPrinted(choice)}
                  disabled={isPending}
                />
                {choice ? "Printed value" : "Without a printed value"}
              </label>
            ))}
            <span style={{ flex: 1 }} />
            <label style={{ display: "flex", gap: "0.375rem", alignItems: "center" }}>
              Currency
              <TextInput
                value={currency}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                maxLength={3}
                disabled={isPending}
                style={{ ...INPUT_STYLE, width: "4.5rem" }}
              />
            </label>
          </div>

          {printed ? (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: "0.5rem 1rem", alignItems: "center" }}>
                <LabelWithError>Value ({currency})</LabelWithError>
                <LabelWithError>How many</LabelWithError>
                <span />
                {rows.map((row, i) => (
                  <ValueRowFields
                    key={row.key}
                    row={row}
                    index={i}
                    isPending={isPending}
                    onChange={(patch) => setRow(row.key, patch)}
                    onRemove={rows.length > 1 ? () => setRows(rows.filter((r) => r.key !== row.key)) : undefined}
                  />
                ))}
              </div>
              <div>
                <DialogSecondaryButton
                  disabled={isPending}
                  onClick={() => setRows([...rows, { key: Math.max(...rows.map((r) => r.key)) + 1, value: "", count: "" }])}
                >
                  + Another value
                </DialogSecondaryButton>
              </div>
            </>
          ) : (
            <>
              <MarkFields form={{ ...form, currency }} setForm={setForm} carriers={carriers} isPending={isPending} />
              <div style={{ maxWidth: "10rem" }}>
                <LabelWithError htmlFor="postage-stamp-count">How many</LabelWithError>
                <NumericInput
                  kind="number"
                  id="postage-stamp-count"
                  inputMode="numeric"
                  value={markCount}
                  onChange={(e) => setMarkCount(e.target.value)}
                  disabled={isPending}
                  style={INPUT_STYLE}
                />
              </div>
            </>
          )}
          <p style={NOTE}>
            {printed
              ? "A value you already have is added to what is on hand. Enter only stamps still valid for postage."
              : "One you already have is added to what is on hand, and keeps its worth. Enter only stamps still valid for postage."}
          </p>
        </div>
      </DialogBody>
      <DialogActions
        actionLabel={isPending ? "Adding…" : "Add stamps"}
        onCancel={onClose}
        cancelDisabled={isPending}
        disabled={isPending || !additions}
        error={error}
        onAction={() => additions && onAdd(additions)}
      />
    </DialogShell>
  );
}

function ValueRowFields({
  row,
  index,
  isPending,
  onChange,
  onRemove,
}: {
  row: ValueRow;
  index: number;
  isPending: boolean;
  onChange: (patch: Partial<ValueRow>) => void;
  onRemove: (() => void) | undefined;
}) {
  return (
    <>
      <NumericInput
        kind="amount"
        aria-label={`Value ${index + 1}`}
        value={row.value}
        onChange={(e) => onChange({ value: e.target.value })}
        autoFocus={index === 0}
        disabled={isPending}
        style={INPUT_STYLE}
      />
      <NumericInput
        kind="number"
        inputMode="numeric"
        aria-label={`How many of value ${index + 1}`}
        value={row.count}
        onChange={(e) => onChange({ count: e.target.value })}
        disabled={isPending}
        style={INPUT_STYLE}
      />
      <button
        type="button"
        aria-label={`Remove value ${index + 1}`}
        tabIndex={-1}
        onClick={onRemove}
        disabled={isPending || !onRemove}
        style={{
          border: "none",
          background: "none",
          padding: "0.25rem",
          color: "var(--color-text-muted)",
          cursor: onRemove ? "pointer" : "default",
          visibility: onRemove ? undefined : "hidden",
        }}
      >
        <Icon name="close" size="sm" />
      </button>
    </>
  );
}

function CountDialog({
  stamp,
  isPending,
  error,
  onClose,
  onSave,
}: FormProps & { stamp: PostageStampData; onSave: (count: number) => void }) {
  const [text, setText] = useState(String(stamp.onHand));
  const count = wholeNumber(text);
  return (
    <DialogShell title={`Correct count, ${postageStampLabel(stamp)}`} onClose={onClose} maxWidth="26rem">
      <form
        style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (count !== null) onSave(count);
        }}
      >
        <DialogBody>
          <LabelWithError htmlFor="postage-stamp-counted">On hand now</LabelWithError>
          <NumericInput
            kind="number"
            id="postage-stamp-counted"
            inputMode="numeric"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onFocus={(e) => e.target.select()}
            autoFocus
            disabled={isPending}
            style={INPUT_STYLE}
          />
        </DialogBody>
        <DialogActions
          actionLabel={isPending ? "Saving…" : "Save"}
          onCancel={onClose}
          cancelDisabled={isPending}
          disabled={isPending || count === null}
          error={error}
        />
      </form>
    </DialogShell>
  );
}

function EditStampDialog({
  stamp,
  carriers,
  baseCurrency,
  isPending,
  error,
  onClose,
  onSave,
}: FormProps & {
  stamp: PostageStampData;
  carriers: readonly CarrierData[];
  baseCurrency: string;
  onSave: (change: { mark: string; worth: PostageStampWorth; abroad: boolean }) => void;
}) {
  const [form, setForm] = useState<MarkForm>({
    mark: stamp.mark ?? "",
    serviceId: stamp.service?.id ?? "",
    value: stamp.value,
    currency: stamp.currency || baseCurrency,
    abroad: stamp.abroad,
  });
  const worth = worthOf(form);
  const ready = form.mark.trim() !== "" && worth !== null;
  return (
    <DialogShell title={`Edit ${postageStampLabel(stamp)}`} onClose={onClose} maxWidth="34rem">
      <DialogBody>
        <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
          <MarkFields form={form} setForm={setForm} carriers={carriers} isPending={isPending} />
          <p style={NOTE}>Letters already franked keep the value they had.</p>
        </div>
      </DialogBody>
      <DialogActions
        actionLabel={isPending ? "Saving…" : "Save"}
        onCancel={onClose}
        cancelDisabled={isPending}
        disabled={isPending || !ready}
        error={error}
        onAction={() => worth && onSave({ mark: form.mark, worth, abroad: form.abroad })}
      />
    </DialogShell>
  );
}
