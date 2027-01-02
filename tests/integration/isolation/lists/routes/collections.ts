// The routes under `/api/collections/[collectionId]` (#3461), which the app's own screens and the
// browser extension read and write through.
import { colnectList, form, picture, TYPED } from "../build";
import type { Ask, RouteCall, RouteList } from "../types";

const NO_KEY = "needs a key of an AI service, and the collection has none";

type Query = NonNullable<RouteCall["query"]>;

/** Every filter the lists of copies take that names something, by the id of it. */
const copyFilters: Query = ({ id }) => ({
  areaIds: id("collection_area"),
  catalogVendorId: id("catalog_vendor"),
  catalogNumber: "10",
  conditionIds: id("stamp_condition"),
  locationId: id("location"),
});

const stampFilters: Query = ({ id }) => ({
  areaIds: id("collection_area"),
  catalogVendorId: id("catalog_vendor"),
  catalogNumber: "10",
  issueId: id("issue"),
  displayConditionId: id("stamp_condition"),
  displayFormatId: id("stamp_format"),
});

const issueFilters: Query = ({ id }) => ({
  areaIds: id("collection_area"),
  catalogVendorId: id("catalog_vendor"),
  catalogNumber: "10",
  displayConditionId: id("stamp_condition"),
  displayFormatId: id("stamp_format"),
});

const pickerFilters: Query = ({ id }) => ({
  areaId: id("collection_area"),
  catalogVendorId: id("catalog_vendor"),
  conditionIds: id("stamp_condition"),
});

const lotFilters: Query = ({ id }) => ({ platformId: id("platform.plain"), sellerId: id("contact"), saleId: id("auction_sale") });

const offerFilters: Query = ({ id }) => ({ platformId: id("platform.plain"), state: "active" });

const uploadBody = () => ({ mime: "image/jpeg", side: "front", totalBytes: 1000 });
const slip = () => form({ file: picture() });

