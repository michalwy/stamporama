// What a catalogue's stamps sell for, as a percent of its prices, as the agent API answers it (#3776):
// the settings pane's two lines, the manual percentage and the learned one. Pure, no Prisma import.

import { parseCataloguePercent } from "../manual-percentage";
import { MIN_RATIO_SAMPLE, ratioPercentOf } from "../realization-ratio";
import { compact } from "./collection-reads";
import { invalidRequest } from "./errors";

/** The `percent` value that clears the manual percentage. */
const NO_PERCENT = "none";

/** What the catalogue's own recorded results say. */
export interface AgentLearnedPercentage {
  readonly percent: number;
  /** How many recorded results it is the median of. */
  readonly results: number;
  /** Whether it is used instead of a manual percentage, which takes three results. */
  readonly used: boolean;
}

export interface AgentCataloguePercentage {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
  /** The catalogue's own manual percentage; absent when it has none and its vendor's applies. */
  readonly manualPercent?: number;
  /** Absent while nothing has been recorded against the catalogue. */
  readonly learned?: AgentLearnedPercentage;
}

export interface AgentVendorPercentages {
  readonly id: string;
  readonly name: string;
  readonly abbreviation: string;
  /** What each of its catalogues without one of its own inherits; absent when the vendor has none. */
  readonly manualPercent?: number;
  readonly catalogs: readonly AgentCataloguePercentage[];
}

/** One vendor of the settings tree, narrowed to what the answer carries. */
export interface VendorPercentagesSource {
  readonly id: string;
  readonly name: string;
  readonly abbreviation: string;
  readonly manualPercent: number | null;
  readonly catalogNames: readonly {
    readonly id: string;
    readonly name: string;
    readonly currency: string;
    readonly manualPercent: number | null;
    readonly learnedRatio?: { readonly ratio: number | null; readonly n: number };
  }[];
}

export function agentVendorPercentages(vendor: VendorPercentagesSource): AgentVendorPercentages {
  return compact({
    id: vendor.id,
    name: vendor.name,
    abbreviation: vendor.abbreviation,
    manualPercent: vendor.manualPercent ?? undefined,
    catalogs: vendor.catalogNames.map((book) =>
      compact({
        id: book.id,
        name: book.name,
        currency: book.currency,
        manualPercent: book.manualPercent ?? undefined,
        learned: learnedPercentage(book.learnedRatio),
      })
    ),
  });
}

function learnedPercentage(
  learned: { readonly ratio: number | null; readonly n: number } | undefined
): AgentLearnedPercentage | undefined {
  if (!learned || learned.ratio === null) return undefined;
  return {
    percent: ratioPercentOf(learned.ratio, "catalogue"),
    results: learned.n,
    used: learned.n >= MIN_RATIO_SAMPLE,
  };
}

/** The `percent` of a write, by the settings field's own rules; null for `none`. */
export function readPercentParam(value: string): number | null {
  if (value.trim().toLowerCase() === NO_PERCENT) return null;
  const percent = parseCataloguePercent(value);
  if (typeof percent === "number") return percent;
  throw invalidRequest(
    `"percent" must be a percent of the catalogue price from 0.01 to 10000, such as "15" or "6.5", or "none" to clear it. Nothing was changed.`
  );
}
