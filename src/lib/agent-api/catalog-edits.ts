// The pure half of the catalogue writes (#1438): how an agent spells a catalogue's numbers and a
// translated name, the year and date bounds the collector's forms apply, and the refusal a duplicate
// catalogue number earns.
//
// **Per-catalogue and per-language values are `"key: value"` entries in a string list**, because the
// parameter types on this surface are scalars and string lists and nothing richer (#706). `"Mi:
// 100-105"` is how a person would write it anyway, and it is split on the **first** colon only, so a
// value may carry colons of its own.
//
// Pure: no Prisma, so `pnpm test:unit` holds every rule here.

import { normalizeLanguage } from "../languages";
import { NO_PREFIX, parseCatalogueEntries } from "./area-reads";
import { invalidRequest, type ApiError } from "./errors";

/** One `"key: value"` entry, split. */
export interface KeyedEntry {
  readonly key: string;
  readonly value: string;
}

/**
 * Split `"key: value"` entries, refusing one with no colon, an empty side, or a key named twice.
 * `what` names the key in the refusal — *catalogue*, *language*.
 */
export function parseKeyedEntries(
  entries: readonly string[],
  parameter: string,
  what: string,
  example: string
): KeyedEntry[] {
  const seen = new Set<string>();
  return entries.map((entry) => {
    const colon = entry.indexOf(":");
    const key = colon < 0 ? "" : entry.slice(0, colon).trim();
    const value = colon < 0 ? "" : entry.slice(colon + 1).trim();
    if (!key || !value) {
      throw invalidRequest(
        `"${parameter}" entry "${entry}" is not "${what}: value". Write each as \`${example}\` and retry.`
      );
    }
    const folded = key.toLocaleLowerCase();
    if (seen.has(folded)) {
      throw invalidRequest(
        `"${parameter}" names the ${what} "${key}" twice. Send one entry per ${what}.`
      );
    }
    seen.add(folded);
    return { key, value };
  });
}

/**
 * Translated names, `"pl: Nazwa"`, keyed by normalised language code. Only the languages the
 * collection keeps translations in are accepted — the languages its forms offer an input for
 * (#293, #777) — and never its default language, whose text is the plain `name`.
 */
export function parseTranslatedNames(
  entries: readonly string[],
  parameter: string,
  languages: readonly string[],
  defaultLanguage: string
): Map<string, string> {
  const names = new Map<string, string>();
  for (const { key, value } of parseKeyedEntries(entries, parameter, "language", "pl: Znaczki")) {
    const language = checkTranslationLanguage(key, parameter, languages, defaultLanguage);
    if (names.has(language)) {
      throw invalidRequest(`"${parameter}" names the language "${language}" twice. Send one entry per language.`);
    }
    names.set(language, value);
  }
  return names;
}

/** A language code this collection keeps translations in, normalised, or a refusal saying which are. */
export function checkTranslationLanguage(
  raw: string,
  parameter: string,
  languages: readonly string[],
  defaultLanguage: string
): string {
  const language = normalizeLanguage(raw) ?? "";
  if (language === defaultLanguage) {
    throw invalidRequest(
      `"${language}" is this collection's own language, so a name in it is the plain "name" rather than a translation. Send it as "name".`
    );
  }
  if (!languages.includes(language)) {
    throw invalidRequest(
      languages.length === 0
        ? `This collection keeps no translations: it lists and prints in its own language only, so "${parameter}" cannot be used. Send the name as "name".`
        : `"${raw}" is not a language this collection keeps translations in. Use one of the accepted codes.`,
      languages
    );
  }
  return language;
}

/** One catalogue's issue-level prefix as sent: its key, and the prefix — null hands it back to the area. */
export interface IssuePrefixInput {
  readonly key: string;
  readonly prefix: string | null;
}

/**
 * An issue's own prefixes (#377, #1606), spelled as the area operations spell a catalogue (#1539):
 * `"Mi: GG"` gives the issue a prefix of its own, `"Mi"` hands Michel back to the area's prefix.
 * **`"Mi: -"` is refused**: an issue has no *no prefix here* state — no override row is
 * inheritance, and a row always carries a prefix — so the area's own three states are two here.
 */
export function parseIssuePrefixes(entries: readonly string[], parameter: string): IssuePrefixInput[] {
  return parseCatalogueEntries(entries, parameter).map(({ key, areaPrefix }) => {
    if (areaPrefix === "") {
      throw invalidRequest(
        `"${parameter}" entry "${key}: ${NO_PREFIX}" asks for no prefix on this issue, and an issue cannot state that: it either gives a catalogue a prefix of its own or follows its area's. Send "${key}: <prefix>" for a prefix of its own, or "${key}" to follow the area; an area takes "${key}: ${NO_PREFIX}" through \`update_area\`.`
      );
    }
    return { key, prefix: areaPrefix };
  });
}

/** A stamp of the issue whose number a prefix change would make a duplicate, and who holds it already. */
export interface PrefixCollision {
  /** The identity the issue's stamp would take, `Mi·GG 5`. */
  readonly label: string;
  /** The issue's own stamps that would carry it. */
  readonly issueStampIds: readonly string[];
  readonly holders: readonly DuplicateHolder[];
}

