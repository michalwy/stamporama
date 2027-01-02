// Two filled collections for the isolation suite (#3461): every table that belongs to a collection
// has at least one row in each, and every text in them says whose it is.
//
// A row's id is `<mark>-<row name>`, and every text the world fills in begins with the same mark, so
// one search for the other account's mark finds anything of theirs in an answer or in a written row.
// The row names are what the lists of the suite ask for: `id("sale")`, `id("contact.second")`. The
// part before the dot is the table.
//
// A table nobody wrote a row for gets one from its columns, so a new table is filled the day it is
// added. A column the app reads as one of a closed set needs its value here.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Client } from "pg";
import sharp from "sharp";
import { sealShareToken } from "../../../src/lib/share-address";
import { INSTALLATION_TABLES } from "../../fixtures/table-isolation";

type Cell = string | number | boolean | null | Date | Buffer | readonly string[] | { readonly json: unknown };
type Row = Record<string, Cell>;

export interface World {
  /** What every id and every text of this world begins with. */
  readonly mark: string;
  readonly userId: string;
  /** The id of a row by its name. */
  id(name: string): string;
}

/**
 * The two marks the worlds are filled under. They are searched for in answers that also carry random
 * text (a link's key, an id), so they are long enough that chance does not spell one.
 */
export const OWN_MARK = "wkjyqzvx";
export const OTHER_MARK = "vqzxjwkq";

export const worldOf = (mark: string): World => ({ mark, userId: `${mark}-user`, id: (row) => `${mark}-${row}` });

export const sha256 = (raw: string): string => createHash("sha256").update(raw).digest("hex");

/** The raw secret behind one of the world's links and tokens; the database holds its hash. */
export const secretOf = (world: World, name: string): string => (SECRET_KIND[name] ?? "") + `${world.mark}secret${name}`.padEnd(43, "0");

/** What each kind of secret begins with; one that begins otherwise is not looked up at all. */
const SECRET_KIND: Readonly<Record<string, string>> = {
  specification: "stmpo_",
  sale: "stmps_",
  post: "stmpf_",
  proposal: "stmpd_",
  trade: "stmpx_",
  "trade.shared": "stmpx_",
  token: "stmpa_",
  registration: "stmpr_",
  oauth: "stmpoa_",
  refresh: "stmpor_",
  code: "stmpoc_",
};

const day = (iso: string) => new Date(`${iso}T12:00:00Z`);

