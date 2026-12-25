import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CLIENT_CAPABILITIES_META_KEY,
  DEFAULT_NEGOTIATED_PROTOCOL_VERSION,
  PROTOCOL_VERSION_META_KEY,
  SERVER_INFO_META_KEY,
  SUPPORTED_PROTOCOL_VERSIONS,
} from "@modelcontextprotocol/server";
import {
  ASSUMED_MCP_PROTOCOL_VERSION,
  COLLECTION_ARGUMENT,
  JSON_RPC,
  LATEST_LEGACY_MCP_PROTOCOL_VERSION,
  LEGACY_MCP_PROTOCOL_VERSIONS,
  LIST_COLLECTIONS_TOOL,
  MCP_INSTRUCTIONS,
  MCP_INSTRUCTIONS_WITHOUT_COLLECTION,
  MCP_META,
  MCP_PROTOCOL_VERSION,
  MODERN_MCP_PROTOCOL_VERSIONS,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
  buildCallerToolList,
  buildToolList,
  callsToolOutside,
  handleMcpMessage,
  isModernProtocolVersion,
  isSupportedProtocolVersion,
  listCollectionsResult,
  operationTool,
  pinnedReach,
  readRequestId,
  resolveReachCollection,
  type McpReach,
  type McpRequestHeaders,
} from "../../src/lib/agent-api/mcp";
import { assertOperationScope } from "../../src/lib/agent-api/scope";
import {
  DEFAULT_LIST_LIMIT,
  MAX_LIST_LIMIT,
  listResponse,
  parseListWindow,
} from "../../src/lib/agent-api/list";
import { notFound } from "../../src/lib/agent-api/errors";
import {
  ImageAnswer,
  type Operation,
  type OperationContext,
  type ParsedParams,
} from "../../src/lib/agent-api/types";

// The whole of #709's protocol layer, held here rather than in the integration suite.
//
// **Since #3235 the protocol under these cases is the official SDK** (ADR-0090), and this file is
// how the move was checked: `handleMcpMessage` kept its signature, so the cases written against the
// hand-rolled dispatch ran against the SDK-backed one as they stood. Three assertions changed with
// it, each marked where it is, and the block *the SDK behind the wrapper* at the end is new.
//
// **The tools are generated from the operation list and the operation list is an argument**, so
// everything below runs over fixtures — which is what makes the criterion *adding an operation to
// the registry makes it appear as a tool with no MCP-side edit* checkable at all. It is #706's
// generator criterion in the second wrapper, demonstrated the same way and for the same reason:
// **nothing in `tests/unit/` may import `registry.ts`**, because it carries handlers and a handler
// reaches Prisma (`agent-api.md`).
//
// The scope half is not a fixture in the same sense: `assertOperationScope` is the **real**
// decision, imported from the pure `scope.ts`, so what is exercised here is #707's own function
// reached through this wrapper rather than a stand-in for it. What a unit test cannot supply is a
// scope that came off a real hashed token row, and `tests/integration/agent-api-mcp.test.ts` is
// where that half is made.

const CONTEXT: OperationContext = { ownerId: "owner-1", collectionId: "collection-1" };

/** What an Assistant token reaches: the one collection it is pinned to (#2728). */
const PINNED: McpReach = pinnedReach({ id: CONTEXT.collectionId, slug: "main", name: "Main" });

/** A reading operation with one of every parameter shape, so the schema has something to say. */
const READING: Operation = {
  name: "find_unlisted_copies",
  method: "GET",
  path: "/copies/unlisted",
  description: "Find copies that are not listed in any offer.",
  writes: false,
  parameters: [
    {
      name: "condition",
      in: "query",
      type: "string",
      required: false,
      description: "The condition to filter by.",
      values: ["MNH", "MH"],
    },
    {
      name: "minimum_value",
      in: "query",
      type: "integer",
      required: false,
      description: "The lowest value to include.",
    },
  ],
  result: { kind: "list", description: "The copies with no offer against them." },
  // What a real list operation does: the window is read handler-side, which is where the hard cap
  // is enforced — so a fixture that ignored it could not exercise that convention at all.
  handler: async (_context, params) => listResponse([], 0, parseListWindow(params)),
};

/** A writing operation the refusal can bite on. It stays a **fixture** now that #711 has put three
 *  real ones in the registry, and for the reason it always was one: `tests/unit/` may not import
 *  `registry.ts`, which carries handlers and so reaches Prisma. What changed is that the claim this
 *  file could not make — *the binding in the route is the thing being called* — is now made against
 *  the real operations in `tests/integration/agent-api-offers.test.ts`. */
const WRITING: Operation = {
  name: "set_offer_price",
  method: "PATCH",
  path: "/offers/{offerId}/price",
  description: "Set the asking price on one offer.",
  writes: true,
  parameters: [
    {
      name: "offerId",
      in: "path",
      type: "string",
      required: true,
      description: "The offer to price.",
    },
    {
      name: "price",
      in: "body",
      type: "integer",
      required: true,
      description: "The asking price, in minor units.",
    },
  ],
  result: { kind: "object", description: "The offer as it now stands." },
  handler: async () => ({ ok: true }),
};

/** The options a dispatch needs, with the scope check the case is about. */
function options(overrides: {
  operations?: readonly Operation[];
  assertScope?: (operation: { name: string; writes: boolean }) => void;
  appVersion?: string;
  reach?: McpReach | null;
} = {}) {
  return {
    operations: overrides.operations ?? [READING, WRITING],
    appVersion: overrides.appVersion ?? "1.2.3",
    ownerId: CONTEXT.ownerId,
    reach: overrides.reach === undefined ? PINNED : overrides.reach,
    assertScope: overrides.assertScope ?? (() => {}),
  };
}