const calls: Record<string, RouteCall> = {
  "GET action-items": {},
  "GET storage": {},
  "POST album-ornaments": {
    body: () => form({ file: new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0L10 0L10 10Z"/></svg>'], "typed.svg", { type: "image/svg+xml" }) }),
  },
  "GET album-pictures/[pictureId]": { params: ({ id }) => ({ pictureId: id("album_picture") }) },
  "POST album-pictures": { body: slip },
  "GET albums/[albumId]/pdf": { params: ({ id }) => ({ albumId: id("album") }) },
  "GET allegro/link-candidates": { query: ({ of }) => ({ orderId: of("allegro_order", (mark) => `${mark}o1`) }) },
  "GET allegro/sale-prefill": { query: ({ of }) => ({ orderId: of("allegro_order", (mark) => `${mark}o1`) }) },
  "GET allegro/worklist": {},
  "POST auctions/capture": {
    body: () => ({
      module: "allegro",
      platformOfferId: "70001",
      url: "https://allegro.pl/oferta/typed-70001",
      title: TYPED,
      sellerName: TYPED,
      saleName: TYPED,
      endsAt: "2027-02-01T10:00:00.000Z",
      currentBid: "5",
    }),
  },
  "GET auctions/lots/[lotId]/lines": { params: ({ id }) => ({ lotId: id("auction_lot") }) },
  "POST auctions/lots/[lotId]/read/lines": {
    params: ({ id }) => ({ lotId: id("auction_lot") }),
    body: ({ id }) => ({ lines: [{ stampId: id("stamp"), conditionIds: [id("stamp_condition")], quantity: 1 }] }),
  },
  "POST auctions/lots/[lotId]/read": {
    params: ({ id }) => ({ lotId: id("auction_lot") }),
    body: () => ({ description: TYPED, photoUrls: [] }),
    refusesOwn: NO_KEY,
  },
  "GET auctions/lots/[lotId]/recommendation": { params: ({ id }) => ({ lotId: id("auction_lot") }) },
  "GET auctions/lots/at-risk-lines": {},
  "GET auctions/lots/by-listing": { query: ({ of }) => ({ platformOfferId: of("auction_lot", (mark) => `${mark}-listing`) }) },
  "GET auctions/lots/counts": { query: lotFilters },
  "GET auctions/lots/exposure": { query: lotFilters },
  "GET auctions/lots": { query: lotFilters },
  "GET auctions/parties": {},
  "GET auctions/sales/[saleId]": { params: ({ id }) => ({ saleId: id("auction_sale") }) },
  "GET auctions/sales/open": { query: ({ id }) => ({ sellerId: id("contact"), platformId: id("platform.plain") }) },
  "GET auctions/sales": {},
  "POST colnect/confirm": {
    body: ({ id }) => ({
      colnectId: "910050",
      stampId: id("stamp.loose"),
      backfill: true,
      catalogRefs: [{ catalog: "Mi", number: "12" }],
    }),
  },
  "POST colnect/list-import": { body: () => form({ file: colnectList(), commit: "1", lt: "2" }) },
  "POST colnect/match": {
    body: () => ({ items: [{ colnectId: "910001", catalogRefs: [{ catalog: "Mi", number: "10" }] }], dryRun: false }),
  },
  "POST colnect/overwrite-attributes": { body: ({ id }) => ({ stampId: id("stamp"), attributes: { color: "Red" } }) },
  "POST colnect/overwrite-date": { body: ({ id }) => ({ stampId: id("stamp"), issuedOn: "1950-05-01" }) },
  "POST colnect/overwrite-number": {
    body: ({ id }) => ({ stampId: id("stamp"), catalogVendorId: id("catalog_vendor"), number: "99" }),
  },
  "POST colnect/report/done": { body: () => ({ lt: 2, marks: [{ colnectId: "910002", kind: "only-colnect" }] }) },
  "GET colnect/report": { query: () => ({ lt: "2" }) },
  "GET composable-copies": {
    query: (ask) => ({
      ...pickerFilters(ask),
      notOfferedOn: ask.id("platform"),
      exceptPost: ask.id("facebook_post"),
      exceptProposal: ask.id("proposal"),
    }),
  },
  "GET contacts/[contactId]": { params: ({ id }) => ({ contactId: id("contact") }) },
  "GET contacts": {},
  "GET contacts/search": { query: () => ({ q: "contact" }) },
  "GET conversation-attachments/[attachmentId]": { params: ({ id }) => ({ attachmentId: id("conversation_attachment") }) },
  "POST conversation-entries/[entryId]/attachments": {
    params: ({ id }) => ({ entryId: id("conversation_entry") }),
    body: slip,
  },
  "GET conversation-entries": { query: ({ id }) => ({ contactId: id("contact"), saleId: id("sale") }) },
  "GET dashboard/[section]": { params: () => ({ section: "sales" }) },
  "GET delcampe/worklist": {},
  "GET facebook-posts/[postId]/candidates": { params: ({ id }) => ({ postId: id("facebook_post.second") }) },
  "GET facebook-posts/[postId]/catalogue-fill": { params: ({ id }) => ({ postId: id("facebook_post.second") }) },
  "GET facebook-posts/[postId]/lot-photos": {
    params: ({ id }) => ({ postId: id("facebook_post") }),
    query: ({ id }) => ({ lots: id("offer.post") }),
  },
  "GET facebook-posts/[postId]/lots/[offerId]": {
    params: ({ id }) => ({ postId: id("facebook_post"), offerId: id("offer.post") }),
  },
  "GET facebook-posts/[postId]/photos/zip": { params: ({ id }) => ({ postId: id("facebook_post") }) },
  "GET facebook-posts/[postId]/prepare": { params: ({ id }) => ({ postId: id("facebook_post.second") }) },
  "GET facebook-posts/[postId]/preview-link": { params: ({ id }) => ({ postId: id("facebook_post") }) },
  "GET facebook-posts/[postId]": { params: ({ id }) => ({ postId: id("facebook_post") }) },
  "GET facebook-posts": { query: ({ id }) => ({ group: id("facebook_group") }) },
  "GET issues/[issueId]/members": {
    params: ({ id }) => ({ issueId: id("issue") }),
    query: ({ id }) => ({ displayConditionId: id("stamp_condition"), displayFormatId: id("stamp_format") }),
  },
  "GET issues/areas": { query: issueFilters },
  "GET issues/catalog-prefixes": {},
  "GET issues/name-check": { query: ({ id, of }) => ({ areaId: id("collection_area"), name: of("issue", (mark) => `${mark} issue`) }) },
  "GET issues": { query: issueFilters },
  "GET issues/search": { query: ({ id }) => ({ q: "issue", areaIds: id("collection_area") }) },
  "GET issues/years": { query: issueFilters },
  "POST items/[itemId]/certificate-read": {
    params: ({ id }) => ({ itemId: id("item") }),
    body: slip,
    refusesOwn: NO_KEY,
  },
  "GET items/[itemId]/photo-covers": { params: ({ id }) => ({ itemId: id("item") }) },
  "GET items/[itemId]/photo-scales": { params: ({ id }) => ({ itemId: id("item") }) },
  "GET items/[itemId]/variant-history": { params: ({ id }) => ({ itemId: id("item") }) },
  "GET items/areas": { query: copyFilters },
  "GET items/count": { query: copyFilters },
  "GET items/groups": { query: copyFilters },
  "GET items/holding-counts": { query: copyFilters },
  "GET items/issue-groups/completeness": { query: ({ id }) => ({ issueIds: id("issue") }) },
  "GET items/issue-groups": { query: copyFilters },
  "GET items/location-groups": { query: copyFilters },
  "GET items": { query: (ask) => ({ ...copyFilters(ask), stampId: ask.id("stamp"), issueId: ask.id("issue"), checklistId: ask.id("checklist") }) },
  "GET items/selectable": {
    query: ({ id }) => ({ possibleStampId: id("stamp"), possibleIssueId: id("issue"), notOfferedPlatformId: id("platform") }),
  },
  "GET items/structure": { query: (ask) => ({ ...copyFilters(ask), rows: "area", cols: "condition" }) },
  "GET items/valuation-summary": { query: copyFilters },
  "GET items/years": { query: copyFilters },
  "GET locations/[locationId]/history": { params: ({ id }) => ({ locationId: id("location") }) },
  "GET locations/[locationId]/ref-usage": { params: ({ id }) => ({ locationId: id("location") }) },
  "GET lot-group-summary": { query: ({ id }) => ({ kind: "post", id: id("facebook_post") }) },
  "GET lot-checks/[checkId]": { params: ({ id }) => ({ checkId: id("lot_check") }) },
  "GET offers/[offerId]/composable-copies": { params: ({ id }) => ({ offerId: id("offer.preparing") }), query: pickerFilters },
  "GET offers/[offerId]/copies": { params: ({ id }) => ({ offerId: id("offer") }) },
  "POST offers/[offerId]/listed": {
    params: ({ id }) => ({ offerId: id("offer.colnect") }),
    body: () => ({ url: "https://colnect.com/en/stamps/sale/1" }),
  },
  "GET offers/[offerId]/listing-duplicates": { params: ({ id }) => ({ offerId: id("offer.colnect") }) },
  "GET offers/[offerId]/listing-kit": {
    params: ({ id }) => ({ offerId: id("offer.colnect") }),
    refusesOwn: "another offer of the collection holds the same stamp, which has to be settled first",
  },
  "POST offers/[offerId]/listing-synced": { params: ({ id }) => ({ offerId: id("offer.changed") }) },
  "GET offers/[offerId]/photo-covers": { params: ({ id }) => ({ offerId: id("offer.preparing") }) },
  "GET offers/[offerId]/photos": { params: ({ id }) => ({ offerId: id("offer.preparing") }) },
  "GET offers/[offerId]/photos/zip": { params: ({ id }) => ({ offerId: id("offer.preparing") }) },
  "GET offers/[offerId]": { params: ({ id }) => ({ offerId: id("offer") }) },
  "GET offers/[offerId]/specification": { params: ({ id }) => ({ offerId: id("offer") }) },
  "GET offers/[offerId]/specification/share": { params: ({ id }) => ({ offerId: id("offer.preparing") }) },
  "GET offers/by-listing": { query: ({ of }) => ({ platformOfferId: of("allegro_listing", (mark) => `${mark}po1`) }) },
  "GET offers/catalogue-fill": { query: ({ id }) => ({ ids: id("offer") }) },
  "GET offers/collision": {
    query: ({ id }) => ({ itemId: id("item.listed"), platformId: id("platform.plain"), excludeOfferId: id("offer.preparing") }),
  },
  "GET offers/compose-targets": { query: ({ id }) => ({ itemId: id("item.free") }) },
  "GET offers/compose-targets/set-copies": { query: ({ id }) => ({ offerSetId: id("offer_set") }) },
  "GET offers/counts": { query: offerFilters },
  "POST offers/delcampe-export": { body: ({ id }) => ({ offerIds: [id("offer.delcampe")] }), refusesOwn: "the listing lacks what a file of listings must state" },
  "POST offers/delcampe-import": {
    body: () =>
      form({
        file: new File(
          [
            "id_auction,title,personal_reference,description,id_category,shipping_model,weight,visits_number,end_date,GMT,present_price,quantity,bids_number,best_bidder\r\n" +
              '1,"typed",7,,24678,"typed",,4,"2026-08-28 14:53:00","GMT +1.0",17.44,1,0,\r\n',
          ],
          "typed.csv",
          { type: "text/csv" }
        ),
      }),
  },
  "GET offers/for-target": {
    query: ({ id }) => ({ stampId: id("stamp"), itemId: id("item.listed"), issueId: id("issue"), checklistId: id("checklist") }),
  },
  "GET offers/generator/progress": { query: () => ({ run: "typed-run-1" }) },
  "GET offers/generator": {
    query: ({ id }) => ({ platformId: id("platform"), mode: "singles", packaging: "separate", ids: id("item.free") }),
  },
  "GET offers/listed-elsewhere": { query: ({ id }) => ({ itemId: id("item.listed"), platformId: id("platform") }) },
  "GET offers/listing": { query: ({ id }) => ({ platformId: id("platform") }) },
  "GET offers/lot-builder/proposal": {
    query: ({ id }) => ({ platform: id("platform.plain"), area: id("collection_area"), condition: id("stamp_condition"), pin: id("item.free"), countMin: "1" }),
  },
  "GET offers/lot-builder/summary": {
    query: ({ id }) => ({ platform: id("platform.plain"), area: id("collection_area"), condition: id("stamp_condition") }),
  },
  "GET offers/neighbours": { query: (ask) => ({ ...offerFilters(ask), offerId: ask.id("offer") }) },
  "POST offers/photos/zip": { body: ({ id }) => ({ offerIds: [id("offer.preparing")] }) },
  "GET offers/platforms": {},
  "GET offers/prepare": { query: ({ id }) => ({ platformId: id("platform"), areaIds: id("collection_area") }) },
  "GET offers/prepare/rows": { query: ({ id }) => ({ ids: id("offer.colnect") }) },
  "GET offers": { query: offerFilters },
  "GET offers/series-from-singles": { query: ({ id }) => ({ platformId: id("platform"), conditionIds: id("stamp_condition") }) },
  "GET offers/stamp-condition-collisions": {
    query: ({ id }) => ({ itemId: id("item.free"), platformId: id("platform.plain"), excludeOfferId: id("offer.preparing") }),
  },
  "GET offers/summary": { query: offerFilters },
  "GET overview/holdings": {},
  "GET overview/progress": {},
  "GET overview/value-history": {},
  "GET overview/value": {},
  "GET phone-identify/[readId]/photo": { params: ({ id }) => ({ readId: id("ai_photo_read") }) },
  "GET phone-identify/[readId]": { params: ({ id }) => ({ readId: id("ai_photo_read") }) },
  "POST phone-identify": { body: () => form({ photo: picture(), hint: TYPED }), refusesOwn: NO_KEY },
  "GET photos/[photoId]/[variant]": { params: ({ id }) => ({ photoId: id("photo"), variant: "full" }) },
  "POST photos/uploads/[uploadId]/complete": { params: ({ id }) => ({ uploadId: id("photo_upload.arriving") }) },
  "POST photos/uploads/open": { body: () => ({ mime: "image/png", totalBytes: 1000 }) },
  "POST photos/uploads": { body: picture },
  "GET picture-jobs/[jobId]": { params: ({ id }) => ({ jobId: id("picture_job") }) },
  "GET platforms/[platformId]/figures": { params: ({ id }) => ({ platformId: id("platform.plain") }) },
  "GET platforms": {},
  "GET proposals/[proposalId]/candidates": { params: ({ id }) => ({ proposalId: id("proposal") }) },
  "GET proposals/[proposalId]/listed-elsewhere": {
    params: ({ id }) => ({ proposalId: id("proposal") }),
    query: ({ id }) => ({ offerId: id("offer.proposal") }),
  },
  "GET proposals/[proposalId]/lots/[offerId]": {
    params: ({ id }) => ({ proposalId: id("proposal"), offerId: id("offer.proposal") }),
  },
  "GET proposals/[proposalId]/message": { params: ({ id }) => ({ proposalId: id("proposal") }) },
  "GET proposals/[proposalId]/photos": { params: ({ id }) => ({ proposalId: id("proposal") }) },
  "GET proposals/[proposalId]/photos/zip": { params: ({ id }) => ({ proposalId: id("proposal") }) },
  "GET proposals/[proposalId]/prepare": { params: ({ id }) => ({ proposalId: id("proposal") }) },
  "GET proposals/[proposalId]": { params: ({ id }) => ({ proposalId: id("proposal") }) },
  "GET proposals/[proposalId]/sale-options": { params: ({ id }) => ({ proposalId: id("proposal") }) },
  "GET proposals/[proposalId]/share-link": { params: ({ id }) => ({ proposalId: id("proposal") }) },
  "GET proposals/preparing": {},
  "GET proposals": {},
  "GET purchases/[purchaseId]/copies/completeness": { params: ({ id }) => ({ purchaseId: id("purchase") }) },
  "GET purchases/[purchaseId]/copies": { params: ({ id }) => ({ purchaseId: id("purchase") }) },
  "GET purchases/[purchaseId]/copies/summary": { params: ({ id }) => ({ purchaseId: id("purchase") }) },
  "GET purchases/[purchaseId]/move-targets": { params: ({ id }) => ({ purchaseId: id("purchase") }) },
  "GET purchases/[purchaseId]/return": { params: ({ id }) => ({ purchaseId: id("purchase") }) },
  "GET purchases/[purchaseId]/scan-sheets/ai-reads": {
    params: ({ id }) => ({ purchaseId: id("purchase") }),
    query: ({ id }) => ({ tiles: id("scan_tile") }),
  },
  "GET purchases/[purchaseId]/scan-sheets": { params: ({ id }) => ({ purchaseId: id("purchase") }) },
  "POST purchases/[purchaseId]/scan-sheets/uploads": {
    params: ({ id }) => ({ purchaseId: id("purchase") }),
    body: ({ id }) => ({ ...uploadBody(), scanningProfileId: id("scanning_profile") }),
  },
  "GET purchases/[purchaseId]/sort-queue": { params: ({ id }) => ({ purchaseId: id("purchase") }) },
  "GET purchases/lots/[lotId]/attachable-copies": {
    params: ({ id }) => ({ lotId: id("purchase_lot") }),
    query: ({ id }) => ({ areaId: id("collection_area") }),
  },
  "POST purchases/lots/[lotId]/attachable-copies": {
    params: ({ id }) => ({ lotId: id("purchase_lot") }),
    query: ({ id }) => ({ areaId: id("collection_area") }),
    body: ({ id }) => ({ ids: [id("item.listed")] }),
  },
  "GET purchases/lots/[lotId]/copies/completeness": { params: ({ id }) => ({ lotId: id("purchase_lot") }) },
  "GET purchases/lots/[lotId]/copies": { params: ({ id }) => ({ lotId: id("purchase_lot") }) },
  "GET purchases/lots/[lotId]/copies/summary": { params: ({ id }) => ({ lotId: id("purchase_lot") }) },
  "GET purchases/lots/[lotId]/return": { params: ({ id }) => ({ lotId: id("purchase_lot") }) },
  "GET purchases/parties": {},
  "GET purchases": { query: ({ id }) => ({ contactId: id("contact") }) },
  "GET purchases/selection-count": {
    query: ({ id }) => ({ purchaseId: id("purchase"), lotId: id("purchase_lot"), itemIds: id("item") }),
  },
  "GET purchases/selection-refs": {
    query: ({ id }) => ({ purchaseId: id("purchase"), itemIds: id("item"), locationId: id("location") }),
  },
  "GET quick-jump": { query: () => ({ q: "1" }) },
  "GET sale-attachments/[attachmentId]": { params: ({ id }) => ({ attachmentId: id("sale_attachment") }) },
  "POST sales/[saleId]/attachments": { params: ({ id }) => ({ saleId: id("sale") }), body: slip },
  "GET sales/[saleId]/copies": { params: ({ id }) => ({ saleId: id("sale") }) },
  "GET sales/[saleId]/free-extras": {
    params: ({ id }) => ({ saleId: id("sale") }),
    query: ({ id }) => ({ areaId: id("collection_area"), conditionIds: id("stamp_condition") }),
  },
  "GET sales/[saleId]/packing-mode": { params: ({ id }) => ({ saleId: id("sale") }) },
  "GET sales/by-colnect-order": { query: ({ of }) => ({ orderId: of("sale.colnect", (mark) => `${mark}-order`) }) },
  "GET sales/by-delcampe-order": { query: ({ of }) => ({ orderId: of("sale.delcampe", (mark) => `${mark}-order`) }) },
  "POST sales/colnect-order/buyer": {
    body: ({ of }) => ({ orderId: of("sale.colnect", (mark) => `${mark}-order`), buyerUserId: "12345" }),
  },
  "POST sales/colnect-order/rating": {
    body: ({ of }) => ({ orderId: of("sale.colnect", (mark) => `${mark}-order`), ratingText: "Positive" }),
  },
  "POST sales/colnect-order": {
    body: ({ of }) => ({
      orderId: "typed-1",
      orderUrl: "https://colnect.com/en/transaction/1",
      buyerLogin: "typed",
      buyerUserId: "12345",
      soldAtText: "June 1, 2026 2:21 PM",
      totalTexts: ["€ 6.00"],
      lines: [{ platformItemId: of("offer.on_colnect", (mark) => `${mark}-sale-code`), title: TYPED, priceText: "€ 6.00", quantityText: "Item count: 1" }],
    }),
  },
  "POST sales/delcampe-order": {
    body: () => ({
      orderId: "typed-1",
      orderUrl: "https://www.delcampe.net/en_US/order/1",
      buyerLogin: "typed",
      totalTexts: ["€6.00"],
      lines: [{ platformItemId: "70001", title: TYPED, reference: "22", priceText: "€6.00", soldAtText: "Mon 1 Jun 2026 at 22:25" }],
    }),
  },
  "GET sales/lines/[lineId]/copies": { params: ({ id }) => ({ lineId: id("sale_line") }) },
  "GET sales/lines/[lineId]/set-options": { params: ({ id }) => ({ lineId: id("sale_line.choice") }) },
  "GET sales/platforms": {},
  "GET sales/profit-and-loss": {},
  "GET sales/profit-and-loss/sales": {},
  "GET sales": { query: ({ id }) => ({ buyerId: id("contact"), platformId: id("platform.plain") }) },
  "GET sales/sellable-copies": { query: ({ id }) => ({ platformId: id("platform.plain") }) },
  "GET sales/sellable-offers": { query: ({ id }) => ({ platformId: id("platform.plain"), salePlatformId: id("platform.plain") }) },
  "GET sales/stock-copies": { query: pickerFilters },
  "GET scan-sheets/[sheetId]/[variant]": { params: ({ id }) => ({ sheetId: id("scan_sheet"), variant: "view" }) },
  "GET scan-sheets/[sheetId]/region": {
    params: ({ id }) => ({ sheetId: id("scan_sheet") }),
    query: () => ({ x: "0", y: "0", w: "100", h: "100", rw: "50" }),
  },
  "POST scan-sheets/uploads/[uploadId]/anyway": { params: ({ id }) => ({ uploadId: id("scan_upload.duplicate") }) },
  "POST scan-sheets/uploads/[uploadId]/finalize": {
    params: ({ id }) => ({ uploadId: id("scan_upload.received") }),
  },
  "POST scan-sheets/uploads/[uploadId]/retry": { params: ({ id }) => ({ uploadId: id("scan_upload") }) },
  "POST scan-sheets/uploads/[uploadId]/smaller-parts": { params: ({ id }) => ({ uploadId: id("scan_upload.open") }) },
  "PUT scan-sheets/uploads/[uploadId]": {
    params: ({ id }) => ({ uploadId: id("scan_upload.open") }),
    query: () => ({ index: "0" }),
    body: () => new Uint8Array(1000),
  },
  "DELETE scan-sheets/uploads/[uploadId]": { params: ({ id }) => ({ uploadId: id("scan_upload.open") }) },
  "POST scan-sheets/uploads/interrupt": { body: ({ id }) => ({ ids: [id("scan_upload.open")] }) },
  "POST scan-sheets/uploads/keepalive": { body: ({ id }) => ({ ids: [id("scan_upload.open")] }) },
  "GET scan-sheets/uploads": {},
  "GET scanning-setup": {},
  "GET search": { query: () => ({ q: "stamp" }) },
  "GET share-links/[kind]/[subjectId]/visits": { params: ({ id }) => ({ kind: "sale", subjectId: id("sale") }) },
  "GET stamps/areas": { query: stampFilters },
  "GET stamps/holdings/copies": { query: ({ id }) => ({ stampId: id("stamp"), exclude: id("item") }) },
  "GET stamps/holdings": { query: ({ id }) => ({ stampId: id("stamp") }) },
  "GET stamps/market-value": { query: ({ id }) => ({ stampId: id("stamp") }) },
  "GET stamps": { query: stampFilters },
  "GET stamps/search": { query: () => ({ q: "stamp" }) },
  "GET stamps/years": { query: stampFilters },
  "GET trades/[tradeId]/balance": { params: ({ id }) => ({ tradeId: id("trade") }) },
  "GET trades/[tradeId]/candidates": {
    params: ({ id }) => ({ tradeId: id("trade") }),
    query: ({ id }) => ({ lineId: id("trade_line") }),
  },
  "POST trades/[tradeId]/colnect-import": {
    params: ({ id }) => ({ tradeId: id("trade") }),
    body: ({ id }) => form({ file: colnectList(), sectionId: id("trade_section"), side: "receive" }),
  },
  "PATCH trades/[tradeId]/colnect-import": {
    params: ({ id }) => ({ tradeId: id("trade") }),
    body: ({ id }) => ({ rows: [{ line: 1, stampId: id("stamp"), conditionId: id("stamp_condition"), quantity: 1 }] }),
  },
  "GET trades/[tradeId]/lines": {
    params: ({ id }) => ({ tradeId: id("trade") }),
    query: ({ id }) => ({ sectionId: id("trade_section"), side: "give", conditionId: id("stamp_condition") }),
  },
  "GET trades/[tradeId]/offerable-copies": { params: ({ id }) => ({ tradeId: id("trade") }), query: pickerFilters },
  "GET trades/[tradeId]": { params: ({ id }) => ({ tradeId: id("trade") }) },
  "GET trades": { query: ({ id }) => ({ partnerId: id("contact") }) },
  "POST uploads/[uploadId]/addresses": { params: ({ id }) => ({ uploadId: id("scan_upload.arriving") }) },
  "POST uploads/[uploadId]/another-way": { params: ({ id }) => ({ uploadId: id("scan_upload.arriving") }) },
  "PUT uploads/[uploadId]/parts/[part]": {
    params: ({ id }) => ({ uploadId: id("scan_upload.arriving"), part: "1" }),
    body: () => new Uint8Array(1000),
  },
};

/** The same calls under their full address, the collection's id among their parameters. */
export const collectionRoutes: RouteList = Object.fromEntries(
  Object.entries(calls).map(([name, call]) => {
    const [method, route] = name.split(" ");
    const params = (ask: Ask) => ({ collectionId: ask.id("collection"), ...call.params?.(ask) });
    return [`${method} api/collections/[collectionId]/${route}`, { ...call, params }];
  })
);
