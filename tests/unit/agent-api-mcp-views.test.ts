import { describe, it, before } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EXTENSION_ID,
  RESOURCE_MIME_TYPE,
  RESOURCE_URI_META_KEY,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import {
  JSON_RPC,
  MCP_CACHE_HINTS,
  MCP_META,
  MCP_PROTOCOL_VERSION,
  declaresViewSupport,
  handleMcpMessage,
  operationTool,
  operationsOffered,
  pinnedReach,
  toolViewMeta,
  type McpRequestHeaders,
} from "../../src/lib/agent-api/mcp";
import {
  ImageAnswer,
  ViewAnswer,
  isViewOnly,
  type Operation,
  type OperationView,
} from "../../src/lib/agent-api/types";
import {
  VIEW_URI_PREFIX,
  declaredView,
  validateViews,
  viewUri,
  type McpView,
} from "../../src/lib/agent-api/views";
import { buildViewHtml } from "../../scripts/mcp-views/build";

// **MCP Apps on the MCP wrapper (#3237, ADR-0091)**, held where the rest of the protocol layer is:
// over fixtures, through `handleMcpMessage`, in both eras.
//
// The view served here is the **fixture view** — `tests/fixtures/mcp-views/fixture/`, built by the
// same function that builds the app's views — so what `resources/read` answers below is a real
// built document, not a string that happens to start with a doctype. `mcp-view-build.test.ts` is
// about the document; this file is about the protocol around it.
//
// What no test here can establish, said rather than left to be assumed: that a **host** draws the
// view. Nothing in this repository renders one. The owner checks that in Claude on the live
// instance, and the alarm the last block covers is what reports a host that does it differently.

const FIXTURE_DIRECTORY = path.join(
  fileURLToPath(new URL("..", import.meta.url)),
  "fixtures",
  "mcp-views",
  "fixture"
);
const FIXTURE_URI = viewUri("fixture");

/** A tool whose result is drawn in the fixture view, and which the model and the view may both call. */
const SHOWING: Operation = {
  name: "show_fixture",
  method: "GET",
  path: "/fixture",
  description: "Show the fixture.",
  writes: false,
  view: { resourceUri: FIXTURE_URI },
  parameters: [
    { name: "topic", in: "query", type: "string", required: false, description: "What to show." },
  ],
  result: { kind: "object", description: "The lines of the fixture." },
  handler: async (_context, params) => ({ topic: params.topic ?? null, stamps: [{ id: "stamp-1" }] }),
};

/** A tool only a view may call. */
const VIEW_ONLY: Operation = {
  name: "get_fixture_pictures",
  method: "GET",
  path: "/fixture-pictures",
  description: "For views: the fixture's pictures.",
  writes: false,
  view: { visibility: ["app"] },
  parameters: [],
  result: { kind: "object", description: "The pictures." },
  handler: async () => new ViewAnswer({ pictures: [{ id: "stamp-1", data: "AAAA" }] }, "1 picture for a view."),
};

/** A tool with nothing to do with any view. */
const PLAIN: Operation = {
  name: "get_plain",
  method: "GET",
  path: "/plain",
  description: "Answer plainly.",
  writes: false,
  parameters: [],
  result: { kind: "object", description: "A plain answer." },
  handler: async () => ({ plain: true }),
};

const UI_CAPABILITIES = { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } };

let fixture: McpView;

function options(overrides: { operations?: readonly Operation[]; views?: readonly McpView[] } = {}) {
  return {
    operations: overrides.operations ?? [SHOWING, VIEW_ONLY, PLAIN],
    views: overrides.views ?? [fixture],
    appVersion: "1.2.3",
    ownerId: "owner-1",
    reach: pinnedReach({ id: "collection-1", slug: "main", name: "Main" }),
    assertScope: () => {},
  };
}

/** A request of the handshake era: no revision, no capabilities. */
function legacy(method: string, params?: unknown, id: string | number = 1) {
  return { jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) };
}

/** A 2026-07-28 request, declaring `capabilities` — nothing unless a case says otherwise. */
function modern(method: string, params: Record<string, unknown> = {}, capabilities: unknown = {}) {
  return {
    jsonrpc: "2.0",
    id: 1,
    method,
    params: {
      ...params,
      _meta: {
        [MCP_META.protocolVersion]: MCP_PROTOCOL_VERSION,
        "io.modelcontextprotocol/clientInfo": { name: "test-host", version: "0" },
        [MCP_META.clientCapabilities]: capabilities,
      },
    },
  };
}