function request(method: string, params?: unknown, id: string | number = 1) {
  return { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
}

/** The `result` of a response, asserted to be one rather than an error. */
async function resultOf(message: unknown, opts = options()): Promise<Record<string, unknown>> {
  const outcome = await handleMcpMessage(message, opts);
  assert.equal(outcome.kind, "response");
  assert.ok(outcome.kind === "response");
  assert.equal(outcome.body.error, undefined, `expected a result, got ${JSON.stringify(outcome.body.error)}`);
  return outcome.body.result as Record<string, unknown>;
}

async function errorOf(message: unknown, opts = options()) {
  const outcome = await handleMcpMessage(message, opts);
  assert.ok(outcome.kind === "response");
  assert.ok(outcome.body.error, "expected a JSON-RPC error");
  return outcome.body.error;
}

/** The text a tool result carries, whether it is an answer or a refusal. */
function toolText(result: Record<string, unknown>): string {
  const content = result.content as readonly { type: string; text: string }[];
  assert.equal(content[0].type, "text");
  return content[0].text;
}

describe("registry-to-tool generation", () => {
  it("generates one tool per operation, from the declaration and nothing else", () => {
    const tools = buildToolList([READING, WRITING]);
    assert.deepEqual(
      tools.map((tool) => tool.name),
      ["find_unlisted_copies", "set_offer_price"]
    );
    assert.ok(tools[0].description.startsWith("Find copies that are not listed in any offer."));
    assert.match(tools[0].description, /The copies with no offer against them\./);
  });

  it("adding an operation adds a tool, with no edit on this side", () => {
    // The criterion, stated as an experiment: the only thing that changes between these two calls
    // is the operation list, and nothing in this file names `set_offer_price`'s parameters.
    const before = buildToolList([READING]);
    const after = buildToolList([READING, WRITING]);
    assert.equal(before.length, 1);
    assert.equal(after.length, 2);

    const added = after.find((tool) => tool.name === WRITING.name);
    assert.ok(added);
    assert.ok(added.description.startsWith(WRITING.description));
    const properties = added.inputSchema.properties as Record<string, { description: string }>;
    for (const spec of WRITING.parameters) {
      assert.ok(properties[spec.name], `${spec.name} reached the schema`);
      assert.equal(properties[spec.name].description, spec.description);
    }
  });

  it("flattens path, query and body into one arguments object, as MCP takes them", () => {
    const tool = operationTool(WRITING);
    const properties = tool.inputSchema.properties as Record<string, unknown>;
    // The operation's own two, and the wrapper's `collection` after them (#2728) — never required.
    assert.deepEqual(Object.keys(properties), ["offerId", "price", "collection"]);
    assert.deepEqual(tool.inputSchema.required, ["offerId", "price"]);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.inputSchema.type, "object");
  });

  it("carries a closed vocabulary through as an enum", () => {
    const properties = operationTool(READING).inputSchema.properties as Record<
      string,
      { type: string; enum?: string[] }
    >;
    assert.equal(properties.condition.type, "string");
    assert.deepEqual(properties.condition.enum, ["MNH", "MH"]);
    assert.equal(properties.minimum_value.type, "integer");
    assert.equal(properties.minimum_value.enum, undefined);
  });

  it("appends the shared window parameters to a list operation and to no other", () => {
    const list = operationTool(READING).inputSchema.properties as Record<string, unknown>;
    assert.ok(list.limit, "a list tool accepts limit");
    assert.ok(list.cursor, "a list tool accepts cursor");
    const object = operationTool(WRITING).inputSchema.properties as Record<string, unknown>;
    assert.equal(object.limit, undefined);
    assert.equal(object.cursor, undefined);
  });

  it("tells the client which tools only read, from the operation's own `writes`", () => {
    assert.equal(operationTool(READING).annotations?.readOnlyHint, true);
    assert.equal(operationTool(WRITING).annotations?.readOnlyHint, false);
  });

  it("refuses to publish a malformed registry entry rather than describing it wrongly", () => {
    // The same validator the OpenAPI document runs, so the two wrappers cannot come to disagree
    // about what a publishable entry is.
    assert.throws(
      () => buildToolList([{ ...READING, name: "NotSnakeCase" }]),
      /snake_case/
    );
    assert.throws(() => buildToolList([READING, READING]), /Two operations are named/);
  });
});

describe("the legacy MCP handshake", () => {
  it("answers initialize with the tools capability and the running build", async () => {
    const result = await resultOf(
      request("initialize", { protocolVersion: LATEST_LEGACY_MCP_PROTOCOL_VERSION })
    );
    assert.equal(result.protocolVersion, LATEST_LEGACY_MCP_PROTOCOL_VERSION);
    assert.deepEqual(result.capabilities, { tools: { listChanged: false } });
    assert.deepEqual(result.serverInfo, { name: "stamporama", version: "1.2.3" });
    assert.match(String(result.instructions), /get_collection_vocabulary/);
  });

  it("echoes an older revision it supports, and answers an unknown one with its newest legacy one", async () => {
    const older = await resultOf(request("initialize", { protocolVersion: "2024-11-05" }));
    assert.equal(older.protocolVersion, "2024-11-05");
    const unknown = await resultOf(request("initialize", { protocolVersion: "1999-01-01" }));
    assert.equal(unknown.protocolVersion, LATEST_LEGACY_MCP_PROTOCOL_VERSION);
    const absent = await resultOf(request("initialize", {}));
    assert.equal(absent.protocolVersion, LATEST_LEGACY_MCP_PROTOCOL_VERSION);
  });

  it("answers a client on 2025-11-25 in its own revision, and one on 2025-06-18 in its own (#3243)", async () => {
    // Before #3243 a client offering 2025-11-25 was told 2025-06-18 and carried on a revision down,
    // although the SDK underneath could serve it.
    const newest = await resultOf(request("initialize", { protocolVersion: "2025-11-25" }));
    assert.equal(newest.protocolVersion, "2025-11-25");
    const previous = await resultOf(request("initialize", { protocolVersion: "2025-06-18" }));
    assert.equal(previous.protocolVersion, "2025-06-18");
    // Nothing else in the handshake depends on the revision.
    assert.deepEqual({ ...newest, protocolVersion: null }, { ...previous, protocolVersion: null });
  });

  it("serves a request whose MCP-Protocol-Version is 2025-11-25 exactly as it serves older ones", async () => {
    // The SDK answers every legacy revision through one wire codec, so the revision a legacy request
    // names changes no answer — what 2025-11-25 changed for tools (input validation errors on the
    // tool side, the 2020-12 default dialect) is what this endpoint already answered (ADR-0090 §5).
    const header = (protocolVersion: string | null): McpRequestHeaders => ({
      protocolVersion,
      method: null,
      name: null,
    });
    const messages = [
      request("ping"),
      request("tools/list"),
      request("tools/call", { name: READING.name, arguments: {} }),
      request("tools/call", { name: READING.name, arguments: { conditon: "MNH" } }),
    ];
    for (const message of messages) {
      const newest = await handleMcpMessage(message, options(), header("2025-11-25"));
      assert.ok(newest.kind === "response");
      assert.equal(newest.status, 200);
      assert.equal(newest.refusedRevision, undefined);
      assert.equal(newest.body.error, undefined, JSON.stringify(newest.body.error));
      for (const older of [...LEGACY_MCP_PROTOCOL_VERSIONS.slice(1), null]) {
        const outcome = await handleMcpMessage(message, options(), header(older));
        assert.ok(outcome.kind === "response");
        assert.deepEqual(outcome, newest, `${String(message.method)} under ${String(older)}`);
      }
    }
    const refusal = await handleMcpMessage(messages[3], options(), header("2025-11-25"));
    assert.ok(refusal.kind === "response");
    const result = refusal.body.result as Record<string, unknown>;
    assert.equal(result.isError, true);
    assert.match(toolText(result), /conditon/);
  });

  it("never tells a client mid-handshake to proceed in a revision that has no handshake", async () => {
    // A client that sent `initialize` is speaking a legacy revision whatever it wrote in it, and
    // 2026-07-28 has no `initialize` to have negotiated. Echoing it back would be an answer the client
    // cannot act on.
    const result = await resultOf(request("initialize", { protocolVersion: MCP_PROTOCOL_VERSION }));
    assert.equal(result.protocolVersion, LATEST_LEGACY_MCP_PROTOCOL_VERSION);
  });

  it("answers a legacy client exactly as before, with none of 2026-07-28's result fields", async () => {
    // The control for the modern block below: `resultType` and the cache hints must come from the
    // era a request arrived in, not from every result. A legacy client that works today must see
    // the same bytes tomorrow.
    const list = await resultOf(request("tools/list"));
    assert.deepEqual(Object.keys(list), ["tools"]);
    const call = await resultOf(request("tools/call", { name: READING.name, arguments: {} }));
    assert.deepEqual(Object.keys(call), ["content"]);
  });

  it("answers a notification with nothing at all", async () => {
    const outcome = await handleMcpMessage(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      options()
    );
    assert.equal(outcome.kind, "accepted");
  });

  it("answers ping, so a client can keep the connection honest", async () => {
    assert.deepEqual(await resultOf(request("ping")), {});
  });

  it("lists every tool in one page, with no cursor to follow", async () => {
    const result = await resultOf(request("tools/list"));
    const tools = result.tools as readonly { name: string }[];
    assert.deepEqual(tools.map((tool) => tool.name), [READING.name, WRITING.name, LIST_COLLECTIONS_TOOL]);
    assert.equal(result.nextCursor, undefined);
  });
});

