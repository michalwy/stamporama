// What a credential reaches on the MCP endpoint (#2728) — the three declarations `route-auth.ts`
// needs to say it, kept apart from `mcp.ts` since #3235.
//
// **This file exists for what it does not import.** `mcp.ts` loads the official MCP SDK (ADR-0090),
// which costs a noticeable fraction of a second and several megabytes the first time a process
// evaluates it. `route-auth.ts` is imported by every API route and needs only `pinnedReach` and the
// two types, so it takes them from here, and the SDK stays in the one route that speaks the
// protocol. `mcp.ts` re-exports all three, and the name of its own tool (#3695), so everything else goes on importing them from there.
// `tests/unit/agent-api-mcp.test.ts` fails if a second module under `src/` starts importing `mcp.ts`.
//
// What a reach means, and how a call chooses within one, is in `mcp.ts` § *Which collection a call
// acts on*. How a call to `/api/v1` does is in `collection-header.ts`.

/** A collection a credential reaches. */
export interface McpCollection {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
}

/** What a credential reaches: every collection of its account, or a fixed set. */
export interface McpReach {
  /** A grant for all collections, including ones made later. `collections` is still the list now. */
  readonly all: boolean;
  readonly collections: readonly McpCollection[];
}

/** The reach of a credential pinned to one collection — an Assistant token's. */
export function pinnedReach(collection: McpCollection): McpReach {
  return { all: false, collections: [collection] };
}

/** The tool that lists what a credential reaches, which `mcp.ts` serves itself. */
export const LIST_COLLECTIONS_TOOL = "list_collections";
