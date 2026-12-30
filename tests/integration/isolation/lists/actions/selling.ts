// Server actions over selling: offers, sales, proposals, posts, platforms, pricing and shipping.
import { collection, form, ids, TYPED } from "../build";
import type { ActionList } from "../types";

type Id = (row: string) => string;

const PLAN = "takes the plan drawn on the screen, and refuses one that has changed";

const newOffer = (id: Id) => ({
  platformId: id("platform.plain"),
  price: "6",
  currency: "EUR",
  listingType: "fixed",
  listingDate: "2026-06-01",
  url: "https://market.example.com/typed",
});

const facebookLot = (id: Id) => ({ platformId: id("platform.facebook"), price: "6", currency: "PLN", listingType: "fixed", facebookGroupId: id("facebook_group") });

const saleHeader = (id: Id) => ({
  platformId: id("platform.plain"),
  platformName: null,
  buyerId: id("contact"),
  buyerName: null,
  externalRef: "typed-1",
  transactionUrl: "https://market.example.com/orders/1",
  soldAt: "2026-06-01",
  currency: "EUR",
  handlingMode: "direct" as const,
  buyerHandling: "2",
  buyerPaidTotal: "",
  commission: "1",
  shipping: shipping(id),
});

function shipping(id: Id) {
  return { optionId: id("shipping_option"), optionName: TYPED, cost: "5", currency: "EUR", sentAsServiceId: id("carrier_service") };
}

const saleLine = (id: Id) => ({ offerId: id("offer"), offerSetId: id("offer_set"), price: "6", itemIds: [id("item.listed")] });

const marketRead = {
  signedInAs: null,
  items: [
    {
      colnectId: "910001",
      lots: 1,
      unreadable: 0,
      offers: [
        { saleCode: "typed", grade: null, gradeLabel: null, amount: "5", currency: "EUR", originalPrice: null, seller: "typed", note: null },
      ],
    },
  ],
};

const facebookTexts = {
  listingType: "fixed",
  mixedListingTypes: false,
  postTemplate: "{lots}",
  quickBuyTemplate: "{title}",
  standingNote: TYPED,
  startingPriceMode: null,
  startingPriceValue: null,
  bidIncrement: null,
  auctionDays: null,
  closingTime: null,
  refreshQuickBuysAfterDays: null,
  buyerMessageTemplate: TYPED,
  multiLotLayout: "text",
  auctionCaptionTemplate: "{title}",
  quickBuyCaptionTemplate: "{title}",
  captionPostTemplate: "{lots}",
  maxLotsPerPost: null,
};
const facebookGroup = { ...facebookTexts, name: TYPED, url: "https://www.facebook.com/groups/typed", currency: null, custom: [] };

const strategy = { v: 2, root: { type: "keep", id: "keep" }, final: [] };

const photoConfig = {
  photoSides: "front",
  collageGridMode: "fixed",
  collageGridShape: "landscape",
  collageRows: "2",
  collageColumns: "2",
  collageGapPercent: "2",
  collageBackground: "#000000",
  collageLabelPercent: "3",
};

const platform = {
  name: TYPED,
  enabled: "true",
  platformCurrency: "EUR",
  titleTemplate: "{title}",
  descriptionTemplate: "{title}",
  descriptionFormat: "plain",
  defaultListingType: "fixed",
};

const post = (id: Id) => ({ kind: "post", id: id("facebook_post.second") });

