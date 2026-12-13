// What the collection reads answer with, and the projections that build it (#710).
//
// **Pure, and structurally typed on purpose** (`agent-api.md`, *The module layout is the Prisma-free
// split*). Everything here is a function of plain rows and returns plain objects — no Prisma, no
// `server-only`, and deliberately no `import type` from `items.ts` or `stamps.ts` either. The
// precedent is `src/lib/issue-stamp-match.ts`, which states structural types *"so it unit-tests
// without Prisma"*: the read models on the other side of that line carry sixty fields apiece, and a
// projection that named them would be unreadable as a statement of what an agent is actually told.
//
// The decisions worth a test all live here rather than in the handlers beside them: which fields
// survive, how a catalog number is spelled, that a null format and a null certificate are **absent**
// rather than invented, and that a figure never travels without the coverage counts that say how
// much of the collection is behind it.

import { NO_CONDITION } from "../piece-condition";
import type {
  CoverUsage,
  Franking,
  PiecePrice,
  PieceKind,
  ValuationMethod,
} from "../piece-valuation";
import type { PieceValuation } from "../valuation";
import type { MethodRole } from "../valuation-method-roles";
import type { CatalogPriceMark } from "../catalog-price-mark";
import { agentPhotoUrl } from "./photo-url";
import { asChecklistKind, type ChecklistKind } from "../checklist-kind";
import { candidateSetLabel } from "../candidate-set-rules";
// Types only: `goal-reads.ts` imports this module's helpers, and a type import is erased.
import type { AgentCopyGoal, AgentStampGoal } from "./goal-reads";

/**
 * Drop the keys that carry nothing.
 *
 * **`false` and `0` survive, and that is the whole of the rule.** `copies: 0` is the answer *not
 * held* and is as much of an answer as any other number (#348), and `forSale: false` is a
 * disposition the collector set. What goes is `null`, `undefined` and the empty string — a key
 * saying *there is nothing here* costs the agent context on every row and says what its absence
 * already says.
 *
 * It is the same rule the vocabulary's `label` follows (#708): omitted when absent, so a collection
 * with nothing to say pays nothing for the field.
 */
export function compact<T extends Record<string, unknown>>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === null || item === undefined || item === "") continue;
    out[key] = item;
  }
  return out as T;
}

/** A catalog label as the collection reads it, primary catalog first. */
export interface CatalogLabelRow {
  readonly label: string;
  readonly isPrimary: boolean;
}

/**
 * The catalog numbers as strings, the area's primary catalog first.
 *
 * **The order carries which one leads, and the flag is dropped.** `isPrimary` exists because the
 * app *draws* the leading chip differently (#181/#357); an agent reads a list, and a parallel array
 * of booleans is a second thing to line up for a fact the first element already states. The
 * `label` itself is the catalog identity — vendor abbreviation, the effective area prefix and the
 * number (#66/#377) — and it is what the collector would recognise.
 */
export function catalogLabels(rows: readonly CatalogLabelRow[]): string[] {
  return rows.map((row) => row.label);
}

/** The photo links for a row, or an empty list. Photos are URLs and never bytes (#706). */
export function photoUrls(
  collectionId: string,
  photos: readonly { readonly id: string }[]
): string[] {
  return photos.map((photo) => agentPhotoUrl(collectionId, photo.id));
}

/** One photo link, or null. The thumbnail variant, because a list row is a row and not a lightbox. */
export function leadPhotoUrl(collectionId: string, photoId: string | null): string | null {
  return photoId === null ? null : agentPhotoUrl(collectionId, photoId, "thumb");
}

// ── Search ───────────────────────────────────────────────────────────────────

/**
 * One stamp a search matched.
 *
 * **`copies` and `variantCopies` are two answers and are never summed** (#348/#528): the first is
 * copies of this stamp exactly, the second copies filed under its variant descendants. Adding them
 * would report one copy twice on a tree whose child rows state their own figures.
 */
export interface AgentSearchStamp {
  readonly stampId: string;
  readonly stampNo: number;
  readonly name?: string;
  readonly issuedYear?: number;
  readonly area?: string;
  readonly issue?: string;
  readonly issueYear?: number;
  readonly catalogNumbers: string[];
  readonly subtype?: string;
  /** The form the stamp was issued in (#2439) — `Souvenir sheet`, `Booklet pane` — by its name in
   *  `issueFormats`. Absent on an ordinary stamp, which has none (#2445). */
  readonly issueFormat?: string;
  readonly isVariant: boolean;
  readonly hasVariants: boolean;
  readonly copies: number;
  readonly variantCopies: number;
  readonly openWants?: number;
  readonly photoUrl?: string;
  readonly path: string;
}

export interface AgentSearchIssue {
  readonly issueId: string;
  readonly name?: string;
  readonly year?: number;
  readonly path: string;
}

export interface AgentSearchCopy {
  readonly copyId: string;
  readonly itemNo: number;
  readonly stamp?: string;
  readonly area?: string;
  readonly issue?: string;
  readonly issueYear?: number;
  readonly catalogNumbers: string[];
  /** Absent for a piece — a cover or a fragment — which has no condition (#2383). */
  readonly condition?: string;
  readonly certificate?: string;
  readonly format?: string;
  /** The issue format of the stamp the copy is of (#2445) — the form it was **issued** in, never how
   *  this piece was cut, which is {@link format}. Absent when the stamp is an ordinary stamp. */
  readonly issueFormat?: string;
  readonly locationRef?: string;
  readonly inCollection: boolean;
  readonly forSale: boolean;
  readonly forTrade: boolean;
  readonly photoUrl?: string;
  readonly path: string;
}

/**
 * What a search answers with.
 *
 * **Three groups rather than one tagged list, and the key is the tag.** #710 asks for results
 * *"tagged with what each one is"*, and the three searches behind this are three different searches
 * with three different notions of a match (`collection-search.ts`): the stamp half is the inventory
 * picker's, the issue half the issue picker's, the copy half the Copies list's. Merging them would
 * need a fourth notion of relevance to order one list by, which none of the three screens would then
 * repeat.
 *
 * **Each group says whether it was trimmed, and says it as *may be* rather than *is*.** The three
 * searches take a fixed number of rows and none of them counts the rest, so a group that came back
 * full is a group whose completeness is unknown — which is exactly what an agent has to be told, and
 * exactly what it cannot be told by silence (#706, *Every list response states the full `total`*).
 * Claiming a definite *there are more* would be a fact nothing here measured.
 */
export interface AgentSearchResult {
  readonly query: string;
  readonly stamps: AgentSearchStamp[];
  readonly stampsMayBeTrimmed: boolean;
  readonly issues: AgentSearchIssue[];
  readonly issuesMayBeTrimmed: boolean;
  readonly copies: AgentSearchCopy[];
  readonly copiesMayBeTrimmed: boolean;
}

/** A group is possibly trimmed exactly when it came back at the cap its search takes. */
export function mayBeTrimmed(returned: number, cap: number): boolean {
  return returned >= cap;
}

