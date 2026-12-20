/**
 * What a condition says about a piece, what the AI saw on a scan tile, and whether the two disagree
 * (#3425; ADR-0089 §17). Pure: the scan screens, the settings page, the worker and the unit suite all
 * read the same rules.
 *
 * **The AI never grades a piece.** U against CTO, MNH against MNG cannot be told from a scan, and
 * nothing here tries. The AI only says which **traits** it can see — a postmark, a piece of cover, a
 * perfin on the front; gum and a hinge on the back — and each condition of the collector's own
 * dictionary says what it expects of those traits. A mark contradicts what is seen when the two
 * disagree, and the disagreement is plain code with tests.
 *
 * Two strengths. A **hard** contradiction is one a scan can show beyond doubt — marked mint and a
 * postmark is there, marked on piece and there is no piece, marked never hinged and a hinge is on
 * the back — and is drawn red once a second model agrees. A **weak** one is what a scan easily
 * misses — "used, but no postmark seen" (a light cancel, or one off the edge), a perfin not seen —
 * and is at most amber, shown only when the collector asks for it.
 */

/** A trait the AI can see on a tile, and which side shows it. */
export type ConditionTrait = "postmark" | "onPiece" | "perfin" | "gum" | "hinge";
export type TileSideName = "front" | "back";

export const CONDITION_TRAITS: readonly ConditionTrait[] = ["postmark", "onPiece", "perfin", "gum", "hinge"];

/** What a condition may say about one trait. `any` says nothing, and so never contradicts. */
export type PresenceExpectation = "any" | "present" | "none";
export type PieceExpectation = "any" | "no" | "piece" | "cover";

export interface ConditionExpectations {
  postmark: PresenceExpectation;
  onPiece: PieceExpectation;
  perfin: PresenceExpectation;
  gum: PresenceExpectation;
  hinge: PresenceExpectation;
}

export const NO_EXPECTATIONS: ConditionExpectations = {
  postmark: "any",
  onPiece: "any",
  perfin: "any",
  gum: "any",
  hinge: "any",
};

export const PRESENCE_EXPECTATIONS: readonly PresenceExpectation[] = ["any", "present", "none"];
export const PIECE_EXPECTATIONS: readonly PieceExpectation[] = ["any", "no", "piece", "cover"];

interface TraitDefinition {
  trait: ConditionTrait;
  side: TileSideName;
  /** The settings column's heading. */
  label: string;
  /** The expectations offered, with the word each shows in the settings table. */
  options: readonly { value: string; label: string }[];
  /** What the trait is called in a sentence: "a postmark", "a hinge". */
  noun: string;
}

export const TRAIT_DEFINITIONS: Readonly<Record<ConditionTrait, TraitDefinition>> = {
  postmark: {
    trait: "postmark",
    side: "front",
    label: "Postmark",
    noun: "a postmark",
    options: [
      { value: "any", label: "any" },
      { value: "present", label: "present" },
      { value: "none", label: "none" },
    ],
  },
  onPiece: {
    trait: "onPiece",
    side: "front",
    label: "On piece / cover",
    noun: "a piece of cover",
    options: [
      { value: "any", label: "any" },
      { value: "no", label: "no" },
      { value: "piece", label: "piece" },
      { value: "cover", label: "cover" },
    ],
  },
  perfin: {
    trait: "perfin",
    side: "front",
    label: "Perfin",
    noun: "a perfin",
    options: [
      { value: "any", label: "any" },
      { value: "present", label: "present" },
      { value: "none", label: "none" },
    ],
  },
  gum: {
    trait: "gum",
    side: "back",
    label: "Gum (back)",
    noun: "gum",
    options: [
      { value: "any", label: "any" },
      { value: "present", label: "present" },
      { value: "none", label: "none" },
    ],
  },
  hinge: {
    trait: "hinge",
    side: "back",
    label: "Hinge (back)",
    noun: "a hinge",
    options: [
      { value: "any", label: "any" },
      { value: "present", label: "hinge or trace" },
      { value: "none", label: "none" },
    ],
  },
};

/** The traits one side of a tile shows. */
export function traitsOfSide(side: TileSideName): ConditionTrait[] {
  return CONDITION_TRAITS.filter((t) => TRAIT_DEFINITIONS[t].side === side);
}

export function isConditionTrait(value: string): value is ConditionTrait {
  return (CONDITION_TRAITS as readonly string[]).includes(value);
}

/** One expectation, cleaned: anything not offered for the trait reads as `any`. */
export function cleanExpectation(trait: ConditionTrait, value: unknown): string {
  const allowed = TRAIT_DEFINITIONS[trait].options.map((o) => o.value);
  return typeof value === "string" && allowed.includes(value) ? value : "any";
}

