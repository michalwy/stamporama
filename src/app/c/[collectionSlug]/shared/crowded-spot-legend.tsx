import type { PackingListGroup } from "@/lib/packing-list";
import { Icon } from "@/app/icons";

/**
 * What the ⚠ on a packing list's line means (#3683), drawn and printed only while a line carries it.
 * It stands on its own rather than in the *Same-ref check* box, which the collector can switch off
 * while the marks stay.
 */
export function CrowdedSpotLegend({ groups }: { groups: readonly PackingListGroup[] }) {
  if (!groups.some((g) => g.rows.some((r) => r.lookAlikes.length > 0))) return null;
  return (
    <p style={{ margin: "1rem 0 0", fontSize: "0.75rem", color: "var(--color-text-secondary)" }}>
      <Icon name="warning" size="sm" /> Another copy of the same stamp, not in this sale, is on this ref — check
      the copy number.
    </p>
  );
}
