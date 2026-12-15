import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_DRAFT_HISTORY,
  cleanInstruction,
  draftReplyText,
  messageText,
  readDraft,
  readTranslation,
  translateMessageText,
} from "../../src/lib/ai-suggestions/buyer-message-rules";

// Translating a buyer's message and drafting a reply (#3269; ADR-0089 §10): only the words of the
// log's messages, the collector's instruction and the languages are put into a request.

const m = (direction: string, summary: string, quote: string | null = null) => ({ direction, summary, quote });

describe("messageText (#3269)", () => {
  it("is the buyer's own words when kept, else the summary", () => {
    assert.equal(messageText(m("from_buyer", "Asks about shipping", "  Wie teuer ist der Versand?  ")), "Wie teuer ist der Versand?");
    assert.equal(messageText(m("from_buyer", "Asks about shipping", "  ")), "Asks about shipping");
  });

  it("is clipped when very long", () => {
    assert.equal(messageText(m("from_buyer", "x".repeat(5000))).length, 4000);
  });
});

describe("the requests (#3269)", () => {
  it("translation: the collector's language and the quoted message", () => {
    assert.equal(
      translateMessageText("Danke!", "pl"),
      "The seller reads Polish (pl). The buyer's message:\n\n«Danke!»"
    );
  });

  it("draft: earlier buyer and seller messages, never notes, the latest ten", () => {
    const history = [
      m("note", "Private: he paid late last time"),
      ...Array.from({ length: 12 }, (_, i) => m(i % 2 ? "to_buyer" : "from_buyer", `msg ${i}`)),
    ];
    const text = draftReplyText({ history, message: "Und?", instruction: "", replyLanguage: "de", collectorLanguage: "pl" });
    assert.doesNotMatch(text, /paid late/);
    assert.doesNotMatch(text, /msg 1»/);
    assert.match(text, /Buyer: «msg 2»/);
    assert.match(text, /Seller: «msg 11»/);
    assert.equal((text.match(/^(Buyer|Seller): /gm) ?? []).length, MAX_DRAFT_HISTORY);
    assert.match(text, /The buyer's message to answer:\n«Und\?»/);
    assert.match(text, /Write the reply in German \(de\)\./);
    assert.match(text, /no instruction/);
  });

  it("draft without a known language answers in the buyer's, and quotes the instruction safely", () => {
    const text = draftReplyText({
      history: [],
      message: "Hello",
      instruction: "  podziękuj, wysyłka «w poniedziałek»\n ",
      replyLanguage: null,
      collectorLanguage: "pl",
    });
    assert.match(text, /in the language the buyer wrote in/);
    assert.match(text, /The seller's instruction: «podziękuj, wysyłka w poniedziałek»/);
    assert.doesNotMatch(text, /Earlier/);
  });

  it("an instruction is one line, at most 500 characters", () => {
    assert.equal(cleanInstruction("a\n\nb"), "a b");
    assert.equal(cleanInstruction("x".repeat(600)).length, 500);
    assert.equal(cleanInstruction(null), "");
  });
});

describe("reading the answers (#3269)", () => {
  it("reads a translation and its language code", () => {
    assert.deepEqual(readTranslation({ language: "DE", translation: " Dzięki! " }), { language: "de", translation: "Dzięki!" });
    assert.deepEqual(readTranslation({ language: "German", translation: "Dzięki!" }), { language: null, translation: "Dzięki!" });
    assert.equal(readTranslation({ language: "de", translation: "" }), null);
  });

  it("reads a draft, its language and what it says", () => {
    assert.deepEqual(readDraft({ language: "de", reply: "Vielen Dank!", meaning: "Dziękuję bardzo!" }), {
      language: "de",
      reply: "Vielen Dank!",
      meaning: "Dziękuję bardzo!",
    });
    assert.equal(readDraft(null), null);
  });
});
