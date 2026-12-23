// Server actions over the catalogue: areas, issues, stamps, numbers, prices, checklists, dictionaries.
import { collection, form, ids, TYPED } from "../build";
import type { ActionList } from "../types";

const area = (id: (row: string) => string) => ({
  name: TYPED,
  parentId: id("collection_area"),
  primaryCatalogNameId: id("catalog_name"),
  primaryCatalogVendorId: id("catalog_vendor"),
  assignable: "true",
  catalogNameIds: JSON.stringify([id("catalog_name")]),
  areaVendors: JSON.stringify([{ catalogVendorId: id("catalog_vendor"), areaPrefix: "PL", prefixJoined: false }]),
});

const price = (id: (row: string) => string) => ({
  stampId: id("stamp"),
  conditionId: id("stamp_condition"),
  certificateStatusId: id("certificate_status"),
});

const observation = (id: (row: string) => string) => ({
  conditionId: id("stamp_condition"),
  certificateStatusId: id("certificate_status"),
  certificateUncertain: false,
  formatId: id("stamp_format"),
  price: "12",
  currency: "EUR",
  priceBasis: "hammer",
  premiumPercent: "",
  premiumFixed: "",
  soldOn: "2026-05-02",
  platformId: id("platform.plain"),
  platformName: null,
  auctionHouseId: id("contact"),
  auctionHouseName: null,
  auctionName: TYPED,
  lotNo: "1",
  url: "",
});

