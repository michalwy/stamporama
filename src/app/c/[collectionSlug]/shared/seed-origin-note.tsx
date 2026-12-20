"use client";

import { SEED_ORIGIN_LABEL, type SeedOrigin } from "@/lib/tile-marks";

/** Where a seeded field's value came from (#1550), beside its label: *marked on the tile* or *last
 * used* — the collector must be able to tell the two apart. Nothing once the field has been changed. */
export function SeedOriginNote({ origin }: { origin: SeedOrigin | null }) {
  if (!origin) return null;
  return (
    <span
      style={{
        marginLeft: "0.375rem",
        fontSize: "0.75rem",
        fontWeight: 400,
        color:
          origin === "marked"
            ? "var(--color-accent)"
            : "var(--color-text-muted)",
      }}
    >
      {SEED_ORIGIN_LABEL[origin]}
    </span>
  );
}
