import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, mock } from "node:test";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SharedPageFeedback } from "../../src/app/feedback/report-problem";
import { PolicyFooter } from "../../src/app/policy-links";
import { ExternalSignInCard } from "../../src/app/sign-in/external-sign-in-card";
import SignInForm from "../../src/app/sign-in/sign-in-form";
import SignUpForm from "../../src/app/sign-up/sign-up-form";
import { register } from "../../src/instrumentation";
import { FACEBOOK_POST_PREVIEW_LABEL_LANGUAGES } from "../../src/lib/facebook-post-preview-rules";
import { SPECIFICATION_LABEL_LANGUAGES } from "../../src/lib/offer-specification-labels";
import { POLICY_LINK_LANGUAGES, policyLinks, policyLinksProblem, type PolicyLink } from "../../src/lib/policy-links";
import { PROPOSAL_DOCUMENT_LABEL_LANGUAGES } from "../../src/lib/proposal-document-rules";
import { SALE_SHARE_LANGUAGES } from "../../src/lib/sale-share-labels";
import { TRADE_SHARE_LABEL_LANGUAGES } from "../../src/lib/trade-share-labels";

// The installation's privacy policy and terms (#3654). The five shared pages themselves, opened from
// their links, are in the integration suite, each beside its other tests.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const POLICY = { STAMPORAMA_PRIVACY_POLICY_URL: "https://example.com/{language}/privacy" };
const TERMS = { STAMPORAMA_TERMS_URL: "https://example.com/terms" };

describe("policyLinks", () => {
  it("is empty while nothing is set", () => {
    for (const env of [{}, { STAMPORAMA_PRIVACY_POLICY_URL: "", STAMPORAMA_TERMS_URL: "  " }]) {
      assert.deepEqual(policyLinks("pl", env), []);
      assert.equal(policyLinksProblem(env), null);
    }
  });

  it("has either without the other, and the policy first", () => {
    const privacy = { label: "Privacy policy", href: "https://example.com/en/privacy" };
    const terms = { label: "Terms of use", href: "https://example.com/terms" };
    assert.deepEqual(policyLinks(null, POLICY), [privacy]);
    assert.deepEqual(policyLinks(null, TERMS), [terms]);
    assert.deepEqual(policyLinks(null, { ...TERMS, ...POLICY }), [privacy, terms]);
  });

  it("follows the page's language in its words and in the address", () => {
    assert.deepEqual(policyLinks("pl-PL", POLICY), [{ label: "Polityka prywatności", href: "https://example.com/pl/privacy" }]);
    assert.deepEqual(policyLinks("DE", TERMS), [{ label: "Nutzungsbedingungen", href: "https://example.com/terms" }]);
    const everywhere = { STAMPORAMA_TERMS_URL: "https://{language}.example.com/?hl={language}" };
    assert.equal(policyLinks("cs", everywhere)[0].href, "https://cs.example.com/?hl=cs");
  });

  it("is English in a language no page has words in, whatever it is", () => {
    for (const language of ["ja", "../evil", "constructor", ""]) {
      assert.deepEqual(policyLinks(language, POLICY), [{ label: "Privacy policy", href: "https://example.com/en/privacy" }], language);
    }
  });

  it("knows every language a shared page can be in, and the documentation names them all", () => {
    const pages = [
      SALE_SHARE_LANGUAGES,
      PROPOSAL_DOCUMENT_LABEL_LANGUAGES,
      TRADE_SHARE_LABEL_LANGUAGES,
      SPECIFICATION_LABEL_LANGUAGES,
      FACEBOOK_POST_PREVIEW_LABEL_LANGUAGES,
    ];
    assert.deepEqual([...new Set(pages.flat())].sort(), [...POLICY_LINK_LANGUAGES].sort());
    const named = POLICY_LINK_LANGUAGES.map((code) => `\`${code}\``).join(", ");
    assert.ok(read("docs/architecture/overview.md").includes(named), named);
  });
});

