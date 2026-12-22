// Server actions over the copies, the goals, the albums and the collection's own settings.
import { collection, form, ids, TYPED } from "../build";
import type { ActionList } from "../types";

type Id = (row: string) => string;

const goal = (id: Id) => ({
  name: TYPED,
  presetId: id("condition_preset"),
  checklistKinds: ["standard"],
  paused: false,
  lines: [{ areaId: id("collection_area"), yearFrom: null, yearTo: null, except: false, checklistKinds: null, formatRows: null }],
  certPresetId: null,
  ladder: [{ minValue: 100, certificateStatusIds: [id("certificate_status")] }],
  formats: [{ formatIds: [id("stamp_format")] }],
});

const copy = (id: Id) => ({
  stampId: id("stamp"),
  conditionId: id("stamp_condition"),
  certificateStatusId: id("certificate_status"),
  formatId: id("stamp_format"),
  inCollection: "true",
  locationId: id("location"),
  locationRef: "7",
  notes: TYPED,
  copyTags: JSON.stringify([{ id: id("tag"), name: TYPED, color: null }]),
  copyFaults: JSON.stringify([{ id: id("fault"), name: TYPED }]),
  excludedPlatformIds: JSON.stringify([id("platform.plain")]),
});

const album = (id: Id) => ({
  name: TYPED,
  goalId: id("collecting_goal"),
  collectionAreaId: id("collection_area"),
  years: "1950",
  language: "en",
  templateId: id("album_template"),
});

const preset = {
  pageWidthMm: "210",
  pageHeightMm: "297",
  marginTopMm: "10",
  marginRightMm: "10",
  marginBottomMm: "10",
  marginLeftMm: "10",
  blocksPerBand: "1",
  blockGapMm: "5",
  borderStyle: "none",
  borderWidthMm: "0.2",
  borderInsetMm: "0",
  borderGapMm: "1",
  frameOrnament: "none",
  frameOrnamentSizeMm: "25",
  titlePlacement: "below-frame",
  titleFrameGapMm: "5",
  footerPlacement: "inside-frame",
  footerOffsetMm: "5",
  footerFrameGapMm: "5",
  verticalPlacement: "top",
  boxGapXMm: "5",
  boxGapYMm: "5",
  headingSpaceAboveMm: "5",
  headingSpaceBelowMm: "3",
  labelGapMm: "1",
  titleSpaceAboveMm: "1",
  titleSpaceBelowMm: "1",
  chapterSpaceAboveMm: "5",
  chapterSpaceBelowMm: "3",
  subheadingSpaceAboveMm: "6",
  subheadingSpaceBelowMm: "3",
  verticalClearanceMm: "2",
  horizontalMarginMm: "2",
  titleFace: "liberation-sans",
  titleSizePt: "14",
  chapterFace: "liberation-sans",
  chapterSizePt: "12",
  headingFace: "liberation-sans",
  headingSizePt: "10",
  subheadingFace: "liberation-sans",
  subheadingSizePt: "9",
  labelFace: "liberation-sans",
  labelSizePt: "7",
  footerFace: "liberation-sans",
  footerSizePt: "7",
  boxBorderStyle: "solid",
  boxBorderWidthMm: "0.2",
  labelPosition: "below",
  photoOpacityPercent: "100",
  printTitle: "true",
};

const strip = { heightMm: "35", totalHeightMm: "40", stockLengthMm: "210", label: TYPED };
const copiesCollage = {
  photoSides: "front",
  collageGridMode: "fixed",
  collageGridShape: "landscape",
  collageRows: "2",
  collageColumns: "2",
  collageGapPercent: "2",
  collageBackground: "#000000",
  collageLabelPercent: "3",
};
const refCard = { name: TYPED, cardWidthMm: "60", cardHeightMm: "30", fontSizeMm: "5", paddingTopMm: "2" };
const stretches = { across: { a: { x: 0, y: 0 }, b: { x: 3000, y: 0 }, mm: 127 }, along: { a: { x: 0, y: 0 }, b: { x: 0, y: 3000 }, mm: 127 } };

