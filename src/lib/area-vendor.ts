import type { CollectionAreaData, AreaCatalogEntry } from "./areas";
import type { ItemListItem } from "./holdings/copy-list";
import { primaryCatalogNumber } from "./copy-sort";
import { formatCatalogNumber, type ResolvedCatalogPrefix } from "./catalog-number";

// Pure per-area catalog-vendor resolution, shared by the UI (stamp/issue/copy rows) and the
// server-side lot-intake reads (#172). An area inherits its ancestors' catalog vendors and
// its nearest ancestor's declared primary vendor. No React / Prisma so it runs on both sides.

/** The areas by id, built once for each list of them: every area asks for its chain several times, and
 *  building this each time was most of what the vendor maps of a few hundred areas cost (#3772). */
const byIdOf = new WeakMap<CollectionAreaData[], Map<string, CollectionAreaData>>();

function areasById(areas: CollectionAreaData[]): Map<string, CollectionAreaData> {
  let byId = byIdOf.get(areas);
  if (!byId) byIdOf.set(areas, (byId = new Map(areas.map((a) => [a.id, a]))));
  return byId;
}

/** The area and each of its ancestors, nearest first. Shared by the two walks below so they cannot
 * disagree about the chain or its depth guard. */
function areaChain(areas: CollectionAreaData[], areaId: string): CollectionAreaData[] {
  const byId = areasById(areas);
  const chain: CollectionAreaData[] = [];
  let current = byId.get(areaId);
  let depth = 0;
  while (current && depth < 50) {
    chain.push(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
    depth++;
  }
  return chain;
}

/**
 * The prefix one (area, vendor) pair carries (#675): walk toward the root and stop at the **first
 * area that states one** — a `CollectionAreaVendor` row with a non-null `areaPrefix`, or the area's
 * own `catalogPrefix` — with the vendor row winning inside that one area. An empty string at either
 * level is a stated *no prefix*; nothing up the chain → no prefix either. The prefix's joining
 * (#2657) is read from the same level the prefix was, so it is inherited with it.
 *
 * A vendor row whose `areaPrefix` is null declares the vendor without saying anything about its
 * prefix, so the walk carries on — the area's own `catalogPrefix` next. That is what makes ticking
 * Mi, Sg, Yt and Fi on a `PL` area give all four `PL` instead of four rows that each kill it.
 *
 * ADR-0020's rule, *where* outranks *for which*. Poland setting `catalogPrefix = PL` plus a Fischer
 * row with no prefix, and a child GG setting `catalogPrefix = GG` while saying nothing about
 * Fischer, resolves Fischer under GG to `GG`: the nearer area decided, and repeating the Fischer
 * exception on GG is how you keep it.
 *
 * Mirrors `resolveEffectivePrefix` (`area-prefix.ts`) on the server. The two exist separately
 * because one reads Prisma rows and one reads the client's area payload; they must resolve
 * identically, which is what the unit tests on both modules hold.
 */
export function resolveAreaVendorPrefix(
  areas: CollectionAreaData[],
  areaId: string,
  vendorId: string
): ResolvedCatalogPrefix | null {
  for (const area of areaChain(areas, areaId)) {
    const own = area.vendorEntries.find((v) => v.catalogVendorId === vendorId);
    if (own?.areaPrefix != null) {
      return own.areaPrefix ? { prefix: own.areaPrefix, joined: own.prefixJoined } : null;
    }
    if (area.catalogPrefix !== null) {
      return area.catalogPrefix ? { prefix: area.catalogPrefix, joined: area.catalogPrefixJoined } : null;
    }
  }
  return null;
}

/**
 * Every catalog vendor effective for an area — its own plus all inherited from ancestors, nearer
 * areas overriding farther ones.
 *
 * A vendor is effective here when some area up the chain attaches a **book** of it or declares a
 * `CollectionAreaVendor` row for it (#675). The second source is what lets an area record Michel
 * numbers without owning a Michel volume; the first is what keeps a leaf labelling numbers off books
 * that were only ever attached to its parent.
 *
 * Each entry's `prefix` is the fully resolved one ({@link resolveAreaVendorPrefix}), not the
 * declaring area's raw row — the vendor set and the prefix answer two different questions and are
 * resolved separately.
 */
export function effectiveVendorsForArea(
  areas: CollectionAreaData[],
  areaId: string
): AreaCatalogEntry[] {
  const result = new Map<string, AreaCatalogEntry>();
  for (const a of areaChain(areas, areaId).reverse()) {
    for (const e of a.catalogEntries) {
      result.set(e.catalogVendorId, e);
    }
    for (const v of a.vendorEntries) {
      const existing = result.get(v.catalogVendorId);
      // A vendor row does not carry a book, so it must not erase one an ancestor supplied — it only
      // introduces the vendor where nothing has yet.
      if (!existing) {
        result.set(v.catalogVendorId, {
          catalogVendorId: v.catalogVendorId,
          vendorName: v.vendorName,
          vendorAbbreviation: v.vendorAbbreviation,
          prefix: null,
          prefixJoined: false,
          catalogNameId: null,
          catalogName: null,
        });
      }
    }
  }
  return Array.from(result.values(), (e) => {
    const resolved = resolveAreaVendorPrefix(areas, areaId, e.catalogVendorId);
    return { ...e, prefix: resolved?.prefix ?? null, prefixJoined: resolved?.joined ?? false };
  });
}

/** The catalog vendor that **leads numbering** for an area — the leading label and the primary chip
 * — taken from the nearest ancestor that declares one, or null when nobody does. Mirrors
 * `buildPrimaryVendorByAreaMap` on the server.
 *
 * Read straight off `primaryCatalogVendorId` since #675. It used to be derived from the primary
 * catalog *name*, which conflated leading the numbering with supplying the catalogue value, and left
 * a vendor recorded without a book unable to lead. */
export function effectivePrimaryVendorId(
  areas: CollectionAreaData[],
  areaId: string
): string | null {
  for (const area of areaChain(areas, areaId)) {
    if (area.primaryCatalogVendorId) return area.primaryCatalogVendorId;
  }
  return null;
}

/** Format a catalog number with its vendor abbreviation / prefix (e.g. `Mi·PL 200`, or `Mi·DR D12`
 * where the prefix is joined, #2657), or the bare number when no vendor entry is known. */
export function formatStampCN(number: string, v?: AreaCatalogEntry): string {
  if (!v) return number;
  return formatCatalogNumber(v.vendorAbbreviation, v.prefix, number, v.prefixJoined);
}

/**
 * Per-issue overrides of the area-resolved catalog prefix (#377): issue id → (catalog vendor id →
 * the prefix that issue's stamps carry for that vendor, with its joining, #2657). Sparse — only
 * issues that set one appear, and a missing entry means "inherit the area's prefix", which is the
 * ordinary case.
 */
export type IssuePrefixMap = Map<string, Map<string, ResolvedCatalogPrefix>>;

/** One stored override row, as it crosses the wire to the client. */
export interface IssuePrefixRow {
  issueId: string;
  catalogVendorId: string;
  areaPrefix: string;
  /** Whether the prefix joins the number with no space (#2657). */
  prefixJoined: boolean;
}

/** Shape override rows into the nested {@link IssuePrefixMap}. Pure, so the server reads and the
 * client's own fetch share one derivation. */
export function groupIssuePrefixRows(rows: readonly IssuePrefixRow[]): IssuePrefixMap {
  const out: IssuePrefixMap = new Map();
  for (const r of rows) {
    let byVendor = out.get(r.issueId);
    if (!byVendor) {
      byVendor = new Map();
      out.set(r.issueId, byVendor);
    }
    byVendor.set(r.catalogVendorId, { prefix: r.areaPrefix, joined: r.prefixJoined });
  }
  return out;
}

export interface AreaVendorMaps {
  /** area id → the area's effective primary catalog vendor id (or null). */
  primaryVendorByArea: Map<string, string | null>;
  /** area id → (catalog vendor id → catalog entry) for that area's effective vendors. */
  vendorMapByArea: Map<string, Map<string, AreaCatalogEntry>>;
  /**
   * The vendor lookup to render a stamp's catalog numbers with (#377): the area's own map, or a
   * copy of it with the issue's prefix overrides substituted in. **Prefer this to reaching into
   * {@link vendorMapByArea}** — a stamp's prefix is a question about its issue as much as its
   * area, and the two disagree exactly where this feature exists. Results are memoized per
   * (area, issue) pair, and an issue with no overrides gets the area's own map back unchanged.
   */
  vendorMapFor: (areaId: string | null, issueId: string | null) => Map<string, AreaCatalogEntry>;
}

/**
 * The name each area should show in an auto-generated listing title (#210): its own `titleName`
 * when set, else the nearest ancestor that sets one, else the area's own `name`. So internal
 * grouping levels (blank `titleName`) roll up to a public parent, while a sibling with its own
 * `titleName` keeps it. Returns a map of area id → effective title name.
 *
 * With a `language` (#293), each area on the way up resolves to its translated `titleName` for
 * that language, falling back to its default-language `titleName`. The fallback is **per node**,
 * not per chain: an area that carries a title name but no translation keeps its own text rather
 * than deferring to a translated ancestor — the roll-up decides *which* area names the title, and
 * the language only decides how that area is spelled.
 */
export function buildAreaTitleMap(
  areas: CollectionAreaData[],
  language?: string | null
): Map<string, string> {
  const out = new Map<string, string>();
  for (const [id, entry] of buildAreaTitleEntries(areas, language)) out.set(id, entry.title);
  return out;
}

/** One area's resolved title name, plus whether it **fell back** to untranslated text (#298): true
 * when a language was asked for and the name that won the roll-up carries no translation for it —
 * whether that is a default-language `titleName` or the area's own `name`. */
export interface AreaTitleEntry {
  title: string;
  fellBack: boolean;
  /** The area the winning name came from — this area, or the ancestor whose `titleName` rolled up to
   * it. That is the row a missing `{area}` translation has to be written on (#299), which is not
   * always the copy's own area. */
  sourceAreaId: string;
  /** **This** area's own symbol (#1740), behind `{areaSymbol}` — never an ancestor's, unlike
   * {@link title}: a sub-area without one renders the token empty (#1692). Null when unset. */
  symbol: string | null;
}

/** The title name **one area states about itself**, in a language: its translated `titleName`,
 * else its default-language `titleName`, else the empty string when it states none. Whitespace-only
 * counts as none.
 *
 * The per-node half of the roll-up below, factored out so the two readings of an area's name — the
 * one that rolls up ({@link buildAreaTitleEntries}) and the one that does not
 * ({@link areaOwnTitleName}) — cannot drift apart on the language fallback. */
function statedTitleName(
  area: CollectionAreaData,
  language?: string | null
): { value: string; translated: boolean } {
  const translated = language ? area.titleNameByLanguage[language]?.trim() : undefined;
  return { value: translated || area.titleName?.trim() || "", translated: !!translated };
}

/**
 * The name **this area itself** carries in a language — its translated `titleName`, else its
 * default-language `titleName`, else its own `name` — with **no roll-up** to an ancestor. Null when
 * the id names no area.
 *
 * The roll-up in {@link buildAreaTitleEntries} is right for a generated listing title, where a
 * grouping level is deliberately invisible to a buyer and a public parent should speak for it. It is
 * wrong wherever the *collector picked this area*: naming their thing after a parent they did not
 * choose is a substitution, not a fallback. That is why an album's suggested name reads this and not
 * the map (#797); the `{area}` token in the album's printed texts still rolls up, because that token
 * is a label about the stamps on the page rather than the name of the thing they picked.
 */
export function areaOwnTitleName(
  areas: CollectionAreaData[],
  areaId: string,
  language?: string | null
): string | null {
  const area = areas.find((a) => a.id === areaId);
  if (!area) return null;
  return statedTitleName(area, language).value || area.name;
}

/** {@link buildAreaTitleMap}, additionally reporting the per-area fallback (#298) so the title
 * preview can mark an `{area}` that is not really translated. */
export function buildAreaTitleEntries(
  areas: CollectionAreaData[],
  language?: string | null
): Map<string, AreaTitleEntry> {
  const byId = new Map(areas.map((a) => [a.id, a]));
  const out = new Map<string, AreaTitleEntry>();
  for (const area of areas) {
    let current: CollectionAreaData | undefined = area;
    let depth = 0;
    let resolved: string | null = null;
    let translated = false;
    // The area the winning name belongs to. Defaults to the leaf: when nothing rolls up, the title
    // *is* the leaf's own `name`, and a `titleName` translation written on the leaf would win.
    let sourceAreaId = area.id;
    while (current && depth < 50) {
      const stated = statedTitleName(current, language);
      if (stated.value) {
        resolved = stated.value;
        translated = stated.translated;
        sourceAreaId = current.id;
        break;
      }
      current = current.parentId ? byId.get(current.parentId) : undefined;
      depth++;
    }
    out.set(area.id, {
      title: resolved ?? area.name,
      fellBack: !!language && !translated,
      sourceAreaId,
      symbol: area.symbol?.trim() || null,
    });
  }
  return out;
}

/** Build the per-area primary-vendor and vendor-lookup maps used to render catalog numbers on
 * stamp/issue/copy rows. Pure so the client hook ({@link ../app/.../use-area-vendor-maps}) and
 * the server lot-intake reads share one derivation.
 *
 * `prefixByIssue` (#377) carries the collection's per-issue prefix overrides; omitting it is the
 * same as passing an empty map, so a caller with no issue context keeps the area-only behaviour. */
export function buildAreaVendorMaps(
  areas: CollectionAreaData[],
  prefixByIssue: IssuePrefixMap = new Map()
): AreaVendorMaps {
  const primaryVendorByArea = new Map<string, string | null>();
  const vendorMapByArea = new Map<string, Map<string, AreaCatalogEntry>>();
  for (const a of areas) {
    primaryVendorByArea.set(a.id, effectivePrimaryVendorId(areas, a.id));
    const vendors = effectiveVendorsForArea(areas, a.id);
    vendorMapByArea.set(a.id, new Map(vendors.map((v) => [v.catalogVendorId, v])));
  }

  // One override-applied map per (area, issue) pair actually asked for. Rows are rendered in long
  // lists that repeat the same handful of pairs, so this is built lazily and kept.
  const overridden = new Map<string, Map<string, AreaCatalogEntry>>();
  const vendorMapFor = (
    areaId: string | null,
    issueId: string | null
  ): Map<string, AreaCatalogEntry> => {
    const base = (areaId ? vendorMapByArea.get(areaId) : undefined) ?? EMPTY_VENDOR_MAP;
    const overrides = issueId ? prefixByIssue.get(issueId) : undefined;
    if (!overrides || overrides.size === 0) return base;
    const cacheKey = `${areaId ?? ""}\u0000${issueId}`;
    const cached = overridden.get(cacheKey);
    if (cached) return cached;
    const next = new Map(base);
    for (const [catalogVendorId, override] of overrides) {
      const entry = base.get(catalogVendorId);
      // Only vendors the area actually carries are overridable: the prefix decorates an existing
      // catalog entry (its abbreviation and name), and an issue cannot introduce a catalog its
      // area does not use.
      if (entry) {
        next.set(catalogVendorId, { ...entry, prefix: override.prefix, prefixJoined: override.joined });
      }
    }
    overridden.set(cacheKey, next);
    return next;
  };

  return { primaryVendorByArea, vendorMapByArea, vendorMapFor };
}

const EMPTY_VENDOR_MAP: Map<string, AreaCatalogEntry> = new Map();

/** What {@link catalogLabel} needs of a stamp: where it sits (for the vendor lookup) and what it is
 * numbered and called. A copy satisfies it through its own stamp's fields, a bare stamp directly. */
export interface CatalogLabelSubject {
  areaId: string | null;
  issueId: string | null;
  catalogNumbers: readonly { catalogVendorId: string; number: string }[];
  name: string | null;
}

/** How a stamp is *called by its number*: the primary-vendor number (with vendor prefix) when its
 * area declares one, else the first recorded number; the stamp's name when it carries none.
 *
 * One rule, because the surfaces that print it sit beside each other — a copy row, the label derived
 * from a lot's copies (#121/#172), and the stamps a for-sale set is still missing (#563), which is
 * read off the very header whose catalog chips are formatted this way. */
export function catalogLabel(subject: CatalogLabelSubject, maps: AreaVendorMaps): string {
  const primaryVendorId = subject.areaId
    ? (maps.primaryVendorByArea.get(subject.areaId) ?? null)
    : null;
  const vendorMap = maps.vendorMapFor(subject.areaId, subject.issueId);
  const cn =
    subject.catalogNumbers.find((c) => c.catalogVendorId === primaryVendorId) ??
    subject.catalogNumbers[0] ??
    null;
  if (cn) return formatStampCN(cn.number, vendorMap.get(cn.catalogVendorId));
  return subject.name || "(stamp)";
}

/** One catalogue number as a chip row draws it (#1525): the prefix-formatted label, and whether it
 * is the area's **main** catalogue's — the chip drawn highlighted, the way the issues list draws it. */
export interface CatalogChipLabel {
  label: string;
  primary: boolean;
}

/** A stamp's numbers as chip labels, the main catalogue's first and the rest in their stored order —
 * the order a picked stamp's labels (`orderedCatalogLabels`) have always had. */
export function catalogChipLabels(
  catalogNumbers: readonly { catalogVendorId: string; number: string }[],
  vendorMap: Map<string, AreaCatalogEntry> | undefined,
  primaryVendorId: string | null
): CatalogChipLabel[] {
  const primary = primaryVendorId
    ? catalogNumbers.filter((cn) => cn.catalogVendorId === primaryVendorId)
    : [];
  const rest = catalogNumbers.filter((cn) => !primary.includes(cn));
  const chip = (cn: { catalogVendorId: string; number: string }, isPrimary: boolean) => ({
    label: formatStampCN(cn.number, vendorMap?.get(cn.catalogVendorId)),
    primary: isPrimary,
  });
  // One highlighted chip, as on a stamp row: a second number in the main catalogue is still a
  // number like the others.
  return [...primary, ...rest].map((cn, i) => chip(cn, i === 0 && primary.length > 0));
}

/** What a copy is called by, of which `ItemListItem` is one shape. */
type LabelledCopy = Pick<ItemListItem, "areaId" | "issueId" | "catalogNumbers" | "stampName">;

/** {@link catalogLabel} for a copy — the inventory/lot row's own label, so a derived lot label
 * reads like the copies it was derived from. */
export function copyCatalogLabel(item: LabelledCopy, maps: AreaVendorMaps): string {
  return catalogLabel(
    {
      areaId: item.areaId,
      issueId: item.issueId,
      catalogNumbers: item.catalogNumbers,
      name: item.stampName,
    },
    maps
  );
}

/** Derive a lot's display label from its copies' catalog numbers (with vendor prefixes),
 * de-duplicated, showing up to three plus a "+N more" tail. Null for an empty lot. Mirrors the
 * client `deriveLotLabel` (#121) so the paginated lot header reads identically (#172). */
export function deriveLotLabel(items: readonly LabelledCopy[], maps: AreaVendorMaps): string | null {
  if (items.length === 0) return null;
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const label = copyCatalogLabel(it, maps);
    if (!seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  const shown = labels.slice(0, 3).join(", ");
  const extra = labels.length - Math.min(3, labels.length);
  return extra > 0 ? `${shown} +${extra} more` : shown;
}

/** Re-export so `copy-sort`'s catalog-number helper is reachable from this module's consumers. */
export { primaryCatalogNumber };
