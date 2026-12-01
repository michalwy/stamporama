import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  CLIENT_IP_HEADER_SETTING,
  clientAddress,
  configuredClientIpHeader,
  rateLimit,
  resetRateLimits,
} from "../../src/lib/rate-limit";

// The fixed-window limiter behind the one surface reachable without a session (#640).

describe("rateLimit", () => {
  beforeEach(resetRateLimits);

  it("allows up to the limit and refuses the one after it", () => {
    for (let i = 0; i < 3; i++) {
      assert.equal(rateLimit("k", 3, 1000, 0).ok, true, `hit ${i + 1} should pass`);
    }
    assert.equal(rateLimit("k", 3, 1000, 0).ok, false);
  });

  it("reports how long the caller must wait, in whole seconds and never zero", () => {
    for (let i = 0; i < 3; i++) rateLimit("k", 3, 5000, 0);
    assert.equal(rateLimit("k", 3, 5000, 4900).retryAfter, 1);
    assert.equal(rateLimit("k", 3, 5000, 0).retryAfter, 5);
  });

  it("starts a fresh window once the old one has ended", () => {
    for (let i = 0; i < 3; i++) rateLimit("k", 3, 1000, 0);
    assert.equal(rateLimit("k", 3, 1000, 500).ok, false);
    assert.equal(rateLimit("k", 3, 1000, 1000).ok, true);
  });

  it("counts each key on its own — one partner reloading must not lock out another", () => {
    for (let i = 0; i < 3; i++) rateLimit("a", 3, 1000, 0);
    assert.equal(rateLimit("a", 3, 1000, 0).ok, false);
    assert.equal(rateLimit("b", 3, 1000, 0).ok, true);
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
