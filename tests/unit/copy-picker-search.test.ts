import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  appendCopyPickerSearchParams,
  copyPickerSearch,
  readCopyPickerSearchParams,
} from "../../src/lib/copy-picker-search";

// A copy picker's search box as the server is asked it (#2960) — built as the Copies list builds its own.

const vendors = [
  { id: "fi", abbreviation: "Fi" },
  { id: "mi", abbreviation: "Mi" },
];

describe("copyPickerSearch (#2960)", () => {
  it("is no search for an empty box, scope or not", () => {
    assert.deepEqual(copyPickerSearch("  ", vendors, ["fi"]), {});
  });

  it("sends a bare number as the text and as a catalogue number", () => {
    assert.deepEqual(copyPickerSearch("1244", vendors, undefined), { search: "1244", catalogNumber: "1244" });
  });

  it("resolves a typed catalogue prefix and keeps the scope beside it", () => {
    assert.deepEqual(copyPickerSearch("Mi 1244", vendors, ["fi", "mi"]), {
      search: "Mi 1244",
      catalogVendorId: "mi",
      catalogNumber: "1244",
      catalogScope: ["fi", "mi"],
    });
  });

  it("reads the number without an exact search's quotes, and sends the quotes on", () => {
    assert.deepEqual(copyPickerSearch('"1244"', vendors, undefined), {
      search: '"1244"',
      catalogNumber: "1244",
    });
  });

  it("writes the Copies list's parameter names", () => {
    const params = new URLSearchParams();
    appendCopyPickerSearchParams(params, copyPickerSearch("Fi 1244", vendors, ["fi"]));
    assert.equal(params.toString(), "search=Fi+1244&catalogVendorId=fi&catalogNumber=1244&catalogScope=fi");
  });
});

describe("readCopyPickerSearchParams (#2963)", () => {
  it("reads back what a picker wrote, as the Copies list's route reads it", () => {
    const params = new URLSearchParams();
    appendCopyPickerSearchParams(params, copyPickerSearch("Fi 1244", vendors, ["fi"]));
    assert.deepEqual(readCopyPickerSearchParams(params), {
      search: "Fi 1244",
      catalogVendorId: "fi",
      catalogNumber: "1244",
      catalogScope: ["fi"],
    });
  });

  it("takes an exact search's quotes off and says it was exact", () => {
    const params = new URLSearchParams();
    appendCopyPickerSearchParams(params, copyPickerSearch('"1244"', vendors, undefined));
    assert.deepEqual(readCopyPickerSearchParams(params), {
      search: "1244",
      searchExact: true,
      catalogNumber: "1244",
    });
  });

  it("is no search for an empty query string", () => {
    assert.deepEqual(readCopyPickerSearchParams(new URLSearchParams()), {});
  });
});
