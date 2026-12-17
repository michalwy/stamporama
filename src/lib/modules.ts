// The module map of `src/lib` (#3297, ADR-0092).
//
// `src/lib` is mostly one flat folder, and a module there is whatever shares a name prefix. This
// file writes the modules down where a tool can read them: every file under `src/lib` belongs to
// exactly one module, every module sits on one layer, a short list of pure files may be imported
// by any module whatever its layer, and the exceptions the owner wants removed are listed.
// `tests/unit/module-map.test.ts` proves that no file is left without a module; the boundary
// ratchet test (`tests/unit/module-boundary.test.ts`, #3299) reads the same map to check imports.
//
// **Nothing moves because of this file.** Code moves into `src/lib/<module>/` folders gradually,
// as big files are split, and a file in such a folder belongs to that module by its folder alone.
//
// How a file is assigned, first rule that applies wins:
//
// 1. a file inside a module folder (`FOLDERS`) belongs to that folder's module;
// 2. a file named in `FILES` belongs to the module named there — the exception list, for files
//    whose name points at another module or at none (`lots.ts` is a purchase lot);
// 3. otherwise the **longest** matching pattern in `MODULES[].patterns` decides. A pattern is a
//    file name without its extension; a trailing `*` makes it a prefix (`offer*` matches
//    `offer-rules.ts` and `offer-labels.ts`). Two patterns of the same length that match one file and
//    name different modules are an error, and the test says so.
//
// Pure on purpose: no imports, so the unit suite and any script may read it.

/** A module of `src/lib`. */
export type ModuleName =
  | "platform"
  | "photos"
  | "catalog"
  | "valuation"
  | "holdings"
  | "goals"
  | "intake"
  | "offers"
  | "sales"
  | "trades"
  | "auctions"
  | "contacts"
  | "albums"
  | "colnect"
  | "allegro"
  | "delcampe"
  | "facebook"
  | "marketplace-shared"
  | "shell"
  | "phone"
  | "admin"
  | "ai"
  | "agent-api";

export type ModuleDefinition = {
  readonly name: ModuleName;
  /** What the module holds, in a line. */
  readonly holds: string;
  /** File name patterns, without the extension. A trailing `*` makes a prefix. */
  readonly patterns: readonly string[];
};

/**
 * The layers, lowest first (`layerOf` counts from 1). A module may import its own layer and the
 * layers below it. Within a layer the modules are peers: an import between two of them is neither
 * up nor down, and the ratchet test (#3299) allows it.
 */
export const LAYERS: readonly (readonly ModuleName[])[] = [
  ["platform", "photos"],
  ["catalog"],
  ["valuation", "holdings", "goals"],
  ["intake", "offers", "sales", "trades", "auctions", "contacts", "albums"],
  ["colnect", "allegro", "delcampe", "facebook", "marketplace-shared"],
  ["shell", "phone", "admin", "ai", "agent-api"],
];

