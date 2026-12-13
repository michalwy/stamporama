// The vocabulary of the versioned agent API (#706): what an *operation* is, and what an operation
// may take as input. Everything downstream — the REST dispatcher, the OpenAPI document, and the MCP
// tool list (#709) — reads these declarations and nothing else, which is the whole point of the
// registry: one place to add an operation, two wrappers generated from it.
//
// **This module imports nothing.** It is the base of the agent-api layer, and it stays that way so
// that a handler may import it without the registry importing the handler back — the `src/lib`
// cycle that typechecks, passes every test, and then throws at module-init in the real app
// (`platform.md`). The direction is fixed: handlers import these types and the helpers beside them;
// only `registry.ts` imports handlers.
//
// It also carries no `server-only`, deliberately. `pnpm test:unit` forbids Prisma anywhere in its
// import graph and `tests/unit/unit-suite-purity.test.ts` walks that graph to prove it, so the parts
// of this layer worth unit-testing — the parsers, the list window, the path matcher, the document
// generator — have to be reachable from a test. Only `registry.ts` and the route handlers are
// server-side.

/** The HTTP methods an operation may bind to. Kept closed so the dispatcher can enumerate them. */
export const HTTP_METHODS = ["GET", "POST", "PATCH", "DELETE"] as const;

export type HttpMethod = (typeof HTTP_METHODS)[number];

/** The types a parameter may declare. Deliberately small — see `params.ts` for why. */
export type ParameterType = "string" | "integer" | "boolean" | "string[]";

/**
 * Where a parameter is read from. `path` values come out of the matched route template, `query` out
 * of the query string, and `body` out of a JSON object — which only a writing method has.
 */
export type ParameterLocation = "path" | "query" | "body";

export interface ParameterSpec {
  /** The name the agent uses, in `snake_case`. */
  readonly name: string;
  readonly in: ParameterLocation;
  readonly type: ParameterType;
  readonly required: boolean;
  /**
   * One English sentence, written for a model rather than for a changelog. It is what the agent
   * reads in the OpenAPI document and, through #709, as the MCP tool's parameter description.
   */
  readonly description: string;
  /**
   * The accepted values, where the parameter has a closed vocabulary. A rejected value comes back
   * carrying this list, which is what lets an agent correct itself instead of retrying blind
   * (#708 extends the same shape to the collection's own configurable vocabularies).
   */
  readonly values?: readonly string[];
}

/** A parameter value after parsing. `undefined` means an optional parameter was not supplied. */
export type ParamValue = string | number | boolean | readonly string[];

/** The validated inputs handed to a handler: declared names only, already typed. */
export type ParsedParams = Readonly<Record<string, ParamValue | undefined>>;

/**
 * Who the call is acting as. There is no collection id in any `/api/v1` path, because an Assistant
 * token is pinned to exactly one collection — so the collection is resolved *from* the credential
 * and arrives here rather than being restated by the caller.
 */
export interface OperationContext {
  readonly ownerId: string;
  readonly collectionId: string;
}

/**
 * What an operation answers with. `list` is not decoration: it makes the response conventions
 * visible in the generated document, so an agent reading the spec can see that a list states its
 * full `total` and may be trimmed, rather than having to discover it from a truncated answer.
 */
export type OperationResult =
  | { readonly kind: "object"; readonly description: string }
  | {
      readonly kind: "list";
      readonly description: string;
      /** The most rows one call may ask for, when it is not `MAX_LIST_LIMIT` (#2170). */
      readonly maxLimit?: number;
    };

export interface Operation {
  /**
   * The operation's identity, in `snake_case`, and a **task-shaped verb** rather than a resource:
   * `find_unlisted_copies`, not `GET /items` with eighteen filters. An agent resolves a wide
   * parameter surface by guessing and a named task by reading. It is the OpenAPI `operationId` and
   * the MCP tool name, so it is stable once published.
   */
  readonly name: string;
  readonly method: HttpMethod;
  /**
   * The path relative to `/api/v1`, leading slash included, with `{name}` for a path parameter:
   * `/items`, `/items/{itemId}`. Every `{name}` needs a matching `in: "path"` parameter.
   */
  readonly path: string;
  /**
   * What the operation does, in English, written for a model to read. #709 puts it **first** in the
   * MCP tool description, with `result.description` after it — an MCP tool has one description
   * field, and a model decides whether to call a tool from both halves.
   */
  readonly description: string;
  /**
   * Whether the operation writes. Declared here so that one place decides it: #707 reads it to
   * refuse a `read` token, and the OpenAPI document says so to the agent.
   */
  readonly writes: boolean;
  /**
   * Set on an operation that is about the **instance** and not about a collection — the
   * administrator's (#2720). `/api/mcp` gives such a tool no `collection` argument and calls it
   * without choosing one (#2728), so its handler must not read `context.collectionId`.
   */
  readonly instance?: true;
  readonly parameters: readonly ParameterSpec[];
  readonly result: OperationResult;
  readonly handler: (context: OperationContext, params: ParsedParams) => Promise<unknown>;
}

/** One picture of an {@link ImageAnswer}: its bytes, base64, and a short line naming it, when the
 *  answer carries several (#3158). */
export interface AnswerPicture {
  readonly mimeType: string;
  /** The picture's bytes, base64. */
  readonly data: string;
  readonly label?: string;
}

/**
 * An answer that **is a picture** (#2727), or a few (#3158): what `get_feedback_attachment` hands an
 * agent so the model can look at a screenshot rather than be told where one is, and what the scan-tile
 * reads hand it so it can look at a tile and at the stamps it could be. MCP draws it as a text block
 * carrying `caption` as JSON followed by an image block per picture, each after its `label` when it
 * has one (`mcp.ts`). `/api/v1` answers it as JSON — the caption's fields and `pictures` — through
 * `toJSON`, which is what `NextResponse.json` calls.
 */
export class ImageAnswer {
  constructor(
    readonly caption: Readonly<Record<string, unknown>>,
    readonly pictures: readonly AnswerPicture[]
  ) {}

  toJSON(): Record<string, unknown> {
    return { ...this.caption, pictures: this.pictures };
  }
}
