import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SentAlong } from "../../src/app/feedback/sent-along";
import { FEEDBACK_LABEL_LANGUAGES, feedbackLabels } from "../../src/lib/feedback-labels";
import { parseFeedbackSubmission, type FeedbackContext } from "../../src/lib/feedback-rules";
import { sentAlong, type FeedbackPlace, type FeedbackServerAdds } from "../../src/lib/feedback-sent-along";

// What the feedback dialog shows of what is sent along (#3642): every field with the value that will be
// stored, never a shared page's token, and the account wherever it goes with the report.

const CONTEXT: FeedbackContext = {
  route: "/c/poland/offers?status=open",
  userAgent: "Firefox 140",
  viewport: "1440x900",
  language: "pl-PL",
  timeZone: "Europe/Warsaw",
  theme: "dark",
  recentErrors: ["TypeError: x is undefined", "Script error"],
};
const ACCOUNT = { name: "Anna", email: "anna@example.com" };
const IN_APP: FeedbackServerAdds = { account: ACCOUNT, collection: { name: "Poland", slug: "poland" }, appVersion: "1.2.3" };
const VISITOR: FeedbackServerAdds = { account: null, collection: null, appVersion: "1.2.3" };
const SHARED: FeedbackContext = { ...CONTEXT, route: "/t/SECRETTOKEN/photos/9?x=SECRETTOKEN" };

const values = (place: FeedbackPlace, adds: FeedbackServerAdds, context: FeedbackContext, pictures: string[] = []) =>
  Object.fromEntries(sentAlong(place, adds, context, pictures).map(({ field, value }) => [field, value]));

describe("sentAlong", () => {
  it("lists every field the browser gathers and the server adds, inside the app", () => {
    assert.deepEqual(values("app", IN_APP, CONTEXT, ["screen.png (12 KB)", "b.png (1 KB)"]), {
      account: "Anna <anna@example.com>",
      collection: "Poland",
      source: "app",
      route: "/c/poland/offers?status=open",
      appVersion: "1.2.3",
      userAgent: "Firefox 140",
      viewport: "1440x900",
      language: "pl-PL",
      timeZone: "Europe/Warsaw",
      theme: "dark",
      recentErrors: "TypeError: x is undefined\nScript error",
      pictures: "screen.png (12 KB)\nb.png (1 KB)",
    });
  });

  it("shows what is stored: trimmed as the server trims it, and nothing where there is nothing", () => {
    const context: FeedbackContext = { ...CONTEXT, userAgent: "u".repeat(5000), timeZone: "", recentErrors: ["1", "2", "3", "4", "5", "6"] };
    const parsed = parseFeedbackSubmission({ kind: "idea", message: "x", ...context });
    assert.ok(parsed.ok);
    const shown = values("app", IN_APP, context);
    for (const field of Object.keys(CONTEXT) as (keyof FeedbackContext)[]) {
      assert.equal(shown[field], parsed.submission[field], field);
    }
    assert.equal(shown.timeZone, null);
    assert.equal(shown.pictures, null);
  });

  it("shows a shared page's address without its token, and no account or collection to a visitor", () => {
    const shown = values("shared", VISITOR, SHARED);
    assert.equal(shown.route, "/t/[token]/photos/9");
    assert.equal(shown.source, "shared (trade)");
    assert.ok(!("account" in shown) && !("collection" in shown));
    assert.ok(!JSON.stringify(shown).includes("SECRETTOKEN"));
  });

  it("shows the account of somebody signed in on a shared page", () => {
    const shown = values("shared", { ...VISITOR, account: ACCOUNT }, SHARED);
    assert.equal(shown.account, "Anna <anna@example.com>");
    assert.ok(!("collection" in shown));
  });
});

describe("the dialog's part about what is sent along", () => {
  const draw = (language: string, place: FeedbackPlace, adds: FeedbackServerAdds, context: FeedbackContext) =>
    renderToStaticMarkup(createElement(SentAlong, { labels: feedbackLabels(language), place, adds, context, pictures: [] }))
      // As it is read, not as it is escaped.
      .replaceAll("&#x27;", "'");

  it("names the account on a shared page to a signed-in sender and not to a visitor, in every language", () => {
    for (const language of FEEDBACK_LABEL_LANGUAGES) {
      const { attached, field } = feedbackLabels(language);
      const signedIn = draw(language, "shared", { ...VISITOR, account: ACCOUNT }, SHARED);
      assert.ok(signedIn.includes(attached.sharedSignedIn), language);
      assert.ok(signedIn.includes(`<dt>${field.account}</dt>`) && signedIn.includes("anna@example.com"), language);

      const visitor = draw(language, "shared", VISITOR, SHARED);
      assert.ok(visitor.includes(attached.visitor), language);
      assert.ok(!visitor.includes(field.account), language);
      assert.ok(!visitor.includes(`<dt>${field.collection}</dt>`), language);

      for (const html of [signedIn, visitor]) assert.ok(!html.includes("SECRETTOKEN"), language);
    }
  });

  it("holds every row, folded, with a word where there is nothing to send", () => {
    const html = draw("en", "app", IN_APP, { ...CONTEXT, recentErrors: [] });
    assert.match(html, /<details(?![^>]*\bopen\b)[^>]*><summary[^>]*>Show all that is sent along<\/summary>/);
    for (const name of Object.values(feedbackLabels("en").field)) assert.ok(html.includes(`<dt>${name}</dt>`), name);
    assert.match(html, /<dt>Script errors<\/dt><dd[^>]*>none<\/dd>/);
  });
});