describe("what is a protocol error and what is a tool error", () => {
  it("refuses a batch, which the current revision removed", async () => {
    const error = await errorOf([request("ping"), request("ping", undefined, 2)]);
    assert.equal(error.code, JSON_RPC.invalidRequest);
    assert.match(error.message, /batched/i);
  });

  it("refuses anything that is not a JSON-RPC message", async () => {
    assert.equal((await errorOf({ hello: "world" })).code, JSON_RPC.invalidRequest);
    assert.equal((await errorOf("not a message")).code, JSON_RPC.invalidRequest);
    assert.equal((await errorOf(null)).code, JSON_RPC.invalidRequest);
  });

  it("names an unimplemented method rather than failing silently", async () => {
    const error = await errorOf(request("resources/list"));
    assert.equal(error.code, JSON_RPC.methodNotFound);
    assert.match(error.message, /resources\/list/);
  });

  it("answers an unknown tool with the names it does offer", async () => {
    const error = await errorOf(request("tools/call", { name: "find_the_cheese", arguments: {} }));
    assert.equal(error.code, JSON_RPC.invalidParams);
    assert.deepEqual((error.data as { accepted: string[] }).accepted, [
      READING.name,
      WRITING.name,
      LIST_COLLECTIONS_TOOL,
    ]);
  });

  it("puts a rejected parameter in front of the agent, not in the transport", async () => {
    // The distinction this whole file turns on: a JSON-RPC error is handled by the client and may
    // never reach the model, and a rejected parameter is exactly what the model has to read in
    // order to correct itself. So it comes back as an ordinary result carrying `isError`.
    const result = await resultOf(
      request("tools/call", { name: READING.name, arguments: { conditon: "MNH" } })
    );
    assert.equal(result.isError, true);
    const text = toolText(result);
    assert.match(text, /no query parameter "conditon"/);
    assert.match(text, /invalid_request/);
    assert.match(text, /condition/, "the accepted names come back with it");
  });

  it("relays a domain refusal the same way, with its code intact", async () => {
    const failing: Operation = {
      ...READING,
      handler: async () => {
        throw notFound("That copy is not in this collection.");
      },
    };
    const result = await resultOf(
      request("tools/call", { name: READING.name, arguments: {} }),
      options({ operations: [failing] })
    );
    assert.equal(result.isError, true);
    assert.match(toolText(result), /not_found/);
  });

  it("does not relay an internal message, and does not swallow the defect either", async () => {
    const broken: Operation = {
      ...READING,
      handler: async () => {
        throw new Error("connection string leaked into the message");
      },
    };
    await assert.rejects(
      () =>
        handleMcpMessage(
          request("tools/call", { name: READING.name, arguments: {} }),
          options({ operations: [broken] })
        ),
      /connection string/
    );
  });
});

describe("calling a tool", () => {
  it("hands the handler the token's own context and the parsed parameters", async () => {
    let seen: { context: OperationContext; params: ParsedParams } | null = null;
    const recording: Operation = {
      ...READING,
      handler: async (context, params) => {
        seen = { context, params };
        return { items: [{ id: "copy-1" }], total: 1, nextCursor: null };
      },
    };
    const result = await resultOf(
      request("tools/call", {
        name: READING.name,
        arguments: { condition: "MNH", minimum_value: 250, limit: 10 },
      }),
      options({ operations: [recording] })
    );

    assert.ok(seen);
    const call = seen as { context: OperationContext; params: ParsedParams };
    assert.deepEqual(call.context, CONTEXT);
    assert.equal(call.params.condition, "MNH");
    // A real JSON number arrives as one and is coerced by the same parser a query string goes
    // through, so an agent is not punished for sending the honest type.
    assert.equal(call.params.minimum_value, 250);
    assert.equal(call.params.limit, 10);
    assert.deepEqual(JSON.parse(toolText(result)), {
      items: [{ id: "copy-1" }],
      total: 1,
      nextCursor: null,
    });
    assert.equal(result.isError, undefined);
  });

  it("routes a path value and a body value to the places their declarations name", async () => {
    let seen: ParsedParams | null = null;
    const recording: Operation = {
      ...WRITING,
      handler: async (_context, params) => {
        seen = params;
        return { ok: true };
      },
    };
    await resultOf(
      request("tools/call", {
        name: WRITING.name,
        arguments: { offerId: "offer-7", price: 1250 },
      }),
      options({ operations: [recording] })
    );
    assert.ok(seen);
    const params = seen as ParsedParams;
    assert.equal(params.offerId, "offer-7");
    assert.equal(params.price, 1250);
  });

  it("takes no arguments at all where the operation declares none", async () => {
    const bare: Operation = {
      ...READING,
      parameters: [],
      result: { kind: "object", description: "The vocabularies." },
      handler: async () => ({ conditions: [] }),
    };
    const result = await resultOf(
      request("tools/call", { name: bare.name }),
      options({ operations: [bare] })
    );
    assert.deepEqual(JSON.parse(toolText(result)), { conditions: [] });
  });

  it("refuses arguments that are not an object", async () => {
    const error = await errorOf(
      request("tools/call", { name: READING.name, arguments: ["MNH"] })
    );
    assert.equal(error.code, JSON_RPC.invalidParams);
  });

  it("refuses a tools/call with no name", async () => {
    assert.equal((await errorOf(request("tools/call", {}))).code, JSON_RPC.invalidParams);
  });
});

describe("a read token on a writing tool (#707, through this wrapper)", () => {
  /** The real decision from `scope.ts`, bound to a scope, exactly as the route binds it. */
  const withScope = (scope: "read" | "read_write") =>
    options({ assertScope: (operation) => assertOperationScope(scope, operation) });

  it("refuses it, and says which scope would have worked", async () => {
    const result = await resultOf(
      request("tools/call", { name: WRITING.name, arguments: { offerId: "o1", price: 1 } }),
      withScope("read")
    );
    assert.equal(result.isError, true);
    const text = toolText(result);
    assert.match(text, /forbidden/);
    assert.match(text, /read_write/);
    assert.match(text, /set_offer_price/);
  });

  it("lets the same token through on a reading tool", async () => {
    // The control. A check that refused everything would pass the assertion above for a reason
    // unrelated to the mechanism it claims to test, and it would be green either way.
    const result = await resultOf(
      request("tools/call", { name: READING.name, arguments: {} }),
      withScope("read")
    );
    assert.equal(result.isError, undefined);
  });

  it("lets a read_write token through on both", async () => {
    const write = await resultOf(
      request("tools/call", { name: WRITING.name, arguments: { offerId: "o1", price: 1 } }),
      withScope("read_write")
    );
    assert.equal(write.isError, undefined);
    const read = await resultOf(
      request("tools/call", { name: READING.name, arguments: {} }),
      withScope("read_write")
    );
    assert.equal(read.isError, undefined);
  });

  it("checks the scope before it parses a parameter, as the REST dispatcher does", async () => {
    // Both faults at once, and only one answer is right: there is no point telling a caller its
    // parameters are wrong for a call it was never going to be allowed to make. This is what
    // separates *the check runs* from *the check runs in the right place* — the ordering is
    // invisible unless something is wrong on both sides at the same time.
    const result = await resultOf(
      request("tools/call", { name: WRITING.name, arguments: { offerId: "o1", nonsense: true } }),
      withScope("read")
    );
    assert.equal(result.isError, true);
    const text = toolText(result);
    assert.match(text, /forbidden/);
    assert.doesNotMatch(text, /nonsense/);
  });

  it("does not read `writes` off the tool's name", async () => {
    // #707 says a verb in an operation's name buys no protection at all, and the mirror of that is
    // that it costs none either: a tool called `set_…` that declares `writes: false` is a reading
    // tool, because `writes` is the only thing the check reads.
    const misleading: Operation = { ...WRITING, writes: false };
    const result = await resultOf(
      request("tools/call", { name: WRITING.name, arguments: { offerId: "o1", price: 1 } }),
      {
        ...withScope("read"),
        operations: [misleading],
      }
    );
    assert.equal(result.isError, undefined);
  });
});