export const MODULES: readonly ModuleDefinition[] = [
  // ── Layer 1 ──
  {
    name: "platform",
    holds:
      "database client, auth and sessions, storage, mail, rate limits, small utilities",
    patterns: [
      "db",
      "auth*",
      "session-*",
      "sign-in-*",
      "storage*",
      "rate-limit",
      "endpoint-rate-limits",
      "slug",
      "zip*",
      "csv",
      "languages",
      "currencies",
      "app-url",
      "background-run",
      "bounded-body",
      "visitor-error",
      "decimal-input",
      "description-format",
      "fold-for-search",
      "format-bytes",
      "max-listeners-rules",
      "prisma-text-trim",
      "retention-ttl",
      "search-fields",
      "search-fold",
      "secret-box",
      "security-headers",
      "text-input",
      "upload-chunk-rules",
      "version",
      "modules",
      "row-click-rule",
      "rows-in-view",
      "template-copy-name",
      "select-all",
      "template-amount",
      "in-app-leave",
    ],
  },
  {
    name: "photos",
    holds: "photo records, processing, covers, scales, the measuring helpers",
    patterns: ["photo*", "annotations", "compare-scale", "viewer-words"],
  },

  // ── Layer 2 ──
  {
    name: "catalog",
    holds:
      "areas, issues, stamps, variants, catalogue numbers and prices, checklists, tags, faults",
    patterns: [
      "area*",
      "catalog*",
      "catalogue-*",
      "issue*",
      "stamp*",
      "variant*",
      "umbrella-prices*",
      "subtypes",
      "checklist*",
      "spanning-checklists",
      "specialised-checklists-preference",
      "tag*",
      "fault*",
      "translations",
      "entity-translations",
      "completeness*",
      "duplicate-catalog",
      "list-area-year-filter",
      "still-valid-postage",
    ],
  },

  // ── Layer 3 ──
  {
    name: "valuation",
    holds:
      "market value, estimates, cost basis, value snapshots, price observations, rates",
    patterns: [
      "valuation*",
      "value-*",
      "market-*",
      "cost-*",
      "realization-*",
      "price-observation*",
      "price-trend",
      "exchange-rates",
      "ecb-rates",
      "estimated-values",
      "opening-value",
      "piece-val*",
      "format-factor*",
      "format-pricing",
    ],
  },
  {
    name: "holdings",
    holds:
      "copies (`Item`), conditions, locations, refs, replacements, copy lists",
    patterns: [
      "item*",
      "copy-*",
      "copies-*",
      "location*",
      "ref-*",
      "condition*",
      "piece-*",
      "replacement*",
      "delivery-state",
      "held-*",
      "candidate-set-*",
      "multi-stamp",
      "departed-copy*",
      "other-copies-rules",
      "disposal",
      "duplicate-review-rules",
      "desk-collection*",
      "collection-structure*",
      "summary-figure",
    ],
  },
  {
    name: "goals",
    holds: "collecting goals, condition presets, certificates",
    patterns: ["collecting-goal*", "certificate-*", "condition-preset*"],
  },

  // ── Layer 4 ──
  {
    name: "intake",
    holds:
      "purchases, purchase lots, card scans, tiles, identification, sorting, supplies",
    patterns: [
      "purchase*",
      "intake-*",
      "scan*",
      "scanning*",
      "tile-*",
      "reference-*",
      "supply-*",
      "sort-*",
      "perforation",
      "more-details",
      "perceptual-hash",
      "arriving-copy",
      "disposition-choice",
      "alternating-scan-pairs",
      "back-turnover",
      "late-backs",
      "packing-supplies",
    ],
  },
  {
    name: "offers",
    holds:
      "offers, offer lots, listing texts and kit, pricing strategies, offer photos, collage",
    patterns: [
      "offer*",
      "new-offer-*",
      "earlier-offers*",
      "lot-builder*",
      "lot-group-summary*",
      "listing-*",
      "pricing-*",
      "price-review*",
      "price-floor",
      "price-list-step",
      "title-*",
      "collage-*",
      "series-recombination*",
      "picker-*",
      "attach-*",
      "prepare-readiness-chips",
    ],
  },
  {
    name: "sales",
    holds:
      "sales, proposals, buyers, shipping, share links, conversation log, profit and loss",
    patterns: [
      "sale*",
      "sold-units-summary",
      "proposal*",
      "buyer-*",
      "shipping-options",
      "carrier*",
      "packing-list",
      "tracking-rules",
      "service-supplies",
      "free-extra-*",
      "conversation-*",
      "share-*",
      "profit-and-loss*",
    ],
  },
  {
    name: "trades",
    holds:
      "trades, trade lines, trade proposals, balancing, the partner's share page",
    patterns: ["trade*"],
  },
  {
    name: "auctions",
    holds: "auction sales and lots, bids, bid recommendations, reminders",
    patterns: ["auction*", "bid-*"],
  },
  {
    name: "contacts",
    holds: "contacts, merging contacts, the contact page",
    patterns: ["contact*"],
  },
  {
    name: "albums",
    holds: "albums, page layout, printing, templates, hawid stock",
    patterns: ["album*", "hawid*"],
  },

  // ── Layer 5: the marketplaces ──
  {
    name: "colnect",
    holds: "Colnect lists, market reads, orders, matching",
    patterns: ["colnect*"],
  },
  {
    name: "allegro",
    holds: "the Allegro API client, sync, publishing, listing profiles",
    patterns: ["allegro*"],
  },
  {
    name: "delcampe",
    holds: "Delcampe listing profiles, export, import, categories",
    patterns: ["delcampe*"],
  },
  {
    name: "facebook",
    holds: "Facebook groups, posts, group auctions and quick buys, lot photos",
    patterns: ["facebook*"],
  },
  {
    name: "marketplace-shared",
    holds:
      "`Platform`, the platform module table, platform categories, order summaries",
    patterns: [
      "platform*",
      "module-platform",
      "listed-elsewhere*",
      "order-*",
      "philasearch",
    ],
  },

  // ── Layer 6: composition ──
  {
    name: "shell",
    holds:
      "collections, dashboard, overview, action items, quick jump, sidebar, search, " +
      "the stamp and issue list read models",
    patterns: [
      "dashboard*",
      "overview*",
      "action-items",
      "quick-jump*",
      "sidebar-*",
      "list-presets",
      "collection-search",
      "list-views",
      "recent-entities",
      "collection*",
    ],
  },
  {
    name: "phone",
    holds: "view shapers for the phone screens",
    patterns: ["phone*"],
  },
  {
    name: "admin",
    holds:
      "the administrator's panel, registration, feedback reports, demo data",
    patterns: ["admin*", "registration*", "feedback*"],
  },
  {
    name: "ai",
    holds: "AI suggestions for tiles, batches and catalogue fill",
    patterns: ["ai-*"],
  },
  {
    name: "agent-api",
    holds:
      "`/api/v1`, the MCP endpoint, operations, tokens, OAuth, route authorization, file imports",
    patterns: [
      "agent-*",
      "api-tokens",
      "assistant-*",
      "oauth-*",
      "route-auth",
      "attachment-route",
    ],
  },
];

