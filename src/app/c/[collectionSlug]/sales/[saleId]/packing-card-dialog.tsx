"use client";

import { useState } from "react";
import {
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogShell,
  LabelWithError,
} from "@/app/dialog-shell";
import { CHIP, INPUT_STYLE } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { Segmented } from "@/app/c/[collectionSlug]/shared/segmented";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import type { PackingFormatSummary } from "@/lib/packing-list";
import {
  PACKING_CARD_NAME_MAX,
  PACKING_MODE_ORDERS,
  type PackingCardChoice,
  type PackingLocationCount,
  type PackingWalk,
} from "@/lib/packing-mode";
import { PackingLocationList } from "./packing-locations";

/** Fixed, so the list scrolls inside and the buttons never move. */
const HEIGHT = "min(100vh - 4rem, 44rem)";

/** What a card is and is called; `walk` only where the dialog asks for the order. */
export interface PackingCardAnswer {
  supplyId: string | null;
  name: string;
  walk?: PackingWalk;
}

/**
 * **What are you packing onto?** (#3718): the question that starts packing, starts the next card, and
 * changes what a card is. The first one asks for the order too.
 *
 * `initialSupplyId` is what is ticked when it opens — `undefined` for nothing, so that the first card
 * ever is chosen on purpose: a supply leaves stock with the answer.
 */
export function PackingCardDialog({
  title,
  intro,
  actionLabel,
  toPack,
  locations,
  choices,
  initialSupplyId,
  initialName,
  initialWalk,
  isPending,
  error,
  onSubmit,
  onClose,
}: {
  title: string;
  intro?: string;
  actionLabel: string;
  /** What is still to pack, by issue format (#3732): it says how large a card to take. */
  toPack?: PackingFormatSummary;
  /** Which locations it comes from (#3733), beside the questions: what to bring before packing starts. */
  locations?: readonly PackingLocationCount[];
  choices: readonly PackingCardChoice[];
  initialSupplyId: string | null | undefined;
  /** Left out where the name is not asked for. */
  initialName?: string;
  /** Left out where the order is not asked for. */
  initialWalk?: PackingWalk;
  isPending: boolean;
  error: string | undefined;
  onSubmit: (answer: PackingCardAnswer) => void;
  onClose: () => void;
}) {
  const [supplyId, setSupplyId] = useState(() =>
    choices.some((c) => c.id === initialSupplyId) ? initialSupplyId : undefined
  );
  const [name, setName] = useState(initialName ?? "");
  const [walk, setWalk] = useState(initialWalk);
  const canSubmit = supplyId !== undefined && !isPending;

  return (
    <DialogShell
      title={title}
      onClose={() => {
        if (!isPending) onClose();
      }}
      maxWidth={locations ? "64rem" : "42rem"}
      height={HEIGHT}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (supplyId !== undefined && !isPending) onSubmit({ supplyId, name, walk });
        }}
        style={{ display: "contents" }}
      >
        <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
          <div
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              gap: "1rem",
              padding: "1.25rem 1.5rem",
            }}
          >
            {intro && (
              <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>{intro}</p>
            )}
            {walk && (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                <span style={CAPTION}>Order</span>
                <Segmented
                  value={walk.order}
                  onChange={(order) => setWalk({ ...walk, order })}
                  options={PACKING_MODE_ORDERS.map((o) => ({ value: o.key, label: o.label }))}
                  disabled={isPending}
                />
                <label style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", fontSize: "0.875rem" }}>
                  <input
                    type="checkbox"
                    checked={walk.lotsTogether}
                    onChange={(e) => setWalk({ ...walk, lotsTogether: e.target.checked })}
                  />
                  Keep lots together
                </label>
              </div>
            )}
            {toPack && toPack.total > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", flexShrink: 0 }}>
                <span style={CAPTION}>Still to pack · {toPack.total}</span>
                <ul
                  aria-label="Still to pack, by issue format"
                  style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem", margin: 0, padding: 0, listStyle: "none" }}
                >
                  {toPack.lines.map((line) => (
                    <li key={line.key} style={{ ...CHIP, fontSize: "0.8125rem" }}>
                      {line.label}
                      {line.abbreviation && ` (${line.abbreviation})`}{" "}
                      <strong style={{ color: "var(--color-text-primary)" }}>{line.count}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: "0.5rem" }}>
              <span style={CAPTION}>What are you packing onto?</span>
              <div
                role="radiogroup"
                aria-label="What are you packing onto?"
                style={{
                  flex: 1,
                  minHeight: 0,
                  overflowY: "auto",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.375rem",
                }}
              >
                {choices.map((choice) => {
                  const on = choice.id === supplyId;
                  return (
                    <label
                      key={choice.id ?? ""}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.625rem",
                        padding: "0.5rem 0.75rem",
                        borderRadius: "0.5rem",
                        border: `1px solid ${on ? "var(--color-accent)" : "var(--color-border)"}`,
                        background: on ? "var(--color-accent-soft)" : "var(--color-bg-elevated)",
                        cursor: "pointer",
                        fontSize: "0.875rem",
                        flexShrink: 0,
                      }}
                    >
                      <input
                        type="radio"
                        name="packing-card-supply"
                        checked={on}
                        disabled={isPending}
                        onChange={() => setSupplyId(choice.id)}
                      />
                      <span style={{ flex: 1, minWidth: 0, fontWeight: on ? 600 : 500, color: "var(--color-text-primary)" }}>
                        {choice.name}
                      </span>
                      <span style={{ fontSize: "0.8125rem", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>
                        {choice.available === null
                          ? "a re-used card · nothing taken from stock"
                          : `${choice.available} on hand`}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
            {initialName !== undefined && (
              <div style={{ flexShrink: 0 }}>
                <LabelWithError htmlFor="packing-card-name">Name on the packing list</LabelWithError>
                <TextInput
                  id="packing-card-name"
                  value={name}
                  maxLength={PACKING_CARD_NAME_MAX}
                  disabled={isPending}
                  onChange={(e) => setName(e.target.value)}
                  style={INPUT_STYLE}
                />
                <p style={{ margin: "0.375rem 0 0", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                  The buyer sees this name, never the supply&apos;s.
                </p>
              </div>
            )}
          </div>
          {locations && (
            <div
              style={{
                width: "22rem",
                flexShrink: 0,
                minHeight: 0,
                display: "flex",
                flexDirection: "column",
                gap: "0.5rem",
                padding: "1.25rem 1.5rem",
                borderLeft: "1px solid var(--color-border)",
              }}
            >
              <span style={CAPTION}>Where they are · {locations.length}</span>
              <PackingLocationList locations={locations} />
            </div>
          )}
        </div>
        <DialogFooter error={error}>
          <DialogSecondaryButton disabled={isPending} onClick={onClose}>
            Cancel
          </DialogSecondaryButton>
          <DialogPrimaryButton
            type="submit"
            // With nothing ticked yet the button cannot take the focus; the first choice does.
            data-autofocus={supplyId === undefined ? undefined : ""}
            disabled={!canSubmit}
          >
            {isPending ? "Saving…" : actionLabel}
          </DialogPrimaryButton>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}

const CAPTION: React.CSSProperties = {
  fontSize: "0.75rem",
  fontWeight: 600,
  color: "var(--color-text-secondary)",
};
