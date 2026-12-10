"use client";

import type { AreaCatalogEntry } from "@/lib/areas";
import type { TreeNode } from "@/app/tree-picker-utils";
import { CatalogNumberChip } from "@/app/c/[collectionSlug]/shared/catalog-number-chip";
import { STAMP_PRIMARY_CHIP, STAMP_SECONDARY_CHIP } from "@/app/c/[collectionSlug]/shared/chip-styles";

/** A stamp as the variant list names it: its numbers, its name and a non-default subtype. */
export interface VariantPickItem {
  id: string;
  /** Empty when the stamp has no name of its own. */
  name: string;
  subtypeName: string | null;
  catalogNumbers: readonly { catalogVendorId: string; number: string }[];
}

/** The main catalogue's number and the others, in that order (#2973): the first leads a row as its
 *  chip, the rest go on the muted *Also* line. With no main catalogue (or no number in it) the first
 *  stored number leads. */
export function splitCatalogNumbers(
  numbers: readonly { catalogVendorId: string; number: string }[],
  primaryVendorId: string | null
) {
  const main = numbers.find((n) => n.catalogVendorId === primaryVendorId) ?? numbers[0] ?? null;
  return { main, others: numbers.filter((n) => n !== main) };
}

/**
 * The *Identify variant* dialog's variants as one radio list (#2973): one row per variant, the main
 * catalogue's number as a chip with its prefix, the variant's name beside it and the other
 * catalogues' numbers on a muted *Also* line. Nested variants are indented inside the same list.
 * `mainType`, when given, is the first row — the umbrella answering as the main type (#2873).
 */
export function VariantPickList({
  nodes,
  mainType,
  selectedId,
  onSelect,
  disabled,
  vendorMap,
  primaryVendorId,
}: {
  nodes: TreeNode<VariantPickItem>[];
  mainType: VariantPickItem | null;
  selectedId: string;
  onSelect: (id: string) => void;
  disabled?: boolean;
  vendorMap: Map<string, AreaCatalogEntry>;
  primaryVendorId: string | null;
}) {
  const rows: { item: VariantPickItem; level: number; label?: string }[] = [];
  if (mainType) rows.push({ item: mainType, level: 0, label: "The main type itself" });
  const walk = (list: TreeNode<VariantPickItem>[], level: number) => {
    for (const node of list) {
      rows.push({ item: node, level });
      walk(node.children, level + 1);
    }
  };
  walk(nodes, 0);

  return (
    <div role="radiogroup" aria-label="Variant" style={LIST_STYLE}>
      {rows.map(({ item, level, label }, i) => {
        const selected = selectedId === item.id;
        const { main, others } = splitCatalogNumbers(item.catalogNumbers, primaryVendorId);
        const name =
          label ?? ([item.name, item.subtypeName].filter(Boolean).join(" · ") || "(unnamed)");
        return (
          <label
            key={`${item.id}-${label ?? ""}`}
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "0.625rem",
              padding: "0.5rem 0.75rem",
              paddingLeft: `${0.75 + level * 1.5}rem`,
              borderTop: i === 0 ? "none" : "1px solid var(--color-border)",
              background: selected ? "var(--color-accent-soft)" : "transparent",
              boxShadow: selected ? "inset 3px 0 0 var(--color-accent)" : "none",
              cursor: disabled ? "default" : "pointer",
            }}
          >
            <input
              type="radio"
              name="variantPick"
              checked={selected}
              onChange={() => onSelect(item.id)}
              disabled={disabled}
              style={{ marginTop: "0.2rem", flexShrink: 0, accentColor: "var(--color-accent)" }}
            />
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                {main && (
                  <CatalogNumberChip
                    number={main.number}
                    vendor={vendorMap.get(main.catalogVendorId)}
                    style={STAMP_PRIMARY_CHIP}
                  />
                )}
                <span
                  style={{
                    fontSize: "0.875rem",
                    fontWeight: selected ? 600 : 400,
                    color: label ? "var(--color-text-secondary)" : "var(--color-text-primary)",
                  }}
                >
                  {name}
                </span>
              </span>
              {others.length > 0 && (
                <span
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.375rem",
                    flexWrap: "wrap",
                    marginTop: "0.2rem",
                    fontSize: "0.75rem",
                    color: "var(--color-text-muted)",
                  }}
                >
                  Also
                  {others.map((n, j) => (
                    <CatalogNumberChip
                      key={`${j}-${n.number}`}
                      number={n.number}
                      vendor={vendorMap.get(n.catalogVendorId)}
                      style={STAMP_SECONDARY_CHIP}
                    />
                  ))}
                </span>
              )}
            </span>
          </label>
        );
      })}
    </div>
  );
}

const LIST_STYLE: React.CSSProperties = {
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.5rem",
  overflow: "hidden",
  background: "var(--color-bg-page)",
};
