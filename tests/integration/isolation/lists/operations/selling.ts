// Operations on selling (#3461): offers, sales, proposals, posts, contacts and what was said.
import { TYPED } from "../build";
import type { OpenList, OperationList } from "../types";

const PICTURE =
  "data=iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAMAAABpA6zvAAAAA1BMVEWqiGYkHjNCAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQ4jWNgGAWjYBSMguEAAATOAAE9WQaqAAAAAElFTkSuQmCC\nname=typed.png";
const STRATEGY = JSON.stringify({ rules: [], otherwise: { type: "keep" }, final: [] });

export const sellingOperations: OperationList = {
  find_unlisted_copies: ({ id }) => ({ platform: id("platform"), area: id("collection_area"), condition: id("stamp_condition") }),
  list_offers: ({ id }) => ({ platform: id("platform.plain") }),
  get_offer: ({ id }) => ({ offerId: id("offer") }),
  draft_offer: ({ id }) => ({ platform: id("platform.facebook"), copy_ids: [id("item.free")], facebook_group: id("facebook_group") }),
  set_offer_price: ({ id }) => ({ offerId: id("offer.preparing"), price: "7.00" }),
  set_offer_text: ({ id }) => ({ offerId: id("offer.preparing"), field: "description", text: TYPED }),
  withdraw_offer: ({ id }) => ({ offer_ids: [id("offer.elsewhere")] }),
  list_pricing_strategies: () => ({}),
  create_pricing_strategy: () => ({ name: TYPED, definition: STRATEGY }),
  update_pricing_strategy: ({ id }) => ({ strategyId: id("pricing_strategy"), name: TYPED, definition: STRATEGY }),
  preview_offer_pricing: ({ id }) => ({ strategy: id("pricing_strategy"), offer_ids: [id("offer.preparing")] }),
  apply_pricing_strategy: ({ id }) => ({ strategy: id("pricing_strategy"), offers: [`${id("offer.preparing")}=6.00`] }),

  list_sales: ({ id }) => ({ platform: id("platform.plain"), buyer: id("contact") }),
  get_sale: ({ id }) => ({ saleId: id("sale") }),
  get_buyer_choice_link: ({ id }) => ({ saleId: id("sale") }),
  show_sales_to_handle: () => ({}),
  find_or_create_buyer: () => ({ name: TYPED }),
  sell_offer: ({ id }) => ({ offerId: id("offer.elsewhere"), price: "6.00", buyer: id("contact"), sold_at: "2026-06-05" }),
  sell_offer_set: ({ id }) => ({ offerId: id("offer.elsewhere"), setId: id("offer_set.elsewhere2"), price: "6.00", sale: id("sale") }),
  sell_copies: ({ id }) => ({
    copies: [id("item.free")],
    price: "6.00",
    platform: id("platform.plain"),
    buyer: id("contact"),
    sold_at: "2026-06-05",
  }),
  find_free_extras: ({ id }) => ({ saleId: id("sale"), count: 3, budget: "none" }),
  add_free_extras: ({ id }) => ({ saleId: id("sale"), copies: [id("item.preparing3")] }),
  move_sale_sets: ({ id }) => ({ saleId: id("sale"), lines: [id("sale_line")], to: id("sale.second") }),
  set_sale_note: ({ id }) => ({ saleId: id("sale"), note: TYPED }),
  cancel_sale: ({ id }) => ({ saleId: id("sale.second"), reason: TYPED, withdraw: [id("offer.sold2")] }),
  list_sale_attachments: ({ id }) => ({ saleId: id("sale") }),
  add_sale_attachments: ({ id }) => ({ saleId: id("sale"), files: [PICTURE] }),
  get_profit_and_loss: () => ({}),

  list_proposals: ({ id }) => ({ contact: id("contact") }),
  get_proposal: ({ id }) => ({ proposal: id("proposal") }),
  show_proposal: ({ id }) => ({ proposal: id("proposal") }),
  create_proposal: ({ id }) => ({ contact: id("contact") }),
  get_facebook_post: ({ id }) => ({ post: id("facebook_post") }),
  create_proposal_from_post: ({ id }) => ({ post: id("facebook_post.second"), contact: id("contact") }),
  add_proposal_lots: ({ id }) => ({ proposal: id("proposal"), offers: [id("offer.direct")] }),
  make_proposal_lots: ({ id }) => ({ proposal: id("proposal"), copy_ids: [id("item.free")], packing: "each" }),
  set_proposal_lot_price: ({ id }) => ({ proposal: id("proposal"), lot: "1", price: "7.00" }),
  remove_proposal_lot: ({ id }) => ({ proposal: id("proposal"), lot: "1" }),
  get_proposal_sale_options: ({ id }) => ({ proposal: id("proposal") }),
  convert_proposal_to_sale: ({ id }) => ({ proposal: id("proposal"), lots: ["1"], sale: "new" }),
  preview_proposal_delete: ({ id }) => ({ proposal: id("proposal") }),
  delete_proposal: ({ id }) => ({ proposal: id("proposal.second") }),

  find_contacts: () => ({ search: "contact" }),
  get_contact: ({ id }) => ({ contact: id("contact") }),
  create_contact: () => ({ name: TYPED, roles: ["buyer"] }),
  update_contact: ({ id }) => ({ contact: id("contact"), notes: TYPED }),
  preview_contact_merge: ({ id }) => ({ contact: id("contact"), other: id("contact.second") }),
  merge_contacts: ({ id }) => ({ contact: id("contact"), other: id("contact.second") }),
  delete_contact: ({ id }) => ({ contact: id("contact.unused") }),

  list_conversation_entries: ({ id }) => ({ buyer: id("contact"), sale: id("sale") }),
  add_conversation_entries: ({ id }) => ({
    buyer: id("contact"),
    sale: id("sale"),
    entries: [`at=2026-06-05T10:00:00Z\nchannel=email\ndirection=from_buyer\nsummary=${TYPED}`],
  }),
  update_conversation_entry: ({ id }) => ({ entryId: id("conversation_entry"), summary: TYPED }),
  move_conversation_entry: ({ id }) => ({ entryId: id("conversation_entry"), sale: id("sale.second") }),
  delete_conversation_entry: ({ id }) => ({ entryId: id("conversation_entry") }),
  attach_conversation_files: ({ id }) => ({ entryId: id("conversation_entry"), files: [PICTURE] }),
  remove_conversation_attachment: ({ id }) => ({ attachmentId: id("conversation_attachment") }),
};

const ADMINISTRATOR = "for an administrator of the installation alone, whose tools nobody else is offered";

/** `tests/integration/feedback.test.ts` asks them for another account's report. */
const REPORTER = "about the account's own reports to whoever runs the installation, and never about a collection";

export const openOperations: OpenList = {
  list_feedback: ADMINISTRATOR,
  get_feedback: ADMINISTRATOR,
  get_feedback_attachment: ADMINISTRATOR,
  update_feedback: ADMINISTRATOR,
  comment_feedback: ADMINISTRATOR,
  get_job_timing: ADMINISTRATOR,
  list_job_runs: ADMINISTRATOR,
  send_feedback: REPORTER,
  list_my_feedback: REPORTER,
  get_my_feedback: REPORTER,
  comment_on_my_feedback: REPORTER,
  reopen_my_feedback: REPORTER,
};
