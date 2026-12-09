"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { DialogSecondaryButton, LabelWithError } from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import { Tooltip } from "@/app/c/[collectionSlug]/shared/tooltip";
import { INPUT_STYLE } from "@/app/c/[collectionSlug]/shared/intake-condition-dialog";
import {
  countUnderRef,
  refFillFigures,
  resolveLocationRefChoice,
  type LocationRefInUse,
  type LocationRefUsage,
} from "@/lib/location-ref";
import { stockbookRefProblem } from "@/lib/ref-scheme";
import { InfoHint } from "./info-hint";
import { TextInput } from "./text-input";

/** The refs already written in one storage location, and the next one to suggest (#565). Read when
 * a filing dialog's location changes — the whole set at once, because a location holds as many refs
 * as it has cards in it, and having them client-side is what lets the dialog say how full `A147` is
 * the moment a ref is typed instead of a round trip per keystroke. */
export function useLocationRefUsage(collectionId: string, locationId: string) {
  return useQuery<LocationRefUsage>({
    queryKey: ["location-ref-usage", collectionId, locationId] as const,
    queryFn: async () => {
      const res = await fetch(
        `/api/collections/${collectionId}/locations/${locationId}/ref-usage`
      );
      if (!res.ok) throw new Error("Failed to fetch location refs");
      return res.json();
    },
    enabled: !!locationId,
  });
}

/**
 * The **Ref** box a filing dialog shows under its location picker: what card inside that location
 * the copies sit on (#565/#629), shared by Store on a purchase order and by Bulk edit on the Copies
 * list (#1334).
 *
 * **One component rather than two fields that agree today.** Both dialogs ask the same question of
 * the same location, and the answer has four moving parts — the card being packed, the next blank
 * one, what the typed ref holds before and after, and whether landing on it is the expected act — so
 * a second implementation is a second set of those four to keep in step. Filing from the Copies
 * list was the field without them, and remembering where a box's numbering stood is exactly what
 * Store had already stopped asking of the collector.
 *
 * **The card offered is the one being packed, not the next blank one** (#629). A transport card
 * takes twenty stamps and is filled over several sittings, so *continuing* `A147` is the ordinary
 * act and *starting* `A148` is the exception — and an app that opened on the next free number made
 * the collector type the previous one back in, every time, which is precisely the ref most easily
 * mistyped. Starting a new card is therefore an explicit press (*Next ref*) rather than a default,
 * and it fills the box the same way typing does: it is a suggestion the collector can still edit.
 *
 * Both come from the **target location**, never the batch being filed: the box is shared across
 * every purchase and every re-shuffle, and a per-batch counter would drop two `A147`s from two
 * stockbooks into one box. A location nothing has ever been ref'd in offers nothing and stays
 * blank — the normal case for an album, and the reason the ref is optional at all.
 *
 * Only the *typed* ref is the caller's state. Until the collector types, the box simply shows the
 * card this location is up to, derived rather than copied in, so switching location re-offers on
 * its own — and once they have typed, what they typed stands, because a typed ref is their answer
 * to *"where is this strip actually up to"*. The caller drops `typedRef` back to null when the
 * location changes; the counter belongs to the location, so a ref typed for the last one means
 * nothing here.
 *
 * **What the card holds now, what is going on, and what it will hold after** (#1535) is a strip of
 * three figures under the box rather than a sentence: cards are filled up to what they take, so
 * those are the numbers packing is done by, and a total left to arithmetic is the one most often
 * got wrong. A copy of the batch already on the card is neither added nor counted twice, which is
 * why the caller hands in {@link filingRefs} as well as the count.
 */