function headersFor(method: string, name: string | null = null): McpRequestHeaders {
  return { protocolVersion: MCP_PROTOCOL_VERSION, method, name };
}

async function answerTo(message: unknown, headers?: McpRequestHeaders, opts = options()) {
  const outcome = await handleMcpMessage(message, opts, headers);
  assert.ok(outcome.kind === "response", "expected a response");
  return outcome;
}

async function resultOf(message: unknown, headers?: McpRequestHeaders, opts = options()) {
  const outcome = await answerTo(message, headers, opts);
  assert.equal(outcome.body.error, undefined, `expected a result, got ${JSON.stringify(outcome.body.error)}`);
  return outcome.body.result as Record<string, unknown>;
}

type ListedTool = { name: string; _meta?: Record<string, unknown> };
type ListedResource = { uri: string; name: string; description?: string; mimeType?: string; _meta?: unknown };
type ReadContent = { uri: string; mimeType?: string; text?: string; _meta?: unknown };

function toolNames(result: Record<string, unknown>): string[] {
  return (result.tools as ListedTool[]).map((tool) => tool.name);
}

before(async () => {
  fixture = declaredView(
    { name: "fixture", title: "Fixture view", description: "The fixture, drawn." },
    await buildViewHtml(FIXTURE_DIRECTORY)
  );
});

