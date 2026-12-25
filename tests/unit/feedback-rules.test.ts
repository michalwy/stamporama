import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  FEEDBACK_MESSAGE_MAX,
  feedbackExcerpt,
  parseFeedbackSubmission,
  parseIssueUrl,
  redactRoute,
  type FeedbackContext,
} from "../../src/lib/feedback-rules";
import { FEEDBACK_LABEL_LANGUAGES, feedbackLabels, refusedSentence } from "../../src/lib/feedback-labels";

// The pure half of in-app feedback (#2720): what is accepted from a browser, and that a share
// link's secret never reaches a stored report.

describe("redactRoute", () => {
  it("replaces a share link's token on every kind of shared page", () => {
    assert.deepEqual(redactRoute("/p/abc123SECRET"), { route: "/p/[token]", sharedPage: "proposal" });
    assert.deepEqual(redactRoute("/s/abc123SECRET"), { route: "/s/[token]", sharedPage: "sale" });
    assert.deepEqual(redactRoute("/t/abc123SECRET"), { route: "/t/[token]", sharedPage: "trade" });
    assert.deepEqual(redactRoute("/spec/abc123SECRET"), { route: "/spec/[token]", sharedPage: "specification" });
    assert.deepEqual(redactRoute("/fb/abc123SECRET"), { route: "/fb/[token]", sharedPage: "facebook_post" });
  });

  it("drops the query of a token page and keeps what follows the token", () => {
    assert.deepEqual(redactRoute("/t/abc123SECRET/photos/9?x=abc123SECRET"), {
      route: "/t/[token]/photos/9",
      sharedPage: "trade",
    });
  });

  it("keeps a screen inside the app whole, query included", () => {
    assert.deepEqual(redactRoute("/c/poland/offers?status=open&page=2"), {
      route: "/c/poland/offers?status=open&page=2",
      sharedPage: null,
    });
    assert.deepEqual(redactRoute("/collections"), { route: "/collections", sharedPage: null });
  });

  it("does not take a longer first segment for a shared page", () => {
    assert.equal(redactRoute("/phone/collections").sharedPage, null);
    assert.equal(redactRoute("/sign-in").sharedPage, null);
  });

  it("reads anything that is not a path as the root", () => {
    assert.deepEqual(redactRoute("https://evil.example/p/x"), { route: "/", sharedPage: null });
    assert.deepEqual(redactRoute("//evil.example/p/x"), { route: "/", sharedPage: null });
    assert.deepEqual(redactRoute(""), { route: "/", sharedPage: null });
  });
});

describe("parseFeedbackSubmission", () => {
  const base = { kind: "problem", message: "  The list is empty.  ", route: "/c/poland/stamps" };

  it("accepts a report and trims it", () => {
    const parsed = parseFeedbackSubmission({
      ...base,
      collectionSlug: "poland",
      userAgent: "Firefox",
      viewport: "1440x900",
      language: "pl-PL",
      timeZone: "Europe/Warsaw",
      theme: "dark",
      recentErrors: ["TypeError: x is undefined", "  ", 7],
    });
    assert.ok(parsed.ok);
    assert.equal(parsed.honeypot, false);
    assert.deepEqual(parsed.submission, {
      kind: "problem",
      message: "The list is empty.",
      contact: null,
      collectionSlug: "poland",
      route: "/c/poland/stamps",
      sharedPage: null,
      userAgent: "Firefox",
      viewport: "1440x900",
      language: "pl-PL",
      timeZone: "Europe/Warsaw",
      theme: "dark",
      recentErrors: "TypeError: x is undefined",
    });
  });

  it("redacts the token of a shared page before anything else sees it", () => {
    const parsed = parseFeedbackSubmission({ ...base, route: "/p/SECRETTOKEN", contact: " buyer@example.com " });
    assert.ok(parsed.ok);
    assert.equal(parsed.submission.route, "/p/[token]");
    assert.equal(parsed.submission.sharedPage, "proposal");
    assert.equal(parsed.submission.contact, "buyer@example.com");
    assert.ok(!JSON.stringify(parsed.submission).includes("SECRETTOKEN"));
  });

  it("refuses what is not a report, with a sentence", () => {
    for (const body of [null, "text", [], { message: "x" }, { kind: "praise", message: "x" }, { kind: "idea" }, { kind: "idea", message: "   " }]) {
      const parsed = parseFeedbackSubmission(body);
      assert.equal(parsed.ok, false, JSON.stringify(body));
      assert.ok(!parsed.ok && parsed.message.length > 0);
    }
  });

  it("refuses a message over the cap rather than cutting it", () => {
    assert.equal(parseFeedbackSubmission({ ...base, message: "x".repeat(FEEDBACK_MESSAGE_MAX) }).ok, true);
    assert.equal(parseFeedbackSubmission({ ...base, message: "x".repeat(FEEDBACK_MESSAGE_MAX + 1) }).ok, false);
  });

  it("caps context instead of refusing it, and keeps the last few errors", () => {
    const parsed = parseFeedbackSubmission({
      ...base,
      userAgent: "u".repeat(5000),
      recentErrors: ["1", "2", "3", "4", "5", "6", "e".repeat(5000)],
    });
    assert.ok(parsed.ok);
    assert.equal(parsed.submission.userAgent?.length, 300);
    const lines = parsed.submission.recentErrors?.split("\n") ?? [];
    assert.deepEqual(lines.slice(0, 4), ["3", "4", "5", "6"]);
    assert.equal(lines[4].length, 300);
  });

  it("notices the hidden field a person never fills", () => {
    const parsed = parseFeedbackSubmission({ ...base, website: "https://spam.example" });
    assert.ok(parsed.ok && parsed.honeypot);
  });
});

