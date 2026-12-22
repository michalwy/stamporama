// Which tables keep one collection's rows from another by themselves, and what still waits (#3462,
// ADR-0095).
//
// **A table has a policy, or a place in `INSTALLATION_TABLES`.** The database is asked for every
// table there is (`tests/integration/table-isolation.test.ts`); these lists say what it may answer,
// and `tests/unit/table-isolation-lists.test.ts` holds them against the source.
//
// **`WAITING_TABLES`, `WAITING_MODULES` and `WAITING_FILES` only get shorter.** They are what was there
// before the first policies. A table gets its policy, or its place and reason among the installation's own, in
// the migration that adds it, and is never put here; a module that has been moved never comes back.
// How a module is moved: `docs/agents/platform-prisma.md`, *Acting for one collection*.
//
// Pure on purpose: no imports.

/** The last migration a waiting table may come from: the one that brought the first policies. */
export const FIRST_POLICIES = "20261222070000_act_for_one_collection";

/** The installation's own tables, each with the reason why it has no policy. */
export const INSTALLATION_TABLES: Readonly<Record<string, string>> = {
  _prisma_migrations: "which migrations have run; Prisma's own table, which the app only reads",
  account: "how a person signs in; read before anyone is known",
  background_job_run: "how long the installation's background jobs took",
  delcampe_category: "Delcampe's own category tree, the same for everybody",
  event_loop_sample: "how busy the process was",
  instance_settings: "the installation's settings",
  lease: "which process does the background work",
  oauth_client: "the applications that have registered with the installation; no person or collection yet",
  rate_limit: "the sign-in library's request counts",
  rate_limit_window: "the app's request counts, by limit and caller",
  session: "who is signed in; found by its cookie before anyone is known",
  spent_grant: "one-time sign-in grants that have been used",
  storage_cache_entry: "what a cache of files once held; nothing uses it (#3456)",
  user: "the people; a person is there before any collection of theirs",
  verification: "the sign-in library's one-time values",
};

/** A kind of statement a policy may be for. */
export type Command = "SELECT" | "INSERT" | "UPDATE" | "DELETE";

/**
 * Tables with a policy where one kind of statement has none on purpose, and why. Without a policy a
 * restricted role cannot do it at all, which is safe and may be meant; it has to be said, because it
 * is also what a forgotten policy looks like.
 */
export const COMMANDS_WITHOUT_A_POLICY: Readonly<Record<string, Partial<Record<Command, string>>>> = {};

