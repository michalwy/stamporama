"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ScanningProfileListRow } from "@/lib/scanning-profile";
import { ScanningProfilesPanel } from "./scanning-profiles-panel";
import Link from "next/link";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import type { StorageCacheStatus } from "@/lib/storage-cache";
import {
  BidRecommendationPanel,
  CollectionSettingsPanel,
  StorageSettingsPanel,
} from "./settings-panel";
import { SettingsPageFrame } from "./settings-page-frame";
import { LeaveGuardProvider, useLeaveGuard } from "./leave-guard";
import {
  SETTINGS_GROUPS,
  resolveSettingsAddress,
  settingsEntriesOf,
  settingsGroupOf,
  settingsSearch,
  type SettingsEntryKey,
  type SettingsGroup,
} from "./settings-nav";
import {
  normalizeSettingsText,
  searchSettings,
  type SettingsFieldMatch,
  type SettingsMatch,
} from "./settings-search";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { scrollIntoView } from "@/app/c/[collectionSlug]/shared/motion";
import { AppVersionLabel } from "@/app/c/[collectionSlug]/shared/app-version-label";
import { CatalogPanel } from "./catalogs-panel";
import { ConditionsPanel } from "./conditions-panel";
import { ConditionTraitsCard } from "./condition-traits-card";
import { CertificateStatusesPanel } from "./certificate-statuses-panel";
import { FormatsPanel } from "./formats-panel";
import { FormatFactorsPanel } from "./format-factors-panel";
import { SubtypesPanel } from "./subtypes-panel";
import { FaultsPanel } from "./faults-panel";
import { AttributeDictionaryPanel } from "./attributes-panel";
import { IssueFormatsPanel } from "./issue-formats-panel";
import { StampSizePresetsPanel } from "./stamp-size-presets-panel";
import { TagsPanel } from "./tags-panel";
import { ConditionPrioritiesPanel } from "./condition-priorities-panel";
import { CertificateRequirementsPanel } from "./certificate-requirements-panel";
import { DuplicatesPanel } from "./duplicates-panel";
import { ValuationMethodPanel } from "./valuation-method-panel";
import type { ValuationMethod } from "@/lib/piece-valuation";
import type { ValuationMethodRoles } from "@/lib/valuation-method-roles";
import { ColnectSettingsBody, ColnectSummary } from "./colnect-settings-page";
import { colnectAttributeLists } from "./colnect-summary";
import { AllegroSettingsBody, AllegroSummary } from "./allegro-settings-page";
import { DelcampeSettingsBody, DelcampeSummary } from "./delcampe-settings-page";
import { ModulePlatformTab } from "./module-platform-tab";
import { PlatformsPanel } from "./platforms-panel";
import { PlatformFiguresRow, PlatformSummary } from "./platform-figures-row";
import { FacebookSettingsBody } from "./facebook-settings-page";
import { CollageTemplatesPanel } from "./collage-templates-panel";
import { RefCardTemplatesPanel } from "./ref-card-templates-panel";
import { RefSchemesPanel } from "./ref-schemes-panel";
import { CarriersPanel } from "./carriers-panel";
import { PackingSuppliesPanel } from "./packing-supplies-panel";
import { EnvelopesPanel } from "./envelopes-panel";
import { HawidStockPanel } from "./hawid-stock-panel";
import { AlbumTemplatesPanel } from "./album-templates-panel";
import { AlbumOrnamentsPanel } from "./album-ornaments-panel";
import { AssistantPanel } from "./assistant-panel";
import { EmailPanel } from "./email-panel";
import { AiSuggestionsPanel } from "./ai-suggestions-panel";
import { AuctionReminderPanel } from "./auction-reminder-panel";
import { BuyerMessagesPanel } from "./buyer-messages-panel";
import type { DuplicateCatalogMode } from "@/lib/duplicate-catalog";
import type { CollectionAreaData } from "@/lib/areas";
import type { CatalogVendorData } from "@/lib/catalog";
import type { ColnectMappingData, ColnectConditionMappingData } from "@/lib/colnect";
import type { ColnectListMappingData } from "@/lib/colnect-list-sync";
import type { AssistantTokenData } from "@/lib/api-tokens";
import type { OAuthGrantData } from "@/lib/oauth-server";
import type { AiSuggestionStatus } from "@/lib/ai-suggestions/settings";
import type { MailSettings } from "@/lib/mail/messages";
import type { AuctionReminderSettings } from "@/lib/auction-reminder";
import type { BuyerInvitationTemplates } from "@/lib/buyer-invitation-rules";
import type { StampConditionData } from "@/lib/conditions";
import type { StampFormatData } from "@/lib/stamp-formats";
import type { FormatFactorData } from "@/lib/format-factors";
import type { CertificateStatusData } from "@/lib/certificate-statuses";
import type { StampSubtypeData } from "@/lib/subtypes";
import type { FaultData } from "@/lib/faults";
import type { StampAttributeLists } from "@/lib/stamp-attributes";
import type { StampIssueFormatData } from "@/lib/stamp-issue-formats";
import type { StampSizePresetData } from "@/lib/stamp-size-presets";
import type { TagData } from "@/lib/tags";
import { STAMP_ATTRIBUTE_KINDS, type StampAttributeKind } from "@/lib/stamp-attribute-kinds";
import type { CollageTemplateData } from "@/lib/collage-templates";
import type { RefCardTemplateData } from "@/lib/ref-card-templates";
import type { RefSchemeData } from "@/lib/ref-schemes";
import type { CarrierData } from "@/lib/carriers";
import type { PackingSupplyData } from "@/lib/packing-supplies";
import type { EnvelopeSettingsData } from "@/lib/envelope-settings";
import type { HawidStripData } from "@/lib/hawid-stock";
import type { AlbumTemplateData } from "@/lib/album-templates";
import type { AllegroConnectionStatus } from "@/lib/allegro-connection";
import type { AllegroListingProfileList } from "@/lib/allegro-listing-profile";
import type { AllegroLearnedCategoryList } from "@/lib/allegro-category";
import type { DelcampeListingProfileList } from "@/lib/delcampe-listing-profile";
import type { DelcampeLearnedCategoryList } from "@/lib/delcampe-categories";
import type { FacebookGroupList } from "@/lib/facebook-groups";
import type { PlatformListItem } from "@/lib/platforms";
import {
  ALLEGRO_PLATFORM_MODULE,
  COLNECT_PLATFORM_MODULE,
  DELCAMPE_PLATFORM_MODULE,
  DIRECT_PLATFORM_MODULE,
  FACEBOOK_PLATFORM_MODULE,
  PHILASEARCH_PLATFORM_MODULE,
} from "@/lib/platform-modules";

