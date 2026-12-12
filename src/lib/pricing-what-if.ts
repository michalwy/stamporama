// *What if* on the editor's live test (#2952): the tested offer's figures with some typed over. Pure —
// nothing here touches the offer; the typed figures live on the screen and go nowhere else.

import { COLNECT_FIGURES, type ColnectPricingState, type PricingFacts, type PricingFigure } from "./pricing-strategy";

/** What the collector typed over the tested offer. A figure set to null was cleared: tried as
 *  *missing*. */
export interface PricingWhatIf {
  figures: Partial<Record<PricingFigure, string | null>>;
  colnect?: ColnectPricingState;
  isSet?: boolean;
}

export const NO_WHAT_IF: PricingWhatIf = { figures: {} };

export function hasWhatIf(whatIf: PricingWhatIf): boolean {
  return Object.keys(whatIf.figures).length > 0 || whatIf.colnect !== undefined || whatIf.isSet !== undefined;
}

/** The Colnect market's states as the live test's dropdown names them. */
export const COLNECT_STATE_LABEL: Record<ColnectPricingState, string> = {
  "not-colnect": "not an offer on Colnect",
  "not-linked": "a stamp is not linked",
  "variant-unknown": "variant not known yet",
  "not-read": "not read yet",
  unclear: "condition has no single grade",
  "no-offers": "no offers",
  "some-stamps": "offers for some stamps only",
  "every-stamp": "offers for every stamp",
};

export const COLNECT_STATES = Object.keys(COLNECT_STATE_LABEL) as ColnectPricingState[];

function hasColnectFigures(state: ColnectPricingState): boolean {
  return state === "some-stamps" || state === "every-stamp";
}

/** Whether the Colnect figures can be typed: not while a state with no offers to speak of was chosen,
 *  which would drop them again ({@link applyPricingWhatIf}). */
export function canTypeColnectFigures(whatIf: PricingWhatIf): boolean {
  return whatIf.colnect === undefined || hasColnectFigures(whatIf.colnect);
}

/** An offer with nothing known of it — what the live test runs on when there is no offer to choose,
 *  every figure the collector's to type. */
export const MADE_UP_OFFER_FACTS: PricingFacts = {
  figures: {
    minimum: null,
    catalogue: null,
    estimated: null,
    market: null,
    colnectLowest: null,
    colnectSecondLowest: null,
    colnectMedian: null,
    cost: null,
    current: null,
  },
  colnect: "not-read",
  isSet: false,
};

/** What was typed into a figure's field as the facts hold it: two decimals, or null for an empty
 *  field. Undefined for something that is not an amount — the field then changes nothing. */
export function typedFigure(text: string): string | null | undefined {
  const value = text.trim().replace(",", ".");
  if (value === "") return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) return undefined;
  return Number(value).toFixed(2);
}

/**
 * The facts a strategy is tried on: the offer's own, with what was typed over them.
 *
 * The Colnect state and its figures are kept telling one story, as they do on a real offer: a
 * Colnect figure typed over an offer whose market is not known makes it *offers for every stamp*
 * unless a state was chosen, and a state with no offers to speak of has no Colnect figures whatever
 * was typed. A lowest typed over a single stamp's is measured against that stamp's other offers when
 * the outlier question is tried (#3039).
 */
export function applyPricingWhatIf(facts: PricingFacts, whatIf: PricingWhatIf): PricingFacts {
  const typedColnect = COLNECT_FIGURES.some((figure) => (whatIf.figures[figure] ?? null) !== null);
  const colnect =
    whatIf.colnect ?? (typedColnect && !hasColnectFigures(facts.colnect) ? "every-stamp" : facts.colnect);
  const figures = { ...facts.figures, ...whatIf.figures };
  let colnectStamps = facts.colnectStamps;
  if (!hasColnectFigures(colnect)) {
    for (const figure of COLNECT_FIGURES) figures[figure] = null;
    colnectStamps = [];
  } else if (colnectStamps?.length === 1 && figures.colnectLowest !== null) {
    colnectStamps = [{ ...colnectStamps[0], lowest: figures.colnectLowest }];
  }
  return {
    figures,
    colnect,
    isSet: whatIf.isSet ?? facts.isSet,
    ...(colnectStamps !== undefined ? { colnectStamps } : {}),
  };
}
