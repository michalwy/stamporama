import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ViewBuildError, buildViewHtml, externalReferences } from "../../scripts/mcp-views/build";

// **The view build (#3237, ADR-0091).** A view is drawn in a sandboxed frame that may load nothing
// from outside, so the build has one job: everything in one file. The fixture view is built here by
// the function that builds the app's own views (`scripts/build-mcp-views.ts` calls the same one),
// and the result is read as a host would get it.

const FIXTURE_DIRECTORY = path.join(
  fileURLToPath(new URL("..", import.meta.url)),
  "fixtures",
  "mcp-views",
  "fixture"
);

/**
 * The addresses that appear as *text* inside the bundled view-side library, and what each is.
 *
 * None is loaded: `externalReferences` is the check for that, and it is asserted separately. These
 * are names and examples carried in the library's validation code. **They are listed so that a new
 * one is noticed** — a bump of `@modelcontextprotocol/ext-apps` or of what it bundles that adds an
 * address fails here, and somebody reads what it is before adding it (the dependency review reads
 * that library's changelog by hand anyway).
 */
const ADDRESSES_THAT_ARE_NAMES = [
  // JSON Schema dialect identifiers.
  /^https?:\/\/json-schema\.org\/draft[-/][\w-]+\/schema#?$/,
  // A pattern for checking an IPv6 host, and an example origin in an error message.
  /^http:\/\/\[\$\{\w+\}\]$/,
  /^https:\/\/\*\.example\.com$/,
];