export function rowsOf(world: World): Record<string, Row> {
  const { mark, id } = world;
  const text = (words: string) => `${mark} ${words}`;
  const secret = (name: string) => sha256(secretOf(world, name));
  const file = { storageBackend: "filesystem", sizeBytes: 1000 };
  const picture = (name: string) => ({
    ...file,
    storageKey: `${id("collection")}/${id(name)}`,
    mime: "image/jpeg",
    width: 60,
    height: 40,
  });
  return {
    collection: {
      slug: `${mark}-slug`,
      ownerId: world.userId,
      baseCurrency: "EUR",
      nextItemNo: 100,
      nextOfferNo: 100,
      nextIssueNo: 100,
      nextPurchaseNo: 100,
      nextSaleNo: 100,
      nextAuctionLotNo: 100,
      nextTradeNo: 100,
      nextStampNo: 100,
      nextFacebookPostNo: 100,
      nextProposalNo: 100,
    },

    // ── The catalogue ──
    catalog_vendor: { abbreviation: `${mark}Mi` },
    "catalog_vendor.second": { abbreviation: `${mark}Fi` },
    "catalog_vendor.unused": { abbreviation: `${mark}Yv` },
    catalog_name: { vendorId: id("catalog_vendor"), currency: "EUR" },
    "catalog_name.second": { vendorId: id("catalog_vendor.second"), currency: "PLN" },
    catalog_edition: { catalogNameId: id("catalog_name"), year: 2025 },
    "catalog_edition.old": { catalogNameId: id("catalog_name"), year: 2020 },
    collection_area: {
      primaryCatalogVendorId: id("catalog_vendor"),
      primaryCatalogNameId: id("catalog_name"),
    },
    "collection_area.child": { parentId: id("collection_area") },
    "collection_area.branch": { parentId: id("collection_area") },
    "collection_area.empty": {},
    collection_area_vendor: { collectionAreaId: id("collection_area"), catalogVendorId: id("catalog_vendor") },
    collection_area_catalog: { collectionAreaId: id("collection_area"), catalogNameId: id("catalog_name") },
    stamp_condition: { abbreviation: `${mark}mnh` },
    "stamp_condition.second": { abbreviation: `${mark}used`, sortOrder: 2 },
    "stamp_condition.unused": { abbreviation: `${mark}ng`, sortOrder: 3 },
    stamp_format: { abbreviation: `${mark}pr` },
    "stamp_format.unused": { abbreviation: `${mark}bl`, sortOrder: 2 },
    certificate_status: { abbreviation: `${mark}ce` },
    "certificate_status.unused": { abbreviation: `${mark}ph`, sortOrder: 2 },
    stamp_color: {},
    "stamp_color.unused": { sortOrder: 2 },
    stamp_subtype: {},
    "stamp_subtype.unused": { sortOrder: 2 },
    stamp_issue_format: { abbreviation: `${mark}bk` },
    "stamp_issue_format.unused": { abbreviation: `${mark}ms`, sortOrder: 2 },
    fault: {},
    "fault.unused": { sortOrder: 2 },
    tag: {},
    "tag.second": {},
    stamp_size_preset: { widthMm: 26, heightMm: 31 },
    "stamp_size_preset.second": { widthMm: 40, heightMm: 30, sortOrder: 2 },
    issue: { collectionAreaId: id("collection_area"), year: 1950, issueNo: 1 },
    "issue.second": { collectionAreaId: id("collection_area"), year: 1951, issueNo: 2 },
    "issue.empty": { collectionAreaId: id("collection_area"), year: 1952, issueNo: 3 },
    issue_member: { issueId: id("issue"), stampId: id("stamp") },
    "issue_member.b": { issueId: id("issue"), stampId: id("stamp.second"), sortOrder: 1 },
    "issue_member.c": { issueId: id("issue.second"), stampId: id("stamp.loose") },
    issue_catalog_number: { issueId: id("issue"), catalogVendorId: id("catalog_vendor"), firstNumber: "10", lastNumber: "11" },
    stamp: {
      stampNo: 1,
      colorId: id("stamp_color"),
      paperId: id("stamp_paper"),
      printingId: id("stamp_printing"),
      watermarkId: id("stamp_watermark"),
      issueFormatId: id("stamp_issue_format"),
      denomination: `${mark} 5 gr`,
      issuedYear: 1950,
      colnectId: "910001",
      widthMm: 26,
      heightMm: 31,
    },
    "stamp.second": { stampNo: 2, denomination: `${mark} 10 gr`, issuedYear: 1950 },
    "stamp.variant": { stampNo: 3, parentId: id("stamp"), subtypeId: id("stamp_subtype"), issuedYear: 1950 },
    "stamp.loose": { stampNo: 4, denomination: `${mark} 15 gr`, issuedYear: 1951 },
    "stamp.unnamed": { stampNo: 6, parentId: id("stamp.second"), subtypeId: id("stamp_subtype"), issuedYear: 1950 },
    "stamp.unused": { stampNo: 5, denomination: `${mark} 20 gr`, issuedYear: 1951 },
    stamp_collection_area: { stampId: id("stamp"), collectionAreaId: id("collection_area") },
    "stamp_collection_area.b": { stampId: id("stamp.second"), collectionAreaId: id("collection_area") },
    "stamp_collection_area.c": { stampId: id("stamp.variant"), collectionAreaId: id("collection_area") },
    "stamp_collection_area.e": { stampId: id("stamp.unnamed"), collectionAreaId: id("collection_area") },
    "stamp_collection_area.d": { stampId: id("stamp.loose"), collectionAreaId: id("collection_area") },
    stamp_catalog_number: { stampId: id("stamp"), catalogVendorId: id("catalog_vendor"), number: "10" },
    "stamp_catalog_number.b": { stampId: id("stamp.second"), catalogVendorId: id("catalog_vendor"), number: "11" },
    "stamp_catalog_number.c": { stampId: id("stamp.variant"), catalogVendorId: id("catalog_vendor"), number: "10a" },
    "stamp_catalog_number.d": { stampId: id("stamp.loose"), catalogVendorId: id("catalog_vendor"), number: "12" },
    stamp_catalog_price: {
      stampId: id("stamp"),
      catalogEditionId: id("catalog_edition"),
      conditionId: id("stamp_condition"),
      price: 20,
      currency: "EUR",
    },
    "stamp_catalog_price.b": {
      stampId: id("stamp.second"),
      catalogEditionId: id("catalog_edition"),
      conditionId: id("stamp_condition"),
      price: 30,
      currency: "EUR",
    },
    stamp_unsettled_price: { price: 9, currency: "EUR" },
    checklist: { issueId: id("issue") },
    "checklist.second": { issueId: id("issue"), sortOrder: 1 },
    "checklist.spanning": { sortOrder: 2 },
    checklist_stamp: { checklistId: id("checklist"), stampId: id("stamp") },
    "checklist_stamp.b": { checklistId: id("checklist"), stampId: id("stamp.second"), sortOrder: 1 },
    "checklist_stamp.c": { checklistId: id("checklist.spanning"), stampId: id("stamp") },
    "checklist_stamp.d": { checklistId: id("checklist.second"), stampId: id("stamp.loose") },
    stamp_format_factor: { factor: 3 },
    valuation_method_role: { method: "michel", role: "used", conditionId: id("stamp_condition.second") },
    price_observation: { priceBasis: "hammer", price: 12, currency: "EUR", conditionId: id("stamp_condition"), soldOn: day("2026-05-01") },
    exchange_rate: { fromCurrency: "EUR", toCurrency: "PLN", rate: 4.25, fetchedAt: new Date() },
    "exchange_rate.eur": { fromCurrency: "EUR", toCurrency: "EUR", rate: 1, fetchedAt: new Date() },
    "exchange_rate.usd": { fromCurrency: "EUR", toCurrency: "USD", rate: 1.1, fetchedAt: new Date() },

    // ── The copies ──
    location: { code: `${mark}L1` },
    "location.second": { code: `${mark}L2`, parentId: id("location") },
    "location.empty": { code: `${mark}L3` },
    ref_scheme: { stripsPerPage: 8 },
    item: {
      stampId: id("stamp"),
      itemNo: 1,
      conditionId: id("stamp_condition"),
      locationId: id("location"),
      locationRef: `${mark}-1`,
      lotId: id("purchase_lot"),
      costBasis: 4,
      notes: text("notes"),
    },
    "item.spare": {
      stampId: id("stamp"),
      itemNo: 2,
      conditionId: id("stamp_condition"),
      inCollection: false,
      forSale: true,
      forTrade: true,
      locationId: id("location"),
      lotId: id("purchase_lot"),
    },
    "item.listed": { stampId: id("stamp.second"), itemNo: 3, conditionId: id("stamp_condition"), inCollection: false, forSale: true, locationId: id("location") },
    "item.preparing": { stampId: id("stamp.second"), itemNo: 4, conditionId: id("stamp_condition"), inCollection: false, forSale: true },
    "item.sold": { stampId: id("stamp"), itemNo: 5, conditionId: id("stamp_condition"), inCollection: false, forSale: true, locationId: id("location") },
    "item.trade": { stampId: id("stamp.second"), itemNo: 6, conditionId: id("stamp_condition"), inCollection: false, forTrade: true },
    "item.trade2": { stampId: id("stamp.second"), itemNo: 17, conditionId: id("stamp_condition"), inCollection: false, forTrade: true },
    "item.shared": { stampId: id("stamp.second"), itemNo: 48, conditionId: id("stamp_condition"), inCollection: false, forTrade: true },
    "item.shared2": { stampId: id("stamp.second"), itemNo: 49, conditionId: id("stamp_condition"), inCollection: false, forTrade: true },
    "item.free": { stampId: id("stamp.second"), itemNo: 19, conditionId: id("stamp_condition"), inCollection: false, forSale: true },
    "item.agreed": { stampId: id("stamp.second"), itemNo: 18, conditionId: id("stamp_condition"), inCollection: false, forTrade: true },
    "item.preparing2": forSale(30, "stamp.second"),
    "item.preparing3": forSale(31, "stamp"),
    "item.lot": forSale(32, "stamp"),
    "item.lot2": forSale(33, "stamp"),
    "item.lot3": forSale(34, "stamp"),
    "item.lot4": forSale(44, "stamp"),
    "item.handed": forSale(45, "stamp"),
    "item.pending": forSale(35, "stamp"),
    "item.ready": forSale(36, "stamp"),
    "item.auction": forSale(37, "stamp"),
    "item.changed": forSale(38, "stamp"),
    "item.elsewhere": forSale(39, "stamp"),
    "item.colnect2": forSale(40, "stamp"),
    "item.direct": forSale(41, "stamp"),
    "item.swap": forSale(42, "stamp"),
    "item.sold3": forSale(43, "stamp.second"),
    "item.on_colnect": forSale(47, "stamp"),
    "item.on_delcampe": forSale(46, "stamp"),
    "item.post": { stampId: id("stamp"), itemNo: 7, conditionId: id("stamp_condition"), inCollection: false, forSale: true },
    "item.proposal": { stampId: id("stamp"), itemNo: 8, conditionId: id("stamp_condition"), inCollection: false, forSale: true },
    "item.allegro": { stampId: id("stamp"), itemNo: 9, conditionId: id("stamp_condition"), inCollection: false, forSale: true },
    "item.delcampe": { stampId: id("stamp"), itemNo: 10, conditionId: id("stamp_condition"), inCollection: false, forSale: true },
    "item.colnect": { stampId: id("stamp"), itemNo: 11, conditionId: id("stamp_condition"), inCollection: false, forSale: true },
    "item.sold2": { stampId: id("stamp"), itemNo: 12, conditionId: id("stamp_condition"), inCollection: false, forSale: true },
    "item.to_sort": { stampId: id("stamp"), itemNo: 13, conditionId: id("stamp_condition"), lotId: id("purchase_lot"), deliveryState: "to_sort" },
    "item.ordered": { stampId: id("stamp"), itemNo: 50, conditionId: id("stamp_condition"), lotId: id("purchase_lot.ordered"), deliveryState: "ordered" },
    "item.disposed": { stampId: id("stamp"), itemNo: 14, conditionId: id("stamp_condition"), disposedAt: day("2026-06-01"), disposalReason: "damaged" },
    "item.multi": { stampId: id("stamp"), itemNo: 15, conditionId: id("stamp_condition"), stampCount: 2 },
    "item.variant": { stampId: id("stamp.variant"), itemNo: 16, conditionId: id("stamp_condition") },
    item_stamp: { itemId: id("item.multi"), stampId: id("stamp"), sortOrder: 0 },
    "item_stamp.b": { itemId: id("item.multi"), stampId: id("stamp.second"), sortOrder: 1 },
    item_replacement: { newItemId: id("item"), oldItemId: id("item.spare"), newItemNo: 1, oldItemNo: 2 },
    item_variant_history: { fromStampId: id("stamp"), toStampId: id("stamp.variant") },
    item_location_move: { source: "copy_form", toLocationId: id("location") },
    item_candidate: { itemId: id("item"), stampId: id("stamp.variant") },

    // ── Goals ──
    condition_preset: {},
    "condition_preset.unused": { sortOrder: 1 },
    condition_preset_entry: { presetId: id("condition_preset"), conditionId: id("stamp_condition"), rank: 0 },
    certificate_preset: {},
    "certificate_preset.unused": { sortOrder: 1 },
    collecting_goal: { presetId: id("condition_preset"), certPresetId: id("certificate_preset") },
    "collecting_goal.second": { sortOrder: 1 },
    collecting_goal_scope: { goalId: id("collecting_goal"), collectionAreaId: id("collection_area") },

    // ── Contacts, buying ──
    contact: {
      buyer: true,
      seller: true,
      exchangePartner: true,
      auctionHouse: true,
      email: `${mark}@example.com`,
      colnectUserId: `${mark}77`,
    },
    "contact.second": { buyer: true, seller: true, exchangePartner: true, auctionHouse: true },
    "contact.unused": { buyer: true },
    contact_facebook_profile: { url: `https://www.facebook.com/${mark}` },
    conversation_entry: { occurredAt: day("2026-06-01"), channel: "messenger", direction: "from_buyer", author: "collector" },
    conversation_attachment: { ...file, contentType: "image/jpeg", storageKey: `${id("collection")}/conversation.jpg`, fileName: `${mark}.jpg` },
    purchase: { purchaseNo: 1, contactId: id("contact"), platformId: id("platform"), purchasedAt: day("2026-04-01"), currency: "EUR", status: "arrived" },
    "purchase.second": { purchaseNo: 2, contactId: id("contact"), platformId: id("platform"), purchasedAt: day("2026-04-02"), currency: "EUR", status: "arrived" },
    "purchase.empty": { purchaseNo: 3, contactId: id("contact"), purchasedAt: day("2026-04-03"), currency: "EUR" },
    "purchase.completed": { purchaseNo: 4, contactId: id("contact"), purchasedAt: day("2026-04-04"), currency: "EUR", status: "completed" },
    "purchase.ordered": { purchaseNo: 5, contactId: id("contact"), purchasedAt: day("2026-04-05"), currency: "EUR", status: "ordered" },
    "purchase_lot.ordered": { purchaseId: id("purchase.ordered"), price: 5 },
    "purchase_lot.unused": { purchaseId: id("purchase.ordered"), price: 6 },
    purchase_lot: { purchaseId: id("purchase"), price: 10 },
    "purchase_lot.second": { purchaseId: id("purchase"), price: 5 },
    "purchase_lot.closed": { purchaseId: id("purchase.second"), price: 5, status: "closed" },
    purchase_expense: { price: 2 },
    packing_supply: {},
    "packing_supply.unused": {},
    purchase_supply_line: { quantity: 100, price: 10 },
    "purchase_supply_line.second": { quantity: 5, price: 1 },
    supply_own_use: { quantity: 1, usedAt: day("2026-05-02") },

    // ── Scans ──
    scanning_profile: { nominalDpi: 600 },
    "scanning_profile.second": { nominalDpi: 300 },
    scan_sheet: { ...sheet("scan_sheet"), side: "front", batchNo: 1 },
    "scan_sheet.back": { ...sheet("scan_sheet.back"), side: "back", batchNo: 1 },
    "scan_sheet.uncut": { ...sheet("scan_sheet.uncut"), side: "front", batchNo: 2 },
    scan_tile: tile(1, 0),
    "scan_tile.second": tile(2, 1),
    "scan_tile.identified": { ...tile(3, 2), itemId: id("item.to_sort"), state: "consumed" },
    "scan_tile.parked": { ...tile(4, 3), state: "parked" },
    "scan_tile.back": { batchNo: 1, position: 5, ...back(0), purchaseId: id("purchase") },
    "scan_tile.paired": { ...tile(6, 1), ...back(1) },
    picture_job: { kind: "photo", status: "done", input: { json: {} }, result: { json: { id: mark } }, uploadId: null },
    scan_upload: { ...upload(), status: "failed" },
    "scan_upload.open": { ...upload(), status: "uploading" },
    "scan_upload.arriving": { ...upload(), status: "uploading", storageBackend: "filesystem", upload_ref: "disk" },
    "scan_upload.received": { ...upload(), status: "uploading", receivedChunks: 1, receivedBytes: 1000 },
    "scan_upload.duplicate": { ...upload(), status: "duplicate" },
    ai_batch: { purpose: "catalogue", requestCount: 1, providerBatchId: mark },
    ai_batch_read: { kind: "suggest_batch", status: "waiting" },
    ai_catalogue_fill_run: { total: 1, status: "failed", error: text("stopped short") },
    ai_compare_run: { tileCount: 1, status: "running" },
    ai_photo_read: { status: "done", thumbnail: Buffer.from(mark) },
    ai_photo_read_candidate: { rank: 1, likelihood: "most_likely" },
    lot_check: { amount: 25, currency: "EUR", conditionId: id("stamp_condition"), purchaseId: null },
    lot_check_photo: { position: 1, photoId: id("photo.lot_check"), status: "done", message: null },
    lot_check_stamp: { position: 1, x: 0.1, y: 0.1, width: 0.2, height: 0.2, postmark: "none", sure: true, stampId: id("stamp") },
    lot_check_candidate: { stampId: id("stamp.variant"), position: 1 },
    ai_usage: { purpose: "suggest", inputTokens: 1, outputTokens: 1, costMicroUsd: 1 },

    // ── Selling ──
    platform: { platformCurrency: "EUR", platformModule: "colnect" },
    "platform.plain": { platformCurrency: "EUR" },
    "platform.unused": {},
    "platform.allegro": { platformCurrency: "PLN", platformModule: "allegro" },
    "platform.delcampe": { platformCurrency: "EUR", platformModule: "delcampe" },
    "platform.facebook": { platformCurrency: "PLN", platformModule: "facebook" },
    "platform.direct": { platformCurrency: "EUR", platformModule: "direct" },
    allegro_listing_profile: { platformId: id("platform.allegro") },
    delcampe_listing_profile: { platformId: id("platform.delcampe"), shippingModel: text("model") },
    offer: { ...offer(1, "platform.plain"), state: "active" },
    "offer.preparing": {
      ...offer(2, "platform.plain"),
      state: "preparing",
      collageRows: 2,
      collageColumns: 2,
      collageGapPercent: 2,
      collageBackground: "#000000",
      collageLabelPercent: 3,
    },
    "offer.sold": { ...offer(3, "platform.plain"), state: "sold" },
    "offer.post": { ...offer(4, "platform.facebook"), state: "active", facebookPostId: id("facebook_post"), facebookGroupId: id("facebook_group"), facebookLotNo: 1 },
    "offer.proposal": { ...offer(5, "platform.direct"), state: "preparing", proposalId: id("proposal"), proposalLotNo: 1 },
    "offer.allegro": { ...offer(6, "platform.allegro"), state: "preparing" },
    "offer.delcampe": { ...offer(7, "platform.delcampe"), state: "preparing" },
    "offer.colnect": {
      ...offer(8, "platform"),
      state: "ready",
      colnectMarketReadAt: day("2026-06-01"),
      colnectMarketRead: { json: marketRead() },
    },
    "offer.colnect2": { ...offer(10, "platform"), state: "ready" },
    "offer.lot": { ...offer(11, "platform.facebook"), state: "preparing", facebookGroupId: id("facebook_group") },
    "offer.lot2": lot(12, "facebook_post.second", 1, "preparing"),
    "offer.lot3": lot(13, "facebook_post.second", 2, "preparing"),
    "offer.lot4": { ...offer(21, "platform.facebook"), state: "preparing", facebookGroupId: id("facebook_group") },
    "offer.pending": lot(14, "facebook_post.pending", 1, "pending"),
    "offer.ready": lot(15, "facebook_post.ready", 1, "ready"),
    "offer.auction": {
      ...offer(16, "platform.plain"),
      state: "active",
      listingType: "auction",
      startingPrice: 1,
      biddingNoticeAt: day("2026-06-01"),
    },
    "offer.changed": { ...offer(17, "platform.plain"), state: "active", listingContentChangedAt: day("2026-06-01") },
    "offer.elsewhere": { ...offer(18, "platform.plain"), state: "active" },
    "offer.direct": { ...offer(19, "platform.direct"), state: "preparing" },
    "offer.choice": { ...offer(20, "platform.plain"), state: "active" },
    "offer.on_colnect": { ...offer(23, "platform"), state: "active", colnectSaleId: `${mark}-sale-code` },
    "offer.listed": { ...offer(22, "platform.delcampe"), state: "active" },
    "offer.sold2": { ...offer(9, "platform.plain"), state: "sold" },
    offer_set: { offerId: id("offer") },
    "offer_set.preparing": { offerId: id("offer.preparing") },
    "offer_set.sold": { offerId: id("offer.sold") },
    "offer_set.post": { offerId: id("offer.post") },
    "offer_set.proposal": { offerId: id("offer.proposal") },
    "offer_set.allegro": { offerId: id("offer.allegro") },
    "offer_set.delcampe": { offerId: id("offer.delcampe") },
    "offer_set.colnect": { offerId: id("offer.colnect") },
    "offer_set.sold2": { offerId: id("offer.sold2") },
    "offer_set.colnect2": { offerId: id("offer.colnect2") },
    "offer_set.lot": { offerId: id("offer.lot") },
    "offer_set.lot2": { offerId: id("offer.lot2") },
    "offer_set.lot3": { offerId: id("offer.lot3") },
    "offer_set.lot4": { offerId: id("offer.lot4") },
    "offer_set.pending": { offerId: id("offer.pending") },
    "offer_set.ready": { offerId: id("offer.ready") },
    "offer_set.auction": { offerId: id("offer.auction") },
    "offer_set.on_colnect": { offerId: id("offer.on_colnect") },
    "offer_set.listed": { offerId: id("offer.listed") },
    "offer_set.changed": { offerId: id("offer.changed") },
    "offer_set.direct": { offerId: id("offer.direct") },
    "offer_set.preparing2": { offerId: id("offer.preparing"), sortOrder: 1 },
    "offer_set.elsewhere": { offerId: id("offer.elsewhere") },
    "offer_set.elsewhere2": { offerId: id("offer.elsewhere"), sortOrder: 1 },
    "offer_set.choice": { offerId: id("offer.choice") },
    "offer_set.swap": { offerId: id("offer.choice"), sortOrder: 1 },
    offer_set_item: { offerSetId: id("offer_set"), itemId: id("item.listed") },
    "offer_set_item.preparing": { offerSetId: id("offer_set.preparing"), itemId: id("item.preparing") },
    "offer_set_item.sold": { offerSetId: id("offer_set.sold"), itemId: id("item.sold") },
    "offer_set_item.on_colnect": { offerSetId: id("offer_set.on_colnect"), itemId: id("item.on_colnect") },
    "offer_set_item.listed": { offerSetId: id("offer_set.listed"), itemId: id("item.on_delcampe") },
    "offer_set_item.post": { offerSetId: id("offer_set.post"), itemId: id("item.post") },
    "offer_set_item.proposal": { offerSetId: id("offer_set.proposal"), itemId: id("item.proposal") },
    "offer_set_item.allegro": { offerSetId: id("offer_set.allegro"), itemId: id("item.allegro") },
    "offer_set_item.delcampe": { offerSetId: id("offer_set.delcampe"), itemId: id("item.delcampe") },
    "offer_set_item.colnect": { offerSetId: id("offer_set.colnect"), itemId: id("item.colnect") },
    "offer_set_item.sold2": { offerSetId: id("offer_set.sold2"), itemId: id("item.sold2") },
    "offer_set_item.colnect2": { offerSetId: id("offer_set.colnect2"), itemId: id("item.colnect2") },
    "offer_set_item.lot": { offerSetId: id("offer_set.lot"), itemId: id("item.lot") },
    "offer_set_item.lot2": { offerSetId: id("offer_set.lot2"), itemId: id("item.lot2") },
    "offer_set_item.lot3": { offerSetId: id("offer_set.lot3"), itemId: id("item.lot3") },
    "offer_set_item.lot4": { offerSetId: id("offer_set.lot4"), itemId: id("item.lot4") },
    "offer_set_item.pending": { offerSetId: id("offer_set.pending"), itemId: id("item.pending") },
    "offer_set_item.ready": { offerSetId: id("offer_set.ready"), itemId: id("item.ready") },
    "offer_set_item.auction": { offerSetId: id("offer_set.auction"), itemId: id("item.auction") },
    "offer_set_item.changed": { offerSetId: id("offer_set.changed"), itemId: id("item.changed") },
    "offer_set_item.direct": { offerSetId: id("offer_set.direct"), itemId: id("item.direct") },
    "offer_set_item.preparing2": { offerSetId: id("offer_set.preparing2"), itemId: id("item.preparing2") },
    "offer_set_item.preparing3": { offerSetId: id("offer_set.preparing2"), itemId: id("item.preparing3"), sortOrder: 1 },
    "offer_set_item.elsewhere": { offerSetId: id("offer_set.elsewhere"), itemId: id("item.sold") },
    "offer_set_item.elsewhere2": { offerSetId: id("offer_set.elsewhere2"), itemId: id("item.elsewhere") },
    "offer_set_item.choice": { offerSetId: id("offer_set.choice"), itemId: id("item.sold3") },
    "offer_set_item.swap": { offerSetId: id("offer_set.swap"), itemId: id("item.swap") },
    offer_photo_entry: { offerId: id("offer.preparing"), photoId: id("photo.offer"), sortOrder: 0 },
    "offer_photo_entry.post": { offerId: id("offer.post"), photoId: id("photo.post"), sortOrder: 0 },
    "offer_photo_entry.proposal": { offerId: id("offer.proposal"), photoId: id("photo.lot"), sortOrder: 0 },
    offer_photo_attachment: { offerId: id("offer.preparing"), source: "copy_photo", itemId: id("item.preparing"), photoId: id("photo.listed"), sortOrder: 1 },
    offer_photo_attachment_tile: { source: "copy_photo", itemId: id("item.preparing"), photoId: id("photo.listed"), sortOrder: 0 },
    offer_photo_generation: { offerId: id("offer.preparing"), status: "done", plannedCount: 1, renderedCount: 1 },
    "offer_photo_generation.post": { offerId: id("offer.post"), status: "done", plannedCount: 1, renderedCount: 1 },
    "offer_photo_generation.proposal": { offerId: id("offer.proposal"), status: "done", plannedCount: 1, renderedCount: 1 },
    offer_posting: { offerId: id("offer.post"), endedAt: day("2026-05-05") },
    offer_listed_variant: { stampId: id("stamp"), variantStampId: id("stamp.variant"), offerId: id("offer.colnect") },
    offer_specification_share_token: { tokenHash: secret("specification"), offerId: id("offer.preparing") },
    pricing_strategy: { definition: { json: { v: 2, root: { type: "keep", id: "keep" }, final: [] } } },
    "pricing_strategy.second": { definition: { json: { v: 2, root: { type: "keep", id: "keep" }, final: [] } } },
    carrier: {},
    "carrier.unused": {},
    carrier_service: { cost: 3, currency: "EUR" },
    "carrier_service.unused": { carrierId: id("carrier"), cost: 4, currency: "EUR" },
    carrier_service_supply: { quantity: 1 },
    shipping_option: { platformId: id("platform.plain"), price: 5, currency: "EUR" },
    sale: { ...sale(1), buyerId: id("contact") },
    "sale.second": { ...sale(2), buyerId: id("contact") },
    "sale.colnect": { ...sale(3), platformId: id("platform"), buyerId: id("contact"), externalRef: `${mark}-order` },
    "sale.delcampe": { ...sale(4), platformId: id("platform.delcampe"), buyerId: id("contact"), externalRef: `${mark}-order` },
    "sale.sent": { ...sale(5), status: "sent" },
    sale_line: { saleId: id("sale"), offerId: id("offer.sold"), offerSetId: id("offer_set.sold"), price: 6 },
    "sale_line.second": { saleId: id("sale.second"), offerId: id("offer.sold2"), offerSetId: id("offer_set.sold2"), price: 6 },
    "sale_line.choice": { saleId: id("sale"), offerId: id("offer.choice"), offerSetId: id("offer_set.choice"), price: 6, setChoicePending: true },
    "sale_line.handed": { saleId: id("sale"), price: 2 },
    sale_line_item: { saleLineId: id("sale_line"), itemId: id("item.sold") },
    "sale_line_item.second": { saleLineId: id("sale_line.second"), itemId: id("item.sold2") },
    "sale_line_item.choice": { saleLineId: id("sale_line.choice"), itemId: id("item.sold3") },
    "sale_line_item.handed": { saleLineId: id("sale_line.handed"), itemId: id("item.handed") },
    sale_status_event: { status: "ordered" },
    sale_cancelled_line: { price: 1, position: 0 },
    sale_supply_line: { quantity: 1 },
    sale_packing_card: { cardNo: 1 },
    postage_stamp: { value: 5, currency: "EUR", onHand: 50 },
    "postage_stamp.unused": { value: 1, currency: "EUR", onHand: 50 },
    "postage_stamp.mark": { mark: `${mark}A`, value: 3, currency: "EUR", serviceId: id("carrier_service"), onHand: 50 },
    purchase_postage_line: { stampId: id("postage_stamp"), quantity: 20, price: 80 },
    "purchase_postage_line.second": { stampId: id("postage_stamp.mark"), quantity: 5, price: 10 },
    postage_stamp_batch: { stampId: id("postage_stamp"), lineId: id("purchase_postage_line"), quantity: 20 },
    "postage_stamp_batch.second": { stampId: id("postage_stamp.mark"), lineId: id("purchase_postage_line.second"), quantity: 5 },
    sale_franking: { saleId: id("sale"), kind: "stock", currency: "EUR", due: 5 },
    sale_franking_line: { saleId: id("sale"), stampId: id("postage_stamp"), quantity: 1, value: 5 },
    sale_franking_take: { saleId: id("sale"), stampId: id("postage_stamp"), batchId: id("postage_stamp_batch"), quantity: 1 },
    sale_supply_use: { quantity: 1, batchId: id("purchase_supply_line"), lineId: id("sale_supply_line") },
    sale_attachment: { ...file, contentType: "image/jpeg", storageKey: `${id("collection")}/sale.jpg`, fileName: `${mark}.jpg` },
    // Sealed too, so that the seller's own reads can show the address (#3678).
    sale_share_token: { tokenHash: secret("sale"), tokenSealed: sealShareToken(`stmps_${mark}`) },
    buyer_invitation_template: { language: "en" },
    envelope_settings: { senderAddress: mark },
    envelope_type_settings: { widthMm: 229, heightMm: 162, textSize: "large" },
    platform_proposal_message: { platformId: id("platform.plain"), language: "en" },
    platform_category_lesson: { platformId: id("platform.allegro") },
    "platform_category_lesson.delcampe": { platformId: id("platform.delcampe") },
    lot_builder_preset: {},
    collage_template: { rows: 2, columns: 2, gapPercent: 2 },
    "collage_template.unused": { rows: 1, columns: 2, gapPercent: 2 },

    // ── Facebook, proposals ──
    facebook_group: { platformId: id("platform.facebook"), url: `https://www.facebook.com/groups/${mark}` },
    "facebook_group.unused": { platformId: id("platform.facebook"), url: `https://www.facebook.com/groups/${mark}2` },
    facebook_defaults: { platformId: id("platform.facebook") },
    facebook_post: { groupId: id("facebook_group"), postNo: 1 },
    "facebook_post.second": { groupId: id("facebook_group"), postNo: 2 },
    "facebook_post.pending": { groupId: id("facebook_group"), postNo: 3 },
    "facebook_post.ready": { groupId: id("facebook_group"), postNo: 4 },
    facebook_post_preview_token: { postId: id("facebook_post"), tokenHash: secret("post") },
    facebook_lot_photo: { offerId: id("offer.post"), status: "done", photoId: id("photo.post") },
    proposal: { proposalNo: 1, contactId: id("contact") },
    "proposal.second": { proposalNo: 2, contactId: id("contact") },
    proposal_share_token: { proposalId: id("proposal"), tokenHash: secret("proposal") },

    // ── The marketplaces ──
    allegro_order: { orderId: `${mark}o1`, status: "READY_FOR_PROCESSING", paymentStatus: "PAID" },
    allegro_order_line: { lineItemId: `${mark}li1`, platformOfferId: `${mark}po1`, quantity: 1, unitPrice: 5, currency: "PLN" },
    allegro_listing: { platformOfferId: `${mark}po1`, status: "ACTIVE", offerId: id("offer.allegro") },
    delcampe_listing: { status: "open", offerId: id("offer.delcampe") },
    colnect_catalog_mapping: { colnectAbbrev: `${mark}Mi` },
    colnect_condition_mapping: { colnectValue: `${mark}mnh` },
    colnect_list_mapping: { lt: 2, source: "items_in_collection", sourceOfTruth: "local", enabled: true },
    colnect_list_decision: { colnectId: "910001", kind: "only-local" },
    colnect_list_done_mark: { colnectId: "910001", kind: "only-local" },
    colnect_list_snapshot_row: { colnectId: "910002" },

    // ── Trades ──
    trade: { tradeNo: 1, partnerId: id("contact"), currency: "EUR", status: "preparing" },
    "trade.second": { tradeNo: 2, partnerId: id("contact"), currency: "EUR", status: "preparing" },
    "trade.shared": { tradeNo: 4, partnerId: id("contact"), currency: "EUR", status: "shared" },
    "trade.agreed": { tradeNo: 3, partnerId: id("contact"), currency: "EUR", status: "agreed", agreedAt: day("2026-06-03") },
    trade_section: { tradeId: id("trade") },
    "trade_section.second": { tradeId: id("trade") },
    "trade_section.shared": { tradeId: id("trade.shared") },
    "trade_section.agreed": { tradeId: id("trade.agreed") },
    trade_line: { tradeId: id("trade"), sectionId: id("trade_section"), side: "give", itemId: id("item.trade"), proposedItemId: id("item.trade2"), proposedAt: day("2026-06-02") },
    "trade_line.agreed": { tradeId: id("trade.agreed"), sectionId: id("trade_section.agreed"), side: "give", itemId: id("item.agreed") },
    "trade_line.receive": {
      tradeId: id("trade"),
      sectionId: id("trade_section"),
      side: "receive",
      stampId: id("stamp.loose"),
      conditionId: id("stamp_condition"),
    },
    "trade_line.shared": { tradeId: id("trade.shared"), sectionId: id("trade_section.shared"), side: "give", itemId: id("item.shared") },
    trade_line_valuation: { lineId: id("trade_line"), kind: "own", targetCurrency: "EUR" },
    trade_fx_rate: { fromCurrency: "EUR", toCurrency: "PLN", rate: 4.25, fetchedAt: new Date() },
    trade_feedback: { tradeId: id("trade"), note: text("remark") },
    trade_colnect_list: { side: "give", url: `https://colnect.com/en/collectors/collector/${mark}` },
    "trade_colnect_list.second": { side: "give", url: `https://colnect.com/en/collectors/collector/${mark}2`, position: 1 },
    trade_copy_block: { itemId: id("item.spare") },
    trade_share_token: { tokenHash: secret("trade") },
    "trade_share_token.shared": { tradeId: id("trade.shared"), tokenHash: secret("trade.shared") },

    // ── Auctions ──
    auction_sale: { sellerId: id("contact"), platformId: id("platform.plain"), currency: "EUR" },
    "auction_sale.second": { sellerId: id("contact"), platformId: id("platform.plain"), currency: "EUR" },
    "auction_sale.empty": { sellerId: id("contact"), platformId: id("platform.plain"), currency: "EUR" },
    "auction_sale.finished": { sellerId: id("contact"), platformId: id("platform.plain"), currency: "EUR" },
    auction_lot: { auctionLotNo: 1, endsAt: day("2027-01-10"), url: `https://auctions.example.com/${mark}/1` },
    "auction_lot.second": { auctionLotNo: 2, auctionSaleId: id("auction_sale.second"), endsAt: day("2027-01-11") },
    "auction_lot.won": {
      auctionLotNo: 3,
      auctionSaleId: id("auction_sale.finished"),
      endsAt: day("2026-01-11"),
      status: "closed",
      finalPrice: 5,
      myBid: 6,
    },
    auction_lot_line: { auctionLotId: id("auction_lot"), conditionId: id("stamp_condition") },
    "auction_lot_line.won": { auctionLotId: id("auction_lot.won"), conditionId: id("stamp_condition") },

    // ── Albums ──
    album: { collectionAreaId: id("collection_area"), language: "en", ...page() },
    album_template: page(),
    "album.goal": { collectionAreaId: id("collection_area"), language: "de", goalId: id("collecting_goal"), ...page() },
    album_chapter: { albumId: id("album") },
    "album_chapter.second": { albumId: id("album"), sortOrder: 1 },
    album_chapter_area: { chapterId: id("album_chapter"), collectionAreaId: id("collection_area") },
    "album_chapter_area.second": { chapterId: id("album_chapter.second"), collectionAreaId: id("collection_area.child") },
    album_entry: { albumId: id("album"), checklistId: id("checklist") },
    "album_entry.second": { albumId: id("album"), checklistId: id("checklist.second"), sortOrder: 1 },
    album_free_page: { albumId: id("album"), anchorAlbumEntryId: id("album_entry") },
    "album_free_page.second": { albumId: id("album"), anchorAlbumEntryId: id("album_entry"), sortOrder: 1 },
    album_free_page_element: { kind: "text", xMm: 10, yMm: 10, widthMm: 50 },
    "album_free_page_element.picture": { kind: "picture", pictureId: id("album_picture"), xMm: 10, yMm: 10, widthMm: 50, sortOrder: 1 },
    album_printed_page_stamp: { sortOrder: 0 },
    album_printed_page: { range: "1-1", snapshot: { json: printedSheet() } },
    album_text_block: { albumId: id("album"), anchorAlbumEntryId: id("album_entry") },
    "album_text_block.second": { albumId: id("album"), anchorAlbumEntryId: id("album_entry"), sortOrder: 1 },
    album_ornament: { storageBackend: "filesystem", storageKey: `${id("collection")}/ornament.svg`, sizeBytes: 10, drawing: { json: { width: 10, height: 10, paths: [] } } },
    album_picture: albumPicture("album-picture"),
    "album_picture.second": albumPicture("album-picture-2"),
    "album_picture.unused": albumPicture("album-picture-3"),
    hawid_strip: { heightMm: 31, stockLengthMm: 210 },
    "hawid_strip.second": { heightMm: 41, stockLengthMm: 210, sortOrder: 2 },
    ref_card_template: { cardWidthMm: 60, cardHeightMm: 30, fontSizeMm: 5, paddingTopMm: 2 },

    // ── Pictures ──
    photo: { ...picture("photo"), itemId: id("item"), role: "front" },
    "photo.back": { ...picture("photo.back"), itemId: id("item"), role: "back", sortOrder: 1 },
    "photo.stamp": { ...picture("photo.stamp"), stampId: id("stamp") },
    "photo.listed": { ...picture("photo.listed"), itemId: id("item.preparing"), role: "front" },
    "photo.preparing2": { ...picture("photo.preparing2"), itemId: id("item.preparing2"), role: "front" },
    "photo.offer": { ...picture("photo.offer"), offerId: id("offer.preparing"), kind: "generated" },
    "photo.post": { ...picture("photo.post"), offerId: id("offer.post"), kind: "generated" },
    "photo.lot": { ...picture("photo.lot"), offerId: id("offer.proposal"), kind: "generated" },
    "photo.tile": { ...picture("photo.tile"), tileId: id("scan_tile"), role: "front" },
    "photo.paired": { ...picture("photo.paired"), tileId: id("scan_tile.paired"), role: "back" },
    "photo.purchase": { ...picture("photo.purchase"), purchaseId: id("purchase") },
    "photo.lot_check": { ...picture("photo.lot_check"), lotCheckId: id("lot_check") },
    "photo.trade": { ...picture("photo.trade"), itemId: id("item.trade"), role: "front" },
    "photo.sold": { ...picture("photo.sold"), itemId: id("item.sold"), role: "front" },
    "photo.proposal": { ...picture("photo.proposal"), itemId: id("item.proposal"), role: "front" },
    photo_cover: { photo_id: id("photo"), shape: "rect", style: "pixelate", strength: 3, x: 0.1, y: 0.1, width: 0.2, height: 0.2 },

    photo_upload: picture("photo_upload"),
    "photo_upload.arriving": {
      ...picture("photo_upload.arriving"),
      storageKey: `staging/${id("photo_upload.arriving")}`,
      sizeBytes: 1000,
      upload_ref: "disk",
      part_bytes: 1000,
    },

    // ── Mail ──
    mail_attempt: { at: day("2026-12-24"), type: "auction-reminder", outcome: "sent", reason: null, anotherAttempt: null, usedToday: 1 },

    // ── The shell, connected apps ──
    list_preset: { list: "stamps", view: { json: {} }, refs: { json: [] }, labels: { json: {} } },
    sidebar_pin: { kind: "sale", target: id("sale"), href: `/c/${mark}-slug/sales/${id("sale")}`, position: 0 },
    "sidebar_pin.second": { kind: "issue", target: id("issue"), href: `/c/${mark}-slug/issues/${id("issue")}`, position: 1 },
    share_link: { kind: "sale", subjectId: id("sale"), tokenHash: secret("sale") },
    feedback_report: { source: "app", kind: "problem", userId: world.userId, collectionId: id("collection") },
    feedback_comment: { author: "reporter", message: text("comment") },
    feedback_attachment: { ...file, contentType: "image/png", storageKey: `feedback/${id("feedback_attachment")}/original.png`, fileName: `${mark}.png` },
    assistant_token: { tokenHash: secret("token"), scope: "read_write", kind: "agent" },
    assistant_registration_code: { codeHash: secret("registration"), expiresAt: day("2099-01-01") },
    agent_file_link: {
      keyHash: secret("file"),
      purpose: "catalogue_export",
      spec: JSON.stringify({
        scope: { kind: "area", areaIds: [id("collection_area")] },
        yearFrom: null,
        yearTo: null,
        kinds: ["stamps"],
        editionId: null,
        includeSpecialised: true,
        format: "jsonl",
      }),
      expiresAt: day("2099-01-01"),
    },
    "agent_file_link.upload": {
      keyHash: secret("upload"),
      purpose: "import_upload",
      spec: JSON.stringify({ importId: id("agent_import.empty"), kind: "stamp_names" }),
      expiresAt: day("2099-01-01"),
    },
    agent_import: { kind: "stamp_names", status: "uploaded", rowCount: 1, uploadedAt: new Date() },
    "agent_import.checked": { kind: "stamp_names", status: "previewed", uploadedAt: new Date(), previewedAt: new Date() },
    "agent_import.applied": { kind: "stamp_names", status: "applied", uploadedAt: new Date(), appliedAt: new Date() },
    "agent_import.empty": { kind: "stamp_names", status: "awaiting_upload" },
    agent_import_row: { importId: id("agent_import"), line: 1, raw: JSON.stringify({ stampId: id("stamp"), name: text("name") }) },
    oauth_grant: {
      userId: world.userId,
      clientId: "isolation-client",
      collectionId: id("collection"),
      scope: "read_write",
      accessTokenHash: secret("oauth"),
      refreshTokenHash: secret("refresh"),
      accessTokenExpiresAt: day("2099-01-01"),
    },
    oauth_authorization_code: {
      codeHash: secret("code"),
      userId: world.userId,
      clientId: "isolation-client",
      collectionId: id("collection"),
      scope: "read_write",
      redirectUri: "https://example.com/callback",
      expiresAt: day("2099-01-01"),
    },
  };

  /** A card with nothing on it but the album's name: what a stored sheet must at least carry. */
  function printedSheet() {
    return {
      version: 1,
      albumName: text("album"),
      language: "en",
      preset: { ...page(), printTitle: true },
      frameOrnament: null,
      range: "1-1",
      chapterKey: "1950",
      page: { kind: "live", chapterKey: "1950", title: null, chapter: null, headings: [], boxes: [], blocks: [], footer: null },
      footer: null,
    };
  }
  function albumPicture(name: string): Row {
    return { ...file, storageKey: `${id("collection")}/${name}.jpg`, contentType: "image/jpeg", widthPx: 60, heightPx: 40 };
  }
  function sheet(name: string): Row {
    return {
      storageKey: `${id("collection")}/sheets/${id(name)}`,
      mime: "image/jpeg",
      width: 600,
      height: 400,
      viewWidth: 600,
      viewHeight: 400,
      sizeBytes: 1000,
      purchaseId: id("purchase"),
    };
  }
  function back(column: number): Row {
    return { backSheetId: id("scan_sheet.back"), backX: 10 + column * 150, backY: 10, backW: 100, backH: 100 };
  }
  function tile(position: number, column: number): Row {
    return {
      batchNo: 1,
      position,
      frontSheetId: id("scan_sheet"),
      frontX: 10 + column * 150,
      frontY: 10,
      frontW: 100,
      frontH: 100,
      purchaseId: id("purchase"),
    };
  }
  function offer(offerNo: number, platform: string): Row {
    return { offerNo, platformId: id(platform), price: 6, currency: "EUR", name: text(`offer ${offerNo}`), description: text("description") };
  }
  function lot(offerNo: number, post: string, lotNo: number, state: string): Row {
    return {
      ...offer(offerNo, "platform.facebook"),
      state,
      facebookPostId: id(post),
      facebookGroupId: id("facebook_group"),
      facebookLotNo: lotNo,
    };
  }
  function forSale(itemNo: number, stamp: string): Row {
    return { stampId: id(stamp), itemNo, conditionId: id("stamp_condition"), inCollection: false, forSale: true };
  }
  function upload(): Row {
    return { purchaseId: id("purchase"), side: "front", mime: "image/jpeg", totalBytes: 1000, chunkBytes: 1000 };
  }
  function marketRead() {
    const sale = { saleCode: "typed", grade: null, gradeLabel: null, amount: "5", currency: "EUR", originalPrice: null, seller: "typed", note: null };
    return { v: 1, currency: "EUR", items: [{ colnectId: "910001", lots: 1, unreadable: 0, truncated: false, offers: [sale] }] };
  }
  function sale(saleNo: number): Row {
    return { saleNo, platformId: id("platform.plain"), soldAt: day("2026-06-02"), currency: "EUR", note: text("note") };
  }
  function page(): Row {
    const face = "liberation-sans";
    return {
      pageWidthMm: 210,
      pageHeightMm: 297,
      marginTopMm: 10,
      marginRightMm: 10,
      marginBottomMm: 10,
      marginLeftMm: 10,
      blockGapMm: 5,
      borderWidthMm: 0,
      borderInsetMm: 0,
      boxGapXMm: 5,
      boxGapYMm: 5,
      headingSpaceAboveMm: 5,
      headingSpaceBelowMm: 3,
      verticalClearanceMm: 2,
      horizontalMarginMm: 2,
      titleFace: face,
      titleSizePt: 14,
      chapterFace: face,
      chapterSizePt: 12,
      headingFace: face,
      headingSizePt: 10,
      labelFace: face,
      labelSizePt: 7,
      footerFace: face,
      footerSizePt: 7,
      boxBorderWidthMm: 0.2,
      chapterSpaceAboveMm: 5,
      chapterSpaceBelowMm: 3,
      footerOffsetMm: 5,
    };
  }
}