describe("the window conventions survive the wrapper", () => {
  it("states the limits in the tool's own schema description", () => {
    const properties = operationTool(READING).inputSchema.properties as Record<
      string,
      { description: string }
    >;
    assert.match(properties.limit.description, new RegExp(String(MAX_LIST_LIMIT)));
    assert.match(properties.limit.description, new RegExp(String(DEFAULT_LIST_LIMIT)));
  });

  it("refuses a page larger than the cap rather than trimming it", async () => {
    const result = await resultOf(
      request("tools/call", { name: READING.name, arguments: { limit: MAX_LIST_LIMIT + 1 } })
    );
    assert.equal(result.isError, true);
    assert.match(toolText(result), /between 1 and 100/);
  });
});

describe("the pinned protocol revision", () => {
  it("speaks the revision it was written against, newest first", () => {
    // Pinned deliberately: which revisions this endpoint answers is decided here and not by a
    // dependency bump (ADR-0090). If this constant is edited, the ADR and the user guide say so too.
    // `2025-06-18` from #709 until #1222.
    assert.equal(MCP_PROTOCOL_VERSION, "2026-07-28");
    assert.equal(SUPPORTED_MCP_PROTOCOL_VERSIONS[0], MCP_PROTOCOL_VERSION);
  });

  it("still answers every revision it answered before 2026-07-28", () => {
    // #1222's *Done when*: a client on any of these keeps working.
    // `2025-11-25` joined in #3243: the SDK had spoken it since #3235.
    assert.deepEqual(
      [...LEGACY_MCP_PROTOCOL_VERSIONS],
      ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
    );
    assert.deepEqual(
      [...SUPPORTED_MCP_PROTOCOL_VERSIONS],
      ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]
    );
    assert.deepEqual([...MODERN_MCP_PROTOCOL_VERSIONS], ["2026-07-28"]);
    assert.equal(LATEST_LEGACY_MCP_PROTOCOL_VERSION, LEGACY_MCP_PROTOCOL_VERSIONS[0]);
    for (const revision of LEGACY_MCP_PROTOCOL_VERSIONS) {
      assert.equal(isModernProtocolVersion(revision), false, revision);
    }
    assert.equal(isModernProtocolVersion(MCP_PROTOCOL_VERSION), true);
  });

  it("speaks the revision a client with no version header is assumed to be on", () => {
    // The specification says a server receiving no `MCP-Protocol-Version` should assume this one,
    // so it has to be one this build accepts — otherwise every header-less request is refused.
    assert.ok(
      SUPPORTED_MCP_PROTOCOL_VERSIONS.includes(ASSUMED_MCP_PROTOCOL_VERSION),
      "the assumed revision must be one this build speaks"
    );
  });

  it("recognises what it speaks and nothing else", () => {
    for (const revision of SUPPORTED_MCP_PROTOCOL_VERSIONS) {
      assert.equal(isSupportedProtocolVersion(revision), true, revision);
    }
    // The control: a plausible future revision, which is what the staleness alarm fires on.
    assert.equal(isSupportedProtocolVersion("2027-01-01"), false);
    assert.equal(isSupportedProtocolVersion(""), false);
    assert.equal(isSupportedProtocolVersion(undefined), false);
    assert.equal(isSupportedProtocolVersion(20250618), false);
  });
});