describe("the built fixture view", () => {
  let html: string;

  before(async () => {
    html = await buildViewHtml(FIXTURE_DIRECTORY);
  });

  it("is one whole HTML document", () => {
    assert.match(html, /^<!doctype html>\s*<html lang="en">/i);
    assert.equal(html.match(/<html\b/gi)?.length, 1);
    assert.equal(html.match(/<\/html>/gi)?.length, 1);
    assert.match(html.trimEnd(), /<\/html>$/i);
    assert.match(html, /<meta charset="utf-8" \/>/);
  });

  it("carries its script and its styles inline, and nothing by address", () => {
    assert.deepEqual(externalReferences(html), []);

    // The entry tag is gone, and what took its place is the bundle: one module script, no `src`.
    assert.doesNotMatch(html, /src="\.\/main\.ts"/);
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    assert.equal(scripts.length, 1);
    assert.equal(scripts[0][1].trim(), 'type="module"');
    assert.ok(scripts[0][2].length > 10_000, "the view-side library is in the bundle");
    assert.doesNotMatch(scripts[0][2], /^\s*import\s/m, "nothing is left to import");

    // The shared base and the view's own rules, in that order, in one style element in the head.
    const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/gi)];
    assert.equal(styles.length, 1);
    assert.ok(html.indexOf("<style>") < html.indexOf("</head>"));
    const css = styles[0][1];
    assert.match(css, /--view-background:\s*var\(--color-background-primary/);
    assert.ok(css.indexOf("--view-background") < css.indexOf("#lines"), "the base comes before the view's rules");
    assert.match(css, /prefers-color-scheme:\s*dark/);
    assert.match(css, /\[data-theme=["']?dark["']?\]/);
  });

  it("names no address but the ones known to be names", () => {
    const addresses = [...new Set(html.match(/https?:\/\/[^\s"'`\\)<>]+/g) ?? [])];
    const unknown = addresses.filter((address) => !ADDRESSES_THAT_ARE_NAMES.some((known) => known.test(address)));
    assert.deepEqual(
      unknown,
      [],
      "an address this build has not seen before is in the bundle: find out what it is before listing it"
    );
  });

  it("builds the same bytes twice", async () => {
    // What lets the generated module be rewritten only when it changes (`scripts/build-mcp-views.ts`).
    assert.equal(await buildViewHtml(FIXTURE_DIRECTORY), html);
  });

  it("is a size a host reads in one answer", () => {
    // Not a budget anyone negotiated: a tripwire. The view-side library and its schema validation
    // are almost all of this, so a jump means the library changed what it bundles.
    assert.ok(html.length < 900_000, `the fixture view is ${html.length} characters`);
  });
});

describe("what counts as loading from outside", () => {
  const page = (head: string, body: string) =>
    `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

  it("passes a document that keeps everything to itself", () => {
    assert.deepEqual(
      externalReferences(
        page(
          "<style>body{background:url(data:image/png;base64,AAAA)} a{fill:url(#gradient)}</style>",
          '<img src="data:image/webp;base64,AAAA" alt=""><a href="#top">Top</a><script type="module">const address="https://example.test/not-loaded";console.log(address)</script>'
        )
      ),
      []
    );
  });

  it("finds each way a document reaches out", () => {
    const cases: [string, string, RegExp][] = [
      ['<script src="https://cdn.example.test/app.js"></script>', "", /script loaded by address/],
      ['<script type="module" src="./main.ts"></script>', "", /script loaded by address/],
      ['<link rel="stylesheet" href="https://cdn.example.test/app.css">', "", /element that loads/],
      ['<link rel="preconnect" href="https://fonts.example.test">', "", /element that loads/],
      ['<base href="https://example.test/">', "", /element that loads/],
      ['<meta http-equiv="refresh" content="0;url=https://example.test/">', "", /redirect/],
      ["<style>@import url(https://example.test/a.css);</style>", "", /@import/],
      ["<style>body{background:url(https://example.test/a.png)}</style>", "", /address in a style sheet/],
      ["<style>@font-face{font-family:x;src:url('//fonts.example.test/x.woff2')}</style>", "", /address in a style sheet/],
      ["", '<img src="https://example.test/a.png">', /address in the markup: src=/],
      ["", "<img src=/photos/1>", /address in the markup: src=/],
      ["", '<img srcset="https://example.test/a.png 2x">', /address in the markup: srcset=/],
      ["", '<a href="https://example.test/">Out</a>', /address in the markup: href=/],
      ["", '<form action="https://example.test/post"></form>', /address in the markup: action=/],
      ["", '<iframe srcdoc="<p>x</p>"></iframe>', /element that loads/],
      ["", '<object data="movie.swf"></object>', /element that loads/],
      ["", '<div style="background:url(https://example.test/a.png)"></div>', /address in a style sheet/],
      ["", '<script type="module">import{a}from"https://esm.example.test/a.js";a()</script>', /module imported by address/],
      ["", '<script type="module">import"./side-effect.js";</script>', /module imported by address/],
      ["", '<script type="module">const m=await import(address);m.run()</script>', /imported while running/],
    ];
    for (const [head, body, expected] of cases) {
      const found = externalReferences(page(head, body));
      assert.ok(found.some((entry) => expected.test(entry)), `${head}${body} → ${JSON.stringify(found)}`);
    }
  });
});

describe("a view that cannot be built", () => {
  let scratch: string;

  before(async () => {
    scratch = await mkdtemp(path.join(tmpdir(), "stamporama-view-build-"));
  });

  after(async () => {
    await rm(scratch, { recursive: true, force: true });
  });

  async function view(name: string, files: Record<string, string>): Promise<string> {
    const directory = path.join(scratch, name);
    await mkdir(directory, { recursive: true });
    for (const [file, text] of Object.entries(files)) await writeFile(path.join(directory, file), text, "utf8");
    return directory;
  }

  const shell = (body: string) => `<!doctype html><html><head><title>x</title></head><body>${body}</body></html>`;
  const ENTRY = '<script type="module" src="./main.ts"></script>';

  it("builds the smallest view there is", async () => {
    const directory = await view("smallest", {
      "index.html": shell(`<p id="out"></p>${ENTRY}`),
      "main.ts": 'import "./style.css";\ndocument.querySelector("#out")!.textContent = "$& stays as written";\n',
      "style.css": "p { color: var(--view-text); }\n",
    });
    const html = await buildViewHtml(directory);
    assert.match(html, /<style>p\{color:var\(--view-text\)\}\s*<\/style><\/head>/);
    // A bundle is full of `$&` and `$1`; written into the document with a replacement *string* they
    // would be expanded into the tag they replace.
    assert.match(html, /"\$& stays as written"/);
    assert.deepEqual(externalReferences(html), []);
  });

  it("refuses with a sentence that says what is wrong", async () => {
    const failing = async (name: string, files: Record<string, string>, expected: RegExp) => {
      const directory = await view(name, files);
      await assert.rejects(
        () => buildViewHtml(directory),
        (error: unknown) => {
          assert.ok(error instanceof ViewBuildError, String(error));
          assert.match(error.message, expected);
          return true;
        }
      );
    };

    await failing("no-document", { "main.ts": "export {};" }, /needs an index\.html/);
    await failing("no-doctype", { "index.html": `<html><head></head><body>${ENTRY}</body></html>`, "main.ts": "" }, /must start with <!doctype html>/);
    await failing("no-entry", { "index.html": shell("<p>static</p>") }, /exactly once.*found 0/);
    await failing("two-entries", { "index.html": shell(ENTRY + ENTRY), "main.ts": "" }, /exactly once.*found 2/);
    await failing(
      "no-head",
      { "index.html": `<!doctype html><html><body>${ENTRY}</body></html>`, "main.ts": "" },
      /needs a <head>/
    );
    await failing(
      "missing-import",
      { "index.html": shell(ENTRY), "main.ts": 'import { gone } from "./gone";\ngone();\n' },
      /does not bundle: .*gone/
    );
    await failing(
      "bare-import",
      { "index.html": shell(ENTRY), "main.ts": 'import { nothing } from "a-package-nobody-installed";\nnothing();\n' },
      /does not bundle/
    );
    await failing(
      "cdn-script",
      {
        "index.html": shell(`<script src="https://cdn.example.test/lib.js"></script>${ENTRY}`),
        "main.ts": "document.title = 'x';\n",
      },
      /not self-contained: a script loaded by address/
    );
    await failing(
      "remote-font",
      {
        "index.html": shell(ENTRY),
        "main.ts": 'import "./style.css";\n',
        "style.css": '@import url("https://fonts.example.test/css");\n',
      },
      /does not bundle|not self-contained/
    );
    await failing(
      "remote-picture",
      {
        "index.html": shell(`<img src="https://example.test/logo.png" alt="">${ENTRY}`),
        "main.ts": "document.title = 'x';\n",
      },
      /not self-contained: an address in the markup/
    );
  });
});
