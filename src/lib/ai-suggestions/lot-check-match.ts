// Which stamps of the collector's catalogue a stamp seen on a photo of a lot could be (#3815; ADR-0089
// §18). Pure: the catalogue's rows come in, a short ranked list per stamp goes out, and the unit suite
// holds every rule.
//
// The AI says what it sees — country, face value, year, overprint, design, colour — and **the app looks
// the stamp up**, because a catalogue number from a model's memory is often one or two off. The face value
// decides first: two stamps with different values are two stamps, whatever else agrees. What a catalogue
// leaves out (a missing value, a year) is never held against a stamp, and every figure below is a weight
// to be tuned on real photos.

import { foldSearchText } from "../search-fold";

/** A stamp of the catalogue as the matching reads it. */
export interface CatalogueStamp {
  id: string;
  stampNo: number;
  /** The stamp it is a variant of, only where it acts as one (ADR-0010). */
  variantOf: string | null;
  name: string | null;
  denomination: string | null;
  inscriptions: string | null;
  year: number | null;
  issueName: string | null;
  numbers: { vendor: string; number: string }[];
  colour: string | null;
  perforation: string | null;
  watermark: string | null;
  paper: string | null;
  printing: string | null;
}

/** What was read off the photo, as far as it helps to find the stamp. */
export interface SeenStamp {
  value: string | null;
  year: number | null;
  overprint: string | null;
  design: string | null;
  colour: string | null;
  catalogNumber: string | null;
}

// ── The face value ───────────────────────────────────────────────────────────────────────────────

/** Ways the units are written, each list one unit. One letter may stand for several (`f` is a *fenig* and a
 *  *franc*), and what is in no list is not compared. */
const UNITS: readonly (readonly string[])[] = [
  ["gr", "g", "grosz", "grosze", "groszy", "groschen"],
  ["zl", "zloty", "zlote", "zlotych"],
  ["m", "mk", "mark", "marka", "marki", "marek", "rm", "reichsmark"],
  ["pf", "pfg", "p", "f", "pfennig", "pfennige", "rpf", "reichspfennig", "fen", "fenig", "fenigow", "fenigi"],
  ["h", "hal", "haler", "halerzy", "halerze", "heller", "haleru"],
  ["k", "kr", "kor", "korona", "korony", "koron", "krone", "kronen", "koruna", "koruny", "korun", "krona", "kronor"],
  ["g", "gulden", "guldenow"],
  ["c", "ct", "cts", "cent", "cents", "centime", "centimes", "centesimi", "centimos"],
  ["f", "fr", "frs", "franc", "francs", "franken", "frank", "frankow"],
  ["k", "kop", "kopek", "kopeks", "kopeck", "kopecks", "kopiejek", "kopeyka"],
  ["r", "rub", "rbl", "ruble", "rubel", "rubles", "rubli"],
  ["d", "penny", "pence", "p"],
  ["s", "sh", "shilling", "shillings"],
  ["l", "lira", "lire"],
  ["p", "pta", "pts", "ptas", "peseta", "pesetas"],
];
const UNITS_OF = new Map<string, Set<number>>();
UNITS.forEach((names, i) => names.forEach((name) => UNITS_OF.set(name, (UNITS_OF.get(name) ?? new Set()).add(i))));

/** The inflation issues print the number and a word. */
const TIMES: readonly (readonly [RegExp, number])[] = [
  [/^(?:tausend|thousand|tys|tysiac|tysiace|tysiecy|tsd|t)$/, 1e3],
  [/^(?:million|millionen|millions|milion|miliony|milionow|mio|mill)$/, 1e6],
  [/^(?:milliarde|milliarden|milliard|miliard|miliardy|miliardow|billion|mrd)$/, 1e9],
];

const FRACTIONS: Record<string, number> = { "¼": 0.25, "½": 0.5, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3, "⅛": 0.125 };

export interface FaceValue {
  /** The value and, on a semi-postal, what is paid on top: `15+10` is two. */
  parts: number[];
  /** What the unit may be; empty where none is written or none is known. */
  units: ReadonlySet<number>;
}

const NUMBER = /(\d+)\s*\/\s*(\d+)|(\d{1,3}(?:[ .,]\d{3})+(?!\d)|\d+(?:[.,]\d+)?)\s*([¼½¾⅓⅔⅛])?|([¼½¾⅓⅔⅛])/;