/**
 * Folders under `src/lib` whose every file belongs to one module. A new module folder
 * (`src/lib/<module>/`, the owner's 2026-12-17 decision) is added here when it is created.
 */
export const FOLDERS: Readonly<Record<string, ModuleName>> = {
  "agent-api": "agent-api",
  "ai-suggestions": "ai",
  auctions: "auctions",
  catalog: "catalog",
  contacts: "contacts",
  demo: "admin",
  goals: "goals",
  holdings: "holdings",
  intake: "intake",
  mail: "platform",
  offers: "offers",
  photos: "photos",
  sales: "sales",
  platform: "platform",
  shell: "shell",
  storage: "platform",
  valuation: "valuation",
};

/**
 * **The exception list**: flat files placed by hand, because their name points at another module
 * or at none. "Lot" alone means three things: `lots.ts` is a purchase lot (intake), `lot-builder.ts`
 * an offer lot (offers, by its pattern), `lot-catalogue-fill.ts` an auction lot. Keyed by the path
 * below `src/lib`, with the extension; this list wins over every pattern.
 */
export const FILES: Readonly<Record<string, ModuleName>> = {
  "goal-albums.ts": "albums",
  "lot-catalogue-fill.ts": "auctions",
  "lot-line-holdings.ts": "auctions",
  "condition-price-fill.ts": "catalog",
  "pricing.ts": "catalog",
  "link-all-walk.ts": "colnect",
  "listing-colnect-filter.ts": "colnect",
  "trade-colnect-lists.ts": "colnect",
  "generator-post-title.ts": "facebook",
  "post-proposal-lots.ts": "facebook",
  "collection-search-goals.ts": "goals",
  "lot-copies-api.ts": "intake",
  "lot-selection.ts": "intake",
  "lot-set-completeness.ts": "intake",
  "lots.ts": "intake",
  "lot-photo-wait.ts": "offers",
  "item-valuation.ts": "valuation",
};

