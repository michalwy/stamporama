import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import sharp from "sharp";

process.env.STAMPORAMA_SECRET_KEY ??= randomBytes(32).toString("base64");

import { prisma } from "../../src/lib/db";
import { saveAiApiKey } from "../../src/lib/ai-suggestions/settings";
import { acceptCertificateRead, readCertificate } from "../../src/lib/ai-suggestions/certificate-read";
import { createItem, getCopyCertificate, updateItem } from "../../src/lib/holdings/copies";

// **Read certificate** (#3270; ADR-0089 §14): a photo is sent as one image with a schema-forced
// answer, a PDF as a document with citations and a five-line answer; either comes back as a proposal
// and writes nothing; accepting writes only the ticked fields into the copy. `globalThis.fetch` plays
// the provider. The copy form's own write of the four fields is covered here as well.

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const realFetch = globalThis.fetch;
let sent: Record<string, unknown>[] = [];

function message(content: unknown[]) {
  return {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-haiku-5-5",
    content,
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 3000, output_tokens: 120, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  };
}

function stubProvider(answers: unknown[]): void {
  sent = [];
  const queue = [...answers];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
    const next = queue.shift();
    if (!next) throw new Error("The test provider has no more answers.");
    return new Response(JSON.stringify(next), {
      status: 200,
      headers: { "content-type": "application/json", "request-id": "req_test" },
    });
  }) as typeof fetch;
}

/** A one-page PDF, as small as a PDF gets — the provider is mocked, so only its type matters. */
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj " +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
);