/** `1,15` is a decimal, `10.000` and `10 000` are ten thousand. */
function plainNumber(text: string): number {
  return /^\d{1,3}(?:[ .,]\d{3})+$/.test(text) && !text.startsWith("0")
    ? Number(text.replace(/[ .,]/g, ""))
    : Number(text.replace(",", "."));
}

/**
 * A face value as written — `10 gr`, `1,15 zł`, `2½ c`, `15+10 Danzig pfennig`, `6 Groschen on 3 Pf` —
 * as its numbers and its unit. On a surcharge the new value counts: what comes after *on* is the stamp
 * underneath. Null where no number is written.
 */
export function parseFaceValue(text: string | null): FaceValue | null {
  if (!text) return null;
  const now = text.split(/\s+(?:on|na|auf|sur|over)\s+/i)[0];
  const parts: number[] = [];
  let rest = "";
  for (const piece of now.split("+")) {
    const m = NUMBER.exec(piece);
    if (!m) {
      rest += ` ${piece}`;
      continue;
    }
    // `1/2` is a half; `10/20` is no fraction anybody prints, and then the first number counts.
    if (m[1]) parts.push(Number(m[1]) < Number(m[2]) && Number(m[2]) <= 10 ? Number(m[1]) / Number(m[2]) : Number(m[1]));
    else if (m[3]) parts.push(plainNumber(m[3]) + (m[4] ? FRACTIONS[m[4]] : 0));
    else parts.push(FRACTIONS[m[5]]);
    rest += ` ${piece.slice(0, m.index)} ${piece.slice(m.index + m[0].length)}`;
  }
  if (parts.length === 0) return null;
  const words = foldSearchText(rest).split(" ");
  const times = TIMES.find(([word]) => words.some((w) => word.test(w)))?.[1] ?? 1;
  // The longest word that is a unit: in `1 M Gr. Berlin` nothing better can be said.
  const unit = words.filter((w) => UNITS_OF.has(w)).sort((a, b) => b.length - a.length)[0];
  return { parts: parts.map((n) => n * times), units: (unit && UNITS_OF.get(unit)) || new Set() };
}

/** Whether two face values can be one stamp's. `unknown` where either says no number. */
export function compareFaceValues(a: FaceValue | null, b: FaceValue | null): "same" | "different" | "unknown" {
  if (!a || !b) return "unknown";
  const near = (x: number, y: number) => Math.abs(x - y) < 0.005;
  if (!near(a.parts[0], b.parts[0])) return "different";
  // The charity part is small on the stamp and often left out of a catalogue's value.
  if (a.parts.length > 1 && b.parts.length > 1 && !near(a.parts[1], b.parts[1])) return "different";
  if (a.units.size > 0 && b.units.size > 0 && ![...a.units].some((u) => b.units.has(u))) return "different";
  return "same";
}

// ── The rest ─────────────────────────────────────────────────────────────────────────────────────

/** Words that say nothing of which stamp it is. */
const COMMON_WORDS = new Set(
  (
    "the and with von der die das und des dem for from stamp stamps issue series definitive definitives set value " +
    "portrait head bust facing left right profile view showing design inscription text large small numeral"
  ).split(" ")
);

/** The words of a text worth comparing: folded, three letters or more, none of the common ones. */
export function tellingWords(...texts: (string | null)[]): Set<string> {
  const out = new Set<string>();
  for (const text of texts) {
    if (!text) continue;
    for (const word of foldSearchText(text).split(" ")) {
      if (word.length >= 3 && !/^\d+$/.test(word) && !COMMON_WORDS.has(word)) out.add(word);
    }
  }
  return out;
}

/** Two words that are one: equal, or one the other's beginning from five letters on (`eagle`, `eagles`). */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.length >= 5 && long.startsWith(short);
}

function sharedWords(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let n = 0;
  for (const word of a) if ([...b].some((other) => sameWord(word, other))) n += 1;
  return n;
}