/** The axis value an agent sends back — the canonical `name`, never the abbreviation a chip reads.
 *  `name` is what `get_collection_vocabulary` says to send (#708), so a row echoing it round-trips. */
interface AxisValueRow {
  readonly name: string;
}

/** The row shape `searchCollection` states a stamp in. */
export interface SearchStampRow {
  readonly stampId: string;
  readonly stampNo: number;
  readonly name: string | null;
  readonly issuedYear: number | null;
  readonly areaName: string | null;
  readonly issueName: string | null;
  readonly issueYear: number | null;
  readonly catalogNumbers: readonly CatalogLabelRow[];
  readonly photoId: string | null;
  readonly subtype: { readonly name: string; readonly isDefault: boolean } | null;
  /** The stamp's issue format (#2439); null for an ordinary stamp. */
  readonly issueFormat: AxisValueRow | null;
  readonly hasVariants: boolean;
  readonly isVariant: boolean;
  readonly copies: number;
  readonly variantCopies: number;
  readonly wants: { readonly openCount: number } | null;
  readonly path: string;
}

/**
 * **The collection's default subtype renders nothing** (ADR-0010 §6): it is the row given
 * automatically to every new child, so it carries no information the variant tree did not already
 * give, and repeating it on every variant scales noise with the collection. The read models report
 * the subtype as stored and each surface drops the default; this is that drop, for this surface.
 */
export function subtypeName(
  subtype: { readonly name: string; readonly isDefault: boolean } | null
): string | null {
  return subtype && !subtype.isDefault ? subtype.name : null;
}

export function searchStamp(collectionId: string, row: SearchStampRow): AgentSearchStamp {
  return compact({
    stampId: row.stampId,
    stampNo: row.stampNo,
    name: row.name ?? undefined,
    issuedYear: row.issuedYear ?? undefined,
    area: row.areaName ?? undefined,
    issue: row.issueName ?? undefined,
    issueYear: row.issueYear ?? undefined,
    catalogNumbers: catalogLabels(row.catalogNumbers),
    subtype: subtypeName(row.subtype) ?? undefined,
    issueFormat: row.issueFormat?.name,
    isVariant: row.isVariant,
    hasVariants: row.hasVariants,
    copies: row.copies,
    variantCopies: row.variantCopies,
    openWants: row.wants?.openCount ?? undefined,
    photoUrl: leadPhotoUrl(collectionId, row.photoId) ?? undefined,
    path: row.path,
  });
}

/** The row shape `searchCollection` states a copy in. */
export interface SearchCopyRow {
  readonly itemId: string;
  readonly itemNo: number;
  readonly stampName: string | null;
  readonly areaName: string | null;
  readonly issueName: string | null;
  readonly issueYear: number | null;
  readonly catalogNumbers: readonly CatalogLabelRow[];
  readonly photoId: string | null;
  readonly condition: AxisValueRow | null;
  readonly certificate: AxisValueRow | null;
  readonly format: AxisValueRow | null;
  /** The stamp's issue format (#2439); null for an ordinary stamp. */
  readonly issueFormat: AxisValueRow | null;
  readonly locationRef: string | null;
  readonly inCollection: boolean;
  readonly forSale: boolean;
  readonly forTrade: boolean;
  readonly path: string;
}

export function searchCopy(collectionId: string, row: SearchCopyRow): AgentSearchCopy {
  return compact({
    copyId: row.itemId,
    itemNo: row.itemNo,
    stamp: row.stampName ?? undefined,
    area: row.areaName ?? undefined,
    issue: row.issueName ?? undefined,
    issueYear: row.issueYear ?? undefined,
    catalogNumbers: catalogLabels(row.catalogNumbers),
    condition: row.condition?.name,
    // **Absent rather than invented**, both of them. A null certificate *is* "no certificate"
    // (ADR-0006 §2) and a null format *is* the single (ADR-0020) — neither has a dictionary row, so
    // spelling one here would hand the agent a vocabulary value it could not find in
    // `get_collection_vocabulary` and could not send back. The result description says so.
    certificate: row.certificate?.name ?? undefined,
    format: row.format?.name ?? undefined,
    // The stamp's, absent on an ordinary stamp for the same reason a single has no `format` (#2445).
    issueFormat: row.issueFormat?.name,
    locationRef: row.locationRef ?? undefined,
    inCollection: row.inCollection,
    forSale: row.forSale,
    forTrade: row.forTrade,
    photoUrl: leadPhotoUrl(collectionId, row.photoId) ?? undefined,
    path: row.path,
  });
}

// ── The stamp list (#2445) ───────────────────────────────────────────────────

/**
 * One stamp of `list_stamps` — the Stamps list's row, lean: which stamp, where it is filed, what it
 * is (its subtype, its issue format) and how many copies are held of it. Everything else is one
 * `get_stamp` away, as a holding is one `get_copy` away.
 */
export interface AgentStampListRow {
  readonly stampId: string;
  readonly stampNo: number;
  readonly name?: string;
  readonly issuedYear?: number;
  readonly parentStampId?: string;
  /** Whether the stamp has variants of its own — an umbrella (#3103, `isUnknownVariantStamp`'s rule).
   *  Always stated, `false` included: `list_stamps`' `has_variants` filters on it. */
  readonly hasVariants: boolean;
  readonly subtype?: string;
  /** The form it was issued in, by name; absent on an ordinary stamp. */
  readonly issueFormat?: string;
  readonly catalogNumbers: string[];
  /** The stamp's Colnect item-ID (#247); absent when it carries none (#3042). */
  readonly colnectId?: string;
  readonly area?: string;
  readonly issue?: string;
  readonly issueYear?: number;
  /** Copies held of this stamp exactly, and under its variants — two figures, never summed (#348). */
  readonly copies: number;
  readonly variantCopies: number;
  readonly path: string;
}

/** The row shape `listStampsPaginated` states a stamp in, narrowed to what is published. */
export interface StampListRowSource {
  readonly id: string;
  readonly stampNo: number;
  readonly parentId: string | null;
  readonly name: string | null;
  readonly issuedYear: number | null;
  readonly subtype: { readonly name: string; readonly isDefault: boolean } | null;
  readonly issueFormat: AxisValueRow | null;
  readonly colnectId?: string | null;
  readonly issues: readonly { readonly issueName: string | null; readonly issueYear: number | null }[];
  readonly copies: { readonly total: number };
  readonly variantCopies: { readonly total: number };
}

export function stampListRow(
  row: StampListRowSource,
  extra: {
    readonly catalogNumbers: readonly CatalogLabelRow[];
    readonly area: string | null;
    readonly path: string;
    readonly hasVariants: boolean;
  }
): AgentStampListRow {
  const issue = row.issues[0];
  return compact({
    stampId: row.id,
    stampNo: row.stampNo,
    name: row.name ?? undefined,
    issuedYear: row.issuedYear ?? undefined,
    parentStampId: row.parentId ?? undefined,
    hasVariants: extra.hasVariants,
    subtype: subtypeName(row.subtype) ?? undefined,
    issueFormat: row.issueFormat?.name,
    catalogNumbers: catalogLabels(extra.catalogNumbers),
    colnectId: row.colnectId ?? undefined,
    area: extra.area ?? undefined,
    issue: issue?.issueName ?? undefined,
    issueYear: issue?.issueYear ?? undefined,
    copies: row.copies.total,
    variantCopies: row.variantCopies.total,
    path: extra.path,
  });
}