/**
 * The refusal for an issue prefix that would give one of its stamps a catalogue number the
 * collection already has under that catalogue and prefix (#1606) — the identity duplicate detection
 * compares (#85). Refused whatever the duplicate setting says, for `duplicateCatalogNumbers`' reason.
 * Both sides are named: the issue's stamp and the stamp that already holds the number, whose ids are
 * in `accepted`.
 */
export function prefixCollisions(collisions: readonly PrefixCollision[]): ApiError {
  const held = collisions.filter((collision) => collision.holders.length > 0);
  const lines = held.map((collision) => {
    const own = collision.issueStampIds.map((id) => `id ${id}`).join(", ");
    return `${collision.label} would be this issue's stamp (${own}) and is already ${collision.holders.map(describeHolder).join(" and ")}`;
  });
  return invalidRequest(
    `${lines.join("; ")}. Nothing was written. A catalogue number names one stamp here, so a prefix that makes two stamps share one is refused — choose another prefix, or correct the numbers first.`,
    [...new Set(held.flatMap((collision) => collision.holders.map((stamp) => stamp.stampId)))]
  );
}

/** The years the collector's forms accept (the issue form, the stamp form). */
export const YEAR_MIN = 1840;
export const YEAR_MAX = 2100;

/** Refuse a year, month or day the collector's own forms would refuse, in their bounds. */
export function checkDatePart(
  value: number,
  parameter: string,
  part: "year" | "month" | "day"
): number {
  const [min, max] = part === "year" ? [YEAR_MIN, YEAR_MAX] : part === "month" ? [1, 12] : [1, 31];
  if (value < min || value > max) {
    throw invalidRequest(`"${parameter}" must be between ${min} and ${max}; ${value} is outside it.`);
  }
  return value;
}

/** One existing stamp a duplicate catalogue number already belongs to. */
export interface DuplicateHolder {
  readonly stampId: string;
  readonly name: string | null;
  readonly issueName: string | null;
  readonly issueYear: number | null;
}

/** One catalogue identity (`Mi·PL 200`) already held, with who holds it. */
export interface DuplicateIdentity {
  readonly label: string;
  readonly stamps: readonly DuplicateHolder[];
}

function describeHolder(stamp: DuplicateHolder): string {
  const series = [stamp.issueName, stamp.issueYear].filter((part) => part !== null && part !== "").join(", ");
  const name = stamp.name ? `"${stamp.name}"` : "a stamp";
  return `${name}${series ? ` in ${series}` : ""} (id ${stamp.stampId})`;
}

/**
 * The refusal for catalogue numbers that already exist in this catalogue under the same prefix —
 * the catalogue identity duplicate detection and the resolver both compare (#85, #1037). **It is
 * refused whatever the collection's duplicate setting says**: the setting decides what a person
 * typing into a form is allowed to override, and an agent that could have found the stamp with
 * `resolve_catalog_numbers` has no business creating a second one. The existing stamps' ids are in
 * `accepted`, so the agent can edit the one that is there instead.
 */
export function duplicateCatalogNumbers(groups: readonly DuplicateIdentity[]): ApiError {
  const held = groups.filter((group) => group.stamps.length > 0);
  const lines = held.map(
    (group) => `${group.label} is already ${group.stamps.map(describeHolder).join(" and ")}`
  );
  return invalidRequest(
    `${lines.join("; ")}. Nothing was written. A catalogue number names one stamp here, so use the stamp that has it — \`get_stamp\` with its id — or correct the number.`,
    [...new Set(held.flatMap((group) => group.stamps.map((stamp) => stamp.stampId)))]
  );
}

// -- Many at once (#2174, #2175) ------------------------------------------------------------

/** The most stamps one `update_stamps` call corrects — the list cap, so the answer fits. */
export const MAX_STAMP_NUMBER_UPDATES = 100;

/** An update's fields: the stamp, and its catalogue numbers, its issue format (#2445), its name
 *  (#3193) or any of them. */
export const STAMP_UPDATE_FIELDS = ["stamp", "catalog_numbers", "issue_format", "name"] as const;

/** What an update must carry besides its stamp — at least one of them. */
export const STAMP_UPDATE_CHANGES = ["catalog_numbers", "issue_format", "name"] as const;

export const STAMP_UPDATE_EXAMPLE = "`stamp=st 123; catalog_numbers=Mi: 124a, Fi: 456`";

export const STAMP_ISSUE_FORMAT_UPDATE_EXAMPLE = "`stamp=Mi Bl 12; issue_format=Souvenir sheet`";

export const STAMP_NAME_UPDATE_EXAMPLE = "`stamp=st 124; name=Eagle`";

/**
 * An update's `catalog_numbers`, `"Mi: 124a, Fi: 456"`, as `update_stamp`'s list of entries. It is
 * split on commas, which is safe because one catalogue's number for one stamp never carries one: in
 * the issue form's syntax a comma separates numbers, and a stamp has one in each catalogue.
 */
export function splitCatalogNumberList(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

/** The most issues one `create_issues` call creates (#2175) — each answered with its whole record. */
export const MAX_ISSUES_PER_CALL = 25;

export const ISSUE_ENTRY_EXAMPLE =
  "`area=Poland`, `year=1950`, `name=Definitives` and `catalog_numbers=Mi: 500-505` on lines of their own, a second catalogue on a second `catalog_numbers=` line";