interface SettingsScreenProps {
  collectionId: string;
  collectionName: string;
  baseCurrency: string;
  /** The collection's default language (#293), edited on Collection. */
  defaultLanguage: string;
  /** The collection's home market (#1634). */
  homeMarket: string;
  /** Whether the use of features is counted here (#3685), or null where the installation counts none. */
  countUse: boolean | null;
  collectionSlug: string;
  initialAreas: CollectionAreaData[];
  /** Listing languages in use across the collection's platforms (#293); drives the per-language
   * title-name inputs on the area form. */
  titleLanguages: string[];
  initialTree: CatalogVendorData[];
  initialConditions: StampConditionData[];
  initialFormats: StampFormatData[];
  initialFormatFactors: FormatFactorData[];
  initialCertificateStatuses: CertificateStatusData[];
  initialSubtypes: StampSubtypeData[];
  /** The fault dictionary (#1557), with translations and how many copies carry each. */
  initialFaults: FaultData[];
  /** The four stamp-attribute dictionaries (#72) — colour, watermark, paper, printing method. */
  initialAttributes: StampAttributeLists;
  /** The issue-format dictionary (#2439), with how many stamps carry each. */
  initialIssueFormats: StampIssueFormatData[];
  /** The collection's stamp size presets (#804) — the seventh and eighth attribute's dictionary,
   *  a saved pair of millimetres copied onto a stamp rather than referenced by it. */
  initialStampSizePresets: StampSizePresetData[];
  /** The collection's tags (#152) — the collector's own labels, with what each is on. Empty until
   *  the collector invents one: nothing is seeded. */
  initialTags: TagData[];
  initialCollageTemplates: CollageTemplateData[];
  /** The collection's ref-card formats (#569) — what the blank ref-card sheet prints. */
  initialRefCardTemplates: RefCardTemplateData[];
  initialRefSchemes: RefSchemeData[];
  /** The hawid strips the collection owns (#765) — what an album page's boxes are cut from. */
  initialHawidStrips: HawidStripData[];
  /** The collection's album templates (#766) — how a page looks, seeded onto an album rather than
   *  referenced by one. */
  initialAlbumTemplates: AlbumTemplateData[];
  /** The collection's carriers (#491) and their rate lists (#1909). */
  initialCarriers: CarrierData[];
  /** The collection's packing supplies (#1897) — named only; their cost comes from purchases. */
  initialPackingSupplies: PackingSupplyData[];
  envelopeSettings: EnvelopeSettingsData;
  initialColnectMappings: ColnectMappingData[];
  /** Every condition with the Colnect grade it maps to (#404) — one row each, mapped or not. */
  initialColnectConditionMappings: ColnectConditionMappingData[];
  /** Colnect's four standard lists with what each mirrors (#684) — one row each, configured or
   *  not, since the set is Colnect's and is fixed. */
  initialColnectListMappings: ColnectListMappingData[];
  /** The collection's generic platforms (#1955), for Settings → Platforms. */
  genericPlatforms: PlatformListItem[];
  /** The five module platforms (#1955), by module id — each module page's Platform tab. */
  modulePlatforms: Record<string, PlatformListItem>;
  /** This instance's own API connection to the collector's Allegro account (#476). Secret-free by
   *  construction — the client secret and both tokens never cross to the browser. */
  allegroConnection: AllegroConnectionStatus;
  /** The Allegro platform's listing profiles (#486) and which of them it publishes with by
   *  default — empty, with a null platform, until one of the collection's platforms is Allegro. */
  allegroListingProfiles: AllegroListingProfileList;
  /** What the collection has learned about Allegro's categories (#488) — both registers, empty with
   *  a null platform until one of the collection's platforms is Allegro. */
  allegroLearnedCategories: AllegroLearnedCategoryList;
  /** The profiles Delcampe uploads are built from (#608), and its learned categories. */
  delcampeListingProfiles: DelcampeListingProfileList;
  delcampeLearnedCategories: DelcampeLearnedCategoryList;
  /** The groups under the Facebook platform (#1543). */
  facebookGroups: FacebookGroupList;
  initialAssistantTokens: AssistantTokenData[];
  connectedApps: OAuthGrantData[];
  /** The account's collections, for a connected app's *Change access* (#2728). */
  accountCollections: { id: string; name: string }[];
  mcpUrl: string | null;
  /** The person's account at the external provider (#3481), or null when there is none. */
  accountUrl: string | null;
  /** Email (#1372): the instance's mail provider as a summary — never its key — and this
   * collection's undelivered mail. */
  mailSettings: MailSettings;
  /** AI suggestions (#3180): the switch, model, limit and month's usage — never the key. */
  aiSuggestions: AiSuggestionStatus;
  /** The morning auction reminder (#1373): on or off, its hour and zone, and whether the instance
   * can send mail at all. */
  auctionReminder: AuctionReminderSettings;
  /** The collector's own copy-choice invitation texts by language (#2926). */
  buyerInvitationTemplates: BuyerInvitationTemplates;
  /** The bid-recommendation percentages (#508), edited on Bid recommendation. */
  bidFloorPercent: number;
  bidCeilingPercent: number;
  bidFallbackPercent: number;
  /** How long this collection's closed offers keep their generated images (#577), or null while it
   * defers to the instance. Edited on Photos & storage, beside the storage figure it explains. */
  closedOfferPhotoTtl: string | null;
  /** What deferring to the instance means, already in words — the environment variable itself stays
   * server-side. */
  instanceClosedOfferPhotoTtlLabel: string;
  /** How long this collection keeps the scans of a batch it has finished with (#578), or null while
   * it defers to the instance — whose own answer, in words, is the second field. */
  scanSheetTtl: string | null;
  instanceScanSheetTtlLabel: string;
  /** How long this collection's copies that have left keep their full-resolution photos (#2547), or
   * null while it defers to the instance — whose own answer, in words, is the second field. */
  departedCopyPhotoTtl: string | null;
  instanceDepartedCopyPhotoTtlLabel: string;
  /** The collection's scanning profiles (#1443), each with what uses it. */
  initialScanningProfiles: ScanningProfileListRow[];
  duplicateCatalogMode: DuplicateCatalogMode;
  /** How pieces are valued where no area and no copy says otherwise (#2359). */
  valuationMethod: ValuationMethod;
  /** Which condition plays each role of each valuation method (#2375). */
  valuationMethodRoles: ValuationMethodRoles;
  photoStorageBytes: number;
  /** The local cache of remote storage objects (#591), shown beside the storage figure but never
   * added to it: one is the collector's data, the other is reclaimable scratch. */
  storageCache: StorageCacheStatus;
  appVersion: string;
  /** When the running build was made (#507), ISO-8601, or null on an unstamped build. */
  appReleaseDate: string | null;
}