// ── One thing in full ────────────────────────────────────────────────────────

/**
 * A catalogue figure as this surface states one.
 *
 * `baseAmount` is the same money in the collection's own currency and is **omitted when the two
 * agree**, which is the ordinary case — a second copy of a figure already on the row is the kind of
 * field #706 names as the way to spend an agent's context on nothing.
 */
export interface AgentMoney {
  readonly amount: string;
  readonly currency: string;
  readonly baseAmount?: string;
  readonly baseCurrency: string;
}

export interface MoneyRow {
  readonly amount: string;
  readonly currency: string;
  readonly convertedAmount: string | null;
  readonly baseCurrency: string;
}

export function money(row: MoneyRow): AgentMoney {
  return compact({
    amount: row.amount,
    currency: row.currency,
    baseAmount: row.convertedAmount ?? undefined,
    baseCurrency: row.baseCurrency,
  });
}

/** How many copies are held of one stamp, by disposition. The markers **overlap** — a duplicate
 *  kept until it sells is in the collection *and* for sale — so they are listed and never summed
 *  (#348), and `unmarked` is counted rather than subtracted for exactly that reason. */
export interface AgentCopyCounts {
  readonly total: number;
  readonly inCollection: number;
  readonly forSale: number;
  readonly forTrade: number;
  readonly unmarked: number;
}

/** The five figures and nothing else. The app's own counts also carry a per-combination breakdown
 *  for the copy count chip's hover panel (#1243); a structural type would let that ride along into
 *  every stamp read unannounced, so the projection names what is published. */
function copyCounts(counts: AgentCopyCounts): AgentCopyCounts {
  return {
    total: counts.total,
    inCollection: counts.inCollection,
    forSale: counts.forSale,
    forTrade: counts.forTrade,
    unmarked: counts.unmarked,
  };
}

export interface AgentStampIssue {
  readonly issueId: string;
  readonly name?: string;
  readonly year?: number;
  /** The checklists of that issue this stamp is **on**. An issue's other checklists are the stamp
   *  form's business (#531) and say nothing about this stamp. */
  readonly checklists: string[];
  /** Which of {@link checklists} are specialised (#1617) — every other one is standard. Absent when
   *  none is, which is always the case without `include_specialised`. */
  readonly specialisedChecklists?: string[];
}

export interface AgentStampDetail {
  readonly stampId: string;
  readonly stampNo: number;
  readonly name?: string;
  readonly issuedDay?: number;
  readonly issuedMonth?: number;
  readonly issuedYear?: number;
  readonly parentStampId?: string;
  readonly subtype?: string;
  readonly catalogNumbers: string[];
  readonly colnectId?: string;
  readonly area?: string;
  readonly issues: AgentStampIssue[];
  readonly catalogPrice?: AgentMoney;
  /** The headline figure is on a **non-latest** edition of its catalog (#91). */
  readonly catalogPriceStale?: boolean;
  /** The headline figure was **derived** from the single's by a format multiplier rather than
   *  recorded for the shown format (#343) — an estimate, not a catalogue figure. */
  readonly catalogPriceDerived?: boolean;
  readonly denomination?: string;
  readonly perforation?: string;
  readonly color?: string;
  readonly watermark?: string;
  readonly paper?: string;
  readonly printing?: string;
  /** The form the stamp was issued in (#2439) — `Souvenir sheet`, `Booklet pane` — by its name in
   *  `issueFormats`. Absent on an ordinary stamp, which has none (#2445). */
  readonly issueFormat?: string;
  /** On an umbrella only — a stamp with variants — whether it can also be the main type (#2873):
   *  true or false. Absent on every other stamp, which has no such option. */
  readonly canBeMainType?: boolean;
  /** True on a variant flagged **on Colnect as its parent item** (#3053): Colnect has no item for it,
   *  so while it has no `colnectId` of its own it is listed, read and priced under its nearest
   *  ancestor's. Absent on every stamp without the flag. */
  readonly colnectAsParent?: true;
  readonly widthMm?: number;
  readonly heightMm?: number;
  readonly copies: AgentCopyCounts;
  readonly variantCopies: AgentCopyCounts;
  /** Copies that **might be** this stamp (#1651): identified as one of several stamps across
   *  variant trees, so in neither figure above. Absent when there are none. */
  readonly possibleCopies?: number;
  readonly openWants?: number;
  /** What each active collecting goal covering the stamp says of it (#3132): its status there, the
   *  copy serving it, what it is looking for. **Absent when no active goal covers the stamp** —
   *  which is every stamp of a collection with no goals. */
  readonly goals?: AgentStampGoal[];
  readonly photoUrls: string[];
  readonly path: string;
}

/** The row shape `getStampListItem` states a stamp in, narrowed to what is published. */
export interface StampDetailRow {
  readonly id: string;
  readonly stampNo: number;
  readonly parentId: string | null;
  readonly name: string | null;
  readonly issuedDay: number | null;
  readonly issuedMonth: number | null;
  readonly issuedYear: number | null;
  readonly colnectId: string | null;
  /** On Colnect as its parent item (#3053); absent read as off. */
  readonly colnectAsParent?: boolean;
  readonly subtype: { readonly name: string; readonly isDefault: boolean } | null;
  readonly issues: readonly {
    readonly issueId: string;
    readonly issueName: string | null;
    readonly issueYear: number | null;
    readonly checklists: readonly { readonly name: string; readonly kind?: string; readonly on: boolean }[];
  }[];
  readonly mainCatalogPrice: MoneyRow | null;
  readonly mainCatalogPriceStale: boolean;
  readonly mainCatalogPriceDerived: boolean;
  readonly photos: readonly { readonly id: string }[];
  readonly copies: AgentCopyCounts;
  readonly variantCopies: AgentCopyCounts;
  /** Copies that might be this stamp (#1651); absent on rows that predate it. */
  readonly possibleCopies?: number;
  readonly wants: { readonly openCount: number } | null;
  readonly attributes: {
    readonly denomination: string | null;
    readonly perforation: string | null;
    readonly color: string | null;
    readonly watermark: string | null;
    readonly paper: string | null;
    readonly printing: string | null;
  };
  readonly size: { readonly widthMm: number | null; readonly heightMm: number | null };
  /** The stamp's issue format (#2439); null for an ordinary stamp. */
  readonly issueFormat: AxisValueRow | null;
}

/** A list only when it has something in it — `compact` keeps an empty array, which would say "none"
 *  where the field means to say nothing. */
function nonEmpty<T>(list: T[]): T[] | undefined {
  return list.length > 0 ? list : undefined;
}

