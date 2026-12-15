import "server-only";
import { BUILT_VIEW_HTML } from "../../generated/mcp-views";
import { getViewPicturesOperation } from "./operations/view-pictures";
import type { Operation } from "./types";
import { VIEW_DECLARATIONS, declaredView, type McpView } from "./views";

// What `/api/mcp` serves for MCP Apps (#3237, ADR-0091): the built views, and the operations only a
// view may call. Server-side, and loaded by the MCP route alone — the built documents are compiled
// into this module's import, and no other route has a use for them.

/**
 * **The view-only operations** — a third list beside `OPERATIONS` and `ADMIN_OPERATIONS`, and
 * deliberately not part of the first.
 *
 * `OPERATIONS` is the contract of `/api/v1` and what the assistant is offered. These are what a
 * *view* calls for itself: reads that make no sense as an answer to a model — today, the thumbnails
 * a view draws. They are on `/api/mcp` only, offered only to a request that declares the MCP Apps
 * extension (`mcp.ts`, `operationsOffered`), and each declares `view.visibility: ["app"]`, which
 * tells that host to keep it out of the model's tool list.
 *
 * **Nothing here writes, and nothing here reaches further than the assistant already does**: a call
 * a view makes is not put to the collector for approval. `validateViews` refuses a view-only
 * operation that writes; what a view may *do* it does through the tools in `OPERATIONS`.
 */
export const VIEW_ONLY_OPERATIONS: readonly Operation[] = [getViewPicturesOperation];

/**
 * The views, each with its document as `scripts/build-mcp-views.ts` built it. A declared view with
 * no built document, or a built one nobody declared, fails here — at the first request, in every
 * environment — rather than as a view that silently does not appear.
 */
function builtViews(): readonly McpView[] {
  const declared = new Set(VIEW_DECLARATIONS.map((declaration) => declaration.name));
  const undeclared = Object.keys(BUILT_VIEW_HTML).filter((name) => !declared.has(name));
  if (undeclared.length > 0) {
    throw new Error(
      `mcp-views/ has ${undeclared.join(", ")}, which VIEW_DECLARATIONS (src/lib/agent-api/views.ts) does not declare.`
    );
  }
  return VIEW_DECLARATIONS.map((declaration) => {
    const html = BUILT_VIEW_HTML[declaration.name];
    if (html === undefined) {
      throw new Error(
        `The view "${declaration.name}" is declared and was not built: mcp-views/${declaration.name}/index.html is missing, or the views were not rebuilt (pnpm views:build).`
      );
    }
    return declaredView(declaration, html);
  });
}

export const MCP_VIEWS: readonly McpView[] = builtViews();