describe("revision 2026-07-28: no handshake, every request self-describing (#1222)", () => {
  /** A modern request body: the method, its params, and the `_meta` 2026-07-28 makes required. */
  function modern(method: string, params: Record<string, unknown> = {}, id: string | number = 1) {
    return {
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          [MCP_META.protocolVersion]: MCP_PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientInfo": { name: "test-client", version: "0" },
          [MCP_META.clientCapabilities]: {},
        },
      },
    };
  }

  /** The headers a conforming client sends with that body. */
  function headersFor(method: string, name: string | null = null): McpRequestHeaders {
    return { protocolVersion: MCP_PROTOCOL_VERSION, method, name };
  }

  async function modernOutcome(
    message: unknown,
    headers: McpRequestHeaders,
    opts = options()
  ) {
    const outcome = await handleMcpMessage(message, opts, headers);
    assert.ok(outcome.kind === "response");
    return outcome;
  }

  async function modernResult(message: unknown, headers: McpRequestHeaders, opts = options()) {
    const outcome = await modernOutcome(message, headers, opts);
    assert.equal(outcome.status, 200);
    assert.equal(outcome.body.error, undefined, `expected a result, got ${JSON.stringify(outcome.body.error)}`);
    return outcome.body.result as Record<string, unknown>;
  }

  /** A refusal, with the HTTP status the specification names for it. */
  async function modernRefusal(message: unknown, headers: McpRequestHeaders, status: number, code: number) {
    const outcome = await modernOutcome(message, headers);
    assert.equal(outcome.status, status, JSON.stringify(outcome.body));
    assert.ok(outcome.body.error, "expected a JSON-RPC error");
    assert.equal(outcome.body.error.code, code, outcome.body.error.message);
    return outcome.body.error;
  }

  const SERVER_INFO = { [MCP_META.serverInfo]: { name: "stamporama", version: "1.2.3" } };

  it("answers server/discover, which the revision makes a MUST, with what initialize used to say", async () => {
    const result = await modernResult(modern("server/discover"), headersFor("server/discover"));
    assert.equal(result.resultType, "complete");
    // Changed with #3235. The hand-rolled answer listed all four revisions; the SDK lists the
    // handshake-free ones only, because a legacy revision is negotiated by `initialize` and cannot be
    // used the way this result is — per request. A client reading the old list could not have acted
    // on its legacy entries from here either.
    assert.deepEqual(result.supportedVersions, [...MODERN_MCP_PROTOCOL_VERSIONS]);
    assert.deepEqual(result.capabilities, { tools: { listChanged: false } });
    assert.match(String(result.instructions), /get_collection_vocabulary/);
    assert.equal(result.ttlMs, 0);
    assert.equal(result.cacheScope, "private");
    assert.deepEqual(result._meta, SERVER_INFO);
  });

  it("lists the same tools as a legacy client sees, with resultType and the required cache hints", async () => {
    const result = await modernResult(modern("tools/list"), headersFor("tools/list"));
    assert.equal(result.resultType, "complete");
    assert.deepEqual(result.tools, buildCallerToolList([READING, WRITING]));
    assert.equal(result.nextCursor, undefined);
    assert.equal(result.ttlMs, 0);
    assert.equal(result.cacheScope, "private");
    assert.deepEqual(result._meta, SERVER_INFO);
  });

  it("calls a tool and marks the result complete, a refusal included", async () => {
    const answer = await modernResult(
      modern("tools/call", { name: READING.name, arguments: {} }),
      headersFor("tools/call", READING.name)
    );
    assert.equal(answer.resultType, "complete");
    assert.equal(answer.isError, undefined);
    assert.deepEqual(answer._meta, SERVER_INFO);
    assert.deepEqual(JSON.parse(toolText(answer)), { items: [], total: 0, nextCursor: null });

    // An input validation error is a tool execution error in this revision by the specification's
    // own division, not only by #706's choice (ADR-0090 §5).
    const refusal = await modernResult(
      modern("tools/call", { name: READING.name, arguments: { conditon: "MNH" } }),
      headersFor("tools/call", READING.name)
    );
    assert.equal(refusal.resultType, "complete");
    assert.equal(refusal.isError, true);
    assert.match(toolText(refusal), /conditon/);
  });

  it("does not offer initialize or ping, which the revision removed, and says what it does offer", async () => {
    for (const method of ["initialize", "ping", "resources/list"]) {
      const error = await modernRefusal(modern(method), headersFor(method), 404, JSON_RPC.methodNotFound);
      assert.match(error.message, /server\/discover, tools\/list and tools\/call/);
    }
  });

  it("answers an unknown tool with a JSON-RPC error, as before", async () => {
    const error = await modernRefusal(
      modern("tools/call", { name: "find_the_cheese", arguments: {} }),
      headersFor("tools/call", "find_the_cheese"),
      200,
      JSON_RPC.invalidParams
    );
    assert.deepEqual((error.data as { accepted: string[] }).accepted, [
      READING.name,
      WRITING.name,
      LIST_COLLECTIONS_TOOL,
    ]);
  });

  it("accepts a notification and answers nothing", async () => {
    const outcome = await handleMcpMessage(
      { jsonrpc: "2.0", method: "notifications/cancelled", params: {} },
      options(),
      headersFor("notifications/cancelled")
    );
    assert.equal(outcome.kind, "accepted");
  });

  describe("the per-request _meta fields", () => {
    it("refuses a request that declares the revision in its header but not in _meta", async () => {
      const message = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
      const error = await modernRefusal(message, headersFor("tools/list"), 400, JSON_RPC.invalidParams);
      // Changed with #3235: the sentence is the SDK's, and it names the whole missing envelope
      // (`_meta`) where the hand-rolled one named the first key it looked for inside it.
      assert.match(error.message, /_meta/);
      assert.match(error.message, /2026-07-28/);
    });

    it("refuses a request with no clientCapabilities, which the revision requires even when empty", async () => {
      const message = modern("tools/list");
      delete (message.params._meta as Record<string, unknown>)[MCP_META.clientCapabilities];
      const error = await modernRefusal(message, headersFor("tools/list"), 400, JSON_RPC.invalidParams);
      assert.match(error.message, /clientCapabilities/);
    });
  });

  describe("the mirrored headers", () => {
    it("refuses a body declaring 2026-07-28 that sent no MCP-Protocol-Version header", async () => {
      // Without this, the missing header would read as a header-less legacy client and the request
      // would be served under rules it never asked for.
      await modernRefusal(
        modern("tools/list"),
        { protocolVersion: null, method: "tools/list", name: null },
        400,
        JSON_RPC.headerMismatch
      );
    });

    it("refuses a header and a body that name different revisions", async () => {
      const error = await modernRefusal(
        modern("tools/list"),
        { ...headersFor("tools/list"), protocolVersion: "2025-06-18" },
        400,
        JSON_RPC.headerMismatch
      );
      assert.match(error.message, /2025-06-18/);
    });

    it("refuses a missing or mismatched Mcp-Method", async () => {
      await modernRefusal(
        modern("tools/list"),
        { ...headersFor("tools/list"), method: null },
        400,
        JSON_RPC.headerMismatch
      );
      await modernRefusal(modern("tools/list"), headersFor("tools/call"), 400, JSON_RPC.headerMismatch);
    });

    it("refuses a tools/call whose Mcp-Name is missing or names another tool", async () => {
      const body = modern("tools/call", { name: READING.name, arguments: {} });
      await modernRefusal(body, headersFor("tools/call", null), 400, JSON_RPC.headerMismatch);
      // The one that matters: a gateway routing on the header and this server executing the body
      // must not be able to disagree about which tool ran.
      await modernRefusal(body, headersFor("tools/call", WRITING.name), 400, JSON_RPC.headerMismatch);
    });

    it("decodes a Base64 Mcp-Name before comparing it, as the transport requires", async () => {
      const encoded = `=?base64?${btoa(READING.name)}?=`;
      const result = await modernResult(
        modern("tools/call", { name: READING.name, arguments: {} }),
        headersFor("tools/call", encoded)
      );
      assert.equal(result.isError, undefined);
    });

    it("decodes the sentinel and nothing else", async () => {
      // Changed with #3235: `decodeMcpHeaderValue` is gone because the SDK decodes the header, so
      // the same four values are checked where they are read — on a call. A header that decodes to
      // the body's name gets past the header check; one that does not decode matches no name.
      const call = (name: string) => modern("tools/call", { name, arguments: {} });

      const plain = await modernResult(call(READING.name), headersFor("tools/call", READING.name));
      assert.equal(plain.isError, undefined);

      // Past the header check, and refused for the reason that is left: there is no such tool.
      const decoded = await modernRefusal(
        call("Hello, 世界"),
        headersFor("tools/call", "=?base64?SGVsbG8sIOS4lueVjA==?="),
        200,
        JSON_RPC.invalidParams
      );
      assert.match(decoded.message, /no tool named "Hello, 世界"/);

      // A sentinel that does not decode can match no body value.
      await modernRefusal(
        call(READING.name),
        headersFor("tools/call", "=?base64?not base64!?="),
        400,
        JSON_RPC.headerMismatch
      );
      // … and neither can bytes that are not UTF-8.
      await modernRefusal(
        call(READING.name),
        headersFor("tools/call", "=?base64?/w==?="),
        400,
        JSON_RPC.headerMismatch
      );
    });
  });

  describe("the unsupported-revision refusal, which is also the staleness alarm", () => {
    it("refuses a revision newer than this build with the code and data 2026-07-28 fixes", async () => {
      const outcome = await modernOutcome(modern("tools/list", {}, 42), {
        ...headersFor("tools/list"),
        protocolVersion: "2027-01-01",
      });
      assert.equal(outcome.status, 400);
      assert.equal(outcome.refusedRevision, "2027-01-01", "the route logs the alarm off this");
      assert.equal(outcome.body.id, 42);
      assert.equal(outcome.body.error?.code, JSON_RPC.unsupportedProtocolVersion);
      assert.deepEqual(outcome.body.error?.data, {
        supported: [...SUPPORTED_MCP_PROTOCOL_VERSIONS],
        requested: "2027-01-01",
      });
      assert.ok(SUPPORTED_MCP_PROTOCOL_VERSIONS.includes("2025-11-25"), "a refused client is told 2025-11-25 too");
    });

    it("refuses it for a legacy-shaped request too, since the header alone decides", async () => {
      const outcome = await handleMcpMessage(request("ping"), options(), {
        protocolVersion: "2027-01-01",
        method: null,
        name: null,
      });
      assert.ok(outcome.kind === "response");
      assert.equal(outcome.status, 400);
      assert.equal(outcome.refusedRevision, "2027-01-01");
    });

    it("raises no alarm for any revision it speaks", async () => {
      // The control: an alarm that fired on everything would pass the two cases above.
      const current = await modernOutcome(modern("tools/list"), headersFor("tools/list"));
      assert.equal(current.refusedRevision, undefined);
      for (const revision of LEGACY_MCP_PROTOCOL_VERSIONS) {
        const outcome = await handleMcpMessage(request("ping"), options(), {
          protocolVersion: revision,
          method: null,
          name: null,
        });
        assert.ok(outcome.kind === "response");
        assert.equal(outcome.status, 200, revision);
        assert.equal(outcome.refusedRevision, undefined, revision);
      }
    });
  });
});

describe("readRequestId", () => {
  it("finds the id a failed dispatch has to answer with", () => {
    assert.equal(readRequestId({ jsonrpc: "2.0", id: 7, method: "ping" }), 7);
    assert.equal(readRequestId({ jsonrpc: "2.0", id: "abc", method: "ping" }), "abc");
    assert.equal(readRequestId({ jsonrpc: "2.0", method: "ping" }), null);
    assert.equal(readRequestId("nonsense"), null);
  });
});

