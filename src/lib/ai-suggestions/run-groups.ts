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
  /** Card order (`ScanTile.position`). */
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

export interface AiSetGroup {
  kind: "set";
  issueId: string;
  /** In card order. */
  tileIds: string[];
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

/** The card's waiting tiles, grouped by their reads' first rows. */
export function aiRunGroups(tiles: readonly AiGroupTile[]): AiRunGroups {
  const ordered = [...tiles].sort((a, b) => a.position - b.position);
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
  const groups: { at: number; group: AiRunGroup }[] = [];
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
    groups.push({
      at: bucket[0].position,
      group:
        stampIds.length >= 2 && first.issueId
          ? { kind: "set", issueId: first.issueId, tileIds, stampIds, mostLikely }
          : { kind: "one-stamp", stampId: first.stampId, label: first.label, tileIds, mostLikely },
    });
  }
  groups.sort((a, b) => a.at - b.at);
  const positionOf = new Map(ordered.map((t) => [t.tileId, t.position]));
  alone.sort((a, b) => positionOf.get(a)! - positionOf.get(b)!);
  return { groups: groups.map((g) => g.group), alone, unanswered };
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

/** What the band's chip says (#3412), or null when the card makes no group. */
export function aiGroupsChipText(groups: readonly AiRunGroup[]): string | null {
  const sets = groups.filter((g) => g.kind === "set").length;
  const same = groups.length - sets;
  if (groups.length === 0) return null;
  if (sets === 0) return `${same} same-stamp ${same === 1 ? "group" : "groups"} on this card`;
  return `${sets} ${sets === 1 ? "set" : "sets"} on this card`;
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