export const catalogActions: readonly ActionList[] = [
  {
    file: "areas",
    entries: {
      getAreaFormOptionsAction: collection,
      createCollectionAreaAction: ({ id }) => [id("collection"), form(area(id))],
      updateCollectionAreaAction: ({ id }) => [id("collection"), id("collection_area.empty"), form(area(id))],
      deleteCollectionAreaAction: ids("collection", "collection_area.empty"),
      reorderCollectionAreasAction: ({ id }) => [
        id("collection"),
        id("collection_area"),
        [id("collection_area.branch"), id("collection_area.child")],
      ],
    },
  },
  {
    file: "catalog",
    entries: {
      createCatalogVendorAction: ({ id }) => [id("collection"), form({ name: TYPED, abbreviation: "Ty" })],
      loadStandardCatalogsAction: ({ id }) => [id("collection"), [{ vendor: "Yvert et Tellier", books: ["Tome 1 - Timbres de France"] }]],
      updateCatalogVendorAction: ({ id }) => [id("collection"), id("catalog_vendor"), form({ name: TYPED, abbreviation: "Ty" })],
      deleteCatalogVendorAction: ids("collection", "catalog_vendor.unused"),
      createCatalogNameAction: ({ id }) => [id("collection"), id("catalog_vendor"), form({ name: TYPED, currency: "EUR" })],
      updateCatalogNameAction: ({ id }) => [id("collection"), id("catalog_name"), form({ name: TYPED, currency: "EUR" })],
      deleteCatalogNameAction: ids("collection", "catalog_name.second"),
      createCatalogEditionAction: ({ id }) => [id("collection"), id("catalog_name"), form({ year: "2026" })],
      updateCatalogEditionAction: ({ id }) => [id("collection"), id("catalog_edition.old"), form({ year: "2019" })],
      deleteCatalogEditionAction: ids("collection", "catalog_edition.old"),
      getCatalogTreeAction: collection,
    },
  },
  {
    file: "catalog-import",
    entries: {
      previewCatalogImportAction: ({ id }) => [id("collection"), id("collection_area"), "900-901\t1960\tTyped", { spec: 0, year: 1, name: 2 }],
      commitCatalogImportAction: ({ id }) => [id("collection"), id("collection_area"), "900-901\t1960\tTyped", { spec: 0, year: 1, name: 2 }],
    },
  },
  {
    file: "certificate-statuses",
    entries: {
      getCertificateStatusesAction: collection,
      createCertificateStatusAction: ({ id }) => [id("collection"), form({ name: TYPED, abbreviation: "ty" })],
      updateCertificateStatusAction: ({ id }) => [id("collection"), id("certificate_status"), form({ name: TYPED, abbreviation: "ty" })],
      deleteCertificateStatusAction: ids("collection", "certificate_status.unused"),
      reorderCertificateStatusesAction: ({ id }) => [id("collection"), [id("certificate_status.unused"), id("certificate_status")]],
    },
  },
  {
    file: "checklists",
    entries: {
      getChecklistsForIssueAction: ids("collection", "issue"),
      getIssueChecklistHeadlinesAction: ids("collection", "issue"),
      getRunChecklistAction: ids("collection", "checklist"),
      getAiSetIssuesAction: ({ id }) => [id("collection"), [id("issue")]],
      getOneStampRunAction: ids("collection", "stamp"),
      getRunCatalogValuesAction: ({ id }) => [id("collection"), { subjects: [price(id)], umbrellaIds: [id("stamp.variant")] }],
      listSpanningChecklistsAction: collection,
      createChecklistAction: ({ id }) => [id("collection"), id("issue"), TYPED],
      renameChecklistAction: ({ id }) => [id("collection"), id("checklist"), TYPED],
      setChecklistKindAction: ({ id }) => [id("collection"), id("checklist"), "specialised"],
      deleteChecklistAction: ids("collection", "checklist.second"),
      reorderChecklistsAction: ({ id }) => [id("collection"), id("issue"), [id("checklist.second"), id("checklist")]],
      setChecklistStampsAction: ({ id }) => [id("collection"), id("checklist"), [id("stamp")]],
      reorderChecklistStampsAction: ({ id }) => [id("collection"), id("checklist"), [id("stamp.second"), id("stamp")]],
      followIssueOrderAction: ids("collection", "checklist"),
      getSpanningChecklistOverviewAction: collection,
      getChecklistUsageAction: ids("collection", "checklist"),
      addStampsToSpanningChecklistAction: ({ id }) => [id("collection"), id("checklist.spanning"), [id("stamp.second")]],
      createSpanningChecklistAction: ({ id }) => [id("collection"), TYPED],
    },
  },
  {
    file: "conditions",
    entries: {
      getStampConditionsAction: collection,
      createStampConditionAction: ({ id }) => [id("collection"), form({ name: TYPED, abbreviation: "ty" })],
      updateStampConditionAction: ({ id }) => [id("collection"), id("stamp_condition"), form({ name: TYPED, abbreviation: "ty" })],
      deleteStampConditionAction: ids("collection", "stamp_condition.unused"),
      reorderStampConditionsAction: ({ id }) => [
        id("collection"),
        [id("stamp_condition.unused"), id("stamp_condition.second"), id("stamp_condition")],
      ],
      saveConditionExpectationsAction: ({ id }) => [
        id("collection"),
        [
          {
            id: id("stamp_condition"),
            expectations: { postmark: "none", onPiece: "no", perfin: "any", gum: "present", hinge: "none" },
            fromNames: false,
          },
        ],
      ],
    },
  },
  {
    file: "duplicate-catalog",
    entries: {
      checkCatalogDuplicatesAction: ({ id }) => [
        id("collection"),
        [{ catalogVendorId: id("catalog_vendor"), number: "10" }],
        { contextAreaId: id("collection_area"), contextIssueId: id("issue"), stampId: id("stamp.loose") },
      ],
      listCollectionCatalogDuplicatesAction: collection,
      updateDuplicateCatalogModeAction: ({ id }) => [id("collection"), "block"],
    },
  },
  {
    file: "faults",
    entries: {
      listFaultsAction: collection,
      createFaultAction: ({ id }) => [id("collection"), form({ name: TYPED })],
      updateFaultAction: ({ id }) => [id("collection"), id("fault"), form({ name: TYPED })],
      deleteFaultAction: ids("collection", "fault.unused"),
      reorderFaultsAction: ({ id }) => [id("collection"), [id("fault.unused"), id("fault")]],
    },
  },
  {
    file: "format-factors",
    entries: {
      getFormatFactorsAction: collection,
      getFormatFactorsForScopeAction: ({ id }) => [id("collection"), { kind: "issue", id: id("issue") }],
      createFormatFactorAction: ({ id }) => [
        id("collection"),
        form({ formatId: id("stamp_format"), factor: "2", conditionId: id("stamp_condition"), collectionAreaId: id("collection_area") }),
      ],
      updateFormatFactorAction: ({ id }) => [
        id("collection"),
        id("stamp_format_factor"),
        form({ formatId: id("stamp_format"), factor: "2", conditionId: id("stamp_condition"), issueId: id("issue") }),
      ],
      deleteFormatFactorAction: ids("collection", "stamp_format_factor"),
    },
  },
  { file: "format-pricing", entries: { getStampFormatPricingAction: ids("collection", "stamp") } },
  {
    file: "issue-catalog-numbers",
    entries: {
      getIssueCatalogNumberGridAction: ids("collection", "issue", "checklist"),
      setIssueStampCatalogNumberAction: ({ id }) => [
        id("collection"),
        { issueId: id("issue"), stampId: id("stamp"), catalogVendorId: id("catalog_vendor.second"), number: "77" },
      ],
    },
  },
  {
    file: "issues",
    entries: {
      getChecklistPriceDetailsAction: ids("collection", "checklist"),
      getChecklistMarketValueAction: ids("collection", "checklist"),
      getChecklistEstimatedValueAction: ids("collection", "checklist"),
      getIssueRangeSuggestionsAction: ids("collection", "issue"),
      applyIssueRangeSuggestionAction: ({ id }) => [id("collection"), id("issue"), id("catalog_vendor"), "10", "12"],
      createIssueAction: ({ id }) => [id("collection"), id("collection_area"), form({ name: TYPED, year: "1960" })],
      updateIssueAction: ({ id }) => [
        id("collection"),
        id("issue"),
        form({ name: TYPED, year: "1950", [`issueCatalogFirst_${id("catalog_vendor")}`]: "10" }),
      ],
      deleteIssueAction: ids("collection", "issue.empty"),
      previewIssueDeletionAction: ids("collection", "issue"),
      addStampToIssueAction: ({ id }) => [
        id("collection"),
        id("issue"),
        form({
          name: TYPED,
          checklistIds: JSON.stringify([id("checklist")]),
          subtypeId: id("stamp_subtype"),
          colorId: id("stamp_color"),
          [`catalogNumber_${id("catalog_vendor")}`]: "15",
        }),
      ],
      removeStampFromIssueAction: ids("collection", "issue", "stamp.second"),
      reorderIssueStampsAction: ({ id }) => [id("collection"), id("issue"), [id("stamp.second"), id("stamp")]],
      listIssueReferencedVendorsAction: ids("collection", "issue"),
      moveIssueToAreaAction: ({ id }) => [id("collection"), id("issue"), form({ targetAreaId: id("collection_area.child") })],
      moveStampNodeAction: ({ id }) => [id("collection"), id("issue"), id("stamp.second"), form({ targetIssueId: id("issue.second") })],
      reparentStampNodeAction: ({ id }) => [
        id("collection"),
        id("issue"),
        id("stamp.second"),
        form({ parentStampId: id("stamp"), umbrellaPrices: "keep" }),
      ],
      addStampRangeToIssueAction: ({ id }) => [
        id("collection"),
        id("issue"),
        form({
          checklistId: id("checklist"),
          sizePresetId: id("stamp_size_preset"),
          [`issueCatalogNumbers_${id("catalog_vendor")}`]: "20-21",
          [`autoCreateVendor_${id("catalog_vendor")}`]: "true",
        }),
      ],
      addVariantRangeAction: ({ id }) => [
        id("collection"),
        id("issue"),
        id("stamp"),
        form({ catalogVendorId: id("catalog_vendor"), variantNumbers: "x-y", subtypeId: id("stamp_subtype"), variantMode: "list" }),
      ],
      getVariantTreeAction: ids("collection", "issue", "stamp", "catalog_vendor"),
      addVariantTreeAction: ({ id }) => [
        id("collection"),
        id("issue"),
        id("stamp"),
        { catalogVendorId: id("catalog_vendor"), text: "10x\n10y", kinds: {}, umbrellaPrices: "keep" },
      ],
      previewIssueMergeAction: ids("collection", "issue.second", "issue"),
      mergeIssuesAction: ({ id }) => [id("collection"), id("issue.second"), form({ targetIssueId: id("issue") })],
    },
  },
  {
    file: "price-observations",
    entries: {
      getStampPriceObservationsAction: ids("collection", "stamp"),
      getAuctionHouseTermsAction: ids("collection", "contact"),
      createPriceObservationAction: ({ id }) => [id("collection"), id("stamp"), observation(id)],
      updatePriceObservationAction: ({ id }) => [id("collection"), id("price_observation"), { ...observation(id), stampId: id("stamp.second") }],
      deletePriceObservationAction: ids("collection", "price_observation"),
    },
  },
  {
    file: "stamp-attributes",
    entries: {
      getStampAttributeListsAction: collection,
      getStampAttributeValuesAction: ids("collection", "stamp"),
      createStampAttributeAction: ({ id }) => [id("collection"), "color", form({ name: TYPED })],
      updateStampAttributeAction: ({ id }) => [id("collection"), "color", id("stamp_color"), form({ name: TYPED })],
      setStampAttributeColnectValueAction: ({ id }) => [id("collection"), "watermark", id("stamp_watermark"), TYPED],
      deleteStampAttributeAction: ({ id }) => [id("collection"), "color", id("stamp_color.unused")],
      reorderStampAttributesAction: ({ id }) => [id("collection"), "color", [id("stamp_color.unused"), id("stamp_color")]],
    },
  },
  {
    file: "stamp-formats",
    entries: {
      getStampFormatsAction: collection,
      createStampFormatAction: ({ id }) => [id("collection"), form({ name: TYPED, abbreviation: "ty" })],
      updateStampFormatAction: ({ id }) => [id("collection"), id("stamp_format"), form({ name: TYPED, abbreviation: "ty" })],
      deleteStampFormatAction: ids("collection", "stamp_format.unused"),
      reorderStampFormatsAction: ({ id }) => [id("collection"), [id("stamp_format.unused"), id("stamp_format")]],
    },
  },
  {
    file: "stamp-issue-formats",
    entries: {
      getStampIssueFormatsAction: collection,
      createStampIssueFormatAction: ({ id }) => [id("collection"), form({ name: TYPED, abbreviation: "ty" })],
      updateStampIssueFormatAction: ({ id }) => [id("collection"), id("stamp_issue_format"), form({ name: TYPED, abbreviation: "ty" })],
      deleteStampIssueFormatAction: ids("collection", "stamp_issue_format.unused"),
      reorderStampIssueFormatsAction: ({ id }) => [
        id("collection"),
        [id("stamp_issue_format.unused"), id("stamp_issue_format")],
      ],
      setStampIssueFormatColnectValueAction: ({ id }) => [id("collection"), id("stamp_issue_format"), TYPED],
    },
  },
  {
    file: "stamp-size-presets",
    entries: {
      getStampSizePresetsAction: collection,
      createStampSizePresetAction: ({ id }) => [id("collection"), form({ name: TYPED, widthMm: "20", heightMm: "25" })],
      updateStampSizePresetAction: ({ id }) => [id("collection"), id("stamp_size_preset"), form({ name: TYPED, widthMm: "20", heightMm: "25" })],
      deleteStampSizePresetAction: ids("collection", "stamp_size_preset"),
      reorderStampSizePresetsAction: ({ id }) => [
        id("collection"),
        [id("stamp_size_preset.second"), id("stamp_size_preset")],
      ],
      saveStampSizePresetFromFieldsAction: ({ id }) => [id("collection"), "21", "26"],
      previewStampSizeApplyAction: ({ id }) => [
        { kind: "preset", collectionId: id("collection"), presetId: id("stamp_size_preset.second") },
        { kind: "stamps", stampIds: [id("stamp.second")] },
      ],
      applyStampSizeAction: ({ id }) => [
        { kind: "typed", collectionId: id("collection"), widthText: "21", heightText: "26" },
        { kind: "issue", issueId: id("issue") },
        true,
      ],
    },
  },
  {
    file: "stamps",
    entries: {
      getQuickCatalogPriceContextAction: ids("collection", "stamp", "stamp_condition", "certificate_status", "stamp_format"),
      quickSetCatalogPricesAction: ({ id }) => [
        id("collection"),
        id("stamp"),
        id("stamp_condition"),
        id("certificate_status"),
        [{ catalogNameId: id("catalog_name"), amount: "25" }],
      ],
      getBulkQuickCatalogPriceContextAction: ({ id }) => [id("collection"), [price(id)]],
      quickSetCatalogPricesBulkAction: ({ id }) => [
        id("collection"),
        [{ ...price(id), entries: [{ catalogNameId: id("catalog_name"), amount: "25" }] }],
      ],
      createStampAction: ({ id }) => [id("collection"), form({ name: TYPED })],
      createVariantAction: ({ id }) => [id("collection"), id("stamp"), form({ name: TYPED })],
      updateStampAction: ({ id }) => [id("collection"), id("stamp"), form({ name: TYPED })],
      updateStampWithCatalogAction: ({ id }) => [
        id("collection"),
        id("stamp.second"),
        form({
          name: TYPED,
          checklistIssueId: id("issue"),
          checklistIds: JSON.stringify([id("checklist.second")]),
          checklistsIncludeSpecialised: "true",
          subtypeId: id("stamp_subtype"),
          colorId: id("stamp_color"),
          [`catalogNumber_${id("catalog_vendor")}`]: "11",
          [`catalogPrice_${id("catalog_edition")}_${id("stamp_condition")}`]: "31",
          [`catalogCurrency_${id("catalog_edition")}`]: "EUR",
        }),
      ],
      getStampTranslationsAction: ids("collection", "stamp"),
      listStampPhotosAction: ids("collection", "stamp"),
      promoteCopyPhotoAction: ({ id }) => [id("collection"), id("photo"), "front", null],
      deleteStampAction: ({ id }) => [id("collection"), id("stamp.unused"), "cascade"],
      getStampChildCountAction: ids("collection", "stamp"),
      setVariantsColnectAsParentAction: ({ id }) => [id("collection"), id("stamp"), true],
      setStampColnectAsParentAction: ({ id }) => [id("collection"), id("stamp.variant"), true],
      getStampSubtypeAssignmentAction: ids("collection", "stamp.variant"),
      upsertStampCatalogNumberAction: ({ id }) => [id("collection"), id("stamp"), id("catalog_vendor.second"), form({ number: "88" })],
      deleteStampCatalogNumberAction: ids("collection", "stamp", "catalog_vendor"),
      getStampMainTypeOptionAction: ids("collection", "stamp"),
      getStampCatalogPricesAction: ids("collection", "stamp"),
      getStampPriceDetailsAction: ids("collection", "stamp"),
      getStampMarketValueAction: ids("collection", "stamp"),
      getStampEstimatedValueAction: ids("collection", "stamp"),
      getStampPurchaseCostsAction: ids("collection", "stamp"),
      getStampSelectionSubtreesAction: ({ id }) => [id("collection"), [id("stamp")]],
      getStampEditContextAction: ids("collection", "stamp"),
    },
  },
  {
    file: "subtypes",
    entries: {
      getStampSubtypesAction: collection,
      createStampSubtypeAction: ({ id }) => [id("collection"), form({ name: TYPED, actsAsVariant: "true" })],
      updateStampSubtypeAction: ({ id }) => [id("collection"), id("stamp_subtype"), form({ name: TYPED })],
      setSubtypeActsAsVariantAction: ({ id }) => [id("collection"), id("stamp_subtype.unused"), true],
      setDefaultSubtypeAction: ids("collection", "stamp_subtype.unused"),
      deleteStampSubtypeAction: ids("collection", "stamp_subtype.unused"),
      reorderStampSubtypesAction: ({ id }) => [id("collection"), [id("stamp_subtype.unused"), id("stamp_subtype")]],
    },
  },
  {
    file: "tags",
    entries: {
      getTagsAction: collection,
      listTagsAction: collection,
      getTagUsageAction: ids("collection", "tag"),
      createTagAction: ({ id }) => [id("collection"), form({ name: TYPED })],
      updateTagAction: ({ id }) => [id("collection"), id("tag"), form({ name: TYPED })],
      deleteTagAction: ids("collection", "tag"),
      getStampTagsAction: ids("collection", "stamp"),
    },
  },
  {
    file: "translations",
    entries: {
      saveEntityTranslationAction: ({ id }) => [
        id("collection"),
        { entityType: "issue", entityId: id("issue"), entityField: "name", language: "pl", value: TYPED },
      ],
      suggestTranslationsAction: ({ id }) => [id("collection"), [{ id: id("issue"), kind: "issue", text: TYPED, languages: ["pl"] }]],
    },
  },
  {
    file: "variant-prices",
    entries: {
      getVariantPriceGridAction: ({ id }) => [id("collection"), { kind: "issue", issueId: id("issue"), checklistId: id("checklist") }],
      setVariantCatalogPriceAction: ({ id }) => [
        id("collection"),
        { ...price(id), catalogEditionId: id("catalog_edition"), formatId: id("stamp_format"), amount: 5 },
      ],
      listUnpricedVariantTreesAction: collection,
    },
  },
];