describe("views as ui:// resources (#3237)", () => {
  it("lists and reads the fixture view in both eras", async () => {
    for (const [list, read] of [
      [
        await resultOf(legacy("resources/list")),
        await resultOf(legacy("resources/read", { uri: FIXTURE_URI })),
      ],
      [
        await resultOf(modern("resources/list"), headersFor("resources/list")),
        await resultOf(modern("resources/read", { uri: FIXTURE_URI }), headersFor("resources/read", FIXTURE_URI)),
      ],
    ]) {
      const resources = list.resources as ListedResource[];
      assert.equal(resources.length, 1);
      assert.equal(resources[0].uri, FIXTURE_URI);
      assert.equal(resources[0].name, "Fixture view");
      assert.equal(resources[0].description, "The fixture, drawn.");
      assert.equal(resources[0].mimeType, RESOURCE_MIME_TYPE);
      assert.equal(list.nextCursor, undefined, "every view, in one page");

      const contents = read.contents as ReadContent[];
      assert.equal(contents.length, 1, "a view is one document");
      assert.equal(contents[0].uri, FIXTURE_URI);
      assert.equal(contents[0].mimeType, RESOURCE_MIME_TYPE);
      assert.equal(contents[0].text, fixture.html);
      assert.match(contents[0].text ?? "", /^<!doctype html>/i);
    }
    assert.ok(FIXTURE_URI.startsWith(VIEW_URI_PREFIX) && FIXTURE_URI.startsWith("ui://"));
  });

  it("declares the resources capability with views, and that the list cannot change", async () => {
    const handshake = await resultOf(legacy("initialize", { protocolVersion: "2025-06-18" }));
    assert.deepEqual(handshake.capabilities, {
      tools: { listChanged: false },
      resources: { listChanged: false },
    });
    const discovered = await resultOf(modern("server/discover"), headersFor("server/discover"));
    assert.deepEqual(discovered.capabilities, {
      tools: { listChanged: false },
      resources: { listChanged: false },
    });
  });

  it("declares and answers nothing about resources when it has no view", async () => {
    // What production serves until the first real view lands: exactly the endpoint of #3235.
    const none = options({ operations: [PLAIN], views: [] });
    const handshake = await resultOf(legacy("initialize", { protocolVersion: "2025-06-18" }), undefined, none);
    assert.deepEqual(handshake.capabilities, { tools: { listChanged: false } });
    const discovered = await resultOf(modern("server/discover"), headersFor("server/discover"), none);
    assert.deepEqual(discovered.capabilities, { tools: { listChanged: false } });

    for (const method of ["resources/list", "resources/read", "resources/templates/list"]) {
      const old = await answerTo(legacy(method, { uri: FIXTURE_URI }), undefined, none);
      assert.equal(old.body.error?.code, JSON_RPC.methodNotFound, method);
      assert.match(old.body.error?.message ?? "", /It offers tools only/, method);
      const current = await answerTo(modern(method, { uri: FIXTURE_URI }), headersFor(method, FIXTURE_URI), none);
      assert.equal(current.status, 404, method);
      assert.equal(current.body.error?.code, JSON_RPC.methodNotFound, method);
    }
  });

  it("marks the resource answers private and not to be kept, as it marks the tool list", async () => {
    for (const [method, params, name] of [
      ["resources/list", {}, null],
      ["resources/templates/list", {}, null],
      ["resources/read", { uri: FIXTURE_URI }, FIXTURE_URI],
    ] as const) {
      const result = await resultOf(modern(method, params), headersFor(method, name));
      assert.equal(result.ttlMs, MCP_CACHE_HINTS.ttlMs, method);
      assert.equal(result.cacheScope, MCP_CACHE_HINTS.cacheScope, method);
      assert.equal(result.resultType, "complete", method);
    }
    // And the handshake era gets none of the modern fields, here as on `tools/list`.
    const old = await resultOf(legacy("resources/list"));
    assert.equal("ttlMs" in old, false);
    assert.equal("resultType" in old, false);
  });

  it("has no resource templates, and says a view it does not have is not found", async () => {
    const templates = await resultOf(legacy("resources/templates/list"));
    assert.deepEqual(templates.resourceTemplates, []);

    for (const outcome of [
      await answerTo(legacy("resources/read", { uri: viewUri("no-such-view") })),
      await answerTo(
        modern("resources/read", { uri: viewUri("no-such-view") }),
        headersFor("resources/read", viewUri("no-such-view"))
      ),
    ]) {
      assert.equal(outcome.body.error?.code, JSON_RPC.invalidParams);
      assert.match(outcome.body.error?.message ?? "", /not found/i);
      assert.deepEqual(outcome.body.error?.data, { uri: viewUri("no-such-view") });
    }
  });

  it("puts what a view asks of the sandbox on the listing and on the document, and never a domain", async () => {
    const sandbox = { csp: { resourceDomains: ["https://images.example.test"] }, prefersBorder: false };
    const asking = options({ views: [{ ...fixture, sandbox }] });
    const list = await resultOf(legacy("resources/list"), undefined, asking);
    assert.deepEqual((list.resources as ListedResource[])[0]._meta, { ui: sandbox });
    const read = await resultOf(legacy("resources/read", { uri: FIXTURE_URI }), undefined, asking);
    assert.deepEqual((read.contents as ReadContent[])[0]._meta, { ui: sandbox });

    // A view that asks for nothing says nothing: the host's defaults allow no outside origin at all.
    const plain = await resultOf(legacy("resources/read", { uri: FIXTURE_URI }));
    assert.equal("_meta" in (plain.contents as ReadContent[])[0], false);

    // `ui.domain` is not in the type; a view that smuggles one in is refused before it is served.
    const withDomain = { ...fixture, sandbox: { domain: "views.example.test" } as McpView["sandbox"] };
    await assert.rejects(
      () => handleMcpMessage(legacy("resources/list"), options({ views: [withDomain] })),
      /sandbox domain/
    );
  });

  it("names the resource methods when it refuses a method it does not have", async () => {
    const old = await answerTo(legacy("prompts/list"));
    assert.equal(old.body.error?.code, JSON_RPC.methodNotFound);
    assert.match(old.body.error?.message ?? "", /resources\/list, resources\/read and ping/);
    const current = await answerTo(modern("prompts/list"), headersFor("prompts/list"));
    assert.equal(current.status, 404);
    assert.match(current.body.error?.message ?? "", /tools\/call, resources\/list and resources\/read/);
  });
});

