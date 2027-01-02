"use client";

import { useState, type MouseEvent } from "react";
import { colnectSearchUrl, colnectStampUrl } from "@/lib/colnect-link";
import { catalogSearchValue } from "@/lib/catalog-number";
import type { AreaCatalogEntry } from "@/lib/areas";
import { Icon } from "@/app/icons";
import { PREVIEW_DELAY_MS } from "@/app/photo-viewer";
import { useAssistantReadsColnectPhotos } from "./assistant-photo-handoff";
import { CHIP_SIZE } from "./chip-styles";
import { ColnectPhotoPanel, noteColnectOpened, type DrawnPicture, type OwnPicture } from "./colnect-photo-panel";
import { PinnedBubble, Tooltip } from "./tooltip";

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
  flexShrink: 0,
};

/** The looks of the button, each with the radius **inside** its border, which its halves are drawn to. */
const LOOK = {
  chip: { corner: "0.1875rem", style: {} },
  link: {
    corner: "0.3125rem",
    style: {
      fontFamily: "inherit",
      fontWeight: 500,
      borderRadius: "0.375rem",
      color: "var(--color-text-secondary)",
    },
  },
  /** A thumb's: on a phone screen it is the link alone, which a finger has to find. */
  phone: {
    corner: "0.3125rem",
    style: {
      fontFamily: "inherit",
      fontWeight: 500,
      borderRadius: "0.375rem",
      minHeight: "2.5rem",
      color: "var(--color-accent)",
    },
  },
} satisfies Record<string, { corner: string; style: React.CSSProperties }>;

const LOOK_SIZE = { link: CHIP_SIZE.row, phone: { fontSize: "0.9375rem", padding: "0 0.75rem" } };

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

/** What the picture half of a *Colnect* button shows and does (#3818). */
export interface ColnectPicture {
  /** The collector's own picture, drawn beside Colnect's. Null or absent: Colnect's alone. */
  own?: OwnPicture | DrawnPicture | null;
  /** What the catalogue here calls the stamp with this Colnect item-ID, where it is at hand (#3812). */
  nameOf?: (colnectId: string) => string | null;
  /** `row`: the button stands on a row whose press picks the stamp, and a press on the icon is that
   * press (#3796) — once the picture has answered which stamp this is, the pointer is standing here.
   * Otherwise a press pins the panel. */
  press?: "pin" | "row";
}

/**
 * **The icon half of a *Colnect* button** (#3818): resting on it shows Colnect's picture of the stamp
 * beside the collector's own. Not the link (#3796), so looking and leaving for Colnect stay apart.
 *
 * A press pins the panel, or is the row's where the row picks. A **touch** always pins: a finger
 * cannot rest on anything, so otherwise it could never look.
 */
