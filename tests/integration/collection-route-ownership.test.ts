import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { prisma } from "../../src/lib/db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { authorizeCollectionCaller, requestWrites } from "../../src/lib/route-auth";
import { createConversationEntries } from "../../src/lib/conversation-log";
import { addConversationAttachments, getConversationAttachmentForServing } from "../../src/lib/conversation-attachments";
import { addSaleAttachments, getSaleAttachmentForServing } from "../../src/lib/sale-attachments";
import { getAlbumPictureForServing, uploadAlbumPicture } from "../../src/lib/album-pictures";

// The filesystem backend under a throwaway directory, as the photo tests do.
const DATA_DIR = mkdtempSync(path.join(tmpdir(), "stamporama-route-ownership-"));
process.env.STAMPORAMA_DATA_DIR = DATA_DIR;

// **Collection ownership on the collection API routes (#2742).** `resolveCollectionOwner` is what
// every `/api/collections/[collectionId]/…` route asks first, and it now decides ownership for a
// signed-in caller as well as for a token, so no route can forget it. Its decision is
// `authorizeCollectionCaller`, held here with a real second account; the request half only reads the
// session, which needs a request scope these tests do not have.
//
// Since #2743 the same decision carries the token's scope: `canWrite` is false for a *read only*
// token, and `resolveCollectionOwner` refuses such a caller on any request that writes.
//
// The file-serving lookups are held too, each with the second account: they are scoped by owner as
// well as by collection, so even a caller that got past the route would be served nothing.

const ts = Date.now();
const PDF = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");

