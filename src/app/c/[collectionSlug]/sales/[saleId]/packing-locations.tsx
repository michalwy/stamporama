"use client";

import { DialogFooter, DialogPrimaryButton, DialogShell } from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import type { PackingLocationCount } from "@/lib/packing-mode";
import { copies } from "./packing-mode-parts";

// Which locations the copies still to pack come from (#3733): on the *Start packing* dialog, so the
// right stockbooks are brought, and again whenever it is asked for while packing.

const NO_LOCATION = "No location";

export function locationName(code: string | null | undefined): string {
  return code ?? NO_LOCATION;
}

/** `2 skipped · 1 free extra`: which of a location's copies do not come in turn. */
export function locationLater({ skipped, extras }: PackingLocationCount): string {
  return [skipped > 0 && `${skipped} skipped`, extras > 0 && `${extras} free ${extras === 1 ? "extra" : "extras"}`]
    .filter(Boolean)
    .join(" · ");
}

/** One line per location, scrolling inside whatever holds it. */
export function PackingLocationList({
  locations,
  currentId,
}: {
  locations: readonly PackingLocationCount[];
  /** The location being packed from; undefined when no copy is on screen. */
  currentId?: string | null;
}) {
  return (
    <ul
      aria-label="Still to pack, by location"
      style={{
        flex: 1,
        minHeight: 0,
        overflowY: "auto",
        display: "flex",
        flexDirection: "column",
        gap: "0.375rem",
        margin: 0,
        padding: 0,
        listStyle: "none",
      }}
    >
      {locations.map((l) => {
        const on = l.id === currentId;
        const later = locationLater(l);
        return (
          <li
            key={l.id ?? ""}
            aria-current={on || undefined}
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: "0.75rem",
              padding: "0.5rem 0.75rem",
              borderRadius: "0.5rem",
              border: `1px solid ${on ? "var(--color-accent)" : "var(--color-border)"}`,
              background: on ? "var(--color-accent-soft)" : "var(--color-bg-elevated)",
              flexShrink: 0,
            }}
          >
            <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
              <strong style={{ fontSize: "0.9375rem", color: "var(--color-text-primary)" }}>{locationName(l.code)}</strong>
              {l.path && l.path !== l.code && (
                <span style={{ display: "block", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>{l.path}</span>
              )}
            </span>
            {later && (
              <span style={{ fontSize: "0.75rem", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}>{later}</span>
            )}
            <strong style={{ fontSize: "0.9375rem", color: "var(--color-text-primary)" }}>{l.count}</strong>
          </li>
        );
      })}
    </ul>
  );
}

/** The same list while packing, over the mode, whose keys stand down meanwhile. */
export function PackingLocationsDialog({
  locations,
  currentId,
  onClose,
}: {
  locations: readonly PackingLocationCount[];
  currentId?: string | null;
  onClose: () => void;
}) {
  return (
    <DialogShell title="Still to pack, by location" onClose={onClose} maxWidth="34rem" height="min(100vh - 4rem, 40rem)">
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", padding: "1.25rem 1.5rem" }}>
        <PackingLocationList locations={locations} currentId={currentId} />
      </div>
      <DialogFooter>
        <DialogPrimaryButton type="button" data-autofocus onClick={onClose}>
          Close
        </DialogPrimaryButton>
      </DialogFooter>
    </DialogShell>
  );
}

/**
 * **Another location** (#3733): over the picture when the copy on screen is not from the location the
 * one before it was. Lots put together from several stockbooks are packed by habit from the one in hand,
 * so this is the loudest thing on the screen; it goes by itself with the next copy from the same place.
 */
export function LocationChanged({
  code,
  before,
  left,
}: {
  code: string | null;
  /** The code of the location the copy before came from. */
  before: string | null;
  /** How many are still to come from that one. */
  left: number;
}) {
  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "center",
        gap: "0.75rem",
        padding: "0.625rem 1rem",
        borderRadius: "0.5rem",
        background: "var(--color-warning)",
        color: "var(--color-bg-page)",
        flexShrink: 0,
      }}
    >
      <Icon name="warning" size="lg" />
      <span style={{ flex: 1, minWidth: 0, fontSize: "1.125rem", fontWeight: 700, overflowWrap: "anywhere" }}>
        Another location: {locationName(code)}
      </span>
      <span style={{ fontSize: "0.8125rem", fontWeight: 600 }}>
        {left === 0 ? `Nothing left in ${locationName(before)}` : `${copies(left)} still in ${locationName(before)}`}
      </span>
    </div>
  );
}
