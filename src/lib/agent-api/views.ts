// What a **view** is on the MCP endpoint (#3237, ADR-0091) — MCP Apps, the official extension
// `io.modelcontextprotocol/ui`.
//
// A view is one self-contained HTML document the server offers as a `ui://` resource. A tool names
// it in its `_meta.ui.resourceUri` (`OperationView`, `types.ts`); a host that supports the extension
// reads the resource and draws the tool's result in it, in a sandboxed frame beside the answer. A
// host that does not keeps the text answer, which every tool still gives.
//
// **Pure, like the rest of this layer** (`agent-api.md`, *The module layout is the Prisma-free
// split*): the views arrive at the MCP wrapper as an argument, exactly as the operations do, so
// `pnpm test:unit` serves a fixture view through the whole protocol. Where the built documents come
// from is `view-registry.ts`, which is server-side.

import type { McpUiAppResourceConfig } from "@modelcontextprotocol/ext-apps/server";
import { AUCTION_PHOTO_ORIGINS, AUCTION_REVIEW_VIEW } from "./auction-review-shape";
import type { Operation } from "./types";

/** Every view's address starts with this: the scheme the extension requires, and this server's name. */
export const VIEW_URI_PREFIX = "ui://stamporama/";

/** The address of the view built from `mcp-views/<name>/`. */
export function viewUri(name: string): string {
  return `${VIEW_URI_PREFIX}${name}`;
}

/**
 * What a view asks of the host's sandbox, as the extension's `_meta.ui` on the resource: the origins
 * it may load from (`csp`), the browser permissions it wants (`permissions`), whether it wants a
 * border.
 *
 * **There is no `domain`, on purpose** (#3237): a stable sandbox origin is for a view that calls a
 * server of its own, and a view here talks to nobody but its host. Everything it needs comes through
 * the tool result and through tools of this server.
 */
export type ViewSandbox = Omit<NonNullable<NonNullable<McpUiAppResourceConfig["_meta"]>["ui"]>, "domain">;

export interface McpView {
  /** `ui://stamporama/<name>` — what a tool's `view.resourceUri` names. */
  readonly uri: string;
  /** The resource's name in `resources/list`: short, for a person reading a host's resource list. */
  readonly name: string;
  /** One sentence on what the view shows. */
  readonly description: string;
  /** The whole document: one HTML file with its script and styles inline, built by `scripts/mcp-views/`. */
  readonly html: string;
  /** Left out, the host's defaults apply: no outside origin at all, no permission. */
  readonly sandbox?: ViewSandbox;
}

/**
 * A view the app serves, as it is declared: everything about it but the built document.
 *
 * `name` is the view's folder under `mcp-views/` and the last part of its address. `title` is the
 * resource's name in a host's list.
 */
export interface ViewDeclaration {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly sandbox?: ViewSandbox;
}

/**
 * **The views this app serves.** One entry per folder under `mcp-views/` that has an `index.html` —
 * `shared/` is not a view — and `tests/unit/mcp-views.test.ts` holds the two together, so a view
 * cannot be built and not offered, or offered and not built.
 *
 * The foundation is #3237: the pipeline, the protocol and the pictures. The views on it are #3238
 * (auction review), #3239 (issue sheet) and, planned, #3240 (sales). To add one, see
 * `docs/agents/mcp-views.md`.
 */
