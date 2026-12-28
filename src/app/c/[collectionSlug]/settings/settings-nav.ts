/**
 * What the Settings screen's navigation holds, and how an address reaches it (#1469; ADR-0059).
 *
 * A plain module rather than part of the screen, for `nav-sections.ts`'s reason: what the entries
 * *are* is a fact about the app's shape, and the address rules have to be answerable — and tested —
 * without rendering anything.
 */

import { SECTION_LABELS, SECTION_TINTS, type SectionKey } from "../nav-sections";
import { STAMP_ATTRIBUTE_KINDS, STAMP_ATTRIBUTE_LABELS } from "@/lib/stamp-attribute-kinds";
import { ALLEGRO_SETTINGS_PARTS } from "./allegro-summary";
import { DELCAMPE_SETTINGS_PARTS } from "./delcampe-summary";
import { COLNECT_SETTINGS_PARTS, COLNECT_VIEW_PARAMS } from "./colnect-summary";
import { FACEBOOK_CASE_PARAM } from "./facebook-settings-cases";

/**
 * The groups mirror the sidebar's sections, **in their tints** (#1465): a collector looking for the
 * carriers already knows they are a Selling thing, because that is where the sales are. *General*
 * leads and *System* closes, and neither is a section of the app, so neither has a tint — the same
 * answer the sidebar gives Overview and its footer.
 */
export type SettingsGroupKey = "general" | SectionKey | "system";

export interface SettingsGroup {
  key: SettingsGroupKey;
  label: string;
  /** The section's hue from `SECTION_TINTS`, or null for General and System. */
  tint: string | null;
}

/** A tab inside an entry: the panels of one thing (#1465). */
export interface SettingsPart {
  key: string;
  label: string;
}

/** What `?tab=` carries. An entry that inherited a tab of the old strip kept that tab's key. */
export type SettingsEntryKey =
  | "general"
  | "storage"
  | "catalogs"
  | "conditions"
  | "certificates"
  | "faults"
  | "formats"
  | "valuation-methods"
  | "subtypes"
  | "attributes"
  | "issue-formats"
  | "size-presets"
  | "duplicates"
  | "scanning"
  | "tags"
  | "album-templates"
  | "hawid-stock"
  | "ornaments"
  | "refcards"
  | "ref-numbering"
  | "collages"
  | "shipping"
  | "packing-supplies"
  | "envelopes"
  | "buyer-messages"
  | "platforms"
  | "allegro"
  | "delcampe"
  | "facebook"
  | "philasearch"
  | "direct"
  | "condition-priorities"
  | "certificate-requirements"
  | "bids"
  | "auction-reminder"
  | "colnect"
  | "assistant"
  | "ai-suggestions"
  | "email";

export interface SettingsEntry {
  key: SettingsEntryKey;
  group: SettingsGroupKey;
  label: string;
  /** The one-line ⓘ hint beside the page title. */
  hint: string;
  /** Its tabs, the first being the default and never written into the address. */
  parts?: readonly SettingsPart[];
}

const sectionGroup = (key: SectionKey): SettingsGroup => ({
  key,
  label: SECTION_LABELS[key],
  tint: SECTION_TINTS[key],
});

/** In the sidebar's own order, General first and System last. */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  { key: "general", label: "General", tint: null },
  sectionGroup("catalog"),
  sectionGroup("collection"),
  sectionGroup("selling"),
  sectionGroup("buying"),
  sectionGroup("partners"),
  { key: "system", label: "System", tint: null },
];

/**
 * **One entry per thing** (#1465): a dictionary or an object of its own is an entry of its own, and
 * the panels of one thing stay one entry with tabs inside it. The list and its order are #1469's.
 */
