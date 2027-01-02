/**
 * What the sidebar's sections are, which routes belong to them, and what colour each one speaks in
 * (#762).
 *
 * A plain module rather than part of `collection-sidebar.tsx`: what the sections *are* is a fact
 * about the app's shape, and keeping it beside the component that draws it leaves one place to
 * change when a screen moves — and one place for anything else that ever needs to ask which section
 * a route belongs to.
 */

import type { IconName } from "@/app/icons";

export type SectionKey = "catalog" | "collection" | "selling" | "buying" | "partners";

/**
 * Which routes each section owns — the one place the mapping is written down.
 *
 * It decides which section is open when nothing has been toggled and which collapsed heading
 * carries the active tint. Stated as route prefixes rather than read
 * off the rendered entries, because a section has to be resolvable *before* its entries are
 * rendered — a collapsed section renders none of them. Prefix, not exact: an offer's own screen is
 * still the Selling section's, the same way it is still the Offers entry's.
 *
 * `/sales` and `/auctions/sales` are two different screens on purpose, and the prefix test keeps
 * them apart: `/c/x/auctions/sales` does not begin with `/c/x/sales`.
 */
export const SECTION_ROUTES: Record<SectionKey, string[]> = {
  // Areas are the Catalog's (#1234): the tree issues and stamps hang on and the facet every catalogue
  // screen filters by. #775 gave them a page in Collection; only the section moved, not the address.
  // Completeness is the Collection's (#2268): how much of the catalogue is held, and in what — the
  // checklists are only its measure. Like Areas, the section moved and the address did not.
  catalog: ["/issues", "/stamps", "/checklists", "/areas"],
  collection: ["/inventory", "/completeness", "/goals", "/locations", "/albums"],
  selling: ["/offers", "/sales", "/supplies"],
  buying: ["/purchases", "/auctions", "/worth-buying"],
  partners: ["/trades", "/contacts", "/colnect"],
};

export const SECTION_LABELS: Record<SectionKey, string> = {
  catalog: "Catalog",
  collection: "Collection",
  selling: "Selling",
  // Named **Intake**, not *Buying* (#1323): the section's list holds opening balances — stamps brought
  // in without being bought — beside the purchases. The key stays `buying`, since a stored collapse
  // state is keyed on it and nothing a collector sees reads the key.
  buying: "Intake",
  partners: "Partners",
};

/**
 * One quiet hue per section, and it is **not decoration**: the app reuses colours it already reads
 * elsewhere, so the tint says the same thing twice rather than something new. Green, blue and
 * violet are the **disposition** colours — in collection, for sale, for trade — so `Collection`,
 * `Selling` and `Partners` wear the colour their own records already carry, and `Intake` (once
 * `Buying`, #1323) takes amber, material coming the other way.
 *
 * `Catalog` takes the near-neutral **slate**, and that is the point of it: five saturated families
 * one under another is the "pstrokate" sidebar this was fixing, and the catalog is the section to
 * spend the least colour on — it is the app's reference layer, read to look something up rather
 * than worked in all day. Trying a fifth hue there is what pushed Selling onto pink and made the
 * whole column loud; the fix was to stop looking for a fifth hue.
 *
 * Red, orange and teal are deliberately unused: the first two mean *something is wrong* everywhere
 * else in the app, and teal is the accent.
 */
export const SECTION_TINTS: Record<SectionKey, string> = {
  catalog: "slate",
  collection: "green",
  selling: "blue",
  buying: "amber",
  partners: "violet",
};

/**
 * The one icon each section is drawn as on the folded rail (#2505), where a section is a single
 * button opening its entries in a flyout. The expanded sidebar names a section in words and needs
 * none.
 */
export const SECTION_ICONS: Record<SectionKey, IconName> = {
  catalog: "sectionCatalog",
  collection: "sectionCollection",
  selling: "sectionSelling",
  buying: "sectionIntake",
  partners: "sectionPartners",
};

/**
 * Routes under a section's prefix that answer to **no** section, checked before the prefixes.
 *
 * The collection structure screen (#1711) lives at `/inventory/structure`, under the Copies list it
 * counts through (ADR-0056), but its navigation entry sits beneath the Overview, outside every
 * section: it is the Overview's breakdown. Left to the prefix, Collection would open and carry the
 * active tint for a screen whose entry is not in it.
 */
const SECTIONLESS_ROUTES = ["/inventory/structure"];

/** The section the given screen belongs to, or null on Overview / Settings / the footer links. */
export function sectionForPath(pathname: string, base: string): SectionKey | null {
  const sectionless = SECTIONLESS_ROUTES.some((route) => {
    const href = `${base}${route}`;
    return pathname === href || pathname.startsWith(`${href}/`);
  });
  if (sectionless) return null;
  for (const key of Object.keys(SECTION_ROUTES) as SectionKey[]) {
    const owns = SECTION_ROUTES[key].some((route) => {
      const href = `${base}${route}`;
      return pathname === href || pathname.startsWith(`${href}/`);
    });
    if (owns) return key;
  }
  return null;
}

/**
 * The hue a link into the app speaks in: its section's tint, or null where the link lands in no
 * section.
 *
 * The Recent list behind *Jump to…* (#1193) colours each entry by it, and it reads the same two
 * tables the sidebar is drawn from — so a colour the collector has learned in the navigation is the
 * colour the entry wears, and moving a screen or re-tinting a section changes both at once. There is
 * deliberately no second palette keyed by record kind: it would drift the first time either changed.
 */
export function sectionTintForHref(href: string, base: string): string | null {
  // A query or a fragment says which view of a screen, never which screen.
  const section = sectionForPath(href.split(/[?#]/)[0], base);
  return section ? SECTION_TINTS[section] : null;
}
