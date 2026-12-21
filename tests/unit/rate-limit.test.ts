import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CLIENT_IP_HEADER_SETTING,
  clientAddress,
  configuredClientIpHeader,
  rateLimitDigest,
  rateLimitVerdict,
} from "../../src/lib/rate-limit";

// The rules of the fixed-window limiter behind the surfaces reachable without a session (#640). The
// counting is in the database since #3449: `tests/integration/rate-limit.test.ts`.

describe("rateLimitVerdict", () => {
  it("allows up to the limit and refuses the one after it", () => {
    for (let count = 1; count <= 3; count++) {
      assert.deepEqual(rateLimitVerdict(count, 3, 1000), { ok: true, retryAfter: 0 }, `hit ${count} should pass`);
    }
    assert.equal(rateLimitVerdict(4, 3, 1000).ok, false);
  });

  it("reports how long the caller must wait, in whole seconds and never zero", () => {
    assert.equal(rateLimitVerdict(4, 3, 100).retryAfter, 1);
    assert.equal(rateLimitVerdict(4, 3, 0).retryAfter, 1);
    assert.equal(rateLimitVerdict(4, 3, 4001).retryAfter, 5);
    assert.equal(rateLimitVerdict(4, 3, 5000).retryAfter, 5);
  });
});

// A key names the client's address, and only its digest is stored (#3449).

describe("rateLimitDigest", () => {
  it("is the same for the same key and secret, so several copies of the app count together", () => {
    assert.equal(rateLimitDigest("mcp:198.51.100.9", "s"), rateLimitDigest("mcp:198.51.100.9", "s"));
  });

  it("tells keys apart, and says nothing of what they were", () => {
    const digest = rateLimitDigest("mcp:198.51.100.9", "s");
    assert.match(digest, /^[0-9a-f]{64}$/);
    assert.notEqual(digest, rateLimitDigest("mcp:198.51.100.8", "s"));
    assert.notEqual(digest, rateLimitDigest("mcp:198.51.100.9", "another"));
  });
});

// The address the limiters key on (#2747): one header chosen per instance, its last entry — never
// what the client put in front of it.

describe("clientAddress", () => {
  const headers = (init: Record<string, string>) => new Headers(init);

  describe("with no header configured", () => {
    it("takes the last x-forwarded-for entry, the one the nearest proxy appended", () => {
      assert.equal(clientAddress(headers({ "x-forwarded-for": "198.51.100.9" }), null), "198.51.100.9");
      assert.equal(
        clientAddress(headers({ "x-forwarded-for": "1.2.3.4, 10.0.0.1 , 198.51.100.9" }), null),
        "198.51.100.9"
      );
    });

    it("ignores an address the client put in front of the list", () => {
      const a = clientAddress(headers({ "x-forwarded-for": "1.1.1.1, 198.51.100.9" }), null);
      const b = clientAddress(headers({ "x-forwarded-for": "2.2.2.2, 198.51.100.9" }), null);
      assert.equal(a, b);
    });

    it("reads no other header, and shares one bucket when there is none", () => {
      assert.equal(clientAddress(headers({ "x-real-ip": "1.2.3.4" }), null), "unknown");
      assert.equal(clientAddress(headers({ "x-forwarded-for": " , " }), null), "unknown");
    });
  });

  describe("with a header configured", () => {
    it("takes the address from that header", () => {
      const h = headers({ "x-real-ip": "198.51.100.9", "x-forwarded-for": "1.2.3.4" });
      assert.equal(clientAddress(h, "x-real-ip"), "198.51.100.9");
    });

    it("ignores a client-supplied x-forwarded-for entirely", () => {
      const a = clientAddress(headers({ "x-real-ip": "198.51.100.9", "x-forwarded-for": "1.1.1.1" }), "x-real-ip");
      const b = clientAddress(headers({ "x-real-ip": "198.51.100.9", "x-forwarded-for": "2.2.2.2" }), "x-real-ip");
      assert.equal(a, "198.51.100.9");
      assert.equal(b, "198.51.100.9");
    });

    it("falls back to one shared bucket when the proxy did not set it", () => {
      assert.equal(clientAddress(headers({ "x-forwarded-for": "1.2.3.4" }), "x-real-ip"), "unknown");
    });
  });

  describe("reading the setting", () => {
    it("is off when unset, empty or not a header name", () => {
      assert.equal(configuredClientIpHeader({}), null);
      assert.equal(configuredClientIpHeader({ [CLIENT_IP_HEADER_SETTING]: " " }), null);
      assert.equal(configuredClientIpHeader({ [CLIENT_IP_HEADER_SETTING]: "x real ip" }), null);
    });

    it("names a header, in lower case", () => {
      assert.equal(configuredClientIpHeader({ [CLIENT_IP_HEADER_SETTING]: " X-Real-IP " }), "x-real-ip");
    });

    it("is what clientAddress reads by default", () => {
      const before = process.env[CLIENT_IP_HEADER_SETTING];
      try {
        process.env[CLIENT_IP_HEADER_SETTING] = "x-client-ip";
        assert.equal(clientAddress(headers({ "x-client-ip": "198.51.100.9", "x-forwarded-for": "1.2.3.4" })), "198.51.100.9");
        delete process.env[CLIENT_IP_HEADER_SETTING];
        assert.equal(clientAddress(headers({ "x-client-ip": "198.51.100.9", "x-forwarded-for": "1.2.3.4" })), "1.2.3.4");
      } finally {
        if (before === undefined) delete process.env[CLIENT_IP_HEADER_SETTING];
        else process.env[CLIENT_IP_HEADER_SETTING] = before;
      }
    });
  });
});