export function stampDetail(
  collectionId: string,
  row: StampDetailRow,
  extra: {
    readonly catalogNumbers: readonly CatalogLabelRow[];
    readonly area: string | null;
    readonly path: string;
    /** What the collecting goals say of the stamp (#3132); none, or left out, publishes no key. */
    readonly goals?: readonly AgentStampGoal[];
  }
): AgentStampDetail {
  return compact({
    stampId: row.id,
    stampNo: row.stampNo,
    name: row.name ?? undefined,
    issuedDay: row.issuedDay ?? undefined,
    issuedMonth: row.issuedMonth ?? undefined,
    issuedYear: row.issuedYear ?? undefined,
    parentStampId: row.parentId ?? undefined,
    subtype: subtypeName(row.subtype) ?? undefined,
    catalogNumbers: catalogLabels(extra.catalogNumbers),
    colnectId: row.colnectId ?? undefined,
    colnectAsParent: row.colnectAsParent ? (true as const) : undefined,
    area: extra.area ?? undefined,
    issues: row.issues.map((issue) =>
      compact({
        issueId: issue.issueId,
        name: issue.issueName ?? undefined,
        year: issue.issueYear ?? undefined,
        checklists: issue.checklists.filter((list) => list.on).map((list) => list.name),
        specialisedChecklists: nonEmpty(
          issue.checklists
            .filter((list) => list.on && list.kind === "specialised")
            .map((list) => list.name)
        ),
      })
    ),
    catalogPrice: row.mainCatalogPrice ? money(row.mainCatalogPrice) : undefined,
    // `false` would survive `compact`, and a `false` on every stamp is a field that says nothing on
    // all but a few of them — so the flags are published only when they are true.
    catalogPriceStale: row.mainCatalogPriceStale || undefined,
    catalogPriceDerived: row.mainCatalogPriceDerived || undefined,
    // The six attributes are flattened onto the record rather than nested under `attributes`: every
    // one of them is null on most stamps, so a nested object would be a key that is always present
    // and almost always empty (#71, #736).
    denomination: row.attributes.denomination ?? undefined,
    perforation: row.attributes.perforation ?? undefined,
    color: row.attributes.color ?? undefined,
    watermark: row.attributes.watermark ?? undefined,
    paper: row.attributes.paper ?? undefined,
    printing: row.attributes.printing ?? undefined,
    // Beside the attributes, and flattened for their reason: most stamps are ordinary (#2445).
    issueFormat: row.issueFormat?.name,
    // The stamp's **own** figures. Nothing is resolved through the checklist here: a detail read
    // reports what the record holds, and the borrowed figure belongs to the surfaces that draw
    // boxes with it (#763).
    widthMm: row.size.widthMm ?? undefined,
    heightMm: row.size.heightMm ?? undefined,
    copies: copyCounts(row.copies),
    variantCopies: copyCounts(row.variantCopies),
    possibleCopies: row.possibleCopies || undefined,
    openWants: row.wants?.openCount ?? undefined,
    goals: extra.goals && extra.goals.length > 0 ? [...extra.goals] : undefined,
    photoUrls: photoUrls(collectionId, row.photos),
    path: extra.path,
  });
}

/** An issue's catalogue value (#2659, #2661): the stamps on its checklists, **each counted once** —
 *  the {@link AgentIssueDetail.requiredCount} union — priced as a checklist's total is. */
export interface AgentIssueCatalogValue extends AgentMoney {
  /** The app's `~`: some counted stamp is priced from its lowest variant (#238) or derived from the
   *  single by a format multiplier (#343), so the figure is an estimate. */
  readonly approximate?: boolean;
  /** No counted stamp is priced on the current edition of the main catalogue, so the figure is
   *  summed from older-edition prices. */
  readonly olderEdition?: boolean;
}

export interface AgentIssueChecklist {
  readonly checklistId: string;
  readonly name: string;
  /** `standard` or `specialised` (#1617). */
  readonly type: ChecklistKind;
  readonly stampCount: number;
  readonly catalogTotal?: AgentMoney;
}

/** An issue's catalogues (#1606): its own prefixes as `update_issue` takes them, and what they resolve to. */
export interface AgentIssueCatalogues {
  /** Every catalogue the issue's area keeps: `"Mi: GG"` where the issue sets its own prefix, `"Mi"`
   *  where it follows the area's — the spelling `create_issue` and `update_issue` take in `prefixes`. */
  readonly own: readonly string[];
  /** The catalogues whose own prefix on the issue joins the number with no space (#2658) — what
   *  `joined_prefixes` sets; absent when none. */
  readonly ownJoinedPrefixes?: readonly string[];
  /** The same catalogues with the prefix each resolves to, `Mi·GG` — what its stamps' numbers carry. */
  readonly resolved: readonly string[];
  /** The catalogues whose resolved prefix joins the number with no space (#2658), whether the issue
   *  or its area set it — `Mi` where `Mi·DR D` numbers read `Mi·DR D12`; absent when none. */
  readonly resolvedJoinedPrefixes?: readonly string[];
}

export interface AgentIssueDetail {
  readonly issueId: string;
  readonly issueNo: number;
  readonly name?: string;
  readonly year?: number;
  readonly area?: string;
  readonly catalogRanges: string[];
  readonly catalogues: AgentIssueCatalogues;
  /** Stamps filed under this issue, its variants included. */
  readonly memberCount: number;
  /** Distinct stamps on any of its checklists — the **union** (#531). With one checklist this is
   *  that checklist's size; with several it is not the sum, a stamp shared by two being counted
   *  once. */
  readonly requiredCount: number;
  /** The issue's one catalogue value (#2661) — the figure the Issues list shows on its row. Present
   *  with one checklist too, equal to that checklist's `catalogTotal`; absent with no checklist or no
   *  price. */
  readonly catalogValue?: AgentIssueCatalogValue;
  readonly checklists: AgentIssueChecklist[];
  readonly photoUrls: string[];
  readonly path: string;
}

export interface IssueDetailRow {
  readonly id: string;
  readonly issueNo: number;
  readonly name: string | null;
  readonly year: number | null;
  readonly memberCount: number;
  readonly requiredCount: number;
  /** The union's total (#2659), `IssueListItem.priceTotal`. */
  readonly priceTotal:
    | (MoneyRow & {
        readonly estimatedCount: number;
        readonly derivedCount: number;
        readonly usesOlderEdition: boolean;
      })
    | null;
  readonly checklists: readonly {
    readonly id: string;
    readonly name: string;
    readonly kind: string;
    readonly stampCount: number;
    readonly priceTotal: MoneyRow | null;
  }[];
  readonly photos: readonly { readonly id: string }[];
}