describe("which collection a call acts on (#2728)", () => {
  const MAIN = { id: "collection-1", slug: "main", name: "Main" };
  const POLAND = { id: "collection-2", slug: "poland", name: "Poland 1918–1939" };
  const TWIN_A = { id: "collection-3", slug: "duplicates", name: "Duplicates" };
  const TWIN_B = { id: "collection-4", slug: "duplicates-2", name: "duplicates" };
  const SEVERAL: McpReach = { all: false, collections: [MAIN, POLAND] };

  /** Call the reading tool and say which collection its handler was handed. */
  async function calledOn(reach: McpReach, args: Record<string, unknown>) {
    let seen: OperationContext | null = null;
    const recording: Operation = {
      ...READING,
      handler: async (context) => {
        seen = context;
        return { items: [], total: 0, nextCursor: null };
      },
    };
    const result = await resultOf(
      request("tools/call", { name: READING.name, arguments: args }),
      options({ operations: [recording], reach })
    );
    return { result, context: seen as OperationContext | null };
  }

  it("gives every collection tool an optional collection argument, and an instance tool none", () => {
    const tool = operationTool(READING);
    const properties = tool.inputSchema.properties as Record<string, { type: string }>;
    assert.equal(properties[COLLECTION_ARGUMENT].type, "string");
    assert.equal((tool.inputSchema.required as string[] | undefined)?.includes(COLLECTION_ARGUMENT) ?? false, false);

    const instance = operationTool({ ...READING, instance: true });
    assert.equal((instance.inputSchema.properties as Record<string, unknown>)[COLLECTION_ARGUMENT], undefined);
  });

  it("needs no collection named when the credential reaches exactly one", async () => {
    const { result, context } = await calledOn(PINNED, {});
    assert.equal(result.isError, undefined);
    assert.deepEqual(context, CONTEXT);
  });

  it("takes the collection by id, by slug and by name without regard to case", async () => {
    for (const value of [POLAND.id, POLAND.slug, POLAND.name, "  poland 1918–1939 "]) {
      const { result, context } = await calledOn(SEVERAL, { collection: value });
      assert.equal(result.isError, undefined, value);
      assert.deepEqual(context, { ownerId: CONTEXT.ownerId, collectionId: POLAND.id }, value);
    }
  });

  it("does not hand the collection argument to the operation's own parser", async () => {
    // Were it left among the arguments it would be refused as an undeclared name; that it is not is
    // what shows the wrapper took it out first.
    const { result } = await calledOn(SEVERAL, { collection: MAIN.name, condition: "MNH" });
    assert.equal(result.isError, undefined);
  });

  it("refuses a call that names none when several are reachable, listing the choices", async () => {
    const { result, context } = await calledOn(SEVERAL, {});
    assert.equal(result.isError, true);
    assert.equal(context, null, "the handler did not run");
    const text = toolText(result);
    assert.match(text, /reaches 2 collections/);
    assert.match(text, /list_collections/);
    assert.deepEqual(JSON.parse(text.slice(text.indexOf("\n\n") + 2)).error.accepted, [MAIN.name, POLAND.name]);
  });

  it("refuses a collection the credential does not reach, whatever is sent", async () => {
    for (const value of ["collection-9", "Somebody else's", 7]) {
      const { result, context } = await calledOn(SEVERAL, { collection: value });
      assert.equal(result.isError, true, String(value));
      assert.equal(context, null);
    }
    // A pinned credential is not widened by naming another collection either.
    const pinned = await calledOn(PINNED, { collection: POLAND.id });
    assert.equal(pinned.result.isError, true);
    assert.equal(pinned.context, null);
  });

  it("refuses a name two reachable collections share, with their ids", async () => {
    const { result } = await calledOn({ all: true, collections: [TWIN_A, TWIN_B] }, { collection: "Duplicates" });
    assert.equal(result.isError, true);
    const text = toolText(result);
    assert.deepEqual(JSON.parse(text.slice(text.indexOf("\n\n") + 2)).error.accepted, [TWIN_A.id, TWIN_B.id]);
    // The id still settles it.
    const byId = await calledOn({ all: true, collections: [TWIN_A, TWIN_B] }, { collection: TWIN_B.id });
    assert.equal(byId.context?.collectionId, TWIN_B.id);
  });

  it("says so when the credential reaches no collection at all", async () => {
    const none = await calledOn({ all: true, collections: [] }, {});
    assert.equal(none.result.isError, true);
    assert.match(toolText(none.result), /no collection yet/);
    assert.throws(() => resolveReachCollection({ all: false, collections: [] }, undefined), /no longer reaches/);
  });

  it("checks the scope before the collection, as before a parameter", async () => {
    const outcome = await resultOf(
      request("tools/call", { name: WRITING.name, arguments: {} }),
      options({
        reach: SEVERAL,
        assertScope: (operation) => assertOperationScope("read", operation),
      })
    );
    assert.equal(outcome.isError, true);
    assert.match(toolText(outcome), /read_write/);
    assert.doesNotMatch(toolText(outcome), /reaches 2 collections/);
  });

  it("calls an instance tool without choosing a collection, and refuses one sent to it", async () => {
    let ran = 0;
    const instance: Operation = {
      ...READING,
      instance: true,
      handler: async () => {
        ran += 1;
        return { items: [], total: 0, nextCursor: null };
      },
    };
    const opts = options({ operations: [instance], reach: SEVERAL });
    const plain = await resultOf(request("tools/call", { name: READING.name, arguments: {} }), opts);
    assert.equal(plain.isError, undefined);
    assert.equal(ran, 1);
    const named = await resultOf(
      request("tools/call", { name: READING.name, arguments: { collection: MAIN.id } }),
      opts
    );
    assert.equal(named.isError, true);
    assert.equal(ran, 1);
  });

  it("lists what the credential reaches through list_collections", async () => {
    const several = await resultOf(
      request("tools/call", { name: LIST_COLLECTIONS_TOOL, arguments: {} }),
      options({ reach: SEVERAL })
    );
    assert.deepEqual(JSON.parse(toolText(several)), {
      access: "selected",
      total: 2,
      collections: [
        { id: MAIN.id, name: MAIN.name },
        { id: POLAND.id, name: POLAND.name },
      ],
    });
    assert.deepEqual(listCollectionsResult({ all: true, collections: [] }), {
      access: "all",
      total: 0,
      collections: [],
    });
    // A read-only credential may ask: nothing is written and nothing is refused.
    const readOnly = await resultOf(
      request("tools/call", { name: LIST_COLLECTIONS_TOOL }),
      options({ assertScope: (operation) => assertOperationScope("read", operation) })
    );
    assert.equal(readOnly.isError, undefined);
  });

  it("refuses an operation that would shadow either of the wrapper's own names", () => {
    assert.throws(() => buildToolList([{ ...READING, name: LIST_COLLECTIONS_TOOL }]), /serves itself/);
    const clashing: Operation = {
      ...WRITING,
      parameters: [
        ...WRITING.parameters,
        { name: COLLECTION_ARGUMENT, in: "body", type: "string", required: false, description: "A clash." },
      ],
    };
    assert.throws(() => buildToolList([clashing]), /adds to every collection tool/);
  });

  it("tells the model about the choice in the instructions", () => {
    assert.match(MCP_INSTRUCTIONS, /list_collections/);
    assert.match(MCP_INSTRUCTIONS, /optional `collection`/);
    assert.match(MCP_INSTRUCTIONS, /except one without a `collection` argument/);
    assert.doesNotMatch(MCP_INSTRUCTIONS, /No tool takes a collection id/);
  });
});