/**
 * The entries **not yet** laid out in one of ADR-0059's body shapes, still held to the old column
 * (`UNSHAPED_PAGE_WIDTH`) because each is a single column of fields that would otherwise run across
 * the window. Every other entry takes the screen's width — the dictionaries as list beside detail
 * (#1471, #1476), Album templates and Ref card templates as list beside preview (#1474, #1478), the
 * plain forms as the grid of fields (#1473), Allegro, Delcampe and Colnect as a summary strip over
 * tabs (#1475, #1479, #1480).
 *
 * A list of the exceptions rather than of the entries already done, so **a new entry is wide unless
 * it says otherwise** (#1851) — the old list of the reshaped ones held every entry nobody had added to
 * it at 56rem, a new one included.
 */
const UNSHAPED_ENTRIES: ReadonlySet<SettingsEntryKey> = new Set([
  "collages",
  "auction-reminder",
  "email",
]);

/** Where the navigation stays put: the window scrolls the page, never the list (#1469). */
const NAV_TOP = "2rem";

/**
 * The Settings screen (#1469; ADR-0059): the grouped navigation down the left, every group open,
 * and the chosen entry in the shared page skeleton beside it. What each entry holds is unchanged;
 * the entries are `settings-nav.ts`'s.
 */
export function SettingsScreen(props: SettingsScreenProps) {
  // Everything that takes an edited row off the screen asks first (#1471) — the page's own rows,
  // its tabs, and the navigation beside it.
  return (
    <LeaveGuardProvider>
      <SettingsScreenBody {...props} />
    </LeaveGuardProvider>
  );
}

