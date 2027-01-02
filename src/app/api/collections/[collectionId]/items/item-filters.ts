import type { ItemListFiltersPaginated } from "@/lib/holdings/copy-list";
import { CATALOG_SCOPE_PARAM, parseCatalogScope } from "@/lib/catalog-search-scope";
import { isDeliveryState } from "@/lib/delivery-state";
import { tagFilterFromParams } from "@/lib/tag-filter";
import { faultFilterFromParams } from "@/lib/fault-filter";
import { asMultiStampFilter, asPieceFilter } from "@/lib/multi-stamp";
import { asCompletenessFilter } from "@/lib/completeness-filter";
import { asHeldFilter, readHeldSplit } from "@/lib/held-filter";
import { readYearFilter } from "@/lib/list-area-year-filter";
import { readGoalFilterParams } from "@/lib/collecting-goal-mark-rules";
import { parseSearchFields, readListSearchParams, SEARCH_FIELDS_PARAM } from "@/lib/search-fields";
import { COPY_SEARCH_FIELD_KEYS } from "@/lib/copy-search-fields";
import { isHoldingState, type HoldingState } from "@/lib/copy-card-states";
import { ISSUE_FORMAT_FILTER_PARAM } from "@/lib/issue-format-filter";

/** Only an explicit "true" narrows to that disposition; absence / any other value means the filter
 * is off (show all), matching the default "show all copies". */
export function boolParam(value: string | null): boolean | undefined {
  return value === "true" ? true : undefined;
}

/**
 * A multi-value filter (#425, #427), comma-separated as `areaIds` already is — a list because the
 * control is a multi-select, and a group addressing its own members simply sends the one value it
 * grouped on. An all-blank value is no filter rather than an unmatchable empty set, so a link
 * carrying a cleared parameter shows the list instead of an empty screen.
 */
export function readCsvParam(sp: URLSearchParams, key: string): string[] | undefined {
  const raw = sp.get(key);
  if (!raw) return undefined;
  const values = raw.split(",").map((s) => s.trim()).filter(Boolean);
  return values.length > 0 ? values : undefined;
}

/** The conditions in scope (#425). */
export function readConditionIds(sp: URLSearchParams): string[] | undefined {
  return readCsvParam(sp, "conditionIds");
}

/**
 * The delivery states in scope (#272, #427). Unrecognised values are **dropped** rather than passed
 * through, so a stale link narrows to the states it does name — or, once nothing is left, shows the
 * whole list rather than an empty screen.
 */
export function readDeliveryStates(sp: URLSearchParams): string[] | undefined {
  const values = readCsvParam(sp, "deliveryStates")?.filter(isDeliveryState);
  return values && values.length > 0 ? values : undefined;
}

/**
 * The Copies list's filter set, read off a query string. Shared by the flat list and the duplicate
 * groups (#372) so the two can never disagree about which copies are in scope — grouping narrows
 * the *same* set the list shows, it just collapses it.
 */
