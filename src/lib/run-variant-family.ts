/**
 * The stamp in a run of one stamp and the variants it could be told apart into (#3407).
 *
 * The run's *Which one is it?* line offers the stamp's **family**: the nearest ancestor that is not
 * itself a variant (the umbrella), then every variant-kind stamp under it, in the issue tree's own
 * order. A stamp whose family is only itself offers no line. *Add variants…* adds under the stamp in
 * hand — or, when that stamp is itself a variant, under its parent, so a missing sibling (`1144b`
 * beside `1144a`) is added where it belongs.
 *
 * Pure: it reads the issue members the run already holds, nothing else.
 */

export interface VariantFamilyNode {
  stampId: string;
  parentId: string | null;
  /** Effective `actsAsVariant` (ADR-0010 §3): the stamp is a variant of its parent. */
  actsAsVariant: boolean;
}

export interface VariantFamilyMember {
  stampId: string;
  /** 0 for the umbrella, 1 for its variants, deeper for a variant's own variants. */
  depth: number;
}

/** Whether a stamp is a variant of a parent the members hold. */
function isVariantChild(node: VariantFamilyNode, byId: ReadonlyMap<string, VariantFamilyNode>) {
  return node.actsAsVariant && node.parentId !== null && byId.has(node.parentId);
}

/**
 * The stamp's family, umbrella first, then its variants depth-first in the members' order — or null
 * when the stamp is not among the members or has no variant to choose between.
 */
export function runVariantFamily(
  members: readonly VariantFamilyNode[],
  stampId: string,
): VariantFamilyMember[] | null {
  const byId = new Map(members.map((m) => [m.stampId, m]));
  const start = byId.get(stampId);
  if (!start) return null;
  // Up to the umbrella. The seen set guards against a malformed cycle.
  let root: VariantFamilyNode = start;
  const seen = new Set<string>([root.stampId]);
  while (isVariantChild(root, byId)) {
    const parent: VariantFamilyNode = byId.get(root.parentId!)!;
    if (seen.has(parent.stampId)) break;
    seen.add(parent.stampId);
    root = parent;
  }
  const childrenOf = new Map<string, VariantFamilyNode[]>();
  for (const m of members) {
    if (!isVariantChild(m, byId)) continue;
    const list = childrenOf.get(m.parentId!) ?? [];
    list.push(m);
    childrenOf.set(m.parentId!, list);
  }
  const family: VariantFamilyMember[] = [];
  const visited = new Set<string>();
  const walk = (node: VariantFamilyNode, depth: number) => {
    if (visited.has(node.stampId)) return;
    visited.add(node.stampId);
    family.push({ stampId: node.stampId, depth });
    for (const child of childrenOf.get(node.stampId) ?? []) walk(child, depth + 1);
  };
  walk(root, 0);
  return family.length > 1 ? family : null;
}

/** The stamp *Add variants…* adds under: the stamp in hand, or its parent when it is a variant. */
export function addVariantsParentId(
  members: readonly VariantFamilyNode[],
  stampId: string,
): string {
  const byId = new Map(members.map((m) => [m.stampId, m]));
  const node = byId.get(stampId);
  return node && isVariantChild(node, byId) ? node.parentId! : stampId;
}
