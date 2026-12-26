import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { setReporter } from "../../src/lib/platform/error-reporter";
import { LoggableError } from "../../src/lib/platform/error-text";
import { logError } from "../../src/lib/platform/server-log";
import { createReporter, startTelemetry } from "../../src/lib/platform/telemetry";
import { telemetrySetting } from "../../src/lib/platform/telemetry-setting";

// An installation reports its errors only where its administrator says so, and nothing that somebody typed is in a
// report (#3674; ADR-0102). A made-up name and address stand for it.

const TYPED = "Anna Nowak, anna.nowak@example.test";
const SETTINGS = {
  STAMPORAMA_TELEMETRY: "errors",
  STAMPORAMA_TELEMETRY_URL: "https://errors.example.test/",
  STAMPORAMA_TELEMETRY_TOKEN: "a-token",
  STAMPORAMA_TELEMETRY_UNIT: "home",
};
const CONFIG = { url: "https://errors.example.test", token: "a-token", unit: "home" };

type Sent = { url: string; body: { api_key: string; batch: { event: string; distinct_id: string; properties: Record<string, unknown> }[] }; text: string };

/** A reporter whose reports are kept here instead of sent. */
function collected(answer: () => Response | Promise<Response> = () => new Response("{}")) {
  const sent: Sent[] = [];
  let time = Date.parse("2026-12-26T10:00:00Z");
  const reporter = createReporter(CONFIG, {
    service: "app",
    release: "1.2.3",
    now: () => time,
    fetch: async (url, init) => {
      const text = String(init?.body);
      sent.push({ url: String(url), body: JSON.parse(text), text });
      return answer();
    },
  });
  return { reporter, sent, pass: (ms: number) => (time += ms) };
}

type Exception = { type: string; value: string; stacktrace?: { frames: { filename: string }[] } };
const exceptions = ({ body }: Sent) => body.batch[0].properties.$exception_list as Exception[];

/** What the log says meanwhile. */
async function logged(run: () => unknown): Promise<string[]> {
  const lines: string[] = [];
  const own = { log: console.log, warn: console.warn, error: console.error };
  console.log = console.warn = console.error = (line: unknown) => void lines.push(String(line));
  try {
    await run();
  } finally {
    Object.assign(console, own);
  }
  return lines;
}

afterEach(() => setReporter(null));

describe("the settings of the error reports", () => {
  it("are off when unset, and off when told so", () => {
    assert.deepEqual(telemetrySetting({}), { config: null, problem: null });
    assert.deepEqual(telemetrySetting({ ...SETTINGS, STAMPORAMA_TELEMETRY: undefined }), { config: null, problem: null });
    assert.deepEqual(telemetrySetting({ ...SETTINGS, STAMPORAMA_TELEMETRY: "off" }), { config: null, problem: null });
  });

  it("are read when all are there", () => {
    assert.deepEqual(telemetrySetting(SETTINGS), { config: CONFIG, problem: null });
  });

  it("report nothing when one is missing or wrong, and name it without its value", () => {
    const wrong: [string, Record<string, string>][] = [
      ["STAMPORAMA_TELEMETRY_URL", { STAMPORAMA_TELEMETRY_URL: "" }],
      ["STAMPORAMA_TELEMETRY_URL", { STAMPORAMA_TELEMETRY_URL: "http://errors.example.test" }],
      ["STAMPORAMA_TELEMETRY_URL", { STAMPORAMA_TELEMETRY_URL: "errors.example.test" }],
      ["STAMPORAMA_TELEMETRY_TOKEN", { STAMPORAMA_TELEMETRY_TOKEN: " " }],
      ["STAMPORAMA_TELEMETRY_UNIT", { STAMPORAMA_TELEMETRY_UNIT: "" }],
      ["STAMPORAMA_TELEMETRY_UNIT", { STAMPORAMA_TELEMETRY_UNIT: TYPED }],
      ["STAMPORAMA_TELEMETRY", { STAMPORAMA_TELEMETRY: "yes" }],
    ];
    for (const [name, change] of wrong) {
      const { config, problem } = telemetrySetting({ ...SETTINGS, ...change });
      assert.equal(config, null, name);
      assert.ok(problem?.includes(name), name);
      assert.doesNotMatch(problem ?? "", /example|a-token|nowak/i);
    }
  });
});

