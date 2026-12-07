/**
 * The rule behind *clicking a list row opens that record's page* (#1591), kept free of the DOM so it
 * can be tested on its own (`shared/row-open.tsx` feeds it real elements).
 *
 * A click is the row's own only when **both ends of it** are: the browser fires `click` on the
 * nearest common ancestor of the press and the release, so a press inside a price input dragged out
 * over the row to select the old price lands a `click` on the row itself (#2865). The press has to
 * pass the same test as the release.
 */

/** The slice of an `Element` the rule reads. */
export interface RowClickNode {
  matches(selector: string): boolean;
  readonly parentElement: RowClickNode | null;
}

/** Everything on a row that means something else when clicked. */
export const ROW_CONTROL =
  'a, button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="menuitem"], [role="checkbox"], [contenteditable="true"]';

/**
 * Whether `target`, inside `row`, is a spot on the row itself: not on (or in) an interactive control
 * and not in an overlay (`isOverlay` — `position: fixed` in the browser) the row drew in place.
 * `contains` is the row's own `contains`: a target outside it (a portaled dialog) is never the row's.
 */
export function pointIsTheRows<N extends RowClickNode>(
  row: N,
  target: N | null,
  contains: (node: N) => boolean,
  isOverlay: (node: N) => boolean,
): boolean {
  if (!target || !contains(target)) return false;
  for (
    let el: N | null = target;
    el && el !== row;
    el = el.parentElement as N | null
  ) {
    if (el.matches(ROW_CONTROL)) return false;
    if (isOverlay(el)) return false;
  }
  return true;
}

/**
 * Whether a click was the row's own. `pressTarget` is where the button went down for this click,
 * or `null` when the click had no press of its own (a keyboard or scripted click) — then only the
 * release is judged. `textSelected` is whether the click ended a text selection.
 */
export function clickIsTheRowsRule<N extends RowClickNode>(input: {
  row: N;
  releaseTarget: N | null;
  pressTarget: N | null;
  contains: (node: N) => boolean;
  isOverlay: (node: N) => boolean;
  textSelected: boolean;
}): boolean {
  const { row, releaseTarget, pressTarget, contains, isOverlay, textSelected } =
    input;
  if (!pointIsTheRows(row, releaseTarget, contains, isOverlay)) return false;
  if (pressTarget && !pointIsTheRows(row, pressTarget, contains, isOverlay))
    return false;
  return !textSelected;
}
