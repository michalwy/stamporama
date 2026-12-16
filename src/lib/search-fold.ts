/**
 * Folding text for the catalogue search (#3274): **case, diacritics and punctuation do not matter**,
 * so `lodz` finds *Łódź* and `zolty` finds *żółty*, without a PostgreSQL extension.
 *
 * The same fold runs in two places that must agree to the character:
 *
 * - **in the database**, as the SQL function `search_fold(text)` that the migration
 *   `20261216110000_catalogue_search_fold` defines and that triggers write into the `searchName`
 *   column of `stamp`, `issue`, `stamp_translation` and `issue_translation` on every insert and
 *   update — built-in `replace`, `translate`, `lower`, `regexp_replace` and `btrim` only;
 * - **here**, on the text typed into a search box, before it is compared with that column.
 *
 * The steps, in this order on both sides: the few letters that fold to two (`ß` → `ss`, `æ` → `ae`)
 * are replaced; every other accented Latin letter (Latin-1 Supplement, Latin Extended-A and -B),
 * capital or small, is translated to its small base letter (`Ł` → `l`, `Ó` → `o`, `ś` → `s`), and
 * the separators (white space, ASCII punctuation, typographic dashes and quotes) to a space; what is
 * left is lower-cased; runs of spaces become one; the ends are trimmed. The tables are below and in
 * the migration; `tests/integration/catalogue-search-fold.test.ts` asserts the two give the same
 * answer for every character in them.
 *
 * Letters outside the table (Cyrillic, Greek) are only lower-cased, which on a database whose
 * locale does not lower-case them is where the two could differ — so the search boxes keep the
 * old case-insensitive `contains` beside the folded one, and nothing that matched before stops
 * matching.
 */

/** Letters that fold to two letters, replaced before the table below. */
export const SEARCH_FOLD_PAIRS: readonly (readonly [string, string])[] = [["ß", "ss"], ["ẞ", "ss"], ["Æ", "ae"], ["æ", "ae"], ["Œ", "oe"], ["œ", "oe"], ["Þ", "th"], ["þ", "th"], ["Ĳ", "ij"], ["ĳ", "ij"]];

/** Accented Latin letters, each translated to the letter at the same place in {@link SEARCH_FOLD_TO}. */
export const SEARCH_FOLD_FROM = "ÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝàáâãäåçèéêëìíîïðñòóôõöøùúûüýÿĀāĂăĄąĆćĈĉĊċČčĎďĐđĒēĔĕĖėĘęĚěĜĝĞğĠġĢģĤĥĦħĨĩĪīĬĭĮįİıĴĵĶķĹĺĻļĽľĿŀŁłŃńŅņŇňŌōŎŏŐőŔŕŖŗŘřŚśŜŝŞşŠšŢţŤťŦŧŨũŪūŬŭŮůŰűŲųŴŵŶŷŸŹźŻżŽžƀƗƚƠơƯưǍǎǏǐǑǒǓǔǕǖǗǘǙǚǛǜǞǟǠǡǦǧǨǩǪǫǬǭǰǴǵǸǹǺǻȀȁȂȃȄȅȆȇȈȉȊȋȌȍȎȏȐȑȒȓȔȕȖȗȘșȚțȞȟȦȧȨȩȪȫȬȭȮȯȰȱȲȳȽɃ";

/** The small base letter of each letter in {@link SEARCH_FOLD_FROM}. */
export const SEARCH_FOLD_TO = "aaaaaaceeeeiiiidnoooooouuuuyaaaaaaceeeeiiiidnoooooouuuuyyaaaaaaccccccccddddeeeeeeeeeegggggggghhhhiiiiiiiiiijjkkllllllllllnnnnnnoooooorrrrrrssssssssttttttuuuuuuuuuuuuwwyyyzzzzzzbiloouuaaiioouuuuuuuuuuaaaaggkkoooojggnnaaaaaaeeeeiiiioooorrrruuuusstthhaaeeooooooooyylb";

/** What separates words: white space, ASCII punctuation, typographic dashes, quotes, the ellipsis,
 * the middle dot, the bullet and the no-break space — each read as a space. */
export const SEARCH_FOLD_SEPARATORS = "\t\n\r!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~\u00a0\u00ab\u00b7\u00bb\u2010\u2011\u2012\u2013\u2014\u2015\u2018\u2019\u201a\u201b\u201c\u201d\u201e\u201f\u2022\u2026";

const TRANSLATE = new Map<string, string>();
for (let i = 0; i < SEARCH_FOLD_FROM.length; i++) TRANSLATE.set(SEARCH_FOLD_FROM[i], SEARCH_FOLD_TO[i]);
for (const ch of SEARCH_FOLD_SEPARATORS) TRANSLATE.set(ch, " ");

/** The text as the `searchName` column holds it — see the module comment for the steps. */
export function foldSearchText(text: string): string {
  let s = text;
  for (const [from, to] of SEARCH_FOLD_PAIRS) s = s.split(from).join(to);
  let out = "";
  for (const ch of s) out += TRANSLATE.get(ch) ?? ch;
  return out.toLowerCase().replace(/ +/g, " ").trim();
}

/**
 * What a `searchName` column is asked for a search box's text: contained in it, or — typed in
 * double quotes (#2545) — equal to it. Case-sensitive on purpose, since both sides are already
 * lower case; `null` when the text folds to nothing (only punctuation), which then asks nothing.
 */
export function foldedSearchFilter(
  text: string,
  exact?: boolean
): { contains: string } | { equals: string } | null {
  const folded = foldSearchText(text);
  if (folded === "") return null;
  return exact ? { equals: folded } : { contains: folded };
}

/**
 * The `OR` entries a search box asks of a stamp's or an issue's name: the old case-insensitive
 * match on `name` (`plain`, kept so nothing that matched before stops matching), the row's own
 * folded name, and the folded name of any of its translations.
 */
export function nameSearchClauses(plain: unknown, text: string, exact?: boolean): Record<string, unknown>[] {
  const folded = foldedSearchFilter(text, exact);
  const clauses: Record<string, unknown>[] = [{ name: plain }];
  if (folded) clauses.push({ searchName: folded }, { translations: { some: { searchName: folded } } });
  return clauses;
}

/** The in-memory twin of {@link foldedSearchFilter}, for a value already read. */
export function foldedSearchMatches(value: string | null | undefined, text: string, exact?: boolean): boolean {
  const folded = foldSearchText(text);
  if (folded === "" || !value) return false;
  const v = foldSearchText(value);
  return exact ? v === folded : v.includes(folded);
}
