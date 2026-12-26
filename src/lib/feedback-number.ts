import { createHash } from "node:crypto";

// A report's number (#3687; the owner, 2026-12-26): five characters that people can say, such as `4W8PM`.
//
// **It is worked out from the report's identifier, and neither counted nor stored**, so every report has one,
// and it does not tell how many there are. Two reports can share one, so whoever looks for a number gets every
// match, and code, tools and links go by the identifier. It opens nothing.
//
// Server side only, for the hash; a screen is handed the number.

/** No 0, 1, I, L or O, and no vowels. */
const CHARACTERS = "23456789BCDFGHJKMNPQRSTVWXYZ";
const LENGTH = 5;
const COUNT = BigInt(CHARACTERS.length ** LENGTH);

/** The number of the report with this identifier. People have been told these numbers: never change the rule. */
export function feedbackNumber(id: string): string {
  let rest = Number(createHash("sha256").update(id, "utf8").digest().readBigUInt64BE(0) % COUNT);
  let number = "";
  for (let place = 0; place < LENGTH; place += 1) {
    number = CHARACTERS[rest % CHARACTERS.length] + number;
    rest = Math.floor(rest / CHARACTERS.length);
  }
  return number;
}

/** A number as somebody typed it, in lower case too, or null for what no report can have. */
export function parseFeedbackNumber(typed: string): string | null {
  const number = typed.trim().toUpperCase();
  return number.length === LENGTH && [...number].every((character) => CHARACTERS.includes(character)) ? number : null;
}