/** The tables that hold a collection's data and have no policy yet. **Only ever shorter.** */
export const WAITING_TABLES: readonly string[] = [
  "agent_file_link",
  "agent_import",
  "agent_import_row",
  "ai_batch",
  "ai_batch_read",
  "ai_catalogue_fill_run",
  "ai_catalogue_proposal",
  "ai_compare_run",
  "ai_photo_read",
  "ai_photo_read_candidate",
  "ai_suggestion_settings",
  "ai_usage",
  "album",
  "album_box_adjustment",
  "album_chapter",
  "album_chapter_area",
  "album_entry",
  "album_entry_stamp_order",
  "album_free_page",
  "album_free_page_element",
  "album_ornament",
  "album_picture",
  "album_printed_page",
  "album_printed_page_picture",
  "album_printed_page_stamp",
  "album_row_break",
  "album_template",
  "album_text_block",
  "allegro_category_parameter_memory",
  "allegro_code_flow",
  "allegro_connection",
  "allegro_device_flow",
  "allegro_listing",
  "allegro_listing_profile",
  "allegro_order",
  "allegro_order_line",
  "allegro_sync_state",
  "assistant_registration_code",
  "assistant_token",
  "auction_lot",
  "auction_lot_line",
  "auction_lot_line_condition",
  "auction_sale",
  "buyer_invitation_template",
  "carrier",
  "carrier_service",
  "carrier_service_supply",
  "certificate_preset",
  "certificate_preset_step",
  "certificate_status",
  "certificate_status_translation",
  "collage_template",
  "collecting_goal",
  "collecting_goal_cert_step",
  "collecting_goal_format",
  "collecting_goal_format_row",
  "collecting_goal_scope",
  "collecting_goal_scope_format_row",
  "collection_area_value_snapshot",
  "collection_value_snapshot",
  "colnect_catalog_mapping",
  "colnect_condition_mapping",
  "colnect_list_decision",
  "colnect_list_done_mark",
  "colnect_list_mapping",
  "colnect_list_snapshot",
  "colnect_list_snapshot_row",
  "condition_preset",
  "condition_preset_entry",
  "contact",
  "contact_facebook_profile",
  "conversation_attachment",
  "conversation_entry",
  "delcampe_import_state",
  "delcampe_listing",
  "delcampe_listing_profile",
  "duplicate_keep_all",
  "exchange_rate",
  "facebook_defaults",
  "facebook_group",
  "facebook_lot_photo",
  "facebook_post",
  "facebook_post_preview_token",
  "feedback_attachment",
  "feedback_report",
  "hawid_strip",
  "item",
  "item_candidate",
  "item_location_move",
  "item_platform_exclusion",
  "item_replacement",
  "item_stamp",
  "item_variant_history",
  "location",
  "lot_builder_preset",
  "oauth_authorization_code",
  "oauth_grant",
  "oauth_grant_collection",
  "offer",
  "offer_generation_progress",
  "offer_listed_variant",
  "offer_photo_attachment",
  "offer_photo_attachment_tile",
  "offer_photo_entry",
  "offer_photo_generation",
  "offer_posting",
  "offer_set",
  "offer_set_item",
  "offer_specification_share_token",
  "packing_supply",
  "photo",
  "photo_cover",
  "photo_upload",
  "platform",
  "platform_category_lesson",
  "platform_proposal_message",
  "price_observation",
  "pricing_strategy",
  "proposal",
  "proposal_share_token",
  "purchase",
  "purchase_expense",
  "purchase_lot",
  "purchase_noted_stamp",
  "purchase_supply_line",
  "ref_card_template",
  "ref_scheme",
  "sale",
  "sale_attachment",
  "sale_cancelled_line",
  "sale_line",
  "sale_line_item",
  "sale_share_token",
  "sale_status_event",
  "sale_supply_line",
  "sale_supply_use",
  "scan_sheet",
  "scan_tile",
  "scan_tile_candidate",
  "scan_tile_condition_read",
  "scan_tile_fault",
  "scan_tile_ruled_out",
  "scan_tile_suggestion",
  "scan_tile_tag",
  "scan_upload",
  "scanning_profile",
  "share_link",
  "share_link_visit",
  "shipping_option",
  "stamp_condition",
  "stamp_condition_translation",
  "stamp_format_factor",
  "supply_own_use",
  "supply_own_use_take",
  "trade",
  "trade_colnect_list",
  "trade_copy_block",
  "trade_feedback",
  "trade_fx_rate",
  "trade_line",
  "trade_line_valuation",
  "trade_section",
  "trade_share_token",
  "valuation_method_role",
];

/**
 * The modules of `src/lib/modules.ts` in which `prisma` still reads or writes a collection's tables,
 * with `src/app` and `scripts` for the code outside them. **Only ever shorter.**
 */
export const WAITING_MODULES: readonly string[] = [
  "admin",
  "agent-api",
  "ai",
  "albums",
  "allegro",
  "auctions",
  "colnect",
  "contacts",
  "delcampe",
  "facebook",
  "goals",
  "holdings",
  "intake",
  "marketplace-shared",
  "offers",
  "phone",
  "photos",
  "sales",
  "scripts",
  "src/app",
  "trades",
  "valuation",
];

/**
 * What is left of a module whose tables get their policies in more than one step: the files in which
 * `prisma` still reads or writes a collection's tables. The module is off `WAITING_MODULES`, so every
 * other file of it, a new one included, is held as a moved module's is. **Only ever shorter**, and
 * empty with the module's last step. The catalogue was the first to need it (#3463, #3464).
 */
export const WAITING_FILES: readonly string[] = [];

/**
 * Files of the modules that have been moved where `prisma` is used for more than a call on a table a
 * reader can see: handed on whole, or used for a statement written by hand. What each reaches with it
 * is the installation's own, and this says what.
 */
export const WHOLE_CLIENT_IN_MOVED_MODULES: Readonly<Record<string, string>> = {
  "src/lib/auth.ts": "the sign-in library, which reads and writes the accounts and sessions",
  "src/lib/db-handles.ts": "the handles themselves, which say whom they act for first",
  "src/lib/platform/health.ts": "reads which migrations have run",
  "src/lib/platform/job-runs.ts": "sums up the background jobs' durations",
  "src/lib/platform/leases.ts": "takes and keeps the lease",
  "src/lib/platform/wakeups.ts": "sends a notification, which touches no table",
  "src/lib/rate-limit-store.ts": "keeps the counts of requests",
};