interface Column {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  readonly parent: string | null;
}

/** The tables, their columns and what each column points at, read from the database itself. */
async function readTables(client: Client): Promise<Map<string, Column[]>> {
  const { rows } = await client.query(`
    select c.relname as tbl, a.attname as name, format_type(a.atttypid, null) as type,
           a.attnotnull and d.oid is null as required,
           (select f.confrelid::regclass::text from pg_constraint f
             where f.contype = 'f' and f.conrelid = c.oid and f.conkey = array[a.attnum] limit 1) as parent
    from pg_class c
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid = c.oid and d.adnum = a.attnum
    where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace
    order by c.relname, a.attnum`);
  const tables = new Map<string, Column[]>();
  for (const row of rows) {
    const columns = tables.get(row.tbl) ?? [];
    columns.push({ name: row.name, type: row.type, required: row.required, parent: row.parent?.replaceAll('"', "") ?? null });
    tables.set(row.tbl, columns);
  }
  return tables;
}

/** A value for a column nobody gave one: the row it must point at, or a text with the world's mark. */
function filler(world: World, column: Column, rowName: string): Cell {
  const { name, type, parent } = column;
  if (parent === "user") return world.userId;
  if (parent) return world.id(parent);
  if (name === "collectionId") return world.id("collection");
  if (name === "id") return world.id(rowName);
  if (name === "language") return "de";
  if (/currency$/i.test(name)) return "EUR";
  if (type.startsWith("timestamp") || type === "date") return day("2026-06-01");
  if (type === "boolean") return false;
  if (type === "jsonb") return { json: {} };
  if (/int|numeric|double/.test(type)) return 1;
  return `${world.mark} ${rowName.replace(".", " ")} ${name}`;
}

