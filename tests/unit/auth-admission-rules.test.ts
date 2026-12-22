import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { REFUSAL_CODES, decideAdmission, refusalFor } from "@/lib/auth-admission-rules";
import { isPlaceholderAddress, placeholderAddress } from "@/lib/auth-placeholder-address";

// Who an installation with an external provider lets in (#3479, ADR-0096 decision 4).

const verified = { email: "ann@example.com", emailVerified: true };

describe("the admission rule", () => {
  it("lets in whoever owns a collection here, or brings a grant to create one", () => {
    assert.deepEqual(decideAdmission({ arrival: verified, ownsCollection: true, bringsGrant: false }), {
      admitted: true,
      ground: "collection",
    });
    assert.deepEqual(decideAdmission({ arrival: verified, ownsCollection: false, bringsGrant: true }), {
      admitted: true,
      ground: "grant",
    });
    assert.deepEqual(decideAdmission({ arrival: verified, ownsCollection: true, bringsGrant: true }), {
      admitted: true,
      ground: "collection",
    });
  });

  it("refuses everybody else", () => {
    assert.deepEqual(decideAdmission({ arrival: verified, ownsCollection: false, bringsGrant: false }), {
      admitted: false,
      reason: "no-collection",
    });
  });

  it("refuses an address that is missing or not verified, whatever the ground", () => {
    for (const arrival of [
      { email: "ann@example.com", emailVerified: false },
      { email: null, emailVerified: true },
      { email: null, emailVerified: false },
    ]) {
      assert.deepEqual(decideAdmission({ arrival, ownsCollection: true, bringsGrant: true }), {
        admitted: false,
        reason: "address-not-verified",
      });
    }
  });

  it("explains its own refusals, and calls everything else a sign-in that did not complete", () => {
    assert.equal(refusalFor(REFUSAL_CODES["no-collection"]), "no-collection");
    assert.equal(refusalFor(REFUSAL_CODES["address-not-verified"]), "address-not-verified");
    for (const other of [null, undefined, "", "access_denied", "state_mismatch", "no-collection", "<b>"]) {
      assert.equal(refusalFor(other), "not-completed", String(other));
    }
  });
});

describe("the placeholder of an account without an address", () => {
  it("is different for each account, is no address, and is known for what it is", () => {
    assert.notEqual(placeholderAddress("one"), placeholderAddress("two"));
    assert.equal(placeholderAddress("AbC"), "abc@no-address.invalid");
    assert.ok(isPlaceholderAddress(placeholderAddress("AbC")));
    for (const real of ["ann@example.com", "no-address.invalid@example.com", "ann@xno-address.invalid", ""]) {
      assert.equal(isPlaceholderAddress(real), false, real);
    }
  });
});