export function readItemFilters(sp: URLSearchParams): ItemListFiltersPaginated {
  const areaIdsParam = sp.get("areaIds");
  return {
    // The collector's own labels (#1182), with the mode the link carries. Read through the one
    // parser the panel and the other two lists' routes use, so *any* and *all* cannot come to mean
    // different things on different screens.
    ...tagFilterFromParams(sp),
    // The copy's faults (#1557): any of the ticked ones, `none` for the copies with no fault.
    ...faultFilterFromParams(sp),
    conditionIds: readConditionIds(sp),
    certificateStatusIds: readCsvParam(sp, "certificateStatusIds"),
    formatIds: readCsvParam(sp, "formatIds"),
    subtypeIds: readCsvParam(sp, "subtypeIds"),
    issueFormatIds: readCsvParam(sp, ISSUE_FORMAT_FILTER_PARAM),
    deliveryStates: readDeliveryStates(sp),
    areaIds: areaIdsParam ? areaIdsParam.split(",") : undefined,
    // The text, unquoted, and whether it was typed in double quotes to match exactly (#2545).
    ...readListSearchParams(sp),
    catalogVendorId: sp.get("catalogVendorId") || undefined,
    catalogNumber: sp.get("catalogNumber") || undefined,
    catalogScope: parseCatalogScope(sp.get(CATALOG_SCOPE_PARAM)),
    // The fields the search box was narrowed to beside it (#2238); absent is every field.
    searchFields: parseSearchFields(sp.get(SEARCH_FIELDS_PARAM), COPY_SEARCH_FIELD_KEYS),
    stampId: sp.get("stampId") || undefined,
    // A stamp's whole family at once (#2282) — `stampId`'s plural, the copy page's Other copies.
    stampIds: readCsvParam(sp, "stampIds"),
    // …less the copy whose page it is (#2282), so a chip's count never includes it.
    excludeIds: readCsvParam(sp, "excludeIds"),
    issueId: sp.get("issueId") || undefined,
    checklistId: sp.get("checklistId") || undefined,
    locationId: sp.get("locationId") || undefined,
    // "This location only" (#385) — absent means #56's subtree, the default.
    locationExact: boolParam(sp.get("locationExact")),
    // The exact in-location ref a filing group addresses (#421); `"none"` is the unlabelled bucket.
    locationRef: sp.get("locationRef") || undefined,
    // One year, the no-year bucket, or a decade as a span (#1401) — the one parser every Copies route
    // reads the year with. It reads catalogue numbers too (#3822), where the rail stands on those.
    ...readYearFilter(sp.get("year")),
    // The Goal filter (#3128), beside the rail's area and years.
    goal: readGoalFilterParams(sp),
    inCollection: boolParam(sp.get("inCollection")),
    forSale: boolParam(sp.get("forSale")),
    forTrade: boolParam(sp.get("forTrade")),
    noPhotos: boolParam(sp.get("noPhotos")),
    // Its opposite (#2491): the copies with a photo.
    withPhotos: boolParam(sp.get("withPhotos")),
    missingCatalogValue: boolParam(sp.get("missingCatalogValue")),
    // An umbrella copy or one with a candidate set (#1651).
    variantToSettle: boolParam(sp.get("variantToSettle")),
    // Written through the agent API and not yet confirmed by the collector (#2985).
    toReview: boolParam(sp.get("toReview")),
    // The copies that might be this stamp, or have a candidate in this issue (#1651).
    possibleStampId: sp.get("possibleStampId") || undefined,
    possibleIssueId: sp.get("possibleIssueId") || undefined,
    notOfferedPlatformId: sp.get("notOfferedPlatformId") || undefined,
    // On no open offer, on any platform (#2338).
    notOnOpenOffer: boolParam(sp.get("notOnOpenOffer")),
    // The review read (#506): the copies set aside on this platform.
    excludedPlatformId: sp.get("excludedPlatformId") || undefined,
    // Copies that have **left** are hidden from the inventory list by default — sold (#207), and
    // given to a partner in a closed trade (#644) — and one `includeGone=true` shows both again:
    // two toggles for one question would be a second thing to remember to press.
    excludeGone: boolParam(sp.get("includeGone")) || readHoldingStates(sp) ? undefined : true,
    // Copies no longer held are hidden the same way (#395) — the list answers "what do I have".
    includeDisposed: boolParam(sp.get("includeDisposed")),
    // Or the states asked for by name (#2281), replacing both defaults: the Copies card's chips ask
    // *which* copies they want, held ones included or not.
    holdingStates: readHoldingStates(sp),
    // For or against the multi-stamp copies (#748). An unrecognised value is no filter, so a stale
    // link shows the list rather than an empty screen.
    multiStamp: asMultiStampFilter(sp.get("multiStamp")),
    // For or against the pieces (#2383) — a grouped list's member reads, never the bar.
    piece: asPieceFilter(sp.get("piece")),
    // The issue's completeness (#1884). It needs the specialised-checklist switch beside it, which is
    // a cookie and so is the route's to read — `withCompletenessSwitch` — not this parser's.
    complete: asCompletenessFilter(sp.get("complete")),
    // How many times a stamp is held (#1932), and the stacks it counts: the *Split by …* switches
    // when the list is grouped by duplicates, and — for a group's members — the list's own filters,
    // so a stamp held in two places is still held twice when one place's copies are read.
    ...readHeldFilter(sp),
  };
}

/** The holding states asked for (#2281), comma-separated. Unrecognised values are dropped, and none
 *  left is no filter — the defaults — rather than an unmatchable empty set. */
export function readHoldingStates(sp: URLSearchParams): HoldingState[] | undefined {
  const values = readCsvParam(sp, "holdingStates")?.filter(isHoldingState);
  return values && values.length > 0 ? values : undefined;
}

/** {@link readItemFilters}' *Held* half (#1932) — nothing at all while the filter is off. */
function readHeldFilter(
  sp: URLSearchParams
): Pick<ItemListFiltersPaginated, "held" | "heldAxes" | "heldScope"> {
  const held = asHeldFilter(sp.get("held"));
  if (!held) return {};
  return {
    held,
    heldAxes: readHeldSplit(sp.get("heldSplit")),
    ...(sp.has("heldWithin")
      ? { heldScope: readItemFilters(new URLSearchParams(sp.get("heldWithin") ?? "")) }
      : {}),
  };
}

/**
 * The area rail's filter set (#843): the list's own, less the area selection, so each area's count
 * is what selecting it would list. Read through {@link readItemFilters} rather than beside it — the
 * route had its own copy of the parser, which never learned the tag filter (#1182) or *this location
 * only* (#385), so a tagged list's rail counted every tag's copies (#1404).
 */
export function readAreaFacetFilters(sp: URLSearchParams): Omit<ItemListFiltersPaginated, "areaIds"> {
  const filters = readItemFilters(sp);
  delete filters.areaIds;
  return filters;
}

/** The year rail's filter set (#142): the list's own, less the year — one year, the no-year bucket,
 *  a decade's span or the numbers it stands on instead (#3822) alike — for the reason
 *  {@link readAreaFacetFilters} gives. */
export function readYearFacetFilters(
  sp: URLSearchParams
): Omit<ItemListFiltersPaginated, "year" | "yearFrom" | "yearTo" | "numbers"> {
  const filters = readItemFilters(sp);
  delete filters.year;
  delete filters.yearFrom;
  delete filters.yearTo;
  delete filters.numbers;
  return filters;
}