/** Stems, so that *reddish*, *czerwona* and *dunkelrot* each name their colour. */
const COLOURS: readonly (readonly string[])[] = [
  ["red", "reddish", "carmine", "scarlet", "vermilion", "rose", "crimson", "czerwon", "karmin", "rot", "rosa"],
  ["orange", "pomarancz"],
  ["brown", "chestnut", "sepia", "bistre", "brazow", "braun"],
  ["yellow", "ochre", "zolty", "zolta", "zolto", "gelb"],
  ["green", "olive", "emerald", "zielon", "oliwk", "grun", "gruen"],
  ["blue", "bluish", "ultramarin", "indigo", "niebiesk", "blau"],
  ["violet", "purple", "lilac", "mauve", "fiolet", "violett"],
  ["grey", "gray", "slate", "szary", "szara", "szaro", "grau"],
  ["black", "czarn", "schwarz"],
  ["red", "pink", "rozow"],
];

/** The colour families a colour's words name: *dark orange red* is two. A stem of five letters or more may
 *  begin the word, any may end it. */
function colourFamilies(text: string | null): Set<number> {
  const words = text ? foldSearchText(text).split(" ") : [];
  const names = (word: string, stem: string) => word.endsWith(stem) || (stem.length >= 5 && word.startsWith(stem));
  const out = new Set<number>();
  COLOURS.forEach((stems, i) => {
    if (words.some((word) => stems.some((stem) => names(word, stem)))) out.add(i);
  });
  return out;
}

const OVERPRINT_WORDS = /overprint|surcharge|nadruk|aufdruck|opt\b|ovpt/;

/** A catalogue number without its country prefix, letters small: `PL 331` and `331` are one. */
const bareNumber = (number: string) => foldSearchText(number).replace(/^[a-z ]+(?=\d)/, "");

/** The weights. What matters is their order of size; real photos tune them. */
const WEIGHT = {
  value: 6,
  yearExact: 3,
  yearNear: 2,
  yearClose: 1,
  yearFar: -2,
  yearAbsurd: -5,
  /** Each shared word, and the most they add together. */
  word: 1.5,
  words: 4,
  overprint: 1.5,
  colour: 1,
  otherColour: -0.5,
  /** Small: a number from the model's memory is a hint, not an answer. */
  number: 2,
};
/** A stamp scoring less is not worth showing. */
export const LEAST_SCORE = 4;

/** A stamp of the catalogue, read once for the many stamps of a photo it is compared with. */
export interface PreparedStamp {
  stamp: CatalogueStamp;
  /** The stamp at the top of its variant chain — itself for a stamp that is no variant. */
  rootId: string;
  face: FaceValue | null;
  year: number | null;
  words: ReadonlySet<string>;
  overprinted: boolean;
  colours: ReadonlySet<number>;
  numbers: ReadonlySet<string>;
}

/** The stamp at the top of each stamp's variant chain, as far as the rows given go. */
export function familyRoots(stamps: readonly Pick<CatalogueStamp, "id" | "variantOf">[]): Map<string, string> {
  const parent = new Map(stamps.map((s) => [s.id, s.variantOf]));
  const roots = new Map<string, string>();
  for (const { id } of stamps) {
    let at = id;
    for (let depth = 0; depth < 10; depth += 1) {
      const up = parent.get(at);
      if (!up || !parent.has(up)) break;
      at = up;
    }
    roots.set(id, at);
  }
  return roots;
}

/** The rows ready to compare. What a variant leaves out is its umbrella's. */
export function prepareCatalogue(stamps: readonly CatalogueStamp[]): PreparedStamp[] {
  const roots = familyRoots(stamps);
  const byId = new Map(stamps.map((s) => [s.id, s]));
  return stamps.map((stamp) => {
    const rootId = roots.get(stamp.id) ?? stamp.id;
    const root = byId.get(rootId) ?? stamp;
    const name = stamp.name ?? root.name;
    const issueName = stamp.issueName ?? root.issueName;
    return {
      stamp,
      rootId,
      face: parseFaceValue(stamp.denomination ?? root.denomination),
      year: stamp.year ?? root.year,
      words: tellingWords(name, root.name, issueName, stamp.inscriptions ?? root.inscriptions),
      overprinted: OVERPRINT_WORDS.test(foldSearchText(`${name ?? ""} ${issueName ?? ""}`)),
      colours: colourFamilies(stamp.colour ?? root.colour ?? name),
      numbers: new Set(stamp.numbers.map((n) => bareNumber(n.number))),
    };
  });
}

/** What was seen, ready to compare. */
interface PreparedSeen {
  face: FaceValue | null;
  year: number | null;
  words: ReadonlySet<string>;
  overprinted: boolean;
  colours: ReadonlySet<number>;
  number: string;
}

