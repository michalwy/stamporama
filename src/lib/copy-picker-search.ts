import { parseCatalogSearch } from "./catalog-number";
import { CATALOG_SCOPE_PARAM, parseCatalogScope } from "./catalog-search-scope";
import { readListSearchParams, readQuotedSearch } from "./search-fields";

// A copy picker's search box, asked on the **server** with the Copies list's own search (#2960).
//
// A picker that reads its pool whole and filters it in the browser (`copy-search.ts`) only ever
// searches what one read returns, and the reads are bounded: a sale's *Add copies* read the 1000
// oldest copies in stock and so could not find a copy entered later that the Copies list found at
// once. Sending the box as the Copies list sends it — the raw text, the catalogue number a typed
// prefix resolves to, and the catalogues a number is searched in (#2529) — lets `buildItemWhere`
// answer the same question for both.
//
// Pure (no React / Prisma): the hook that debounces the box lives beside the pickers
// (`use-copy-picker-search.ts`); the routes read the parameters back with `readCopyPickerSearchParams`
// — `readListSearchParams`, `catalogVendorId`, `catalogNumber` and `parseCatalogScope`, as
// `items/item-filters.ts` does.
//
// Every picker that reads this way (#2960 a sale's *Add copies*, #2963 a trade's *Add copies* and an
// offer's *Add set*) reads at most `COPY_PICKER_BOUND` matches and answers `truncated` when it cut some.

/** How many copies a server-searched picker reads at most (#2960, #2963). */
export const COPY_PICKER_BOUND = 1000;

/** The search as a picker's route reads it back and hands it to `listItemsPaginated`: the text
 *  (`searchExact` when typed in double quotes, #2545), a catalogue number parsed from a typed prefix,
 *  and the catalogues a number is searched in (#2529). */
export interface CopyPickerServerSearch {
  search?: string;
  searchExact?: true;
  catalogVendorId?: string;
  catalogNumber?: string;
  catalogScope?: string[];
}

/** Read a picker's search off its query string, as the Copies list's route reads its own. */
export function readCopyPickerSearchParams(sp: URLSearchParams): CopyPickerServerSearch {
  const scope = parseCatalogScope(sp.get(CATALOG_SCOPE_PARAM));
  return {
    ...readListSearchParams(sp),
    ...(sp.get("catalogVendorId") ? { catalogVendorId: sp.get("catalogVendorId")! } : {}),
    ...(sp.get("catalogNumber") ? { catalogNumber: sp.get("catalogNumber")! } : {}),
    ...(scope ? { catalogScope: scope } : {}),
  };
}

/** The search a picker sends; every field absent is no search. */
export interface CopyPickerSearch {
  /** The text as typed, double quotes included — the route takes them off (#2545). */
  search?: string;
  catalogVendorId?: string;
  catalogNumber?: string;
  /** The ticked catalogues, only while they narrow and only with a search, as the Copies list sends them. */
  catalogScope?: string[];
}

/**
 * The search for what is in the box — built exactly as the Copies list builds its own
 * (`inventory-list-panel.tsx`): the catalogue number read without an exact search's quotes, and the
 * scope sent only beside a search, so an empty box asks what it always asked.
 */
export function copyPickerSearch(
  raw: string,
  vendors: readonly { id: string; abbreviation: string }[],
  catalogScope: readonly string[] | undefined
): CopyPickerSearch {
  const search = raw.trim();
  if (!search) return {};
  const parsed = parseCatalogSearch(readQuotedSearch(search).text, vendors);
  return {
    search,
    ...(parsed.vendorId ? { catalogVendorId: parsed.vendorId } : {}),
    ...(parsed.number ? { catalogNumber: parsed.number } : {}),
    ...(catalogScope ? { catalogScope: [...catalogScope] } : {}),
  };
}

/** Write the search onto a picker's query string, under the names the Copies list's routes read. */
export function appendCopyPickerSearchParams(params: URLSearchParams, s: CopyPickerSearch): void {
  if (s.search) params.set("search", s.search);
  if (s.catalogVendorId) params.set("catalogVendorId", s.catalogVendorId);
  if (s.catalogNumber) params.set("catalogNumber", s.catalogNumber);
  if (s.catalogScope) params.set(CATALOG_SCOPE_PARAM, s.catalogScope.join(","));
}