/** A whole set of expectations, cleaned trait by trait. */
export function cleanExpectations(input: Partial<Record<ConditionTrait, unknown>> | null | undefined): ConditionExpectations {
  return {
    postmark: cleanExpectation("postmark", input?.postmark) as PresenceExpectation,
    onPiece: cleanExpectation("onPiece", input?.onPiece) as PieceExpectation,
    perfin: cleanExpectation("perfin", input?.perfin) as PresenceExpectation,
    gum: cleanExpectation("gum", input?.gum) as PresenceExpectation,
    hinge: cleanExpectation("hinge", input?.hinge) as PresenceExpectation,
  };
}

/** The condition's columns, as the database holds them. */
export interface ConditionExpectationColumns {
  expectPostmark: string;
  expectOnPiece: string;
  expectPerfin: string;
  expectGum: string;
  expectHinge: string;
}

export function expectationsFromColumns(row: ConditionExpectationColumns): ConditionExpectations {
  return cleanExpectations({
    postmark: row.expectPostmark,
    onPiece: row.expectOnPiece,
    perfin: row.expectPerfin,
    gum: row.expectGum,
    hinge: row.expectHinge,
  });
}

export function expectationColumns(e: ConditionExpectations): ConditionExpectationColumns {
  return {
    expectPostmark: e.postmark,
    expectOnPiece: e.onPiece,
    expectPerfin: e.perfin,
    expectGum: e.gum,
    expectHinge: e.hinge,
  };
}

/** Whether a condition says anything at all — one that does not can never be contradicted. */
export function saysAnything(e: ConditionExpectations): boolean {
  return CONDITION_TRAITS.some((t) => e[t] !== "any");
}

// ── What was seen ────────────────────────────────────────────────────────────────────────────────

/** What the AI saw of one trait. `onPiece` is `none` / `piece` / `cover`, the others `present` /
 *  `none`; `unsure` from any of them never contradicts anything. */
export type SeenValue = "present" | "none" | "piece" | "cover" | "unsure";

export interface SeenTrait {
  seen: SeenValue;
  /** Beyond reasonable doubt on the picture. A hard contradiction needs it. */
  clear: boolean;
  /** Where on the piece and what it looks like, a few words ("round black, right half"). */
  where: string;
}

/**
 * One read of one side of a tile, as stored on `scan_tile_condition_read`. `picture` names the cut
 * it was read from ({@link pictureKey}); a side cut again or turned since no longer matches, and its
 * read is stale.
 */
export interface ConditionSideRead {
  model: string;
  at: string;
  picture: string;
  traits: Partial<Record<ConditionTrait, SeenTrait>>;
  /** An overprint the AI saw and told apart from a postmark, a few words; null when none. */
  overprint: string | null;
}

/** The cut a side's picture comes from: sheet, box and turn. */
export function pictureKey(side: {
  sheetId: string | null;
  x: number | null;
  y: number | null;
  w: number | null;
  h: number | null;
  turn: number;
}): string | null {
  if (!side.sheetId) return null;
  return [side.sheetId, side.x, side.y, side.w, side.h, side.turn].join(":");
}

/** The pictures a tile's sides are now, as `pictureKey` names them. */
export function tilePictures(tile: {
  frontSheetId: string | null;
  frontX: number | null;
  frontY: number | null;
  frontW: number | null;
  frontH: number | null;
  frontTurn: number;
  backSheetId: string | null;
  backX: number | null;
  backY: number | null;
  backW: number | null;
  backH: number | null;
  backTurn: number;
}): { front: string | null; back: string | null } {
  return {
    front: pictureKey({ sheetId: tile.frontSheetId, x: tile.frontX, y: tile.frontY, w: tile.frontW, h: tile.frontH, turn: tile.frontTurn }),
    back: pictureKey({ sheetId: tile.backSheetId, x: tile.backX, y: tile.backY, w: tile.backW, h: tile.backH, turn: tile.backTurn }),
  };
}

/** What is stored for a tile, read back into the rules' shape. */
export function storedConditionReads(row: {
  front: unknown;
  frontSecond: unknown;
  back: unknown;
  backSecond: unknown;
} | null): TileConditionReads {
  return {
    front: parseSideRead(row?.front),
    frontSecond: parseSideRead(row?.frontSecond),
    back: parseSideRead(row?.back),
    backSecond: parseSideRead(row?.backSecond),
  };
}

