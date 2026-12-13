"use client";

import { Tooltip } from "./tooltip";
import { PRICE_STALE_ICON } from "./chip-styles";
import { Icon } from "@/app/icons";

/**
 * Warning marker shown next to a price that is from an older catalog edition — older than the newest
 * edition of the same catalogue in the collection.
 *
 * A single figure (a stamp's price, a copy's value) passes nothing. A **sum** (a set, an offer, a
 * holdings total, #3070) passes `count` — how many of its figures are from an older edition — and
 * `of`, how many figures it was summed over when that is known, so the hover says how much of the
 * total rests on them.
 */
export function StalePriceIcon({
  count,
  of,
  unit = ["copy", "copies"],
  year,
}: {
  count?: number;
  of?: number;
  /** What the sum is counted in, singular and plural — copies unless said otherwise. */
  unit?: readonly [string, string];
  /** A single figure's edition year, where it is known (#3207). */
  year?: number;
} = {}) {
  const sum = count !== undefined;
  const copies = (n: number) => `${n} ${n === 1 ? unit[0] : unit[1]}`;
  const body = !sum
    ? year !== undefined
      ? `This price is from the ${year} catalog edition; a newer edition exists.`
      : "This price is from an older catalog edition; a newer edition exists."
    : of !== undefined && of > 0
      ? `${count} of ${copies(of)} priced from an older catalog edition; a newer edition exists.`
      : `${copies(count)} priced from an older catalog edition; a newer edition exists.`;
  return (
    <Tooltip
      align="end"
      content={
        <>
          <div style={{ fontWeight: 600, marginBottom: "0.15rem" }}>
            {sum ? "Older-edition prices" : "Older-edition price"}
          </div>
          <div style={{ color: "var(--color-text-secondary)" }}>{body}</div>
          <div style={{ color: "var(--color-text-muted)" }}>
            {sum
              ? "Open the stamps' Prices tabs to record updated prices."
              : "Open the stamp's Prices tab to record an updated price."}
          </div>
        </>
      }
    >
      <span aria-label={sum ? "Older-edition prices" : "Older-edition price"} style={PRICE_STALE_ICON}>
        <Icon name="warning" size="sm" />
      </span>
    </Tooltip>
  );
}
