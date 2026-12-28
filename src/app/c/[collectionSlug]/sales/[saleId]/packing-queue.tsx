"use client";

import { Fragment } from "react";
import { CHIP } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import { formatItemNo } from "@/lib/item-number";
import { packingQueue, type PackingSession } from "@/lib/packing-mode";
import type { PackingModeCard, PackingModeCopy, PackingModeData } from "@/lib/sales/packing-mode-read";
import { locationName } from "./packing-locations";
import { CopyLine, SECTION_CAPTION } from "./packing-mode-parts";

/** The nearest copies: what is further away is only counted, and comes up as these are packed. */
const SHOWN = 50;

/**
 * **What comes next** (#3735): the copy on screen and the ones after it, across lots, in the order they
 * will come. The lot is still named, with how much of it is packed; a copy from another location than
 * the one before it says so in the warning colour, before the hand gets there.
 */
export function PackingQueue({
  collectionId,
  copies,
  session,
  lots,
  lotsTogether,
  cards,
  onTake,
}: {
  collectionId: string;
  /** Every copy of the sale, in walk order. */
  copies: readonly PackingModeCopy[];
  session: PackingSession;
  lots: PackingModeData["lots"];
  lotsTogether: boolean;
  cards: readonly PackingModeCard[];
  onTake: (id: string) => void;
}) {
  const queue = packingQueue(copies, session);
  const current = queue[0]?.copy;
  if (!current) return null;

  return (
    <div style={{ flex: 1, minHeight: "14rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <span style={SECTION_CAPTION}>Next · {queue.length} to pack</span>
      <div
        // The copy on screen is the first line, so each one starts the list at the top again.
        key={current.id}
        role="list"
        aria-label="The next copies to pack"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "flex",
          flexDirection: "column",
          gap: "0.375rem",
          paddingRight: "0.25rem",
        }}
      >
        {queue.slice(0, SHOWN).map(({ copy, skipped, newLocation, newLot }, i) => {
          // Lots mixed by the order would head every line, so only the one on screen is named then.
          const headed = newLot && (i === 0 || lotsTogether || copy.freeExtra);
          const sameLot = i > 0 && !lotsTogether && !copy.freeExtra && copy.lineId === current.lineId;
          return (
            <Fragment key={copy.id}>
              {headed && <LotHeading copy={copy} copies={copies} lots={lots} cards={cards} first={i === 0} />}
              <div role="listitem" style={{ flexShrink: 0 }}>
                <CopyLine
                  collectionId={collectionId}
                  copy={copy}
                  current={i === 0}
                  hint="Take it next"
                  onPick={i === 0 ? undefined : () => onTake(copy.id)}
                  detail={
                    <>
                      {formatItemNo(copy.itemNo)} ·{" "}
                      {i === 0 ? (
                        "on screen"
                      ) : (
                        <>
                          <span style={newLocation ? { fontWeight: 700, color: "var(--color-warning)" } : undefined}>
                            {newLocation && "→ "}
                            {locationName(copy.location)}
                          </span>
                          {copy.locationRef && ` · ${copy.locationRef}`}
                          {skipped && " · skipped"}
                        </>
                      )}
                    </>
                  }
                  end={sameLot ? <span style={{ ...CHIP, flexShrink: 0 }}>same lot</span> : undefined}
                />
              </div>
            </Fragment>
          );
        })}
        {queue.length > SHOWN && (
          <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>and {queue.length - SHOWN} more</span>
        )}
      </div>
    </div>
  );
}

/** The lot's name with how many of it are packed and on what. */
function LotHeading({
  copy,
  copies,
  lots,
  cards,
  first,
}: {
  copy: PackingModeCopy;
  copies: readonly PackingModeCopy[];
  lots: PackingModeData["lots"];
  cards: readonly PackingModeCard[];
  first: boolean;
}) {
  const own = copies.filter((c) => (copy.freeExtra ? c.freeExtra : c.lineId === copy.lineId));
  // A lot of one copy is named by the copy; a line keeps it from reading as part of the lot above.
  if (own.length < 2 && !copy.freeExtra) {
    return first ? null : <div aria-hidden style={{ borderTop: "1px solid var(--color-border)", flexShrink: 0 }} />;
  }
  const packed = own.filter((c) => c.state === "packed");
  const on = cards.filter((k) => packed.some((c) => c.cardId === k.id)).map((k) => k.name);
  return (
    <div style={{ display: "flex", flexDirection: "column", fontSize: "0.75rem", marginTop: "0.25rem", flexShrink: 0 }}>
      <span style={{ fontWeight: 600, color: "var(--color-text-secondary)", overflowWrap: "anywhere" }}>
        {copy.freeExtra ? "Free extras" : lots[copy.lineId]?.title}
      </span>
      <span style={{ color: "var(--color-text-muted)" }}>
        {packed.length} of {own.length} packed{on.length > 0 && ` · ${on.join(", ")}`}
      </span>
    </div>
  );
}
