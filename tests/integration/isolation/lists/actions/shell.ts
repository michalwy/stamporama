// Server actions of the shell, the administrator, the connected apps, mail and the AI helpers.
import { collection, form, ids, TYPED } from "../build";
import type { ActionList } from "../types";

const OWN_REPORTS = "is about the account's own reports to whoever runs the installation, never about a collection";
const NO_KEY = "needs a key of an AI service, and the collection has none";

export const shellActions: readonly ActionList[] = [
  {
    file: "admin",
    entries: {
      deleteCollectionAsAdminAction: { args: collection, refusesOwn: "only an administrator may, and the caller is not one" },
      deleteAccountAsAdminAction: {
        args: ({ of }) => [of("user", (mark) => `${mark}-user`)],
        refusesOwn: "only an administrator may, and the caller is not one",
      },
      restoreCollectionAsAdminAction: { args: collection, refusesOwn: "only an administrator may, and the caller is not one" },
      restoreAccountAsAdminAction: {
        args: ({ of }) => [of("user", (mark) => `${mark}-user`)],
        refusesOwn: "only an administrator may, and the caller is not one",
      },
      updateFeedbackReportAction: {
        args: ({ id }) => [id("feedback_report"), { status: "resolved", adminNote: TYPED }],
        refusesOwn: "only an administrator may, and the caller is not one",
      },
      deleteFeedbackReportAction: {
        args: ({ id }) => [id("feedback_report")],
        refusesOwn: "only an administrator may, and the caller is not one",
      },
    },
    open: { setRegistrationOpenAction: "is about the installation: it names no collection, and only an administrator may" },
  },
  {
    file: "my-feedback",
    entries: {
      commentOnMyFeedbackAction: { args: ({ id }) => [id("feedback_report"), TYPED], reachesClosed: OWN_REPORTS },
      reopenMyFeedbackAction: { args: ({ id }) => [id("feedback_report"), TYPED], refusesOwn: "the report is open" },
    },
    open: { setFeedbackMailAction: "is about the caller's own account: it names nobody and no collection" },
  },
  {
    file: "lot-checks",
    entries: {
      startLotCheckAction: {
        args: ({ id }) => [id("collection"), [id("photo_upload")], { amount: 30, conditionId: id("stamp_condition") }],
        refusesOwn: NO_KEY,
      },
      addLotCheckPhotosAction: { args: ({ id }) => [id("collection"), id("lot_check"), [id("photo_upload")]], refusesOwn: NO_KEY },
      updateLotCheckAction: ({ id }) => [id("collection"), id("lot_check"), { amount: 30, conditionId: id("stamp_condition.second") }],
      correctLotCheckStampAction: ({ id }) => [id("collection"), id("lot_check"), id("lot_check_stamp"), { stampId: id("stamp.second") }],
      readLotPhotoAgainAction: { args: ids("collection", "lot_check", "lot_check_photo"), refusesOwn: NO_KEY },
      removeLotPhotoAction: ids("collection", "lot_check", "lot_check_photo"),
      deleteLotCheckAction: ids("collection", "lot_check"),
    },
  },
  {
    file: "ai-suggestions",
    entries: {
      saveAiApiKeyAction: { args: ({ id }) => [id("collection"), "sk-ant-typed"], refusesOwn: "checks the key with the AI service first" },
      checkAiApiKeyAction: { args: collection, refusesOwn: NO_KEY },
      removeAiApiKeyAction: collection,
      updateAiSuggestionSettingsAction: {
        args: ({ id }) => [id("collection"), { enabled: true, monthlyLimitCents: 700 }],
        refusesOwn: NO_KEY,
      },
      aiActionsAvailableAction: { args: collection, refusesOwn: NO_KEY },
      proposeConditionTraitsAction: { args: collection, refusesOwn: NO_KEY },
      getCatalogueFillStatusAction: collection,
      startCatalogueFillAction: { args: ({ id }) => [id("collection"), "claude-haiku-5-5"], refusesOwn: NO_KEY },
      cancelCatalogueFillAction: { args: collection, refusesOwn: NO_KEY },
      listCatalogueProposalsAction: collection,
      acceptCatalogueProposalsAction: ({ id }) => [id("collection"), [{ proposalId: id("ai_catalogue_proposal"), fields: ["name"] }]],
      rejectCatalogueProposalsAction: ({ id }) => [id("collection"), [id("ai_catalogue_proposal")]],
      acceptCertificateReadAction: ({ id }) => [
        id("collection"),
        id("item"),
        {
          statusId: id("certificate_status"),
          statusName: TYPED,
          statusText: TYPED,
          details: { expert: TYPED, number: "1", date: null, verdict: "genuine" },
          sources: {},
        },
        ["status", "expert", "number"],
      ],
      getCompareStatusAction: collection,
      startCompareRunAction: { args: ({ id }) => [id("collection"), "claude-haiku-5-5", 1], refusesOwn: NO_KEY },
      cancelCompareRunAction: ids("collection", "ai_compare_run"),
      startNoHurrySuggestionsAction: { args: ({ id }) => [id("collection"), [id("scan_tile")]], refusesOwn: NO_KEY },
    },
  },
  {
    file: "assistant",
    entries: {
      createAssistantRegistrationAction: collection,
      createAssistantTokenAction: ({ id }) => [id("collection"), form({ label: TYPED, scope: "read", kind: "agent" })],
      revokeAssistantTokenAction: ids("collection", "assistant_token"),
    },
  },
  {
    file: "auction-reminder",
    entries: { updateAuctionReminderAction: ({ id }) => [id("collection"), { enabled: false, hour: 9, timeZone: "Europe/Warsaw" }] },
  },
  {
    file: "collections",
    entries: {
      updateCollectionDefaultLanguageAction: ({ id }) => [id("collection"), "pl"],
      updateCollectionHomeMarketAction: ({ id }) => [id("collection"), "DE"],
      updateCollectionCountUseAction: ({ id }) => [id("collection"), false],
      updateCollectionClosedOfferPhotoTtlAction: ({ id }) => [id("collection"), "30"],
      updateCollectionScanSheetTtlAction: ({ id }) => [id("collection"), "30"],
      updateCollectionDepartedCopyPhotoTtlAction: ({ id }) => [id("collection"), "30"],
      updateCollectionBidPercentsAction: ({ id }) => [id("collection"), { bidFloorPercent: 60 }],
      clearCollectionStorageCacheAction: collection,
    },
    open: { createCollectionAction: "makes a collection of the caller's own and names no other" },
  },
  { file: "desk-collection", entries: { rememberDeskCollectionAction: ({ of }) => [of("collection", (mark) => `${mark}-slug`)] } },
  {
    file: "list-presets",
    entries: {
      listListPresetsAction: ({ id }) => [id("collection"), "stamps"],
      createListPresetAction: ({ id }) => [id("collection"), "stamps", TYPED, { q: "typed" }, []],
      updateListPresetViewAction: ({ id }) => [id("collection"), id("list_preset"), { q: "typed" }, []],
      renameListPresetAction: ({ id }) => [id("collection"), id("list_preset"), TYPED],
      deleteListPresetAction: ids("collection", "list_preset"),
    },
  },
  {
    file: "mail",
    entries: {
      sendTestMailAction: { args: collection, refusesOwn: "the installation has no mail server" },
      markFailedMailSeenAction: collection,
    },
  },
  {
    file: "oauth",
    entries: {
      decideOAuthAuthorizationAction: ({ id }) => [
        {
          response_type: "code",
          client_id: "isolation-client",
          redirect_uri: "https://example.com/callback",
          code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
          code_challenge_method: "S256",
          scope: "read",
        },
        { allow: true, access: { all: false, collectionIds: [id("collection")] }, scope: "read" },
      ],
      updateOAuthGrantAccessAction: ({ id }) => [id("oauth_grant"), { all: false, collectionIds: [id("collection")] }],
      revokeOAuthGrantAction: { args: ids("oauth_grant"), reachesClosed: "a connected app is its person's, who may end it at any time" },
    },
  },
  { file: "phone", entries: { rememberPhoneCollectionAction: ({ of }) => [of("collection", (mark) => `${mark}-slug`)] } },
  {
    file: "sidebar-pins",
    entries: {
      listSidebarPinsAction: collection,
      pinToSidebarAction: ({ id, of }) => [
        id("collection"),
        { kind: "purchase", target: id("purchase"), href: of("purchase", (mark) => `/c/${mark}-slug/purchases/${mark}-purchase`), label: TYPED },
      ],
      refreshSidebarPinAction: ({ id, of }) => [
        id("collection"),
        { kind: "sale", target: id("sale"), href: of("sale", (mark) => `/c/${mark}-slug/sales/${mark}-sale?tab=1`), label: TYPED },
      ],
      unpinFromSidebarAction: ({ id }) => [id("collection"), "sale", id("sale")],
      reorderSidebarPinsAction: ({ id }) => [id("collection"), [id("sidebar_pin.second"), id("sidebar_pin")]],
    },
  },
  {
    file: "title-template",
    entries: {
      randomTitleSampleAction: collection,
      randomTitleSamplesAction: ({ id }) => [id("collection"), 3],
      searchTitleSamplesAction: ({ id }) => [id("collection"), "gr", null, [id("catalog_vendor")]],
      titleSamplesByIdsAction: ({ id }) => [id("collection"), [id("item")]],
    },
  },
];