describe("an address no page may link to", () => {
  const WRONG = ["example.com/privacy", "http://example.com/privacy", "ftp://example.com", "javascript:alert(1)", "/privacy", "http://me:hunter2@example.com"];

  it("is named by its setting, without being repeated, and is never a link", () => {
    for (const setting of ["STAMPORAMA_PRIVACY_POLICY_URL", "STAMPORAMA_TERMS_URL"]) {
      for (const value of WRONG) {
        const said = policyLinksProblem({ ...POLICY, ...TERMS, [setting]: value });
        assert.match(said ?? "", new RegExp(`^${setting} must be an address that starts with https://`), value);
        assert.doesNotMatch(said ?? "", /hunter2|example|alert/, value);
        assert.deepEqual(policyLinks("en", { [setting]: value }), [], value);
      }
    }
  });

  it("is not one of https, nor of http on this machine", () => {
    for (const value of ["https://example.com", " https://example.com/{language}/privacy ", "http://localhost:3000/privacy", "http://127.0.0.1/", "http://[::1]/"]) {
      assert.equal(policyLinksProblem({ STAMPORAMA_PRIVACY_POLICY_URL: value }), null, value);
      assert.equal(policyLinks("en", { STAMPORAMA_PRIVACY_POLICY_URL: value }).length, 1, value);
    }
  });

  it("stops the start with a message that names the setting", async () => {
    const had = { ...process.env };
    const said = mock.method(console, "error", () => {});
    const exit = mock.method(process, "exit", (code: number) => {
      throw new Error(`exit ${code}`);
    });
    try {
      Object.assign(process.env, { NEXT_RUNTIME: "nodejs", STAMPORAMA_TERMS_URL: "http://example.com/terms" });
      await assert.rejects(register(), /^Error: exit 1$/);
      assert.match(String(said.mock.calls[0].arguments[0]), /Stamporama cannot start: STAMPORAMA_TERMS_URL must be/);
    } finally {
      exit.mock.restore();
      said.mock.restore();
      process.env = had;
    }
  });
});

describe("where the links stand", () => {
  const both = policyLinks("pl", { ...POLICY, ...TERMS });
  const LINKS =
    /<a href="https:\/\/example\.com\/pl\/privacy" target="_blank" rel="noopener noreferrer"[^>]*>Polityka prywatności<\/a> · <a href="https:\/\/example\.com\/terms" target="_blank" rel="noopener noreferrer"[^>]*>Regulamin<\/a>/;

  const router = { push() {}, replace() {}, refresh() {}, prefetch() {}, back() {}, forward() {} };
  const draw = (node: ReactNode) =>
    renderToStaticMarkup(createElement(AppRouterContext.Provider, { value: router as never }, node));

  const places: Record<string, (policies: readonly PolicyLink[]) => ReactNode> = {
    "a shared page": (policies) => createElement(SharedPageFeedback, { language: "pl", adds: null, policies }),
    "signing in": (policies) =>
      createElement(SignInForm, { signedOutNotice: null, landing: "/collections", registrationOpen: true, policies }),
    registration: (policies) => createElement(SignUpForm, { policies }),
    "a page with nothing else at its foot": (policies) => createElement(PolicyFooter, { links: policies }),
  };
  for (const [name, place] of Object.entries(places)) {
    it(`${name} has both, in a new tab and without a referrer, and nothing where neither is set`, () => {
      assert.match(draw(place(both)), LINKS);
      assert.doesNotMatch(draw(place([])), /example\.com| · <\/|<footer[^>]*><\/footer>/);
    });
  }

  it("the source link and the policy are apart, and a line of its own begins with the policy", () => {
    assert.match(draw(places["a shared page"](both)), /Kod źródłowy<\/a> · <a href="https:\/\/example\.com\/pl\/privacy"/);
    assert.match(draw(places["a page with nothing else at its foot"](both)), /<footer[^>]*><a /);
  });

  it("an external provider's sign-in pages read the settings themselves", () => {
    const card = () => draw(createElement(ExternalSignInCard, { title: "Signed out", links: null } as Parameters<typeof ExternalSignInCard>[0], "Bye"));
    const had = process.env.STAMPORAMA_PRIVACY_POLICY_URL;
    assert.doesNotMatch(card(), /example\.com/);
    process.env.STAMPORAMA_PRIVACY_POLICY_URL = POLICY.STAMPORAMA_PRIVACY_POLICY_URL;
    try {
      assert.match(card(), /Source code<\/a> · <a href="https:\/\/example\.com\/en\/privacy"[^>]*>Privacy policy/);
    } finally {
      if (had === undefined) delete process.env.STAMPORAMA_PRIVACY_POLICY_URL;
      else process.env.STAMPORAMA_PRIVACY_POLICY_URL = had;
    }
  });

  it("the sidebar has them after the source link", () => {
    assert.match(read("src/app/c/[collectionSlug]/collection-sidebar.tsx"), /<SourceCodeLink \/>\s*<PolicyLinks links=\{policies\} \/>/);
  });

  it("every page that draws them is given this installation's", () => {
    const app = path.join(root, "src/app");
    const pages = readdirSync(app, { recursive: true, encoding: "utf8" })
      .filter((file) => /(page|layout|external-sign-in-card)\.tsx$/.test(file))
      .map((file) => ({ file, text: readFileSync(path.join(app, file), "utf8") }))
      .filter(({ text }) => /<(SharedPageFeedback|CollectionSidebar|SignInForm|SignUpForm|PolicyFooter|PolicyLinks)\b/.test(text));
    assert.equal(pages.length, 9, "the five shared pages, the collection's layout, sign-in, sign-up and the provider's card");
    for (const { file, text } of pages) assert.match(text, /=\{policyLinks\(/, file);
  });
});