/**
 * **Shared contracts**: pure files any module may import, whatever its layer. Each is a small fact
 * named after the module that owns it but read well below it: a short number (`quick-jump.ts`), an
 * offer's or a proposal's states, a copy that left through a trade, the marketplaces' pure rule
 * table, the measuring helpers. A file goes on this list only if it cannot reach the database
 * through any runtime import (a type-only import of Prisma's types is fine); the ratchet test
 * (#3299) checks that. Layer-1 files need no place here: every module may import them already.
 */
export const SHARED_CONTRACTS: readonly string[] = [
  "quick-jump.ts",
  "offer-rules.ts",
  "proposal-rules.ts",
  "trade-exit.ts",
  "facebook-post-rules.ts",
  "platform-modules.ts",
  "platform-offer-url.ts",
  "multi-stamp.ts",
  "delivery-state.ts",
  "condition-price-only.ts",
  "purchase-allocation.ts",
  "scan-measure.ts",
  "scan-viewport.ts",
  "scanning-profile.ts",
  "tile-turn.ts",
];

/**
 * **Offers and sales naming a marketplace**, recorded as exceptions to be removed (the owner,
 * 2026-12-17): Facebook is a marketplace module like Colnect, Allegro and Delcampe, so the offers
 * core names no platform. These are today's runtime imports from the offers and sales modules into
 * a named marketplace's files, as `[importing file, imported file]`. They point upward (layer 4 to
 * layer 5); the ratchet test (#3299) takes them as its starting baseline and only lets the list
 * shrink. `facebook-post-rules.ts` is not here: it is a shared contract.
 */
