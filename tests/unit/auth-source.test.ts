import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { IdentitySourceError, discoveryAddress, externalAccountKey, readIdentitySource } from "@/lib/auth-source";
import { register } from "@/instrumentation";

// Where an installation's accounts come from (#3479, ADR-0096 decision 1): local unless the settings
// say otherwise in full, and a wrong setting is named and stops the process.

const EXTERNAL = {
  BETTER_AUTH_URL: "https://stamps.example.com/",
  STAMPORAMA_IDENTITY_SOURCE: "external",
  STAMPORAMA_OIDC_ISSUER: "https://id.example.com",
  STAMPORAMA_OIDC_CLIENT_ID: "stamps",
  STAMPORAMA_OIDC_CLIENT_SECRET: "a-secret-nobody-prints",
  STAMPORAMA_OIDC_ACCOUNT_URL: "https://account.example.com/me",
};

describe("where accounts come from", () => {
  it("is the app itself when nothing says otherwise, whatever else is set", () => {
    for (const env of [{}, { ...EXTERNAL, STAMPORAMA_IDENTITY_SOURCE: undefined }, { ...EXTERNAL, STAMPORAMA_IDENTITY_SOURCE: "" }, { ...EXTERNAL, STAMPORAMA_IDENTITY_SOURCE: "local" }]) {
      assert.equal(readIdentitySource(env), null);
    }
  });

  it("is the provider the settings describe", () => {
    assert.deepEqual(readIdentitySource(EXTERNAL), {
      issuer: "https://id.example.com",
      clientId: "stamps",
      clientSecret: "a-secret-nobody-prints",
      accountUrl: "https://account.example.com/me",
      newCollectionUrl: null,
      collectionsUrl: null,
      apiAudience: null,
      publicUrl: "https://stamps.example.com",
    });
    const more = readIdentitySource({
      ...EXTERNAL,
      STAMPORAMA_OIDC_NEW_COLLECTION_URL: "https://account.example.com/new",
      STAMPORAMA_OIDC_COLLECTIONS_URL: "https://account.example.com/collections",
      STAMPORAMA_OIDC_API_AUDIENCE: "https://api.example.com",
    });
    assert.equal(more?.newCollectionUrl, "https://account.example.com/new");
    assert.equal(more?.collectionsUrl, "https://account.example.com/collections");
    assert.equal(more?.apiAudience, "https://api.example.com");
  });

  it("keeps the issuer exactly as it is written, because its tokens are compared with it", () => {
    for (const issuer of ["https://id.example.com/", "https://id.example.com/realms/one", "http://localhost:4000", "http://127.0.0.1:4000", "http://[::1]:4000"]) {
      assert.equal(readIdentitySource({ ...EXTERNAL, STAMPORAMA_OIDC_ISSUER: issuer })?.issuer, issuer);
    }
    assert.equal(discoveryAddress("https://id.example.com/"), "https://id.example.com/.well-known/openid-configuration");
    assert.equal(discoveryAddress("https://id.example.com/one"), "https://id.example.com/one/.well-known/openid-configuration");
  });

  const WRONG: readonly [string, string | undefined][] = [
    ["STAMPORAMA_IDENTITY_SOURCE", "External"],
    ["STAMPORAMA_IDENTITY_SOURCE", "oidc"],
    ["STAMPORAMA_OIDC_ISSUER", undefined],
    ["STAMPORAMA_OIDC_ISSUER", "id.example.com"],
    ["STAMPORAMA_OIDC_ISSUER", "http://id.example.com"],
    ["STAMPORAMA_OIDC_ISSUER", "http://127.0.0.1.example.com"],
    ["STAMPORAMA_OIDC_ISSUER", "https://id.example.com?tenant=1"],
    ["STAMPORAMA_OIDC_CLIENT_ID", " "],
    ["STAMPORAMA_OIDC_CLIENT_SECRET", undefined],
    ["STAMPORAMA_OIDC_ACCOUNT_URL", undefined],
    ["STAMPORAMA_OIDC_ACCOUNT_URL", "javascript:alert(1)"],
    ["STAMPORAMA_OIDC_NEW_COLLECTION_URL", "account.example.com/new"],
    ["STAMPORAMA_OIDC_COLLECTIONS_URL", "/collections"],
    ["BETTER_AUTH_URL", undefined],
    ["BETTER_AUTH_URL", "stamps.example.com"],
  ];

  it("names the setting that is wrong, and prints no secret", () => {
    for (const [name, value] of WRONG) {
      assert.throws(
        () => readIdentitySource({ ...EXTERNAL, [name]: value }),
        (error) => error instanceof IdentitySourceError && error.message.startsWith(name) && !error.message.includes("a-secret"),
        `${name}=${value}`
      );
    }
  });

  it("stops the process at a wrong one before anything else is loaded, and never falls back", async (t) => {
    const saved = { ...process.env };
    t.after(() => {
      process.env = saved;
    });
    process.env = { ...saved, ...EXTERNAL, NEXT_RUNTIME: "nodejs", STAMPORAMA_OIDC_CLIENT_SECRET: "" };
    const said = t.mock.method(console, "error", () => {});
    t.mock.method(process, "exit", (code: number) => {
      throw new Error(`exit ${code}`);
    });
    await assert.rejects(register(), /^Error: exit 1$/);
    assert.deepEqual(said.mock.calls.map((call) => call.arguments), [
      ['[auth] Stamporama cannot start: IdentitySourceError: STAMPORAMA_OIDC_CLIENT_SECRET has to be set when STAMPORAMA_IDENTITY_SOURCE is "external".'],
    ]);
  });
});

describe("the key of a person", () => {
  it("is theirs within one issuer only", () => {
    assert.equal(externalAccountKey("https://id.example.com", "42"), "https://id.example.com 42");
    assert.notEqual(externalAccountKey("https://id.example.com", "42"), externalAccountKey("https://other.example.com", "42"));
  });
});