/** Texts that are not required but that a screen or an answer shows: filled, so that they can leak. */
const SHOWN = /^(name|title|description|notes?|summary|label|text|searchName|privateNote|titleName|abbreviation)$/;

/** Fill a collection: the rows above, and one for every other table that belongs to a collection. */
/** The people the worlds belong to, and the application they have connected: the installation's rows. */
export async function addPeople(client: Client, userIds: readonly string[]): Promise<void> {
  await client.query(`insert into "oauth_client" (id, name, "redirectUris") values ('isolation-client', 'Isolation client', '{https://example.com/callback}')`);
  for (const userId of userIds) {
    await client.query(
      `insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ($1, $1, $2, true, now(), now())`,
      [userId, `${userId}@example.com`]
    );
  }
}

export async function fillWorld(client: Client, world: World): Promise<void> {
  const tables = await readTables(client);
  const rows = rowsOf(world);
  const named = new Set(Object.keys(rows).map((name) => name.split(".")[0]));
  for (const table of tables.keys()) {
    if (!named.has(table) && !(table in INSTALLATION_TABLES)) rows[table] = {};
  }
  await client.query("begin");
  // The rows point at each other both ways round; they are complete when the last one is in, and
  // `checkReferences` says so afterwards.
  await client.query("set local session_replication_role = replica");
  const problems: string[] = [];
  for (const [rowName, given] of Object.entries(rows)) {
    const table = rowName.split(".")[0];
    const columns = tables.get(table);
    if (!columns) throw new Error(`The isolation world names a table that does not exist: ${table}`);
    const unknown = Object.keys(given).filter((name) => !columns.some((column) => column.name === name));
    if (unknown.length > 0) problems.push(`${rowName} names columns that do not exist: ${unknown.join(", ")}`);
    const cells: [string, Cell][] = [];
    for (const column of columns) {
      if (column.name in given) cells.push([column.name, given[column.name]]);
      else if (column.required || (SHOWN.test(column.name) && column.type === "text" && table !== "purchase")) {
        const value = filler(world, column, rowName);
        cells.push([column.name, column.name === "searchName" ? String(value).toLowerCase() : value]);
      }
    }
    const values = cells.map(([, value]) =>
      value !== null && typeof value === "object" && "json" in value ? JSON.stringify(value.json) : value
    );
    await client.query("savepoint filled");
    try {
      await client.query(
        `insert into public."${table}" (${cells.map(([name]) => `"${name}"`).join(", ")}) values (${cells.map((_, i) => `$${i + 1}`).join(", ")})`,
        values
      );
    } catch (error) {
      problems.push(`${rowName}: ${(error as Error).message}`);
      await client.query("rollback to savepoint filled");
    }
  }
  if (problems.length > 0) throw new Error(`The isolation world cannot be written:\n${problems.join("\n")}`);
  // No trigger ran above. The ones that write a row's collection beside it run now, over every row.
  await client.query("set local session_replication_role = origin");
  const { rows: written } = await client.query<{ child: string }>(
    `select tgrelid::regclass::text as child from pg_trigger where not tgisinternal and tgfoid::regproc::text ~ '_row_collection"?$'`
  );
  for (const { child } of written) await client.query(`update ${child} set "collectionId" = null`);
  await client.query("commit");
  await checkReferences(client);
}

