"use client";

import { colnectSearchUrl, colnectStampUrl } from "@/lib/colnect-link";
import { catalogSearchValue } from "@/lib/catalog-number";
import type { AreaCatalogEntry } from "@/lib/areas";
import { Icon } from "@/app/icons";
import { PREVIEW_DELAY_MS } from "@/app/photo-viewer";
import { CHIP_SIZE } from "./chip-styles";
import { Tooltip } from "./tooltip";

// The Colnect tag shown next to a stamp's catalog numbers when the stamp has a Colnect
// Marketplace item-ID (#247): a link to that stamp's Colnect page, opened in a new tab
// (#290). The tag reads just "Colnect" — the item-ID itself is an external reference nobody
// reads off the row, so it stays in the tooltip and the catalog numbers keep the space. The
// external-link icon sits inside the border, after the label. Dashed, like the other Colnect
// affordances, because an item-ID is an external reference and not one of our catalog numbers.
//
// With no item-ID recorded there is no page to open, and the chip becomes a **search** for the
// stamp's catalog number instead (#441) — the same catalog/search pairing the offer's platform
// card already draws (#423), and the first step of recording the ID that turns it back into a
// catalog link. The two never appear together, so the label stays "Colnect" in both states and
// the glyph carries the difference: an arrow leaves for a known page, a lens goes looking.

const CHIP: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  fontFamily: "monospace",
  color: "var(--color-text-muted)",
  border: "1px dashed var(--color-border-strong)",
  borderRadius: "0.25rem",
  background: "var(--color-bg-page)",
  whiteSpace: "nowrap",
  textDecoration: "none",
  flexShrink: 0,
};

/**
 * The query a search chip runs for a stamp: the **area prefix and the number**, the vendor
 * abbreviation dropped (`catalogSearchValue`), because Colnect indexes numbers under country codes and knows nothing of our abbreviations. Pass the
 * primary catalog number, falling back to any other one the row shows; null when the row has no
 * number at all, which is a stamp Colnect cannot be searched for.
 */
export function colnectSearchQueryFor(
  catalogNumber: { number: string; catalogVendorId: string } | null | undefined,
  vendorMap: ReadonlyMap<string, AreaCatalogEntry>
): string | null {
  if (!catalogNumber) return null;
  const vendor = vendorMap.get(catalogNumber.catalogVendorId);
  const query = catalogSearchValue(vendor?.prefix, catalogNumber.number, vendor?.prefixJoined ?? false);
  return query || null;
}

/**
 * **Where the pointer rests to see Colnect's picture** (#3788), beside the *Colnect* link of an *It
 * could be* row. Not the link itself (#3796): once the picture has answered which stamp this is, the
 * pointer is standing here, and a press has to pick the stamp rather than leave for Colnect. So it is
 * a plain span that handles no press of its own — it reaches the row's button around it.
 */
export function ColnectPhotoSpot({ content }: { content: React.ReactNode }) {
  return (
    // The panel waits for the pointer to rest, as every picture preview does (#632) — and here the
    // wait is also what keeps a pointer passing by from sending anything to Colnect.
    <Tooltip content={content} maxWidth="none" delay={PREVIEW_DELAY_MS} style={{ flexShrink: 0 }}>
      <span
        aria-hidden="true"
        style={{
          ...CHIP,
          ...CHIP_SIZE.small,
          fontFamily: "inherit",
          padding: "0.15rem 0.5rem",
          color: "var(--color-accent)",
        }}
      >
        <Icon name="visible" size="sm" />
        Photo
      </span>
    </Tooltip>
  );
}

export function ColnectChip({
  colnectId,
  /** The catalog number to search Colnect for when no item-ID is recorded (#441), from
   * {@link colnectSearchQueryFor}. Omitted on the surfaces that only ever show the catalog link. */
  searchQuery,
  /** Slightly larger variant used on the flat stamp list, which sizes its chips up. */
  size = "small",
  onOpen,
}: {
  colnectId: string | null | undefined;
  searchQuery?: string | null;
  size?: "small" | "medium";
  /** The **catalog link** was pressed, which opens Colnect (#3788). */
  onOpen?: () => void;
}) {
  const url = colnectStampUrl(colnectId);
  const searchUrl = url ? null : colnectSearchUrl(searchQuery);
  const href = url ?? searchUrl;
  if (!href) return null;
  const label = url
    ? `Open Colnect item-ID ${colnectId?.trim()} on colnect.com`
    : `No Colnect item-ID recorded — search colnect.com for ${searchQuery?.trim()}`;
  return (
    <Tooltip content={label}>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={label}
        style={{
          ...CHIP,
          ...CHIP_SIZE[size],
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (url) onOpen?.();
        }}
      >
        Colnect
        {/* An arrow leaves for a known page, a lens goes looking (#441). */}
        {url ? <Icon name="externalLink" size="xs" /> : <Icon name="search" size="xs" />}
      </a>
    </Tooltip>
  );
}

/**
 * *Colnect: parent item* (#3053): a stamp — or the variant a row stands under — that Colnect does not
 * have and that the collector flagged as listed under its parent's Colnect item. Dashed like every
 * other Colnect affordance; the parent it stands under is named in the hover hint.
 */
export function ColnectParentItemChip({
  parents,
  size = "small",
}: {
  /** The parents' catalogue numbers, each named once. */
  parents: readonly string[];
  size?: "small" | "medium";
}) {
  if (parents.length === 0) return null;
  const hint =
    parents.length === 1
      ? `Listed on Colnect under its parent item ${parents[0]} — Colnect has no item for this variant.`
      : `Listed on Colnect under parent items ${parents.join(", ")} — Colnect has no item for these variants.`;
  return (
    <Tooltip content={hint}>
      <span style={{ ...CHIP, ...CHIP_SIZE[size], fontFamily: "inherit" }}>Colnect: parent item</span>
    </Tooltip>
  );
}