export const VIEW_DECLARATIONS: readonly ViewDeclaration[] = [
  {
    // #3239: `show_issue_sheet`'s answer — an issue's stamps with their prices and holdings, its
    // checklists and its gaps. It writes nothing; *Ask Claude to fix* is a message to the chat.
    name: "issue-sheet",
    title: "Issue sheet",
    description:
      "One issue as a sheet: its stamps in tree order with their pictures, numbers, prices and the copies held, its checklists, and what is still missing.",
  },
  {
    // #3238: `review_auction_listings`. Lot photos load from the marketplaces' image hosts — those,
    // and only those, are opened in its sandbox; the app fetches none of them.
    name: AUCTION_REVIEW_VIEW,
    title: "Auction review",
    description:
      "Auction listings the assistant found, as cards: the photo, the stamps each holds and what they do for the collecting goals, the bid figures beside today's price, and Watch.",
    sandbox: { csp: { resourceDomains: [...AUCTION_PHOTO_ORIGINS] } },
  },
  // #3240: a proposal for a buyer — its lots with pictures, prices changed and lots taken off
  // through the proposal tools, and the message copied to the collector's clipboard.
  {
    name: "proposal",
    title: "Proposal",
    description:
      "A proposal for a buyer: its lots with their pictures and prices, the total and the message to copy. Prices are changed and lots taken off with the proposal tools; nothing reaches the buyer from here.",
    sandbox: { permissions: { clipboardWrite: {} } },
  },
  // #3240: the open sales and what each waits for, read-only.
  {
    name: "sales-to-handle",
    title: "Sales to handle",
    description:
      "The open sales, oldest first, with the next step of each and whether it waits on the buyer or on the collector. Read-only: each sale opens in Stamporama.",
  },
];

/** A declared view and its built document, as the MCP wrapper serves it. */
export function declaredView(declaration: ViewDeclaration, html: string): McpView {
  return {
    uri: viewUri(declaration.name),
    name: declaration.title,
    description: declaration.description,
    html,
    ...(declaration.sandbox !== undefined ? { sandbox: declaration.sandbox } : {}),
  };
}

/**
 * Everything the views and the tools that name them must satisfy before either is served — a
 * programming error otherwise, thrown at the first `tools/list` or `resources/list` rather than
 * answered wrongly, as `validateOperations` does for a registry entry.
 */
export function validateViews(operations: readonly Operation[], views: readonly McpView[]): void {
  const uris = new Set<string>();
  for (const view of views) {
    if (!view.uri.startsWith(VIEW_URI_PREFIX) || view.uri.length === VIEW_URI_PREFIX.length) {
      throw new Error(`A view's address must start with "${VIEW_URI_PREFIX}": "${view.uri}"`);
    }
    // The SDK looks a resource up by the parsed form of the address it was asked for, so an address
    // that parsing would rewrite could be registered and never found.
    if (new URL(view.uri).toString() !== view.uri) {
      throw new Error(`A view's address must be written as a URL parser writes it: "${view.uri}"`);
    }
    if (uris.has(view.uri)) throw new Error(`Two views have the address "${view.uri}"`);
    uris.add(view.uri);
    if (!/^<!doctype html>/i.test(view.html)) {
      throw new Error(`The view "${view.uri}" is not a whole HTML document`);
    }
    if (view.sandbox !== undefined && "domain" in view.sandbox) {
      throw new Error(`The view "${view.uri}" asks for a sandbox domain, which no view here has`);
    }
  }
  for (const operation of operations) {
    const view = operation.view;
    if (view === undefined) continue;
    if (view.visibility !== undefined && view.visibility.length === 0) {
      throw new Error(`Operation "${operation.name}" declares a view nobody may call it from`);
    }
    if (view.resourceUri !== undefined && !uris.has(view.resourceUri)) {
      throw new Error(
        `Operation "${operation.name}" names the view "${view.resourceUri}", which is not in the view list`
      );
    }
    if (view.resourceUri === undefined && view.visibility === undefined) {
      throw new Error(`Operation "${operation.name}" declares a view and says nothing about it`);
    }
    // A call a view makes is not put to the collector for approval. A write only a view could reach
    // would be a write the assistant does not have, made without that approval — so it cannot exist.
    if (view.visibility !== undefined && !view.visibility.includes("model") && operation.writes) {
      throw new Error(`Operation "${operation.name}" is for views only and writes, which no view-only tool may`);
    }
  }
}