/** Every reference of every row names a row that is there. */
async function checkReferences(client: Client): Promise<void> {
  const { rows } = await client.query(`
    select f.conrelid::regclass::text as child, f.confrelid::regclass::text as parent,
           (select attname from pg_attribute where attrelid = f.conrelid and attnum = f.conkey[1]) as col,
           (select attname from pg_attribute where attrelid = f.confrelid and attnum = f.confkey[1]) as key
    from pg_constraint f where f.contype = 'f' and f.connamespace = 'public'::regnamespace and array_length(f.conkey, 1) = 1`);
  const query = rows
    .map(
      (f) =>
        `select '${f.child.replaceAll('"', "")}.${f.col}' as ref, c."${f.col}" as value from ${f.child} c where c."${f.col}" is not null and not exists (select 1 from ${f.parent} p where p."${f.key}" = c."${f.col}")`
    )
    .join(" union all ");
  const broken = await client.query(query);
  if (broken.rows.length > 0) {
    throw new Error(`The isolation world has references to nothing: ${broken.rows.map((r) => `${r.ref}=${r.value}`).join(", ")}`);
  }
}

/** The bytes behind the world's files, in the filesystem storage under `dataDir`. A picture carries
 *  the world's mark in its comment, so a file served across accounts is recognised as one. */
