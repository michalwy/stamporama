"use client";

import { useId } from "react";
import { LabelWithError } from "@/app/dialog-shell";
import { INPUT_STYLE } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { NumericInput } from "@/app/c/[collectionSlug]/shared/numeric-input";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import type { CarrierData } from "@/lib/carriers";
import { normalizeDecimalInput } from "@/lib/decimal-input";
import { toCents } from "@/lib/franking-rules";
import type { PostageStampWorth } from "@/lib/postage-stamps";

// The fields that name a kind of postage stamp, on *Postage stamps* (#3746) and on a purchase's postage
// lines (#3753).

/** A whole number as typed; null while it is none. */
export function wholeNumber(text: string): number | null {
  const value = normalizeDecimalInput(text).trim();
  return /^\d+$/.test(value) ? Number(value) : null;
}

// ── A stamp without a printed value ──────────────────────────────────────────

export interface MarkForm {
  mark: string;
  /** A service's id, or "" for an amount of its own. */
  serviceId: string;
  value: string;
  currency: string;
  abroad: boolean;
}

/** What it is worth as the form says it; null while the amount is missing. */
export function worthOf(form: MarkForm): PostageStampWorth | null {
  if (form.serviceId) return { serviceId: form.serviceId };
  const value = normalizeDecimalInput(form.value).trim();
  return toCents(value) > 0 ? { value, currency: form.currency } : null;
}

/** What a stamp without a printed value can be worth: an amount, or as much as a service costs. */
function WorthOptions({ carriers }: { carriers: readonly CarrierData[] }) {
  return (
    <>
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
    </>
  );
}

export function MarkFields({
  form,
  setForm,
  carriers,
  isPending,
  autoFocus = true,
}: {
  form: MarkForm;
  setForm: (form: MarkForm) => void;
  carriers: readonly CarrierData[];
  isPending: boolean;
  autoFocus?: boolean;
}) {
  // One window can hold several of these (#3753).
  const id = useId();
  const set = (patch: Partial<MarkForm>) => setForm({ ...form, ...patch });
  return (
    <>
      <div>
        <LabelWithError htmlFor={`${id}-mark`}>What is on the stamp</LabelWithError>
        <TextInput
          id={`${id}-mark`}
          value={form.mark}
          onChange={(e) => set({ mark: e.target.value })}
          placeholder="e.g. A, 1st, Priority"
          maxLength={40}
          autoFocus={autoFocus}
          disabled={isPending}
          style={INPUT_STYLE}
        />
      </div>
      <div style={{ display: "flex", gap: "1rem" }}>
        <div style={{ flex: 2, minWidth: 0 }}>
          <LabelWithError htmlFor={`${id}-worth`}>Worth</LabelWithError>
          <select
            id={`${id}-worth`}
            value={form.serviceId}
            onChange={(e) => set({ serviceId: e.target.value })}
            disabled={isPending}
            style={{ ...INPUT_STYLE, cursor: "pointer" }}
          >
            <WorthOptions carriers={carriers} />
          </select>
        </div>
        {!form.serviceId && (
          <div style={{ flex: 1 }}>
            <LabelWithError htmlFor={`${id}-value`}>Amount ({form.currency})</LabelWithError>
            <NumericInput
              kind="amount"
              id={`${id}-value`}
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

/** The same fields in one line, for a row that has its column names elsewhere (#3764). */
export function MarkFieldsInLine({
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
      <TextInput
        aria-label="What is on the stamp"
        value={form.mark}
        onChange={(e) => set({ mark: e.target.value })}
        placeholder="e.g. A, 1st"
        maxLength={40}
        autoFocus
        disabled={isPending}
        style={{ ...INPUT_STYLE, width: "6.5rem", flexShrink: 0 }}
      />
      <select
        aria-label="Worth"
        value={form.serviceId}
        onChange={(e) => set({ serviceId: e.target.value })}
        disabled={isPending}
        style={{ ...INPUT_STYLE, flex: 1, width: 0, minWidth: "6rem", cursor: "pointer" }}
      >
        <WorthOptions carriers={carriers} />
      </select>
      {!form.serviceId && (
        <NumericInput
          kind="amount"
          aria-label={`Amount (${form.currency})`}
          placeholder={form.currency}
          value={form.value}
          onChange={(e) => set({ value: e.target.value })}
          disabled={isPending}
          style={{ ...INPUT_STYLE, width: "5rem", flexShrink: 0 }}
        />
      )}
      <Tooltip content="Also suggest it on letters abroad">
        <label style={{ display: "flex", alignItems: "center", gap: "0.375rem", fontSize: "0.875rem" }}>
          <input
            type="checkbox"
            checked={form.abroad}
            onChange={(e) => set({ abroad: e.target.checked })}
            disabled={isPending}
          />
          Abroad
        </label>
      </Tooltip>
    </>
  );
}
