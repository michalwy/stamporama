// What every view does first: meet its host (#3237, ADR-0091).
//
// A view is a page in a sandboxed frame. It reaches nothing but the host around it, over
// `postMessage`, and the host speaks MCP Apps: it hands the view the tool call it was opened for and
// that call's result, tells it how to look, and passes its tool calls on to this server. The
// protocol is the official view-side library's, `@modelcontextprotocol/ext-apps`; what is here is
// the handful of things each view would otherwise write again.
//
// **A view calls only tools the assistant already has**, plus the view-only reads
// (`VIEW_ONLY_OPERATIONS`). A host does not ask the collector before a call a view makes, so every
// write a view offers sits behind a button a person presses, and nothing a view does publishes,
// sends, bids or moves a sale (`docs/agents/mcp-views.md`).

import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import { answerOf, refusalSentence, type ToolAnswer } from "./answers";

export type { ToolAnswer } from "./answers";

/** What a view is told about the tool call it was opened for. */
export interface ViewEvents {
  /** The call's arguments, as the assistant sent them. Arrives before the result. */
  readonly onInput?: (input: Readonly<Record<string, unknown>>) => void;
  /** The call's answer: its data, and the text the assistant read. */
  readonly onResult?: (answer: ToolAnswer) => void;
  /** The call was stopped before it answered. */
  readonly onCancelled?: () => void;
}

/** A view's line to its host. */
export interface ViewHost {
  /** The library's own object, for what is not wrapped here: a message to the chat, a link, a size. */
  readonly app: App;
  /**
   * Call a tool of this server and read its answer.
   *
   * The `collection` the opening call named is sent along unless `input` names one, so a view acts
   * on the collection the assistant was asked about without each call repeating it. **It throws**
   * the tool's own sentence when the tool refuses, which is written to be shown as it is.
   */
  readonly call: (tool: string, input?: Readonly<Record<string, unknown>>) => Promise<ToolAnswer>;
}

/**
 * Make the page look like the host around it: light or dark, the host's colours, type and corner
 * radii as CSS variables (`base.css` reads them, with its own values where a host sends none), and
 * the insets a phone's edges need.
 */
export function applyHostContext(context: McpUiHostContext | undefined): void {
  if (context === undefined) return;
  if (context.theme !== undefined) applyDocumentTheme(context.theme);
  if (context.styles?.variables !== undefined) applyHostStyleVariables(context.styles.variables);
  if (context.styles?.css?.fonts !== undefined) applyHostFonts(context.styles.css.fonts);
  const insets = context.safeAreaInsets;
  if (insets !== undefined) {
    const root = document.documentElement.style;
    root.setProperty("--view-inset-top", `${insets.top}px`);
    root.setProperty("--view-inset-right", `${insets.right}px`);
    root.setProperty("--view-inset-bottom", `${insets.bottom}px`);
    root.setProperty("--view-inset-left", `${insets.left}px`);
  }
}

/**
 * Connect a view to its host. `name` is the view's folder name; it is how the host's logs tell one
 * view from another.
 *
 * The handlers are set **before** the connection is made: a host may send the call's arguments the
 * moment the handshake ends, and one sent to a view that is not listening yet is lost.
 */
export async function connectView(name: string, events: ViewEvents = {}): Promise<ViewHost> {
  const app = new App({ name: `stamporama-${name}`, version: "1" }, {}, { autoResize: true });
  let collection: unknown;

  app.ontoolinput = (params) => {
    const input = params.arguments ?? {};
    collection = input.collection;
    events.onInput?.(input);
  };
  app.ontoolresult = (params) => events.onResult?.(answerOf(params));
  app.ontoolcancelled = () => events.onCancelled?.();
  app.onhostcontextchanged = (context) => applyHostContext(context);
  app.onteardown = async () => ({});

  await app.connect();
  applyHostContext(app.getHostContext());

  return {
    app,
    async call(tool, input = {}) {
      const sent =
        collection === undefined || collection === null || "collection" in input
          ? input
          : { ...input, collection };
      const result = await app.callServerTool({ name: tool, arguments: { ...sent } });
      const answer = answerOf(result);
      if (result.isError) throw new Error(refusalSentence(answer.text));
      return answer;
    },
  };
}