describe("a process that starts", () => {
  const before = { ...process.env };
  const ownFetch = globalThis.fetch;
  afterEach(() => {
    process.env = { ...before };
    globalThis.fetch = ownFetch;
  });

  for (const [what, env, says] of [
    ["with no settings", {}, 0],
    ["with half of them", { STAMPORAMA_TELEMETRY: "errors", STAMPORAMA_TELEMETRY_TOKEN: "a-token" }, 1],
    ["with an address and not switched on", { ...SETTINGS, STAMPORAMA_TELEMETRY: "" }, 0],
  ] as const) {
    it(`${what} runs on and sends nothing`, async () => {
      Object.assign(process.env, env);
      let calls = 0;
      globalThis.fetch = async () => (calls++, new Response("{}"));
      const lines = await logged(() => startTelemetry("app"));
      assert.equal(lines.length, says);
      await logged(() => logError("[x] failed", new Error("x")));
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(calls, 0);
    });
  }

  it("with all of them sends an error of the log to that address, and nowhere else", async () => {
    Object.assign(process.env, SETTINGS);
    const urls: string[] = [];
    globalThis.fetch = async (url) => (urls.push(String(url)), new Response("{}"));
    await logged(() => {
      startTelemetry("worker");
      logError("[x] failed", new Error("x"));
    });
    assert.deepEqual(urls, ["https://errors.example.test/batch/"]);
  });
});

describe("a report of an error", () => {
  it("holds the error, its place and which installation it is, and asks for no profile", async () => {
    const { reporter, sent } = collected();
    reporter.error(Object.assign(new TypeError("Collection not found or access denied."), { code: "E1" }), { during: "render", route: "/c/[collectionSlug]" });
    assert.equal(sent.length, 1);
    const [{ event, distinct_id, properties }] = sent[0].body.batch;
    assert.equal(event, "$exception");
    assert.equal(distinct_id, "home-app");
    const { $exception_list, ...rest } = properties;
    assert.deepEqual(rest, {
      $exception_level: "error",
      during: "render",
      route: "/c/[collectionSlug]",
      code: "E1",
      unit: "home",
      service: "app",
      release: "1.2.3",
      $process_person_profile: false,
      $geoip_disable: true,
      $ip: null,
    });
    const [exception] = $exception_list as Exception[];
    assert.equal(exception.type, "TypeError");
    assert.equal(exception.value, "Collection not found or access denied.");
    // The provider reads a stack from the outermost call, so the place of the error comes last.
    assert.match(exception.stacktrace?.frames.at(-1)?.filename ?? "", /^tests\/unit\/telemetry\.test\.ts$/);
  });

  it("never holds what somebody typed", async () => {
    const { reporter, sent, pass } = collected();
    const forgedCall = new Error("x");
    forgedCall.message = `x\n    at f (src/${TYPED}.ts:1:1)`;
    forgedCall.stack = `Error: ${forgedCall.message}\n    at g (src/lib/real.ts:2:2)`;
    const changed = new Error(TYPED);
    changed.message = "another";
    const errors: unknown[] = [
      new Error(TYPED),
      new Error(`A contact named "${TYPED}" already exists in this collection.`),
      Object.assign(new Error("x"), { name: TYPED }),
      Object.assign(new Error("x"), { code: TYPED }),
      Object.assign(new Error("x"), { detail: TYPED, table: TYPED, constraint: TYPED, severity: "ERROR", meta: { modelName: TYPED } }),
      new Error("x", { cause: new Error(TYPED) }),
      new Error("x", { cause: TYPED }),
      TYPED,
      { message: TYPED },
      forgedCall,
      changed,
    ];
    for (const error of errors) {
      reporter.error(error, { during: "x" });
      pass(60_000);
    }
    assert.equal(sent.length, errors.length);
    for (const { text } of sent) assert.doesNotMatch(text, /nowak|example\.test/i);
    assert.equal(exceptions(sent[1])[0].value, 'A contact named "…" already exists in this collection.');
    assert.equal(exceptions(sent[2])[0].type, "other");
  });

  it("leaves out the values of the settings that a line of the log may name", () => {
    const { reporter, sent } = collected();
    reporter.error(new LoggableError(`The bucket ${TYPED} cannot be read.`), { during: "x" });
    assert.doesNotMatch(sent[0].text, /nowak/i);
  });

  it("has a type and a code of 60 characters at most", () => {
    const { reporter, sent } = collected();
    reporter.error(Object.assign(new Error("x"), { name: "a".repeat(61), code: "b".repeat(60) }), { during: "x" });
    assert.equal(exceptions(sent[0])[0].type, "other");
    assert.equal(sent[0].body.batch[0].properties.code, "b".repeat(60));
  });

  it("takes of a line of the log only its tag", async () => {
    const { reporter, sent } = collected();
    setReporter(reporter);
    await logged(() => {
      logError("[offer-photos] copy cm1234567890 failed", new Error("x"));
      logError(`${TYPED} failed`, new TypeError("y"));
      logError("[x] failed and there is no error to tell");
    });
    assert.deepEqual(sent.map(({ body }) => body.batch[0].properties.during), ["offer-photos", "app"]);
    for (const { text } of sent) assert.doesNotMatch(text, /cm1234567890|nowak/i);
  });
});

