import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { acceptedAudiences, readAccessToken } from "@/lib/auth-token-rules";
import { COLLECTION_HEADER, resolveHeaderCollection } from "@/lib/agent-api/collection-header";
import { pinnedReach } from "@/lib/agent-api/mcp-reach";
import { isApiError, type ApiError } from "@/lib/agent-api/errors";

// What an access token of the external provider says, and which collection a call to `/api/v1` acts on
// (#3481, ADR-0096 decision 7).

const CLAIMS = {
  sub: "42",
  iat: 1_000,
  exp: 4_600,
  stamporama_collections: "*",
  stamporama_access: "read-only",
};

describe("an access token's claims", () => {
  it("say for whom it is, what it reaches and whether it may write", () => {
    assert.deepEqual(readAccessToken(CLAIMS), {
      subject: "42",
      collections: "all",
      mayWrite: false,
      email: null,
      name: null,
    });
    const chosen = readAccessToken({ ...CLAIMS, stamporama_collections: ["a", "b-2"], stamporama_access: "read-write" });
    assert.deepEqual([chosen?.collections, chosen?.mayWrite], [["a", "b-2"], true]);
    assert.deepEqual(readAccessToken({ ...CLAIMS, stamporama_collections: [] })?.collections, []);
  });

  it("carry an address only when the provider says it is verified", () => {
    const about = { email: "Ann@Example.com", name: " Ann " };
    assert.deepEqual(
      [{ ...about, email_verified: true }, about, { ...about, email_verified: "true" }].map((more) => {
        const access = readAccessToken({ ...CLAIMS, ...more });
        return [access?.email, access?.name];
      }),
      [
        ["ann@example.com", "Ann"],
        [null, "Ann"],
        [null, "Ann"],
      ]
    );
  });

  it("are refused when one is missing or of another shape, or when it lives longer than an hour", () => {
    const wrong: Record<string, unknown>[] = [
      { sub: undefined },
      { sub: "" },
      { sub: 42 },
      { iat: undefined },
      { exp: undefined },
      { exp: 4_601 },
      { exp: 1_000 },
      { exp: Number.NaN },
      { stamporama_access: undefined },
      { stamporama_access: "read_write" },
      { stamporama_access: "admin" },
      { stamporama_collections: undefined },
      { stamporama_collections: "a" },
      { stamporama_collections: ["a", ""] },
      { stamporama_collections: ["a", 1] },
      { stamporama_collections: { a: true } },
      { stamporama_collections: Array.from({ length: 1001 }, (_, i) => `c-${i}`) },
    ];
    for (const claims of wrong) assert.equal(readAccessToken({ ...CLAIMS, ...claims }), null, JSON.stringify(claims).slice(0, 80));
  });
});

describe("whom a token has to be for", () => {
  it("is the address of what is called, and one more when the installation names it", () => {
    const publicUrl = "https://stamps.example";
    assert.deepEqual(acceptedAudiences({ publicUrl, apiAudience: null }, "mcp"), ["https://stamps.example/api/mcp"]);
    assert.deepEqual(acceptedAudiences({ publicUrl, apiAudience: "https://api.example" }, "api"), [
      "https://stamps.example/api/v1",
      "https://api.example",
    ]);
  });
});

describe("the collection a call to /api/v1 names", () => {
  const poland = { id: "id-1", slug: "poland", name: "Poland" };
  const world = { id: "id-2", slug: "world", name: "The world" };
  const both = { all: true, collections: [poland, world] };

  function refusal(...args: Parameters<typeof resolveHeaderCollection>): ApiError {
    try {
      resolveHeaderCollection(...args);
    } catch (error) {
      assert.ok(isApiError(error));
      return error;
    }
    return assert.fail("not refused");
  }

  it("may be left out when the token reaches one", () => {
    for (const nothing of [null, "", "  "]) assert.equal(resolveHeaderCollection(pinnedReach(poland), nothing), poland);
  });

  it("is given by its address or its id", () => {
    assert.equal(resolveHeaderCollection(both, "world"), world);
    assert.equal(resolveHeaderCollection(both, " id-1 "), poland);
    assert.equal(resolveHeaderCollection(pinnedReach(poland), "poland"), poland);
  });

  it("has to be given when it reaches several, and be one of them", () => {
    const missing = refusal(both, null);
    assert.equal(missing.status, 400);
    assert.match(missing.message, new RegExp(COLLECTION_HEADER));
    assert.deepEqual(missing.accepted, ["poland", "world"]);
    // Not a name either: two collections may share one.
    assert.deepEqual(refusal(both, "The world").accepted, ["poland", "world"]);
    assert.deepEqual(refusal(pinnedReach(poland), "world").accepted, ["poland"]);
  });
});