function SettingsScreenBody(props: SettingsScreenProps) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { guard } = useLeaveGuard();

  const { entry, part } = resolveSettingsAddress(searchParams.get("tab"), searchParams.get("part"));

  // A tab inside an entry replaces rather than pushes, as the album screen's do (#1430): it is a
  // view of one page, and Back should leave the page rather than step through its tabs.
  // `view` is what the tab opens with besides — the Colnect attribute tile's narrowing (#1480).
  function choosePart(next: string, view?: Readonly<Record<string, string>>) {
    guard(() =>
      router.replace(`${pathname}${settingsSearch(searchParams, entry.key, next, view)}`, {
        scroll: false,
      })
    );
  }

  // The search (#1470) is local rather than in the address: it is a way of finding an entry, not a
  // view of one, so a reload or a bookmark should open the page it names with the whole list beside
  // it. Moving between entries keeps it, since the screen stays mounted.
  const [query, setQuery] = useState("");
  const matches = useMemo(() => searchSettings(query), [query]);

  // The field a picked match should land on, held until the page it is on has rendered. `nonce`
  // lets the same match be picked twice.
  const [target, setTarget] = useState<FieldTarget | null>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  function pick(entryKey: SettingsEntryKey, field: SettingsFieldMatch | null) {
    if (field) setTarget({ entry: entryKey, ...field, nonce: Date.now() });
    router.push(`${pathname}${settingsSearch(new URLSearchParams(), entryKey, field?.part ?? null)}`, {
      scroll: false,
    });
  }

  useEffect(() => {
    if (!target || target.entry !== entry.key || target.part !== part) return;
    // A tab is found among the tabs, a field in the page's body — never the page title, which on an
    // entry like Formats says the same word as its first tab.
    const root = target.kind === "part" ? frameRef.current : bodyRef.current;
    if (!root) return;
    // A page that reads its data after mounting (Condition priorities, Corner ornaments) shows its
    // fields a moment late, so the field is looked for on each frame for a couple of seconds
    // rather than once.
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      // A marketplace page's platform choice is portalled into the header (#1473, #1475), outside
      // the body, so a field the body does not have is looked for among the frame's labelled
      // controls — by its `aria-label` only, never its text, for the title's reason above.
      const found =
        findField(root, target) ??
        (target.kind === "field" && frameRef.current
          ? findLabelled(frameRef.current, target.label)
          : null);
      if (found || ++tries > FIELD_LOOKUP_FRAMES) {
        if (found) markField(found, root, target.label);
        setTarget(null);
        return;
      }
      frame = requestAnimationFrame(attempt);
    };
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [target, entry.key, part]);

  return (
    <div style={{ display: "flex", alignItems: "flex-start", gap: "2.5rem" }}>
      <SettingsNav
        activeKey={entry.key}
        pathname={pathname}
        appVersion={props.appVersion}
        appReleaseDate={props.appReleaseDate}
        query={query}
        onQuery={setQuery}
        matches={matches}
        onPick={pick}
      />
      <div ref={frameRef} style={{ flex: 1, minWidth: 0 }}>
        <SettingsPageFrame
          // Keyed on the entry so a page's own state — a half-typed field, an open row — does not
          // follow the collector onto the next entry.
          key={entry.key}
          group={settingsGroupOf(entry)}
          title={entry.label}
          hint={entry.hint}
          unshaped={UNSHAPED_ENTRIES.has(entry.key)}
          summary={entrySummary(entry.key, part, choosePart, props)}
          tabs={
            entry.parts && part ? { parts: entry.parts, active: part, onChoose: choosePart } : undefined
          }
        >
          <div ref={bodyRef}>
            <SettingsEntryBody entryKey={entry.key} part={part} {...props} />
          </div>
        </SettingsPageFrame>
      </div>
    </div>
  );
}

/**
 * The summary strip over an entry's tabs (#1475; ADR-0059 §4), for the entries that have one. Built
 * here rather than portalled up by the body, as the main action is, because each tile opens a tab —
 * and choosing a tab, through the leave guard, is the screen's.
 *
 * A module platform's page carries the platform's figures as a second row (#1960): under the tab
 * tiles on Allegro, Delcampe and Colnect, alone on Facebook and Philasearch, which have no tab tiles.
 * Settings → Platforms draws its own, for the platform selected in its list.
 */
function entrySummary(
  entryKey: SettingsEntryKey,
  part: string | null,
  choosePart: (part: string, view?: Readonly<Record<string, string>>) => void,
  props: SettingsScreenProps
): React.ReactNode {
  const figures = (module: string) => {
    const platform = props.modulePlatforms[module];
    return (
      <PlatformFiguresRow
        collectionId={props.collectionId}
        collectionSlug={props.collectionSlug}
        platformId={platform.id}
        platformName={platform.name}
      />
    );
  };
  switch (entryKey) {
    case "allegro":
      return (
        <PlatformSummary
          tabs={
            <AllegroSummary
              connection={props.allegroConnection}
              profiles={props.allegroListingProfiles}
              categories={props.allegroLearnedCategories}
              platform={props.modulePlatforms[ALLEGRO_PLATFORM_MODULE]}
              active={part}
              onOpen={choosePart}
            />
          }
          figures={figures(ALLEGRO_PLATFORM_MODULE)}
        />
      );
    case "delcampe":
      return (
        <PlatformSummary
          tabs={
            <DelcampeSummary
              profiles={props.delcampeListingProfiles}
              categories={props.delcampeLearnedCategories}
              platform={props.modulePlatforms[DELCAMPE_PLATFORM_MODULE]}
              active={part}
              onOpen={choosePart}
            />
          }
          figures={figures(DELCAMPE_PLATFORM_MODULE)}
        />
      );
    case "colnect":
      return (
        <PlatformSummary
          tabs={
            <ColnectSummary
              catalogs={props.initialColnectMappings}
              conditions={props.initialColnectConditionMappings}
              attributes={colnectAttributeLists(props.initialAttributes, props.initialIssueFormats)}
              lists={props.initialColnectListMappings}
              platform={props.modulePlatforms[COLNECT_PLATFORM_MODULE]}
              active={part}
              onOpen={choosePart}
            />
          }
          figures={figures(COLNECT_PLATFORM_MODULE)}
        />
      );
    case "facebook":
      return <PlatformSummary figures={figures(FACEBOOK_PLATFORM_MODULE)} />;
    case "philasearch":
      return <PlatformSummary figures={figures(PHILASEARCH_PLATFORM_MODULE)} />;
    case "direct":
      return <PlatformSummary figures={figures(DIRECT_PLATFORM_MODULE)} />;
    default:
      return undefined;
  }
}

