// Server actions of the marketplace modules. What only the marketplace can answer is refused for the
// caller's own collection too, and says so: no call here leaves the machine.
import { collection, form, ids, TYPED } from "../build";
import type { ActionList } from "../types";

type Id = (row: string) => string;

const NOT_CONNECTED = "the collection is connected to no marketplace account";

const allegroProfile = {
  name: TYPED,
  shippingRatesId: "typed-rates",
  shippingRatesName: TYPED,
  handlingTime: "PT24H",
  durationLimit: null,
  autoRepublish: false,
  returnPolicyId: null,
  returnPolicyName: null,
  impliedWarrantyId: null,
  impliedWarrantyName: null,
  locationCountryCode: "PL",
  locationCity: "Typed",
  locationPostCode: "00-001",
  invoiceType: "NO_INVOICE",
};

const delcampeProfile = {
  name: TYPED,
  shippingModel: TYPED,
  renewDuration: 30,
  renewTotalCount: 1,
  hasRenewableOptions: false,
  optionStrongTitle: false,
  optionBackgroundColor: false,
  optionBorderColor: false,
  optionListPromotion: false,
  optionHomepagePromotion: false,
  minBidStepThreshold: 10,
  minBidStepBelow: 0.1,
  minBidStepAtOrAbove: 1,
  auctionDuration: 7,
  auctionRenewTotalCount: 1,
  auctionEndDay: "",
  auctionEndTime: "",
};

const category = { categoryId: "10", categoryName: TYPED, categoryPath: TYPED };

const sale = (id: Id) => ({
  platformId: id("platform.allegro"),
  platformName: null,
  buyerId: id("contact"),
  buyerName: null,
  externalRef: "typed-1",
  transactionUrl: "",
  soldAt: "2026-06-01",
  currency: "PLN",
  handlingMode: "direct",
  buyerHandling: "2",
  buyerPaidTotal: "",
  commission: "1",
});

