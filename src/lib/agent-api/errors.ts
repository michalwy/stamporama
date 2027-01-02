// The error an agent can act on (#706).
//
// The binding constraint on this surface is the agent's context window, not bandwidth, and an error
// is where that shows most sharply: a 400 with no body costs a retry that will fail the same way. So
// every error here carries three things — a **stable code** the agent can branch on, **one English
// sentence saying what to do next**, and, where a value was rejected against a closed vocabulary,
// **the values that would have been accepted**.
//
// The third is the one worth the machinery. An agent told `"unknown condition"` guesses again; an
// agent handed the collection's actual condition names corrects itself in one turn. #708 extends the
// same field to the collection's configurable vocabularies — `unknownVocabularyValue` and
// `ambiguousVocabularyValue` below — which is why it lives in this shared helper rather than being
// reinvented in each handler.
//
// Pure: no Prisma, no `next/server`, no `server-only`. The route turns an `ApiError` into a
// response; nothing here knows what a response is.

import { isStampAttributeKind } from "../stamp-attribute-kinds";

/**
 * The codes, with the status each maps to. The map **is** the enumeration — an agent branching on a
 * code and a maintainer choosing a status read the same line, and a code cannot be added without a
 * status being chosen for it.
 */
export const API_ERROR_STATUS = {
  /** The credential is missing, malformed or revoked. */
  unauthorized: 401,
  /** The credential is valid but not allowed to do this. #707 uses it for a `read` token. */
  forbidden: 403,
  /** No operation is bound to this path. */
  unknown_operation: 404,
  /** The operation ran and the thing it was asked about is not in this collection. */
  not_found: 404,
  /** The path is an operation's, but not under this method. */
  method_not_allowed: 405,
  /** A parameter was missing, malformed, or outside its declared vocabulary. */
  invalid_request: 400,
  /** Too many calls in a minute (#3528). Nothing is wrong with this one; `Retry-After` says when. */
  rate_limited: 429,
  /** Whether the credential is good cannot be told at the moment. Nothing is wrong with the request. */
  unavailable: 503,
  /** A defect on our side. Never carries an internal message — see `errorResponseBody`. */
  internal_error: 500,
} as const;

export type ApiErrorCode = keyof typeof API_ERROR_STATUS;

/** Every code, for the OpenAPI document and for anything that wants to enumerate them. */
export const API_ERROR_CODES = Object.keys(API_ERROR_STATUS) as readonly ApiErrorCode[];

export interface ApiErrorBody {
  readonly error: {
    readonly code: ApiErrorCode;
    readonly message: string;
    /** Present only when a value was rejected against a closed set. */
    readonly accepted?: readonly string[];
  };
}