export const SETTINGS_ENTRIES: readonly SettingsEntry[] = [
  {
    key: "general",
    group: "general",
    label: "Collection",
    hint: "What holds for the whole collection: its currency, its language and how its copy numbers are shown.",
  },
  {
    key: "storage",
    group: "general",
    label: "Photos & storage",
    hint: "How much space the collection's photos take, and how long generated images and finished scans are kept.",
  },

  {
    key: "catalogs",
    group: "catalog",
    label: "Catalogs",
    hint: "The catalogues your stamps are numbered in, and their editions.",
  },
  {
    key: "conditions",
    group: "catalog",
    label: "Conditions",
    hint: "The grades a copy is described with — the first axis of a catalogue price.",
  },
  {
    key: "certificates",
    group: "catalog",
    label: "Certificate statuses",
    hint: "Whether and how a copy has been certified — the second axis of a catalogue price.",
  },
  {
    key: "faults",
    group: "catalog",
    label: "Faults",
    hint: "What can be wrong with a copy beyond its condition — a thin, a crease, a missing tooth.",
  },
  {
    key: "formats",
    group: "catalog",
    label: "Formats",
    hint: "What a copy is — a single stamp, a cover, a block — and how much of catalogue each format is worth.",
    parts: [
      { key: "formats", label: "Formats" },
      { key: "multipliers", label: "Multipliers" },
    ],
  },
  {
    key: "valuation-methods",
    group: "catalog",
    label: "Valuation methods",
    hint: "How a cover or a fragment is valued from its stamps' prices, and which condition each price is typed in.",
  },
  {
    key: "subtypes",
    group: "catalog",
    label: "Subtypes",
    hint: "The kinds of variant a catalogue distinguishes under one number.",
  },
  {
    key: "attributes",
    group: "catalog",
    label: "Attributes",
    hint: "The values a stamp's colour, watermark, paper and printing method are chosen from. Every list starts empty and none is required.",
    parts: STAMP_ATTRIBUTE_KINDS.map((kind) => ({
      key: kind,
      label: STAMP_ATTRIBUTE_LABELS[kind].heading,
    })),
  },
  {
    // Beside the attributes (#2439), but an entry of its own: a seeded dictionary with an
    // abbreviation and a chip colour, where every attribute list starts empty and is name-only.
    key: "issue-formats",
    group: "catalog",
    label: "Issue formats",
    hint: "The form a stamp was issued in — souvenir sheet, booklet pane, coil. A stamp with none is an ordinary stamp.",
  },
  {
    key: "size-presets",
    group: "catalog",
    label: "Size presets",
    hint: "Named stamp sizes, so a stamp can be given one without being measured.",
  },
  {
    key: "duplicates",
    group: "catalog",
    label: "Duplicate numbers",
    hint: "Whether a catalogue number used on two stamps warns or blocks the save, and where it happens today.",
  },

  {
    key: "scanning",
    group: "collection",
    label: "Scanners",
    hint: "The scanners your scans are made with, each with the calibration its measurements are taken from.",
  },
  {
    key: "tags",
    group: "collection",
    label: "Tags",
    hint: "Your own labels for copies and issues. Nothing is seeded.",
  },
  {
    key: "album-templates",
    group: "collection",
    label: "Album templates",
    hint: "How a printed album page looks. A template is copied onto an album, never read back from one.",
  },
  {
    key: "hawid-stock",
    group: "collection",
    label: "Hawid stock",
    hint: "The mount strips you own, which an album page's boxes are cut from.",
  },
  {
    key: "ornaments",
    group: "collection",
    label: "Corner ornaments",
    hint: "The corner ornaments an album template's frame can use.",
  },
  {
    key: "refcards",
    group: "collection",
    label: "Ref card templates",
    hint: "The sizes of the paper cards a box is filed onto.",
  },
  {
    key: "ref-numbering",
    group: "collection",
    label: "Ref numbering",
    hint: "How refs are numbered inside a stockbook: page and strip, picked by each location.",
  },

  {
    key: "collages",
    group: "selling",
    label: "Collage templates",
    hint: "How the images a listing carries are laid out.",
  },
  {
    key: "shipping",
    group: "selling",
    label: "Carriers",
    hint: "Who moves your parcels, what each of their services costs you, and the address a tracking number opens.",
  },
  // Selling's, beside Carriers (#1897): what goes into a parcel is bought on purchase orders, but
  // it is spent on sales, and a sale's shipping cost is what the track is for.
  {
    key: "packing-supplies",
    group: "selling",
    label: "Packing supplies",
    hint: "The envelopes, cards and the like your parcels are packed with. Their cost comes from the purchases they were bought on.",
  },
  // How those envelopes are printed (#3722), after the supplies they are.
  {
    key: "envelopes",
    group: "selling",
    label: "Envelopes",
    hint: "Your address, and what fits the print to your printer and your labels. An envelope is printed from a sale.",
  },
  // The collector's own wording of what is written to a buyer (#2926): today the copy-choice
  // invitation, one text per language. Selling's, after the parcels: it is written after a sale.
  {
    key: "buyer-messages",
    group: "selling",
    label: "Buyer messages",
    hint: "Your wording of the message that invites a buyer to choose copies, one text per language.",
  },
  // The collector's own platforms (#1955; ADR-0071) — one entry for all of them, ahead of the five
  // module platforms, which each keep a page of their own.
  {
    key: "platforms",
    group: "selling",
    label: "Platforms",
    hint: "The marketplaces you sell or buy on beyond the five with pages of their own, and what each one's offers and listings carry.",
  },
  {
    key: "allegro",
    group: "selling",
    label: "Allegro",
    hint: "The account this instance publishes with, what its listings carry, and the Allegro platform's own settings.",
    // Account first (#1475): it is the default, so the sign-in callback's plain `?tab=allegro` lands
    // on it without naming a part.
    parts: ALLEGRO_SETTINGS_PARTS,
  },
  {
    key: "delcampe",
    group: "selling",
    label: "Delcampe",
    hint: "What the rows of an upload file carry, and the Delcampe platform's own settings.",
    parts: DELCAMPE_SETTINGS_PARTS,
  },
  {
    key: "facebook",
    group: "selling",
    label: "Facebook",
    hint: "The groups you auction in with each group's own customs, and the Facebook platform's own settings.",
    parts: [
      { key: "groups", label: "Groups" },
      { key: "platform", label: "Platform" },
    ],
  },
  {
    key: "philasearch",
    group: "selling",
    label: "Philasearch",
    hint: "The Philasearch platform a lot captured from its pages lands on, switched on here.",
  },
  {
    key: "direct",
    group: "selling",
    label: "Direct",
    hint: "The platform for selling straight to one person — what a proposal's lots are offered on.",
  },

  // What a collecting goal ranks the held copies by (#3125) — a named set of terms written in the
  // conditions' vocabulary. The goals themselves are a screen of the Collection section; only the
  // dictionary they point at is configuration.
  {
    key: "condition-priorities",
    group: "buying",
    label: "Condition priorities",
    hint: "Orders of preference among the conditions, with a good enough line, that a collecting goal names.",
  },
  // The certificate ladders a collecting goal names (#3171), beside the condition priorities: the
  // same kind of shared dictionary.
  {
    key: "certificate-requirements",
    group: "buying",
    label: "Certificate requirements",
    hint: "Sets of certificate requirements by catalogue value that a collecting goal names.",
  },
  {
    key: "bids",
    group: "buying",
    label: "Bid recommendation",
    hint: "The percentages an auction lot's recommended bid is stated with.",
  },
  // The morning email of the watched auctions ending that day (#1373) — Intake's, where the
  // auctions are, rather than System's beside Email: it is set up for the bidding, and only sent
  // through the mail that System configures.
  {
    key: "auction-reminder",
    group: "buying",
    label: "Auction reminder",
    hint: "A morning email of the watched auction lots ending that day, at an hour you choose.",
  },

  {
    key: "colnect",
    group: "partners",
    label: "Colnect",
    hint: "What your catalogues, grades, attributes and lists are called on Colnect, and the Colnect platform's own settings.",
    // In the order the setup happens in (#1480): the three translations of our vocabulary, then the
    // lists, which read in the other direction and presuppose the rest.
    parts: COLNECT_SETTINGS_PARTS,
  },

  {
    key: "assistant",
    group: "system",
    label: "Assistant & API",
    hint: "Connect the browser extension, and the tokens the API and the MCP server accept.",
  },
  // AI suggestions for card-scan tiles (#3180; ADR-0089): the collector's own API key, the model and
  // the monthly limit. System's, beside the assistant: it is a connection to an outside service.
  {
    key: "ai-suggestions",
    group: "system",
    label: "AI suggestions",
    hint: "An AI model suggests what a card-scan tile could be. It only fills It could be; you still pick.",
  },
  // Mail to the collector (#1372; ADR-0060). Read-only here: the provider is chosen at deployment.
  {
    key: "email",
    group: "system",
    label: "Email",
    hint: "The provider this instance sends you mail through, a test message, and mail that did not arrive.",
  },
];

