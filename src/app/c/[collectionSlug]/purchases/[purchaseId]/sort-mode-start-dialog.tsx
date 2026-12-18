"use client";

import { useMemo, useState } from "react";
import {
  DialogBody,
  DialogFooter,
  DialogPrimaryButton,
  DialogSecondaryButton,
  DialogShell,
  LabelWithError,
} from "@/app/dialog-shell";
import { LocationTreeSelect, buildLocationTree } from "@/app/location-tree-select";
import type { LocationData } from "@/lib/locations";
import { sortStartChoices, type SortStartRef } from "@/lib/sort-mode";
import { useLocationRefUsage } from "@/app/c/[collectionSlug]/shared/location-ref-field";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";

type Pick = "next" | "last" | "other";

/**
 * **Where do you start sorting?** (#3387, the owner, 2026-12-18) — asked every time Sort mode opens,
 * before the first copy is placed. Sort mode used to open on the strip the location was last filed
 * into, and a first pile went onto the previous strip instead of the next one more than once.
 *
 * The last location used is preselected; the ref is the **next strip** (by default), the **last
 * strip** with how many copies it holds, or one typed by hand (`sortStartChoices`). The answer
 * becomes Sort mode's *Putting on*, which stays editable.
 */
export function SortModeStartDialog({
  collectionId,
  locations,
  initialLocationId,
  onStart,
  onClose,
}: {
  collectionId: string;
  locations: LocationData[];
  initialLocationId: string;
  onStart: (target: { locationId: string; ref: string }) => void;
  /** Closes Sort mode: the question is not skipped. */
  onClose: () => void;
}) {
  const locationTree = useMemo(() => buildLocationTree(locations), [locations]);
  const [locationId, setLocationId] = useState(initialLocationId);
  // A pick made by hand; null follows the location's own default once its refs are read.
  const [picked, setPicked] = useState<Pick | null>(null);
  const [other, setOther] = useState("");
  const usage = useLocationRefUsage(collectionId, locationId);
  const choices = usage.data ? sortStartChoices(usage.data) : null;
  const pick: Pick = picked ?? choices?.initial ?? "other";
  const ref =
    pick === "next"
      ? (choices?.next?.ref ?? "")
      : pick === "last"
        ? (choices?.last?.ref ?? "")
        : other.trim();
  const lastLocation = locations.find((l) => l.id === initialLocationId);
  const canStart = !!locationId && !usage.isLoading;

  function start() {
    if (canStart) onStart({ locationId, ref });
  }

  return (
    <DialogShell title="Where do you start sorting?" onClose={onClose} maxWidth="36rem">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          start();
        }}
        style={{ display: "contents" }}
      >
        <DialogBody>
          <LabelWithError htmlFor="sort-start-location">Location</LabelWithError>
          {locations.length === 0 ? (
            <p style={{ margin: "0.25rem 0 0", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
              No locations defined yet. Add some on the Locations screen first.
            </p>
          ) : (
            <LocationTreeSelect
              locations={locations}
              locationTree={locationTree}
              name="locationId"
              selectedId={locationId}
              onSelectedIdChange={(id) => {
                setLocationId(id);
                setPicked(null);
              }}
              onlyAssignableSelectable
              noneOptionLabel="— Choose a location"
            />
          )}
          {lastLocation && (
            <p style={{ margin: "0.375rem 0 0", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
              Last used: {lastLocation.name}
            </p>
          )}

          {locationId && (
            <div style={{ marginTop: "1rem" }}>
              <div
                style={{
                  fontSize: "0.75rem",
                  fontWeight: 600,
                  color: "var(--color-text-secondary)",
                  marginBottom: "0.375rem",
                }}
              >
                Ref
              </div>
              {usage.isLoading ? (
                <p style={{ margin: 0, fontSize: "0.8125rem", color: "var(--color-text-muted)" }}>
                  Reading the location&apos;s refs…
                </p>
              ) : (
                <div role="radiogroup" style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                  {choices?.next && (
                    <RefOption
                      on={pick === "next"}
                      onPick={() => setPicked("next")}
                      label="Next strip"
                      choice={choices.next}
                      note={
                        choices.next.count === 0
                          ? "empty — a new strip"
                          : `${choices.next.count} on it already`
                      }
                    />
                  )}
                  {choices?.last && (
                    <RefOption
                      on={pick === "last"}
                      onPick={() => setPicked("last")}
                      label="Continue the last strip"
                      choice={choices.last}
                      note={
                        choices.last.count === 0
                          ? "nothing on it yet"
                          : `${choices.last.count} cop${choices.last.count === 1 ? "y" : "ies"} already on it`
                      }
                    />
                  )}
                  <label style={optionStyle(pick === "other")}>
                    <input
                      type="radio"
                      name="sort-start-ref"
                      checked={pick === "other"}
                      onChange={() => setPicked("other")}
                    />
                    <span>Other ref</span>
                    <TextInput
                      value={other}
                      placeholder="blank = no ref"
                      onFocus={() => setPicked("other")}
                      onChange={(e) => {
                        setOther(e.target.value);
                        setPicked("other");
                      }}
                      style={{
                        width: "10rem",
                        padding: "0.25rem 0.5rem",
                        fontFamily: "var(--font-mono, monospace)",
                        fontSize: "0.8125rem",
                        border: "1px solid var(--color-border-strong)",
                        borderRadius: "0.25rem",
                        background: "var(--color-bg-elevated)",
                        color: "var(--color-text-primary)",
                      }}
                    />
                  </label>
                </div>
              )}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <DialogSecondaryButton onClick={onClose}>Close Sort mode</DialogSecondaryButton>
          <DialogPrimaryButton type="submit" data-autofocus disabled={!canStart}>
            {ref ? `Start on ${ref}` : "Start"}
          </DialogPrimaryButton>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}

function optionStyle(on: boolean): React.CSSProperties {
  return {
    display: "flex",
    alignItems: "center",
    gap: "0.625rem",
    padding: "0.625rem 0.75rem",
    borderRadius: "0.5rem",
    border: `1px solid ${on ? "var(--color-accent)" : "var(--color-border-strong)"}`,
    background: on ? "var(--color-accent-soft, var(--color-bg-elevated))" : "var(--color-bg-elevated)",
    cursor: "pointer",
    fontSize: "0.875rem",
  };
}

function RefOption({
  on,
  onPick,
  label,
  choice,
  note,
}: {
  on: boolean;
  onPick: () => void;
  label: string;
  choice: SortStartRef;
  note: string;
}) {
  return (
    <label style={optionStyle(on)}>
      <input type="radio" name="sort-start-ref" checked={on} onChange={onPick} />
      <span>
        {label}{" "}
        <strong style={{ fontFamily: "var(--font-mono, monospace)" }}>{choice.ref}</strong>
        <span style={{ display: "block", fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
          {note}
        </span>
      </span>
    </label>
  );
}
