// Server actions over buying: contacts, purchases, auctions, scans, trades and packing supplies.
import { collection, form, ids, TYPED } from "../build";
import type { ActionList } from "../types";

type Id = (row: string) => string;

const NO_KEY = "needs a key of an AI service, and the collection has none";

const purchase = (id: Id) => ({
  purchasedAt: "2026-06-01",
  currency: "EUR",
  status: "arrived",
  kind: "purchase",
  title: TYPED,
  contactId: id("contact"),
  platformId: id("platform.plain"),
  shippingCost: "3",
});

const intake = (id: Id) => ({
  conditionId: id("stamp_condition"),
  stampId: id("stamp"),
  certificateStatusId: id("certificate_status"),
  locationId: id("location"),
  locationRef: "7",
  formatId: id("stamp_format"),
  inCollection: "true",
});

const bulk = (id: Id) => ({
  locationId: id("location"),
  locationRef: "8",
  conditionId: id("stamp_condition.second"),
  certificateStatusId: id("certificate_status"),
  formatId: id("stamp_format"),
  addTagIds: id("tag"),
  addFaultIds: id("fault"),
});

const auctionSale = (id: Id) => ({
  sellerId: id("contact"),
  sellerName: null,
  platformId: id("platform.plain"),
  platformName: null,
  name: TYPED,
  url: "https://auctions.example.com/typed",
  endsAt: "2027-02-01T10:00:00.000Z",
  currency: "EUR",
  shippingCost: "3",
  premiumPercent: "10",
  premiumFixed: "",
});

const auctionLine = (id: Id) => ({
  stampId: id("stamp"),
  checklistId: id("checklist"),
  conditionId: id("stamp_condition"),
  possibleConditionIds: [id("stamp_condition.second")],
  certificateStatusId: id("certificate_status"),
  formatId: id("stamp_format"),
  quantity: "1",
});

const auctionLot = (id: Id) => ({
  auctionSaleId: id("auction_sale"),
  sale: null,
  startNewSale: false,
  lotNo: "77",
  url: "https://auctions.example.com/typed/7",
  title: TYPED,
  endsAt: "2027-02-01T10:00:00.000Z",
  startingPrice: "1",
  currentBid: "",
  myBid: "",
  maxBid: "",
  notes: TYPED,
  lines: [auctionLine(id)],
  tags: [{ id: id("tag"), name: TYPED, color: null }],
});

const tradeLine = (id: Id) => ({
  stampId: id("stamp"),
  checklistId: id("checklist"),
  conditionId: id("stamp_condition"),
  certificateStatusId: "",
  formatId: "",
  quantity: "1",
});

const section = (id: Id) => ({
  name: TYPED,
  defaultConditionId: id("stamp_condition"),
  balanceMode: "own",
  balanceByValue: "true",
  countTolerance: "1",
  valueTolerancePct: "5",
  ownValueWarnPct: "5",
});

const trade = (id: Id) => ({
  currency: "EUR",
  partnerId: id("contact.second"),
  notes: TYPED,
  catalogVendorId: id("catalog_vendor"),
  balanceByValue: "true",
  countTolerance: "1",
  valueTolerancePct: "5",
  ownValueWarnPct: "5",
});

const batch = (id: Id) => ({ collectionId: id("collection"), purchaseId: id("purchase") });
const box = { x: 20, y: 200, w: 100, h: 100 };

