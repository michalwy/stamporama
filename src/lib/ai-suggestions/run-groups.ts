/**
 * The sets a card's AI reads already make (#3412; ADR-0089) — the pure half of the card band
 * *✦ N sets on this card*.
 *
 * Every waiting tile's read (#3181) puts a stamp first. Plain code groups the tiles by the **issue**
 * of that first row, in card order: two or more tiles on two or more stamps of one issue are a
 * **set**, opened as a checklist run placed by the AI (#3411); two or more tiles on one stamp, and
 * no set, are a **one stamp** group, opened as the run of one stamp; a lone tile stays as it is.
 * Nothing is asked of the AI and nothing is decided for the collector: every group opens a screen
 * where each tile is checked before anything is created.
 */

import type { AiLikelihood } from "./tile-ai";

/** A waiting tile as the band reads it: its place on the card and its read's first row. */
export interface AiGroupTile {
  tileId: string;
  /** The card it is on — its batch number, in card order (#3418). Absent reads as one card. */
  card?: number;
  /** Its place on that card (`ScanTile.position`). */
  position: number;
  /** The read's first row, or null for a tile with no answer — not read, still reading, none
   * fits, failed. */
  first: {
    stampId: string;
    issueId: string | null;
    likelihood: AiLikelihood;
    label: string;
  } | null;
}

/** How many of a group's tiles sit on one card (#3418). */
export interface AiGroupCard {
  card: number;
  tiles: number;
}

export interface AiSetGroup {
  kind: "set";
  issueId: string;
  /** In card order: card by card, each card's tiles by their place. */
  tileIds: string[];
  /** The cards its tiles are on, in card order (#3418). */
  cards: AiGroupCard[];
  /** The distinct stamps the tiles' first rows name, in card order. */
  stampIds: string[];
  /** How many of the tiles the AI put on their stamp as *most likely*. */
  mostLikely: number;
}

export interface AiOneStampGroup {
  kind: "one-stamp";
  stampId: string;
  label: string;
  tileIds: string[];
  cards: AiGroupCard[];
  mostLikely: number;
}

export type AiRunGroup = AiSetGroup | AiOneStampGroup;

export interface AiRunGroups {
  /** Sets and one-stamp groups, in the card order of their first tile. */
  groups: AiRunGroup[];
  /** Tiles with an answer that make no group — the lone tile of its issue. */
  alone: string[];
  /** Tiles with no answer yet, or none at all. */
  unanswered: number;
}

/** Card order across an order's cards (#3418): card by card, then by place on the card. */
function cardOrder(a: AiGroupTile, b: AiGroupTile): number {
  return (a.card ?? 0) - (b.card ?? 0) || a.position - b.position;
}

/** The cards a group's tiles are on, and how many on each, in card order. */
function cardsOf(bucket: readonly AiGroupTile[]): AiGroupCard[] {
  const cards: AiGroupCard[] = [];
  for (const t of bucket) {
    const card = t.card ?? 0;
    const last = cards[cards.length - 1];
    if (last && last.card === card) last.tiles++;
    else cards.push({ card, tiles: 1 });
  }
  return cards;
}

/**
 * The waiting tiles, grouped by their reads' first rows — of one card (#3412) or, since #3418, of
 * **every card of an order** at once, so a set that runs over two cards of a parcel is one group.
 */
