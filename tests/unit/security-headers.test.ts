import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

// The headers every response carries (#2745), read from `next.config.mjs` itself, so a later edit
// that narrows the route or drops a header fails here. Loaded by URL because the config is plain
// JavaScript the type checker does not follow.

interface HeaderRule {
  source: string;
  headers: { key: string; value: string }[];
}

async function headerRules(): Promise<HeaderRule[]> {
  const url = pathToFileURL(path.resolve(process.cwd(), "next.config.mjs")).href;
  const config = (await import(url)) as {
    default: (phase: string) => { headers: () => Promise<HeaderRule[]> };
  };
  return config.default(PHASE_PRODUCTION_BUILD).headers();
}

describe("security headers (#2745)", () => {
  it("apply to every route", async () => {
    const rules = await headerRules();
    assert.equal(rules.length, 1);
    assert.equal(rules[0].source, "/:path*");
  });

  it("refuse framing, pin HTTPS, forbid sniffing and keep paths out of other sites' referrers", async () => {
    const [rule] = await headerRules();
    const headers = Object.fromEntries(rule.headers.map((h) => [h.key, h.value]));
    assert.deepEqual(headers, {
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "Strict-Transport-Security": "max-age=31536000",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    });
  });
});