describe("a connection that reaches no collection here (#3670)", () => {
  const ACCOUNTS_OWN: Operation = { ...READING, name: "list_my_feedback", instance: true };
  const without = (operations: readonly Operation[] = [ACCOUNTS_OWN]) => options({ operations, reach: null });

  it("is offered the tools it is handed, and no list of collections", async () => {
    assert.deepEqual((await resultOf(request("tools/list"), without())).tools, buildToolList([ACCOUNTS_OWN]));
    assert.equal((await resultOf(request("tools/call", { name: ACCOUNTS_OWN.name }), without())).isError, undefined);
    const error = await errorOf(request("tools/call", { name: LIST_COLLECTIONS_TOOL }), without());
    assert.equal(error.code, JSON_RPC.invalidParams);
    assert.deepEqual(error.data, { accepted: [ACCOUNTS_OWN.name] });
  });

  it("acts in none, should a tool that does ever be handed to it", async () => {
    let ran = false;
    const reading: Operation = { ...READING, handler: async () => ((ran = true), {}) };
    for (const args of [{}, { collection: "collection-1" }]) {
      const result = await resultOf(request("tools/call", { name: READING.name, arguments: args }), without([reading]));
      assert.equal(result.isError, true);
      assert.match(toolText(result), /no longer reaches any collection/);
    }
    assert.equal(ran, false);
  });

  it("is told so when it connects, in place of how to choose a collection", async () => {
    const connect = (opts: ReturnType<typeof options>) =>
      resultOf(request("initialize", { protocolVersion: LATEST_LEGACY_MCP_PROTOCOL_VERSION }), opts);
    const { instructions } = await connect(without());
    assert.equal(instructions, MCP_INSTRUCTIONS_WITHOUT_COLLECTION);
    assert.doesNotMatch(MCP_INSTRUCTIONS_WITHOUT_COLLECTION, /list_collections|get_collection_vocabulary/);
    assert.equal((await connect(options())).instructions, MCP_INSTRUCTIONS);
  });

  it("has every call told apart that is for another tool than its own", () => {
    const outside = (message: unknown) => callsToolOutside([ACCOUNTS_OWN], message);
    for (const params of [{ name: READING.name }, { name: LIST_COLLECTIONS_TOOL }, { name: 7 }, {}, undefined]) {
      assert.equal(outside(request("tools/call", params)), true, JSON.stringify(params));
    }
    assert.equal(outside(request("tools/call", { name: ACCOUNTS_OWN.name })), false);
    for (const message of [request("tools/list"), request("initialize"), request("ping"), null, "tools/call"]) {
      assert.equal(outside(message), false, JSON.stringify(message));
    }
  });
});