/** The entry an address with no `?tab=` opens. */
export const DEFAULT_SETTINGS_ENTRY: SettingsEntryKey = "general";

/**
 * Keys of today's strip that no entry kept (#1469). A tab that was **split** lands on its first
 * entry; `conditions`, `attributes` and `general` needed no line here because their first entry
 * kept the key. `areas` is not here either: it left Settings for a screen of its own (#775), and
 * `settings/page.tsx` redirects it before anything renders.
 */
const RETIRED_KEYS: Readonly<Record<string, SettingsEntryKey>> = {
  albums: "album-templates",
};

export interface SettingsAddress {
  entry: SettingsEntry;
  /** The chosen tab's key, or null for an entry without tabs. */
  part: string | null;
}

function entryByKey(key: string): SettingsEntry | undefined {
  return SETTINGS_ENTRIES.find((e) => e.key === key);
}

/**
 * Where `?tab=…&part=…` lands. Anything unknown falls back rather than failing: an unknown entry
 * opens the default one, an unknown part the entry's first tab — a stale bookmark should still open
 * the screen it was saved on.
 */
export function resolveSettingsAddress(
  tab: string | null | undefined,
  part: string | null | undefined
): SettingsAddress {
  const key = tab ? (RETIRED_KEYS[tab] ?? tab) : DEFAULT_SETTINGS_ENTRY;
  const entry = entryByKey(key) ?? entryByKey(DEFAULT_SETTINGS_ENTRY)!;
  if (!entry.parts) return { entry, part: null };
  const chosen = entry.parts.find((p) => p.key === part) ?? entry.parts[0];
  return { entry, part: chosen.key };
}