describe("a tool's view metadata (#3237)", () => {
  it("carries _meta.ui on a tool with a view, in both eras and for every client", async () => {
    const expected = { ui: { resourceUri: FIXTURE_URI }, [RESOURCE_URI_META_KEY]: FIXTURE_URI };
    for (const list of [
      await resultOf(legacy("tools/list")),
      await resultOf(modern("tools/list"), headersFor("tools/list")),
      await resultOf(modern("tools/list", {}, UI_CAPABILITIES), headersFor("tools/list")),
    ]) {
      const tools = list.tools as ListedTool[];
      assert.deepEqual(tools.find((tool) => tool.name === SHOWING.name)?._meta, expected);
      const plain = tools.find((tool) => tool.name === PLAIN.name);
      assert.ok(plain && !("_meta" in plain), "a tool with no view has no _meta");
      const collections = tools.find((tool) => tool.name === "list_collections");
      assert.ok(collections && !("_meta" in collections));
    }
  });

  it("writes the metadata the extension's own registerAppTool writes", () => {
    // **The tripwire for a bump of `@modelcontextprotocol/ext-apps`.** The tools here are generated
    // and served by low-level handlers, so `registerAppTool` cannot register them — but what it
    // would have put in `_meta` is the contract with a host, and it is compared here rather than
    // remembered. A release that renames a key or drops the flat one fails this.
    const written = (view: OperationView): unknown => {
      let captured: Record<string, unknown> | undefined;
      const server = {
        registerTool(_name: string, config: { _meta?: Record<string, unknown> }) {
          captured = config._meta;
          return {} as never;
        },
      };
      const ui = {
        ...(view.resourceUri !== undefined ? { resourceUri: view.resourceUri } : {}),
        ...(view.visibility !== undefined ? { visibility: [...view.visibility] } : {}),
      };
      registerAppTool(server as never, "fixture", { _meta: { ui } }, (async () => ({ content: [] })) as never);
      return captured;
    };
    for (const view of [
      { resourceUri: FIXTURE_URI },
      { resourceUri: FIXTURE_URI, visibility: ["model", "app"] },
      { resourceUri: FIXTURE_URI, visibility: ["model"] },
      { visibility: ["app"] },
    ] satisfies OperationView[]) {
      assert.deepEqual(toolViewMeta(view), written(view), JSON.stringify(view));
    }
    assert.deepEqual(operationTool(VIEW_ONLY)._meta, { ui: { visibility: ["app"] } });
  });

  it("refuses a view declaration that cannot be served, before anything is answered", async () => {
    const failing = (operations: readonly Operation[], views: readonly McpView[] = [fixture]) =>
      handleMcpMessage(legacy("tools/list"), options({ operations, views }));

    await assert.rejects(
      () => failing([{ ...SHOWING, view: { resourceUri: viewUri("missing") } }]),
      /names the view "ui:\/\/stamporama\/missing", which is not in the view list/
    );
    await assert.rejects(() => failing([SHOWING], []), /not in the view list/);
    await assert.rejects(() => failing([{ ...PLAIN, view: {} }]), /says nothing about it/);
    await assert.rejects(() => failing([{ ...PLAIN, view: { visibility: [] } }]), /nobody may call it from/);
    // A call a view makes is not put to the collector, so a write only a view could reach cannot exist.
    await assert.rejects(
      () => failing([{ ...VIEW_ONLY, writes: true }]),
      /is for views only and writes, which no view-only tool may/
    );
    await assert.rejects(() => failing([PLAIN], [{ ...fixture, uri: "https://example.test/view" }]), /must start with/);
    await assert.rejects(() => failing([PLAIN], [{ ...fixture, uri: VIEW_URI_PREFIX }]), /must start with/);
    await assert.rejects(() => failing([PLAIN], [{ ...fixture, uri: viewUri("Not Plain") }]), /as a URL parser writes it/);
    await assert.rejects(() => failing([PLAIN], [fixture, fixture]), /Two views have the address/);
    await assert.rejects(() => failing([PLAIN], [{ ...fixture, html: "<p>half a page</p>" }]), /not a whole HTML document/);
    // And the same list is fine as declared.
    assert.doesNotThrow(() => validateViews([SHOWING, VIEW_ONLY, PLAIN], [fixture]));
  });
});