export function issueDetail(
  collectionId: string,
  row: IssueDetailRow,
  extra: {
    readonly catalogRanges: readonly string[];
    readonly catalogues: AgentIssueCatalogues;
    readonly area: string | null;
    readonly path: string;
  }
): AgentIssueDetail {
  return compact({
    issueId: row.id,
    issueNo: row.issueNo,
    name: row.name ?? undefined,
    year: row.year ?? undefined,
    area: extra.area ?? undefined,
    catalogRanges: [...extra.catalogRanges],
    catalogues: extra.catalogues,
    memberCount: row.memberCount,
    requiredCount: row.requiredCount,
    catalogValue: row.priceTotal
      ? compact({
          ...money(row.priceTotal),
          approximate: row.priceTotal.estimatedCount > 0 || row.priceTotal.derivedCount > 0 || undefined,
          olderEdition: row.priceTotal.usesOlderEdition || undefined,
        })
      : undefined,
    checklists: row.checklists.map((list) =>
      compact({
        checklistId: list.id,
        name: list.name,
        type: asChecklistKind(list.kind),
        stampCount: list.stampCount,
        // **Each checklist's own**, beside the issue's `catalogValue` over the union (#2661): the
        // two answer different questions, and neither is derived from the other.
        catalogTotal: list.priceTotal ? money(list.priceTotal) : undefined,
      })
    ),
    photoUrls: photoUrls(collectionId, row.photos),
    path: extra.path,
  });
}

/** What one copy is worth from the catalogue, with the two things that qualify the figure. */
export interface AgentCopyValue {
  readonly amount?: string;
  readonly currency?: string;
  readonly baseAmount?: string;
  /** No catalogue price matched this copy's condition × certificate × format. */
  readonly unpriced?: boolean;
  /** Beside `unpriced`, when the catalogue gives no price on purpose (#1615): `nonexistent` where it
   *  prints —, `undeterminable` where it prints ?. Such a copy is not missing a price. */
  readonly catalogueMark?: CatalogPriceMark;
  /** The copy links to a base stamp with variants, so the figure is the **lowest** of its priced
   *  variants rather than a price for this piece (#238/#616) — an estimate, and marked as one. */
  readonly uncertain?: boolean;
  /** The figure is read from an **older edition** of its catalogue than the newest one the collection
   *  has (#3070) — the same flag `list_stamps` gives a stamp's main price. A newer price may need
   *  recording. */
  readonly catalogPriceStale?: boolean;
  /** The copy is a **piece** — several stamps on it, or a format on cover or on piece — so the figure
   *  is computed by its valuation method from its stamps' prices (#2359), not read off one catalogue
   *  cell. Absent on every catalogue figure. */
  readonly piece?: AgentPieceValue;
  /** The percentage the copy's faults take off it (#1560). Present only when the figures above are
   *  already lowered by it; `fullAmount` is the figure before, in `currency`. */
  readonly faultReductionPercent?: number;
  readonly fullAmount?: string;
  /** The modifier on the copy's catalogue value (#2357), present only when the figures above are
   *  already adjusted by it — before any fault reduction. `valueModifierAmount` is in `currency`;
   *  `catalogueAmount` is the figure before the modifier, in `currency`. */
  readonly valueModifierPercent?: number;
  readonly valueModifierAmount?: string;
  readonly valueModifierNote?: string;
  readonly catalogueAmount?: string;
}

/** How a piece's figure was reached (#2359; ADR-0076). */
export interface AgentPieceValue {
  /** `sum_of_used`, `michel`, `fischer` or `fischer_fp_fw_fm`. */
  readonly method: ValuationMethod;
  /** Where the method came from: the copy's own (`set_copy_valuation`), its most expensive stamp's
   *  area (or the nearest ancestor setting one), or the collection's default. */
  readonly methodFrom: "copy" | "area" | "collection";
  readonly methodAreaId?: string;
  /** `rate_correct`, `philatelic_posted` or `not_posted` — read only on a cover. */
  readonly franking: Franking;
  /** `on_cover` or `on_piece`, from the copy's format; absent when the format is neither, and the
   *  piece is then valued as the sum of its stamps' used prices. */
  readonly pieceKind?: PieceKind;
  /** `ef`, `mef` or `mif` — how the cover is franked, counted in stamps. */
  readonly usage?: CoverUsage;
  /** The figure is the sum of the stamps' used prices, higher than the method's rule gives — no piece
   *  is valued below it (#2397; ADR-0078). */
  readonly raisedToSumOfUsed?: boolean;
  /** A price the method reads is missing, or its role is not set up: the figure, if any, is a lower
   *  bound. A missing used price counts under every method, the floor reading it. */
  readonly partial?: boolean;
  /** Each missing price, with the condition it is read from (#2375) — where to type it. */
  readonly missing?: readonly {
    readonly stampId: string;
    readonly price: PiecePrice;
    readonly conditionId?: string;
  }[];
  /** The roles of the method that a price it reads stands behind and that are not mapped to a
   *  condition (#2375) — `set_valuation_method_role` sets them up. */
  readonly notSetUp?: readonly { readonly method: ValuationMethod; readonly role: MethodRole }[];
}

export interface CopyValueRow {
  readonly amount: string | null;
  readonly currency: string | null;
  readonly baseAmountDisplay: string | null;
  readonly unpriced: boolean;
  /** Why it is unpriced, when the catalogue gives no price on purpose (#1615). Optional for the
   *  frozen trade figure's reason below. */
  readonly mark?: CatalogPriceMark | null;
  readonly uncertain: boolean;
  /** Read from an older catalogue edition (#3070). Optional: a trade's frozen figure records none. */
  readonly olderEdition?: boolean;
  /** Optional because a trade's frozen figure is shaped like this too and records no such answer. */
  readonly piece?: PieceValuation | null;
  /** Optional for the same reason: a frozen trade figure records no reduction of its own. */
  readonly faultReduction?: { readonly percent: number; readonly fullAmount: string } | null;
  /** Optional for the same reason. */
  readonly valueModifier?: {
    readonly percent: number | null;
    readonly amount: string | null;
    readonly note: string | null;
    readonly fullAmount: string;
  } | null;
}

// ── Candidate sets (#1651, ADR-0065) ─────────────────────────────────────────

/** One stamp a copy might be, as a copy read names it. */
export interface AgentCandidateStamp {
  readonly stampId: string;
  readonly stamp?: string;
  readonly catalogNumbers: string[];
}

/**
 * A copy identified as **one of several candidate stamps** — *Mi 123aI or 123bI*, or *Mi 85 or Mi 101*
 * across two issues. Present on every copy read for such a copy and absent on every other.
 *
 * - `label` is how the collector reads it: the candidates' leading numbers, joined by *or*.
 * - `sharedStampId` is the stamp the candidates share (their nearest common variant ancestor) and the
 *   copy's own `stampId` — present only when they lie in **one variant tree**. The copy then counts as
 *   a copy of that stamp with its variant unknown.
 * - `acrossTrees` is true when they do not: the copy's `stampId` is then merely the first candidate,
 *   and the copy counts towards no completeness until it is settled.
 */
export interface AgentCandidateSet {
  readonly label: string;
  readonly stamps: AgentCandidateStamp[];
  readonly sharedStampId?: string;
  readonly acrossTrees?: boolean;
}

/** A candidate as a copy row carries it. */
export interface CandidateRow {
  readonly stampId: string;
  readonly stampName: string | null;
}

/** What a copy row carries about its candidate set — empty and 0 for an ordinary copy. */
export interface CandidateSetRow {
  readonly stampId: string;
  readonly candidates?: readonly CandidateRow[];
  readonly candidateTrees?: number;
}

/**
 * The candidate set of a copy row, or undefined for an ordinary copy. `labels` is each candidate's
 * catalogue labels, in the row's candidate order — resolved by the handler, as a copy's own are.
 */
