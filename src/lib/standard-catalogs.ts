/**
 * The usual stamp catalogues, offered by *Load standard catalogs* on Settings → Catalogs (#3607):
 * five vendors and their main books, with the currency each book prices in. **No editions and no
 * prices** — which years a collector owns is theirs to say.
 *
 * A title is written as its publisher prints it. The abbreviations are what a numbering reads best
 * with rather than anything the publishers state: `Mi`, `Sn`, `Sg` and `Yt` are the ones Colnect
 * prints beside its numbers, `Fi` the one the app has always used for Fischer.
 *
 * Loaded rows are ordinary rows from then on. Nothing links them back here, so changing this list
 * changes no collection.
 */
export interface StandardCatalogVendor {
  name: string;
  abbreviation: string;
  /** Every book of a vendor prices in the one currency. */
  currency: string;
  books: readonly string[];
}

export const STANDARD_CATALOGS: readonly StandardCatalogVendor[] = [
  {
    name: "Fischer",
    abbreviation: "Fi",
    currency: "PLN",
    books: ["Katalog Polskich Znaków Pocztowych, tom I", "Katalog Polskich Znaków Pocztowych, tom II"],
  },
  {
    name: "Michel",
    abbreviation: "Mi",
    currency: "EUR",
    books: [
      "Deutschland",
      "Deutschland-Spezial - Band 1",
      "Deutschland-Spezial - Band 2",
      "Deutschland-Spezial - Band 3",
      "Europa 1 - Alpenländer",
      "Europa 2 - Mitteleuropa",
      "Europa 3 - Westeuropa",
      "Europa 4 - Iberische Halbinsel",
      "Europa 5 - Apenninen-Halbinsel",
      "Europa 6 - Westlicher Balkan",
      "Europa 7 - Südlicher Balkan",
      "Europa 8 - Südosteuropa",
      "Europa 9 - Mittelmeerländer",
      "Europa 10 - Skandinavien",
      "Europa 11 - Baltikum und Finnland",
      "Europa 12 - Benelux",
      "Europa 13 - Britische Inseln",
      "Europa 14 - Kanalinseln und Man",
      "Europa 15 - Osteuropa",
      "Europa 16 - Russland und Sowjetunion",
    ],
  },
  {
    name: "Scott",
    abbreviation: "Sn",
    currency: "USD",
    books: [
      "Volume 1 - US, Countries A-B",
      "Volume 2 - Countries C-F",
      "Volume 3 - Countries G-I",
      "Volume 4 - Countries J-M",
      "Volume 5 - Countries N-Sam",
      "Volume 6 - Countries San-Z",
    ],
  },
  {
    name: "Stanley Gibbons",
    abbreviation: "Sg",
    currency: "GBP",
    books: [
      "Commonwealth & British Empire Stamps 1840-1970",
      "Great Britain Concise",
      "Collect British Stamps",
      "Stamps of the World",
    ],
  },
  {
    name: "Yvert et Tellier",
    abbreviation: "Yt",
    currency: "EUR",
    books: [
      "Tome 1 - Timbres de France",
      "Tome 1bis - Timbres de Monaco et des TOM",
      "Colonies françaises et bureaux français à l'étranger",
      "Europe - Volume 1 (A à B)",
      "Europe - Volume 2 (C à G)",
      "Europe - Volume 3 (H à P)",
      "Europe - Volume 4 (P à R)",
      "Europe - Volume 5 (S à Y)",
    ],
  },
];

/** What the collector ticked: the vendors by name, each with the books to create under it. */
export interface StandardCatalogPick {
  vendor: string;
  books: string[];
}

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Whether the collection already has this vendor: **its name or its abbreviation, in any case**. A
 * vendor that is there is left exactly as it is and gains none of the books it lacks — titles typed
 * by hand differ too much (*Band I*, *Band 1*) to tell a missing book from one written differently.
 */
export function hasStandardVendor(
  existing: readonly { name: string; abbreviation: string }[],
  vendor: StandardCatalogVendor
): boolean {
  return existing.some(
    (e) => sameText(e.name, vendor.name) || sameText(e.abbreviation, vendor.abbreviation)
  );
}

/**
 * What a pick stands for, in the set's own order and words, or null when it names anything the set
 * does not hold. A vendor with no book ticked is not loaded. The argument comes from the browser, so
 * its shape is checked too.
 */
export function resolveStandardPicks(picks: unknown): StandardCatalogVendor[] | null {
  if (!Array.isArray(picks)) return null;
  const chosen = new Map<string, Set<string>>();
  for (const pick of picks as Partial<StandardCatalogPick>[]) {
    const vendor = STANDARD_CATALOGS.find((v) => v.name === pick?.vendor);
    if (!vendor || !Array.isArray(pick.books)) return null;
    if (!pick.books.every((book) => vendor.books.includes(book))) return null;
    chosen.set(vendor.name, new Set([...(chosen.get(vendor.name) ?? []), ...pick.books]));
  }
  return STANDARD_CATALOGS.map((vendor) => ({
    ...vendor,
    books: vendor.books.filter((book) => chosen.get(vendor.name)?.has(book)),
  })).filter((vendor) => vendor.books.length > 0);
}