/** A stored side read, checked for shape; anything else reads as no read at all. */
export function parseSideRead(value: unknown): ConditionSideRead | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.model !== "string" || typeof v.picture !== "string" || !v.traits || typeof v.traits !== "object") return null;
  const traits: Partial<Record<ConditionTrait, SeenTrait>> = {};
  for (const [key, raw] of Object.entries(v.traits as Record<string, unknown>)) {
    if (!isConditionTrait(key) || !raw || typeof raw !== "object") continue;
    const t = raw as Record<string, unknown>;
    const seen = t.seen;
    if (seen !== "present" && seen !== "none" && seen !== "piece" && seen !== "cover" && seen !== "unsure") continue;
    traits[key] = { seen, clear: t.clear === true, where: typeof t.where === "string" ? t.where : "" };
  }
  return {
    model: v.model,
    at: typeof v.at === "string" ? v.at : "",
    picture: v.picture,
    traits,
    overprint: typeof v.overprint === "string" && v.overprint.trim() ? v.overprint.trim() : null,
  };
}

// ── Comparing ────────────────────────────────────────────────────────────────────────────────────

export type ContradictionStrength = "hard" | "weak";

/**
 * Whether what was seen of a trait contradicts what the condition expects of it, and how firmly.
 * Null when it does not: the condition says nothing (`any`), the AI was unsure, or the two agree.
 * A hard contradiction the AI did not see clearly is weak.
 */
export function contradiction(trait: ConditionTrait, expected: string, seen: SeenTrait | undefined): ContradictionStrength | null {
  if (!seen || expected === "any" || seen.seen === "unsure") return null;
  const strength = baseContradiction(trait, expected, seen.seen);
  if (strength === "hard" && !seen.clear) return "weak";
  return strength;
}

function baseContradiction(trait: ConditionTrait, expected: string, seen: SeenValue): ContradictionStrength | null {
  if (trait === "onPiece") {
    const on = seen === "piece" || seen === "cover";
    if (expected === "no") return on ? "hard" : null;
    if (seen === "none") return "hard";
    // On a piece where a cover was said, or the other way round: worth a look, not a red frame.
    return on && seen !== expected ? "weak" : null;
  }
  if (seen !== "present" && seen !== "none") return null;
  if (seen === expected) return null;
  switch (trait) {
    // Marked unused and a postmark is there: the case the feature is for. Marked used and none is
    // seen: a light cancel, or one off the cut, is easily missed.
    case "postmark":
      return expected === "none" ? "hard" : "weak";
    // A perfin seen where none was said is plain; a small one is easily missed the other way.
    case "perfin":
      return expected === "none" ? "hard" : "weak";
    // No gum where gum was said (paper fibres, remnants) is plain; a scanner flattens the shine of
    // gum, so gum "seen" on a no-gum mark is not.
    case "gum":
      return expected === "present" ? "hard" : "weak";
    // A hinge on a never-hinged mark is plain; a hinge mark not seen is easily missed.
    case "hinge":
      return expected === "none" ? "hard" : "weak";
  }
}

/** How a contradiction is shown: red, amber, or waiting for the second model before it is red. */
export type FlagLevel = "red" | "amber" | "pending";

export interface ConditionFlag {
  trait: ConditionTrait;
  side: TileSideName;
  level: FlagLevel;
  seen: SeenTrait;
  /** Whether the second model read this side and agreed. */
  confirmed: boolean;
}

export interface TileConditionReads {
  front: ConditionSideRead | null;
  frontSecond: ConditionSideRead | null;
  back: ConditionSideRead | null;
  backSecond: ConditionSideRead | null;
}

/**
 * What a tile's mark contradicts, trait by trait. Only reads of the side's **current** picture
 * count (`pictures`), and a trait the collector said *Mark is right* for is never raised. A hard
 * contradiction is red when the second model, having read the same side, agrees; with that second
 * opinion switched off it is red on the first read alone; while it is still to come it is `pending`;
 * when the second model disagrees it is amber.
 */
export function conditionFlags(input: {
  expectations: ConditionExpectations;
  reads: TileConditionReads;
  pictures: { front: string | null; back: string | null };
  dismissed: readonly string[];
  askSecond: boolean;
}): ConditionFlag[] {
  const flags: ConditionFlag[] = [];
  for (const side of ["front", "back"] as const) {
    const first = currentRead(input.reads[side], input.pictures[side]);
    if (!first) continue;
    const second = currentRead(input.reads[side === "front" ? "frontSecond" : "backSecond"], input.pictures[side]);
    for (const trait of traitsOfSide(side)) {
      if (input.dismissed.includes(trait)) continue;
      const seen = first.traits[trait];
      const strength = contradiction(trait, input.expectations[trait], seen);
      if (!strength || !seen) continue;
      if (strength === "weak") {
        flags.push({ trait, side, level: "amber", seen, confirmed: false });
        continue;
      }
      if (!input.askSecond) {
        flags.push({ trait, side, level: "red", seen, confirmed: false });
        continue;
      }
      if (!second) {
        flags.push({ trait, side, level: "pending", seen, confirmed: false });
        continue;
      }
      const agrees = contradiction(trait, input.expectations[trait], second.traits[trait]) === "hard";
      flags.push({ trait, side, level: agrees ? "red" : "amber", seen: agrees ? seen : second.traits[trait] ?? seen, confirmed: agrees });
    }
  }
  return flags;
}

