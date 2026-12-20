import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  locationMemoryKey,
  readAddCopyDefaults,
  readLastLocation,
  writeAddCopyDefaults,
  writeLastLocation,
  type LocationMemory,
} from "../../src/app/c/[collectionSlug]/shared/add-copy-defaults";

// The remembered location is kept per use case (#3408): identification files tiles onto the scan
// pages, storing puts them into albums, and one shared memory let each undo the other.

const store = new Map<string, string>();
const g = globalThis as { window?: unknown };

beforeEach(() => {
  store.clear();
  g.window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
});

afterEach(() => {
  delete g.window;
});

const C = "col-1";
const LOCATIONS = [
  { id: "scan-pages", assignable: true },
  { id: "album-3", assignable: true },
  { id: "box", assignable: true },
  { id: "shelf", assignable: false },
];

describe("remembered location per use case", () => {
  it("keeps every use case under its own key", () => {
    const memories: LocationMemory[] = ["add", "identify", "store", "move"];
    assert.equal(new Set(memories.map(locationMemoryKey)).size, memories.length);
  });

  it("storing does not change what identification opens on", () => {
    writeLastLocation("identify", C, "scan-pages");
    writeLastLocation("store", C, "album-3");
    assert.equal(readLastLocation("identify", C, LOCATIONS), "scan-pages");
    assert.equal(readLastLocation("store", C, LOCATIONS), "album-3");
    assert.equal(readLastLocation("move", C, LOCATIONS), "");
  });

  it("stays per collection", () => {
    writeLastLocation("identify", C, "scan-pages");
    assert.equal(readLastLocation("identify", "col-2", LOCATIONS), "");
  });

  it("drops a remembered location that is gone or cannot hold copies", () => {
    writeLastLocation("identify", C, "deleted");
    assert.equal(readLastLocation("identify", C, LOCATIONS), "");
    writeLastLocation("store", C, "shelf");
    assert.equal(readLastLocation("store", C, LOCATIONS), "");
  });

  it("forgets on an empty write", () => {
    writeLastLocation("move", C, "box");
    writeLastLocation("move", C, "");
    assert.equal(readLastLocation("move", C, LOCATIONS), "");
  });

  it("keeps the pre-#3408 key for adding by hand, so its value carries over", () => {
    store.set(`stamporama:intake:locationId:${C}`, "box");
    assert.equal(readLastLocation("add", C, LOCATIONS), "box");
    assert.equal(readLastLocation("identify", C, LOCATIONS), "");
  });

  it("the copy form's defaults read and write the adding-by-hand memory only", () => {
    writeLastLocation("identify", C, "scan-pages");
    writeAddCopyDefaults(C, {
      conditionId: "",
      locationId: "box",
      disposition: { inCollection: true, forSale: false, forTrade: false },
    });
    assert.equal(readAddCopyDefaults(C, [], LOCATIONS).locationId, "box");
    assert.equal(readLastLocation("identify", C, LOCATIONS), "scan-pages");
  });
});
