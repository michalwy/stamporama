/**
 * The disposition a piece is given while it is identified (#2881): *In collection* on its own, or
 * any of *For sale* and *For trade*. A piece being identified either goes to the collection or is
 * surplus, so turning *In collection* on clears the other two, and turning either of those on
 * clears *In collection*. *For sale* and *For trade* still combine.
 *
 * Only the identification flow (the condition step and the issue run) applies this; a copy already
 * held can still carry any combination elsewhere.
 */
export type DispositionFlags = {
  inCollection: boolean;
  forSale: boolean;
  forTrade: boolean;
};

export type DispositionFlag = keyof DispositionFlags;

/** `values` with `flag` set to `on`, and the flags that exclude it cleared when it is turned on. */
export function toggleIdentifyDisposition(
  values: DispositionFlags,
  flag: DispositionFlag,
  on: boolean,
): DispositionFlags {
  const next = { ...values, [flag]: on };
  if (!on) return next;
  if (flag === "inCollection")
    return { ...next, forSale: false, forTrade: false };
  return { ...next, inCollection: false };
}

/** A remembered disposition read back for identification: one that combined *In collection* with
 * another flag, written before #2881, keeps *In collection* alone. */
export function exclusiveIdentifyDisposition(
  values: DispositionFlags,
): DispositionFlags {
  return values.inCollection
    ? { inCollection: true, forSale: false, forTrade: false }
    : values;
}
