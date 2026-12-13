import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  AGENT_FILE_LINK_DIRECTION,
  AGENT_FILE_LINK_KEY_BYTES,
  AGENT_FILE_LINK_PURPOSES,
  AGENT_FILE_LINK_REFUSALS,
  AGENT_FILE_LINK_TTL_MS,
  agentFileLinkExpiry,
  agentFileLinkPath,
  agentFileLinkRefusal,
  agentFileLinkUrl,
  agentFileLinkWrongDirection,
  isAgentFileLinkKey,
  isAgentFileLinkPurpose,
} from "../../src/lib/agent-file-link-rules";

// The rules of a one-time file link (#3107): its lifetime, its key's shape, its address and why a
// key opened nothing. The rows — minting, the single claim, the sweep — are driven against a
// database in `tests/integration/agent-api-catalogue-export.test.ts`.

describe("a file link's key", () => {
  it("is 256 bits, and a minted one has the shape the route checks for", () => {
    assert.equal(AGENT_FILE_LINK_KEY_BYTES, 32);
    for (let i = 0; i < 50; i++) {
      const key = randomBytes(AGENT_FILE_LINK_KEY_BYTES).toString("base64url");
      assert.equal(isAgentFileLinkKey(key), true, key);
    }
  });

  it("is not anything shorter, longer, padded or outside base64url", () => {
    const key = "A".repeat(43);
    assert.equal(isAgentFileLinkKey(key), true);
    for (const bad of ["", key.slice(1), `${key}A`, `${key.slice(1)}=`, `${key.slice(1)}/`, `${key.slice(1)}+`, `${key.slice(2)}..`, ` ${key.slice(1)}`]) {
      assert.equal(isAgentFileLinkKey(bad), false, JSON.stringify(bad));
    }
  });
});

describe("a file link's lifetime", () => {
  it("is a quarter of an hour from when it was made", () => {
    assert.equal(AGENT_FILE_LINK_TTL_MS, 15 * 60 * 1000);
    const made = new Date("2026-12-13T10:00:00.000Z");
    assert.equal(agentFileLinkExpiry(made).toISOString(), "2026-12-13T10:15:00.000Z");
  });
});

describe("a file link's address", () => {
  const key = "k".repeat(43);

  it("is outside /api/v1, which takes a token and nothing else", () => {
    assert.equal(agentFileLinkPath(key), `/api/files/${key}`);
    assert.ok(!agentFileLinkPath(key).startsWith("/api/v1"));
  });

  it("is absolute where the instance knows its address, and the bare path where it does not", () => {
    assert.equal(agentFileLinkUrl("https://stamps.example", key), `https://stamps.example/api/files/${key}`);
    assert.equal(agentFileLinkUrl(null, key), `/api/files/${key}`);
  });
});

describe("why a key opened nothing", () => {
  const later = new Date("2026-12-13T11:00:00.000Z");
  const earlier = new Date("2026-12-13T09:00:00.000Z");

  it("tells a link never minted from one followed already and one whose time ran out", () => {
    assert.equal(agentFileLinkRefusal(null), "unknown");
    assert.equal(agentFileLinkRefusal({ usedAt: earlier, expiresAt: later }), "used");
    assert.equal(agentFileLinkRefusal({ usedAt: null, expiresAt: earlier }), "expired");
    // Used and since expired reads as used: that is what happened to it first.
    assert.equal(agentFileLinkRefusal({ usedAt: earlier, expiresAt: earlier }), "used");
  });

  it("answers each with a status and a sentence saying what to do next", () => {
    assert.equal(AGENT_FILE_LINK_REFUSALS.unknown.status, 404);
    assert.equal(AGENT_FILE_LINK_REFUSALS.used.status, 410);
    assert.equal(AGENT_FILE_LINK_REFUSALS.expired.status, 410);
    for (const refusal of Object.values(AGENT_FILE_LINK_REFUSALS)) {
      assert.match(refusal.message, /Ask the tool/);
    }
  });
});

describe("a file link's purpose", () => {
  it("is one of a closed set", () => {
    assert.deepEqual([...AGENT_FILE_LINK_PURPOSES], ["catalogue_export", "import_upload", "import_result"]);
    assert.equal(isAgentFileLinkPurpose("catalogue_export"), true);
    assert.equal(isAgentFileLinkPurpose("import_upload"), true);
    assert.equal(isAgentFileLinkPurpose("anything_else"), false);
    assert.equal(isAgentFileLinkPurpose(null), false);
  });

  it("moves a file one way: only an import's upload link takes one (#3108)", () => {
    assert.deepEqual(AGENT_FILE_LINK_DIRECTION, {
      catalogue_export: "download",
      import_upload: "upload",
      import_result: "download",
    });
  });

  it("tells a request made the wrong way round which way the link works, and that it still does", () => {
    const sentToDownload = agentFileLinkWrongDirection("catalogue_export");
    assert.equal(sentToDownload.status, 405);
    assert.equal(sentToDownload.allow, "GET");
    assert.match(sentToDownload.message, /fetch it with a GET/);
    const fetchedUpload = agentFileLinkWrongDirection("import_upload");
    assert.equal(fetchedUpload.allow, "PUT, POST");
    assert.match(fetchedUpload.message, /curl -T/);
    for (const wrong of [sentToDownload, fetchedUpload]) assert.match(wrong.message, /still good/);
  });
});