describe("Read certificate — a certificate photo or PDF read by the AI (#3270)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let itemId: string;
  let fotoattest: string;
  let attest: string;

  before(async () => {
    userId = `test-user-ai-cert-${ts}`;
    await prisma.user.create({
      data: { id: userId, name: `Test ${userId}`, email: `${userId}@example.com`, emailVerified: true, createdAt: new Date(), updatedAt: new Date() },
    });
    collectionId = (
      await prisma.collection.create({ data: { slug: `col-ai-cert-${ts}`, name: "AI cert", baseCurrency: "EUR", ownerId: userId } })
    ).id;
    const mnh = (await prisma.stampCondition.create({ data: { collectionId, name: "Mint Never Hinged", abbreviation: "MNH", sortOrder: 0 } })).id;
    attest = (await prisma.certificateStatus.create({ data: { collectionId, name: "Attest", abbreviation: "A", sortOrder: 0 } })).id;
    fotoattest = (await prisma.certificateStatus.create({ data: { collectionId, name: "Fotoattest", abbreviation: "FA", sortOrder: 1 } })).id;
    const stampId = (await prisma.stamp.create({ data: { collectionId, name: "Uhlan 10 Mk", issuedYear: 1920 } })).id;
    itemId = (await createItem(userId, collectionId, { stampId, conditionId: mnh })).id;
    globalThis.fetch = (async () => {
      throw new Error("no provider call expected");
    }) as typeof fetch;
    await saveAiApiKey(userId, collectionId, KEY);
    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { enabled: true } });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  after(async () => {
    globalThis.fetch = realFetch;
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  it("reads a photo into a proposal, sending the picture and the kinds' names, and writes nothing", async () => {
    stubProvider([
      message([
        {
          type: "text",
          text: JSON.stringify({ status: "Fotoattest", expert: "Mikulski", number: "12/2019", date: "4.5.2019", verdict: "genuine" }),
        },
      ]),
    ]);
    const photo = await sharp({ create: { width: 2400, height: 1800, channels: 3, background: { r: 240, g: 240, b: 230 } } })
      .png()
      .toBuffer();
    const result = await readCertificate(userId, collectionId, itemId, { mimeType: "image/png", bytes: photo });
    assert.ok(result.ok, result.ok ? "" : result.message);
    assert.equal(result.proposal.statusId, fotoattest);
    assert.deepEqual(result.proposal.details, { expert: "Mikulski", number: "12/2019", date: "2019-05-04", verdict: "genuine" });

    const body = sent[0] as {
      messages: { content: { type: string; source?: { media_type: string; data: string }; text?: string }[] }[];
      output_config: { format?: { type: string } };
    };
    const [image, text] = body.messages[0].content;
    assert.equal(image.type, "image");
    assert.equal(image.source?.media_type, "image/jpeg");
    const meta = await sharp(Buffer.from(image.source!.data, "base64")).metadata();
    assert.equal(Math.max(meta.width!, meta.height!), 1600);
    assert.match(text.text!, /- Fotoattest \(FA\)/);
    assert.equal(body.output_config.format?.type, "json_schema");

    // The read wrote nothing to the copy, and one ledger row under its own purpose.
    assert.deepEqual(await getCopyCertificate(userId, collectionId, itemId), { expert: null, number: null, date: null, verdict: null });
    const copy = await prisma.item.findUniqueOrThrow({ where: { id: itemId }, select: { certificateStatusId: true } });
    assert.equal(copy.certificateStatusId, null);
    assert.equal(await prisma.aiUsage.count({ where: { collectionId, purpose: "certificate" } }), 1);
  });

  it("reads a PDF with citations, each value with the page it came from", async () => {
    stubProvider([
      message([
        { type: "text", text: "Status: Attest\nExpert: " },
        {
          type: "text",
          text: "Ferchenbauer",
          citations: [
            { type: "page_location", cited_text: "Ulrich Ferchenbauer, VÖB", document_index: 0, document_title: "Certificate", start_page_number: 1, end_page_number: 2 },
          ],
        },
        { type: "text", text: "\nNumber: none\nDate: 2021-11-30\nVerdict: " },
        {
          type: "text",
          text: "forgery",
          citations: [
            { type: "page_location", cited_text: "Fälschung", document_index: 0, document_title: "Certificate", start_page_number: 2, end_page_number: 3 },
          ],
        },
      ]),
    ]);
    const result = await readCertificate(userId, collectionId, itemId, { mimeType: "application/pdf", bytes: PDF });
    assert.ok(result.ok, result.ok ? "" : result.message);
    assert.equal(result.proposal.statusId, attest);
    assert.deepEqual(result.proposal.details, { expert: "Ferchenbauer", number: null, date: "2021-11-30", verdict: "forgery" });
    assert.deepEqual(result.proposal.sources.expert, [{ page: 1, text: "Ulrich Ferchenbauer, VÖB" }]);
    assert.deepEqual(result.proposal.sources.verdict, [{ page: 2, text: "Fälschung" }]);

    const body = sent[0] as {
      messages: { content: { type: string; citations?: { enabled: boolean }; source?: { media_type: string } }[] }[];
      output_config: { format?: unknown };
    };
    const doc = body.messages[0].content[0];
    assert.equal(doc.type, "document");
    assert.equal(doc.source?.media_type, "application/pdf");
    assert.deepEqual(doc.citations, { enabled: true });
    // Citations and a schema-forced answer cannot go together.
    assert.equal(body.output_config.format, undefined);
  });

  it("accepting writes the ticked fields only; nothing ticked writes nothing", async () => {
    stubProvider([
      message([
        {
          type: "text",
          text: JSON.stringify({ status: "Fotoattest", expert: "Mikulski", number: "12/2019", date: "2019-05-04", verdict: "with remarks" }),
        },
      ]),
    ]);
    const photo = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg().toBuffer();
    const result = await readCertificate(userId, collectionId, itemId, { mimeType: "image/jpeg", bytes: photo });
    assert.ok(result.ok);

    await acceptCertificateRead(userId, collectionId, itemId, result.proposal, []);
    assert.deepEqual(await getCopyCertificate(userId, collectionId, itemId), { expert: null, number: null, date: null, verdict: null });

    await acceptCertificateRead(userId, collectionId, itemId, result.proposal, ["status", "expert", "number", "date", "verdict"]);
    assert.deepEqual(await getCopyCertificate(userId, collectionId, itemId), {
      expert: "Mikulski",
      number: "12/2019",
      date: "2019-05-04",
      verdict: "with_remarks",
    });
    const copy = await prisma.item.findUniqueOrThrow({ where: { id: itemId }, select: { certificateStatusId: true } });
    assert.equal(copy.certificateStatusId, fotoattest);
  });

  it("re-checks a proposal sent back from the browser", async () => {
    const forged = {
      statusId: "another-collections-status",
      statusName: null,
      statusText: null,
      details: { expert: null, number: null, date: null, verdict: null },
      sources: {},
    };
    await assert.rejects(
      acceptCertificateRead(userId, collectionId, itemId, forged, ["status"]),
      /Certificate status not found/
    );
    await assert.rejects(
      acceptCertificateRead(
        userId,
        collectionId,
        itemId,
        { ...forged, statusId: null, details: { ...forged.details, verdict: "fake" as never } },
        ["verdict"]
      ),
      /verdict/
    );
  });

  it("refuses a file it does not take, and a blocked key, without calling the provider", async () => {
    const wrongType = await readCertificate(userId, collectionId, itemId, { mimeType: "text/plain", bytes: Buffer.from("x") });
    assert.equal(wrongType.ok, false);
    await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { enabled: false } });
    try {
      const off = await readCertificate(userId, collectionId, itemId, { mimeType: "application/pdf", bytes: PDF });
      assert.equal(off.ok, false);
      assert.match(off.ok ? "" : off.message, /switched off/);
    } finally {
      await prisma.aiSuggestionSettings.update({ where: { collectionId }, data: { enabled: true } });
    }
  });

  it("the copy form writes, clears and leaves alone the four details", async () => {
    await updateItem(userId, collectionId, itemId, {
      certificate: { expert: "  Dr.  Wilhelm ", number: "B-1", date: "2020-01-31", verdict: "genuine" },
    });
    assert.deepEqual(await getCopyCertificate(userId, collectionId, itemId), {
      expert: "Dr. Wilhelm",
      number: "B-1",
      date: "2020-01-31",
      verdict: "genuine",
    });
    // An update with no certificate leaves the details alone.
    await updateItem(userId, collectionId, itemId, { notes: "kept" });
    assert.equal((await getCopyCertificate(userId, collectionId, itemId)).expert, "Dr. Wilhelm");
    await updateItem(userId, collectionId, itemId, { certificate: { expert: null, number: null, date: null, verdict: null } });
    assert.deepEqual(await getCopyCertificate(userId, collectionId, itemId), { expert: null, number: null, date: null, verdict: null });
    await assert.rejects(updateItem(userId, collectionId, itemId, { certificate: { date: "2020-02-30" } }), /not a valid date/);
    // The column's CHECK holds the closed set even past the domain.
    await assert.rejects(prisma.item.update({ where: { id: itemId }, data: { certificateVerdict: "maybe" } }));
  });
});