export function candidateSet(
  row: CandidateSetRow,
  labels: readonly (readonly CatalogLabelRow[])[] | undefined
): AgentCandidateSet | undefined {
  const candidates = row.candidates ?? [];
  if (candidates.length < 2) return undefined;
  const stamps = candidates.map((c, i) =>
    compact({
      stampId: c.stampId,
      stamp: c.stampName ?? undefined,
      catalogNumbers: catalogLabels(labels?.[i] ?? []),
    })
  );
  const acrossTrees = (row.candidateTrees ?? 0) >= 2;
  return compact({
    label: candidateSetLabel(stamps.map((s) => s.catalogNumbers[0] ?? s.stamp ?? s.stampId)),
    stamps,
    sharedStampId: acrossTrees ? undefined : row.stampId,
    acrossTrees: acrossTrees || undefined,
  });
}

function agentPieceValue(piece: PieceValuation): AgentPieceValue {
  return compact({
    method: piece.method,
    methodFrom: piece.methodSource.kind,
    methodAreaId: piece.methodSource.kind === "area" ? piece.methodSource.areaId : undefined,
    franking: piece.franking,
    pieceKind: piece.kind ?? undefined,
    usage: piece.usage ?? undefined,
    raisedToSumOfUsed: piece.floor?.applied || undefined,
    partial: piece.partial || undefined,
    missing: piece.missing.length
      ? piece.missing.map((m) =>
          compact({ stampId: m.stampId, price: m.price, conditionId: piece.columns[m.price]?.conditionId })
        )
      : undefined,
    notSetUp: piece.unmapped.length ? piece.unmapped : undefined,
  });
}

export function copyValue(row: CopyValueRow): AgentCopyValue {
  return compact({
    amount: row.amount ?? undefined,
    currency: row.currency ?? undefined,
    baseAmount: row.baseAmountDisplay ?? undefined,
    unpriced: row.unpriced || undefined,
    catalogueMark: row.mark ?? undefined,
    uncertain: row.uncertain || undefined,
    catalogPriceStale: row.olderEdition || undefined,
    piece: row.piece ? agentPieceValue(row.piece) : undefined,
    faultReductionPercent: row.faultReduction?.percent,
    fullAmount: row.faultReduction?.fullAmount,
    valueModifierPercent: row.valueModifier?.percent ?? undefined,
    valueModifierAmount: row.valueModifier?.amount ?? undefined,
    valueModifierNote: row.valueModifier?.note ?? undefined,
    catalogueAmount: row.valueModifier?.fullAmount,
  });
}

export interface AgentCopyDetail {
  readonly copyId: string;
  readonly itemNo: number;
  readonly stampId: string;
  readonly stamp?: string;
  /** The copy is filed on a base stamp that has variants, so which variant it is has not been
   *  decided (ADR-0007 §2). */
  readonly unknownVariant?: boolean;
  /** The copy is filed as the **main type** of an umbrella that can also be one (#2873) — Fischer's
   *  768 itself rather than an unsettled 768 or 768a — so its variant is settled. Absent otherwise. */
  readonly mainType?: boolean;
  /** Which variant the copy is has still to be settled: it is filed on an umbrella
   *  (`unknownVariant`) or identified as one of several `candidates` (#1651). */
  readonly variantToSettle?: boolean;
  /** The stamps the copy might be (#1651) — see {@link AgentCandidateSet}. */
  readonly candidates?: AgentCandidateSet;
  readonly subtype?: string;
  readonly catalogNumbers: string[];
  readonly area?: string;
  readonly issue?: string;
  readonly issueYear?: number;
  /** Absent for a piece — a cover or a fragment — which has no condition (#2383). */
  readonly condition?: string;
  readonly certificate?: string;
  readonly format?: string;
  /** The issue format of the stamp the copy is of (#2445) — the form it was **issued** in, never how
   *  this piece was cut, which is {@link format}. Absent when the stamp is an ordinary stamp. */
  readonly issueFormat?: string;
  readonly inCollection: boolean;
  readonly forSale: boolean;
  readonly forTrade: boolean;
  readonly sold?: boolean;
  readonly location?: string;
  readonly locationRef?: string;
  readonly deliveryState: string;
  readonly disposedAt?: string;
  readonly disposalReason?: string;
  readonly catalogValue: AgentCopyValue;
  /** What this copy cost, in the collection's base currency. Absent while it is **pending** — the
   *  copy sits in a purchase lot whose pool has not been split yet (#123) — which is a different
   *  answer from *nothing was paid* and is why it is absent rather than zero. */
  readonly costBasis?: string;
  readonly notes?: string;
  /** The collector's tags on this copy (#1181), by name, alphabetical; absent when it has none. */
  readonly tags?: string[];
  /** The copy is marked *keep this one* (#3124): the collecting goals read it as fine, never propose
   *  replacing it and never list it under *To certify*. Absent on every other copy. */
  readonly keepThisOne?: true;
  /** What each active collecting goal covering the copy's stamp says (#3132): the status of the
   *  position, and whether **this** copy is the one serving it. Absent when no active goal covers
   *  the stamp. */
  readonly goals?: AgentCopyGoal[];
  /** Written through the agent API and not yet confirmed by the collector (#2551, #2985): when it
   *  last wrote, whether it created the copy, and the fields it changed. Absent when nothing waits. */
  readonly toReview?: { readonly at: string; readonly created: boolean; readonly changed: readonly string[] };
  readonly photoUrls: string[];
  readonly path: string;
}

/** The row shape `listItemsPaginated` states a copy in, narrowed to what is published. */
export interface CopyRow extends CandidateSetRow {
  readonly id: string;
  readonly itemNo: number;
  readonly stampId: string;
  readonly stampName: string | null;
  readonly unknownVariant: boolean;
  /** Filed as its umbrella's main type (#2873); absent on rows that predate it. */
  readonly mainType?: boolean;
  readonly subtype: { readonly name: string; readonly isDefault: boolean } | null;
  readonly sold: boolean;
  readonly catalogNumbers: readonly { readonly catalogVendorId: string; readonly number: string }[];
  readonly areaId: string | null;
  readonly issueId: string | null;
  readonly issueName: string | null;
  readonly issueYear: number | null;
  readonly conditionName: string | null;
  readonly certificateStatusName: string | null;
  readonly formatName: string | null;
  /** The leading stamp's issue format (#2439); null for an ordinary stamp. */
  readonly issueFormat: AxisValueRow | null;
  readonly inCollection: boolean;
  readonly forSale: boolean;
  readonly forTrade: boolean;
  readonly locationId: string | null;
  readonly locationRef: string | null;
  readonly deliveryState: string;
  readonly disposedAt: Date | null;
  readonly disposalReason: string | null;
  readonly costBasis: string | null;
  readonly notes: string | null;
  /** The copy's own tags, already in the dictionary's order (#1181). Optional: a fixture without it
   *  states a copy with none. */
  readonly tags?: readonly { readonly name: string }[];
  /** The *to review* marker as the list row reads it (#2551). */
  readonly apiReview?: { readonly at: string; readonly created: boolean; readonly fields: readonly string[] } | null;
  /** The *keep this one* marker (#3124). Optional: a fixture without it states a copy not marked. */
  readonly keepThisOne?: boolean;
  readonly photos: readonly { readonly id: string }[];
  readonly value: CopyValueRow;
}