interface FieldTarget {
  entry: SettingsEntryKey;
  part: string | null;
  label: string;
  kind: SettingsFieldMatch["kind"];
  nonce: number;
}

/** About two seconds at sixty frames. */
const FIELD_LOOKUP_FRAMES = 120;

/**
 * The element on the open page that shows `label`. The index holds the page's own words
 * (`settings-search.ts`, pinned to each page's source by its test), so the field is found by what it
 * says rather than by an anchor every page would have to carry. A label that is only an
 * `aria-label` — a control with no visible caption — is the fallback.
 */
function findField(root: HTMLElement, target: FieldTarget): HTMLElement | null {
  const want = normalizeSettingsText(target.label);
  const visible = (el: Element) => el.getClientRects().length > 0;
  if (target.kind === "part") {
    return (
      Array.from(root.querySelectorAll<HTMLElement>('[role="tab"]')).find(
        (el) => normalizeSettingsText(el.textContent ?? "") === want
      ) ?? null
    );
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!el || !visible(el)) continue;
    if (
      normalizeSettingsText(node.nodeValue ?? "") === want ||
      normalizeSettingsText(el.textContent ?? "") === want
    ) {
      return el;
    }
  }
  return findLabelled(root, target.label);
}

/** The visible control under `root` whose `aria-label` is `label`. */
function findLabelled(root: HTMLElement, label: string): HTMLElement | null {
  const want = normalizeSettingsText(label);
  return (
    Array.from(root.querySelectorAll<HTMLElement>("[aria-label]")).find(
      (el) =>
        el.getClientRects().length > 0 &&
        normalizeSettingsText(el.getAttribute("aria-label") ?? "") === want
    ) ?? null
  );
}

/**
 * Scroll to the field and mark it for a moment (#1470). A card whose title the label is — Base
 * currency, a retention period — is marked whole, since the card *is* the setting; a heading over a
 * run of panels is marked alone, or the mark would light up the rest of the page with it.
 */
function markField(el: HTMLElement, root: HTMLElement, label: string) {
  const want = normalizeSettingsText(label);
  let marked = el;
  const card = el.parentElement?.closest("section, fieldset");
  if (
    card instanceof HTMLElement &&
    root.contains(card) &&
    normalizeSettingsText(card.textContent ?? "").startsWith(want)
  ) {
    marked = card;
  }
  scrollIntoView(marked, { block: "center" });
  // Restart the mark when the same field is picked again while it is still showing.
  marked.classList.remove(FIELD_FLASH);
  void marked.offsetWidth;
  marked.classList.add(FIELD_FLASH);
  marked.addEventListener("animationend", () => marked.classList.remove(FIELD_FLASH), {
    once: true,
  });
}

const FIELD_FLASH = "field-arrival-flash";

/**
 * The navigation (#1465): a vertical list beside the content, as in the Page template dialog
 * (#1453), with **every group always open** — the sidebar's sections collapse (#762), but a list a
 * collector opens to *find* something should not hide half of it. It scrolls on its own when the
 * window is short. The group headings speak in the sidebar's tints, so a group reads as the part of
 * the app it configures.
 *
 * The search above it (#1470) narrows the same list rather than opening a second one: the entries
 * that match keep their group and their place, and under each is the field or tab that matched,
 * which opens the page at it.
 */
