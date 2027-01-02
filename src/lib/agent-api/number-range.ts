// The `number_from` and `number_to` parameters (#3822): a stretch of catalogue numbers, the connector's
// form of the lists' number ranges, on the same reading — the number of the leading catalogue of the
// stamp's own area, a series (`Bl`, `P`) apart from the basic numbers, `12a` with 12.

import { parseTypedNumber, type NumberSelection } from "../catalog-number-ranges";
import { invalidRequest } from "./errors";
import { optionalString } from "./params";
import type { ParameterSpec, ParsedParams } from "./types";

/** The pair, saying what of the operation's rows they narrow. */
export function numberRangeParameters(rows: string): readonly ParameterSpec[] {
  return [
    {
      name: "number_from",
      in: "query",
      type: "string",
      required: false,
      description: `Restrict to ${rows} from this catalogue number on, included — \`100\`, or \`Bl 3\` for a series numbered apart, whose numbers are then the only ones listed. Read in the leading catalogue of the stamp's area, so name an area too; \`12a\` counts as 12. What has no number is left out.`,
    },
    {
      name: "number_to",
      in: "query",
      type: "string",
      required: false,
      description:
        "The same up to this catalogue number, included. With `number_from` it has to be of the same series: `Bl 3` to `Bl 20`.",
    },
  ];
}

/** The stretch asked for, or undefined when neither end was sent. */
export function numberRangeParam(params: ParsedParams): NumberSelection | undefined {
  const read = (name: string) => {
    const text = optionalString(params, name)?.trim() || null;
    if (text === null) return null;
    const number = parseTypedNumber(text);
    if (!number) {
      throw invalidRequest(
        `"${name}" (${JSON.stringify(text)}) is not a catalogue number. Send digits, with the letters of a series in front where there are any: 100, Bl 3.`
      );
    }
    return number;
  };
  const from = read("number_from");
  const to = read("number_to");
  const first = from ?? to;
  if (!first) return undefined;
  if (from && to && from.series !== to.series) {
    throw invalidRequest(
      '"number_from" and "number_to" are of two series, which are numbered apart. Send both with the same letters in front, or none.'
    );
  }
  if (from && to && from.number > to.number) {
    throw invalidRequest(
      `"number_from" (${from.number}) is after "number_to" (${to.number}). Swap them; for one number send it as both.`
    );
  }
  return { kind: "span", series: first.series, from: from?.number ?? null, to: to?.number ?? null };
}