function prepareSeen(seen: SeenStamp): PreparedSeen {
  return {
    face: parseFaceValue(seen.value),
    year: seen.year,
    words: tellingWords(seen.design, seen.overprint),
    overprinted: seen.overprint !== null,
    colours: colourFamilies(seen.colour),
    number: seen.catalogNumber ? bareNumber(seen.catalogNumber) : "",
  };
}

export interface StampFit {
  stamp: CatalogueStamp;
  score: number;
  value: "same" | "unknown";
  /** Words of the design or the overprint the catalogue's entry has too. */
  words: number;
  /** The number the AI knew by heart is this stamp's. */
  number: boolean;
}

function yearScore(off: number): number {
  if (off === 0) return WEIGHT.yearExact;
  if (off <= 2) return WEIGHT.yearNear;
  if (off <= 6) return WEIGHT.yearClose;
  if (off <= 12) return 0;
  return off <= 25 ? WEIGHT.yearFar : WEIGHT.yearAbsurd;
}

/** How well a catalogue stamp fits what was seen, or null where it cannot be that stamp. */
function fitOf(seen: PreparedSeen, entry: PreparedStamp): StampFit | null {
  const value = compareFaceValues(seen.face, entry.face);
  if (value === "different") return null;
  let score = value === "same" ? WEIGHT.value : 0;
  if (seen.year !== null && entry.year !== null) score += yearScore(Math.abs(seen.year - entry.year));
  const words = sharedWords(seen.words, entry.words);
  score += Math.min(WEIGHT.words, words * WEIGHT.word);
  if (entry.overprinted) score += seen.overprinted ? WEIGHT.overprint : -WEIGHT.overprint;
  if (seen.colours.size > 0 && entry.colours.size > 0) {
    score += [...seen.colours].some((c) => entry.colours.has(c)) ? WEIGHT.colour : WEIGHT.otherColour;
  }
  const number = seen.number !== "" && entry.numbers.has(seen.number);
  if (number) score += WEIGHT.number;
  return { stamp: entry.stamp, score, value, words, number };
}

/** A stamp and its variants, which a photo mostly cannot tell apart. */
export interface FamilyFit {
  rootId: string;
  /** The best fitting member's. */
  best: StampFit;
  members: StampFit[];
}

/** How many families one stamp is offered, and how many members of each. */
export const MAX_FAMILIES = 6;
export const MAX_FAMILY_MEMBERS = 8;

/** The stamps of the catalogue that what was seen could be, best first, each with its variants. */
export function stampsLikeSeen(seen: SeenStamp, catalogue: readonly PreparedStamp[]): FamilyFit[] {
  const wanted = prepareSeen(seen);
  const families = new Map<string, FamilyFit>();
  for (const entry of catalogue) {
    const fit = fitOf(wanted, entry);
    if (!fit || fit.score < LEAST_SCORE) continue;
    const family = families.get(entry.rootId);
    if (!family) families.set(entry.rootId, { rootId: entry.rootId, best: fit, members: [fit] });
    else {
      family.members.push(fit);
      if (fit.score > family.best.score) family.best = fit;
    }
  }
  const order = (a: StampFit, b: StampFit) => b.score - a.score || a.stamp.stampNo - b.stamp.stampNo;
  const out = [...families.values()].sort((a, b) => order(a.best, b.best)).slice(0, MAX_FAMILIES);
  for (const family of out) family.members.sort(order);
  return out;
}

/** Whether the first family has the value and something of the design, or the very number. */
export function fitsWell(families: readonly FamilyFit[]): boolean {
  const best = families[0]?.best;
  return best !== undefined && best.value === "same" && (best.words > 0 || best.number);
}

/** How far ahead of the next family the first has to be to need no second look. */
export const CLEAR_LEAD = 2.5;

/**
 * The stamp, where the catalogue leaves no doubt which one was seen: one family fits well and no other
 * comes near. It is the **umbrella** where the stamp has variants: which of them it is, a photo does not
 * say. Null sends the stamp to a second look.
 */
export function settledStamp(seen: { sure: boolean }, families: readonly FamilyFit[]): string | null {
  if (!seen.sure || !fitsWell(families)) return null;
  const [first, second] = families;
  if (second && first.best.score - second.best.score < CLEAR_LEAD) return null;
  return first.rootId;
}