function ColnectPictureSpot({
  colnectId,
  picture,
  corners,
  alone = false,
}: {
  colnectId: string;
  picture?: ColnectPicture;
  /** The inner corners of the box it is drawn in. */
  corners: string;
  /** With no link joined to it: {@link ColnectPictureButton}. */
  alone?: boolean;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [over, setOver] = useState(false);
  // Unpinned with the pointer still here: the hover does not bring back what was just closed.
  const [dismissed, setDismissed] = useState(false);
  const panel = <ColnectPhotoPanel colnectId={colnectId} own={picture?.own} nameOf={picture?.nameOf} />;
  const rowPress = picture?.press === "row";

  function unpin() {
    setAnchor(null);
    setDismissed(true);
  }
  function press(e: MouseEvent<HTMLElement>) {
    const touch = (e.nativeEvent as PointerEvent).pointerType === "touch";
    if (rowPress && !touch) return;
    e.stopPropagation();
    if (anchor) unpin();
    else setAnchor(e.currentTarget);
  }

  const lit = over || anchor !== null;
  const spot = {
    onMouseEnter: () => {
      setOver(true);
      setDismissed(false);
    },
    onMouseLeave: () => setOver(false),
    onClick: press,
    style: {
      display: "inline-flex",
      alignItems: "center",
      padding: "0 0.375rem",
      margin: 0,
      border: "none",
      borderRight: alone ? "none" : "1px solid var(--color-border-strong)",
      borderRadius: corners,
      font: "inherit",
      cursor: rowPress ? "inherit" : "pointer",
      color: lit ? "var(--color-bg-elevated)" : "var(--color-accent)",
      background: lit ? "var(--color-accent)" : "var(--color-accent-soft)",
    } satisfies React.CSSProperties,
  };
  const icon = <Icon name="picture" size="sm" />;

  return (
    <>
      {/* The panel waits for the pointer to rest, as every picture preview does (#632) — and here the
          wait is also what keeps a pointer passing by from sending anything to Colnect. */}
      <Tooltip
        content={anchor || dismissed ? null : panel}
        maxWidth="none"
        delay={PREVIEW_DELAY_MS}
        style={{ alignSelf: "stretch", flexShrink: 0 }}
      >
        {rowPress ? (
          // Not a button: the row is one, and a button inside a button is not a button.
          <span aria-hidden="true" {...spot}>
            {icon}
          </span>
        ) : (
          <button
            type="button"
            aria-label="Show Colnect’s picture"
            aria-haspopup="dialog"
            aria-expanded={anchor !== null}
            onFocus={() => setDismissed(false)}
            {...spot}
          >
            {icon}
          </button>
        )}
      </Tooltip>
      {anchor && (
        <PinnedBubble anchor={anchor} label="Colnect’s picture" onClose={unpin}>
          {panel}
        </PinnedBubble>
      )}
    </>
  );
}

/** The icon half alone (#3818), beside a link to the stamp's page that is not this module's: the trade's
 * Colnect import, where the stamp's name is the link. */
export function ColnectPictureButton({ colnectId, picture }: { colnectId: string | null; picture?: ColnectPicture }) {
  const readsPictures = useAssistantReadsColnectPhotos();
  const itemId = colnectId?.trim();
  if (!itemId || !readsPictures) return null;
  return (
    <span style={{ ...CHIP, alignItems: "stretch", gap: 0, height: "1.25rem" }}>
      <ColnectPictureSpot colnectId={itemId} picture={picture} corners={LOOK.chip.corner} alone />
    </span>
  );
}

/**
 * **The *Colnect* button**: the link to the stamp's page, and before it, joined into one button, the
 * icon that shows Colnect's picture of it (#3818, the owner 2027-01-02). The icon is there wherever
 * the link is to a stamp's page and the Assistant here reads pictures; a search has no page to read.
 */
export function ColnectChip({
  colnectId,
  /** The catalog number to search Colnect for when no item-ID is recorded (#441), from
   * {@link colnectSearchQueryFor}. Omitted on the surfaces that only ever show the catalog link. */
  searchQuery,
  /** Slightly larger variant used on the flat stamp list, which sizes its chips up. */
  size = "small",
  label = "Colnect",
  look = "chip",
  picture,
}: {
  colnectId: string | null | undefined;
  searchQuery?: string | null;
  size?: "small" | "medium";
  /** The word on the link, where *Colnect* is already said around it: the offer's Colnect card. */
  label?: string;
  /** `link`: drawn as the link buttons of that card, which it stands among; `phone`: for a phone screen. */
  look?: keyof typeof LOOK;
  picture?: ColnectPicture;
}) {
  const readsPictures = useAssistantReadsColnectPhotos();
  const [overLink, setOverLink] = useState(false);
  const url = colnectStampUrl(colnectId);
  const searchUrl = url ? null : colnectSearchUrl(searchQuery);
  const href = url ?? searchUrl;
  if (!href) return null;
  const itemId = url ? colnectId!.trim() : null;
  const hint = itemId
    ? `Open Colnect item-ID ${itemId} on colnect.com`
    : `No Colnect item-ID recorded — search colnect.com for ${searchQuery?.trim()}`;
  const joined = itemId !== null && readsPictures;
  const { fontSize, padding } = look === "chip" ? CHIP_SIZE[size] : LOOK_SIZE[look];
  const { corner, style } = LOOK[look];
  return (
    <span style={{ ...CHIP, alignItems: "stretch", gap: 0, fontSize, ...style }}>
      {joined && <ColnectPictureSpot colnectId={itemId} picture={picture} corners={`${corner} 0 0 ${corner}`} />}
      <Tooltip content={hint}>
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={hint}
          onMouseEnter={() => setOverLink(true)}
          onMouseLeave={() => setOverLink(false)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "0.25rem",
            padding,
            textDecoration: "none",
            color: joined && overLink ? "var(--color-text-primary)" : "inherit",
            background: joined && overLink ? "var(--color-bg-row-hover)" : undefined,
            borderRadius: joined ? `0 ${corner} ${corner} 0` : corner,
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (url) noteColnectOpened();
          }}
        >
          {label}
          {/* An arrow leaves for a known page, a lens goes looking (#441). */}
          {url ? <Icon name="externalLink" size="xs" /> : <Icon name="search" size="xs" />}
        </a>
      </Tooltip>
    </span>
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