export async function writeWorldFiles(world: World, dataDir: string): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  const jpeg = async (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 60 } } })
      .withExif({ IFD0: { ImageDescription: world.mark } })
      .jpeg()
      .toBuffer();
  const small = await jpeg(60, 40);
  // A card as a scanner sees one: a light stamp on a dark page, so that a stamp can be found on it.
  const stamp = await sharp({ create: { width: 100, height: 100, channels: 3, background: { r: 230, g: 220, b: 200 } } }).png().toBuffer();
  const large = await sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 10, g: 10, b: 10 } } })
    .composite([{ input: stamp, left: 10, top: 10 }])
    .withExif({ IFD0: { ImageDescription: world.mark } })
    .jpeg()
    .toBuffer();
  // A card scan on its way, nothing of it here yet (#3579).
  files.set(`staging/${world.id("scan_upload.arriving")}/full.jpg.arriving/file`, Buffer.alloc(0));
  for (const [name, row] of Object.entries(rowsOf(world))) {
    if (typeof row.storageKey !== "string") continue;
    const table = name.split(".")[0];
    if (name === "photo_upload.arriving") {
      // Sent whole, and not yet said to be (#3579).
      files.set(`${row.storageKey}/full.jpg.arriving/file`, Buffer.concat([small], 1000));
      files.set(`${row.storageKey}/full.jpg.arriving/1-1000`, Buffer.alloc(0));
    } else if (table === "photo" || table === "photo_upload") {
      files.set(`${row.storageKey}/full.jpg`, small);
      files.set(`${row.storageKey}/thumb.jpg`, small);
    } else if (table === "scan_sheet") {
      files.set(`${row.storageKey}/original.jpg`, large);
      files.set(`${row.storageKey}/view.jpg`, large);
    } else files.set(row.storageKey, small);
  }
  for (const [key, bytes] of files) {
    const target = path.join(dataDir, "photos", key);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  return files;
}
