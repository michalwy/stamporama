// Every use of a feature that an installation may count (#3685; ADR-0103), and all that may be said of one.
//
// **An event is a word of this list, and what stands beside it is a word of a list too.** Nothing here takes a
// name, an address, a title, a price, an identifier or anything that somebody typed, and `used` drops a value
// that is not on its list. A number is told as a range, so that no figure of a collection leaves.
//
// A new feature that somebody can use gets its event here, or a reason for having none in
// `tests/fixtures/uncounted-use.json`; `tests/unit/use-events.test.ts` fails on one that has neither.
//
// Pure: no imports.

/** How a count is told. */
const HOW_MANY = ["1", "2-5", "6-20", "21-100", "over-100"] as const;
const MARKETPLACES = ["allegro", "colnect", "delcampe", "direct", "facebook", "philasearch", "other"] as const;
const LINKS = ["sale", "proposal", "trade", "offer", "facebook_post"] as const;
const AI_HELP = [
  "stamps_identified",
  "models_compared",
  "condition_checked",
  "condition_traits_proposed",
  "catalogue_filled",
  "certificate_read",
  "auction_lot_read",
  "photo_identified",
  "message_translated",
  "reply_drafted",
  "names_translated",
] as const;

interface UseEventRule {
  /** What it says, in plain words. */
  readonly says: string;
  /** The words each property may have. `how_many` is given as a number and told as a range. */
  readonly with?: Readonly<Record<string, readonly string[]>>;
}

export const USE_EVENTS = {
  collection_created: { says: "A collection was created." },

  issues_created: { says: "Issues were added to the catalogue.", with: { how_many: HOW_MANY } },
  stamps_created: { says: "Stamps or variants were added to the catalogue.", with: { how_many: HOW_MANY } },
  catalogue_prices_set: { says: "Catalogue prices were entered for stamps.", with: { how_many: HOW_MANY } },
  catalogue_imported: { says: "A catalogue was imported from a file." },
  catalogue_exported: { says: "A catalogue was exported." },
  checklist_created: { says: "A checklist was created." },
  goal_created: { says: "A collecting goal was created." },

  purchase_created: { says: "A purchase was created." },
  purchase_completed: { says: "A purchase was completed." },
  copies_added: { says: "Copies of stamps were added to the collection.", with: { how_many: HOW_MANY } },
  scan_cut: { says: "A card scan was cut into tiles.", with: { how_many: HOW_MANY } },
  scan_tiles_identified: { says: "Tiles of a scan were identified as stamps.", with: { how_many: HOW_MANY } },
  replacement_recorded: { says: "A copy was replaced with a better one." },
  album_created: { says: "An album was created." },
  album_pages_printed: { says: "Album pages were marked as printed." },

  offers_created: { says: "Offers were prepared.", with: { how_many: HOW_MANY } },
  offers_published: { says: "An offer was put up for sale, and on which marketplace.", with: { marketplace: MARKETPLACES } },
  pricing_strategy_applied: { says: "Offers were priced with a pricing strategy.", with: { how_many: HOW_MANY } },
  proposal_created: { says: "A proposal for a buyer was created." },
  facebook_post_created: { says: "A Facebook post of lots was prepared." },
  collage_made: { says: "A collage of copies was made." },
  link_created: { says: "A link to show somebody a page was created, and to what kind of page.", with: { kind: LINKS } },
  sale_created: { says: "A sale was recorded." },

  trade_created: { says: "A trade was created." },
  trade_completed: { says: "A trade was completed." },
  auction_lot_added: { says: "An auction lot was put on the watch list." },
  auction_sale_settled: { says: "An auction was settled after it ended." },
  conversation_recorded: { says: "Messages with a contact were recorded.", with: { how_many: HOW_MANY } },

  ai_help_used: { says: "The help of AI was asked for, and for what.", with: { kind: AI_HELP } },
  marketplace_connected: { says: "An account at a marketplace was connected, and which marketplace.", with: { marketplace: MARKETPLACES } },
} as const satisfies Record<string, UseEventRule>;

export type UseEventName = keyof typeof USE_EVENTS;

type RuleOf<N extends UseEventName> = (typeof USE_EVENTS)[N] extends { with: infer W } ? W : Record<never, never>;
/** What is given with an event: a number for `how_many`, and a word of its list for everything else. */
type GivenWith<N extends UseEventName> = {
  readonly [P in keyof RuleOf<N>]: P extends "how_many" ? number : RuleOf<N>[P] extends readonly (infer Word)[] ? Word : never;
};

export interface UsedFeature {
  readonly event: UseEventName;
  readonly properties: Readonly<Record<string, string>>;
}

/** The way the work was asked for: in the app, by an assistant through MCP, or by a program through the API. */
export type UseSurface = "app" | "mcp" | "api";

function howMany(count: number): (typeof HOW_MANY)[number] {
  if (count <= 1) return "1";
  if (count <= 5) return "2-5";
  if (count <= 20) return "6-20";
  return count <= 100 ? "21-100" : "over-100";
}

/**
 * One use of a feature, as it may be told. Null when nothing was done (`how_many` below one), so that a caller
 * may pass on whatever number the work came to.
 */
export function used<N extends UseEventName>(
  event: N,
  ...[given]: keyof GivenWith<N> extends never ? [] : [given: GivenWith<N>]
): UsedFeature | null {
  const rule: UseEventRule = USE_EVENTS[event];
  const values: Readonly<Record<string, unknown>> = given ?? {};
  const properties: Record<string, string> = {};
  for (const [name, words] of Object.entries(rule.with ?? {})) {
    const value = values[name];
    if (name === "how_many") {
      if (typeof value !== "number" || !(value >= 1)) return null;
      properties[name] = howMany(value);
    } else {
      // The compiler sees to it already; this is for a value that only claims its type.
      properties[name] = words.find((word) => word === value) ?? "other";
    }
  }
  return { event, properties };
}

/** The marketplace of a platform, by the module it belongs to; the collector's own platforms are all `other`. */
export function marketplaceWord(platformModule: string | null | undefined): (typeof MARKETPLACES)[number] {
  return MARKETPLACES.find((word) => word === platformModule) ?? "other";
}
