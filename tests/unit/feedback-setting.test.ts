import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SidebarFeedback } from "../../src/app/c/[collectionSlug]/sidebar-feedback";
import { SharedPageFeedback } from "../../src/app/feedback/report-problem";
import { feedbackEnabled } from "../../src/lib/feedback-setting";

// Whether an installation takes in-app feedback is its own setting, off by default (#3477). The
// refusal of a report and the administrator's tools are `tests/integration/feedback.test.ts`.

describe("feedbackEnabled", () => {
  it("is off when the setting is absent or empty", () => {
    assert.equal(feedbackEnabled({}), false);
    assert.equal(feedbackEnabled({ STAMPORAMA_FEEDBACK: "" }), false);
    assert.equal(feedbackEnabled({ STAMPORAMA_FEEDBACK: "  " }), false);
  });

  it("is on for on, and for the other words the app's switches take", () => {
    for (const value of ["on", " ON ", "true", "1", "yes"]) {
      assert.equal(feedbackEnabled({ STAMPORAMA_FEEDBACK: value }), true, value);
    }
  });

  it("is off for anything else", () => {
    for (const value of ["off", "false", "0", "no", "maybe"]) {
      assert.equal(feedbackEnabled({ STAMPORAMA_FEEDBACK: value }), false, value);
    }
  });
});

const ACCOUNT = { name: "Anna", email: "anna@example.com" };

describe("the way in, inside a collection", () => {
  const draw = (enabled: boolean) =>
    renderToStaticMarkup(
      createElement(SidebarFeedback, {
        adds: enabled ? { account: ACCOUNT, collection: { name: "Stamps", slug: "stamps" }, appVersion: "1.2.3" } : null,
      })
    );

  it("is Send feedback where feedback is on", () => {
    assert.match(draw(true), /<button[^>]*aria-label="Send feedback"/);
    assert.doesNotMatch(draw(true), /github\.com|Report a problem/);
  });

  it("is a plain link to the project's new-issue page where it is off, with nothing filled in", () => {
    const html = draw(false);
    assert.match(html, /<a href="https:\/\/github\.com\/michalwy\/stamporama\/issues\/new"[^>]*aria-label="Report an issue on GitHub"/);
    assert.match(html, /rel="noopener noreferrer"/);
    assert.doesNotMatch(html, /<button|Send feedback/);
  });
});

describe("the foot of a shared page", () => {
  const draw = (enabled: boolean, language = "en") =>
    renderToStaticMarkup(
      createElement(SharedPageFeedback, {
        language,
        adds: enabled ? { account: null, collection: null, appVersion: "1.2.3" } : null,
        policies: [],
      })
    );

  it("offers Report a problem beside the source where feedback is on", () => {
    assert.match(draw(true), /<button[^>]*>Report a problem<\/button>.* · .*Source code/);
    assert.match(draw(true, "pl"), /<button[^>]*>Zgłoś problem<\/button>/);
    assert.match(draw(true, "de"), /<button[^>]*>Problem melden<\/button>/);
  });

  it("keeps the link to the source alone where it is off", () => {
    const html = draw(false);
    assert.match(html, /Source code/);
    assert.doesNotMatch(html, /<button|Report| · |issues/);
  });
});

it("every screen that carries a way in asks the setting", () => {
  const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src/app");
  const drawn = readdirSync(app, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .map((file) => ({ file, text: readFileSync(path.join(app, file), "utf8") }))
    .filter(({ text }) => /<(SharedPageFeedback|CollectionSidebar|FeedbackSection|MyFeedbackList|MyFeedbackReport)\b/.test(text));
  assert.equal(drawn.length, 9, "the five shared pages, the collection's layout, the panel and the two of My feedback");
  for (const { file, text } of drawn) assert.match(text, /\bfeedbackEnabled\(\)/, file);
});
