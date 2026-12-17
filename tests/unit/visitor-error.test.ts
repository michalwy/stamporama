import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { VISITOR_FALLBACK_MESSAGE, VisitorError, visitorMessage } from "../../src/lib/visitor-error";

// What a share-link route may show the visitor it answers (#3343): a sentence written for them, and
// nothing else — a database's or the runtime's own message is replaced by a fixed sentence.

class DomainRefusal extends Error {}

describe("visitorMessage", () => {
  it("hands over a VisitorError's own sentence", () => {
    assert.equal(visitorMessage(new VisitorError("This offer is closed.")), "This offer is closed.");
  });

  it("hands over the domain error classes the route names, and only those", () => {
    assert.equal(visitorMessage(new DomainRefusal("The parcel is packed."), [DomainRefusal]), "The parcel is packed.");
    assert.equal(visitorMessage(new DomainRefusal("The parcel is packed.")), null);
  });

  it("keeps anything else back", () => {
    for (const error of [
      new Error('Invalid `prisma.saleLine.update()` invocation: column "x" does not exist'),
      new TypeError("Cannot read properties of undefined"),
      "a string",
      null,
    ]) {
      assert.equal(visitorMessage(error), null);
    }
    assert.ok(VISITOR_FALLBACK_MESSAGE.length > 0);
  });
});
