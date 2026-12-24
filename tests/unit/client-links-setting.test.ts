import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClientLinksProvider, useClientLink } from "../../src/app/c/[collectionSlug]/shared/client-links";
import { clientLinksOrigin, clientLinksProblem } from "../../src/lib/client-links-setting";

// The address of the links sent to clients (#3632): the installation's own setting, unset by default.

const links = (value: string) => ({ STAMPORAMA_CLIENT_LINKS_URL: value });

describe("the address for client links", () => {
  it("is the address the collector has open while nothing is set", () => {
    for (const env of [{}, links(""), links("  ")]) {
      assert.equal(clientLinksOrigin(env), null);
      assert.equal(clientLinksProblem(env), null);
    }
  });

  it("is the one that is set, however it was written", () => {
    for (const value of ["https://links.example.com", " https://links.example.com/ ", "https://LINKS.example.com:443"]) {
      assert.equal(clientLinksOrigin(links(value)), "https://links.example.com", value);
      assert.equal(clientLinksProblem(links(value)), null, value);
    }
    assert.equal(clientLinksOrigin(links("http://localhost:8080")), "http://localhost:8080");
  });

  it("is not a value that is no plain address, which is said in the log without repeating it", () => {
    for (const value of [
      "links.example.com",
      "ftp://links.example.com",
      "javascript:alert(1)",
      "https://links.example.com/shared",
      "https://links.example.com/?a=1",
      "https://links.example.com/#a",
      "https://someone:hunter2@links.example.com",
    ]) {
      assert.equal(clientLinksOrigin(links(value)), null, value);
      const said = clientLinksProblem(links(value));
      assert.match(said ?? "", /^STAMPORAMA_CLIENT_LINKS_URL is not used/, value);
      assert.doesNotMatch(said ?? "", /hunter2|shared|alert/, value);
    }
  });
});

describe("a client's link in a dialog", () => {
  function Shown({ path }: { path: string }) {
    return useClientLink()(path);
  }
  const draw = (origin: string | null) =>
    renderToStaticMarkup(createElement(ClientLinksProvider, { origin } as Parameters<typeof ClientLinksProvider>[0], createElement(Shown, { path: "/s/token" })));

  it("starts with the installation's address for client links", () => {
    assert.equal(draw("https://links.example.com"), "https://links.example.com/s/token");
  });

  it("starts with the address the collector has open where there is none", () => {
    const had = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", { value: { location: { origin: "https://app.example.com" } }, configurable: true });
    try {
      assert.equal(draw(null), "https://app.example.com/s/token");
    } finally {
      if (had) Object.defineProperty(globalThis, "window", had);
      else delete (globalThis as { window?: unknown }).window;
    }
  });
});

it("a report from a client's page names the page in a header, for whatever is in front of the app", () => {
  const dialog = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src/app/feedback/feedback-dialog.tsx");
  assert.match(readFileSync(dialog, "utf8"), /\{ \[FEEDBACK_SHARED_PAGE_HEADER\]: window\.location\.pathname \}/);
});

describe("the screens that hand out a client's link", () => {
  const collection = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src/app/c/[collectionSlug]");
  const screens = readdirSync(collection, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => ({ file, text: readFileSync(path.join(collection, file), "utf8") }));

  it("all take its address from useClientLink", () => {
    const makers = screens.filter(({ text }) => /\/(s|t)\/\$\{|\b(facebookPostPreviewPath|offerSpecificationSharePath|proposalSharePath)\(/.test(text));
    assert.equal(makers.length, 6, "a sale, a trade, a post, a specification, a proposal at the desk and on the phone");
    for (const { file, text } of makers) {
      assert.match(text, /\buseClientLink\(\)/, file);
      assert.doesNotMatch(text, /location\.origin/, file);
    }
  });

  it("open the page for the collector on the address they are signed in at", () => {
    const openers = screens.filter(({ text }) => /\buseClientLink\(\)/.test(text) && text.includes("window.open("));
    assert.equal(openers.length, 5);
    for (const { file, text } of openers) {
      assert.match(text, /window\.open\(path, "_blank", "noopener,noreferrer"\)/, file);
      assert.doesNotMatch(text, /window\.open\(link\b/, file);
    }
  });
});