/** A read of the side's picture as it is now, or null when there is none or it is of an older cut. */
export function currentRead(read: ConditionSideRead | null, picture: string | null): ConditionSideRead | null {
  return read && picture && read.picture === picture ? read : null;
}

/**
 * What the worker still has to read for a tile: each side whose picture has no current read (the
 * back only when it is sent), and the second model for each side holding a pending flag.
 */
export function conditionWorkNeeded(input: {
  reads: TileConditionReads;
  pictures: { front: string | null; back: string | null };
  sendBack: boolean;
  /** The tile's flags against its current mark; empty for a tile with no mark. */
  flags: readonly ConditionFlag[];
}): { first: TileSideName[]; second: TileSideName[] } {
  const first: TileSideName[] = [];
  if (input.pictures.front && !currentRead(input.reads.front, input.pictures.front)) first.push("front");
  if (input.sendBack && input.pictures.back && !currentRead(input.reads.back, input.pictures.back)) first.push("back");
  const second = (["front", "back"] as const).filter((side) =>
    input.flags.some((f) => f.side === side && f.level === "pending")
  );
  return { first, second };
}

// ── Saying it ────────────────────────────────────────────────────────────────────────────────────

/** What was seen of a trait, as a phrase: "a postmark is visible", "no piece of cover". */
export function seenPhrase(trait: ConditionTrait, seen: SeenTrait): string {
  if (trait === "onPiece") {
    if (seen.seen === "piece") return "it is on a piece";
    if (seen.seen === "cover") return "it is on a cover";
    return "no piece of cover is visible";
  }
  const noun = TRAIT_DEFINITIONS[trait].noun;
  if (seen.seen === "present") return trait === "gum" ? "gum is visible on the back" : `${noun} is visible`;
  return trait === "gum" ? "no gum is visible on the back" : `no ${noun.replace(/^an? /, "")} is visible`;
}

/** The flag's one sentence: "Marked MNH, but a postmark is visible (round black, right half)." */
export function flagSentence(markAbbreviation: string, flag: ConditionFlag): string {
  const where = flag.seen.where.trim();
  return `Marked ${markAbbreviation}, but ${seenPhrase(flag.trait, flag.seen)}${where ? ` (${where})` : ""}.`;
}

// ── Showing it ───────────────────────────────────────────────────────────────────────────────────

/** The stored reads with every read of an older cut taken out: what a screen is given. */
export function currentReads(reads: TileConditionReads, pictures: { front: string | null; back: string | null }): TileConditionReads {
  return {
    front: currentRead(reads.front, pictures.front),
    frontSecond: currentRead(reads.frontSecond, pictures.front),
    back: currentRead(reads.back, pictures.back),
    backSecond: currentRead(reads.backSecond, pictures.back),
  };
}

/**
 * {@link conditionFlags} for reads already known to be current ({@link currentReads}): the pictures
 * are the reads' own, so a screen that never sees the cut can still ask.
 */
export function flagsOfCurrentReads(input: {
  expectations: ConditionExpectations;
  reads: TileConditionReads;
  dismissed: readonly string[];
  askSecond: boolean;
}): ConditionFlag[] {
  return conditionFlags({
    ...input,
    pictures: { front: input.reads.front?.picture ?? null, back: input.reads.back?.picture ?? null },
  });
}

/**
 * The flags a screen draws: red always, amber only when the collector asked to see the weaker
 * cases, pending never (the second model has not read the side yet, and a frame that appears and
 * goes again is worse than one that comes a few seconds late).
 */
export function visibleFlags(flags: readonly ConditionFlag[], showWeaker: boolean): ConditionFlag[] {
  return flags.filter((f) => f.level === "red" || (f.level === "amber" && showWeaker));
}

/**
 * The conditions that fit what was seen: those that say something about the piece and that nothing
 * read contradicts, not even weakly, in the order given. What *Change to* offers. `excludeId` is
 * the condition marked now.
 */
export function fittingConditions<C extends { id: string; expectations: ConditionExpectations }>(
  conditions: readonly C[],
  reads: TileConditionReads,
  excludeId: string | null
): C[] {
  const seen: Partial<Record<ConditionTrait, SeenTrait>> = {
    ...(reads.front?.traits ?? {}),
    ...(reads.back?.traits ?? {}),
  };
  const sides = { front: reads.front != null, back: reads.back != null };
  return conditions.filter((c) => {
    if (c.id === excludeId || !saysAnything(c.expectations)) return false;
    return CONDITION_TRAITS.every((trait) => {
      if (!sides[TRAIT_DEFINITIONS[trait].side]) return true;
      return contradiction(trait, c.expectations[trait], seen[trait]) === null;
    });
  });
}