export const sellingActions: readonly ActionList[] = [
  { file: "buyer-invitation-templates", entries: { setBuyerInvitationTemplateAction: ({ id }) => [id("collection"), "en", TYPED] } },
  {
    file: "envelopes",
    entries: {
      saveEnvelopeSettingsAction: ({ id }) => [id("collection"), { senderAddress: TYPED, senderCountry: "DE", usedLabels: [1] }],
      saveEnvelopeTypeSettingsAction: ({ id }) => [id("collection"), { widthMm: 162, heightMm: 114 }, { textSize: "large" }],
      takeSaleEnvelopeAction: ids("collection", "sale", "packing_supply"),
    },
  },
  {
    file: "postage-stamps",
    entries: {
      addPostageStampsAction: ({ id }) => [
        id("collection"),
        [
          { mark: null, value: "5.00", currency: "EUR", count: 2 },
          { mark: TYPED, worth: { serviceId: id("carrier_service") }, count: 3 },
        ],
      ],
      setPostageStampCountAction: ({ id }) => [id("collection"), id("postage_stamp"), 7],
      updatePostageStampAction: ({ id }) => [
        id("collection"),
        id("postage_stamp.mark"),
        { mark: TYPED, worth: { serviceId: id("carrier_service.unused") }, abroad: true },
      ],
      deletePostageStampAction: ids("collection", "postage_stamp.unused"),
      addPurchasePostageLinesAction: ({ id }) => [
        id("collection"),
        id("purchase"),
        [{ stampId: id("postage_stamp"), quantity: 10, price: 45, alreadyCounted: true }],
      ],
      updatePurchasePostageLineAction: ({ id }) => [
        id("collection"),
        id("purchase_postage_line"),
        { stampId: id("postage_stamp"), quantity: 21, price: 84 },
      ],
      deletePurchasePostageLineAction: ids("collection", "purchase_postage_line.second"),
      recordFrankingAction: ({ id }) => [id("collection"), id("sale.second"), [{ stampId: id("postage_stamp"), quantity: 1 }], "5"],
      undoFrankingAction: ids("collection", "sale"),
      setPostageStampWarnWeeksAction: ({ id }) => [id("collection"), 6],
      setPostageStampsPerLetterAction: ({ id }) => [id("collection"), 4],
      recordPastFrankingAction: ({ id }) => [id("collection"), id("sale.sent"), [{ stampId: id("postage_stamp"), quantity: 1 }], true],
      addPastPostageStampAction: ({ id }) => [id("collection"), "0.35", "EUR"],
    },
  },
  {
    file: "carriers",
    entries: {
      getCarriersAction: collection,
      createCarrierAction: ({ id }) => [id("collection"), form({ name: TYPED, trackingUrlTemplate: "" })],
      updateCarrierAction: ({ id }) => [id("collection"), id("carrier"), form({ name: TYPED, trackingUrlTemplate: "" })],
      deleteCarrierAction: ids("collection", "carrier.unused"),
      createCarrierServiceAction: ({ id }) => [
        id("collection"),
        id("carrier"),
        form({ name: TYPED, currency: "EUR", cost: "3", supplies: JSON.stringify([{ supplyId: id("packing_supply"), quantity: 1 }]) }),
      ],
      updateCarrierServiceAction: ({ id }) => [
        id("collection"),
        id("carrier_service"),
        form({ name: TYPED, currency: "EUR", cost: "3", supplies: JSON.stringify([{ supplyId: id("packing_supply.unused"), quantity: 1 }]) }),
      ],
      deleteCarrierServiceAction: ids("collection", "carrier_service.unused"),
    },
  },
  {
    file: "facebook",
    entries: {
      updateFacebookDefaultsAction: ({ id }) => [id("collection"), facebookTexts],
      createFacebookGroupAction: ({ id }) => [id("collection"), facebookGroup],
      updateFacebookGroupAction: ({ id }) => [id("collection"), id("facebook_group"), facebookGroup],
      setFacebookGroupArchivedAction: ({ id }) => [id("collection"), id("facebook_group"), true],
      deleteFacebookGroupAction: ids("collection", "facebook_group.unused"),
      facebookGroupChoicesAction: ids("collection", "platform.facebook", "facebook_group"),
      createFacebookPostAction: ({ id }) => [id("collection"), [id("offer.lot"), id("offer.lot4")], TYPED],
      createEmptyFacebookPostAction: ({ id }) => [id("collection"), { groupId: id("facebook_group"), title: TYPED, layout: null }],
      addFacebookLotsAction: ({ id }) => [id("collection"), id("facebook_post.second"), [id("offer.lot")]],
      removeFacebookLotAction: ids("collection", "offer.lot2"),
      readFacebookPostDeletionAction: ids("collection", "facebook_post.second"),
      deleteFacebookPostAction: ids("collection", "facebook_post.second"),
      readFacebookPostWithdrawalAction: ids("collection", "facebook_post"),
      withdrawFacebookPostAction: ids("collection", "facebook_post"),
      withdrawPhonePostLotsAction: ({ id }) => [id("collection"), id("facebook_post"), [id("offer.post")]],
      takeFacebookPostBackToReadyAction: ids("collection", "offer.post"),
      takeFacebookPostBackToPreparingAction: ids("collection", "facebook_post.ready"),
      setFacebookPostTitleAction: ({ id }) => [id("collection"), id("facebook_post"), TYPED],
      refreshFacebookPostTextsAction: ids("collection", "facebook_post.second"),
      setFacebookPostLayoutAction: ({ id }) => [id("collection"), id("facebook_post.second"), "captions"],
      setFacebookOfferTemplateAction: ({ id }) => [id("collection"), id("offer.post"), "{title}"],
      lookupFacebookBuyerAction: ({ id, of }) => [
        id("collection"),
        of("contact", (mark) => `${mark} contact`),
        of("contact_facebook_profile", (mark) => `https://www.facebook.com/${mark}`),
      ],
      createFacebookPostPreviewLinkAction: ids("collection", "facebook_post.second"),
      revokeFacebookPostPreviewLinkAction: ids("collection", "facebook_post"),
    },
  },
  {
    file: "listing-variant-choice",
    entries: {
      getOfferListedVariantChoiceAction: ids("collection", "offer.colnect", "stamp", "stamp_condition"),
      setOfferListedVariantAction: ids("collection", "offer.colnect", "stamp", "stamp_condition", "stamp.variant"),
    },
  },
  {
    file: "offer-lot-groups",
    entries: {
      getLotGroupPhotoSettingsAction: ({ id }) => [id("collection"), post(id)],
      updateLotGroupPhotoSettingsAction: ({ id }) => [id("collection"), post(id), form(photoConfig)],
      makeLotGroupPhotosAction: ({ id }) => [id("collection"), post(id), "all"],
      regenerateLotGroupTextsAction: ({ id }) => [id("collection"), post(id), [id("offer.lot2")], [id("offer.lot2")]],
      setLotGroupTitleTemplateAction: ({ id }) => [id("collection"), post(id), "{count} typed", [id("offer.lot2")]],
      changeLotGroupTitleWordsAction: ({ id }) => [id("collection"), post(id), "typed", "start", "add"],
      reorderLotGroupAction: ({ id }) => [id("collection"), post(id), [id("offer.lot3"), id("offer.lot2")]],
    },
  },
  {
    file: "offers",
    entries: {
      commitLotBuilderAction: ({ id }) => [
        id("collection"),
        `platform=${id("platform.plain")}&area=${id("collection_area")}&condition=${id("stamp_condition")}&countMin=1&seed=1&pin=${id("item.spare")}`,
        TYPED,
        TYPED,
      ],
      composeSeriesOfferAction: ({ id }) => [
        id("collection"),
        id("platform"),
        id("checklist"),
        { conditionId: id("stamp_condition"), certificateStatusId: null, formatId: null },
        "",
        { [id("stamp")]: id("item.spare"), [id("stamp.second")]: id("item.free") },
        { offerId: null, matches: [] },
      ],
      generateOffersAction: {
        args: ({ id }) => [
          id("collection"),
          `platformId=${id("platform")}&mode=singles&packaging=separate&ids=${id("item.spare")}`,
          { lines: [{ id: id("item.spare"), sets: [[id("item.spare")]], targetOfferId: null, targetState: null, targetSetCount: null }] },
        ],
        refusesOwn: PLAN,
      },
      getLotBuilderPresetsAction: collection,
      createLotBuilderPresetAction: ({ id }) => [id("collection"), TYPED, `area=${id("collection_area")}&condition=${id("stamp_condition")}`],
      updateLotBuilderPresetAction: ({ id }) => [
        id("collection"),
        id("lot_builder_preset"),
        TYPED,
        `platform=${id("platform.facebook")}&fbGroup=${id("facebook_group")}&area=${id("collection_area")}&condition=${id("stamp_condition")}&format=${id("stamp_format")}&issueFormat=${id("stamp_issue_format")}`,
      ],
      deleteLotBuilderPresetAction: ids("collection", "lot_builder_preset"),
      createOfferAction: ({ id }) => [id("collection"), form(newOffer(id)), [id("item.spare")]],
      createFacebookLotAction: ({ id }) => [id("collection"), id("facebook_post.second"), form(facebookLot(id)), [id("item.spare")], false],
      createProposalLotAction: ({ id }) => [id("collection"), id("proposal"), form({ ...newOffer(id), platformId: id("platform.direct") }), [id("item.spare")], false],
      duplicateOfferAction: ({ id }) => [id("collection"), id("offer"), form({ ...newOffer(id), platformId: id("platform") })],
      addOfferSetAction: ({ id }) => [id("collection"), id("offer.preparing"), [id("item.spare")]],
      previewNewOfferTitleAction: ({ id }) => [id("collection"), id("platform.plain"), [id("item")]],
      previewCopyEstimatesAction: ({ id }) => [id("collection"), [id("item")]],
      previewCopyChecklistSlotsAction: ({ id }) => [id("collection"), [id("item")]],
      previewOfferTitleAction: ({ id }) => [id("collection"), id("offer"), [id("item")]],
      offerTranslationGapsAction: ids("collection", "offer"),
      addItemsToOfferSetAction: ({ id }) => [id("collection"), id("offer_set.preparing"), [id("item.spare")]],
      updateOfferSetAction: ({ id }) => [id("collection"), id("offer_set.preparing"), TYPED],
      reorderOfferSetsAction: ({ id }) => [id("collection"), id("offer.preparing"), [id("offer_set.preparing2"), id("offer_set.preparing")]],
      reorderOfferSetItemsAction: ({ id }) => [id("collection"), id("offer_set.preparing2"), [id("item.preparing3"), id("item.preparing2")]],
      resetOfferSetItemOrderAction: ids("collection", "offer_set.preparing2"),
      getColnectMergeGroupAction: ids("collection", "offer.colnect"),
      mergeOffersIntoAction: ({ id }) => [id("collection"), id("offer.colnect"), [id("offer.colnect2")]],
      removeOfferSetAction: ids("collection", "offer_set.preparing2"),
      removeOfferSetsSoldElsewhereAction: ({ id }) => [id("collection"), id("offer.elsewhere"), [id("offer_set.elsewhere")]],
      patchOfferAction: ({ id }) => [id("collection"), id("offer.preparing"), "name", TYPED],
      updateOfferPhotoConfigAction: ({ id }) => [id("collection"), id("offer.preparing"), form(photoConfig)],
      generateOfferPhotosAction: ids("collection", "offer.preparing"),
      generateOffersPhotosAction: ({ id }) => [id("collection"), [id("offer.preparing")]],
      attachOfferCopyPhotosAction: ({ id }) => [id("collection"), id("offer.preparing"), [{ itemId: id("item.preparing2"), photoId: id("photo.preparing2") }]],
      attachOfferItemFrontPhotosAction: ids("collection", "offer.preparing"),
      attachOfferUploadsAction: ({ id }) => [id("collection"), id("offer.preparing"), [{ uploadId: id("photo_upload"), title: TYPED }]],
      attachOfferPhotoCollageAction: ({ id }) => [
        id("collection"),
        id("offer.preparing"),
        {
          tiles: [
            { kind: "copy_photo", itemId: id("item.preparing2"), photoId: id("photo.preparing2") },
            { kind: "upload", uploadId: id("photo_upload") },
          ],
          columns: 2,
          title: TYPED,
        },
      ],
      renameOfferPhotoAttachmentAction: ({ id }) => [id("collection"), id("offer_photo_attachment"), TYPED],
      removeOfferPhotoAttachmentAction: ids("collection", "offer_photo_attachment"),
      setOfferPhotoPublishAction: ({ id }) => [id("collection"), id("offer.preparing"), `a:${id("offer_photo_attachment")}`, false],
      setOfferPhotoPlanOrderAction: ({ id }) => [id("collection"), id("offer.preparing"), [`a:${id("offer_photo_attachment")}`]],
      regenerateOfferTextAction: ({ id }) => [id("collection"), id("offer.preparing"), "name"],
      updateOfferAction: ({ id }) => [id("collection"), id("offer.preparing"), form({ ...newOffer(id), name: TYPED })],
      setOfferStateAction: ({ id }) => [id("collection"), id("offer"), "paused"],
      withdrawOffersAction: ({ id }) => [id("collection"), [id("offer")]],
      removeOffersSetsSoldElsewhereAction: ({ id }) => [id("collection"), [{ offerId: id("offer.elsewhere"), setIds: [id("offer_set.elsewhere")] }]],
      markOffersReadyAction: ({ id }) => [id("collection"), [id("offer.preparing")]],
      applyCostPricesAction: ({ id }) => [id("collection"), [id("offer.preparing")]],
      clearOfferPricesAction: ({ id }) => [id("collection"), [id("offer.preparing")]],
      applyEstimatedPricesAction: ({ id }) => [id("collection"), [id("offer.preparing")]],
      deleteOffersAction: ({ id }) => [id("collection"), [id("offer.preparing")]],
      publishOfferAction: ({ id }) => [id("collection"), id("offer.colnect"), "https://market.example.com/typed"],
      readFacebookApprovalClosingAction: ids("collection", "offer.pending"),
      repostOfferAction: ({ id }) => [id("collection"), id("offer.post"), "https://www.facebook.com/groups/typed/posts/1"],
      setOfferInActiveBiddingAction: ({ id }) => [id("collection"), id("offer.auction"), true],
      acknowledgeOfferBiddingNoticeAction: ids("collection", "offer.auction"),
      markOfferListingSyncedAction: ids("collection", "offer.changed"),
      recordColnectMarketReadAction: ({ id }) => [id("collection"), id("offer.colnect"), marketRead],
      recordPrepareColnectMarketReadAction: ({ id }) => [id("collection"), id("offer.colnect"), marketRead],
      setColnectMarketVerdictAction: ({ id }) => [id("collection"), id("offer.colnect"), "typed", "out"],
      markOfferListingClosedAction: ids("collection", "offer.sold"),
      deleteOfferAction: ids("collection", "offer.preparing"),
      createOfferSpecificationShareLinkAction: ({ id }) => [id("collection"), id("offer"), "en"],
      revokeOfferSpecificationShareLinkAction: ids("collection", "offer.preparing"),
    },
  },
  {
    file: "platforms",
    entries: {
      listGenericPlatformsAction: collection,
      getModulePlatformAction: ({ id }) => [id("collection"), "colnect"],
      createPlatformAction: ({ id }) => [id("collection"), form(platform)],
      updatePlatformAction: ({ id }) => [id("collection"), id("platform.plain"), form(platform)],
      deletePlatformAction: ids("collection", "platform.unused"),
    },
  },
  {
    file: "pricing-strategies",
    entries: {
      listPricingStrategiesAction: collection,
      createPricingStrategyAction: ({ id }) => [id("collection"), TYPED, strategy],
      updatePricingStrategyAction: ({ id }) => [id("collection"), id("pricing_strategy"), TYPED, strategy],
      setDefaultPricingStrategyAction: ids("collection", "pricing_strategy"),
      deletePricingStrategyAction: ids("collection", "pricing_strategy.second"),
      readOfferPricingFactsAction: ({ id }) => [id("collection"), [id("offer.colnect")]],
      listTestOfferPricingFactsAction: collection,
      findOfferPricingFactsAction: ({ id }) => [id("collection"), 8],
      applyPricingStrategyAction: ({ id }) => [id("collection"), id("pricing_strategy"), [{ offerId: id("offer.colnect") }]],
      reviewOfferPricesAction: ({ id }) => [
        id("collection"),
        [{ offerId: id("offer"), strategyId: id("pricing_strategy"), expected: { action: "keep" } }],
      ],
      markOffersPriceReviewedAction: ({ id }) => [id("collection"), [id("offer")]],
    },
  },
  {
    file: "proposals",
    entries: {
      createProposalAction: ids("collection", "contact"),
      createProposalFromPostAction: ids("collection", "facebook_post.second", "contact"),
      makePhonePostProposalAction: ({ id }) => [id("collection"), id("facebook_post.second"), { contactId: id("contact"), contactName: "" }],
      addProposalLotsAction: ({ id }) => [id("collection"), id("proposal"), [id("offer.direct")]],
      makeProposalLotsAction: ({ id }) => [id("collection"), id("proposal"), [id("item.spare")], "each"],
      removeProposalLotAction: ids("collection", "proposal", "offer.proposal"),
      moveProposalAction: ({ id }) => [id("collection"), id("proposal"), "decline"],
      readProposalDeletionAction: ids("collection", "proposal"),
      deleteProposalAction: ids("collection", "proposal"),
      convertProposalToSaleAction: ({ id }) => [
        id("collection"),
        id("proposal"),
        { lots: [{ offerId: id("offer.proposal"), price: "6" }], target: { saleId: id("sale") } },
      ],
      swapProposalLotCopiesAction: ({ id }) => [
        id("collection"),
        id("proposal"),
        [{ offerId: id("offer.proposal"), from: id("item.proposal"), to: id("item.spare") }],
      ],
      createProposalShareLinkAction: ids("collection", "proposal.second"),
      revokeProposalShareLinkAction: ids("collection", "proposal"),
      setProposalLanguageAction: ({ id }) => [id("collection"), id("proposal"), "en"],
    },
  },
  {
    file: "sales",
    entries: {
      createSaleAction: ({ id }) => [id("collection"), saleHeader(id), { forOfferId: id("offer") }],
      sellOfferFromPhoneAction: ({ id }) => [
        id("collection"),
        id("offer"),
        { buyerId: id("contact"), buyerName: "", buyerFacebookProfileUrl: "", price: "6" },
      ],
      sellPhonePostLotsAction: ({ id }) => [
        id("collection"),
        id("facebook_post"),
        [id("offer.post")],
        { buyerName: TYPED, buyerFacebookProfileUrl: "", saleId: null },
      ],
      updateSaleHeaderAction: ({ id }) => [id("collection"), id("sale"), saleHeader(id)],
      updateSaleTransactionUrlAction: ({ id }) => [id("collection"), id("sale"), "https://market.example.com/orders/2"],
      updateSaleNoteAction: ({ id }) => [id("collection"), id("sale"), TYPED],
      setOrderSummaryLanguageAction: ({ id }) => [id("collection"), id("sale"), "en"],
      updateSaleShipmentAction: ({ id }) => [id("collection"), id("sale"), id("carrier"), "TYPED1"],
      updateSaleAmountAction: ({ id }) => [id("collection"), id("sale"), "commission", "3"],
      updateSaleBuyerPaidTotalAction: ({ id }) => [id("collection"), id("sale"), "20", "EUR"],
      updateSaleShippingAction: ({ id }) => [id("collection"), id("sale"), shipping(id)],
      addSaleLinesAction: ({ id }) => [id("collection"), id("sale"), [saleLine(id)]],
      addSaleCopySetAction: ({ id }) => [id("collection"), id("sale"), { itemIds: [id("item.spare")], price: "3" }],
      addSaleFreeExtrasAction: ({ id }) => [id("collection"), id("sale"), [id("item.spare")]],
      updateSaleLinePriceAction: ({ id }) => [id("collection"), id("sale_line"), "7"],
      swapSaleLineSetAction: ids("collection", "sale_line.choice", "offer_set.swap"),
      resetSaleLineSetChoicesAction: ({ id }) => [id("collection"), [id("sale_line.choice")]],
      removeSaleLineAction: ids("collection", "sale_line"),
      removeSaleLineCopyAction: ids("collection", "item.handed"),
      removeSaleLinesAction: ({ id }) => [id("collection"), id("sale"), [id("sale_line")]],
      setSaleStatusAction: ({ id }) => [id("collection"), id("sale"), "paid"],
      confirmSaleReviewAction: ids("collection", "sale"),
      setSaleLineItemPackedAction: ({ id }) => [id("collection"), id("item.sold"), true],
      setSaleLineItemMissingAction: ({ id }) => [id("collection"), id("item.sold"), true],
      setSaleLineItemDamagedAction: ({ id }) => [id("collection"), id("item.sold"), true],
      startPackingCardAction: ({ id }) => [
        id("collection"),
        id("sale"),
        { supplyId: id("packing_supply"), name: TYPED, walk: { order: "area", lotsTogether: true } },
      ],
      updatePackingCardAction: ({ id }) => [id("collection"), id("sale_packing_card"), { name: TYPED, supplyId: null }],
      removePackingCardAction: ids("collection", "sale_packing_card"),
      packOntoCardAction: ({ id }) => [id("collection"), id("sale_packing_card"), id("item.sold")],
      setPackingWalkAction: ({ id }) => [id("collection"), id("sale"), { order: "series", lotsTogether: false }],
      markSaleCopiesPackedAction: ids("collection", "sale"),
      deleteSaleAction: ids("collection", "sale"),
      cancelSaleAction: ({ id }) => [id("collection"), id("sale"), TYPED, { [id("offer.sold")]: "withdrawn" }],
      countBuyerCancelledSalesAction: ids("collection", "contact"),
      removeSaleAttachmentAction: ids("collection", "sale_attachment"),
      getSaleMergeCandidatesAction: ids("collection", "sale"),
      getSaleMergeCandidateLinesAction: ids("collection", "sale.second"),
      mergeSalesAction: ({ id }) => [
        id("collection"),
        id("sale"),
        id("sale.second"),
        { buyer: "remaining", commission: "remaining", postage: "remaining" },
      ],
      getSaleMoveTargetsAction: ids("collection", "sale"),
      moveSaleLinesAction: ({ id }) => [id("collection"), id("sale"), [id("sale_line")], id("sale.second")],
      createSaleShareLinkAction: ({ id }) => [id("collection"), id("sale.second"), "", "en"],
      setSaleShareOptionsAction: ({ id }) => [id("collection"), id("sale"), "", "en"],
      setSaleShareChoiceLockedAction: ({ id }) => [id("collection"), id("sale"), true],
      revokeSaleShareLinkAction: ids("collection", "sale"),
    },
  },
  {
    file: "shipping-options",
    entries: {
      getShippingOptionsAction: ids("collection", "platform.plain"),
      createShippingOptionAction: ({ id }) => [
        id("collection"),
        id("platform.plain"),
        form({ name: TYPED, currency: "EUR", price: "4", serviceId: id("carrier_service") }),
      ],
      updateShippingOptionAction: ({ id }) => [
        id("collection"),
        id("shipping_option"),
        form({ name: TYPED, currency: "EUR", price: "4", serviceId: id("carrier_service") }),
      ],
      deleteShippingOptionAction: ids("collection", "shipping_option"),
    },
  },
];