describe("structured content for a view (#3237)", () => {
  async function call(operation: Operation, operations: readonly Operation[] = [SHOWING, VIEW_ONLY, PLAIN]) {
    return resultOf(
      modern("tools/call", { name: operation.name, arguments: {} }, UI_CAPABILITIES),
      headersFor("tools/call", operation.name),
      options({ operations })
    );
  }

  it("answers a view's tool as text and as structured content, in both eras", async () => {
    const expected = { topic: "birds", stamps: [{ id: "stamp-1" }] };
    for (const result of [
      await resultOf(legacy("tools/call", { name: SHOWING.name, arguments: { topic: "birds" } })),
      await resultOf(
        modern("tools/call", { name: SHOWING.name, arguments: { topic: "birds" } }),
        headersFor("tools/call", SHOWING.name)
      ),
    ]) {
      assert.deepEqual(result.structuredContent, expected);
      const content = result.content as { type: string; text: string }[];
      assert.equal(content.length, 1);
      assert.deepEqual(JSON.parse(content[0].text), expected, "the text is the same answer, for a host that draws nothing");
      assert.equal(result.isError, undefined);
    }
  });

  it("lets a ViewAnswer say the text and the data apart", async () => {
    const result = await call(VIEW_ONLY);
    assert.deepEqual(result.structuredContent, { pictures: [{ id: "stamp-1", data: "AAAA" }] });
    assert.deepEqual(result.content, [{ type: "text", text: "1 picture for a view." }]);
    // On `/api/v1` — where a tool the model may also call is served — the same answer is its data.
    assert.equal(JSON.stringify(new ViewAnswer({ lots: 2 }, "Two lots.")), '{"lots":2}');
  });

  it("gives no structured content to a tool without a view, or to an answer that is not an object", async () => {
    assert.equal("structuredContent" in (await call(PLAIN)), false);

    const listing: Operation = { ...SHOWING, handler: async () => ["a", "b"] };
    const listed = await call(listing, [listing]);
    assert.equal("structuredContent" in listed, false, "MCP wants an object there, and a bare list is not one");
    assert.equal((listed.content as { text: string }[])[0].text, '["a","b"]');

    const picturing: Operation = {
      ...SHOWING,
      handler: async () => new ImageAnswer({ stamp: "st 1" }, [{ mimeType: "image/webp", data: "AAAA" }]),
    };
    const pictured = await call(picturing, [picturing]);
    assert.equal("structuredContent" in pictured, false);
    assert.equal((pictured.content as { type: string }[])[1].type, "image");
  });

  it("keeps a refusal a tool error with its sentence, view or no view", async () => {
    const result = await resultOf(
      modern("tools/call", { name: SHOWING.name, arguments: { nonsense: 1 } }, UI_CAPABILITIES),
      headersFor("tools/call", SHOWING.name)
    );
    assert.equal(result.isError, true);
    assert.equal("structuredContent" in result, false);
  });
});

