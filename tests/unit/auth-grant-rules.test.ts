import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { GRANT_COOKIE, GRANT_REFUSALS, GRANT_REFUSAL_REASONS, grantCookie, readGrant } from "@/lib/auth-grant-rules";
import { proxy } from "@/proxy";

// The shape of a grant to create a collection, and the cookie it waits in (#3480, ADR-0096 decision 6).

const CLAIMS = {
  sub: "42",
  jti: "a-grant",
  iat: 1_000,
  exp: 1_600,
  stamporama_collection_slug: "polish-stamps-2",
};

describe("a grant's claims", () => {
  it("say for whom it is, at which address, and until when", () => {
    assert.deepEqual(readGrant(CLAIMS), {
      jti: "a-grant",
      subject: "42",
      slug: "polish-stamps-2",
      name: null,
      endsAt: new Date(1_600_000),
    });
    assert.equal(readGrant({ ...CLAIMS, stamporama_collection_name: " Łódź " })?.name, "Łódź");
  });

  it("are refused when one is missing, of another shape, or for longer than ten minutes", () => {
    const wrong: Record<string, unknown>[] = [
      { sub: undefined },
      { sub: "" },
      { sub: 42 },
      { jti: undefined },
      { jti: "" },
      { jti: "with space" },
      { jti: "nul\u0000" },
      { jti: "x".repeat(256) },
      { iat: undefined },
      { exp: undefined },
      { exp: "1600" },
      { exp: 1_601 },
      { exp: 1_000 },
      { exp: Number.NaN },
      { stamporama_collection_slug: undefined },
      { stamporama_collection_slug: "" },
      { stamporama_collection_slug: "Polish" },
      { stamporama_collection_slug: "-polish" },
      { stamporama_collection_slug: "polish-" },
      { stamporama_collection_slug: "polish--stamps" },
      { stamporama_collection_slug: "../polish" },
      { stamporama_collection_slug: "łódź" },
      { stamporama_collection_slug: "x".repeat(64) },
      { stamporama_collection_name: "" },
      { stamporama_collection_name: " " },
      { stamporama_collection_name: 7 },
      { stamporama_collection_name: null },
      { stamporama_collection_name: "x".repeat(101) },
    ];
    for (const claims of wrong) assert.equal(readGrant({ ...CLAIMS, ...claims }), null, JSON.stringify(claims));
    assert.ok(readGrant({ ...CLAIMS, stamporama_collection_slug: "x".repeat(63), jti: "x".repeat(255) }));
  });

  it("have words for every refusal", () => {
    for (const reason of GRANT_REFUSAL_REASONS) assert.match(GRANT_REFUSALS[reason], /\.$/);
  });
});

describe("the cookie a grant waits in", () => {
  it("cannot be read by scripts, comes back from the provider, and is kept off plain http where there is https", () => {
    const { httpOnly, sameSite, secure, path } = grantCookie("a.b.c", "https://stamps.example.com");
    assert.deepEqual([httpOnly, sameSite, secure, path], [true, "lax", true, "/"]);
    assert.equal(grantCookie("a.b.c", "http://localhost:3000").secure, false);
  });

  it("holds what could be a grant, and otherwise that it was none", () => {
    assert.equal(grantCookie("ab-c.d_e.f1", "https://x.example").value, "ab-c.d_e.f1");
    for (const none of ["", "a.b", "a.b.c.d", "a.b.c; Domain=x", `${"x".repeat(4000)}.b.c`]) {
      assert.equal(grantCookie(none, "https://x.example").value, "not-valid", none.slice(0, 20));
    }
  });

  it("is not made by an installation that keeps its own accounts", () => {
    const response = proxy(new NextRequest("https://stamps.example.com/collections/new?grant=a.b.c"));
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.cookies.get(GRANT_COOKIE), undefined);
  });
});
