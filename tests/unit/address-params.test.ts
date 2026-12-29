import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addressWithParams } from "@/app/c/[collectionSlug]/shared/address-params";

describe("addressWithParams (#3759)", () => {
  const address = { pathname: "/c/main/purchases/p1", search: "?lot=l1&tiles=waiting" };

  it("changes the parameters it is asked to and keeps the others", () => {
    assert.equal(
      addressWithParams(address, (params) => params.delete("lot")),
      "/c/main/purchases/p1?tiles=waiting"
    );
    assert.equal(
      addressWithParams(address, (params) => params.set("tiles", "parked")),
      "/c/main/purchases/p1?lot=l1&tiles=parked"
    );
  });

  it("leaves no question mark behind an empty query", () => {
    assert.equal(
      addressWithParams(address, (params) => {
        params.delete("lot");
        params.delete("tiles");
      }),
      "/c/main/purchases/p1"
    );
  });

  it("adds a first parameter to a bare address", () => {
    assert.equal(
      addressWithParams({ pathname: "/c/main", search: "" }, (params) => params.set("tiles", "waiting")),
      "/c/main?tiles=waiting"
    );
  });
});