// ── The SDK behind the wrapper (#3235, ADR-0090) ─────────────────────────────
//
// Everything above ran against the hand-rolled protocol and now runs against the official SDK. These
// cases are about the join itself: what is handed to the SDK and comes back untouched, what the
// adapter still answers at the edge, and what a dependency bump must not be able to change quietly.
describe("the SDK behind the wrapper (#3235)", () => {
  function modern(method: string, params: Record<string, unknown> = {}, id: string | number = 1) {
    return {
      jsonrpc: "2.0",
      id,
      method,
      params: {
        ...params,
        _meta: {
          [MCP_META.protocolVersion]: MCP_PROTOCOL_VERSION,
          "io.modelcontextprotocol/clientInfo": { name: "test-client", version: "0" },
          [MCP_META.clientCapabilities]: {},
        },
      },
    };
  }

  function headersFor(method: string, name: string | null = null): McpRequestHeaders {
    return { protocolVersion: MCP_PROTOCOL_VERSION, method, name };
  }

  /** A response in either era, with whatever status and body it has. */
  async function answerTo(message: unknown, headers?: McpRequestHeaders, opts = options()) {
    const outcome = await handleMcpMessage(message, opts, headers);
    assert.ok(outcome.kind === "response", "expected a response, not an accepted notification");
    return outcome;
  }

  it("pins only revisions the SDK serves, and spells the protocol's names as the SDK does", async () => {
    // **The tripwire for a dependency bump.** The lists in `mcp.ts` decide what this endpoint
    // answers; the SDK decides what can be answered at all. A bump that drops a revision listed
    // here would otherwise surface as a client that no longer connects.
    for (const revision of LEGACY_MCP_PROTOCOL_VERSIONS) {
      assert.ok(SUPPORTED_PROTOCOL_VERSIONS.includes(revision), `the SDK no longer serves ${revision}`);
      const handshake = await answerTo(request("initialize", { protocolVersion: revision }));
      assert.equal((handshake.body.result as { protocolVersion: string }).protocolVersion, revision);
    }
    for (const revision of MODERN_MCP_PROTOCOL_VERSIONS) {
      const message = modern("server/discover");
      (message.params._meta as Record<string, unknown>)[MCP_META.protocolVersion] = revision;
      const discovered = await answerTo(message, { ...headersFor("server/discover"), protocolVersion: revision });
      assert.equal(discovered.status, 200, `the SDK no longer serves ${revision}`);
      assert.deepEqual(
        (discovered.body.result as { supportedVersions: string[] }).supportedVersions,
        [...MODERN_MCP_PROTOCOL_VERSIONS]
      );
    }
    assert.equal(ASSUMED_MCP_PROTOCOL_VERSION, DEFAULT_NEGOTIATED_PROTOCOL_VERSION);
    assert.equal(MCP_META.protocolVersion, PROTOCOL_VERSION_META_KEY);
    assert.equal(MCP_META.clientCapabilities, CLIENT_CAPABILITIES_META_KEY);
    assert.equal(MCP_META.serverInfo, SERVER_INFO_META_KEY);
  });

  it("hands a client the generated tools untouched, in both eras", async () => {
    // The tools are JSON Schema generated from the registry, and the SDK is given them as they are.
    // A library that tidied a schema on the way out — dropped a keyword, reordered `required` —
    // would change what every client is told without one line here changing.
    const generated = JSON.parse(JSON.stringify(buildCallerToolList([READING, WRITING])));
    const legacy = await answerTo(request("tools/list"));
    assert.deepEqual((legacy.body.result as { tools: unknown }).tools, generated);
    const current = await answerTo(modern("tools/list"), headersFor("tools/list"));
    assert.deepEqual((current.body.result as { tools: unknown }).tools, generated);
  });

  it("carries an image answer as image blocks, in both eras", async () => {
    const pictured: Operation = {
      ...READING,
      parameters: [],
      result: { kind: "object", description: "A tile and what it could be." },
      handler: async () =>
        new ImageAnswer({ tileId: "tile-1" }, [
          { mimeType: "image/webp", data: "AAAA" },
          { mimeType: "image/png", data: "BBBB", label: "Shortlist 1" },
        ]),
    };
    const expected = [
      { type: "text", text: JSON.stringify({ tileId: "tile-1" }) },
      { type: "image", data: "AAAA", mimeType: "image/webp" },
      { type: "text", text: "Shortlist 1" },
      { type: "image", data: "BBBB", mimeType: "image/png" },
    ];
    const opts = options({ operations: [pictured] });
    const legacy = await answerTo(request("tools/call", { name: READING.name }), undefined, opts);
    assert.deepEqual((legacy.body.result as { content: unknown }).content, expected);
    const current = await answerTo(
      modern("tools/call", { name: READING.name, arguments: {} }),
      headersFor("tools/call", READING.name),
      opts
    );
    assert.deepEqual((current.body.result as { content: unknown }).content, expected);
  });

  it("completes a handshake that leaves out what this endpoint never read", async () => {
    // The hand-rolled handshake read `protocolVersion` and nothing else, so these connected. The SDK
    // alone refuses each as an internal error; the adapter fills in the three fields first.
    const full = await answerTo(
      request("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: { roots: { listChanged: true } },
        clientInfo: { name: "a-client", version: "9" },
      })
    );
    const bare = await answerTo(request("initialize", { protocolVersion: "2025-03-26" }));
    assert.deepEqual(bare.body.result, full.body.result);
    assert.equal(bare.status, 200);
    // A `clientInfo` that is there but is not one is replaced, not relayed into a refusal.
    const odd = await answerTo(
      request("initialize", { protocolVersion: "2025-03-26", capabilities: [], clientInfo: "me" })
    );
    assert.deepEqual(odd.body.result, full.body.result);
    assert.equal((full.body.result as { instructions: string }).instructions, MCP_INSTRUCTIONS);
  });

  it("reads arguments: null as no arguments, as the hand-rolled dispatch did", async () => {
    // Optional in the specification, and `null` is what some clients send for a tool that takes
    // none. The SDK alone refuses it as invalid params.
    const bare: Operation = {
      ...READING,
      parameters: [],
      result: { kind: "object", description: "The vocabularies." },
      handler: async () => ({ conditions: [] }),
    };
    const opts = options({ operations: [bare] });
    const legacy = await answerTo(
      request("tools/call", { name: bare.name, arguments: null }),
      undefined,
      opts
    );
    assert.deepEqual(JSON.parse(toolText(legacy.body.result as Record<string, unknown>)), { conditions: [] });
    const current = await answerTo(
      modern("tools/call", { name: bare.name, arguments: null }),
      headersFor("tools/call", bare.name),
      opts
    );
    assert.equal(current.status, 200);
    assert.deepEqual(JSON.parse(toolText(current.body.result as Record<string, unknown>)), { conditions: [] });
  });

  it("rings the staleness alarm when the SDK is the one that refuses a revision", async () => {
    // A body declaring a revision with no header at all never meets the header check, so the SDK
    // refuses it. The route still has to hear about it — and only when the revision is truly one
    // this build does not list.
    const message = modern("tools/list");
    (message.params._meta as Record<string, unknown>)[MCP_META.protocolVersion] = "2027-01-01";
    const refused = await answerTo(message, { protocolVersion: null, method: "tools/list", name: null });
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error?.code, JSON_RPC.unsupportedProtocolVersion);
    assert.equal(refused.refusedRevision, "2027-01-01");

    // The control: a legacy revision misplaced in `_meta` is refused by the SDK as well, and it is
    // not news — this build lists it.
    (message.params._meta as Record<string, unknown>)[MCP_META.protocolVersion] = "2025-06-18";
    const misplaced = await answerTo(message, { protocolVersion: null, method: "tools/list", name: null });
    assert.equal(misplaced.status, 400);
    assert.equal(misplaced.refusedRevision, undefined);
  });

  it("offers nothing the registry does not: no resources, prompts, logging or completion", async () => {
    // The SDK implements all of these; none is declared, so none is served. This is what would go
    // red if a later change registered one by accident — or if a bump began answering one unasked.
    for (const method of [
      "resources/list",
      "resources/templates/list",
      "resources/read",
      "prompts/list",
      "logging/setLevel",
      "completion/complete",
      "tasks/list",
    ]) {
      const legacy = await answerTo(request(method, {}));
      assert.equal(legacy.status, 200, method);
      assert.equal(legacy.body.error?.code, JSON_RPC.methodNotFound, method);
      assert.match(legacy.body.error?.message ?? "", /It offers tools only/, method);

      const current = await answerTo(modern(method), headersFor(method));
      assert.equal(current.status, 404, method);
      assert.equal(current.body.error?.code, JSON_RPC.methodNotFound, method);
    }
  });

  it("refuses subscriptions/listen rather than opening a stream nothing would be sent on", async () => {
    // The one modern method the SDK answers with an event stream whatever the response mode. The
    // adapter answers it first: a stream here would hold a connection open for a tool list that
    // changes only with a deploy.
    const current = await answerTo(
      modern("subscriptions/listen", { notifications: { toolsListChanged: true } }, 7),
      headersFor("subscriptions/listen")
    );
    assert.equal(current.status, 404);
    assert.equal(current.body.id, 7);
    assert.equal(current.body.error?.code, JSON_RPC.methodNotFound);
    assert.match(current.body.error?.message ?? "", /subscriptions\/listen/);

    const legacy = await answerTo(request("subscriptions/listen", {}));
    assert.equal(legacy.status, 200);
    assert.equal(legacy.body.error?.code, JSON_RPC.methodNotFound);
  });

  it("does not relay a defect in either era, whichever handler it is in", async () => {
    // The legacy `tools/call` case is above (*does not relay an internal message…*). The SDK would
    // answer each of these with the error's own text; the adapter keeps the error and rethrows it,
    // so the route logs it and answers with its own sentence.
    const broken: Operation = {
      ...READING,
      handler: async () => {
        throw new Error("connection string leaked into the message");
      },
    };
    await assert.rejects(
      () =>
        handleMcpMessage(
          modern("tools/call", { name: READING.name, arguments: {} }),
          options({ operations: [broken] }),
          headersFor("tools/call", READING.name)
        ),
      /connection string/
    );

    // A registry entry that cannot be published is a defect too, and `tools/list` is where it shows.
    const malformed = options({ operations: [READING, { ...WRITING, name: READING.name }] });
    await assert.rejects(() => handleMcpMessage(request("tools/list"), malformed));
    await assert.rejects(() =>
      handleMcpMessage(modern("tools/list"), malformed, headersFor("tools/list"))
    );
  });

  it("is loaded by the MCP route and by no other module under src/", () => {
    // `mcp.ts` loads the SDK, which costs a fraction of a second and several megabytes the first
    // time a process evaluates it. One route speaks the protocol, so one route pays. The trap is
    // `route-auth.ts`, which every API route imports and which needs a reach: it takes that from
    // `mcp-reach.ts`. A static read on purpose — importing the modules to find out would load them.
    const src = path.join(fileURLToPath(new URL("../..", import.meta.url)), "src");
    const sources = (readdirSync(src, { recursive: true }) as string[])
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => file.split(path.sep).join("/"));
    assert.ok(sources.includes("lib/agent-api/mcp.ts"), "the walk reaches the module it is about");

    // By its alias or by a relative path from anywhere, and as `./mcp` from its own directory.
    const fromAnywhere = /from\s+["'](?:@\/lib\/agent-api\/mcp|(?:\.\.?\/)+(?:[\w-]+\/)*agent-api\/mcp)["']/;
    const fromBeside = /from\s+["']\.\/mcp["']/;
    const importers = sources.filter((file) => {
      const text = readFileSync(path.join(src, file), "utf8");
      return fromAnywhere.test(text) || (file.startsWith("lib/agent-api/") && fromBeside.test(text));
    });
    assert.deepEqual(importers, ["app/api/mcp/route.ts"]);

    const reach = readFileSync(path.join(src, "lib/agent-api/mcp-reach.ts"), "utf8");
    assert.doesNotMatch(reach, /^import /m, "mcp-reach.ts imports nothing, which is the point of it");
  });

  it("answers with the id it was sent, text or number", async () => {
    assert.equal((await answerTo(request("ping", undefined, "abc"))).body.id, "abc");
    assert.equal((await answerTo(request("ping", undefined, 41))).body.id, 41);
    const current = await answerTo(modern("tools/list", {}, "list-1"), headersFor("tools/list"));
    assert.equal(current.body.id, "list-1");
  });
});