/** What a handler resolves for a copy that its row carries only ids for. */
export interface HoldingContext {
  readonly catalogNumbers: readonly CatalogLabelRow[];
  /** The full filing path, root first (`Szafa 1 › Klaser A`). A ref only means anything inside its
   *  location (#421), so the two travel together or neither is an address. */
  readonly location: string | null;
  /** Each candidate's catalogue labels, in the row's candidate order (#1651); absent without a set. */
  readonly candidateLabels?: readonly (readonly CatalogLabelRow[])[];
  /** What the collecting goals say of the copy's stamp (#3132); none, or left out, publishes no key. */
  readonly goals?: readonly AgentCopyGoal[];
}

/** The two further things a **detail** read resolves, and a list row deliberately does not — see
 *  {@link AgentHolding} for why a row is leaner than a record. */
export interface CopyContext extends HoldingContext {
  readonly area: string | null;
  readonly path: string;
}

export function copyDetail(
  collectionId: string,
  row: CopyRow,
  context: CopyContext
): AgentCopyDetail {
  return compact({
    copyId: row.id,
    itemNo: row.itemNo,
    stampId: row.stampId,
    stamp: row.stampName ?? undefined,
    unknownVariant: row.unknownVariant || undefined,
    mainType: row.mainType || undefined,
    variantToSettle: row.unknownVariant || (row.candidates?.length ?? 0) > 1 || undefined,
    candidates: candidateSet(row, context.candidateLabels),
    subtype: subtypeName(row.subtype) ?? undefined,
    catalogNumbers: catalogLabels(context.catalogNumbers),
    area: context.area ?? undefined,
    issue: row.issueName ?? undefined,
    issueYear: row.issueYear ?? undefined,
    condition: row.conditionName ?? undefined,
    certificate: row.certificateStatusName ?? undefined,
    format: row.formatName ?? undefined,
    issueFormat: row.issueFormat?.name,
    inCollection: row.inCollection,
    forSale: row.forSale,
    forTrade: row.forTrade,
    sold: row.sold || undefined,
    location: context.location ?? undefined,
    locationRef: row.locationRef ?? undefined,
    deliveryState: row.deliveryState,
    disposedAt: row.disposedAt ? row.disposedAt.toISOString() : undefined,
    disposalReason: row.disposalReason ?? undefined,
    catalogValue: copyValue(row.value),
    costBasis: row.costBasis ?? undefined,
    notes: row.notes ?? undefined,
    tags: row.tags && row.tags.length > 0 ? row.tags.map((tag) => tag.name) : undefined,
    keepThisOne: row.keepThisOne ? (true as const) : undefined,
    goals: context.goals && context.goals.length > 0 ? [...context.goals] : undefined,
    toReview: row.apiReview
      ? { at: row.apiReview.at, created: row.apiReview.created, changed: [...row.apiReview.fields] }
      : undefined,
    photoUrls: photoUrls(collectionId, row.photos),
    path: context.path,
  });
}

// ── Holdings ─────────────────────────────────────────────────────────────────

/**
 * One held copy, as a holdings list states it.
 *
 * **Leaner than {@link AgentCopyDetail} on purpose.** A list is read twenty-five rows at a time and
 * every field is paid for on each of them, so what survives here is what answers *what is it, in
 * what condition, and where* — the question #710's *Done when* asks. Everything else is one
 * `get_copy` away.
 */
export interface AgentHolding {
  readonly copyId: string;
  readonly itemNo: number;
  readonly stampId: string;
  readonly stamp?: string;
  readonly catalogNumbers: string[];
  /** The copy is identified as one of several candidate stamps (#1651) — see
   *  {@link AgentCandidateSet}. Absent on every other copy. */
  readonly candidates?: AgentCandidateSet;
  /** The variant is still to settle — an umbrella copy, or one with `candidates`. */
  readonly variantToSettle?: boolean;
  readonly issue?: string;
  readonly issueYear?: number;
  /** Absent for a piece — a cover or a fragment — which has no condition (#2383). */
  readonly condition?: string;
  readonly certificate?: string;
  readonly format?: string;
  /** The issue format of the stamp the copy is of (#2445) — the form it was **issued** in, never how
   *  this piece was cut, which is {@link format}. Absent when the stamp is an ordinary stamp. */
  readonly issueFormat?: string;
  readonly location?: string;
  readonly locationRef?: string;
  /** `delivered`, `to_sort`, `ordered` or `in_transit`. A copy on its way is bought and is counted
   *  here (ADR-0032 §7), and *you hold it* is still the wrong thing to say about it — which is what
   *  this field is for. */
  readonly deliveryState: string;
  readonly inCollection: boolean;
  readonly forSale: boolean;
  readonly forTrade: boolean;
  /** Marked *keep this one* (#3124); absent on every other copy. */
  readonly keepThisOne?: true;
  /** What each active collecting goal covering the copy's stamp says (#3132) — as on `get_copy`.
   *  Absent when no active goal covers the stamp, so a collection with no goals pays nothing. */
  readonly goals?: AgentCopyGoal[];
}

export function holding(row: CopyRow, context: HoldingContext): AgentHolding {
  return compact({
    copyId: row.id,
    itemNo: row.itemNo,
    stampId: row.stampId,
    stamp: row.stampName ?? undefined,
    catalogNumbers: catalogLabels(context.catalogNumbers),
    candidates: candidateSet(row, context.candidateLabels),
    variantToSettle: row.unknownVariant || (row.candidates?.length ?? 0) > 1 || undefined,
    issue: row.issueName ?? undefined,
    issueYear: row.issueYear ?? undefined,
    condition: row.conditionName ?? undefined,
    certificate: row.certificateStatusName ?? undefined,
    format: row.formatName ?? undefined,
    issueFormat: row.issueFormat?.name,
    location: context.location ?? undefined,
    locationRef: row.locationRef ?? undefined,
    deliveryState: row.deliveryState,
    inCollection: row.inCollection,
    forSale: row.forSale,
    forTrade: row.forTrade,
    keepThisOne: row.keepThisOne ? (true as const) : undefined,
    goals: context.goals && context.goals.length > 0 ? [...context.goals] : undefined,
  });
}

/** How many copies the whole matched set holds, in each condition. */
export interface AgentConditionCount {
  readonly condition: string;
  readonly copies: number;
}

/**
 * The condition breakdown, over the **whole match** rather than over the page.
 *
 * This is what lets one call answer *what do I hold from this issue and in what condition* when the
 * match is larger than a page. Without it an agent handed twenty-five of ninety rows can state the
 * total — so it knows it was trimmed — and still has nothing to say about the ninety, which is the
 * half of #706's convention a `total` alone does not reach.
 *
 * Ordered by count, largest first, then by name, so the leading entry is the answer and two reads of
 * one collection cannot come back in different orders.
 */