export function LocationRefField({
  id,
  locationId,
  typedRef,
  onTypedRefChange,
  disabled = false,
  /** How many copies are being filed. */
  count,
  /** The copies being filed that already sit in this location, by ref — undefined while still
   *  being read, which holds the figure strip back rather than showing an *Adding* that is wrong. */
  filingRefs,
  /** Where a strip of blank cards is printed from, when the dialog offers that link (#565). Store
   *  does; Bulk edit does not, because printing is a step before packing rather than after it. */
  printCardsHref,
  /** Anything the dialog needs to say about its own ref that is not true of the other's — Bulk
   *  edit's *left blank, the refs they carry now are cleared*, for one. Drawn only once a location
   *  is chosen, since until then the hint is *pick the location first* and nothing else applies. */
  extraHint,
  usage,
  nextRefLabel = "Next ref",
}: {
  id: string;
  /** Blank means no location is chosen yet, and the box is inert: a ref addresses a place *inside*
   *  a location, so there is nothing for it to name. */
  locationId: string;
  typedRef: string | null;
  onTypedRefChange: (ref: string) => void;
  disabled?: boolean;
  count: number;
  filingRefs: readonly LocationRefInUse[] | undefined;
  printCardsHref?: (printFrom: string) => string;
  extraHint?: ReactNode;
  /** The caller's own {@link useLocationRefUsage} — it needs the same reading for its action label
   *  and its submit, and two hooks over one key would be one cache entry read twice. */
  usage: ReturnType<typeof useLocationRefUsage>;
  /** What the start-a-new-card button says — *Next card* on Replacements (#1936), where the card is
   *  the unit the collector works in. */
  nextRefLabel?: string;
}) {
  /** The card being packed — the default (#629). */
  const highest = usage.data?.highest ?? null;
  /** The first blank one, offered only on request. */
  const suggestion = usage.data?.suggestion ?? null;
  const { ref, trimmed, collision, continuingCurrentCard, printFrom } = resolveLocationRefChoice(
    typedRef,
    usage.data
  );
  /** A stockbook's numbering (#2928): the wording speaks of strips, and a ref that does not fit the
   *  scheme is warned about — never refused, the ref being free text. */
  const scheme = usage.data?.scheme ?? null;
  const misfit = scheme && locationId ? stockbookRefProblem(trimmed, scheme, scheme.name ?? "this stockbook") : null;

  return (
    <div>
      <LabelWithError htmlFor={id}>Ref (optional)</LabelWithError>
      <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
        <TextInput
          id={id}
          value={locationId ? ref : ""}
          onChange={(e) => onTypedRefChange(e.target.value)}
          disabled={disabled || !locationId}
          placeholder={
            locationId
              ? (highest ?? (scheme ? (suggestion ?? "") : "No refs used here yet"))
              : "Choose a location first"
          }
          style={{
            ...INPUT_STYLE,
            fontVariantNumeric: "tabular-nums",
            ...(misfit
              ? { borderColor: "var(--color-warning-border)", background: "var(--color-warning-soft)" }
              : {}),
          }}
        />
        {/* Starting a new card, on request (#629). Shown only where there is a counter to count on
            from: a location that has never been ref'd in has no next number to offer, and inventing
            `1` for an album is exactly what the blank field prevents. It writes into the field
            rather than committing anything — the collector still sees the number they are about to
            file under, and can still change it. */}
        {locationId && suggestion != null && (
          <Tooltip
            content={
              scheme
                ? `Take the first free strip — fills in ${suggestion}`
                : `Start a new card — fills in ${suggestion}, the first ref not yet used here`
            }
            style={{ flexShrink: 0 }}
          >
            <DialogSecondaryButton
              disabled={disabled}
              onClick={() => onTypedRefChange(suggestion)}
              style={{ whiteSpace: "nowrap" }}
            >
              {nextRefLabel}
            </DialogSecondaryButton>
          </Tooltip>
        )}
        {/* A full stockbook has no free strip to offer; the button stays, greyed, and says why. */}
        {locationId && scheme && suggestion == null && !usage.isLoading && (
          <Tooltip content="Every strip of this stockbook holds copies" style={{ flexShrink: 0 }}>
            <DialogSecondaryButton disabled style={{ whiteSpace: "nowrap" }}>
              {nextRefLabel}
            </DialogSecondaryButton>
          </Tooltip>
        )}
      </div>
      {/* One short line under the box (#2937); the longer explanation sits behind an ⓘ. */}
      <p style={{ margin: "0.375rem 0 0", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
        {!locationId ? (
          "Pick the location first."
        ) : usage.isLoading ? (
          "Reading this location’s refs…"
        ) : scheme ? (
          stockbookHint(highest, suggestion, nextRefLabel)
        ) : highest == null ? (
          <>
            Leave blank for an album.{" "}
            <InfoHint>
              Nothing has been ref’d in this location yet. In an album the location itself is the
              address, so no ref is needed.
            </InfoHint>
          </>
        ) : (
          <>
            Filling {highest}
            {suggestion ? ` · ${nextRefLabel} starts ${suggestion}` : ""}.{" "}
            <InfoHint>
              {highest} is the card this location is up to. Keep filling it
              {suggestion ? `, or press ${nextRefLabel} to start ${suggestion}` : ""}.
            </InfoHint>
          </>
        )}{" "}
        {locationId && extraHint}
        {locationId && printCardsHref && (
          <Link
            href={printCardsHref(printFrom)}
            target="_blank"
            style={{ color: "var(--color-accent)" }}
          >
            Print blank ref cards
          </Link>
        )}
      </p>
      {misfit && (
        <p
          style={{
            margin: "0.375rem 0 0",
            display: "flex",
            gap: "0.375rem",
            alignItems: "flex-start",
            fontSize: "0.75rem",
            color: "var(--color-warning)",
          }}
        >
          <span style={{ display: "inline-flex", marginTop: "0.0625rem" }}>
            <Icon name="warning" size="sm" />
          </span>
          {misfit} It can still be saved.
        </p>
      )}
      {/* What the card holds now, what is going on, and the total after (#1535). Shown for any
          ref, a fresh card included — *now 0* reads the same way — and only once both reads are
          in, since an *Adding* computed before the batch's own refs arrive would count a copy
          already on the card a second time.

          Landing on a ref already in use is a **confirmation, not an error** (#629): a card holding
          twenty stamps is rarely filled in one sitting, so topping one up is the normal path. An
          unexpected collision (a typo) still reads differently from the expected one, so the card
          being packed is marked quietly and any other card already in use keeps the warning
          colour. Without the split, the default state of the dialog would carry a warning, and a
          warning shown every time is one nobody reads on the day it means something. */}
      {locationId && trimmed && usage.data && filingRefs && (
        <RefFillStrip
          refLabel={trimmed}
          figures={refFillFigures(collision, count, countUnderRef(filingRefs, trimmed))}
          tone={collision === 0 ? "new" : continuingCurrentCard ? "current" : "other"}
        />
      )}
    </div>
  );
}

/** The ref box's line for a stockbook (#2928): the strip last filed into is the one being packed, and
 * *Next ref* takes the first free strip — a strip freed by a sale included. */
function stockbookHint(current: string | null, firstFree: string | null, nextRefLabel: string): string {
  if (firstFree == null) {
    return current ? `Last filled ${current} · every strip holds copies.` : "Every strip holds copies.";
  }
  return current
    ? `Last filled ${current} · ${nextRefLabel}: first free strip ${firstFree}.`
    : `${nextRefLabel} takes the first free strip, ${firstFree}.`;
}

/** The three figures under the ref box (#1535): *On A147 now 40 · Adding 10 · After 50*, the total
 * set larger since it is the one the card is packed against. */
function RefFillStrip({
  refLabel,
  figures,
  tone,
}: {
  refLabel: string;
  figures: { now: number; adding: number; after: number };
  /** `new` — nothing under this ref yet; `current` — the card the location is up to; `other` — a
   *  card in use that is not the current one, which may be a typo. */
  tone: "new" | "current" | "other";
}) {
  const color = tone === "other" ? "var(--color-warning)" : "var(--color-text-secondary)";
  const figure = { color: tone === "other" ? color : "var(--color-text-primary)", fontWeight: 600 };
  return (
    <p
      style={{
        margin: "0.5rem 0 0",
        display: "flex",
        alignItems: "baseline",
        flexWrap: "wrap",
        gap: "0.375rem",
        fontSize: "0.75rem",
        color,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {tone !== "new" && (
        <span style={{ alignSelf: "center", display: "inline-flex" }}>
          <Icon name={tone === "current" ? "check" : "warning"} size="sm" />
        </span>
      )}
      <span>
        On {refLabel} now <span style={figure}>{figures.now}</span>
      </span>
      <span aria-hidden>·</span>
      <span>
        Adding <span style={figure}>{figures.adding}</span>
      </span>
      <span aria-hidden>·</span>
      <span>
        After <span style={{ ...figure, fontSize: "0.9375rem" }}>{figures.after}</span>
      </span>
    </p>
  );
}
