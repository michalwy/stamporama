import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  agentConversationAttachmentUrl,
  agentPhotoUrl,
  agentSaleAttachmentUrl,
} from "../../src/lib/agent-api/photo-url";

// The links an answer carries to a photo or an attached file (#3498): the instance's own address in
// front where one is configured, the bare path where none is.

const LINKS = [
  { name: "a photo", url: () => agentPhotoUrl("col 1", "p/1"), path: "/api/collections/col%201/photos/p%2F1/full" },
  {
    name: "a thumbnail",
    url: () => agentPhotoUrl("col 1", "p/1", "thumb"),
    path: "/api/collections/col%201/photos/p%2F1/thumb",
  },
  {
    name: "a conversation entry's file",
    url: () => agentConversationAttachmentUrl("col 1", "a/1"),
    path: "/api/collections/col%201/conversation-attachments/a%2F1",
  },
  {
    name: "a sale's file",
    url: () => agentSaleAttachmentUrl("col 1", "a/1"),
    path: "/api/collections/col%201/sale-attachments/a%2F1",
  },
];

describe("a link to a photo or an attached file", () => {
  let configured: string | undefined;

  beforeEach(() => {
    configured = process.env.BETTER_AUTH_URL;
  });

  afterEach(() => {
    if (configured === undefined) delete process.env.BETTER_AUTH_URL;
    else process.env.BETTER_AUTH_URL = configured;
  });

  for (const { name, url, path } of LINKS) {
    it(`carries the instance's address on ${name}, without a doubled slash`, () => {
      process.env.BETTER_AUTH_URL = "https://stamps.example/";
      assert.equal(url(), `https://stamps.example${path}`);
    });

    it(`is the bare path on ${name} where no address is configured`, () => {
      delete process.env.BETTER_AUTH_URL;
      assert.equal(url(), path);
      process.env.BETTER_AUTH_URL = "  ";
      assert.equal(url(), path);
    });
  }
});