export const marketplaceActions: readonly ActionList[] = [
  {
    file: "allegro",
    entries: {
      saveAllegroCredentialsAction: ({ id }) => [
        id("collection"),
        { clientId: "typed", clientSecret: "typed", sandbox: true, applicationName: TYPED },
      ],
      startAllegroDeviceFlowAction: { args: collection, refusesOwn: NOT_CONNECTED },
      pollAllegroDeviceFlowAction: collection,
      startAllegroCodeFlowAction: { args: collection, refusesOwn: NOT_CONNECTED },
      testAllegroConnectionAction: { args: collection, refusesOwn: NOT_CONNECTED },
      syncAllegroNowAction: { args: collection, refusesOwn: NOT_CONNECTED },
      linkAllegroOrderToSaleAction: ({ id, of }) => [id("collection"), of("allegro_order", (mark) => `${mark}o1`), id("sale")],
      recordAllegroOrderSaleAction: ({ id, of }) => [
        id("collection"),
        of("allegro_order", (mark) => `${mark}o1`),
        sale(id),
        [{ offerId: id("offer"), offerSetId: id("offer_set"), price: "6", itemIds: [id("item.listed")] }],
        { email: null, fullName: TYPED },
      ],
      disconnectAllegroAction: collection,
    },
  },
  {
    file: "allegro-categories",
    entries: {
      browseAllegroCategoriesAction: { args: ({ id }) => [id("collection"), null], refusesOwn: NOT_CONNECTED },
      getAllegroCategoryFormAction: { args: ({ id }) => [id("collection"), "10"], refusesOwn: NOT_CONNECTED },
      suggestAllegroCategoryAction: ids("collection", "offer.allegro"),
      updateAllegroCategoryLessonAction: ({ id }) => [id("collection"), id("platform_category_lesson"), category],
      deleteAllegroCategoryLessonAction: ids("collection", "platform_category_lesson"),
      deleteAllegroCategoryParameterMemoryAction: ids("collection", "allegro_category_parameter_memory"),
    },
  },
  {
    file: "allegro-listing-profiles",
    entries: {
      getAllegroSellerDictionariesAction: { args: collection, refusesOwn: NOT_CONNECTED },
      createAllegroListingProfileAction: ({ id }) => [id("collection"), allegroProfile],
      updateAllegroListingProfileAction: ({ id }) => [id("collection"), id("allegro_listing_profile"), allegroProfile],
      setDefaultAllegroListingProfileAction: ids("collection", "allegro_listing_profile"),
      deleteAllegroListingProfileAction: ids("collection", "allegro_listing_profile"),
    },
  },
  {
    file: "allegro-offer-listing",
    entries: {
      getAllegroOfferParametersAction: ids("collection", "offer.allegro"),
      setAllegroOfferCategoryAction: ({ id, of }) => [
        id("collection"),
        of("collection", (mark) => `${mark}-slug`),
        id("offer.allegro"),
        { ...category, parameters: [] },
      ],
      setAllegroOfferParameterAction: ({ id, of }) => [
        id("collection"),
        of("collection", (mark) => `${mark}-slug`),
        id("offer.allegro"),
        { parameterId: "1", parameterName: TYPED, describesProduct: false, value: { values: ["typed"] } },
      ],
      rematchAllegroOfferCategoryAction: ({ id, of }) => [id("collection"), of("collection", (mark) => `${mark}-slug`), id("offer.allegro")],
      setAllegroOfferProfileAction: ({ id, of }) => [
        id("collection"),
        of("collection", (mark) => `${mark}-slug`),
        id("offer.allegro"),
        id("allegro_listing_profile"),
      ],
      getAllegroOfferListingConfigAction: ids("collection", "offer.allegro"),
    },
  },
  {
    file: "allegro-publish",
    entries: {
      getAllegroPublishPlanAction: ids("collection", "offer.allegro"),
      publishOfferToAllegroAction: ({ id, of }) => [
        of("collection", (mark) => `${mark}-slug`),
        id("collection"),
        id("offer.allegro"),
        "INACTIVE",
      ],
      activateAllegroDraftAction: ({ id, of }) => [
        of("collection", (mark) => `${mark}-slug`),
        id("collection"),
        id("offer.allegro"),
      ],
    },
  },
  {
    file: "colnect",
    entries: {
      getColnectMappingsAction: collection,
      getColnectConditionMappingsAction: collection,
      setColnectConditionMappingAction: ({ id }) => [id("collection"), id("stamp_condition.second"), "2"],
      getColnectListMappingsAction: collection,
      setColnectListMappingAction: ({ id }) => [id("collection"), 2, { source: "items_for_trade" }],
      getColnectReportListsAction: collection,
      setColnectReportDoneAction: ({ id }) => [id("collection"), 2, "910002", "only-colnect", true],
      setColnectReportIgnoredAction: ({ id }) => [id("collection"), 2, "910002", "only-colnect", true, TYPED],
      previewColnectLocalFixAction: ({ id }) => [id("collection"), 2, "910001", "only-local", "clear"],
      applyColnectLocalFixAction: ({ id }) => [id("collection"), 2, "910001", "only-local", "clear"],
      getColnectApplyWorklistAction: ({ id }) => [id("collection"), 2, {}],
      createColnectMappingAction: ({ id }) => [
        id("collection"),
        form({ colnectAbbrev: "Typed", catalogVendorId: id("catalog_vendor.second") }),
      ],
      updateColnectMappingAction: ({ id }) => [
        id("collection"),
        id("colnect_catalog_mapping"),
        form({ colnectAbbrev: "Typed", catalogVendorId: id("catalog_vendor.second") }),
      ],
      deleteColnectMappingAction: ids("collection", "colnect_catalog_mapping"),
      setColnectItemIdAction: ({ id }) => [id("collection"), id("stamp.loose"), "910009"],
    },
  },
  {
    file: "delcampe",
    entries: {
      createDelcampeListingProfileAction: ({ id }) => [id("collection"), delcampeProfile],
      updateDelcampeListingProfileAction: ({ id }) => [id("collection"), id("delcampe_listing_profile"), delcampeProfile],
      setDefaultDelcampeListingProfileAction: ids("collection", "delcampe_listing_profile"),
      deleteDelcampeListingProfileAction: ids("collection", "delcampe_listing_profile"),
      setOfferDelcampeListingProfileAction: ids("collection", "offer.delcampe", "delcampe_listing_profile"),
      setDelcampeOfferCategoryAction: ({ id }) => [id("collection"), id("offer.delcampe"), category],
      rematchDelcampeOfferCategoryAction: ids("collection", "offer.delcampe"),
      updateDelcampeCategoryLessonAction: ({ id }) => [id("collection"), id("platform_category_lesson.delcampe"), category],
      deleteDelcampeCategoryLessonAction: ids("collection", "platform_category_lesson.delcampe"),
    },
    open: {
      readDelcampeCategoriesAction: "the marketplace's own category catalogue, one for the installation",
      askForDelcampeCategoriesAction: "asks for the marketplace's own category catalogue to be read again, one for the installation",
      delcampeCategoryCatalogStatusAction: "how old the marketplace's category catalogue is and whether it is being read, one for the installation",
    },
  },
];
