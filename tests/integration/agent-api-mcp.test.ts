import { describe, it, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "../../src/lib/db";
import { createAssistantToken, revokeAssistantToken } from "../../src/lib/api-tokens";
import { DELETE, GET, POST } from "../../src/app/api/mcp/route";
import {
  JSON_RPC,
  LATEST_LEGACY_MCP_PROTOCOL_VERSION,
  LEGACY_MCP_PROTOCOL_VERSIONS,
  LIST_COLLECTIONS_TOOL,
  MCP_META,
  MCP_PROTOCOL_VERSION,
  MODERN_MCP_PROTOCOL_VERSIONS,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
  buildCallerToolList,
  handleMcpMessage,
  pinnedReach,
} from "../../src/lib/agent-api/mcp";
import { assertAgentApiScope, resolveAgentApiCaller } from "../../src/lib/route-auth";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { mcpChallenge, oauthBaseUrl } from "../../src/lib/oauth-rules";
import { resetRateLimits } from "../../src/lib/rate-limit-store";

// Counted apart from the other files, which share the database and the caller's address (#3449).
resetRateLimits();

// **#709's endpoint, driven the way a client drives it** (`agent-api.md`).
//
// `tests/unit/agent-api-mcp.test.ts` holds the whole protocol layer, because it is a pure function
// of an operation list. What it cannot hold is everything this file is about: that the **route**
// wires the pure half to the real one — that a real hashed `stmpa_…` row authenticates, that the
// collection is derived from it, that the scope on that row is what the wrapper enforces, and that
// `tools/call` returns an answer that came out of Postgres. Those are the claims a fixture cannot
// make, which is the same reason `agent-api-auth.test.ts` and `agent-api-vocabulary.test.ts` exist.
//
// **Since #3235 the protocol between the route and the registry is the official MCP SDK**
// (ADR-0090). Every case below was written against the hand-rolled one and passes against the SDK;
// two assertions changed with it and say so where they are, and two cases are new: the whole real
// registry's tools arrive as generated in both eras, and the answer is JSON whatever a client says
// it accepts.
//
// **What it still does not establish, said rather than left to be assumed.** No third-party MCP
// client library has spoken to this endpoint over a socket. This calls the exported route handlers
// with real `Request` objects, so framing, header negotiation and whatever a particular client does
// at connect time are untested here — #709's *Done when* asks for a client to connect and list the
// tools, and that half needs a person with one. `docs/user-guide/agent-api.md` is the instructions
// for doing it.
//
// **One line of the route used to be covered by nothing below, and #711 closed it.** That paragraph
// read: *replacing the route's `assertScope` binding with a no-op leaves every test in this file
// green, because nothing in `OPERATIONS` writes and no request can therefore be refused* — true when
// written, quoted rather than deleted, and it will go on arriving in anything copied from it. With
// `draft_offer`, `set_offer_price` and `set_offer_text` in the registry a `read` token calling one
// through this wrapper is refused by that binding; the assertion lives in
// `tests/integration/agent-api-offers.test.ts`, because the request needs a real offer and a real
// platform, which is that file's fixture rather than this one's.

const ts = Date.now();

/** One JSON-RPC request, as an MCP client would post it. */
function mcpRequest(
  token: string | null,
  body: unknown,
  extraHeaders: Record<string, string> = {}
): NextRequest {
  return new NextRequest("http://localhost/api/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  });
}

interface JsonRpcBody {
  jsonrpc: string;
  id: string | number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

async function post(token: string, body: unknown): Promise<{ status: number; body: JsonRpcBody }> {
  const response = await POST(mcpRequest(token, body));
  return { status: response.status, body: (await response.json()) as JsonRpcBody };
}

/** The `result` of a call, asserted to be one. */
async function resultOf(token: string, body: unknown): Promise<Record<string, unknown>> {
  const response = await post(token, body);
  assert.equal(response.status, 200);
  assert.equal(
    response.body.error,
    undefined,
    `expected a result, got ${JSON.stringify(response.body.error)}`
  );
  assert.ok(response.body.result);
  return response.body.result;
}

function toolText(result: Record<string, unknown>): string {
  const content = result.content as readonly { type: string; text: string }[];
  assert.equal(content[0].type, "text");
  return content[0].text;
}

describe("the remote MCP endpoint", () => {
  let userId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let readWriteToken: string;
  let readToken: string;

  before(async () => {
    // Unique per run, like every other file here: the suite isolates by id, and a fixed one
    // survives a run whose `before` threw.
    userId = (
      await prisma.user.create({
        data: {
          id: `test-user-mcp-${ts}`,
          name: "MCP User",
          email: `test-mcp-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      })
    ).id;
    collectionId = (
      await prisma.collection.create({
        data: { name: "MCP", slug: `mcp-${ts}`, baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { name: "Other", slug: `mcp-other-${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;

    // Real vocabulary rows, so `tools/call` has something to answer with that could only have come
    // out of the database — and one row in the *other* collection, so that an answer scoped to the
    // wrong one is visible rather than merely unlikely.
    await prisma.stampCondition.create({
      data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 },
    });
    await prisma.stampCondition.create({
      data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 1 },
    });
    await prisma.stampCondition.create({
      data: {
        collectionId: otherCollectionId,
        name: "Should Not Appear",
        abbreviation: "SNA",
        sortOrder: 0,
      },
    });

    readWriteToken = (
      await createAssistantToken(userId, collectionId, {
        label: "mcp agent",
        scope: "read_write",
        kind: "agent",
      })
    ).token;
    readToken = (
      await createAssistantToken(userId, collectionId, {
        label: "mcp agent, read only",
        scope: "read",
        kind: "agent",
      })
    ).token;
  });

  after(async () => {
    const ids = [collectionId, otherCollectionId];
    await prisma.assistantToken.deleteMany({ where: { collectionId: { in: ids } } });
    await prisma.stampCondition.deleteMany({ where: { collectionId: { in: ids } } });
    await prisma.collection.deleteMany({ where: { id: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it("refuses a call with no token, and names the credential it wants", async () => {
    const response = await POST(mcpRequest(null, { jsonrpc: "2.0", id: 1, method: "ping" }));
    assert.equal(response.status, 401);
    // Since #2715 the challenge points at the OAuth metadata, so a client that knows only this
    // address can find the sign-in (ADR-0084). No credential was sent, so no `invalid_token`.
    assert.equal(
      response.headers.get("WWW-Authenticate"),
      mcpChallenge(oauthBaseUrl(process.env.BETTER_AUTH_URL, "http://localhost/api/mcp"), false)
    );
    assert.match(
      response.headers.get("WWW-Authenticate") ?? "",
      /^Bearer resource_metadata="https?:\/\/[^"]+\/\.well-known\/oauth-protected-resource\/api\/mcp"$/
    );
    const body = (await response.json()) as { error: { code: string; message: string } };
    assert.equal(body.error.code, "unauthorized");
    assert.match(body.error.message, /Settings → Assistant/);
  });

  it("refuses a revoked token", async () => {
    const { token, record } = await createAssistantToken(userId, collectionId, {
      label: "revoked",
      scope: "read_write",
      kind: "agent",
    });
    assert.equal((await POST(mcpRequest(token, { jsonrpc: "2.0", id: 1, method: "ping" }))).status, 200);
    await revokeAssistantToken(userId, collectionId, record.id);
    assert.equal((await POST(mcpRequest(token, { jsonrpc: "2.0", id: 1, method: "ping" }))).status, 401);
  });

  it("completes the handshake a client opens with", async () => {
    const result = await resultOf(readWriteToken, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: LATEST_LEGACY_MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "test-client", version: "0" },
      },
    });
    assert.equal(result.protocolVersion, LATEST_LEGACY_MCP_PROTOCOL_VERSION);
    // Resources since the app serves a view of its own (#3239, ADR-0091): the views, nothing else.
    assert.deepEqual(result.capabilities, { tools: { listChanged: false }, resources: { listChanged: false } });
    assert.equal((result.serverInfo as { name: string }).name, "stamporama");
  });

  it("answers the initialized notification with 202 and no body", async () => {
    const response = await POST(
      mcpRequest(readWriteToken, { jsonrpc: "2.0", method: "notifications/initialized" })
    );
    assert.equal(response.status, 202);
    assert.equal(await response.text(), "");
  });

  it("lists exactly the operations the registry carries, and nothing hand-written", async () => {
    // The criterion, against the real registry rather than a fixture: whatever `OPERATIONS` holds
    // is what a client sees, and this file names none of it.
    const result = await resultOf(readWriteToken, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = result.tools as readonly { name: string; description: string }[];
    // … and the one tool the wrapper serves itself, which is about the connection and not an
    // operation: what the credential reaches (#2728).
    assert.deepEqual(
      tools.map((tool) => tool.name).sort(),
      [...OPERATIONS.map((operation) => operation.name), LIST_COLLECTIONS_TOOL].sort()
    );
    for (const operation of OPERATIONS) {
      const tool = tools.find((candidate) => candidate.name === operation.name);
      assert.ok(tool, `${operation.name} is offered as a tool`);
      assert.ok(
        tool.description.startsWith(operation.description),
        "the tool description is the registry's own, written for a model"
      );
    }
  });

  it("reaches the one collection an Assistant token is pinned to, named or not, and no other (#2728)", async () => {
    const listed = await resultOf(readWriteToken, {
      jsonrpc: "2.0",
      id: 30,
      method: "tools/call",
      params: { name: LIST_COLLECTIONS_TOOL, arguments: {} },
    });
    const reach = JSON.parse(toolText(listed)) as {
      access: string;
      collections: { id: string; name: string }[];
    };
    assert.equal(reach.access, "selected");
    assert.deepEqual(reach.collections.map((collection) => collection.id), [collectionId]);

    const call = (collection: string) =>
      resultOf(readWriteToken, {
        jsonrpc: "2.0",
        id: 31,
        method: "tools/call",
        params: { name: "get_collection_vocabulary", arguments: { collection } },
      });
    // Its own collection may be named, by id or by name — and nothing changes when it is.
    assert.equal((await call(collectionId)).isError, undefined);
    assert.equal((await call(reach.collections[0].name)).isError, undefined);
    // The same account's other collection is not reachable by naming it: the token decides.
    const other = await call(otherCollectionId);
    assert.equal(other.isError, true);
    assert.match(toolText(other), /not a collection this connection reaches/);
  });

  it("calls a tool end to end and answers out of this collection's rows", async () => {
    const result = await resultOf(readWriteToken, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_collection_vocabulary", arguments: {} },
    });
    assert.equal(result.isError, undefined);

    const answer = JSON.parse(toolText(result)) as {
      baseCurrency: string;
      conditions: readonly { id: string; name: string; abbreviation?: string }[];
    };
    assert.equal(answer.baseCurrency, "PLN");
    assert.deepEqual(
      answer.conditions.map((condition) => condition.name),
      ["Mint Never Hinged", "Used"]
    );
    assert.ok(answer.conditions.every((condition) => condition.id.length > 0));
    assert.ok(
      !answer.conditions.some((condition) => condition.name === "Should Not Appear"),
      "the other collection's row is not in this token's answer"
    );
  });

  it("derives the collection from the token, so two tokens answer differently", async () => {
    // The no-collection-id rule reached through this wrapper: there is no argument that could have
    // pointed either call at the other collection, and they still differ.
    const otherToken = (
      await createAssistantToken(userId, otherCollectionId, {
        label: "other collection",
        scope: "read",
        kind: "agent",
      })
    ).token;
    const call = { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_collection_vocabulary", arguments: {} } };

    const mine = JSON.parse(toolText(await resultOf(readWriteToken, call))) as {
      conditions: readonly { name: string }[];
    };
    const theirs = JSON.parse(toolText(await resultOf(otherToken, call))) as {
      conditions: readonly { name: string }[];
    };
    assert.deepEqual(mine.conditions.map((c) => c.name), ["Mint Never Hinged", "Used"]);
    assert.deepEqual(theirs.conditions.map((c) => c.name), ["Should Not Appear"]);
  });

  it("refuses a read token on a writing tool, from the scope on the real row (#707)", async () => {
    // The operation is a **fixture**, and stays one now that #711 has put three real writing ones in
    // the registry: this case is about the wrapper's own handling of a refusal, and a fixture keeps
    // it readable without a platform and an offer to draft against. The scope was never a fixture —
    // minted as `read`, hashed, stored, and read back through `resolveAgentApiCaller`, which is
    // where a scope actually comes from. What this file could not claim, and
    // `tests/integration/agent-api-offers.test.ts` now does, is that the **route's** binding is the
    // thing doing the refusing on a real operation.
    const caller = await resolveAgentApiCaller(mcpRequest(readToken, {}));
    assert.ok(caller);
    assert.equal(caller.scope, "read");

    const writing = {
      ...OPERATIONS[0],
      name: "set_offer_price",
      method: "PATCH" as const,
      path: "/offers/price",
      description: "Set the asking price on one offer.",
      writes: true,
      parameters: [],
      result: { kind: "object" as const, description: "The offer as it now stands." },
      handler: async () => {
        throw new Error("a refused tool must not reach its handler");
      },
    };

    const outcome = await handleMcpMessage(
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "set_offer_price", arguments: {} } },
      {
        operations: [writing],
        appVersion: "test",
        ownerId: caller.ownerId,
        reach: pinnedReach({ id: caller.collectionId, slug: "pinned", name: "Pinned" }),
        assertScope: (operation) => assertAgentApiScope(caller, operation),
      }
    );
    assert.ok(outcome.kind === "response");
    const result = outcome.body.result as Record<string, unknown>;
    assert.equal(result.isError, true);
    assert.match(toolText(result), /read_write/);

    // The control, and it is the half that makes the assertion above mean anything: the same real
    // `read` token is an ordinary caller on the reading operation the registry actually carries.
    // A check that refused everything would pass the assertion above and be green either way.
    const reading = await resultOf(readToken, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "get_collection_vocabulary", arguments: {} },
    });
    assert.equal(reading.isError, undefined);
  });

  it("puts a rejected argument in front of the agent rather than in the transport", async () => {
    const result = await resultOf(readWriteToken, {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "get_collection_vocabulary", arguments: { area: "Poland" } },
    });
    assert.equal(result.isError, true);
    assert.match(toolText(result), /invalid_request/);
  });

  it("answers an unknown tool with a JSON-RPC error naming the ones it has", async () => {
    const response = await post(readWriteToken, {
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "sell_everything", arguments: {} },
    });
    assert.equal(response.status, 200);
    assert.equal(response.body.error?.code, JSON_RPC.invalidParams);
    assert.deepEqual(
      (response.body.error?.data as { accepted: string[] }).accepted,
      [...OPERATIONS.map((operation) => operation.name), LIST_COLLECTIONS_TOOL]
    );
  });

  it("answers an unparseable body with a JSON-RPC parse error", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${readWriteToken}` },
        body: "{ not json",
      })
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as JsonRpcBody;
    assert.equal(body.error?.code, JSON_RPC.parseError);
  });

  it("accepts the protocol-version header for every legacy revision it speaks", async () => {
    // The control for the refusal below, and it runs first: a header check that refused everything
    // would make the next test pass for a reason unrelated to the revision in it. 2026-07-28 is not in
    // this loop because it has no `ping`; the modern flow below is its control.
    for (const revision of LEGACY_MCP_PROTOCOL_VERSIONS) {
      const response = await POST(
        mcpRequest(readWriteToken, { jsonrpc: "2.0", id: 9, method: "ping" }, {
          "MCP-Protocol-Version": revision,
        })
      );
      assert.equal(response.status, 200, `revision ${revision} is accepted`);
    }
  });

  it("serves a legacy client on each revision it spoke before: connect, list, call (#1222)", async () => {
    // #1222's *Done when*, one revision at a time, over the real route and the real registry.
    for (const revision of LEGACY_MCP_PROTOCOL_VERSIONS) {
      const handshake = await resultOf(readWriteToken, {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: revision, capabilities: {}, clientInfo: { name: "legacy", version: "0" } },
      });
      assert.equal(handshake.protocolVersion, revision);

      const header = { "MCP-Protocol-Version": revision };
      const list = await POST(mcpRequest(readWriteToken, { jsonrpc: "2.0", id: 2, method: "tools/list" }, header));
      assert.equal(list.status, 200, revision);
      const listBody = (await list.json()) as JsonRpcBody;
      assert.equal((listBody.result?.tools as unknown[]).length, OPERATIONS.length + 1, revision);
      assert.equal(listBody.result?.resultType, undefined, `${revision} sees no 2026-07-28 fields`);

      const call = await POST(
        mcpRequest(
          readWriteToken,
          {
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: { name: "get_collection_vocabulary", arguments: {} },
          },
          header
        )
      );
      assert.equal(call.status, 200, revision);
      const callBody = (await call.json()) as JsonRpcBody;
      assert.ok(callBody.result, revision);
      assert.equal(JSON.parse(toolText(callBody.result)).baseCurrency, "PLN", revision);
    }
  });

  describe("a 2026-07-28 client, which has no handshake (#1222)", () => {
    /** A modern request exactly as the transport page spells it: body `_meta` and mirrored headers. */
    function modernRequest(method: string, params: Record<string, unknown> = {}, id = 1, name?: string) {
      return mcpRequest(
        readWriteToken,
        {
          jsonrpc: "2.0",
          id,
          method,
          params: {
            ...params,
            _meta: {
              [MCP_META.protocolVersion]: MCP_PROTOCOL_VERSION,
              "io.modelcontextprotocol/clientInfo": { name: "modern-client", version: "0" },
              [MCP_META.clientCapabilities]: {},
            },
          },
        },
        {
          "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
          "Mcp-Method": method,
          ...(name === undefined ? {} : { "Mcp-Name": name }),
        }
      );
    }

    it("discovers, lists and calls end to end, answering out of this collection's rows, and logs nothing", async () => {
      const warn = mock.method(console, "warn", () => {});
      try {
        const discover = await POST(modernRequest("server/discover"));
        assert.equal(discover.status, 200);
        const discovered = ((await discover.json()) as JsonRpcBody).result;
        assert.equal(discovered?.resultType, "complete");
        // Changed with #3235: the SDK lists the handshake-free revisions here and no legacy one,
        // which is negotiated by `initialize` instead (`tests/unit/agent-api-mcp.test.ts`).
        assert.deepEqual(discovered?.supportedVersions, [...MODERN_MCP_PROTOCOL_VERSIONS]);

        const list = await POST(modernRequest("tools/list", {}, 2));
        assert.equal(list.status, 200);
        const listed = ((await list.json()) as JsonRpcBody).result;
        assert.equal(listed?.resultType, "complete");
        assert.deepEqual(
          (listed?.tools as { name: string }[]).map((tool) => tool.name).sort(),
          [...OPERATIONS.map((operation) => operation.name), LIST_COLLECTIONS_TOOL].sort()
        );
        assert.equal(listed?.cacheScope, "private");

        const call = await POST(
          modernRequest("tools/call", { name: "get_collection_vocabulary", arguments: {} }, 3, "get_collection_vocabulary")
        );
        assert.equal(call.status, 200);
        const called = ((await call.json()) as JsonRpcBody).result;
        assert.ok(called);
        assert.equal(called.resultType, "complete");
        const answer = JSON.parse(toolText(called)) as { baseCurrency: string; conditions: { name: string }[] };
        assert.equal(answer.baseCurrency, "PLN");
        assert.deepEqual(answer.conditions.map((condition) => condition.name), ["Mint Never Hinged", "Used"]);

        // #1222's first *Done when*: the alarm no longer fires for this revision.
        assert.equal(warn.mock.callCount(), 0, "no staleness alarm for a revision this build speaks");
      } finally {
        warn.mock.restore();
      }
    });

    it("answers a method the revision removed with 404, the status the transport names", async () => {
      const response = await POST(modernRequest("ping"));
      assert.equal(response.status, 404);
      assert.equal(((await response.json()) as JsonRpcBody).error?.code, JSON_RPC.methodNotFound);
    });

    it("refuses a tools/call whose Mcp-Name disagrees with the body, with 400", async () => {
      const response = await POST(
        modernRequest("tools/call", { name: "get_collection_vocabulary", arguments: {} }, 4, "search_collection")
      );
      assert.equal(response.status, 400);
      assert.equal(((await response.json()) as JsonRpcBody).error?.code, JSON_RPC.headerMismatch);
    });
  });

  it("hands a client every tool of the real registry as it was generated, in both eras (#3235)", async () => {
    // What *nothing a client sees changes* comes to for the tool list: every name, description,
    // input schema and annotation of the real registry, compared whole. The SDK is handed the
    // generated JSON Schemas and must not have touched one on the way out.
    const generated = JSON.parse(JSON.stringify(buildCallerToolList(OPERATIONS))) as unknown[];
    assert.ok(generated.length > 150, "the real registry, not a fixture");

    const legacy = await resultOf(readWriteToken, { jsonrpc: "2.0", id: 20, method: "tools/list" });
    assert.deepEqual(legacy.tools, generated);

    const modern = await POST(
      mcpRequest(
        readWriteToken,
        {
          jsonrpc: "2.0",
          id: 21,
          method: "tools/list",
          params: {
            _meta: {
              [MCP_META.protocolVersion]: MCP_PROTOCOL_VERSION,
              "io.modelcontextprotocol/clientInfo": { name: "modern-client", version: "0" },
              [MCP_META.clientCapabilities]: {},
            },
          },
        },
        { "MCP-Protocol-Version": MCP_PROTOCOL_VERSION, "Mcp-Method": "tools/list" }
      )
    );
    assert.equal(modern.status, 200);
    assert.deepEqual(((await modern.json()) as JsonRpcBody).result?.tools, generated);
  });

  it("answers one JSON message whatever the client says it sends and accepts (#3235)", async () => {
    // The SDK's own transport refuses a request without `Accept: application/json, text/event-stream`
    // (`406`) or without a JSON `Content-Type` (`415`), and may answer as an event stream. This
    // endpoint never did any of the three, and a client that works today must not start failing on
    // its headers: the route parses the body itself and the SDK is handed the message, not the request.
    const request = new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "text/plain",
        accept: "text/event-stream",
        authorization: `Bearer ${readWriteToken}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 30, method: "tools/list" }),
    });
    const response = await POST(request);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /^application\/json/);
    const body = (await response.json()) as JsonRpcBody;
    assert.equal(body.id, 30);
    assert.equal((body.result?.tools as unknown[]).length, OPERATIONS.length + 1);
  });

  it("accepts a request with no protocol-version header at all", async () => {
    // The specification says to assume `2025-03-26` for one, so a header-less client — which is
    // most of them — must not be refused.
    const response = await POST(
      mcpRequest(readWriteToken, { jsonrpc: "2.0", id: 10, method: "ping" })
    );
    assert.equal(response.status, 200);
  });

  it("refuses a revision it does not speak, and says which it does", async () => {
    // **This is the specification's own `MUST` and this build's staleness alarm** (ADR-0090, from
    // ADR-0051): the first client newer than this build is the thing that notices the drift, so the
    // refusal names what it speaks rather than failing opaquely.
    const warn = mock.method(console, "warn", () => {});
    try {
      const response = await POST(
        mcpRequest(readWriteToken, { jsonrpc: "2.0", id: 11, method: "ping" }, {
          "MCP-Protocol-Version": "2027-01-01",
        })
      );
      assert.equal(response.status, 400);
      const body = (await response.json()) as JsonRpcBody;
      assert.equal(body.error?.code, JSON_RPC.unsupportedProtocolVersion);
      assert.equal(body.id, 11);
      assert.match(String(body.error?.message), /2027-01-01/);
      assert.deepEqual(body.error?.data, {
        supported: [...SUPPORTED_MCP_PROTOCOL_VERSIONS],
        requested: "2027-01-01",
      });

      // #1222: *still refused and logged, naming the ADR to read*. Changed with #3235: that is
      // ADR-0090 now, which supersedes ADR-0051 and says what to do about it — bump the SDK.
      assert.equal(warn.mock.callCount(), 1);
      const logged = String(warn.mock.calls[0].arguments[0]);
      assert.match(logged, /2027-01-01/);
      assert.match(logged, /ADR-0090/);
    } finally {
      warn.mock.restore();
    }
  });

  it("refuses GET and DELETE, saying what this endpoint does offer", async () => {
    for (const handler of [GET, DELETE]) {
      const response = await handler();
      assert.equal(response.status, 405);
      assert.equal(response.headers.get("Allow"), "POST");
      const body = (await response.json()) as JsonRpcBody;
      assert.match(String(body.error?.message), /POST/);
    }
  });
});
