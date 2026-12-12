// **Does a Colnect listing look like more than one stamp?** (#3085, the owner on 2026-12-12) — a seller
// sometimes lists a whole set under one stamp's Colnect item ("Set of 8 stamps Mi:PL 1338A-45A",
// 1.10), and that listing then sets the stamp's lowest price. The only place that says so is the
// seller's own note under the listing (`StoredMarketOffer.note`), written in the seller's language.
//
// This module is the one list of what counts, so a word is added in one place. Matching is on the note
// folded to lower case without accents, on whole words only; each hit is returned with its place in the
// note as written, so the screen can mark it. Pure — `test:unit` holds it.

/** One stretch of a note that looks like more than one stamp. Offsets are into the note as written. */
export interface SetLikeMatch {
  start: number;
  end: number;
  text: string;
}

/** A number of stamps written out: "8 stamps", "8 Marken", "8 znaczków"… — two or more. */
const STAMP_WORDS = [
  "stamps",
  "values",
  "marken",
  "werte",
  "briefmarken",
  "znaczki",
  "znaczkow",
  "wartosci",
  "timbres",
  "valeurs",
  "francobolli",
  "valori",
  "sellos",
  "valores",
  "selos",
  "zegels",
  "postzegels",
  "znamek",
  "znamky",
  "марок",
  "марки",
];

/** Words that call a listing a set or a series, in the languages Colnect's sellers write in. */
const SET_WORDS = [
  "set",
  "sets",
  "series",
  "complete",
  "cpl",
  "compl",
  "satz",
  "serie",
  "serien",
  "komplett",
  "kompl",
  "seria",
  "serii",
  "komplet",
  "kpl",
  "completa",
  "completo",
  "juego",
  "compleet",
  "kompletni",
  "серия",
  "серии",
];

/** Formats that hold more than one stamp. Polish *para* is left out: it is Spanish and Portuguese
 *  for "for". */
const FORMAT_WORDS = [
  "pair",
  "pairs",
  "strip",
  "block",
  "blocks",
  "sheet",
  "sheetlet",
  "paar",
  "streifen",
  "bogen",
  "kleinbogen",
  "pasek",
  "blok",
  "bloczek",
  "arkusz",
  "arkusik",
  "paire",
  "bande",
  "bloc",
  "feuille",
  "feuillet",
  "coppia",
  "striscia",
  "foglietto",
];

const L = "\\p{L}\\p{N}";
const word = (alternatives: readonly string[]) => `(?<![${L}])(?:${alternatives.join("|")})(?![${L}])`;

const PATTERNS: readonly RegExp[] = [
  new RegExp(`(?<![${L}])(?:[2-9]|[1-9]\\d+)\\s*(?:x\\s*)?${word(STAMP_WORDS)}`, "gu"),
  new RegExp(word(SET_WORDS), "gu"),
  new RegExp(word(FORMAT_WORDS), "gu"),
];

/** A catalogue-number range: "1338A-45A", "1338-1345", "1338/45". */
const RANGE = new RegExp(`(?<![${L}])(\\d{3,5})[a-z]?\\s*[-–—/]\\s*(\\d{1,5})[a-z]?(?![${L}])`, "gu");

/** The longest run of stamps a range is taken for. Further apart, two numbers are not one set. */
const MOST_IN_RANGE = 50;

/** The range's end, written short or in full ("1338-45" ends at 1345), when it lies above its start
 *  and close enough to be one set. */
function isRange(from: string, to: string): boolean {
  const start = Number(from);
  const end = to.length < from.length ? Number(from.slice(0, from.length - to.length) + to) : Number(to);
  return end > start && end - start <= MOST_IN_RANGE;
}

/**
 * The note folded to lower case without accents, each folded character mapped back to the character
 * of the note it came from.
 */
function fold(note: string): { text: string; origin: number[] } {
  let text = "";
  const origin: number[] = [];
  let i = 0;
  for (const ch of note) {
    const folded = ch.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (let k = 0; k < folded.length; k++) origin.push(i);
    text += folded;
    i += ch.length;
  }
  origin.push(i);
  return { text, origin };
}

/**
 * Where a seller's note says the listing is more than one stamp, in the note's order, overlapping hits
 * merged — empty for a note that does not, or for no note.
 */
export function setLikeMatches(note: string | null | undefined): SetLikeMatch[] {
  if (!note) return [];
  const { text, origin } = fold(note);
  const spans: Array<[number, number]> = [];
  for (const pattern of PATTERNS) {
    for (const m of text.matchAll(pattern)) spans.push([m.index, m.index + m[0].length]);
  }
  for (const m of text.matchAll(RANGE)) {
    if (isRange(m[1], m[2])) spans.push([m.index, m.index + m[0].length]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else merged.push([...span]);
  }
  return merged.map(([a, b]) => {
    const start = origin[a];
    const end = origin[b];
    return { start, end, text: note.slice(start, end) };
  });
}