export function aiRunGroups(tiles: readonly AiGroupTile[]): AiRunGroups {
  const ordered = [...tiles].sort(cardOrder);
  const buckets = new Map<string, AiGroupTile[]>();
  let unanswered = 0;
  for (const t of ordered) {
    if (!t.first) {
      unanswered++;
      continue;
    }
    // A stamp on no issue can be no set: it is grouped with itself alone.
    const key = t.first.issueId ? `issue:${t.first.issueId}` : `stamp:${t.first.stampId}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(t);
    else buckets.set(key, [t]);
  }
  const groups: { at: AiGroupTile; group: AiRunGroup }[] = [];
  const alone: string[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.length < 2) {
      alone.push(bucket[0].tileId);
      continue;
    }
    const stampIds = [...new Set(bucket.map((t) => t.first!.stampId))];
    const tileIds = bucket.map((t) => t.tileId);
    const mostLikely = bucket.filter((t) => t.first!.likelihood === "most_likely").length;
    const first = bucket[0].first!;
    const cards = cardsOf(bucket);
    groups.push({
      at: bucket[0],
      group:
        stampIds.length >= 2 && first.issueId
          ? { kind: "set", issueId: first.issueId, tileIds, cards, stampIds, mostLikely }
          : {
              kind: "one-stamp",
              stampId: first.stampId,
              label: first.label,
              tileIds,
              cards,
              mostLikely,
            },
    });
  }
  groups.sort((a, b) => cardOrder(a.at, b.at));
  const tileOf = new Map(ordered.map((t) => [t.tileId, t]));
  alone.sort((a, b) => cardOrder(tileOf.get(a)!, tileOf.get(b)!));
  return { groups: groups.map((g) => g.group), alone, unanswered };
}

/**
 * What one card's band shows of an order's groups (#3418): the groups with a tile on this card —
 * a set that continues on another card included, whole — the tiles on their own that sit here, and
 * this card's tiles without an answer.
 */
export function aiGroupsOnCard(
  all: AiRunGroups,
  card: number,
  cardTiles: readonly AiGroupTile[]
): AiRunGroups {
  const here = new Set(cardTiles.map((t) => t.tileId));
  return {
    groups: all.groups.filter((g) => g.cards.some((c) => c.card === card)),
    alone: all.alone.filter((id) => here.has(id)),
    unanswered: cardTiles.filter((t) => !t.first).length,
  };
}

/** The cards a group runs over beside `card`, in card order (#3418) — what *continues on…* names. */
export function aiGroupOtherCards(group: Pick<AiRunGroup, "cards">, card: number): AiGroupCard[] {
  return group.cards.filter((c) => c.card !== card);
}

/** The words for a group's cards on the band of all scans (#3418): *Batch 1 · 7 · Batch 2 · 5*. */
export function aiGroupCardsText(group: Pick<AiRunGroup, "cards">): string {
  if (group.cards.length === 1) return `Batch ${group.cards[0].card}`;
  return group.cards.map((c) => `Batch ${c.card} · ${c.tiles}`).join(" · ");
}

/** One checklist of a set's issue, as the band offers it. */
export interface AiSetChecklistOption {
  id: string;
  name: string;
  /** How many of the set's suggested stamps it holds. */
  picked: number;
  /** All its stamps. */
  size: number;
}

/**
 * The checklists a set can be opened on, in the issue's own order, and the one it opens on: the
 * checklist holding **most** of the stamps the AI suggested, the first of them on a tie. Null when
 * none holds any — the issue has no checklist, or the stamps are on none — and the band then opens
 * the checklist picker instead.
 */
export function aiSetChecklists(
  stampIds: readonly string[],
  checklists: readonly { id: string; name: string; stampIds: readonly string[] }[]
): { options: AiSetChecklistOption[]; chosenId: string | null } {
  const options = checklists.map((c) => {
    const on = new Set(c.stampIds);
    return {
      id: c.id,
      name: c.name,
      picked: stampIds.filter((s) => on.has(s)).length,
      size: c.stampIds.length,
    };
  });
  let best: AiSetChecklistOption | null = null;
  for (const o of options) if (o.picked > 0 && (!best || o.picked > best.picked)) best = o;
  return { options, chosenId: best?.id ?? null };
}

/** What the band's chip says (#3412), or null when the card makes no group — *on this card*, or
 * *in all scans* for the order's band (#3418). */
export function aiGroupsChipText(
  groups: readonly AiRunGroup[],
  where: "card" | "all" = "card"
): string | null {
  const sets = groups.filter((g) => g.kind === "set").length;
  const same = groups.length - sets;
  const place = where === "all" ? "in all scans" : "on this card";
  if (groups.length === 0) return null;
  if (sets === 0) return `${same} same-stamp ${same === 1 ? "group" : "groups"} ${place}`;
  return `${sets} ${sets === 1 ? "set" : "sets"} ${place}`;
}

/** A set row's count: *12 tiles → 12 of 12 stamps, each once*. */
export function aiSetCountText(
  group: Pick<AiSetGroup, "tileIds" | "stampIds">,
  checklist: Pick<AiSetChecklistOption, "picked" | "size"> | null
): string {
  const tiles = `${group.tileIds.length} tiles`;
  const stamps = checklist
    ? `${checklist.picked} of ${checklist.size} ${checklist.size === 1 ? "stamp" : "stamps"}`
    : `${group.stampIds.length} ${group.stampIds.length === 1 ? "stamp" : "stamps"}`;
  const once = group.stampIds.length === group.tileIds.length ? ", each once" : "";
  return `${tiles} → ${stamps}${once}`;
}

/** What the checklist picker says of the tiles ticked by hand (#3413): the issue most of their reads
 * point at, how many agree, and what the rest look like. */
export interface AiTickedHint {
  issueId: string;
  /** Tiles whose first row is a stamp of that issue. */
  agree: number;
  total: number;
  /** The distinct stamps of the issue the agreeing tiles were put on. */
  stampIds: string[];
  /** The tiles that do not agree, in the order given: their place and what the AI put first, or
   * null for a tile with no answer. */
  others: { position: number; label: string | null }[];
}

/**
 * The issue the ticked tiles' reads agree on (#3413) — the one most of their first rows are on, the
 * first met on a tie. Null when fewer than two tiles agree: one read is no set, and the picker is
 * then left as it always was.
 */
export function aiTickedHint(tiles: readonly AiGroupTile[]): AiTickedHint | null {
  const counts = new Map<string, number>();
  for (const t of tiles) {
    const issueId = t.first?.issueId;
    if (issueId) counts.set(issueId, (counts.get(issueId) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [issueId, n] of counts) if (best === null || n > counts.get(best)!) best = issueId;
  if (best === null || counts.get(best)! < 2) return null;
  const agreeing = tiles.filter((t) => t.first?.issueId === best);
  return {
    issueId: best,
    agree: agreeing.length,
    total: tiles.length,
    stampIds: [...new Set(agreeing.map((t) => t.first!.stampId))],
    others: tiles
      .filter((t) => t.first?.issueId !== best)
      .map((t) => ({ position: t.position, label: t.first?.label ?? null })),
  };
}

/** Whether the agreeing reads make a **set** (#3420): two or more different stamps of the issue, not
 * one stamp read on several tiles — which the ticked tiles' dialog identifies as it stands. */
export function aiTickedIsSet(hint: Pick<AiTickedHint, "stampIds">): boolean {
  return hint.stampIds.length >= 2;
}
