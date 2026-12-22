// Asking a list of operations, as a connected application asks (#3461).
import { NextRequest } from "next/server";
import { MCP_META, MCP_PROTOCOL_VERSION } from "../../../src/lib/agent-api/mcp";
import type { Account, Call } from "./harness";
import type { Ask, OperationList } from "./lists/types";

/** What a host that draws views says of itself: the tools only views call are offered to no other. */
const META = {
  [MCP_META.protocolVersion]: MCP_PROTOCOL_VERSION,
  "io.modelcontextprotocol/clientInfo": { name: "isolation-suite", version: "0" },
  [MCP_META.clientCapabilities]: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } },
};

/** Whether a tool's answer is a success: a refusal is an ordinary answer that says it is one. */
async function toolSucceeded(value: unknown): Promise<boolean> {
  if (!(value instanceof Response) || value.status >= 400) return false;
  const answer = (await value.clone().json()) as { result?: { isError?: boolean } };
  return answer.result !== undefined && answer.result.isError !== true;
}

/** One tool call over `/api/mcp`, from an application the account let into all of its collections. */
export async function callTool(name: string, args: object, account: Account, address: string): Promise<Response> {
  const { POST } = await import("../../../src/app/api/mcp/route");
  return POST(
    new NextRequest("http://localhost:3000/api/mcp", {
      method: "POST",
      headers: {
        authorization: `Bearer ${account.token}`,
        "content-type": "application/json",
        "x-forwarded-for": address,
        "mcp-protocol-version": MCP_PROTOCOL_VERSION,
        "mcp-method": "tools/call",
        "mcp-name": name,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: META } }),
    })
  );
}

export function toolCalls(list: OperationList): Call[] {
  return Object.entries(list).map(([name, entry]) => {
    const { params, ...notes } = typeof entry === "function" ? { params: entry } : entry;
    return {
      name,
      ...notes,
      succeeded: toolSucceeded,
      make: (ask, account, address) => callTool(name, { collection: ask.id("collection"), ...params(ask) }, account, address),
    };
  });
}

/**
 * The same operations over `/api/v1`. No address there names a collection: the token is one
 * collection's own, so it is always the caller's, and an account without a collection has none.
 */
export async function pathCalls(list: OperationList): Promise<Call[]> {
  const { OPERATIONS } = await import("../../../src/lib/agent-api/registry");
  const routes = (await import("../../../src/app/api/v1/[...path]/route")) as Record<string, PathHandler>;
  return OPERATIONS.flatMap((operation) => {
    const entry = list[operation.name];
    if (!entry) return [];
    const { params, ...notes } = typeof entry === "function" ? { params: entry } : entry;
    return [
      {
        name: `${operation.method} /api/v1${operation.path}`,
        ...notes,
        succeeded: (value) => value instanceof Response && value.status < 400,
        make: async (ask, _account, address) => {
          const given = params(ask);
          const placed = (where: string) => operation.parameters.filter((spec) => spec.in === where && spec.name in given);
          const filled = placed("path").reduce((at, { name }) => at.replace(`{${name}}`, encodeURIComponent(String(given[name]))), operation.path);
          const url = new URL(`http://localhost:3000/api/v1${filled}`);
          for (const { name } of placed("query")) for (const value of [given[name]].flat()) url.searchParams.append(name, String(value));
          const body = Object.fromEntries(placed("body").map(({ name }) => [name, given[name]]));
          const request = new NextRequest(url, {
            method: operation.method,
            headers: { authorization: `Bearer ${ask.secret("token")}`, "content-type": "application/json", "x-forwarded-for": address },
            body: operation.method === "GET" ? undefined : JSON.stringify(body),
          });
          const path = filled.split("/").filter(Boolean).map(decodeURIComponent);
          return routes[operation.method](request, { params: Promise.resolve({ path }) });
        },
      } satisfies Call,
    ];
  });
}

type PathHandler = (request: NextRequest, context: { params: Promise<{ path: string[] }> }) => Promise<Response>;

/** What a tool answered, read back as the object it wrote out. */
async function toolAnswer(response: Response): Promise<Record<string, unknown>> {
  const answer = (await response.json()) as { result?: { content?: { text?: string }[] }; error?: object };
  const text = answer.result?.content?.[0]?.text;
  if (text === undefined) return { ...answer.error };
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { refused: text };
  }
}

/**
 * An import's file names rows of its own, long after the call that started it. For each kind of
 * import, a file is sent, judged, written and taken back.
 */
export function importCalls(rows: Readonly<Record<string, (ask: Ask) => object>>): Call[] {
  return Object.entries(rows).map(([kind, row]) => ({
    name: `import of ${kind}`,
    keepsWords: ["agent_import_row"],
    succeeded: (value) => {
      const [, , applied, reverted] = value as Record<string, unknown>[];
      return applied?.written === 1 && reverted?.reverted === 1;
    },
    make: async (ask, account, address) => {
      const tool = async (name: string, args: object) => toolAnswer(await callTool(name, args, account, address));
      const file = `${JSON.stringify(row(ask))}\n`;
      const created = await tool("create_import", { kind });
      if (typeof created.uploadUrl !== "string") return [created];
      const { PUT } = await import("../../../src/app/api/files/[key]/route");
      const key = created.uploadUrl.split("/").at(-1) ?? "";
      await PUT(new NextRequest(created.uploadUrl, { method: "PUT", headers: { "x-forwarded-for": address }, body: file }), {
        params: Promise.resolve({ key }),
      });
      const named = { import_id: created.importId };
      const answers = [created];
      for (const step of ["preview_import", "apply_import", "revert_import"]) answers.push(await tool(step, named));
      return answers;
    },
  }));
}