describe("parseIssueUrl", () => {
  it("accepts a GitHub issue and nothing else", () => {
    assert.deepEqual(parseIssueUrl(" https://github.com/michalwy/stamporama/issues/2720 "), {
      ok: true,
      url: "https://github.com/michalwy/stamporama/issues/2720",
    });
    for (const bad of [
      "http://github.com/a/b/issues/1",
      "https://github.com/a/b/pull/1",
      "https://github.com/a/b/issues/0",
      "https://github.com/a/b/issues/1/x",
      "https://evil.example/github.com/a/b/issues/1",
      "javascript:alert(1)",
    ]) {
      assert.deepEqual(parseIssueUrl(bad), { ok: false }, bad);
    }
  });

  it("clears on an empty string", () => {
    assert.deepEqual(parseIssueUrl("  "), { ok: true, url: null });
  });
});

describe("feedbackExcerpt", () => {
  it("flattens whitespace and cuts with an ellipsis", () => {
    assert.equal(feedbackExcerpt("one\n\ntwo   three"), "one two three");
    const cut = feedbackExcerpt("word ".repeat(100), 20);
    assert.ok(cut.length <= 20 && cut.endsWith("…"));
  });
});

describe("feedbackLabels", () => {
  it("has the same words in every language it is written in", () => {
    const keys = Object.keys(feedbackLabels("en")).sort();
    for (const language of FEEDBACK_LABEL_LANGUAGES) {
      const labels = feedbackLabels(language);
      assert.deepEqual(Object.keys(labels).sort(), keys, language);
      assert.deepEqual(Object.keys(labels.kind).sort(), ["idea", "problem", "question"], language);
      for (const [key, value] of Object.entries(labels)) {
        if (typeof value === "string") assert.ok(value.trim().length > 0, `${language}.${key}`);
      }
      const english = feedbackLabels("en");
      for (const group of ["entry", "attached", "field", "pictureRefused"] as const) {
        assert.deepEqual(Object.keys(labels[group]).sort(), Object.keys(english[group]).sort(), `${language}.${group}`);
      }
    }
  });

  // Keyed by what the browser gathers and what the server adds, so a new field does not compile here
  // until the sentence names it (#3641).
  const RIDES_ALONG: Record<string, Record<keyof FeedbackContext | "appVersion", string>> = {
    en: {
      route: "the page's address",
      appVersion: "the app's version",
      userAgent: "your browser",
      viewport: "window size",
      language: "language",
      timeZone: "time zone",
      theme: "theme",
      recentErrors: "script errors",
    },
    pl: {
      route: "adres strony",
      appVersion: "wersję aplikacji",
      userAgent: "przeglądarkę",
      viewport: "rozmiar okna",
      language: "język",
      timeZone: "strefę czasową",
      theme: "motyw",
      recentErrors: "błędy skryptów",
    },
    de: {
      route: "die Adresse der Seite",
      appVersion: "die Version der App",
      userAgent: "Ihr Browser",
      viewport: "Fenstergröße",
      language: "Sprache",
      timeZone: "Zeitzone",
      theme: "Farbschema",
      recentErrors: "Skriptfehler",
    },
  };
  const SIGNED_IN_ONLY: Record<string, string[]> = {
    en: ["your account", "collection"],
    pl: ["Twoje konto", "kolekcję"],
    de: ["Ihr Konto", "Sammlung"],
  };
  const PICTURES: Record<string, string> = { en: "nothing private", pl: "nic prywatnego", de: "nichts Privates" };

  it("names everything that is sent along, for a signed-in sender and for a visitor", () => {
    assert.deepEqual(Object.keys(RIDES_ALONG).sort(), FEEDBACK_LABEL_LANGUAGES);
    for (const language of FEEDBACK_LABEL_LANGUAGES) {
      const { signedIn, visitor, sharedSignedIn } = feedbackLabels(language).attached;
      for (const words of [...Object.values(RIDES_ALONG[language]), PICTURES[language]]) {
        assert.ok(signedIn.includes(words), `${language} signed in: ${words}`);
        assert.ok(visitor.includes(words), `${language} visitor: ${words}`);
        assert.ok(sharedSignedIn.includes(words), `${language} signed in, shared page: ${words}`);
      }
      const [account, collection] = SIGNED_IN_ONLY[language];
      assert.ok(sharedSignedIn.includes(account), `${language}: a shared page's report carries the account`);
      assert.ok(!sharedSignedIn.includes(collection), `${language}: and no collection`);
      for (const words of SIGNED_IN_ONLY[language]) {
        assert.ok(signedIn.includes(words), `${language} signed in: ${words}`);
        assert.ok(!visitor.includes(words), `${language} visitor must not name: ${words}`);
      }
    }
  });

  it("follows the page's language and falls back to English", () => {
    assert.equal(feedbackLabels("pl-PL").entry.shared, "Zgłoś problem");
    assert.equal(feedbackLabels("DE").entry.shared, "Problem melden");
    assert.equal(feedbackLabels("fr").entry.shared, "Report a problem");
    assert.equal(feedbackLabels(null).entry.shared, "Report a problem");
    assert.equal(feedbackLabels(undefined).entry.shared, "Report a problem");
  });

  it("is Send feedback inside the app and Report a problem on a shared page (#3642)", () => {
    assert.deepEqual(feedbackLabels("en").entry, { app: "Send feedback", shared: "Report a problem" });
    assert.deepEqual(feedbackLabels("pl").entry, { app: "Wyślij opinię", shared: "Zgłoś problem" });
    assert.deepEqual(feedbackLabels("de").entry, { app: "Feedback senden", shared: "Problem melden" });
  });

  it("names every limit on pictures in every language (#3642)", () => {
    for (const language of FEEDBACK_LABEL_LANGUAGES) {
      const { attachHint, pictureRefused } = feedbackLabels(language);
      for (const limit of ["5", "10 MB", "20 MB"]) assert.ok(attachHint.includes(limit), `${language}: ${limit}`);
      assert.match(pictureRefused.too_many, /\b5\b/, language);
      assert.match(pictureRefused.too_large, /10 MB/, language);
      assert.match(pictureRefused.together_too_large, /20 MB/, language);
    }
  });

  it("says which limit a refused report passed (#3642)", () => {
    const labels = feedbackLabels("en");
    assert.equal(refusedSentence(labels, 400, "too_many"), labels.pictureRefused.too_many);
    assert.equal(refusedSentence(labels, 413, "too_large"), labels.pictureRefused.too_large);
    assert.equal(refusedSentence(labels, 413, "together_too_large"), labels.pictureRefused.together_too_large);
    assert.equal(refusedSentence(labels, 413, undefined), labels.pictureRefused.together_too_large, "from in front of the app");
    assert.equal(refusedSentence(labels, 422, undefined), labels.pictureRefused.type);
    assert.equal(refusedSentence(labels, 429, undefined), labels.tooMany);
    assert.equal(refusedSentence(labels, 500, "toString"), labels.failed);
  });
});