export function conditionCounts(
  counts: ReadonlyMap<string, number>,
  names: ReadonlyMap<string, string>
): AgentConditionCount[] {
  return [...counts.entries()]
    // A piece has no condition (#2383), so it is in no grade's count; its rows say so by omission.
    .filter(([conditionId]) => conditionId !== NO_CONDITION)
    .map(([conditionId, copies]) => ({ condition: names.get(conditionId) ?? conditionId, copies }))
    .sort((a, b) => b.copies - a.copies || a.condition.localeCompare(b.condition));
}

// ── The valuation summary ────────────────────────────────────────────────────

/**
 * What the catalogue says the copies in scope are worth.
 *
 * **The counts are not decoration and never travel apart from the total** (`valuation.md`). A
 * collection is valued against a catalogue the collector has been filling in by hand, so a figure
 * is worth exactly as much as the share of the copies behind it: `unpriced` is a copy no catalogue
 * row matched, `unconvertible` one priced in a currency with no rate to base, and `uncertain` one
 * whose variant is unknown and whose figure is therefore the lowest of its priced variants (#238).
 * A total stated without them would read as the collection's worth.
 */
export interface AgentCatalogueTotal {
  readonly total: string;
  readonly pricedCount: number;
  readonly unpricedCount: number;
  /** Copies left out because their catalogue gives no price on purpose (#1615). */
  readonly markedCount: number;
  readonly unconvertibleCount: number;
  readonly uncertainCount: number;
  /** The share of {@link total} contributed by the uncertain copies. */
  readonly uncertainTotal: string;
  /** Priced copies lowered for their faults (#1560), and what that took off {@link total}. */
  readonly faultReducedCount: number;
  readonly faultReductionTotal: string;
  /** Priced copies whose figure is read from an older catalogue edition (#3070). */
  readonly olderEditionCount: number;
}

/**
 * What the market has actually paid for copies like these (ADR-0022).
 *
 * **`noEvidenceCount` is the point.** Market value exists only where auction results have been
 * recorded, which on a self-built base is a fraction of a collection, and a copy whose key has no
 * datapoints contributes **nothing** — no catalogue-derived stand-in — because a key with no results
 * has no market value at all. A total built from a tenth of the collection must never read as the
 * collection's worth, and these two counts are what stop it.
 */
export interface AgentMarketTotal {
  readonly total: string;
  readonly valuedCount: number;
  readonly noEvidenceCount: number;
  /** Valued copies lowered for their faults (#1560), and what that took off {@link total}. */
  readonly faultReducedCount: number;
  readonly faultReductionTotal: string;
}

/** What the collector actually paid. The three counts partition the copies in scope: a `pending`
 *  copy sits in an open purchase lot whose pool has not been split (#123) and a `none` was never
 *  costed — neither is averaged in at zero, and neither is guessed at. */
export interface AgentCostTotal {
  readonly total: string;
  readonly knownCount: number;
  readonly pendingCount: number;
  readonly noneCount: number;
}

/**
 * The valuation summary over a scope.
 *
 * **Five answers to five different questions, grouped rather than flattened, and that is
 * deliberate.** The catalogue is a published list price, the market is what copies like these have
 * fetched, the cost is what this collector paid, the opening value is what the copies brought in on
 * an opening balance were stated to be worth (#1324), and the write-off is what the copies in scope
 * that are gone had cost. `valuation.md` is emphatic that these must not be blurred; eighteen sibling
 * scalars on one object would invite exactly that, where four named groups make the distinction
 * structural.
 *
 * **The write-off is why the scope here is wider than the holdings list's**, and it is worth stating
 * rather than leaving to be discovered: the underlying read lifts the disposal exclusion on purpose
 * (#396), so this covers the held copies *and* the ones in the same scope that are gone, partitioned
 * into the three totals above and {@link writeOff}. `list_holdings` shows the held ones only, so its
 * `total` and `catalogue.pricedCount` are not meant to agree, and a copy that has left is counted
 * here exactly once.
 */
export interface AgentValuationSummary {
  readonly baseCurrency: string;
  readonly catalogue: AgentCatalogueTotal;
  readonly market: AgentMarketTotal;
  readonly cost: AgentCostTotal;
  /** What the held copies from opening balances were stated to be worth (#1324) — a cost basis for
   *  profit and loss that nobody paid, so never part of {@link cost}. */
  readonly openingValue: AgentCostTotal;
  readonly writeOff: { readonly cost: AgentCostTotal; readonly copies: number };
}

/** The summary shape `getHoldingsValuation` returns, narrowed to what is published. */
export interface HoldingsSummaryRow {
  readonly baseCurrency: string;
  readonly totalBaseAmount: string;
  readonly pricedCount: number;
  readonly unpricedCount: number;
  readonly markedCount: number;
  readonly unconvertibleCount: number;
  readonly uncertainCount: number;
  readonly uncertainBaseAmount: string;
  readonly faultReducedCount: number;
  readonly faultReductionBaseAmount: string;
  readonly olderEditionCount: number;
  readonly market: {
    readonly totalBaseAmount: string;
    readonly valuedCount: number;
    readonly noEvidenceCount: number;
    readonly faultReducedCount: number;
    readonly faultReductionBaseAmount: string;
  };
  readonly cost: {
    readonly totalCostBasis: string;
    readonly knownCount: number;
    readonly pendingCount: number;
    readonly noneCount: number;
  };
  readonly openingValue: HoldingsSummaryRow["cost"];
  readonly writeOff: {
    readonly cost: {
      readonly totalCostBasis: string;
      readonly knownCount: number;
      readonly pendingCount: number;
      readonly noneCount: number;
    };
    readonly count: number;
  };
}

function costTotal(row: HoldingsSummaryRow["cost"]): AgentCostTotal {
  return {
    total: row.totalCostBasis,
    knownCount: row.knownCount,
    pendingCount: row.pendingCount,
    noneCount: row.noneCount,
  };
}

export function valuationSummary(row: HoldingsSummaryRow): AgentValuationSummary {
  return {
    baseCurrency: row.baseCurrency,
    catalogue: {
      total: row.totalBaseAmount,
      pricedCount: row.pricedCount,
      unpricedCount: row.unpricedCount,
      markedCount: row.markedCount,
      unconvertibleCount: row.unconvertibleCount,
      uncertainCount: row.uncertainCount,
      uncertainTotal: row.uncertainBaseAmount,
      faultReducedCount: row.faultReducedCount,
      faultReductionTotal: row.faultReductionBaseAmount,
      olderEditionCount: row.olderEditionCount,
    },
    market: {
      total: row.market.totalBaseAmount,
      valuedCount: row.market.valuedCount,
      noEvidenceCount: row.market.noEvidenceCount,
      faultReducedCount: row.market.faultReducedCount,
      faultReductionTotal: row.market.faultReductionBaseAmount,
    },
    cost: costTotal(row.cost),
    openingValue: costTotal(row.openingValue),
    writeOff: { cost: costTotal(row.writeOff.cost), copies: row.writeOff.count },
  };
}