async function createUser(suffix: string): Promise<string> {
  const id = `test-user-route-ownership-${suffix}-${ts}`;
  await prisma.user.create({
    data: {
      id,
      name: id,
      email: `test-route-ownership-${suffix}-${ts}@example.com`,
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  return id;
}

describe("collection ownership and token scope on collection API routes (#2742, #2743)", () => {
  let ownerId: string;
  let otherId: string;
  let collectionId: string;
  let otherCollectionId: string;
  let token: string;
  let readOnlyToken: string;

  before(async () => {
    ownerId = await createUser("owner");
    otherId = await createUser("other");
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-route-ownership-${ts}`, name: "Mine", baseCurrency: "PLN", ownerId },
      })
    ).id;
    otherCollectionId = (
      await prisma.collection.create({
        data: { slug: `col-route-ownership-other-${ts}`, name: "Theirs", baseCurrency: "PLN", ownerId: otherId },
      })
    ).id;
    token = (await createAssistantToken(ownerId, collectionId, { label: "ownership", scope: "read_write", kind: "extension" }))
      .token;
    readOnlyToken = (await createAssistantToken(ownerId, collectionId, { label: "read only", scope: "read", kind: "extension" }))
      .token;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId: { in: [collectionId, otherCollectionId] } } });
    await prisma.sale.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: { in: [ownerId, otherId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, otherId] } } });
  });

  describe("authorizeCollectionCaller", () => {
    it("accepts a session only on a collection its account owns", async () => {
      assert.deepEqual(await authorizeCollectionCaller(ownerId, null, collectionId), { ownerId, canWrite: true });
      assert.deepEqual(await authorizeCollectionCaller(otherId, null, otherCollectionId), { ownerId: otherId, canWrite: true });
      assert.equal(await authorizeCollectionCaller(otherId, null, collectionId), null);
      assert.equal(await authorizeCollectionCaller(ownerId, null, otherCollectionId), null);
      assert.equal(await authorizeCollectionCaller(ownerId, null, "no-such-collection"), null);
    });

    it("lets a session decide alone, even beside a token that would have been accepted", async () => {
      assert.equal(await authorizeCollectionCaller(otherId, `Bearer ${token}`, collectionId), null);
    });

    it("records a token's use when the session decided, and nothing else (#3104)", async () => {
      const lastUsed = async (label: string) =>
        (await prisma.assistantToken.findFirstOrThrow({ where: { collectionId, label }, select: { lastUsedAt: true } }))
          .lastUsedAt;
      const used = (await createAssistantToken(ownerId, collectionId, { label: "beside session", scope: "read", kind: "extension" }))
        .token;
      const foreign = (
        await createAssistantToken(otherId, otherCollectionId, { label: "foreign", scope: "read_write", kind: "extension" })
      ).token;

      // The session decides exactly as before: a read token beside it does not take writing away.
      assert.deepEqual(await authorizeCollectionCaller(ownerId, `Bearer ${used}`, collectionId), { ownerId, canWrite: true });
      const first = await lastUsed("beside session");
      assert.ok(first, "the token beside the session is marked used");

      // Throttled: a second request inside the interval does not rewrite it.
      await authorizeCollectionCaller(ownerId, `Bearer ${used}`, collectionId);
      assert.equal((await lastUsed("beside session"))?.getTime(), first.getTime());

      // A token of another collection is not used here, and a session refused records nothing.
      assert.deepEqual(await authorizeCollectionCaller(ownerId, `Bearer ${foreign}`, collectionId), { ownerId, canWrite: true });
      assert.equal(
        (await prisma.assistantToken.findFirstOrThrow({ where: { collectionId: otherCollectionId, label: "foreign" } }))
          .lastUsedAt,
        null
      );
      const fresh = (await createAssistantToken(ownerId, collectionId, { label: "refused", scope: "read_write", kind: "extension" }))
        .token;
      assert.equal(await authorizeCollectionCaller(otherId, `Bearer ${fresh}`, collectionId), null);
      assert.equal(await lastUsed("refused"), null);

      // An unknown token beside a session changes nothing either.
      assert.deepEqual(await authorizeCollectionCaller(ownerId, "Bearer stmpa_unknown", collectionId), { ownerId, canWrite: true });
    });

    it("accepts a token only on the collection it was issued for", async () => {
      assert.deepEqual(await authorizeCollectionCaller(null, `Bearer ${token}`, collectionId), { ownerId, canWrite: true });
      assert.equal(await authorizeCollectionCaller(null, `Bearer ${token}`, otherCollectionId), null);
      assert.equal(await authorizeCollectionCaller(null, "Bearer not-a-token", collectionId), null);
      assert.equal(await authorizeCollectionCaller(null, null, collectionId), null);
    });
  });

  describe("a token's scope on collection routes (#2743)", () => {
    it("lets a read_write token write and a read only token only read", async () => {
      assert.deepEqual(await authorizeCollectionCaller(null, `Bearer ${readOnlyToken}`, collectionId), {
        ownerId,
        canWrite: false,
      });
      assert.equal(await authorizeCollectionCaller(null, `Bearer ${readOnlyToken}`, otherCollectionId), null);
    });

    it("counts every method but GET and HEAD as a write", () => {
      for (const method of ["GET", "HEAD"]) assert.equal(requestWrites(method), false, method);
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) assert.equal(requestWrites(method), true, method);
    });
  });

  describe("the file-serving lookups", () => {
    it("serve a conversation entry's file to its collection's owner only", async () => {
      const contactId = (await prisma.contact.create({ data: { collectionId, name: "Anna", buyer: true } })).id;
      const [entryId] = await createConversationEntries(
        ownerId,
        collectionId,
        contactId,
        [
          {
            occurredAt: new Date("2026-11-30T12:00:00Z"),
            channel: "messenger",
            direction: "from_buyer",
            summary: "Paid",
            quote: null,
            url: null,
            saleId: null,
          },
        ],
        "collector"
      );
      const [file] = await addConversationAttachments(ownerId, collectionId, entryId, [{ name: "a.pdf", bytes: PDF }]);
      assert.ok(await getConversationAttachmentForServing(ownerId, collectionId, file.id));
      assert.equal(await getConversationAttachmentForServing(otherId, collectionId, file.id), null);
      assert.equal(await getConversationAttachmentForServing(otherId, otherCollectionId, file.id), null);
    });

    it("serve a sale's file to its collection's owner only", async () => {
      const platformId = (await prisma.platform.create({ data: { collectionId, name: "Facebook" } })).id;
      const saleId = (
        await prisma.sale.create({
          data: { collectionId, saleNo: 1, platformId, soldAt: new Date("2026-11-30"), currency: "PLN" },
        })
      ).id;
      const [file] = await addSaleAttachments(ownerId, collectionId, saleId, [{ name: "receipt.pdf", bytes: PDF }]);
      assert.ok(await getSaleAttachmentForServing(ownerId, collectionId, file.id));
      assert.equal(await getSaleAttachmentForServing(otherId, collectionId, file.id), null);
      assert.equal(await getSaleAttachmentForServing(otherId, otherCollectionId, file.id), null);
    });

    it("serve an album picture to its collection's owner only", async () => {
      const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 200, g: 120, b: 60 } } })
        .png()
        .toBuffer();
      const picture = await uploadAlbumPicture(ownerId, collectionId, "arms.png", png);
      assert.ok(await getAlbumPictureForServing(ownerId, collectionId, picture.id));
      assert.equal(await getAlbumPictureForServing(otherId, collectionId, picture.id), null);
      assert.equal(await getAlbumPictureForServing(otherId, otherCollectionId, picture.id), null);
    });
  });
});