export const MARKETPLACE_NAMED_FROM_CORE: readonly (readonly [
  from: string,
  to: string,
])[] = [
  ["listing-catalog-ids.ts", "colnect-parent-item.ts"],
  ["listing-kit.ts", "allegro-listing-task.ts"],
  ["listing-kit.ts", "colnect-conditions.ts"],
  ["listing-kit.ts", "colnect.ts"],
  ["lot-group-summary-rules.ts", "facebook-post-price-totals.ts"],
  ["offer-generator.ts", "facebook-lot-photos.ts"],
  ["offer-generator.ts", "facebook-posts.ts"],
  ["offer-lot-groups.ts", "facebook-auctions.ts"],
  ["offer-lot-groups.ts", "facebook-post-photo-settings-rules.ts"],
  ["offer-lot-groups.ts", "post-proposal-lots.ts"],
  ["offer-photo-worker.ts", "facebook-lot-photos.ts"],
  ["offer-refresh.ts", "facebook-group-rules.ts"],
  // `offers.ts` was split into `src/lib/offers/` (#3301 to #3303). Each `offers/` entry is one of
  // the eleven `offers.ts → marketplace file` entries re-keyed to the file that code moved to: the
  // import moved with the code, word for word, and none names a marketplace file `offers.ts` did
  // not name. One old entry became one entry per file that holds a caller.
  ["offers/copy-guards.ts", "facebook-auctions.ts"],
  ["offers/create.ts", "allegro-offer-listing.ts"],
  ["offers/create.ts", "delcampe-offer-listing.ts"],
  ["offers/create.ts", "facebook-auctions.ts"],
  ["offers/detail.ts", "allegro-offer-listing.ts"],
  ["offers/detail.ts", "colnect-conditions.ts"],
  ["offers/detail.ts", "colnect-link.ts"],
  ["offers/detail.ts", "colnect-market.ts"],
  ["offers/detail.ts", "colnect.ts"],
  ["offers/detail.ts", "delcampe-offer-listing.ts"],
  ["offers/detail.ts", "facebook-auctions.ts"],
  ["offers/generation.ts", "allegro-offer-listing.ts"],
  ["offers/generation.ts", "delcampe-offer-listing.ts"],
  ["offers/generation.ts", "facebook-auctions.ts"],
  ["offers/input.ts", "colnect-link.ts"],
  ["offers/lifecycle.ts", "allegro-offer-listing.ts"],
  ["offers/lifecycle.ts", "delcampe-offer-listing.ts"],
  ["offers/lifecycle.ts", "facebook-auctions.ts"],
  ["offers/lifecycle.ts", "facebook-lot-photos.ts"],
  ["offers/listing-actions.ts", "facebook-auctions.ts"],
  ["offers/listing-workspace.ts", "colnect.ts"],
  ["offers/merge.ts", "colnect-offer-collisions.ts"],
  ["offers/needs-action.ts", "allegro-sync-rules.ts"],
  ["offers/prepare.ts", "colnect-market.ts"],
  ["offers/prepare.ts", "colnect.ts"],
  ["offers/prepare.ts", "listing-colnect-filter.ts"],
  ["offers/ready-blockers.ts", "colnect-offer-collisions.ts"],
  ["offers/ready-blockers.ts", "colnect.ts"],
  ["offers/sets.ts", "allegro-offer-listing.ts"],
  ["offers/sets.ts", "delcampe-offer-listing.ts"],
  ["offers/update.ts", "facebook-auctions.ts"],
  ["offers/update.ts", "facebook-lot-photos.ts"],
  ["pricing-facts.ts", "colnect-market-rules.ts"],
  ["pricing-strategies.ts", "colnect-market-rules.ts"],
  ["proposals.ts", "facebook-auctions.ts"],
  ["proposals.ts", "post-proposal-lots.ts"],
  ["sale-buyer-message.ts", "facebook-group-rules.ts"],
  ["sale-buyer-message.ts", "facebook-groups.ts"],
  ["sale-header-input.ts", "facebook-sales.ts"],
  // Was `sales.ts`, moved with the split (#3306).
  ["sales/sale-core.ts", "colnect-buyer-message-rules.ts"],
];

/** A module's layer, 1 being the lowest. */
export function layerOf(name: ModuleName): number {
  const index = LAYERS.findIndex((layer) => layer.includes(name));
  if (index < 0) throw new Error(`Module ${name} is on no layer`);
  return index + 1;
}

function stem(fileName: string): string {
  return fileName.replace(/\.(tsx?|mjs|json)$/, "");
}

function matches(pattern: string, name: string): boolean {
  return pattern.endsWith("*")
    ? name.startsWith(pattern.slice(0, -1))
    : name === pattern;
}

/** Every pattern that matches a flat file name, with its module, longest first. */
export function patternMatches(
  fileName: string,
): { module: ModuleName; pattern: string }[] {
  const name = stem(fileName);
  const found: { module: ModuleName; pattern: string }[] = [];
  for (const definition of MODULES) {
    for (const pattern of definition.patterns) {
      if (matches(pattern, name))
        found.push({ module: definition.name, pattern });
    }
  }
  return found.sort((a, b) => b.pattern.length - a.pattern.length);
}

/**
 * The module a file belongs to, by its path below `src/lib` (`offer-rules.ts`,
 * `agent-api/registry.ts`), or `null` when nothing assigns it.
 */
export function moduleOf(libPath: string): ModuleName | null {
  const normalised = libPath.replace(/\\/g, "/").replace(/^\.?\//, "");
  const slash = normalised.indexOf("/");
  if (slash >= 0) return FOLDERS[normalised.slice(0, slash)] ?? null;
  const exception = FILES[normalised];
  if (exception) return exception;
  const [best] = patternMatches(normalised);
  return best?.module ?? null;
}