describe("view-only tools (#3237)", () => {
  it("reads the extension off a request's own capabilities, and off nothing else", () => {
    assert.equal(declaresViewSupport(modern("tools/list", {}, UI_CAPABILITIES)), true);
    assert.equal(declaresViewSupport(modern("tools/list")), false);
    assert.equal(declaresViewSupport(modern("tools/list", {}, { extensions: {} })), false);
    assert.equal(declaresViewSupport(modern("tools/list", {}, { extensions: { [EXTENSION_ID]: {} } })), false);
    assert.equal(
      declaresViewSupport(modern("tools/list", {}, { extensions: { [EXTENSION_ID]: { mimeTypes: ["text/html"] } } })),
      false,
      "it has to draw this kind of view, not just know the extension"
    );
    assert.equal(declaresViewSupport(modern("tools/list", {}, { extensions: { [EXTENSION_ID]: { mimeTypes: "all" } } })), false);
    assert.equal(declaresViewSupport(modern("tools/list", {}, "everything")), false);
    assert.equal(declaresViewSupport(legacy("tools/list")), false);
    assert.equal(declaresViewSupport(legacy("tools/list", { capabilities: UI_CAPABILITIES })), false);
    assert.equal(declaresViewSupport(null), false);
    assert.equal(declaresViewSupport([]), false);
  });

  it("is what isViewOnly says: the model is not among those who may call it", () => {
    assert.equal(isViewOnly(VIEW_ONLY), true);
    assert.equal(isViewOnly(SHOWING), false);
    assert.equal(isViewOnly(PLAIN), false);
    assert.equal(isViewOnly({ view: { visibility: ["model", "app"] } }), false);
    assert.equal(isViewOnly({ view: { visibility: ["model"] } }), false);
    assert.deepEqual(operationsOffered([SHOWING, VIEW_ONLY, PLAIN], false), [SHOWING, PLAIN]);
    assert.deepEqual(operationsOffered([SHOWING, VIEW_ONLY, PLAIN], true), [SHOWING, VIEW_ONLY, PLAIN]);
  });

  it("offers a view-only tool only to a request that declares the extension", async () => {
    // A terminal client, a client of the handshake era and a 2026-07-28 client that draws nothing:
    // for each of them the tool is not there.
    const withoutIt = [SHOWING.name, PLAIN.name, "list_collections"];
    assert.deepEqual(toolNames(await resultOf(legacy("tools/list"))), withoutIt);
    assert.deepEqual(toolNames(await resultOf(modern("tools/list"), headersFor("tools/list"))), withoutIt);
    assert.deepEqual(
      toolNames(
        await resultOf(
          modern("tools/list", {}, { extensions: { "com.example/other": {} } }),
          headersFor("tools/list")
        )
      ),
      withoutIt
    );

    // A host that draws views is offered it, marked for views alone — which is what tells the host
    // to keep it out of the model's list.
    const declared = await resultOf(modern("tools/list", {}, UI_CAPABILITIES), headersFor("tools/list"));
    assert.deepEqual(toolNames(declared), [SHOWING.name, VIEW_ONLY.name, PLAIN.name, "list_collections"]);
    const tool = (declared.tools as ListedTool[]).find((entry) => entry.name === VIEW_ONLY.name);
    assert.deepEqual(tool?._meta, { ui: { visibility: ["app"] } });
  });

  it("runs a view-only tool only for a request that declares the extension", async () => {
    const declared = await answerTo(
      modern("tools/call", { name: VIEW_ONLY.name, arguments: {} }, UI_CAPABILITIES),
      headersFor("tools/call", VIEW_ONLY.name)
    );
    assert.equal(declared.body.error, undefined);
    assert.equal(declared.viewUseWithoutExtension, undefined);

    // To anyone else it is a tool that was never there — the answer an unknown name gets, and the
    // names offered instead do not include it.
    for (const outcome of [
      await answerTo(legacy("tools/call", { name: VIEW_ONLY.name, arguments: {} })),
      await answerTo(
        modern("tools/call", { name: VIEW_ONLY.name, arguments: {} }),
        headersFor("tools/call", VIEW_ONLY.name)
      ),
    ]) {
      assert.equal(outcome.body.error?.code, JSON_RPC.invalidParams);
      assert.match(outcome.body.error?.message ?? "", /has no tool named "get_fixture_pictures"/);
      assert.deepEqual((outcome.body.error?.data as { accepted: string[] }).accepted, [
        SHOWING.name,
        PLAIN.name,
        "list_collections",
      ]);
      assert.equal(outcome.viewUseWithoutExtension, VIEW_ONLY.name, "and the route is told, so it can log it");
    }
  });

  it("tells the route when a view is read by a request that does not declare the extension", async () => {
    // Not refused — a resource is a resource — but it is the sign of a host that draws views and
    // will find no view-only tool, and the log line is the only place that ever shows.
    const old = await answerTo(legacy("resources/read", { uri: FIXTURE_URI }));
    assert.equal(old.body.error, undefined);
    assert.equal(old.viewUseWithoutExtension, FIXTURE_URI);
    const quiet = await answerTo(
      modern("resources/read", { uri: FIXTURE_URI }),
      headersFor("resources/read", FIXTURE_URI)
    );
    assert.equal(quiet.viewUseWithoutExtension, FIXTURE_URI);

    const declared = await answerTo(
      modern("resources/read", { uri: FIXTURE_URI }, UI_CAPABILITIES),
      headersFor("resources/read", FIXTURE_URI)
    );
    assert.equal(declared.body.error, undefined);
    assert.equal(declared.viewUseWithoutExtension, undefined);

    // Nothing about views in the request, nothing to tell.
    assert.equal((await answerTo(legacy("tools/list"))).viewUseWithoutExtension, undefined);
    assert.equal((await answerTo(legacy("resources/list"))).viewUseWithoutExtension, undefined);
    assert.equal(
      (await answerTo(legacy("tools/call", { name: SHOWING.name, arguments: {} }))).viewUseWithoutExtension,
      undefined,
      "a tool the model may call is everyone's"
    );
    assert.equal(
      (await answerTo(legacy("resources/read", { uri: viewUri("no-such-view") }))).viewUseWithoutExtension,
      undefined
    );
  });
});
