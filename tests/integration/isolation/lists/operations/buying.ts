// Operations on buying (#3461): purchases, supplies, auctions, prices seen, and trades.
import { TYPED } from "../build";
import type { OperationList } from "../types";

export const buyingOperations: OperationList = {
  list_purchases: ({ id }) => ({ seller: id("contact") }),
  get_purchase: ({ id }) => ({ purchaseId: id("purchase") }),
  create_seller: () => ({ name: TYPED }),
  create_purchase: ({ id }) => ({ seller: id("contact"), platform: id("platform.plain"), purchased_at: "2026-06-01", currency: "EUR" }),
  update_purchase: ({ id }) => ({ purchaseId: id("purchase"), seller: id("contact.second"), platform: id("platform.plain"), note: TYPED }),
  add_purchase_lot: ({ id }) => ({ purchaseId: id("purchase"), title: TYPED, price: "5.00" }),
  update_purchase_lot: ({ id }) => ({ lotId: id("purchase_lot"), title: TYPED }),
  remove_purchase_lot: ({ id }) => ({ lotId: id("purchase_lot.unused") }),
  add_purchase_lot_copies: ({ id }) => ({
    lotId: id("purchase_lot.ordered"),
    issue: id("issue"),
    checklist: id("checklist"),
    condition: id("stamp_condition"),
  }),
  update_purchase_lot_copy: ({ id }) => ({
    copyId: id("item.ordered"),
    stamp: id("stamp.second"),
    condition: id("stamp_condition.second"),
    format: id("stamp_format"),
  }),
  remove_purchase_lot_copy: ({ id }) => ({ copyId: id("item.ordered") }),
  add_purchase_expense: ({ id }) => ({ purchaseId: id("purchase"), label: TYPED, price: "2.00" }),
  update_purchase_expense: ({ id }) => ({ expenseId: id("purchase_expense"), label: TYPED }),
  remove_purchase_expense: ({ id }) => ({ expenseId: id("purchase_expense") }),
  add_purchase_supply_line: ({ id }) => ({ purchaseId: id("purchase"), supply: id("packing_supply"), quantity: 10, price: "2.00" }),

  list_carriers: () => ({}),
  create_carrier: () => ({ name: TYPED }),
  update_carrier: ({ id }) => ({ carrierId: id("carrier"), name: TYPED }),
  add_carrier_service: ({ id }) => ({ carrierId: id("carrier"), name: TYPED, cost: "3.00", supplies: [`${id("packing_supply")}: 1`] }),
  update_carrier_service: ({ id }) => ({ serviceId: id("carrier_service"), name: TYPED, supplies: [`${id("packing_supply")}: 2`] }),
  list_shipping_options: ({ id }) => ({ platform: id("platform.plain") }),
  create_shipping_option: ({ id }) => ({ platform: id("platform.plain"), name: TYPED, price: "4.00", service: id("carrier_service") }),
  update_shipping_option: ({ id }) => ({ optionId: id("shipping_option"), name: TYPED, service: id("carrier_service.unused") }),
  list_packing_supplies: () => ({}),
  get_packing_supply_history: ({ id }) => ({ supplyId: id("packing_supply") }),
  create_packing_supply: () => ({ name: TYPED }),
  update_packing_supply: ({ id }) => ({ supplyId: id("packing_supply"), name: TYPED }),
  record_supply_use: ({ id }) => ({ supply: id("packing_supply"), quantity: 1, used_on: "2026-06-05", note: TYPED }),
  update_supply_use: ({ id }) => ({ useId: id("supply_own_use"), supply: id("packing_supply"), quantity: 2 }),

  list_auction_watchlist: () => ({}),
  summarize_auction_exposure: () => ({}),
  find_tracked_auction_lots: ({ of }) => ({ listings: [of("auction_lot", (mark) => `${mark}-listing`)] }),
  add_auction_lot: ({ id }) => ({
    platform: id("platform.plain"),
    seller: id("contact"),
    title: TYPED,
    lot_number: "70001",
    ends_at: "2027-02-01T10:00:00Z",
    lines: [`stamp=${id("stamp")}; condition=${id("stamp_condition")}; format=${id("stamp_format")}`],
  }),
  update_auction_lot: ({ id }) => ({ lotId: id("auction_lot"), title: TYPED }),
  set_auction_lot_lines: ({ id }) => ({
    lotId: id("auction_lot"),
    lines: [`stamp=${id("stamp.second")}; condition=${id("stamp_condition")}; quantity=2`],
  }),
  set_auction_lot_ceiling: ({ id }) => ({ lotId: id("auction_lot"), ceiling: "30.00", note: TYPED }),
  record_auction_lot_outcome: ({ id }) => ({ lotId: id("auction_lot"), status: "closed", final_price: "45.00" }),
  update_auction_sale: ({ id }) => ({ saleId: id("auction_sale"), name: TYPED }),
  recommend_bid: ({ id }) => ({
    stamp_ids: [id("stamp")],
    condition: id("stamp_condition"),
    certificate: id("certificate_status"),
    format: id("stamp_format"),
  }),
  review_auction_listings: ({ id }) => ({
    listings: [
      `url=https://allegro.pl/oferta/typed-70001; platform=${id("platform.plain")}; title=${TYPED}; seller=typed; price=5.00; currency=EUR; ends_at=2027-02-01T10:00:00Z`,
    ],
    lines: [`listing=1; stamp=${id("stamp")}; condition=${id("stamp_condition")}; quantity=1`],
  }),

  list_price_observations: ({ id }) => ({ stamp: id("stamp"), area: id("collection_area"), platform: id("platform.plain") }),
  record_price_observations: ({ id }) => ({
    observations: [
      `stamp=${id("stamp")}; condition=${id("stamp_condition")}; format=${id("stamp_format")}; price=12.00; currency=EUR; sold_on=2026-06-01; platform=${id("platform.plain")}; url=https://example.com/1`,
    ],
  }),
  update_price_observation: ({ id }) => ({
    observationId: id("price_observation"),
    stamp: id("stamp.second"),
    condition: id("stamp_condition.second"),
    certificate: id("certificate_status"),
    format: id("stamp_format"),
    platform: id("platform.plain"),
  }),
  delete_price_observation: ({ id }) => ({ observationId: id("price_observation") }),

  list_trades: ({ id }) => ({ partner: id("contact") }),
  create_trade: ({ id }) => ({ partner: id("contact"), currency: "EUR", agreed_catalog: id("catalog_vendor"), notes: TYPED }),
  get_trade: ({ id }) => ({ tradeId: id("trade") }),
  list_trade_lines: ({ id }) => ({ sectionId: id("trade_section"), side: "give" }),
  get_trade_balance: ({ id }) => ({ tradeId: id("trade") }),
  add_trade_give_lines: ({ id }) => ({ sectionId: id("trade_section"), copy_ids: [id("item.shared2")] }),
  serve_trade_requirement: ({ id }) => ({
    sectionId: id("trade_section"),
    stamp_id: id("stamp.second"),
    condition: id("stamp_condition"),
  }),
  add_trade_receive_lines: ({ id }) => ({
    sectionId: id("trade_section"),
    stamp_id: id("stamp.second"),
    condition: id("stamp_condition"),
    certificate: id("certificate_status"),
    format: id("stamp_format"),
  }),
  remove_trade_line: ({ id }) => ({ lineId: id("trade_line") }),
};
