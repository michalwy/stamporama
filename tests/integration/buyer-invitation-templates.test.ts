import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import {
  readBuyerInvitationTemplates,
  setBuyerInvitationTemplate,
} from "../../src/lib/buyer-invitation-templates";

// The collector's own copy-choice invitation texts (#2926) against a real database: saved and read per
// collection and language, an empty text removing the language's own, and nobody else's collection
// reachable.

describe("buyer invitation templates (#2926)", () => {
  let userId: string;
  let otherUserId: string;
  let collectionId: string;
  let otherCollectionId: string;

  before(async () => {
    const ts = Date.now();
    userId = `test-user-invitation-${ts}`;
    otherUserId = `test-user-invitation-other-${ts}`;
    for (const id of [userId, otherUserId]) {
      await prisma.user.create({
        data: { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
      });
    }
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-invitation-${ts}`, name: `Invitation ${ts}`, baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-invitation-other-${ts}`, name: `Invitation other ${ts}`, baseCurrency: "EUR", ownerId: otherUserId },
      })
    ).id;
  });

  beforeEach(async () => {
    await prisma.buyerInvitationTemplate.deleteMany({ where: { collectionId: { in: [collectionId, otherCollectionId] } } });
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: { in: [userId, otherUserId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } });
  });

  it("saves one text per language, trimmed, and replaces it on a second save", async () => {
    await setBuyerInvitationTemplate(userId, collectionId, "pl", "  Cześć {buyer}\n{link}  ");
    await setBuyerInvitationTemplate(userId, collectionId, "DE", "Hallo {link}");
    assert.deepEqual(await readBuyerInvitationTemplates(userId, collectionId), {
      pl: "Cześć {buyer}\n{link}",
      de: "Hallo {link}",
    });
    await setBuyerInvitationTemplate(userId, collectionId, "pl", "Dzień dobry {link}");
    assert.deepEqual(await readBuyerInvitationTemplates(userId, collectionId), {
      pl: "Dzień dobry {link}",
      de: "Hallo {link}",
    });
    assert.equal(await prisma.buyerInvitationTemplate.count({ where: { collectionId } }), 2);
  });

  it("removes the language's own text when saved empty, so it reads the built-in one again", async () => {
    await setBuyerInvitationTemplate(userId, collectionId, "en", "Hi {link}");
    await setBuyerInvitationTemplate(userId, collectionId, "en", "   ");
    assert.deepEqual(await readBuyerInvitationTemplates(userId, collectionId), {});
    // Emptying a language that has none is not an error.
    await setBuyerInvitationTemplate(userId, collectionId, "fr", "");
  });

  it("refuses a language the copy-choice page has no words in, and a text past the limit", async () => {
    await assert.rejects(setBuyerInvitationTemplate(userId, collectionId, "hu", "Szia"), /no words in this language/);
    await assert.rejects(setBuyerInvitationTemplate(userId, collectionId, "en", "x".repeat(4001)), /too long/);
  });

  it("reaches only the owner's own collection", async () => {
    await setBuyerInvitationTemplate(otherUserId, otherCollectionId, "en", "Theirs");
    await assert.rejects(setBuyerInvitationTemplate(userId, otherCollectionId, "en", "Mine"), /access denied/);
    assert.deepEqual(await readBuyerInvitationTemplates(userId, otherCollectionId), {});
    assert.deepEqual(await readBuyerInvitationTemplates(otherUserId, otherCollectionId), { en: "Theirs" });
  });
});
