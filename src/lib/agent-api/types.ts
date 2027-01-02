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
  /** A list whose handler answers each entry on its own and refuses a blank one there, so that it does
   *  not refuse the whole call (#3811). Without it a blank entry is a request error. */
  readonly answersBlankEntries?: true;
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
   * Set on an operation that writes, and that a credential which may only **read** can still call
   * (#3638, the owner, 2026-12-25): what it writes is the account's own word to whoever runs the
   * installation, and nothing in a collection. `writes` stays true, so a client still sees that the
   * tool writes and can ask first. Never set it on an operation that changes a collection.
   */
  readonly readScopeSuffices?: true;
  /**
   * Set on an operation that changes nothing and that a credential which may only **read** is refused
   * all the same (#3678, the owner, 2026-12-26): what it answers with lets whoever holds it act. The
   * text is the reason, put into the refusal after the operation's name. `writes` stays false, so a
   * client still sees a tool that only reads.
   */
  readonly needsWriteScope?: string;
  /**
   * Set on an operation that is about the **instance** and not about a collection — the
   * administrator's (#2720). `/api/mcp` gives such a tool no `collection` argument and calls it
   * without choosing one (#2728), so its handler must not read `context.collectionId`.
   */
  readonly instance?: true;
  /**
   * Set on a tool that has to do with a **view** (#3237, ADR-0091): one whose result a host draws in
   * a `ui://` resource, one a view calls, or both. See {@link OperationView}.
   */
  readonly view?: OperationView;
  readonly parameters: readonly ParameterSpec[];
  readonly result: OperationResult;
  readonly handler: (context: OperationContext, params: ParsedParams) => Promise<unknown>;
}

/** Who may call a tool on a host that shows views: the model, a view of this server, or both. */
export type ToolVisibility = "model" | "app";

/**
 * What an operation declares about **views** (#3237, ADR-0091) — MCP Apps' `_meta.ui` on the tool,
 * and nothing `/api/v1` reads.
 *
 * - `resourceUri` names the view a host draws this tool's result in: a `ui://` resource in the view
 *   list handed to the MCP wrapper. A tool that views only *call* has none.
 * - `visibility` says who may call it, in the extension's own words. Left out, it is both — the
 *   model and any view of this server. **`["app"]` makes it a view-only tool**: an MCP host keeps it
 *   out of the model's tool list, this server offers it only to a request that declares the MCP Apps
 *   extension, and it lives in `VIEW_ONLY_OPERATIONS`, never in `OPERATIONS` — so no REST path
 *   answers for it and it is not in the OpenAPI document.
 *
 * **A view never widens what the assistant may do** (the project conversation, 2026-12-15): a call
 * a view makes is not put to the collector for approval, so a view calls only operations the
 * assistant already has, and a view-only tool only reads.
 */
export interface OperationView {
  readonly resourceUri?: string;
  readonly visibility?: readonly ToolVisibility[];
}

/** Whether an operation is for views alone: the model is not among those who may call it. */
export function isViewOnly(operation: { readonly view?: OperationView }): boolean {
  const visibility = operation.view?.visibility;
  return visibility !== undefined && !visibility.includes("model");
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

/**
 * An answer **for a view** (#3237): the data the view draws, and the text a host without views — and
 * the model, on one with them — reads instead.
 *
 * MCP carries `text` as the result's text block and `data` as its `structuredContent`, which a host
 * hands to the view and keeps out of the model's context. `/api/v1` answers `data` as JSON
 * (`toJSON`), as it answers every other object.
 *
 * A tool with a view may also answer a plain object: its JSON is then the text, and the same object
 * the `structuredContent`. Use this class when the two should differ — a compact table for a reader,
 * the full rows for the view.
 */
export class ViewAnswer {
  constructor(
    readonly data: Readonly<Record<string, unknown>>,
    readonly text: string
  ) {}

  toJSON(): Record<string, unknown> {
    return { ...this.data };
  }
}