function SettingsNav({
  activeKey,
  pathname,
  appVersion,
  appReleaseDate,
  query,
  onQuery,
  matches,
  onPick,
}: {
  activeKey: string;
  pathname: string;
  appVersion: string;
  appReleaseDate: string | null;
  query: string;
  onQuery: (query: string) => void;
  /** Null while nothing is typed: the whole list. */
  matches: SettingsMatch[] | null;
  onPick: (entry: SettingsEntryKey, field: SettingsFieldMatch | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const shownGroups = matches
    ? SETTINGS_GROUPS.filter((g) => matches.some((m) => m.entry.group === g.key))
    : SETTINGS_GROUPS;

  return (
    <nav
      aria-label="Settings"
      style={{
        flex: "0 0 13rem",
        position: "sticky",
        top: NAV_TOP,
        maxHeight: `calc(100vh - 2 * ${NAV_TOP})`,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <TextInput
        ref={inputRef}
        type="search"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // Clears first; a second Escape on an empty field leaves it.
            e.preventDefault();
            if (query) onQuery("");
            else inputRef.current?.blur();
          } else if (e.key === "Enter" && matches && matches.length > 0) {
            e.preventDefault();
            const first = matches[0];
            onPick(first.entry.key, first.fields[0] ?? null);
          }
        }}
        placeholder="Find a setting…"
        aria-label="Find a setting by name"
        autoComplete="off"
        style={{
          width: "100%",
          boxSizing: "border-box",
          marginBottom: "1rem",
          padding: "0.375rem 0.625rem",
          border: "1px solid var(--color-border-strong)",
          borderRadius: "0.375rem",
          fontSize: "0.875rem",
          color: "var(--color-text-primary)",
          background: "var(--color-bg-elevated)",
        }}
      />
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
        {matches && matches.length === 0 && (
          <p
            style={{
              margin: 0,
              padding: "0 0.75rem",
              fontSize: "0.8125rem",
              color: "var(--color-text-muted)",
            }}
          >
            No setting is called that.
          </p>
        )}
        {shownGroups.map((group, i) => (
          <SettingsNavGroup
            key={group.key}
            group={group}
            first={i === 0}
            activeKey={activeKey}
            pathname={pathname}
            matches={matches}
            onPick={onPick}
          />
        ))}
      </div>
      {/* The running build is not a setting of the collection (#1469), so it is a line at the foot
          of the list rather than a card among the settings. */}
      <p
        style={{
          margin: "0.75rem 0 0",
          padding: "0.75rem 0.75rem 0",
          borderTop: "1px solid var(--color-border)",
          fontSize: "0.75rem",
          color: "var(--color-text-muted)",
        }}
      >
        Stamporama <AppVersionLabel version={appVersion} releaseDate={appReleaseDate} />
      </p>
    </nav>
  );
}

function SettingsNavGroup({
  group,
  first,
  activeKey,
  pathname,
  matches,
  onPick,
}: {
  group: SettingsGroup;
  first: boolean;
  activeKey: string;
  pathname: string;
  matches: SettingsMatch[] | null;
  onPick: (entry: SettingsEntryKey, field: SettingsFieldMatch | null) => void;
}) {
  const router = useRouter();
  const { guard } = useLeaveGuard();
  // Outside the app's sections (General, System) the active row is the accent's, as Overview's and
  // the footer's are in the sidebar.
  const hue = group.tint ? `var(--color-tag-${group.tint})` : "var(--color-accent)";
  const plate = group.tint ? `var(--color-tag-${group.tint}-soft)` : "var(--color-bg-muted)";
  const rows = matches
    ? matches.filter((m) => m.entry.group === group.key)
    : settingsEntriesOf(group.key).map((entry) => ({ entry, fields: [] }));
  return (
    <div>
      <p
        style={{
          margin: 0,
          padding: `${first ? "0" : "1rem"} 0.75rem 0.375rem`,
          fontSize: "0.75rem",
          fontWeight: 700,
          textTransform: "uppercase",
          letterSpacing: "0.05em",
          color: group.tint ? hue : "var(--color-text-muted)",
        }}
      >
        {group.label}
      </p>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {rows.map(({ entry, fields }) => {
          const active = entry.key === activeKey;
          const href = `${pathname}${settingsSearch(new URLSearchParams(), entry.key, null)}`;
          return (
            <li key={entry.key}>
              <Link
                href={href}
                onClick={(e) => {
                  // A plain click leaves through the guard; a modified one opens a new tab and
                  // leaves nothing behind, so it goes straight through.
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  guard(() => router.push(href));
                }}
                aria-current={active ? "page" : undefined}
                style={{
                  display: "block",
                  padding: "0.375rem 0.75rem",
                  borderRadius: "0.375rem",
                  fontSize: "0.875rem",
                  fontWeight: active ? 600 : 400,
                  textDecoration: "none",
                  color: active ? hue : "var(--color-text-secondary)",
                  background: active ? plate : "transparent",
                  boxShadow: active ? `inset 2px 0 0 ${hue}` : undefined,
                }}
              >
                {entry.label}
              </Link>
              {fields.length > 0 && (
                <ul style={{ listStyle: "none", margin: "0 0 0.25rem", padding: 0 }}>
                  {fields.map((field) => (
                    <li key={`${field.part ?? ""}:${field.label}`}>
                      {/* A link as well as a pick: it is a place, so it opens in a new tab like
                          any other, and the click is what carries the collector to the field. */}
                      <Link
                        href={`${pathname}${settingsSearch(new URLSearchParams(), entry.key, field.part)}`}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                          e.preventDefault();
                          onPick(entry.key, field);
                        }}
                        style={{
                          display: "block",
                          padding: "0.1875rem 0.75rem 0.1875rem 1.5rem",
                          fontSize: "0.8125rem",
                          textDecoration: "none",
                          color: "var(--color-text-muted)",
                        }}
                      >
                        {field.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** What one entry holds — today's panels, unchanged, until each page's own issue reshapes it. */
function SettingsEntryBody({
  entryKey,
  part,
  collectionId,
  collectionName,
  baseCurrency,
  defaultLanguage,
  homeMarket,
  countUse,
  collectionSlug,
  initialAreas,
  titleLanguages,
  initialTree,
  initialConditions,
  initialFormats,
  initialFormatFactors,
  initialCertificateStatuses,
  initialSubtypes,
  initialFaults,
  initialAttributes,
  initialIssueFormats,
  initialStampSizePresets,
  initialTags,
  initialCollageTemplates,
  initialRefCardTemplates,
  initialRefSchemes,
  initialHawidStrips,
  initialAlbumTemplates,
  initialCarriers,
  initialPackingSupplies,
  envelopeSettings,
  initialColnectMappings,
  initialColnectConditionMappings,
  initialColnectListMappings,
  genericPlatforms,
  modulePlatforms,
  allegroConnection,
  allegroListingProfiles,
  allegroLearnedCategories,
  delcampeListingProfiles,
  delcampeLearnedCategories,
  facebookGroups,
  initialAssistantTokens,
  connectedApps,
  accountCollections,
  mcpUrl,
  accountUrl,
  mailSettings,
  aiSuggestions,
  auctionReminder,
  buyerInvitationTemplates,
  bidFloorPercent,
  bidCeilingPercent,
  bidFallbackPercent,
  closedOfferPhotoTtl,
  instanceClosedOfferPhotoTtlLabel,
  scanSheetTtl,
  instanceScanSheetTtlLabel,
  departedCopyPhotoTtl,
  instanceDepartedCopyPhotoTtlLabel,
  initialScanningProfiles,
  duplicateCatalogMode,
  valuationMethod,
  valuationMethodRoles,
  photoStorageBytes,
  storageCache,
}: SettingsScreenProps & { entryKey: string; part: string | null }) {
  switch (entryKey as SettingsEntryKey) {
    case "general":
      return (
        <CollectionSettingsPanel
          collectionId={collectionId}
          baseCurrency={baseCurrency}
          defaultLanguage={defaultLanguage}
          homeMarket={homeMarket}
          countUse={countUse}
        />
      );
    case "storage":
      return (
        <StorageSettingsPanel
          collectionId={collectionId}
          closedOfferPhotoTtl={closedOfferPhotoTtl}
          instanceClosedOfferPhotoTtlLabel={instanceClosedOfferPhotoTtlLabel}
          scanSheetTtl={scanSheetTtl}
          instanceScanSheetTtlLabel={instanceScanSheetTtlLabel}
          departedCopyPhotoTtl={departedCopyPhotoTtl}
          instanceDepartedCopyPhotoTtlLabel={instanceDepartedCopyPhotoTtlLabel}
          photoStorageBytes={photoStorageBytes}
          storageCache={storageCache}
        />
      );
    case "catalogs":
      return <CatalogPanel collectionId={collectionId} initialTree={initialTree} />;
    case "conditions":
      return (
        <>
          <ConditionsPanel
            collectionId={collectionId}
            initialConditions={initialConditions}
            titleLanguages={titleLanguages}
            defaultLanguage={defaultLanguage}
          />
          {/* What each condition says about the piece, for the AI's condition mark check (#3425). */}
          <ConditionTraitsCard collectionId={collectionId} conditions={initialConditions} />
        </>
      );
    case "certificates":
      return (
        <CertificateStatusesPanel
          collectionId={collectionId}
          initialStatuses={initialCertificateStatuses}
          titleLanguages={titleLanguages}
          defaultLanguage={defaultLanguage}
        />
      );
    case "formats":
      // Formats and their multipliers are one thing (#1469): a multiplier is a format's worth, set
      // per area and condition, so the two are tabs of one entry rather than two entries.
      return part === "multipliers" ? (
        <FormatFactorsPanel
          collectionId={collectionId}
          initialFactors={initialFormatFactors}
          // A format on cover or on piece has no prices of its own, so no multiplier (#2359).
          formats={initialFormats.filter((f) => !f.pieceKind)}
          conditions={initialConditions}
          areas={initialAreas}
        />
      ) : (
        <FormatsPanel
          collectionId={collectionId}
          initialFormats={initialFormats}
          titleLanguages={titleLanguages}
          defaultLanguage={defaultLanguage}
        />
      );
    case "faults":
      return (
        <FaultsPanel
          collectionId={collectionId}
          initialFaults={initialFaults}
          titleLanguages={titleLanguages}
          defaultLanguage={defaultLanguage}
        />
      );
    case "valuation-methods":
      // The default method (#2359) and each method's roles mapped to conditions (#2375), on one page.
      return (
        <ValuationMethodPanel
          collectionId={collectionId}
          initialMethod={valuationMethod}
          initialRoles={valuationMethodRoles}
          conditions={initialConditions}
        />
      );
    case "subtypes":
      return (
        <SubtypesPanel
          collectionId={collectionId}
          initialSubtypes={initialSubtypes}
          titleLanguages={titleLanguages}
          defaultLanguage={defaultLanguage}
        />
      );
    case "attributes": {
      // The four attribute dictionaries are one subject (#72) — what a catalogue says about a
      // stamp — so they are tabs of one entry. Keyed on the kind, so each tab is its own list.
      const kind = (STAMP_ATTRIBUTE_KINDS as readonly string[]).includes(part ?? "")
        ? (part as StampAttributeKind)
        : STAMP_ATTRIBUTE_KINDS[0];
      return (
        <AttributeDictionaryPanel
          key={kind}
          collectionId={collectionId}
          kind={kind}
          initialRows={initialAttributes[kind]}
          titleLanguages={titleLanguages}
          defaultLanguage={defaultLanguage}
        />
      );
    }
    case "issue-formats":
      return (
        <IssueFormatsPanel
          collectionId={collectionId}
          initialIssueFormats={initialIssueFormats}
          titleLanguages={titleLanguages}
          defaultLanguage={defaultLanguage}
        />
      );
    case "size-presets":
      // An entry of its own rather than a fifth tab of Attributes (#1469): a preset is a saved pair
      // of millimetres copied onto a stamp (#804; ADR-0048 §8), not a value a stamp refers to.
      return (
        <StampSizePresetsPanel collectionId={collectionId} initialPresets={initialStampSizePresets} />
      );
    case "duplicates":
      return (
        <DuplicatesPanel
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          initialMode={duplicateCatalogMode}
        />
      );
    case "scanning":
      return (
        <ScanningProfilesPanel collectionId={collectionId} initialProfiles={initialScanningProfiles} />
      );
    case "tags":
      return <TagsPanel collectionId={collectionId} initialTags={initialTags} />;
    case "album-templates":
      return (
        <AlbumTemplatesPanel collectionId={collectionId} initialTemplates={initialAlbumTemplates} />
      );
    case "hawid-stock":
      return <HawidStockPanel collectionId={collectionId} initialStrips={initialHawidStrips} />;
    case "ornaments":
      return <AlbumOrnamentsPanel collectionId={collectionId} />;
    case "refcards":
      return (
        <RefCardTemplatesPanel
          collectionId={collectionId}
          initialTemplates={initialRefCardTemplates}
        />
      );
    case "ref-numbering":
      return <RefSchemesPanel collectionId={collectionId} initialSchemes={initialRefSchemes} />;
    case "collages":
      return (
        <CollageTemplatesPanel
          collectionId={collectionId}
          initialTemplates={initialCollageTemplates}
        />
      );
    case "shipping":
      // Carriers and their rate lists are the collection's, tied to no platform (#491, #1909): a
      // carrier moves the parcel, tracks it and charges for it the same way whichever marketplace
      // it sold on. A platform only offers its buyers shipping options linked to a service here.
      return (
        <CarriersPanel
          collectionId={collectionId}
          initialCarriers={initialCarriers}
          packingSupplies={initialPackingSupplies}
          baseCurrency={baseCurrency}
        />
      );
    case "packing-supplies":
      return (
        <PackingSuppliesPanel
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          initialSupplies={initialPackingSupplies}
        />
      );
    case "envelopes":
      return (
        <EnvelopesPanel
          collectionId={collectionId}
          initial={envelopeSettings}
          envelopes={initialPackingSupplies.flatMap((s) => (s.envelope ? [s.envelope] : []))}
        />
      );
    case "platforms":
      return (
        <PlatformsPanel
          collectionId={collectionId}
          collectionSlug={collectionSlug}
          initialPlatforms={genericPlatforms}
        />
      );
    case "allegro":
      return (
        <AllegroSettingsBody
          part={part}
          collectionId={collectionId}
          platform={modulePlatforms[ALLEGRO_PLATFORM_MODULE]}
          connection={allegroConnection}
          profiles={allegroListingProfiles}
          categories={allegroLearnedCategories}
        />
      );
    case "delcampe":
      return (
        <DelcampeSettingsBody
          part={part}
          collectionId={collectionId}
          platform={modulePlatforms[DELCAMPE_PLATFORM_MODULE]}
          profiles={delcampeListingProfiles}
          categories={delcampeLearnedCategories}
        />
      );
    case "facebook":
      return (
        <FacebookSettingsBody
          part={part}
          collectionId={collectionId}
          platform={modulePlatforms[FACEBOOK_PLATFORM_MODULE]}
          groups={facebookGroups}
        />
      );
    case "philasearch":
      // The whole page (#742): a marketplace this collection only bids on needs nothing but its
      // platform (#1955).
      return (
        <ModulePlatformTab
          collectionId={collectionId}
          platform={modulePlatforms[PHILASEARCH_PLATFORM_MODULE]}
        />
      );
    case "direct":
      // The whole page (#2287): selling to one person needs nothing but its platform.
      return (
        <ModulePlatformTab
          collectionId={collectionId}
          platform={modulePlatforms[DIRECT_PLATFORM_MODULE]}
        />
      );
    case "condition-priorities":
      // Reads its own list client-side (#3125), being the same query the Goals screen's preset
      // picker reads.
      return <ConditionPrioritiesPanel collectionId={collectionId} />;
    case "certificate-requirements":
      // The same shape (#3171): its own list client-side, the query the goal editor's picker reads.
      return <CertificateRequirementsPanel collectionId={collectionId} baseCurrency={baseCurrency} />;
    case "bids":
      return (
        <BidRecommendationPanel
          collectionId={collectionId}
          bidFloorPercent={bidFloorPercent}
          bidCeilingPercent={bidCeilingPercent}
          bidFallbackPercent={bidFallbackPercent}
        />
      );
    case "auction-reminder":
      return <AuctionReminderPanel collectionId={collectionId} settings={auctionReminder} />;
    case "buyer-messages":
      return <BuyerMessagesPanel collectionId={collectionId} templates={buyerInvitationTemplates} />;
    case "colnect":
      return (
        <ColnectSettingsBody
          part={part}
          collectionId={collectionId}
          platform={modulePlatforms[COLNECT_PLATFORM_MODULE]}
          vendors={initialTree.map((v) => ({
            id: v.id,
            name: v.name,
            abbreviation: v.abbreviation,
          }))}
          catalogs={initialColnectMappings}
          conditions={initialColnectConditionMappings}
          attributes={colnectAttributeLists(initialAttributes, initialIssueFormats)}
          lists={initialColnectListMappings}
        />
      );
    case "assistant":
      return (
        <AssistantPanel
          collectionId={collectionId}
          collectionName={collectionName}
          initialTokens={initialAssistantTokens}
          connectedApps={connectedApps}
          accountCollections={accountCollections}
          mcpUrl={mcpUrl}
          accountUrl={accountUrl}
        />
      );
    case "ai-suggestions":
      return <AiSuggestionsPanel collectionId={collectionId} initialStatus={aiSuggestions} />;
    case "email":
      return <EmailPanel collectionId={collectionId} settings={mailSettings} />;
    default: {
      // Every entry has a body: a new one in `settings-nav.ts` without a case here does not compile.
      const unreachable: never = entryKey as never;
      return unreachable;
    }
  }
}