/**
 * An error with a code and a status. Thrown by the parsers and by handlers; caught once, in the
 * route, and rendered by `errorResponseBody`.
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly accepted?: readonly string[];
  /** In how many seconds the same call is worth sending again, for the `Retry-After` header. */
  readonly retryAfter?: number;

  constructor(code: ApiErrorCode, message: string, accepted?: readonly string[], retryAfter?: number) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    if (accepted) this.accepted = accepted;
    if (retryAfter !== undefined) this.retryAfter = retryAfter;
  }

  get status(): number {
    return API_ERROR_STATUS[this.code];
  }

  toBody(): ApiErrorBody {
    return {
      error: this.accepted
        ? { code: this.code, message: this.message, accepted: this.accepted }
        : { code: this.code, message: this.message },
    };
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

/**
 * What to send for anything thrown out of a handler. An `ApiError` is the author saying what the
 * agent should do; anything else is a defect, and its message is deliberately **not** relayed — an
 * internal message is written for a maintainer reading a log, and putting it in front of an agent
 * spends context on a sentence it cannot act on and may carry an internal identifier besides.
 */
export function errorResponseBody(error: unknown): { status: number; body: ApiErrorBody } {
  if (isApiError(error)) return { status: error.status, body: error.toBody() };
  return {
    status: API_ERROR_STATUS.internal_error,
    body: {
      error: {
        code: "internal_error",
        message: "The request failed inside Stamporama. Retry once; if it fails again, report it.",
      },
    },
  };
}

/** A parameter was missing, malformed, or outside its declared vocabulary. */
export function invalidRequest(message: string, accepted?: readonly string[]): ApiError {
  return new ApiError("invalid_request", message, accepted);
}

/**
 * A value was sent for a vocabulary parameter and no row in this collection answers to it (#708).
 *
 * **This is the case the `accepted` field was built for**, and it is why the convention lives in
 * this shared helper rather than in each handler: an agent told only `"unknown condition"` guesses
 * again and fails the same way, and an agent handed the collection's actual condition names corrects
 * itself in one turn. Every operation taking a vocabulary value throws this one, so the sentence
 * cannot come to have eight spellings.
 *
 * The sentence names the vocabulary rather than only the parameter, because an agent that sent an
 * area name to a `condition` parameter has made a different mistake from one that misspelled a
 * condition, and the two are told apart by reading which vocabulary was being matched against.
 */
/** "a condition", "an area", "an issue format" — the article the vocabulary's name takes. */
function withArticle(noun: string): string {
  return /^[aeiou]/i.test(noun) ? `an ${noun}` : `a ${noun}`;
}

/** What an unknown colour, watermark, paper or printing is answered with besides the names there are. */
const ADD_ONCE_AGREED =
  "If it is a new one, ask the collector, and once they agree add it with `add_stamp_attribute_values`.";

export function unknownVocabularyValue(
  value: string,
  vocabulary: string,
  parameter: string,
  accepted: readonly string[]
): ApiError {
  // Four dictionaries can be added to from here, once the collector agrees (#3811).
  const addable = isStampAttributeKind(vocabulary);
  return new ApiError(
    "invalid_request",
    accepted.length === 0
      ? `"${value}" is not ${withArticle(vocabulary)} in this collection, and this collection has no ${vocabulary} configured at all. ${addable ? ADD_ONCE_AGREED : "Ask the collector to add one in Settings."}`
      : `"${value}" is not ${withArticle(vocabulary)} in this collection. Send one of the accepted names, or the id from \`get_collection_vocabulary\`, as "${parameter}".${addable ? ` ${ADD_ONCE_AGREED}` : ""}`,
    accepted
  );
}

/**
 * A vocabulary name matched more than one row, so the id is required (#708).
 *
 * **`accepted` carries the matching ids and deliberately not their names.** Nothing stops a
 * collector naming two areas `Poland`, and handing the names back would hand the ambiguity back with
 * them — the agent would retry the same string for ever. The ids are the only thing that
 * distinguishes the candidates, so they are what the refusal is worth sending.
 *
 * Guessing instead is the alternative worth naming: it would file a copy under the wrong area
 * silently, which on this surface is the one failure that is both invisible and expensive.
 */
export function ambiguousVocabularyValue(
  value: string,
  vocabulary: string,
  parameter: string,
  ids: readonly string[]
): ApiError {
  return new ApiError(
    "invalid_request",
    `"${value}" matches ${ids.length} ${vocabulary} entries in this collection, so the name is not enough. Send one of these ids as "${parameter}"; \`get_collection_vocabulary\` says which is which.`,
    ids
  );
}

/** No operation is bound to this path. */
export function unknownOperation(message: string): ApiError {
  return new ApiError("unknown_operation", message);
}

/** The path matched an operation, but not under this method; `accepted` carries the methods. */
export function methodNotAllowed(message: string, accepted: readonly string[]): ApiError {
  return new ApiError("method_not_allowed", message, accepted);
}

/** The credential is missing, malformed or revoked. */
export function unauthorized(message: string): ApiError {
  return new ApiError("unauthorized", message);
}

/** What the credential is checked with cannot be had at the moment (#3481), so the same call is worth
 *  repeating and a new credential is not. */
export function unavailable(message: string): ApiError {
  return new ApiError("unavailable", message);
}

/** Too many calls in a minute (#3528); `retryAfter` is how many seconds are left of it. */
export function rateLimited(retryAfter: number): ApiError {
  return new ApiError(
    "rate_limited",
    `Too many calls in a minute. Wait ${retryAfter} ${retryAfter === 1 ? "second" : "seconds"} and send the same call again.`,
    undefined,
    retryAfter
  );
}

/**
 * The credential is valid but not allowed to do this — a `read` token on a writing operation
 * (#707). `accepted` carries the scopes that would have worked, which is the same argument the
 * rejected-vocabulary case makes: an agent told only *no* retries blind, and an agent told which
 * scope it would need can say so to the collector in one sentence.
 */
export function forbidden(message: string, accepted?: readonly string[]): ApiError {
  return new ApiError("forbidden", message, accepted);
}

/** The operation ran and the thing it was asked about is not in this collection. */
export function notFound(message: string): ApiError {
  return new ApiError("not_found", message);
}
