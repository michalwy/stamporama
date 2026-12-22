import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { decideAdmission, refusalCode, refusalFor } from "@/lib/auth-admission-rules";
import { GRANT_REFUSAL_REASONS } from "@/lib/auth-grant-rules";
import { isPlaceholderAddress, placeholderAddress } from "@/lib/auth-placeholder-address";

// Who an installation with an external provider lets in (#3479, ADR-0096 decision 4).

const verified = { email: "ann@example.com", emailVerified: true };

describe("the admission rule", () => {
  it("lets in whoever owns a collection here, or brings a grant to create one", () => {
    assert.deepEqual(decideAdmission({ arrival: verified, accountDeleted: false, ownsCollection: true, grant: null }), {
      admitted: true,
      ground: "collection",
    });
    assert.deepEqual(decideAdmission({ arrival: verified, accountDeleted: false, ownsCollection: false, grant: "good" }), {
      admitted: true,
      ground: "grant",
    });
    assert.deepEqual(decideAdmission({ arrival: verified, accountDeleted: false, ownsCollection: true, grant: "good" }), {
      admitted: true,
      ground: "collection",
    });
  });

  it("refuses everybody else", () => {
    assert.deepEqual(decideAdmission({ arrival: verified, accountDeleted: false, ownsCollection: false, grant: null }), {
      admitted: false,
      reason: "no-collection",
    });
    for (const grant of GRANT_REFUSAL_REASONS) {
      assert.deepEqual(decideAdmission({ arrival: verified, accountDeleted: false, ownsCollection: false, grant }), {
        admitted: false,
        reason: `grant-${grant}`,
      });
      assert.equal(decideAdmission({ arrival: verified, accountDeleted: false, ownsCollection: true, grant }).admitted, true, grant);
    }
  });

  it("refuses an address that is missing or not verified, whatever the ground", () => {
    for (const arrival of [
      { email: "ann@example.com", emailVerified: false },
      { email: null, emailVerified: true },
      { email: null, emailVerified: false },
    ]) {
      assert.deepEqual(decideAdmission({ arrival, accountDeleted: false, ownsCollection: true, grant: "good" }), {
        admitted: false,
        reason: "address-not-verified",
      });
    }
  });

  it("refuses somebody whose account is deleted, whatever else they bring", () => {
    for (const arrival of [verified, { email: null, emailVerified: false }]) {
      for (const ownsCollection of [true, false]) {
        for (const grant of [null, "good", ...GRANT_REFUSAL_REASONS] as const) {
          assert.deepEqual(decideAdmission({ arrival, accountDeleted: true, ownsCollection, grant }), {
            admitted: false,
            reason: "account-deleted",
          });
        }
      }
    }
  });

  it("explains its own refusals, and calls everything else a sign-in that did not complete", () => {
    const own = [
      "account-deleted",
      "no-collection",
      "address-not-verified",
      ...GRANT_REFUSAL_REASONS.map((reason) => `grant-${reason}` as const),
    ] as const;
    for (const refusal of own) assert.equal(refusalFor(refusalCode(refusal)), refusal);
    assert.equal(refusalCode("no-collection"), "no_collection");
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
