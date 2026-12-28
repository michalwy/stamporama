"use client";

import { DialogBody, DialogSecondaryButton } from "@/app/dialog-shell";
import { formatItemNo } from "@/lib/item-number";
import type { PackingModeCard, PackingModeCopy } from "@/lib/sales/packing-mode-read";
import { copies, CopyLine, LeftOutChip, SECTION_CAPTION } from "./packing-mode-parts";

/** The end of Packing mode (#3718): the cards and what is on each, what is not in the parcel, and the
 *  supplies it used, where more can be added — an envelope, a stiffener. Moving the sale to *Packed* is
 *  the collector's own step, in the footer (#192). */
export function PackingModeEnd({
  collectionId,
  queue,
  cards,
  left,
  supplies,
  onPackAfterAll,
  onRevisit,
}: {
  collectionId: string;
  queue: readonly PackingModeCopy[];
  cards: readonly PackingModeCard[];
  /** Skipped copies left to pack. */
  left: number;
  supplies: React.ReactNode;
  /** A copy marked missing or damaged is packed after all: it comes on screen. */
  onPackAfterAll: (copy: PackingModeCopy) => void;
  onRevisit: () => void;
}) {
  const packed = queue.filter((c) => c.state === "packed");
  const loose = packed.filter((c) => !cards.some((k) => k.id === c.cardId)).length;
  const leftOut = queue.filter((c) => c.state === "missing" || c.state === "damaged");
  return (
    <DialogBody>
      <div style={{ maxWidth: "56rem", margin: "0 auto", display: "flex", flexDirection: "column", gap: "1.25rem" }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: "0.625rem" }}>
          <span style={{ fontSize: "1.25rem", fontWeight: 700 }}>
            {left > 0 ? `${copies(left)} still to pack` : "Packing is done"}
          </span>
          <span style={{ fontSize: "0.875rem", color: "var(--color-text-muted)" }}>
            {packed.length} of {queue.length} packed
          </span>
          {left > 0 && <DialogSecondaryButton onClick={onRevisit}>Go through the skipped</DialogSecondaryButton>}
        </div>

        {(cards.length > 0 || loose > 0) && (
          <section style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
            <span style={SECTION_CAPTION}>Cards</span>
            {cards.map((card) => (
              <div key={card.id} style={ROW}>
                <strong style={{ minWidth: "8rem" }}>{card.name}</strong>
                <span style={{ flex: 1, minWidth: 0, color: "var(--color-text-secondary)" }}>
                  {card.supplyName ?? <em>not from my supplies</em>}
                </span>
                <span>{packed.filter((c) => c.cardId === card.id).length}</span>
              </div>
            ))}
            {loose > 0 && (
              <div style={ROW}>
                <span style={{ flex: 1, color: "var(--color-text-muted)" }}>Not on a card, packed outside this mode</span>
                <span>{loose}</span>
              </div>
            )}
          </section>
        )}

        {leftOut.length > 0 && (
          <section style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
            <span style={SECTION_CAPTION}>Not in the parcel</span>
            {leftOut.map((c) => (
              <CopyLine
                key={c.id}
                collectionId={collectionId}
                copy={c}
                detail={[formatItemNo(c.itemNo), c.location, c.locationRef].filter(Boolean).join(" · ")}
                end={
                  <>
                    <LeftOutChip state={c.state === "missing" ? "missing" : "damaged"} />
                    <DialogSecondaryButton onClick={() => onPackAfterAll(c)}>Pack it after all</DialogSecondaryButton>
                  </>
                }
              />
            ))}
          </section>
        )}

        {supplies}
      </div>
    </DialogBody>
  );
}

const ROW: React.CSSProperties = {
  display: "flex",
  gap: "0.75rem",
  padding: "0.375rem 0.25rem",
  borderBottom: "1px solid var(--color-border)",
  fontSize: "0.875rem",
};