export const holdingsActions: readonly ActionList[] = [
  {
    file: "album-templates",
    entries: {
      getAlbumTemplatesAction: collection,
      createAlbumTemplateAction: ({ id }) => [id("collection"), form({ ...preset, name: TYPED })],
      updateAlbumTemplateAction: ({ id }) => [id("collection"), id("album_template"), form({ ...preset, name: TYPED })],
      deleteAlbumTemplateAction: ids("collection", "album_template"),
      duplicateAlbumTemplateAction: ids("collection", "album_template"),
      getAlbumOrnamentsAction: collection,
      deleteAlbumOrnamentAction: ids("collection", "album_ornament"),
      albumTemplatePreviewAction: ({ id }) => [id("collection"), form(preset), { kind: "album", albumId: id("album") }],
      albumTemplateStoredPreviewAction: ({ id }) => [id("collection"), id("album_template"), { kind: "album", albumId: id("album") }],
      albumPreviewAlbumsAction: collection,
    },
  },
  {
    file: "albums",
    entries: {
      createAlbumAction: ({ id }) => [id("collection"), form(album(id))],
      updateAlbumAction: ({ id }) => [id("collection"), id("album"), form(album(id))],
      countAlbumGoalChecklistsAction: ({ id }) => [id("collection"), id("collecting_goal"), "1950"],
      linkAlbumToGoalAction: ids("collection", "album", "collecting_goal"),
      setAlbumChecklistKindsAction: ({ id }) => [id("collection"), id("album.goal"), "standard"],
      updateAlbumPresetAction: ({ id }) => [id("collection"), id("album"), form(preset), 9],
      updateAlbumBoxGapsAction: ({ id }) => [id("collection"), id("album"), form({ boxGapXMm: "6", boxGapYMm: "6" }), 9],
      updateAlbumPrintPhotosAction: ({ id }) => [id("collection"), id("album"), true, 9],
      acceptAlbumNameSuggestionAction: {
        args: ({ id }) => [id("collection"), id("album"), TYPED, 9],
        refusesOwn: "takes only the name the album is offered, and it is offered none",
      },
      dismissAlbumNameSuggestionAction: ({ id }) => [id("collection"), id("album"), TYPED],
      reseedAlbumAction: ids("collection", "album", "album_template"),
      deleteAlbumAction: ids("collection", "album"),
      gatherAlbumEntriesAction: ids("collection", "album"),
      addAlbumEntryAction: ids("collection", "album", "checklist.spanning"),
      removeAlbumEntryAction: ids("collection", "album_entry.second"),
      reorderAlbumEntriesAction: ({ id }) => [id("collection"), id("album"), [id("album_entry.second"), id("album_entry")]],
      reorderAlbumChaptersAction: ({ id }) => [id("collection"), id("album"), [id("album_chapter.second"), id("album_chapter")]],
      mergeAlbumChaptersAction: ({ id }) => [id("collection"), id("album"), [id("album_chapter"), id("album_chapter.second")]],
      splitAlbumChapterAction: ids("collection", "album", "album_chapter"),
      setAlbumChapterTitlePageAction: ({ id }) => [id("collection"), id("album"), id("album_chapter"), false],
      removeAlbumChapterAction: ids("collection", "album", "album_chapter.second"),
      addAlbumChaptersForOutsideAction: ids("collection", "album"),
      setAlbumEntryStampOrderAction: ({ id }) => [id("collection"), id("album_entry"), [id("stamp.second"), id("stamp")]],
      clearAlbumEntryStampOrderAction: ids("collection", "album_entry"),
      getAlbumEntriesAction: ids("collection", "album"),
      markAlbumPagesPrintedAction: {
        args: ({ id }) => [id("collection"), id("album"), [1], "typed"],
        refusesOwn: "takes the fingerprint of the plan on the screen",
      },
      describeAlbumUnprintAction: ids("collection", "album_printed_page"),
      unprintAlbumPageAction: ids("collection", "album_printed_page"),
      reprintAlbumPageAction: ids("collection", "album_printed_page"),
      cancelAlbumReprintAction: ids("collection", "album_printed_page"),
      openAlbumContinuationAction: ids("collection", "album_entry", "album_printed_page"),
      closeAlbumContinuationAction: ids("collection", "album_entry"),
      setAlbumEntryLayoutAction: ({ id }) => [
        id("collection"),
        id("album_entry"),
        form({ spaceBeforeMm: "1", spaceAfterMm: "1", breakBefore: "auto", pagePlacement: "", bandBreakBefore: "false", printMode: "" }),
      ],
      setAlbumBoxAdjustmentAction: ({ id }) => [id("collection"), id("album_entry"), id("stamp"), form({ widthDeltaMm: "1", heightDeltaMm: "1" })],
      setAlbumRowBreakAction: ({ id }) => [id("collection"), id("album_entry"), id("stamp.second"), true],
      clearAlbumBoxAdjustmentsAction: ids("collection", "album_entry"),
      addAlbumTextBlockAction: ({ id }) => [
        id("collection"),
        id("album"),
        form({ anchorAlbumEntryId: id("album_entry"), text: TYPED, side: "after", role: "heading" }),
      ],
      updateAlbumTextBlockAction: ({ id }) => [
        id("collection"),
        id("album_text_block"),
        form({
          anchorAlbumEntryId: id("album_entry.second"),
          text: TYPED,
          side: "after",
          role: "heading",
          spaceBeforeMm: "1",
          spaceAfterMm: "1",
          breakBefore: "auto",
        }),
      ],
      deleteAlbumTextBlockAction: ids("collection", "album_text_block"),
      reorderAlbumTextBlocksAction: ({ id }) => [id("collection"), id("album"), id("album_entry"), "after", [id("album_text_block.second"), id("album_text_block")]],
      addAlbumFreePageAction: ({ id }) => [id("collection"), id("album"), form({ anchorAlbumEntryId: id("album_entry"), side: "after" })],
      updateAlbumFreePageAction: ({ id }) => [
        id("collection"),
        id("album_free_page"),
        form({ anchorAlbumEntryId: id("album_entry.second"), side: "before", printTitle: "true", printChapter: "true", printFooter: "true" }),
      ],
      deleteAlbumFreePageAction: ids("collection", "album_free_page"),
      reorderAlbumFreePagesAction: ({ id }) => [id("collection"), id("album"), id("album_entry"), "after", [id("album_free_page.second"), id("album_free_page")]],
      addAlbumFreeElementAction: ({ id }) => [
        id("collection"),
        id("album_free_page"),
        form({ kind: "picture", pictureId: id("album_picture"), xMm: "10", yMm: "10", widthMm: "30" }),
      ],
      updateAlbumFreeElementAction: ({ id }) => [
        id("collection"),
        id("album_free_page_element.picture"),
        form({ pictureId: id("album_picture.second"), xMm: "10", yMm: "10", widthMm: "30" }),
      ],
      deleteAlbumFreeElementAction: ids("collection", "album_free_page_element"),
      restackAlbumFreeElementAction: ({ id }) => [id("collection"), id("album_free_page_element"), "front"],
      deleteAlbumPictureAction: ids("collection", "album_picture.unused"),
    },
  },
  {
    file: "certificate-presets",
    entries: {
      getCertificatePresetsAction: collection,
      createCertificatePresetAction: ({ id }) => [
        id("collection"),
        { name: TYPED, ladder: [{ minValue: 100, certificateStatusIds: [id("certificate_status")] }] },
      ],
      updateCertificatePresetAction: ({ id }) => [
        id("collection"),
        id("certificate_preset"),
        { name: TYPED, ladder: [{ minValue: 100, certificateStatusIds: [id("certificate_status")] }] },
      ],
      deleteCertificatePresetAction: ids("collection", "certificate_preset.unused"),
      reorderCertificatePresetsAction: ({ id }) => [id("collection"), [id("certificate_preset.unused"), id("certificate_preset")]],
    },
  },
  {
    file: "collage-templates",
    entries: {
      getCollageTemplatesAction: collection,
      createCollageTemplateAction: ({ id }) => [id("collection"), form(collage())],
      updateCollageTemplateAction: ({ id }) => [id("collection"), id("collage_template"), form(collage())],
      deleteCollageTemplateAction: ids("collection", "collage_template.unused"),
      duplicateCollageTemplateAction: ids("collection", "collage_template"),
    },
  },
  {
    file: "collecting-goals",
    entries: {
      getCollectingGoalsAction: collection,
      createCollectingGoalAction: ({ id }) => [id("collection"), goal(id)],
      updateCollectingGoalAction: ({ id }) => [id("collection"), id("collecting_goal"), goal(id)],
      renameCollectingGoalAction: ({ id }) => [id("collection"), id("collecting_goal"), TYPED],
      setCollectingGoalPausedAction: ({ id }) => [id("collection"), id("collecting_goal"), true],
      deleteCollectingGoalAction: ids("collection", "collecting_goal.second"),
      reorderCollectingGoalsAction: ({ id }) => [id("collection"), [id("collecting_goal.second"), id("collecting_goal")]],
      setItemKeepThisOneAction: ({ id }) => [id("collection"), id("item"), true],
      getGoalScopeCountersAction: ({ id }) => [
        id("collection"),
        { checklistKinds: ["standard"], lines: goal(id).lines, formats: [{ formatIds: [id("stamp_format")] }] },
      ],
      getIntakeGoalHintsAction: ({ id }) => [id("collection"), [id("stamp")]],
      getAuctionSaleLineGoalsAction: ids("collection", "auction_sale"),
      getTradeReceiveLineGoalsAction: ids("collection", "trade"),
      getPurchaseCopyGoalsAction: ids("collection", "purchase"),
      getGoalWorklistsAction: collection,
      acceptGoalReplacementAction: ids("collection", "item.spare", "item"),
      moveCopyToCollectionAction: ids("collection", "item.spare"),
      countCollectionCopiesOutsideGoalsAction: collection,
      getStackGoalBestsAction: ({ id }) => [id("collection"), [{ key: "stack", itemIds: [id("item"), id("item.spare")] }]],
      getGoalBoardAction: collection,
      getGoalLineBoardAction: ids("collection", "collecting_goal"),
      getGoalAlbumsAction: ids("collection", "collecting_goal"),
      getGoalAlbumSheetsAction: ids("collection", "collecting_goal"),
      getGoalMarksAction: ({ id }) => [id("collection"), [id("stamp")]],
    },
  },
  {
    file: "completeness",
    entries: {
      getCompletenessReportAction: ({ id }) => [id("collection"), { goalId: id("collecting_goal"), lineId: id("collecting_goal_scope") }],
      getChecklistMissingStampsAction: ({ id }) => [
        id("collection"),
        id("checklist"),
        { goalId: id("collecting_goal"), lineId: id("collecting_goal_scope") },
      ],
    },
  },
  {
    file: "condition-presets",
    entries: {
      getConditionPresetsAction: collection,
      createConditionPresetAction: ({ id }) => [
        id("collection"),
        { name: TYPED, tiers: [[id("stamp_condition")], [id("stamp_condition.second")]], goodEnoughTiers: 1 },
      ],
      updateConditionPresetAction: ({ id }) => [
        id("collection"),
        id("condition_preset"),
        { name: TYPED, tiers: [[id("stamp_condition")], [id("stamp_condition.second")]], goodEnoughTiers: 1 },
      ],
      renameConditionPresetAction: ({ id }) => [id("collection"), id("condition_preset"), TYPED],
      deleteConditionPresetAction: ids("collection", "condition_preset.unused"),
      reorderConditionPresetsAction: ({ id }) => [id("collection"), [id("condition_preset.unused"), id("condition_preset")]],
    },
  },
  {
    file: "copies-collage",
    entries: {
      getCollagePlatformSeedAction: ids("collection", "platform.plain"),
      makeCopiesCollageAction: ({ id }) => [id("collection"), form({ ...copiesCollage, platformId: id("platform.plain"), itemId: [id("item")] })],
    },
  },
  { file: "exchange-rates", entries: { convertPriceAction: ({ id }) => [id("collection"), "10", "EUR", "PLN"] } },
  {
    file: "hawid-stock",
    entries: {
      getHawidStripsAction: collection,
      createHawidStripAction: ({ id }) => [id("collection"), form(strip)],
      updateHawidStripAction: ({ id }) => [id("collection"), id("hawid_strip"), form(strip)],
      deleteHawidStripAction: ids("collection", "hawid_strip"),
      reorderHawidStripsAction: ({ id }) => [id("collection"), [id("hawid_strip.second"), id("hawid_strip")]],
    },
  },
  {
    file: "items",
    entries: {
      getCarrierValuationAction: ({ id }) => [
        id("collection"),
        id("item.multi"),
        [{ stampId: id("stamp"), price: "used", conditionId: id("stamp_condition.second"), amount: "3" }],
      ],
      getPiecePriceFieldsAction: ({ id }) => [id("collection"), { used: id("stamp_condition.second") }, [id("stamp")]],
      setPiecePricesAction: ({ id }) => [
        id("collection"),
        [{ stampId: id("stamp"), price: "used", conditionId: id("stamp_condition.second"), amount: "3" }],
      ],
      previewPieceValueAction: ({ id }) => [
        id("collection"),
        {
          conditionId: id("stamp_condition"),
          formatId: id("stamp_format"),
          stamps: [{ stampId: id("stamp"), quantity: 1, formatId: null }],
          franking: null,
          itemId: id("item.multi"),
        },
      ],
      setCopyFrankingAction: ({ id }) => [id("collection"), id("item"), "not_posted"],
      setCopyValuationMethodAction: ({ id }) => [id("collection"), id("item"), "fischer"],
      setCopyValueModifierAction: ({ id }) => [id("collection"), id("item"), { percent: "10", amount: "", note: TYPED }],
      getCopyCertificateAction: ids("collection", "item"),
      getItemStampsAction: ids("collection", "item.multi"),
      createItemAction: ({ id }) => [id("collection"), form({ ...copy(id), candidateStampIds: JSON.stringify([id("stamp.variant")]) })],
      createItemForOfferAction: ({ id }) => [id("collection"), form({ ...copy(id), inCollection: "", forSale: "true" })],
      getItemListItemsAction: ({ id }) => [id("collection"), [id("item")]],
      updateItemAction: ({ id }) => [
        id("collection"),
        id("item"),
        form({ ...copy(id), photoPromotions: JSON.stringify([{ photoId: id("photo"), role: "front", title: null }]) }),
      ],
      setCopyStampAction: ({ id }) => [id("collection"), id("item"), [id("stamp.second")], TYPED],
      resolveItemVariantAction: ({ id }) => [id("collection"), id("item"), form({ stampId: id("stamp.variant"), variantChangeNote: TYPED })],
      disposeItemAction: ({ id }) => [id("collection"), id("item"), form({ disposalReason: "damaged", disposalNote: TYPED })],
      setItemPlatformExclusionAction: ({ id }) => [id("collection"), [id("item.spare")], id("platform.plain"), true],
      restoreItemAction: ids("collection", "item.disposed"),
      deleteItemAction: ids("collection", "item.disposed"),
    },
  },
  {
    file: "locations",
    entries: {
      getLocationsAction: collection,
      createLocationAction: ({ id }) => [id("collection"), form(place(id))],
      updateLocationAction: ({ id }) => [id("collection"), id("location.empty"), form(place(id))],
      deleteLocationAction: ids("collection", "location.empty"),
    },
  },
  { file: "overview", entries: { saveOverviewAreasAction: ({ id }) => [id("collection"), [id("collection_area")]] } },
  {
    file: "photo-covers",
    entries: {
      savePhotoCoversAction: ({ id }) => [id("collection"), id("photo"), [{ shape: "rect", style: "blur", strength: 3, x: 0.1, y: 0.1, width: 0.2, height: 0.2 }]],
      markOfferNothingToCoverAction: ids("collection", "offer.preparing", "item.preparing"),
    },
  },
  {
    file: "photo-measure",
    entries: {
      saveAnnotatedSnapshotAction: ({ id }) => [id("collection"), { photoId: id("photo"), region: { x: 0, y: 0, w: 60, h: 40 }, marks: [], title: TYPED, viewScale: 1 }],
      setMeasuredStampSizeAction: ({ id }) => [id("collection"), id("stamp"), 25, 30, true, id("scanning_profile")],
      getStampSizeSourcesAction: ids("collection", "stamp"),
      getPhotoMeasureTargetAction: ids("collection", "photo"),
    },
  },
  {
    file: "photo-scales",
    entries: {
      setCopyPhotoScalesAction: ({ id }) => [id("collection"), id("item"), [{ photoId: id("photo"), scale: { kind: "profile", profileId: id("scanning_profile") } }]],
      countUnscaledCopyPhotosAction: ({ id }) => [id("collection"), [id("item")]],
      giveUnscaledCopyPhotosScaleAction: ({ id }) => [id("collection"), [id("item")], { kind: "profile", profileId: id("scanning_profile") }],
      readScaleListPhotosAction: ({ id }) => [id("collection"), [id("photo")]],
      setCollectionPhotoScalesAction: ({ id }) => [
        id("collection"),
        [{ photoId: id("photo"), scale: { kind: "profile", profileId: id("scanning_profile") } }],
      ],
    },
  },
  {
    file: "ref-card-templates",
    entries: {
      getRefCardTemplatesAction: collection,
      createRefCardTemplateAction: ({ id }) => [id("collection"), form(refCard)],
      updateRefCardTemplateAction: ({ id }) => [id("collection"), id("ref_card_template"), form(refCard)],
      duplicateRefCardTemplateAction: ids("collection", "ref_card_template"),
      deleteRefCardTemplateAction: ids("collection", "ref_card_template"),
    },
  },
  {
    file: "ref-schemes",
    entries: {
      createRefSchemeAction: ({ id }) => [id("collection"), form({ name: TYPED, stripsPerPage: "8", cardCount: "10" })],
      updateRefSchemeAction: ({ id }) => [id("collection"), id("ref_scheme"), form({ name: TYPED, stripsPerPage: "8", cardCount: "10" })],
      deleteRefSchemeAction: ids("collection", "ref_scheme"),
    },
  },
  {
    file: "replacements",
    entries: {
      listReplacementsAction: collection,
      listCopyReplacementsAction: ids("collection", "item"),
      listReplacementCandidatesAction: ({ id }) => [id("collection"), id("item"), "old"],
      listReplaceableCopiesAction: ids("collection", "stamp", "item"),
      recordReplacementAction: ({ id }) => [id("collection"), { newItemId: id("item"), oldItemId: id("item.to_sort") }],
      cancelReplacementAction: ids("collection", "item_replacement"),
      settleReplacementsAction: ({ id }) => [id("collection"), [id("item_replacement")], { locationId: id("location"), locationRef: "9" }],
      listDuplicateReviewAction: ({ id }) => [
        id("collection"),
        { areaIds: [id("collection_area")], conditionIds: [id("stamp_condition")], axes: { condition: true, format: true, certificate: true } },
        0,
      ],
      keepDuplicateAction: ({ id }) => [id("collection"), { keeperId: id("item"), otherIds: [id("item.to_sort")] }],
      keepAllDuplicatesAction: ({ id }) => [id("collection"), [id("item.to_sort")]],
      unkeepAllDuplicatesAction: ({ id }) => [id("collection"), [id("item")]],
    },
  },
  {
    file: "scanning-profiles",
    entries: {
      createScanningProfileAction: ({ id }) => [id("collection"), TYPED, 600],
      updateScanningProfileAction: ({ id }) => [id("collection"), id("scanning_profile"), { name: TYPED }],
      calibrateScanningProfileAction: ({ id }) => [id("collection"), id("scanning_profile"), stretches],
      setDefaultScanningProfileAction: ids("collection", "scanning_profile"),
      deleteScanningProfileAction: ids("collection", "scanning_profile.second"),
    },
  },
  {
    file: "valuation-methods",
    entries: {
      setCollectionValuationMethodAction: ({ id }) => [id("collection"), "fischer"],
      setValuationMethodRoleAction: ({ id }) => [id("collection"), "michel", "used", id("stamp_condition")],
    },
  },
];

function collage() {
  return {
    name: TYPED,
    gridMode: "fixed",
    gridShape: "landscape",
    pairSides: "",
    rows: "2",
    columns: "2",
    gapPercent: "2",
    background: "#000000",
    labelPercent: "3",
  };
}

function place(id: Id) {
  return { name: TYPED, code: "TY", parentId: id("location"), assignable: "true", refSchemeId: id("ref_scheme"), refPrefix: "T" };
}
