// The pages and layouts (#3461), by their file under `src/app`.
import type { Ask, OpenList, PageCall, PageList } from "./types";

type Values = NonNullable<PageCall["params"]>;

/** A page about one record: its id in the address, under the collection's own part of it. */
const about =
  (name: string, row: string): Values =>
  ({ id }) => ({ [name]: id(row) });

const screens: Record<string, PageCall> = {
  layout: {},
  page: {},
  "albums/[albumId]/cutting-list/page": { params: about("albumId", "album") },
  "albums/[albumId]/page": { params: about("albumId", "album") },
  "albums/[albumId]/pages/page": {
    params: about("albumId", "album"),
    search: ({ id }) => ({ sheet: id("album_printed_page"), card: id("album_chapter") }),
  },
  "albums/page": { search: ({ id }) => ({ goal: id("collecting_goal") }) },
  "areas/page": {},
  "auctions/page": {},
  "auctions/sales/[saleId]/page": { params: about("saleId", "auction_sale") },
  "auctions/sales/page": {},
  "catalog/page": {},
  "checklists/page": {},
  "colnect/page": {},
  "completeness/page": {},
  "contacts/[contactId]/page": { params: about("contactId", "contact") },
  "contacts/page": {},
  "dashboard/page": {},
  "feedback/[reportId]/page": { params: about("reportId", "feedback_report") },
  "feedback/page": {},
  "goals/[goalId]/page": { params: about("goalId", "collecting_goal") },
  "goals/page": {},
  "inventory/[itemId]/page": { params: about("itemId", "item") },
  "inventory/page": { search: ({ id }) => ({ issue: id("issue") }) },
  "inventory/replacements/page": {},
  "inventory/structure/page": {},
  "issues/[issueId]/page": { params: about("issueId", "issue") },
  "issues/page": {},
  "locations/[locationId]/page": { params: about("locationId", "location") },
  "locations/page": {},
  "locations/ref-cards/page": { search: ({ id }) => ({ locationId: id("location"), templateId: id("ref_card_template") }) },
  "offers/[offerId]/page": { params: about("offerId", "offer") },
  "offers/[offerId]/specification/page": { params: about("offerId", "offer.preparing") },
  "offers/allegro/page": {},
  "offers/delcampe/page": {},
  "offers/listing/page": {},
  "offers/lot-builder/page": {},
  "offers/page": {},
  "offers/posts/[postNo]/page": { params: () => ({ postNo: "1" }) },
  "offers/posts/[postNo]/preview/page": { params: () => ({ postNo: "1" }) },
  "offers/posts/page": {},
  "offers/prepare/page": { search: ({ id }) => ({ platformId: id("platform") }) },
  "offers/pricing/page": {},
  "offers/proposals/[proposalNo]/document/page": { params: () => ({ proposalNo: "1" }) },
  "offers/proposals/[proposalNo]/page": { params: () => ({ proposalNo: "1" }) },
  "offers/proposals/page": {},
  "offers/series-from-singles/page": {},
  "phone/browse/areas/[areaId]/[year]/page": { params: ({ id }) => ({ areaId: id("collection_area"), year: "1950" }) },
  "phone/browse/areas/[areaId]/page": { params: about("areaId", "collection_area") },
  "phone/browse/issues/[issueId]/page": { params: about("issueId", "issue") },
  "phone/browse/page": {},
  "phone/identify/page": { search: ({ id }) => ({ read: id("ai_photo_read") }) },
  "phone/layout": {},
  "phone/offers/[offerId]/page": { params: about("offerId", "offer") },
  "phone/offers/page": {},
  "phone/page": { search: () => ({ q: "stamp" }) },
  "phone/posts/[postNo]/page": { params: () => ({ postNo: "1" }) },
  "phone/posts/page": {},
  "phone/proposals/[proposalNo]/page": { params: () => ({ proposalNo: "1" }) },
  "phone/proposals/page": {},
  "phone/purchases/[purchaseId]/page": { params: about("purchaseId", "purchase") },
  "phone/purchases/new/page": { search: ({ id }) => ({ lot: id("lot_check") }) },
  "phone/sales/page": {},
  "phone/stamps/[stampId]/page": { params: about("stampId", "stamp") },
  "phone/worth-buying/page": { search: ({ id }) => ({ check: id("lot_check") }) },
  "purchases/[purchaseId]/page": { params: about("purchaseId", "purchase") },
  "purchases/[purchaseId]/sort-summary/page": { params: about("purchaseId", "purchase"), search: () => ({ thumbnails: "1" }) },
  "purchases/page": {},
  "sales/[saleId]/order-summary/page": { params: about("saleId", "sale") },
  "sales/[saleId]/packing-list/page": { params: about("saleId", "sale") },
  "sales/[saleId]/page": { params: about("saleId", "sale") },
  "sales/page": {},
  "sales/profit-and-loss/page": {},
  "settings/page": {},
  "stamps/[stampId]/page": { params: about("stampId", "stamp") },
  "stamps/page": {},
  "stamps/variant-prices/page": {},
  "supplies/page": {},
  "trades/[tradeId]/enclosure/page": { params: about("tradeId", "trade") },
  "trades/[tradeId]/packing-list/page": { params: about("tradeId", "trade") },
  "trades/[tradeId]/page": { params: about("tradeId", "trade") },
  "trades/page": {},
  "worth-buying/page": { search: ({ id }) => ({ check: id("lot_check") }) },
};

const slug = ({ of }: Ask) => ({ collectionSlug: of("collection", (mark) => `${mark}-slug`) });

/** The screens of a collection, its slug from the address among their parameters. */
export const collectionPages: PageList = Object.fromEntries(
  Object.entries(screens).map(([file, call]) => [
    `c/[collectionSlug]/${file}`,
    { ...call, params: (ask: Ask) => ({ ...slug(ask), ...call.params?.(ask) }) },
  ])
);

/** What a link shows whoever holds it: the secret is the caller's own, and there is no other id. */
export const linkPages: PageList = {
  "fb/[token]/page": { params: ({ secret }) => ({ token: secret("post") }) },
  "p/[token]/page": { params: ({ secret }) => ({ token: secret("proposal") }) },
  "s/[token]/page": { params: ({ secret }) => ({ token: secret("sale") }) },
  "spec/[token]/page": { params: ({ secret }) => ({ token: secret("specification") }) },
  "t/[token]/page": { params: ({ secret }) => ({ token: secret("trade") }) },
};

export const otherPages: PageList = {
  "admin/page": { refusesOwn: "for an administrator of the installation, which neither account is" },
  "collections/new/page": { refusesOwn: "only there where an external provider says who may create a collection" },
  "collections/page": {},
  "o/[collectionSlug]/[offerNo]/page": { params: (ask) => ({ ...slug(ask), offerNo: "1" }) },
  "oauth/authorize/page": {
    search: () => ({
      response_type: "code",
      client_id: "isolation-client",
      redirect_uri: "https://example.com/callback",
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
    }),
  },
  "phone/collections/page": {},
};

const SIGNS_IN = "for a visitor with no account yet, and reads nothing of any collection";

export const openPages: OpenList = {
  layout: "the frame every page stands in, which reads nothing",
  page: "sends the visitor on to the list of their collections",
  "phone/page": "sends the visitor on to the list of their collections",
  "sign-in/layout": SIGNS_IN,
  "sign-in/page": SIGNS_IN,
  "sign-in/refused/page": SIGNS_IN,
  "sign-up/layout": SIGNS_IN,
  "sign-up/page": SIGNS_IN,
  "signed-out/page": SIGNS_IN,
};