/**
 * The selected row of a list-beside-detail page (#1471): `&row=<id>`, so a link or a reload opens
 * that condition or format. A row belongs to one page and one tab, so choosing either drops it.
 */
export const SETTINGS_ROW_PARAM = "row";

/**
 * What names a view of one page and tab rather than the page — the selected row, the Colnect
 * attribute list and its narrowing (#1480), the tab of Facebook's pane (#1849). Choosing a page or a
 * tab drops them all.
 */
const SETTINGS_VIEW_PARAMS: readonly string[] = [
  SETTINGS_ROW_PARAM,
  ...COLNECT_VIEW_PARAMS,
  FACEBOOK_CASE_PARAM,
];

/**
 * The query an entry and its tab are written as. The defaults are left out — the default entry and
 * an entry's first tab — so the plainest address stays the plainest, and every other parameter on
 * the address (the Allegro callback's outcome, say) is kept. A view of the page being left is not:
 * it names a row or a list there. `view` is the one the new tab opens with — the Colnect summary's
 * attribute tile opens its tab narrowed.
 */
export function settingsSearch(
  current: URLSearchParams,
  entryKey: string,
  part: string | null,
  view?: Readonly<Record<string, string>>
): string {
  const params = new URLSearchParams(current.toString());
  for (const key of SETTINGS_VIEW_PARAMS) params.delete(key);
  const entry = entryByKey(entryKey);
  if (entryKey === DEFAULT_SETTINGS_ENTRY) params.delete("tab");
  else params.set("tab", entryKey);
  const firstPart = entry?.parts?.[0]?.key ?? null;
  if (part && part !== firstPart) params.set("part", part);
  else params.delete("part");
  for (const [key, value] of Object.entries(view ?? {})) params.set(key, value);
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

/** The entries of one group, in the navigation's order. */
export function settingsEntriesOf(group: SettingsGroupKey): SettingsEntry[] {
  return SETTINGS_ENTRIES.filter((e) => e.group === group);
}

export function settingsGroupOf(entry: SettingsEntry): SettingsGroup {
  return SETTINGS_GROUPS.find((g) => g.key === entry.group)!;
}