describe("sending", () => {
  const fail = (code: string) => Object.assign(new Error("x"), { code, stack: undefined });

  it("tells one error once, and the same again only after a minute", () => {
    const { reporter, sent, pass } = collected();
    const error = new Error("x");
    reporter.error(error, { during: "a" });
    reporter.error(error, { during: "b" });
    assert.equal(sent.length, 1, "logged and thrown on");
    reporter.error(fail("E"), { during: "a" });
    reporter.error(fail("E"), { during: "a" });
    assert.equal(sent.length, 2);
    pass(60_000);
    reporter.error(fail("E"), { during: "a" });
    assert.equal(sent.length, 3);
  });

  it("stops at a number an hour, and a browser cannot use up the server's", () => {
    const { reporter, sent, pass } = collected();
    for (let i = 0; i < 100; i++) reporter.browserError({ type: `T${i}`, code: null, message: null, places: [] }, { during: "browser" });
    assert.equal(sent.length, 30);
    assert.equal(sent[0].body.batch[0].properties.service, "browser");
    for (let i = 0; i < 100; i++) reporter.error(fail(`E${i}`), { during: "a" });
    assert.equal(sent.length, 90);
    pass(3_600_000);
    reporter.error(fail("E0"), { during: "a" });
    assert.equal(sent.length, 91);
  });

  it("breaks nothing when the reports are not taken, and says so once, without the address", async () => {
    for (const answer of [() => new Response(null, { status: 503 }), () => Promise.reject(new Error("connect errors.example.test"))]) {
      const { reporter, sent } = collected(answer);
      const lines = await logged(async () => {
        for (let i = 0; i < 3; i++) reporter.error(fail(`E${i}`), { during: "a" });
        await reporter.sent(1000);
      });
      assert.equal(sent.length, 3);
      assert.equal(lines.length, 1);
      assert.doesNotMatch(lines[0], /example/);
    }
  });

  it("does not keep a process that ends waiting for long", async () => {
    const { reporter } = collected(() => new Promise(() => {}));
    reporter.error(new Error("x"), { during: "a" });
    const began = Date.now();
    await reporter.sent(20);
    assert.ok(Date.now() - began < 1000);
  });
});

describe("this repository", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));

  it("holds the address of no provider", () => {
    const files = ["src", "scripts", "extension", "mcp-views"]
      .flatMap((folder) =>
        readdirSync(path.join(root, folder), { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => path.relative(path.join(root, folder), path.join(entry.parentPath, entry.name)))
          .filter((file) => /\.(tsx?|mjs|js|json|html|sh)$/.test(file) && !file.includes("node_modules") && !file.startsWith("generated"))
          .map((file) => path.join(folder, file)),
      )
      .concat([".env.example", ".env.prod.example", "docker-compose.yml", "docker-compose.prod.yml", "Dockerfile", "next.config.mjs", "README.md"]);
    for (const file of files) {
      const text = readFileSync(path.join(root, file), "utf8");
      assert.doesNotMatch(text, /posthog\.com|sentry\.io|\bphc_\w/i, file);
      // A setting with a value beside it would be a default.
      assert.doesNotMatch(text, /^\s*STAMPORAMA_TELEMETRY\w*[=:]\s*(?!\$\{STAMPORAMA_TELEMETRY\w*:-\}$)\S/m, file);
    }
  });
});
