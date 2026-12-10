"use client";

import { useMemo } from "react";
import { copyPickerSearch, type CopyPickerSearch } from "@/lib/copy-picker-search";
import { useDebouncedValue } from "./autocomplete";
import { useCatalogSearchScope } from "./catalog-search-scope";

/**
 * A copy picker's search box as the server is asked it (#2960): debounced, so a word typed is one
 * read rather than one per letter, and parsed as the Copies list parses its own box — a typed
 * catalogue prefix and the shared catalogue scope (#2529) included. See `copy-picker-search.ts`.
 */
export function useCopyPickerSearch(raw: string): CopyPickerSearch {
  const debounced = useDebouncedValue(raw.trim());
  const { vendors, scope } = useCatalogSearchScope();
  return useMemo(() => copyPickerSearch(debounced, vendors, scope), [debounced, vendors, scope]);
}