export const buyingActions: readonly ActionList[] = [
  {
    file: "auctions",
    entries: {
      createAuctionSaleAction: ({ id }) => [id("collection"), auctionSale(id)],
      updateAuctionSaleAction: ({ id }) => [id("collection"), id("auction_sale"), auctionSale(id)],
      setAuctionSaleStatusAction: ({ id }) => [id("collection"), id("auction_sale"), "closed"],
      answerAuctionSaleFinishAction: ({ id }) => [id("collection"), id("auction_sale"), "close"],
      settleAuctionSaleAction: ({ id }) => [
        id("collection"),
        id("auction_sale.finished"),
        {
          purchasedAt: "2026-06-01",
          shippingCost: 3,
          lots: [{ lotId: id("auction_lot.won"), price: 5 }],
          lineConditions: [{ lineId: id("auction_lot_line.won"), conditionId: id("stamp_condition") }],
        },
      ],
      deleteAuctionSaleAction: ids("collection", "auction_sale.empty"),
      createAuctionLotAction: ({ id }) => [id("collection"), auctionLot(id)],
      updateAuctionLotAction: ({ id }) => [id("collection"), id("auction_lot"), auctionLot(id)],
      applyAuctionLotTagChangesAction: ({ id }) => [
        id("collection"),
        [id("auction_lot")],
        { addTagIds: [id("tag")], removeTagIds: [id("tag.second")] },
      ],
      setAuctionLotBidAction: ({ id }) => [id("collection"), id("auction_lot"), "7"],
      setAuctionLotMyBidAction: ({ id }) => [id("collection"), id("auction_lot"), "7"],
      setAuctionLotMyBidAndCeilingAction: ({ id }) => [id("collection"), id("auction_lot"), "7", "9"],
      setAuctionLotMaxBidAction: ({ id }) => [id("collection"), id("auction_lot"), "9"],
      touchAuctionLotCheckedAction: ids("collection", "auction_lot"),
      confirmAuctionLotReviewsAction: ({ id }) => [id("collection"), [id("auction_lot")]],
      confirmAuctionSaleReviewAction: ids("collection", "auction_sale"),
      setAuctionLotStatusAction: ({ id }) => [id("collection"), id("auction_lot"), "cancelled"],
      setAuctionLotNotStampsAction: ({ id }) => [id("collection"), id("auction_lot.second"), true, TYPED],
      deleteAuctionLotAction: ids("collection", "auction_lot"),
      createAuctionLotLineAction: ({ id }) => [id("collection"), id("auction_lot"), auctionLine(id)],
      updateAuctionLotLineAction: ({ id }) => [id("collection"), id("auction_lot_line"), auctionLine(id)],
      deleteAuctionLotLineAction: ids("collection", "auction_lot_line"),
      saveAuctionLotReadLinesAction: ({ id }) => [
        id("collection"),
        id("auction_lot"),
        [{ stampId: id("stamp"), conditionIds: [id("stamp_condition")], quantity: 1 }],
      ],
    },
  },
  {
    file: "contacts",
    entries: {
      getCollectionTranslationContextAction: collection,
      createContactAction: ({ id }) => [id("collection"), form({ name: TYPED, buyer: "true" })],
      updateContactAction: ({ id }) => [id("collection"), id("contact"), form({ name: TYPED, buyer: "true" })],
      deleteContactAction: ids("collection", "contact.unused"),
      getContactMergePairAction: ids("collection", "contact", "contact.second"),
      mergeContactsAction: ids("collection", "contact", "contact.second"),
    },
  },
  {
    file: "conversation-log",
    entries: {
      createConversationEntryAction: ({ id }) => [
        id("collection"),
        id("contact"),
        form({ occurredAt: "2026-06-01", channel: "messenger", direction: "from_buyer", summary: TYPED, saleId: id("sale") }),
      ],
      updateConversationEntryAction: ({ id }) => [
        id("collection"),
        id("conversation_entry"),
        form({ occurredAt: "2026-06-01", channel: "messenger", direction: "from_buyer", summary: TYPED, saleId: id("sale") }),
      ],
      deleteConversationEntryAction: ids("collection", "conversation_entry"),
      removeConversationAttachmentAction: ids("collection", "conversation_attachment"),
      translateBuyerMessageAction: { args: ids("collection", "conversation_entry"), refusesOwn: NO_KEY },
      draftBuyerReplyAction: { args: ({ id }) => [id("collection"), id("conversation_entry"), TYPED], refusesOwn: NO_KEY },
    },
  },
  {
    file: "packing-supplies",
    entries: {
      listPackingSuppliesAction: collection,
      createPackingSupplyAction: ({ id }) => [id("collection"), form({ name: TYPED, envelopeFormat: "C5" })],
      renamePackingSupplyAction: ({ id }) => [id("collection"), id("packing_supply"), form({ name: TYPED })],
      deletePackingSupplyAction: ids("collection", "packing_supply.unused"),
      createPurchaseSupplyLineAction: ({ id }) => [id("collection"), id("purchase"), form({ supplyId: id("packing_supply"), quantity: "10", price: "2" })],
      updatePurchaseSupplyLineAction: ({ id }) => [
        id("collection"),
        id("purchase_supply_line"),
        form({ supplyId: id("packing_supply"), quantity: "90", price: "2" }),
      ],
      deletePurchaseSupplyLineAction: ids("collection", "purchase_supply_line.second"),
      createSaleSupplyLineAction: ({ id }) => [id("collection"), id("sale"), form({ supplyId: id("packing_supply"), quantity: "1" })],
      updateSaleSupplyLineAction: ({ id }) => [id("collection"), id("sale_supply_line"), form({ supplyId: id("packing_supply"), quantity: "2" })],
      deleteSaleSupplyLineAction: ids("collection", "sale_supply_line"),
      createSupplyOwnUseAction: ({ id }) => [
        id("collection"),
        form({ supplyId: id("packing_supply"), quantity: "1", usedOn: "2026-06-01", note: TYPED }),
      ],
      updateSupplyOwnUseAction: ({ id }) => [
        id("collection"),
        id("supply_own_use"),
        form({ supplyId: id("packing_supply"), quantity: "2", usedOn: "2026-06-01", note: TYPED }),
      ],
      deleteSupplyOwnUseAction: ids("collection", "supply_own_use"),
    },
  },
  {
    file: "purchases",
    entries: {
      createPurchaseAction: ({ id }) => [id("collection"), form(purchase(id))],
      updatePurchaseAction: ({ id }) => [id("collection"), id("purchase"), form(purchase(id))],
      setPurchaseStatusAction: ({ id }) => [id("collection"), id("purchase"), "in_transit"],
      deletePurchaseAction: ids("collection", "purchase.empty"),
      createLotAction: ({ id }) => [id("collection"), id("purchase"), form({ price: "5", title: TYPED })],
      createLotWithStampsAction: ({ id }) => [id("collection"), id("purchase"), form({ ...intake(id), price: "5", title: TYPED })],
      updateLotAction: ({ id }) => [id("collection"), id("purchase_lot"), form({ price: "6", title: TYPED })],
      deleteLotAction: ids("collection", "purchase_lot.second"),
      createPurchaseExpenseAction: ({ id }) => [id("collection"), id("purchase"), form({ label: TYPED, price: "2" })],
      updatePurchaseExpenseAction: ({ id }) => [id("collection"), id("purchase_expense"), form({ label: TYPED, price: "3" })],
      deletePurchaseExpenseAction: ids("collection", "purchase_expense"),
      confirmCopyApiReviewsAction: ({ id }) => [id("collection"), { itemIds: [id("item")] }],
      removeLotItemAction: ids("collection", "item"),
      removeLotItemsAction: ({ id }) => [id("collection"), id("purchase"), form({ itemIds: id("item") })],
      attachCopiesToLotAction: ({ id }) => [id("collection"), id("purchase_lot"), [id("item.listed")], false],
      moveCopiesToLotAction: ({ id }) => [id("collection"), id("purchase_lot.second"), form({ itemIds: id("item") })],
      moveCopiesToDocumentAction: ({ id }) => [
        id("collection"),
        form({
          sourceLotId: id("purchase_lot"),
          sourcePurchaseId: id("purchase"),
          targetPurchaseId: id("purchase.second"),
          targetLotId: "",
          price: "5",
          title: TYPED,
        }),
      ],
      intakeStampsAction: ({ id }) => [id("collection"), id("purchase_lot"), form(intake(id))],
      closeLotAction: ids("collection", "purchase_lot.second"),
      reopenLotAction: ids("collection", "purchase_lot.closed"),
      markPurchaseArrivedAction: ({ id }) => [id("collection"), id("purchase.empty"), form({ locationId: id("location") })],
      markPurchaseCompletedAction: ids("collection", "purchase.second"),
      startPhonePurchaseAction: ({ id }) => [
        id("collection"),
        form({
          sellerContactId: id("contact"),
          sellerName: TYPED,
          amount: "5",
          currency: "EUR",
          purchasedAt: "2026-06-01",
          description: TYPED,
          stampId: [id("stamp")],
          photoUploadId: [],
        }),
      ],
      markPurchaseDoneAtDeskAction: ids("collection", "purchase"),
      setPurchaseNoteAction: ({ id }) => [id("collection"), id("purchase"), TYPED],
      addPurchasePhotosAction: ({ id }) => [id("collection"), id("purchase"), [id("photo_upload")]],
      removePurchasePhotoAction: ids("collection", "purchase", "photo.purchase"),
      reopenCompletedPurchaseAction: ids("collection", "purchase.completed"),
      bulkUpdateLotItemsAction: ({ id }) => [
        id("collection"),
        form({ ...bulk(id), purchaseId: id("purchase"), itemIds: id("item") }),
      ],
      updateLotCopyAction: ({ id }) => [id("collection"), id("item"), form(bulk(id))],
      bulkUpdateLotItemsScopedAction: ({ id }) => [
        form({ ...bulk(id), collectionId: id("collection"), purchaseId: id("purchase"), itemIds: id("item") }),
      ],
      resolveTouchedLotsAction: ({ id }) => [
        id("collection"),
        id("purchase"),
        { lotIds: [id("purchase_lot")], itemIds: [id("item")], stampIds: [id("stamp")] },
      ],
    },
  },
  {
    file: "scans",
    entries: {
      commitCutAction: ({ id }) => [
        id("collection"),
        id("scan_sheet.uncut"),
        [
          {
            ...box,
            mark: {
              conditionId: id("stamp_condition"),
              certificateStatusId: id("certificate_status"),
              faultIds: [id("fault")],
              tagIds: [id("tag")],
            },
          },
        ],
      ],
      setBatchKindAction: ({ id }) => [batch(id), 1, "stockbook"],
      setBackTurnoverAction: ({ id }) => [batch(id), 1, "card_left_right"],
      proposeCutAction: ids("collection", "scan_sheet.uncut"),
      pickBoxAction: ({ id }) => [id("collection"), id("scan_sheet.uncut"), { x: 50, y: 50 }],
      pairTilesAction: ids("collection", "scan_tile.back", "scan_tile"),
      unpairTileBackAction: ids("collection", "scan_tile.paired"),
      markTilesAction: ({ id }) => [
        id("collection"),
        [id("scan_tile")],
        {
          conditionId: id("stamp_condition"),
          certificateStatusId: id("certificate_status"),
          addFaultIds: [id("fault")],
          addTagIds: [id("tag")],
        },
      ],
      resolveTileMarkFlagAction: ({ id }) => [id("collection"), id("scan_tile"), { changeTo: id("stamp_condition"), red: false }],
      recutBatchAction: ({ id }) => [batch(id), 1],
      removeBackScanAction: ({ id }) => [batch(id), 1],
      identifyTilesAction: ({ id }) => [id("collection"), [id("scan_tile")], form({ ...intake(id), lotId: id("purchase_lot") })],
      identifyTilesAsChecklistStampsAction: ({ id }) => [
        id("collection"),
        {
          checklistId: id("checklist"),
          shared: {
            conditionId: id("stamp_condition"),
            certificateStatusId: id("certificate_status"),
            formatId: id("stamp_format"),
            lotId: id("purchase_lot"),
            location: { locationId: id("location"), locationRef: "3" },
            disposition: { inCollection: true, forSale: false, forTrade: false },
          },
          tiles: [
            {
              tileId: id("scan_tile"),
              stampId: id("stamp"),
              faults: [{ id: id("fault"), name: TYPED }],
              tags: [{ id: id("tag"), name: TYPED, color: null }],
            },
          ],
        },
      ],
      assignTileAction: ids("collection", "scan_tile", "item.to_sort"),
      reidentifyTileAction: ({ id }) => [id("collection"), id("scan_tile.identified"), form({ ...intake(id), stampId: id("stamp.second"), lotId: id("purchase_lot") })],
      discardTilesAction: ({ id }) => [id("collection"), [id("scan_tile")], TYPED],
      parkTilesAction: ({ id }) => [id("collection"), [id("scan_tile")], TYPED],
      turnTileSideAction: ({ id }) => [id("collection"), id("scan_tile"), "front", 90],
      noteTileAction: ({ id }) => [id("collection"), id("scan_tile.parked"), TYPED],
      setTilePerforationAction: ({ id }) => [id("collection"), id("scan_tile"), "11½ x 12"],
      addTileCandidateAction: ({ id }) => [id("collection"), [id("scan_tile")], id("stamp.second")],
      removeTileCandidateAction: ({ id }) => [id("collection"), [id("scan_tile")], id("stamp")],
      requestTileSuggestionsAction: { args: ({ id }) => [id("collection"), [id("scan_tile")]], refusesOwn: NO_KEY },
      requestWaitingSuggestionsAction: { args: ({ id }) => [id("collection"), [id("scan_tile")]], refusesOwn: NO_KEY },
      requestConditionChecksAction: { args: ({ id }) => [id("collection"), [id("scan_tile")]], refusesOwn: NO_KEY },
      bumpTileSuggestionAction: ids("collection", "scan_tile"),
      returnTilesToQueueAction: ({ id }) => [id("collection"), [id("scan_tile.parked")]],
      deleteBatchesAction: ({ id }) => [batch(id), [2]],
      setBatchLabelAction: ({ id }) => [batch(id), 1, TYPED],
      setCommitDetectedCutsAction: ({ id }) => [id("collection"), true],
      markCutReviewedAction: ({ id }) => [batch(id), 1],
    },
  },
  {
    file: "trades",
    entries: {
      createTradeAction: ({ id }) => [id("collection"), form(trade(id))],
      updateTradeAction: ({ id }) => [id("collection"), id("trade"), form(trade(id))],
      setTradeStatusAction: ({ id }) => [id("collection"), id("trade"), "cancelled"],
      setTradeShippingAction: ({ id }) => [id("collection"), id("trade"), { sentAt: "2026-06-01" }],
      deleteTradeAction: ids("collection", "trade.second"),
      createTradeSectionAction: ({ id }) => [id("collection"), id("trade"), form(section(id))],
      updateTradeSectionAction: ({ id }) => [id("collection"), id("trade_section"), form(section(id))],
      renameTradeSectionAction: ({ id }) => [id("collection"), id("trade_section"), TYPED],
      reorderTradeSectionsAction: ({ id }) => [id("collection"), id("trade"), [id("trade_section.second"), id("trade_section")]],
      deleteTradeSectionAction: ids("collection", "trade_section.second"),
      importColnectListAction: ({ id }) => [
        id("collection"),
        id("trade_section"),
        "receive",
        [{ line: 1, stampId: id("stamp"), conditionId: id("stamp_condition"), quantity: 1 }],
      ],
      addTradeColnectListAction: ({ id }) => [
        id("collection"),
        id("trade_section"),
        { url: "https://colnect.com/en/stamps/list/collector/typed", label: TYPED, side: "give" },
      ],
      updateTradeColnectListAction: ({ id }) => [
        id("collection"),
        id("trade_colnect_list"),
        { url: "https://colnect.com/en/stamps/list/collector/typed", label: TYPED, side: "give" },
      ],
      deleteTradeColnectListAction: ids("collection", "trade_colnect_list"),
      reorderTradeColnectListsAction: ({ id }) => [id("collection"), id("trade_section"), [id("trade_colnect_list.second"), id("trade_colnect_list")]],
      addTradeGiveLinesAction: ({ id }) => [id("collection"), id("trade_section"), [id("item.to_sort")]],
      addTradeGiveLinesByStampAction: ({ id }) => [id("collection"), id("trade_section"), tradeLine(id)],
      addTradeReceiveLineAction: ({ id }) => [id("collection"), id("trade_section"), tradeLine(id)],
      updateTradeReceiveLineAction: ({ id }) => [id("collection"), id("trade_line.receive"), tradeLine(id)],
      deleteTradeLineAction: ids("collection", "trade_line"),
      setTradeLineValueAction: ({ id }) => [id("collection"), id("trade_line"), { catalogVendorId: id("catalog_vendor") }],
      setTradeLineFulfillmentAction: ({ id }) => [id("collection"), id("trade_line.agreed"), "missing", TYPED],
      setTradeCopyBlockAction: ({ id }) => [id("collection"), id("trade"), id("item.trade2"), true],
      setTradeGiveLineItemAction: ids("collection", "trade_line", "item.trade2"),
      dismissTradeCopyProposalAction: ids("collection", "trade_line"),
      refreshTradeRatesAction: ids("collection", "trade.shared"),
      createTradeShareLinkAction: ({ id }) => [id("collection"), id("trade.second"), form({ showValues: "true", expiresAt: "" })],
      setTradeShareOptionsAction: ({ id }) => [id("collection"), id("trade"), form({ showValues: "true", expiresAt: "" })],
      revokeTradeShareLinkAction: ids("collection", "trade"),
      getTradeShareLanguageAction: ids("collection", "trade"),
      setTradeShareLanguageAction: ({ id }) => [id("collection"), id("trade"), "en"],
      resolveTradeFeedbackAction: ({ id }) => [id("collection"), id("trade_feedback"), "accept"],
    },
  },
];
