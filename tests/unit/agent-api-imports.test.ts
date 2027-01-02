import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  IMPORT_KINDS,
  IMPORT_KIND_TOOL,
  IMPORT_MAX_LINE_CHARS,
  IMPORT_MAX_ROWS,
  IMPORT_OUTCOMES,
  IMPORT_ROW_EXAMPLE,
  IMPORT_ROW_FIELDS,
  IMPORT_VERDICTS,
  MAX_IMPORT_LINE_CHARS,
  MAX_IMPORT_ROWS,
  catalogNumberImportConflict,
  changedSincePreview,
  checklistChangedSincePreview,
  checklistRowSpelling,
  colnectIdImportConflict,
  countImportRows,
  importApplyProblem,
  importApplyStep,
  importApplySteps,
  importChecklistStampsUnknown,
  importCurrencyMismatch,
  importDetailWithMade,
  importIssueFormatId,
  importUnknownValues,
  importFileLimits,
  importListStampText,
  importProblem,
  importResultFileName,
  importResultLine,
  importStampRefsDisagree,
  importStampUnknown,
  importTargetNamedTwice,
  isImportKind,
  issueImportConflict,
  issueRowSpelling,
  parseCatalogNumbersRow,
  parseChecklistRow,
  parseColnectIdRow,
  MAX_IMPORT_UNKNOWN_VALUES,
  stampAttributesKept,
  stampAttributesShown,
  stampAttributeStep,
  parseIssueFormatRow,
  parseIssueRow,
  parseIssueStampsRow,
  parsePriceRow,
  parseStampAttributesRow,
  parseStampNamesRow,
  parseStampVariantsRow,
  parseTranslationRow,
  priceAmountOf,
  readCatalogNumbersPayload,
  readChecklistPayload,
  readColnectIdPayload,
  readImportFile,
  readImportLinkSpec,
  readIssueFormatPayload,
  readIssuePayload,
  readIssueStampsPayload,
  readPricePayload,
  readStampAttributesPayload,
  readStampNamesPayload,
  readStampVariantsPayload,
  readTranslationPayload,
  sameVariantRun,
  simulateCatalogNumberRows,
  simulateColnectIdRows,
  simulateIssueRows,
  simulateVariantRows,
  stampNameStep,
  stampNamesKept,
  translationKept,
  type NumberSimCheck,
  type NumberSimRow,
  type ParsedImportRow,
} from "../../src/lib/agent-api/imports";
import type { DuplicateHolder } from "../../src/lib/agent-api/catalog-edits";

// The pure half of the file import (#3108): what a file is, how a row of each kind is read, how the
// rows of one file bear on each other, what the apply does with a row, and what a row reads back
// as. The operations, the upload and the links are driven end to end in
// `tests/integration/agent-api-imports.test.ts`.

const bytes = (text: string) => new TextEncoder().encode(text);

function row<R>(parsed: ParsedImportRow<R>): R {
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.reason);
  return parsed.row;
}

function reason<R>(parsed: ParsedImportRow<R>): string {
  assert.ok(!parsed.ok, "expected the row to be refused");
  return parsed.reason;
}

describe("an import's kind", () => {
  it("is one of the tools a file can stand in for", () => {
    assert.deepEqual([...IMPORT_KINDS], ["colnect_ids", "catalog_numbers", "prices", "checklists", "issues", "translations", "stamp_names", "issue_formats", "issue_stamps", "stamp_variants", "stamp_attributes"]);
    assert.equal(isImportKind("prices"), true);
    assert.equal(isImportKind("stamp_names"), true);
    assert.equal(isImportKind("issue_formats"), true);
    assert.equal(isImportKind("checklists"), true);
    assert.equal(isImportKind("issues"), true);
    assert.equal(isImportKind("copies"), false);
    assert.equal(isImportKind(undefined), false);
    assert.deepEqual(IMPORT_KIND_TOOL, {
      colnect_ids: "set_stamp_colnect_ids",
      catalog_numbers: "update_stamps",
      prices: "set_catalog_prices",
      checklists: "update_checklists",
      issues: "create_issues",
      translations: "set_translations",
      stamp_names: "update_stamp",
      issue_formats: "update_stamps",
      issue_stamps: "add_issue_stamps",
      stamp_variants: "add_stamp_variants",
      stamp_attributes: "update_stamp",
    });
  });

  it("decides how long a file and a line may be: a checklist row is a whole checklist, and fewer fit a preview (#3109)", () => {
    assert.deepEqual(importFileLimits(null), { maxRows: MAX_IMPORT_ROWS, maxLineChars: MAX_IMPORT_LINE_CHARS });
    for (const kind of ["colnect_ids", "catalog_numbers", "prices", "translations", "stamp_names", "issue_formats", "stamp_attributes"] as const) {
      assert.deepEqual(importFileLimits(kind), { maxRows: 10_000, maxLineChars: 2_000 }, kind);
    }
    // An issue's numbers may be listed one by one, in several catalogues (#3110).
    assert.deepEqual(importFileLimits("issues"), { maxRows: IMPORT_MAX_ROWS.issues, maxLineChars: 10_000 });
    for (const kind of ["issue_stamps", "stamp_variants"] as const) {
      assert.deepEqual(importFileLimits(kind), { maxRows: 10_000, maxLineChars: 10_000 }, kind);
    }
    assert.deepEqual(importFileLimits("checklists"), { maxRows: 500, maxLineChars: 100_000 });
    assert.deepEqual(Object.keys(IMPORT_MAX_ROWS).sort(), [...IMPORT_KINDS].sort());
    assert.deepEqual(Object.keys(IMPORT_MAX_LINE_CHARS).sort(), [...IMPORT_KINDS].sort());
  });

  it("has an example row that its own reader takes", () => {
    const fill = (example: string) => example.replace("cmb1x…", "cmb1x");
    assert.equal(parseColnectIdRow(fill(IMPORT_ROW_EXAMPLE.colnect_ids)).ok, true);
    assert.equal(parseCatalogNumbersRow(fill(IMPORT_ROW_EXAMPLE.catalog_numbers)).ok, true);
    assert.equal(parsePriceRow(fill(IMPORT_ROW_EXAMPLE.prices)).ok, true);
    // The checklists example is two rows: a change, "or, for a new one," a creation.
    const [change, creation] = IMPORT_ROW_EXAMPLE.checklists.split(" or, for a new one, ");
    assert.equal(parseChecklistRow(change).ok, true);
    assert.equal(parseChecklistRow(creation).ok, true);
    assert.equal(parseIssueRow(IMPORT_ROW_EXAMPLE.issues).ok, true);
    assert.equal(parseTranslationRow(IMPORT_ROW_EXAMPLE.translations).ok, true);
    assert.equal(parseStampNamesRow(fill(IMPORT_ROW_EXAMPLE.stamp_names)).ok, true);
    assert.equal(parseIssueFormatRow(fill(IMPORT_ROW_EXAMPLE.issue_formats)).ok, true);
    assert.equal(parseIssueStampsRow(IMPORT_ROW_EXAMPLE.issue_stamps).ok, true);
    assert.equal(parseStampVariantsRow(fill(IMPORT_ROW_EXAMPLE.stamp_variants)).ok, true);
    assert.equal(parseStampAttributesRow(fill(IMPORT_ROW_EXAMPLE.stamp_attributes)).ok, true);
  });
});

describe("an uploaded file", () => {
  it("is its non-blank lines, each with the number an editor shows for it", () => {
    const read = readImportFile(bytes('\n{"a":1}\r\n\r\n  {"b":2}  \n'));
    assert.deepEqual(read, { ok: true, rows: [{ line: 2, raw: '{"a":1}' }, { line: 4, raw: '{"b":2}' }] });
  });

  it("is read past a byte-order mark and with any line ending", () => {
    const read = readImportFile(bytes('﻿{"a":1}\r{"b":2}'));
    assert.deepEqual(read, { ok: true, rows: [{ line: 1, raw: '{"a":1}' }, { line: 2, raw: '{"b":2}' }] });
  });

  it("is refused whole when it is not text, has no rows, or a line is too long to be a row", () => {
    const notText = readImportFile(new Uint8Array([0xff, 0xfe, 0x00, 0x41]));
    assert.equal(notText.ok, false);
    assert.match(notText.ok ? "" : notText.reason, /not UTF-8 text/);

    const empty = readImportFile(bytes("\n \n\r\n"));
    assert.deepEqual(empty.ok ? null : empty.status, 400);
    assert.match(empty.ok ? "" : empty.reason, /no rows/);

    const long = readImportFile(bytes(`{"a":1}\n${"x".repeat(MAX_IMPORT_LINE_CHARS + 1)}\n`));
    assert.match(long.ok ? "" : long.reason, /^Line 2 is 2001 characters long/);
    assert.equal(readImportFile(bytes("x".repeat(MAX_IMPORT_LINE_CHARS))).ok, true);
  });

  it("is measured by its kind's limits when it is given them (#3109)", () => {
    const limits = { maxRows: 2, maxLineChars: 20 };
    assert.equal(readImportFile(bytes('{"a":1}\n{"a":2}\n'), limits).ok, true);
    const over = readImportFile(bytes('{"a":1}\n{"a":2}\n{"a":3}\n'), limits);
    assert.deepEqual(over.ok ? null : over.status, 413);
    assert.match(over.ok ? "" : over.reason, /more than 2 rows; one import of this kind takes at most 2/);
    const long = readImportFile(bytes(`{"a":"${"x".repeat(20)}"}\n`), limits);
    assert.match(long.ok ? "" : long.reason, /at most 20 characters/);
    // A line no other kind would take is a row of a checklists file.
    const checklistLine = `{"checklistId":"c","set":[${Array.from({ length: 400 }, (_, i) => `"stamp${i}"`).join(",")}]}`;
    assert.equal(readImportFile(bytes(checklistLine)).ok, false);
    assert.equal(readImportFile(bytes(checklistLine), importFileLimits("checklists")).ok, true);
  });

  it("carries at most ten thousand rows", () => {
    assert.equal(MAX_IMPORT_ROWS, 10_000);
    const full = `${'{"a":1}\n'.repeat(MAX_IMPORT_ROWS)}`;
    const read = readImportFile(bytes(full));
    assert.equal(read.ok && read.rows.length, MAX_IMPORT_ROWS);
    const over = readImportFile(bytes(`${full}{"a":1}\n`));
    assert.deepEqual(over.ok ? null : over.status, 413);
    assert.match(over.ok ? "" : over.reason, /more than 10000 rows/);
  });
});

describe("how a row names its stamp", () => {
  it("is by its id, by its short number, or by both", () => {
    assert.deepEqual(row(parseColnectIdRow('{"stampId":" s1 ","colnectId":"5"}')), { stampId: "s1", stampNo: null, colnectId: "5" });
    assert.deepEqual(row(parseColnectIdRow('{"stampNo":123,"colnectId":"5"}')), { stampId: null, stampNo: 123, colnectId: "5" });
    assert.deepEqual(row(parseColnectIdRow('{"stampNo":"st 123","colnectId":"5"}')).stampNo, 123);
    assert.deepEqual(row(parseColnectIdRow('{"stampNo":"123","colnectId":"5"}')).stampNo, 123);
    assert.deepEqual(row(parseColnectIdRow('{"stampId":"s1","stampNo":7,"colnectId":"5"}')), { stampId: "s1", stampNo: 7, colnectId: "5" });
  });

  it("is never by a catalogue number, and never by nothing", () => {
    assert.match(reason(parseColnectIdRow('{"colnectId":"5"}')), /names no stamp.*A catalogue number does not name a stamp in a file/);
    assert.match(reason(parseColnectIdRow('{"stamp":"Mi 301","colnectId":"5"}')), /"stamp" is not a field of a colnect_ids row/);
    assert.match(reason(parseColnectIdRow('{"stampNo":"Mi 301","colnectId":"5"}')), /"stampNo" must be/);
    assert.match(reason(parseColnectIdRow('{"stampNo":0,"colnectId":"5"}')), /"stampNo" must be/);
    assert.match(reason(parseColnectIdRow('{"stampNo":1.5,"colnectId":"5"}')), /"stampNo" must be/);
    assert.match(reason(parseColnectIdRow('{"stampId":12,"colnectId":"5"}')), /"stampId" must be/);
    assert.match(reason(parseColnectIdRow('{"stampId":"  ","colnectId":"5"}')), /"stampId" must be/);
  });
});

describe("a line that is not a row", () => {
  it("is refused with the row's spelling", () => {
    assert.match(reason(parseColnectIdRow("stampId,colnectId")), /The line is not JSON/);
    assert.match(reason(parseColnectIdRow('["s1","5"]')), /not a JSON object/);
    assert.match(reason(parseColnectIdRow("null")), /not a JSON object/);
    assert.match(reason(parsePriceRow('"x"')), /not a JSON object.*"edition"/);
  });

  it("is refused for a field its kind does not have, so a misspelt one is never read as absent", () => {
    assert.match(reason(parseColnectIdRow('{"stampId":"s1","colnectID":"5"}')), /"colnectID" is not a field of a colnect_ids row/);
    assert.match(reason(parsePriceRow('{"stampId":"s1","edition":"E","condition":"MNH","amount":"1","certficate":"x"}')), /"certficate" is not a field/);
    assert.match(reason(parseCatalogNumbersRow('{"stampId":"s1","catalogNumbers":["Mi: 1"],"issueFormat":"x"}')), /"issueFormat" is not a field/);
  });

  it("is read past the export's own `kind` tag", () => {
    assert.equal(parseColnectIdRow('{"kind":"stamp","stampId":"s1","colnectId":"5"}').ok, true);
    assert.deepEqual(Object.keys(IMPORT_ROW_FIELDS).sort(), [...IMPORT_KINDS].sort());
  });
});

describe("a colnect_ids row", () => {
  it("reads the ID as `set_stamp_colnect_id` does: a number, or the stamp's Colnect address", () => {
    assert.equal(row(parseColnectIdRow('{"stampId":"s1","colnectId":1133075}')).colnectId, "1133075");
    assert.equal(row(parseColnectIdRow('{"stampId":"s1","colnectId":" 1133075 "}')).colnectId, "1133075");
    assert.equal(
      row(parseColnectIdRow('{"stampId":"s1","colnectId":"https://colnect.com/en/stamps/stamp/1133075-Something"}')).colnectId,
      "1133075"
    );
    // The tool's reading is not a validator of what Colnect has: only an address without an ID names nothing.
    assert.match(
      reason(parseColnectIdRow('{"stampId":"s1","colnectId":"https://colnect.com/en/stamps/list"}')),
      /"colnectId" must be a Colnect item-ID/
    );
    assert.match(reason(parseColnectIdRow('{"stampId":"s1","colnectId":true}')), /"colnectId" must be the Colnect item-ID/);
  });

  it("never clears one", () => {
    for (const line of ['{"stampId":"s1"}', '{"stampId":"s1","colnectId":null}']) {
      assert.match(reason(parseColnectIdRow(line)), /has no "colnectId".*set_stamp_colnect_id.*clear/);
    }
  });
});

describe("a catalog_numbers row", () => {
  it("is the stamp's number in each catalogue named, as `update_stamp` spells them", () => {
    assert.deepEqual(row(parseCatalogNumbersRow('{"stampId":"s1","catalogNumbers":[" Mi: 124a ","Fi: 456"]}')), {
      stampId: "s1",
      stampNo: null,
      entries: ["Mi: 124a", "Fi: 456"],
    });
  });

  it("is refused without a list of entries", () => {
    for (const value of ['"Mi: 124a"', "[]", '{"Mi":"124a"}', '["Mi: 1", 5]', '["Mi: 1", " "]', "null"]) {
      assert.match(reason(parseCatalogNumbersRow(`{"stampId":"s1","catalogNumbers":${value}}`)), /"catalogNumbers" must be a list/, value);
    }
    assert.match(reason(parseCatalogNumbersRow('{"stampId":"s1"}')), /"catalogNumbers" must be a list/);
  });
});

describe("a prices row", () => {
  const cell = '"stampId":"s1","edition":"Michel 2024","condition":"MNH"';

  it("is a cell and its figure, as the export writes a price", () => {
    assert.deepEqual(row(parsePriceRow(`{${cell},"amount":"12,5","currency":"EUR"}`)), {
      stampId: "s1",
      stampNo: null,
      edition: "Michel 2024",
      condition: "MNH",
      certificate: null,
      format: null,
      amount: 12.5,
      text: "12.50",
      currency: "EUR",
      unsettled: false,
    });
    const full = row(parsePriceRow(`{${cell},"certificate":"Signed","format":"Pair","amount":3,"unsettled":true}`));
    assert.deepEqual([full.certificate, full.format, full.text, full.unsettled], ["Signed", "Pair", "3.00", true]);
    assert.equal(row(parsePriceRow(`{${cell},"amount":0}`)).text, "0.00");
  });

  it("takes a mark where the catalogue gives no price, by its name", () => {
    const marked = row(parsePriceRow(`{${cell},"mark":"nonexistent"}`));
    assert.deepEqual([marked.amount, marked.text], ["nonexistent", "nonexistent"]);
    assert.equal(row(parsePriceRow(`{${cell},"mark":"undeterminable"}`)).text, "undeterminable");
    // The grid's own spellings of a mark are a price cell's, so `amount` takes them too.
    assert.equal(row(parsePriceRow(`{${cell},"amount":"-"}`)).text, "nonexistent");
    assert.match(reason(parsePriceRow(`{${cell},"mark":"-"}`)), /"mark" must be "nonexistent"/);
  });

  it("carries exactly one of a figure and a mark, and never empties a cell", () => {
    assert.match(reason(parsePriceRow(`{${cell}}`)), /exactly one of "amount".*clear_catalog_prices/);
    assert.match(reason(parsePriceRow(`{${cell},"amount":null}`)), /exactly one of "amount"/);
    assert.match(reason(parsePriceRow(`{${cell},"amount":"1","mark":"nonexistent"}`)), /exactly one of "amount"/);
  });

  it("is refused for a figure the grid would refuse", () => {
    assert.match(reason(parsePriceRow(`{${cell},"amount":"-5"}`)), /is not an amount/);
    assert.match(reason(parsePriceRow(`{${cell},"amount":"abc"}`)), /is not an amount/);
    assert.match(reason(parsePriceRow(`{${cell},"amount":"100000000"}`)), /more than a catalogue price can hold/);
    assert.match(reason(parsePriceRow(`{${cell},"amount":true}`)), /"amount" must be a figure/);
  });

  it("is refused without its edition or its condition, and for an axis that is not text", () => {
    assert.match(reason(parsePriceRow('{"stampId":"s1","condition":"MNH","amount":"1"}')), /has no "edition"/);
    assert.match(reason(parsePriceRow('{"stampId":"s1","edition":"E","amount":"1"}')), /has no "condition"/);
    assert.match(reason(parsePriceRow(`{${cell},"amount":"1","format":5}`)), /"format" must be text/);
    assert.match(reason(parsePriceRow(`{${cell},"amount":"1","unsettled":"yes"}`)), /"unsettled" must be true or false/);
    assert.equal(row(parsePriceRow(`{${cell},"amount":"1","certificate":null,"format":null}`)).format, null);
  });
});

describe("the walk of a colnect_ids file", () => {
  const holders = new Map([
    ["100", ["A"]],
    ["200", ["B"]],
  ]);
  const at = (line: number, stampId: string, colnectId: string, current: string | null) => ({ line, stampId, colnectId, current });

  it("writes a free ID, leaves a stamp that has it alone, and stops at an ID another stamp has", () => {
    const walked = simulateColnectIdRows([at(1, "C", "300", null), at(2, "A", "100", "100"), at(3, "D", "200", null)], holders);
    assert.deepEqual(walked.map((verdict) => verdict.status), ["write", "unchanged", "conflict"]);
    assert.deepEqual(walked[2].holders, [{ stampId: "B" }]);
  });

  it("gives an ID two lines want to the first", () => {
    const walked = simulateColnectIdRows([at(4, "C", "300", null), at(9, "D", "300", null)], holders);
    assert.deepEqual(walked.map((verdict) => verdict.status), ["write", "conflict"]);
    assert.deepEqual(walked[1].holders, [{ stampId: "C", line: 4 }]);
  });

  it("frees the ID a stamp is moved off for a later line, and only for a later one", () => {
    // A moves from 100 to 150, then D takes 100: fine in this order…
    const freed = simulateColnectIdRows([at(1, "A", "150", "100"), at(2, "D", "100", null)], holders);
    assert.deepEqual(freed.map((verdict) => verdict.status), ["write", "write"]);
    // …and a conflict the other way round, which names the line that would have freed it.
    const early = simulateColnectIdRows([at(1, "D", "100", null), at(2, "A", "150", "100")], holders);
    assert.deepEqual(early.map((verdict) => verdict.status), ["conflict", "write"]);
    assert.deepEqual(early[0].holders, [{ stampId: "A", laterLine: 2 }]);
  });

  it("does not free an ID on the strength of a row that was itself a conflict", () => {
    // A wants B's ID (a conflict), so A still holds 100 when D asks for it.
    const walked = simulateColnectIdRows([at(1, "A", "200", "100"), at(2, "D", "100", null)], holders);
    assert.deepEqual(walked.map((verdict) => verdict.status), ["conflict", "conflict"]);
  });

  it("words a conflict as the tool does, and says which line took or would free the ID", () => {
    const describe = (stampId: string) => ({ stampId, name: `Stamp ${stampId}`, catalogNumbers: ["Mi 1"] });
    const held = colnectIdImportConflict("200", [{ stampId: "B" }], describe);
    assert.match(held.reason, /^Colnect item-ID 200 already belongs to "Stamp B" \(Mi 1, id B\)\./);
    assert.deepEqual(held.accepted, ["B"]);
    assert.match(colnectIdImportConflict("300", [{ stampId: "C", line: 4 }], describe).reason, /Line 4 of this file gives it to that stamp first\.$/);
    assert.match(
      colnectIdImportConflict("100", [{ stampId: "A", laterLine: 2 }], describe).reason,
      /Line 2 of this file moves that stamp to another ID.*put that line before this one\.$/
    );
  });
});

describe("the walk of a catalog_numbers file", () => {
  const stamp = (stampId: string): DuplicateHolder => ({ stampId, name: `Stamp ${stampId}`, issueName: "Series", issueYear: 1950 });
  const check = (number: string, holders: string[], changed = true): NumberSimCheck => ({
    catalogVendorId: "mi",
    identityKey: `mi/PL/${number}`,
    label: `Mi·PL ${number}`,
    holders: holders.map(stamp),
    changed,
  });
  const at = (line: number, stampId: string, checks: NumberSimCheck[]): NumberSimRow => ({ line, self: stamp(stampId), checks });

  it("writes a free number, leaves an unchanged row alone, and stops at a number another stamp has", () => {
    const walked = simulateCatalogNumberRows([
      at(1, "A", [check("10", [])]),
      at(2, "B", [check("20", [], false)]),
      at(3, "C", [check("30", ["Z"])]),
    ]);
    assert.deepEqual(walked.map((verdict) => verdict.status), ["write", "unchanged", "conflict"]);
    assert.deepEqual(walked[2].conflicts, [{ label: "Mi·PL 30", holders: [stamp("Z")], laterLines: [] }]);
  });

  it("refuses a number the stamp already has when another stamp has it too — the single call's rule", () => {
    const walked = simulateCatalogNumberRows([at(1, "A", [check("10", ["Z"], false)])]);
    assert.equal(walked[0].status, "conflict");
  });

  it("gives a number two lines want to the first", () => {
    const walked = simulateCatalogNumberRows([at(1, "A", [check("10", [])]), at(2, "B", [check("10", [])])]);
    assert.deepEqual(walked.map((verdict) => verdict.status), ["write", "conflict"]);
    assert.deepEqual(walked[1].conflicts[0].holders, [stamp("A")]);
  });

  it("writes a run renumbered from its far end, and stops one renumbered from its near end", () => {
    // 10 → 11 → 12: C holds 12, B holds 11, A holds 10. Far end first: every row is free in turn.
    const farFirst = simulateCatalogNumberRows([
      at(1, "C", [check("13", [])]),
      at(2, "B", [check("12", ["C"])]),
      at(3, "A", [check("11", ["B"])]),
    ]);
    assert.deepEqual(farFirst.map((verdict) => verdict.status), ["write", "write", "write"]);

    const nearFirst = simulateCatalogNumberRows([
      at(1, "A", [check("11", ["B"])]),
      at(2, "B", [check("12", ["C"])]),
      at(3, "C", [check("13", [])]),
    ]);
    assert.deepEqual(nearFirst.map((verdict) => verdict.status), ["conflict", "conflict", "write"]);
    assert.deepEqual(nearFirst[0].conflicts[0].laterLines, [2]);
    assert.deepEqual(nearFirst[1].conflicts[0].laterLines, [3]);
  });

  it("frees only the catalogue a row renumbers", () => {
    const fi = (number: string, holders: string[]): NumberSimCheck => ({ ...check(number, holders), catalogVendorId: "fi", identityKey: `fi//${number}`, label: `Fi ${number}` });
    // B is renumbered in Michel only, so the Fischer number it holds is still B's.
    const walked = simulateCatalogNumberRows([at(1, "B", [check("12", [])]), at(2, "A", [fi("7", ["B"])])]);
    assert.deepEqual(walked.map((verdict) => verdict.status), ["write", "conflict"]);
  });

  it("does not free a number on the strength of a row that was itself a conflict", () => {
    const walked = simulateCatalogNumberRows([at(1, "B", [check("30", ["Z"])]), at(2, "A", [check("11", ["B"])])]);
    assert.deepEqual(walked.map((verdict) => verdict.status), ["conflict", "conflict"]);
  });

  it("words a conflict as the tool does, and says which lines would free the number", () => {
    const plain = catalogNumberImportConflict([{ label: "Mi·PL 30", holders: [stamp("Z")], laterLines: [] }]);
    assert.match(plain.reason, /^Mi·PL 30 is already "Stamp Z" in Series, 1950 \(id Z\)\. Nothing was written\./);
    assert.deepEqual(plain.accepted, ["Z"]);
    const later = catalogNumberImportConflict([{ label: "Mi·PL 11", holders: [stamp("B")], laterLines: [2] }]);
    assert.match(later.reason, /Line 2 of this file renumbers that stamp.*put that line before this one\.$/);
  });
});

describe("what the apply does with a row", () => {
  it("writes a target still as the preview saw it", () => {
    assert.equal(importApplyStep({ now: null, before: null, wanted: "5" }), "write");
    assert.equal(importApplyStep({ now: "4", before: "4", wanted: "5" }), "write");
  });

  it("leaves a target that already holds the value, so no row is written twice", () => {
    assert.equal(importApplyStep({ now: "5", before: "4", wanted: "5" }), "unchanged");
    assert.equal(importApplyStep({ now: "5", before: null, wanted: "5" }), "unchanged");
  });

  it("leaves a target that has changed since the preview", () => {
    assert.equal(importApplyStep({ now: "9", before: "4", wanted: "5" }), "changed_since_preview");
    assert.equal(importApplyStep({ now: null, before: "4", wanted: "5" }), "changed_since_preview");
    assert.equal(importApplyStep({ now: "9", before: null, wanted: "5" }), "changed_since_preview");
    assert.match(changedSincePreview("The cell", null, "9"), /held nothing at the preview and holds "9" now/);
  });

  it("judges values written together as one: any that changed stops the row", () => {
    const mi = { now: "10", before: "10", wanted: "11" };
    assert.equal(importApplySteps([mi, { now: "7", before: "7", wanted: "8" }]), "write");
    assert.equal(importApplySteps([{ ...mi, now: "11" }, { now: "8", before: "7", wanted: "8" }]), "unchanged");
    // One already as wanted and one still as previewed: there is something left to write.
    assert.equal(importApplySteps([{ ...mi, now: "11" }, { now: "7", before: "7", wanted: "8" }]), "write");
    assert.equal(importApplySteps([mi, { now: "9", before: "7", wanted: "8" }]), "changed_since_preview");
  });

  it("reads a stored price back as the figure or the mark it writes", () => {
    assert.equal(priceAmountOf("12.50"), 12.5);
    assert.equal(priceAmountOf("0.00"), 0);
    assert.equal(priceAmountOf("nonexistent"), "nonexistent");
  });
});

describe("what the apply reads back of a row", () => {
  it("is the kind's payload, and nothing for a row that is not one", () => {
    const colnect = { stampId: "s1", colnectId: "5", before: null };
    assert.deepEqual(readColnectIdPayload(colnect), colnect);
    assert.equal(readColnectIdPayload({ ...colnect, before: 5 }), null);
    assert.equal(readColnectIdPayload(null), null);
    assert.equal(readColnectIdPayload([colnect]), null);

    const numbers = { stampId: "s1", entries: ["Mi: 11"], numbers: [{ catalogVendorId: "mi", number: "11", before: "10" }] };
    assert.deepEqual(readCatalogNumbersPayload(numbers), numbers);
    assert.equal(readCatalogNumbersPayload({ ...numbers, numbers: [{ catalogVendorId: "mi", number: 11, before: "10" }] }), null);
    assert.equal(readCatalogNumbersPayload({ ...numbers, entries: "Mi: 11" }), null);

    const price = {
      stampId: "s1",
      editionId: "e1",
      conditionId: "c1",
      certificateStatusId: null,
      formatId: "f1",
      unsettled: false,
      text: "12.50",
      before: "nonexistent",
    };
    assert.deepEqual(readPricePayload(price), price);
    assert.equal(readPricePayload({ ...price, unsettled: "no" }), null);
    assert.equal(readPricePayload({ ...price, editionId: undefined }), null);
  });

  it("is the import a link was made for, and its kind where the link says it", () => {
    assert.deepEqual(readImportLinkSpec({ importId: "i1", extra: true }), { importId: "i1", kind: null });
    assert.deepEqual(readImportLinkSpec({ importId: "i1", kind: "checklists" }), { importId: "i1", kind: "checklists" });
    assert.deepEqual(readImportLinkSpec({ importId: "i1", kind: "nonsense" }), { importId: "i1", kind: null });
    assert.equal(readImportLinkSpec({ importId: "" }), null);
    assert.equal(readImportLinkSpec({}), null);
    assert.equal(readImportLinkSpec("i1"), null);
  });
});

describe("a checklists row (#3109)", () => {
  it("is one entry of update_checklists: its fields under that tool's names, its stamps by id or short number", () => {
    const change = row(
      parseChecklistRow(
        '{"kind":"checklist","checklistId":"c1","name":"Basic set","names":{"de":"Grundsatz","pl":"Podstawowy"},"clearNames":["en"],"type":"standard","add":["s1",345],"remove":[346]}'
      )
    );
    assert.deepEqual(change.body, {
      checklist_id: "c1",
      name: "Basic set",
      type: "standard",
      names: ["de: Grundsatz", "pl: Podstawowy"],
      clear_names: ["en"],
      add: ["s1", "st 345"],
      remove: ["st 346"],
    });
    assert.deepEqual(change.lists, { add: [{ stampId: "s1" }, { stampNo: 345 }], remove: [{ stampNo: 346 }] });

    const creation = row(parseChecklistRow('{"issueId":"i1","name":"Imperforate","stamps":[" s2 "]}'));
    assert.deepEqual(creation.body, { issue_id: "i1", name: "Imperforate", stamps: ["s2"] });
    assert.deepEqual(creation.lists, { stamps: [{ stampId: "s2" }] });

    const spanning = row(parseChecklistRow('{"spanning":true,"name":"Grosik","set":null}'));
    assert.deepEqual(spanning, { body: { spanning: true, name: "Grosik" }, lists: {} });
  });

  it("refuses a field that is not one, a value of the wrong kind, and a list that names nothing", () => {
    assert.match(reason(parseChecklistRow('{"checklistId":"c1","stampIds":["s1"]}')), /"stampIds" is not a field of a checklists row/);
    assert.match(reason(parseChecklistRow('{"checklistId":7,"add":["s1"]}')), /"checklistId" must be text/);
    assert.match(reason(parseChecklistRow('{"spanning":"true","name":"x"}')), /"spanning" must be true or false/);
    assert.match(reason(parseChecklistRow('{"checklistId":"c1","names":["de: x"]}')), /"names" must be an object/);
    assert.match(reason(parseChecklistRow('{"checklistId":"c1","names":{"de":null}}')), /name the language in "clearNames"/);
    assert.match(reason(parseChecklistRow('{"checklistId":"c1","clearNames":"de"}')), /"clearNames" must be a list of languages/);
    assert.match(reason(parseChecklistRow('{"checklistId":"c1","add":"s1"}')), /"add" must be a list of stamps/);
    assert.match(reason(parseChecklistRow('{"checklistId":"c1","add":["s1",{"stampNo":3}]}')), /which names no stamp/);
    assert.match(reason(parseChecklistRow('{"checklistId":"c1","add":["s1",-3]}')), /which names no stamp/);
    assert.match(reason(parseChecklistRow('{"checklistId":"c1","add":["Mi 12", ""]}')), /which names no stamp/);
  });

  it("refuses an empty list rather than read it as an order to empty the checklist", () => {
    assert.match(reason(parseChecklistRow('{"checklistId":"c1","set":[]}')), /"set" is an empty list.*name them in "remove"/);
    assert.match(reason(parseChecklistRow('{"checklistId":"c1","remove":[]}')), /"remove" is an empty list\. Leave the field out\.$/);
  });

  it("names a list's stamp in a sentence as it was sent", () => {
    assert.equal(importListStampText({ stampId: "s1" }), "s1");
    assert.equal(importListStampText({ stampNo: 12 }), "st 12");
    assert.match(
      importChecklistStampsUnknown("add", [{ stampId: "gone" }, { stampNo: 9 }]),
      /^"add" names "gone", st 9, which are no stamps of this collection\./
    );
    assert.match(importChecklistStampsUnknown("set", [{ stampNo: 9 }]), /which is no stamp of this collection/);
  });

  it("respells the tool's own sentences in a row's field names", () => {
    assert.equal(
      checklistRowSpelling(
        "An entry with `checklist_id` changes that checklist: it takes no `issue_id`, `spanning` or `stamps`. Put stamps on it with `add` or `set`; leave `checklist_id` out to make a new one."
      ),
      "An entry with `checklistId` changes that checklist: it takes no `issueId`, `spanning` or `stamps`. Put stamps on it with `add` or `set`; leave `checklistId` out to make a new one."
    );
    assert.equal(
      checklistRowSpelling("A new checklist names its issue with `issue_id`, or says `spanning=true` for one spanning issues — one of the two."),
      'A new checklist names its issue with `issueId`, or says `"spanning": true` for one spanning issues — one of the two.'
    );
    assert.equal(
      checklistRowSpelling('A new checklist needs a `name`. Write it as "checklist_id=ck1\\nname=Basic set", or a new one "issue_id=is1".'),
      `A new checklist needs a \`name\`. Write it as ${IMPORT_ROW_EXAMPLE.checklists}.`
    );
    assert.equal(checklistRowSpelling('The language "xx" is both in "names" and in "clear_names".'), 'The language "xx" is both in "names" and in "clearNames".');
  });

  it("reads back what the apply writes — a change only with the checklist the preview found", () => {
    const expect = { name: "Basic", type: "standard", names: { de: "Grund" }, stampIds: ["s1"] };
    const change = { kind: "change", checklistId: "c1", add: ["s2"], translations: { pl: { name: null } }, expect };
    assert.deepEqual(readChecklistPayload({ update: change }), { update: change });
    const creation = { kind: "create", issueId: null, name: "New", stampIds: ["s1"], type: "specialised" };
    assert.deepEqual(readChecklistPayload({ update: creation }), { update: creation });

    // A change that lost what the preview found would be written over whatever is there now.
    assert.equal(readChecklistPayload({ update: { kind: "change", checklistId: "c1", add: ["s2"] } }), null);
    assert.equal(readChecklistPayload({ update: { ...change, expect: { ...expect, stampIds: "s1" } } }), null);
    assert.equal(readChecklistPayload({ update: { ...change, add: [1] } }), null);
    assert.equal(readChecklistPayload({ update: { ...creation, name: undefined } }), null);
    assert.equal(readChecklistPayload({ update: { ...creation, type: "fancy" } }), null);
    assert.equal(readChecklistPayload({ update: { kind: "delete", checklistId: "c1" } }), null);
    assert.equal(readChecklistPayload({ stampId: "s1", colnectId: "5", before: null }), null);
    assert.equal(readChecklistPayload(null), null);
  });

  it("says a checklist changed since the preview, by its name", () => {
    assert.equal(
      checklistChangedSincePreview("Basic set"),
      'The checklist "Basic set" has changed since the preview — its name, type, translated names or stamps — so the row was left alone. Preview a new import to decide on what is there now.'
    );
  });
});

describe("what a row reads back as", () => {
  const stored = { line: 7, status: "write", reason: null, detail: '{"stampId":"s1","stampNo":3,"colnectId":"5"}', outcome: null, outcomeReason: null };

  it("is a line of the result file: its line, its verdict, what it writes and — once applied — what was done", () => {
    assert.equal(importResultLine(stored), '{"line":7,"status":"write","stampId":"s1","stampNo":3,"colnectId":"5"}\n');
    assert.equal(
      importResultLine({ ...stored, outcome: "changed_since_preview", outcomeReason: "It changed." }),
      '{"line":7,"status":"write","stampId":"s1","stampNo":3,"colnectId":"5","outcome":"changed_since_preview","outcomeReason":"It changed."}\n'
    );
    assert.equal(
      importResultLine({ line: 8, status: "refused", reason: "The line is not JSON.", detail: "{}", outcome: null, outcomeReason: null }),
      '{"line":8,"status":"refused","reason":"The line is not JSON."}\n'
    );
    assert.equal(
      importResultLine({ line: 9, status: null, reason: null, detail: null, outcome: null, outcomeReason: null }),
      '{"line":9,"status":"not_previewed"}\n'
    );
    assert.equal(importResultLine({ ...stored, detail: "not json" }), '{"line":7,"status":"write"}\n');
    assert.equal(importResultFileName(new Date("2026-12-13T08:05:59Z")), "import-result-20261213-0805.jsonl");
  });

  it("is a problem with the ids its reason names", () => {
    const conflict = { ...stored, status: "conflict", reason: "Taken.", detail: '{"stampId":"s1","accepted":["s9",4]}' };
    assert.deepEqual(importProblem(conflict), { line: 7, status: "conflict", reason: "Taken.", accepted: ["s9"] });
    assert.deepEqual(importProblem({ ...stored, status: "refused", reason: "No.", detail: "{}" }), { line: 7, status: "refused", reason: "No." });
    assert.deepEqual(importApplyProblem({ ...stored, outcome: "refused", outcomeReason: "Held." }), { line: 7, outcome: "refused", reason: "Held." });
  });

  it("is counted under every verdict and every outcome, a zero stated", () => {
    assert.deepEqual(countImportRows([{ value: "write", count: 3 }, { value: "conflict", count: 1 }, { value: null, count: 9 }], IMPORT_VERDICTS), {
      write: 3,
      unchanged: 0,
      refused: 0,
      conflict: 1,
    });
    assert.deepEqual(countImportRows([{ value: "written", count: 2 }], IMPORT_OUTCOMES), {
      written: 2,
      unchanged: 0,
      changed_since_preview: 0,
      refused: 0,
    });
  });
});

describe("the sentences a row is refused with", () => {
  it("name the line that was read first, the stamp that is not there, and the currency that is not the edition's", () => {
    assert.equal(importTargetNamedTwice("stamp", 3), "It names the same stamp as line 3, which was read first. Send each stamp once.");
    assert.match(importTargetNamedTwice("cell", 3), /same cell as line 3/);
    assert.match(importStampUnknown({ stampId: "s1", stampNo: null }), /No stamp with id "s1" is in this collection/);
    assert.match(importStampUnknown({ stampId: null, stampNo: 12 }), /No stamp with short number st 12 is in this collection/);
    assert.match(importStampRefsDisagree({ stampId: "s1", stampNo: 12 }), /st 12 is not the stamp with id "s1"/);
    assert.match(importCurrencyMismatch("PLN", "Michel 2024", "EUR"), /states PLN, and Michel 2024 is priced in EUR.*nothing is converted/);
  });
});

describe("an issues row (#3110)", () => {
  it("is the body of one create_issue call, under that tool's own names", () => {
    const read = row(
      parseIssueRow(
        JSON.stringify({
          kind: "issue",
          area: "Poland",
          year: 1950,
          name: "Definitives",
          names: { de: "Freimarken", en: "Definitives" },
          catalogNumbers: ["Mi: 500-505", "Fi: 480-485"],
          stampsFrom: ["Mi"],
          generateStamps: true,
          sizePreset: "Small",
          prefixes: ["Mi: SP"],
          joinedPrefixes: ["Mi: true"],
        })
      )
    );
    assert.deepEqual(read.body, {
      area: "Poland",
      name: "Definitives",
      size_preset: "Small",
      year: 1950,
      generate_stamps: true,
      names: ["de: Freimarken", "en: Definitives"],
      catalog_numbers: ["Mi: 500-505", "Fi: 480-485"],
      stamps_from: ["Mi"],
      prefixes: ["Mi: SP"],
      joined_prefixes: ["Mi: true"],
    });
  });

  it("leaves out what the row leaves out, and an empty list with it", () => {
    assert.deepEqual(row(parseIssueRow('{"area": "Poland", "name": null, "catalogNumbers": [], "names": {}}')).body, { area: "Poland" });
  });

  it("checks the shapes and leaves the values to the tool", () => {
    assert.match(reason(parseIssueRow('{"area": 7}')), /"area" must be text/);
    assert.match(reason(parseIssueRow('{"area": "Poland", "year": "1950"}')), /"year" must be a whole number, written bare/);
    assert.match(reason(parseIssueRow('{"area": "Poland", "year": 1950.5}')), /"year" must be a whole number/);
    assert.match(reason(parseIssueRow('{"area": "Poland", "generateStamps": "no"}')), /"generateStamps" must be true or false/);
    assert.match(reason(parseIssueRow('{"area": "Poland", "catalogNumbers": "Mi: 1-3"}')), /"catalogNumbers" must be a list of texts — \["Mi: 500-505", "Fi: 480-485"\]/);
    assert.match(reason(parseIssueRow('{"area": "Poland", "prefixes": [1]}')), /"prefixes" must be a list of texts/);
    assert.match(reason(parseIssueRow('{"area": "Poland", "names": ["de: X"]}')), /"names" must be an object/);
    assert.match(reason(parseIssueRow('{"area": "Poland", "names": {"de": ""}}')), /"names" gives "de" no name\. A name is text; leave the language out/);
    // The tool's own spelling is not a row's, and neither is a field of another kind.
    assert.match(reason(parseIssueRow('{"area": "Poland", "catalog_numbers": ["Mi: 1"]}')), /"catalog_numbers" is not a field of an issues row; a row takes area, year, name, names, catalogNumbers/);
    assert.match(reason(parseIssueRow('{"area": "Poland", "issueId": "i1"}')), /"issueId" is not a field/);
    // A year out of range, an area that is none: the tool's to refuse.
    assert.equal(parseIssueRow('{"area": "Nowhere", "year": 3000}').ok, true);
  });

  it("respells the tool's sentences as a row writes its fields", () => {
    assert.equal(
      issueRowSpelling('"stamps_from" names "Fi", which has no entry in "catalog_numbers". Send "generate_stamps" false, a "size_preset" or "joined_prefixes".'),
      '"stampsFrom" names "Fi", which has no entry in "catalogNumbers". Send "generateStamps" false, a "sizePreset" or "joinedPrefixes".'
    );
    assert.equal(issueRowSpelling("Use `list_issues`."), "Use `list_issues`.");
  });

  it("is walked in the order of the file: a number an earlier row creates is taken", () => {
    const id = (label: string) => ({ key: `k:${label}`, label });
    const walked = simulateIssueRows([
      { line: 1, held: false, identities: [id("Mi 1"), id("Mi 2")] },
      // Its second number is the first row's.
      { line: 2, held: false, identities: [id("Mi 3"), id("Mi 2")] },
      // The second row created nothing, so its other number is free.
      { line: 3, held: false, identities: [id("Mi 3")] },
      // A row the collection already has a stamp of creates nothing either.
      { line: 4, held: true, identities: [id("Mi 9")] },
      { line: 5, held: false, identities: [id("Mi 9")] },
      // No stamps, no numbers.
      { line: 6, held: false, identities: [] },
      { line: 7, held: false, identities: [id("Mi 9"), id("Mi 1")] },
    ]);
    assert.deepEqual(
      walked.map((verdict) => [verdict.line, verdict.taken]),
      [
        [1, []],
        [2, [{ label: "Mi 2", line: 1 }]],
        [3, []],
        [4, []],
        [5, []],
        [6, []],
        [7, [{ label: "Mi 9", line: 5 }, { label: "Mi 1", line: 1 }]],
      ]
    );
  });

  it("says which line creates the numbers, and shortens a long list", () => {
    assert.equal(
      issueImportConflict([{ label: "Mi·PL 2", line: 1 }]),
      "An earlier line of this file already creates Mi·PL 2 (line 1). A catalogue number names one stamp here: take the numbers out of one of the two rows, or leave this row out."
    );
    const many = Array.from({ length: 8 }, (_, at) => ({ label: `Mi ${at}`, line: 3 }));
    assert.match(issueImportConflict(many), /creates Mi 0 \(line 3\), Mi 1 \(line 3\), Mi 2 \(line 3\), Mi 3 \(line 3\), Mi 4 \(line 3\) and 3 more\./);
  });

  it("keeps the body for the apply, and reads back nothing that is not one", () => {
    const body = { area: "Poland", year: 1950, generate_stamps: false, catalog_numbers: ["Mi: 1-3"] };
    assert.deepEqual(readIssuePayload(JSON.parse(JSON.stringify({ body }))), { body });
    assert.equal(readIssuePayload({ body: { area: { name: "Poland" } } }), null);
    assert.equal(readIssuePayload({ body: { catalog_numbers: [1, 2] } }), null);
    assert.equal(readIssuePayload({ area: "Poland" }), null);
    assert.equal(readIssuePayload(null), null);
  });
});

describe("a translations row (#3110)", () => {
  it("is one entry of set_translations with the language its call would carry", () => {
    assert.deepEqual(row(parseTranslationRow('{"key": " issue.name.i1 ", "language": " de ", "text": "  Freimarken  "}')), {
      key: "issue.name.i1",
      language: "de",
      text: "Freimarken",
      replace: false,
    });
    assert.equal(row(parseTranslationRow('{"key": "issue.name.i1", "language": "de", "text": "A: B", "replace": true}')).replace, true);
  });

  it("needs its three fields as text, and writes a translation rather than taking one off", () => {
    assert.match(reason(parseTranslationRow('{"language": "de", "text": "X"}')), /A translations row needs "key"\. Write it as \{"key": "issue\.name\.cmi2p…"/);
    assert.match(reason(parseTranslationRow('{"key": "issue.name.i1", "text": "X"}')), /needs "language"/);
    assert.match(reason(parseTranslationRow('{"key": "issue.name.i1", "language": "de"}')), /needs "text"/);
    assert.match(reason(parseTranslationRow('{"key": "issue.name.i1", "language": "de", "text": 5}')), /"text" must be text/);
    assert.match(reason(parseTranslationRow('{"key": "issue.name.i1", "language": "de", "text": "  "}')), /"text" is empty\. A row writes a translation; a file takes none off\./);
    assert.match(reason(parseTranslationRow('{"key": "issue.name.i1", "language": "de", "text": "X", "replace": "yes"}')), /"replace" must be true or false/);
    assert.match(reason(parseTranslationRow('{"key": "issue.name.i1", "language": "de", "text": "X", "value": "Y"}')), /"value" is not a field of a translations row; a row takes key, language, text, replace/);
  });

  it("says what is kept, and what a row named twice names", () => {
    assert.equal(
      translationKept("Freimarken"),
      'The text already has a translation — "Freimarken" — and is left as it is. A row replaces one only with "replace": true.'
    );
    assert.match(importTargetNamedTwice("text", 4), /same text as line 4, which was read first\. Send each text once\./);
  });

  it("keeps what the apply writes and what the preview found", () => {
    const payload = { key: "issue.name.i1", language: "de", text: "Freimarken", before: null };
    assert.deepEqual(readTranslationPayload(JSON.parse(JSON.stringify(payload))), payload);
    assert.deepEqual(readTranslationPayload({ ...payload, before: "Marken" })?.before, "Marken");
    assert.equal(readTranslationPayload({ key: "issue.name.i1", language: "de", text: "X" }), null, "what the preview found must be there");
    assert.equal(readTranslationPayload({ ...payload, text: 5 }), null);
    assert.equal(readTranslationPayload("x"), null);
  });
});

describe("a stamp_names row (#3193)", () => {
  it("is one stamp's own name, its translated names and what to take off", () => {
    assert.deepEqual(row(parseStampNamesRow('{"stampId": "s1", "name": " Eagle ", "names": {" pl ": " Orzeł "}}')), {
      stampId: "s1",
      stampNo: null,
      name: "Eagle",
      names: [{ language: "pl", name: "Orzeł" }],
      clearName: false,
      clearLanguages: [],
      replace: false,
    });
    const cleared = row(parseStampNamesRow('{"stampNo": 12, "clear": ["Name", "de"], "replace": true}'));
    assert.equal(cleared.stampNo, 12);
    assert.equal(cleared.clearName, true);
    assert.deepEqual(cleared.clearLanguages, ["de"]);
    assert.equal(cleared.replace, true);
    assert.deepEqual(row(parseStampNamesRow('{"stampNo": "st 3", "names": {"pl": "Orzeł"}}')).names, [{ language: "pl", name: "Orzeł" }]);
  });

  it("names its stamp, changes something, and spells each field as text, an object or a list", () => {
    assert.match(reason(parseStampNamesRow('{"name": "Eagle"}')), /The row names no stamp/);
    assert.match(reason(parseStampNamesRow('{"stampId": "s1"}')), /names a stamp and nothing to change\. Add "name", "names" or "clear"/);
    assert.match(reason(parseStampNamesRow('{"stampId": "s1", "name": "  "}')), /"name" is empty\. To take the stamp's name off, send "clear": \["name"\]\./);
    assert.match(reason(parseStampNamesRow('{"stampId": "s1", "name": 5}')), /"name" must be text/);
    assert.match(reason(parseStampNamesRow('{"stampId": "s1", "names": ["pl: Orzeł"]}')), /"names" must be an object of a language and the name in it/);
    assert.match(reason(parseStampNamesRow('{"stampId": "s1", "names": {"pl": ""}}')), /"names" gives "pl" no name\. A name is text; to take a language's name off, name the language in "clear"\./);
    assert.match(reason(parseStampNamesRow('{"stampId": "s1", "clear": "name"}')), /"clear" must be a list of what to take off/);
    assert.match(reason(parseStampNamesRow('{"stampId": "s1", "clear": [""]}')), /"clear" must be a list/);
    assert.match(reason(parseStampNamesRow('{"stampId": "s1", "name": "Eagle", "clear": ["name"]}')), /"name" is both sent and named in "clear"/);
    assert.match(reason(parseStampNamesRow('{"stampId": "s1", "name": "Eagle", "replace": 1}')), /"replace" must be true or false/);
    assert.match(reason(parseStampNamesRow('{"stampId": "s1", "name": "Eagle", "text": "X"}')), /"text" is not a field of a stamp_names row; a row takes stampId, stampNo, name, names, clear, replace/);
  });

  it("gives a stamp a name it lacks, keeps a different one unless replace, and takes one off when asked (the owner, 2026-12-13)", () => {
    assert.deepEqual(stampNameStep({ language: null, wanted: "Eagle" }, null, false), { step: "write", language: null, wanted: "Eagle", before: null });
    assert.deepEqual(stampNameStep({ language: null, wanted: "Eagle" }, "Eagle", false), { step: "unchanged", language: null });
    assert.deepEqual(stampNameStep({ language: "pl", wanted: "Orzeł" }, "Orzełek", false), { step: "kept", language: "pl", current: "Orzełek" });
    assert.deepEqual(stampNameStep({ language: "pl", wanted: "Orzeł" }, "Orzełek", true), { step: "write", language: "pl", wanted: "Orzeł", before: "Orzełek" });
    assert.deepEqual(stampNameStep({ language: null, wanted: null }, "Eagle", false), { step: "write", language: null, wanted: null, before: "Eagle" });
    assert.deepEqual(stampNameStep({ language: "de", wanted: null }, null, false), { step: "unchanged", language: "de" });
  });

  it("says which names are kept", () => {
    assert.equal(
      stampNamesKept([{ language: null, current: "Adler" }]),
      'The stamp already has the name "Adler", which is left as it is. A row replaces a name only with "replace": true.'
    );
    assert.equal(
      stampNamesKept([{ language: null, current: "Adler" }, { language: "pl", current: "Orzełek" }]),
      'The stamp already has the name "Adler" and the pl name "Orzełek", which are left as they are. A row replaces a name only with "replace": true.'
    );
  });

  it("keeps what the apply writes and what the preview found, a name taken off as null", () => {
    const payload = {
      stampId: "s1",
      values: [
        { language: null, wanted: "Eagle", before: null },
        { language: "de", wanted: null, before: "Adler" },
      ],
    };
    assert.deepEqual(readStampNamesPayload(JSON.parse(JSON.stringify(payload))), payload);
    assert.equal(readStampNamesPayload({ stampId: "s1", values: [] }), null, "a payload writes something");
    assert.equal(readStampNamesPayload({ stampId: "s1", values: [{ language: null, wanted: "Eagle" }] }), null, "what the preview found must be there");
    assert.equal(readStampNamesPayload({ values: payload.values }), null);
    assert.equal(readStampNamesPayload("x"), null);
  });

  it("applies and reverts over names that may be none", () => {
    assert.equal(importApplyStep({ now: "Adler", before: "Adler", wanted: null }), "write");
    assert.equal(importApplyStep({ now: null, before: "Adler", wanted: null }), "unchanged");
    assert.equal(importApplyStep({ now: "Falke", before: "Adler", wanted: null }), "changed_since_preview");
  });
});

describe("an issue_formats row (#3728)", () => {
  const formats = [
    { id: "f1", name: "Souvenir sheet", abbreviation: "Bl" },
    { id: "f2", name: "Booklet pane", abbreviation: "H-Bl" },
  ];

  it("is one stamp and its issue format, as written", () => {
    assert.deepEqual(row(parseIssueFormatRow('{"stampId": "s1", "issueFormat": " Souvenir sheet "}')), {
      stampId: "s1",
      stampNo: null,
      issueFormat: "Souvenir sheet",
    });
    assert.equal(row(parseIssueFormatRow('{"stampNo": "st 3", "issueFormat": "Bl"}')).stampNo, 3);
  });

  it("names its stamp and an issue format in text, and clears nothing", () => {
    assert.match(reason(parseIssueFormatRow('{"issueFormat": "Bl"}')), /The row names no stamp/);
    assert.match(reason(parseIssueFormatRow('{"stampId": "s1", "issueFormat": 5}')), /"issueFormat" must be text/);
    assert.match(reason(parseIssueFormatRow('{"stampId": "s1", "issue_format": "Bl"}')), /"issue_format" is not a field of an issue_formats row; a row takes stampId, stampNo, issueFormat/);
    for (const [value, said] of [
      ['{"stampId": "s1"}', /has no "issueFormat".*`update_stamps` with `issue_format=none`/],
      ['{"stampId": "s1", "issueFormat": null}', /has no "issueFormat".*`update_stamps`/],
      ['{"stampId": "s1", "issueFormat": "  "}', /"issueFormat" is empty.*`update_stamps`/],
    ] as const) {
      assert.match(reason(parseIssueFormatRow(value)), said);
    }
  });

  it("is resolved as `update_stamps` resolves one — by name, abbreviation or id — but never to none", () => {
    assert.equal(importIssueFormatId("souvenir SHEET", formats), "f1");
    assert.equal(importIssueFormatId("H-Bl", formats), "f2");
    assert.equal(importIssueFormatId("f2", formats), "f2");
    assert.throws(() => importIssueFormatId(" None ", formats), /"issueFormat" is "none", an ordinary stamp\..*`update_stamps` with `issue_format=none`/);
    assert.throws(
      () => importIssueFormatId("Coil", formats),
      (err: { message: string; accepted?: string[] }) => /"Coil"/.test(err.message) && (err.accepted ?? []).includes("Souvenir sheet (Bl)")
    );
  });

  it("keeps the issue format it writes and the one there was, null on an ordinary stamp", () => {
    const payload = { stampId: "s1", issueFormatId: "f1", issueFormat: "Souvenir sheet", before: null };
    const replacing = { ...payload, before: { id: "f2", name: "Booklet pane" } };
    assert.deepEqual(readIssueFormatPayload(JSON.parse(JSON.stringify(payload))), payload);
    assert.deepEqual(readIssueFormatPayload(JSON.parse(JSON.stringify(replacing))), replacing);
    assert.equal(readIssueFormatPayload({ stampId: "s1", issueFormatId: "f1", issueFormat: "Souvenir sheet" }), null, "what the preview found must be there");
    assert.equal(readIssueFormatPayload({ ...payload, before: "f2" }), null);
    assert.equal(readIssueFormatPayload({ ...payload, issueFormatId: undefined }), null);
    assert.equal(readIssueFormatPayload("x"), null);
  });
});

describe("a stamp_attributes row (#3809)", () => {
  const read = (fields: Record<string, unknown>) => parseStampAttributesRow(JSON.stringify({ stampId: "s1", ...fields }));

  it("is one stamp, the fields it sends and the fields it empties", () => {
    assert.deepEqual(row(read({ denomination: " 10 h ", color: "Red", issuedDay: 1, issuedMonth: 7, clear: ["paper", "paper"], replace: true })), {
      stampId: "s1",
      stampNo: null,
      sets: [
        { field: "denomination", value: "10 h" },
        { field: "color", value: "Red" },
        { field: "issuedMonth", value: "7" },
        { field: "issuedDay", value: "1" },
      ],
      clear: ["paper"],
      replace: true,
    });
    assert.deepEqual(row(parseStampAttributesRow('{"stampNo": 3, "clear": ["issuedYear"], "watermark": null}')), {
      stampId: null,
      stampNo: 3,
      sets: [],
      clear: ["issuedYear"],
      replace: false,
    });
  });

  it("is refused with what is wrong with it", () => {
    for (const [fields, said] of [
      [{}, /names a stamp and nothing to change/],
      [{ clear: [] }, /names a stamp and nothing to change/],
      [{ replace: true }, /names a stamp and nothing to change/],
      [{ denomination: 10 }, /"denomination" must be text, as the catalogue prints it/],
      [{ color: 5 }, /"color" must be text — its name or id/],
      [{ perforation: " " }, /"perforation" is empty.*"clear": \["perforation"\]/],
      [{ issuedMonth: 13 }, /"issuedMonth" must be between 1 and 12/],
      [{ issuedDay: 0 }, /"issuedDay" must be between 1 and 31/],
      [{ issuedYear: 1700 }, /"issuedYear" must be between 1840 and 2100/],
      [{ issuedDay: "1" }, /"issuedDay" must be a whole number, written bare/],
      [{ issuedDay: 1.5 }, /"issuedDay" must be a whole number/],
      [{ clear: "color" }, /"clear" must be a list/],
      [{ clear: ["name"] }, /"clear" names "name", which is no field this file empties; it takes denomination, /],
      [{ color: "Red", clear: ["color"] }, /"color" is both sent and named in "clear"/],
      [{ color: "Red", replace: "yes" }, /"replace" must be true or false/],
      [{ colour: "Red" }, /"colour" is not a field of a stamp_attributes row/],
      [{ issueFormat: "Bl" }, /"issueFormat" is not a field of a stamp_attributes row/],
    ] as const) {
      assert.match(reason(read(fields)), said, JSON.stringify(fields));
    }
    assert.match(reason(parseStampAttributesRow('{"color": "Red"}')), /The row names no stamp/);
  });

  it("fills an empty field, keeps another value unless it says replace, and empties what it clears", () => {
    const red = { key: "c1", text: "Red" };
    const blue = { key: "c2", text: "Blue" };
    const want = { field: "color", wanted: red } as const;
    assert.deepEqual(stampAttributeStep(want, null, false), { step: "write", field: "color", wanted: red, before: null });
    assert.deepEqual(stampAttributeStep(want, { key: "c1", text: "Renamed since" }, false), { step: "unchanged", field: "color" });
    assert.deepEqual(stampAttributeStep(want, blue, false), { step: "kept", field: "color", current: blue });
    assert.deepEqual(stampAttributeStep(want, blue, true), { step: "write", field: "color", wanted: red, before: blue });
    assert.deepEqual(stampAttributeStep({ field: "color", wanted: null }, blue, false), { step: "write", field: "color", wanted: null, before: blue });
    assert.deepEqual(stampAttributeStep({ field: "color", wanted: null }, null, false), { step: "unchanged", field: "color" });
  });

  it("shows a date's part as a number and the rest as text, and says what was kept", () => {
    const perforation = { key: "11½", text: "11½" };
    assert.deepEqual(
      stampAttributesShown([
        { field: "perforation", value: perforation },
        { field: "issuedMonth", value: { key: "7", text: "7" } },
        { field: "color", value: null },
      ]),
      { perforation: "11½", issuedMonth: 7, color: null }
    );
    assert.match(stampAttributesKept([{ field: "perforation", current: perforation }]), /already has the perforation "11½", which is left as it is\..*"replace": true/);
    assert.match(
      stampAttributesKept([{ field: "perforation", current: perforation }, { field: "color", current: { key: "c1", text: "Red" } }]),
      /the perforation "11½" and the colour "Red", which are left as they are/
    );
  });

  it("names each unknown value once, by dictionary, and lists no more than an answer holds", () => {
    assert.deepEqual(
      importUnknownValues([
        { field: "paper", value: "Thin" },
        { field: "color", value: "Carmine" },
        { field: "color", value: "carmine" },
        { field: "color", value: "Olive" },
      ]),
      [
        { field: "color", count: 2, values: ["Carmine", "Olive"] },
        { field: "paper", count: 1, values: ["Thin"] },
      ]
    );
    assert.deepEqual(importUnknownValues([]), []);
    const many = importUnknownValues(Array.from({ length: MAX_IMPORT_UNKNOWN_VALUES + 5 }, (_, i) => ({ field: "color" as const, value: `c${i}` })));
    assert.equal(many[0].count, MAX_IMPORT_UNKNOWN_VALUES + 5);
    assert.equal(many[0].values.length, MAX_IMPORT_UNKNOWN_VALUES);
  });

  it("keeps each field it writes and what there was", () => {
    const payload = {
      stampId: "s1",
      values: [
        { field: "color", wanted: { key: "c1", text: "Red" }, before: null },
        { field: "issuedDay", wanted: null, before: { key: "1", text: "1" } },
      ],
    };
    assert.deepEqual(readStampAttributesPayload(JSON.parse(JSON.stringify(payload))), payload);
    for (const broken of [
      "x",
      { stampId: "s1", values: [] },
      { values: payload.values },
      { stampId: "s1", values: [{ field: "name", wanted: null, before: null }] },
      { stampId: "s1", values: [{ field: "color", wanted: null }] },
      { stampId: "s1", values: [{ field: "color", wanted: "c1", before: null }] },
    ]) {
      assert.equal(readStampAttributesPayload(broken), null, JSON.stringify(broken));
    }
  });
});

describe("an issue_stamps row (#3789)", () => {
  it("is the body of one add_issue_stamps call, under that tool's own names", () => {
    const read = row(parseIssueStampsRow('{"issueId": " i1 ", "catalogNumbers": ["Mi: 512Zf, 513Zf"], "checklist": "none", "sizePreset": "Small"}'));
    assert.deepEqual(read, {
      issueId: "i1",
      body: { issue_id: "i1", catalog_numbers: ["Mi: 512Zf, 513Zf"], checklist: "none", size_preset: "Small" },
    });
    assert.deepEqual(row(parseIssueStampsRow('{"issueId": "i1", "catalogNumbers": ["Mi: 1"], "checklist": null}')).body, {
      issue_id: "i1",
      catalog_numbers: ["Mi: 1"],
    });
  });

  it("names an issue and its numbers, and nothing of another kind", () => {
    assert.match(reason(parseIssueStampsRow('{"catalogNumbers": ["Mi: 1"]}')), /names no issue\. Add "issueId"/);
    assert.match(reason(parseIssueStampsRow('{"issueId": 7, "catalogNumbers": ["Mi: 1"]}')), /names no issue/);
    for (const numbers of ['"Mi: 1"', "[]", "[1]", "null"]) {
      assert.match(reason(parseIssueStampsRow(`{"issueId": "i1", "catalogNumbers": ${numbers}}`)), /"catalogNumbers" must be a list of texts/, numbers);
    }
    assert.match(reason(parseIssueStampsRow('{"issueId": "i1", "catalogNumbers": ["Mi: 1"], "checklist": true}')), /"checklist" must be text/);
    assert.match(reason(parseIssueStampsRow('{"issueId": "i1", "catalogNumbers": ["Mi: 1"], "stampId": "s1"}')), /"stampId" is not a field of an issue_stamps row/);
  });

  it("keeps the body, and the checklist the apply made for the stamps", () => {
    const body = { issue_id: "i1", catalog_numbers: ["Mi: 1"] };
    assert.deepEqual(readIssueStampsPayload({ body }), { body });
    const after = { name: "Basic", type: "standard", names: {}, stampIds: ["s1"] };
    const madeChecklist = { checklistId: "c1", after };
    const kept = readIssueStampsPayload(JSON.parse(JSON.stringify({ body, madeChecklist })));
    assert.deepEqual(kept, { body, madeChecklist });
    assert.equal(readIssueStampsPayload({ body, madeChecklist: { checklistId: "c1" } }), null);
    assert.equal(readIssueStampsPayload({ body: { catalog_numbers: ["Mi: 1"] } }), null);
    assert.equal(readIssueStampsPayload(null), null);
  });
});

describe("a stamp_variants row (#3789)", () => {
  it("is the base stamp and the body of one add_stamp_variants call", () => {
    const read = row(
      parseStampVariantsRow(
        '{"stampNo": "st 12", "numbers": "l, p, d", "numberMode": "suffixes", "catalogue": "Mi", "subtype": "Perforation", "baseCanBeMainType": false, "issueId": "i1"}'
      )
    );
    assert.deepEqual(read, {
      stampId: null,
      stampNo: 12,
      body: { numbers: "l, p, d", number_mode: "suffixes", catalogue: "Mi", subtype: "Perforation", issue_id: "i1", base_can_be_main_type: false },
    });
  });

  it("names its base stamp as every kind does, and its numbers", () => {
    assert.match(reason(parseStampVariantsRow('{"numbers": "a-c"}')), /names no stamp/);
    assert.match(reason(parseStampVariantsRow('{"stampId": "s1"}')), /has no "numbers"/);
    assert.match(reason(parseStampVariantsRow('{"stampId": "s1", "numbers": ["a"]}')), /"numbers" must be text/);
    assert.match(reason(parseStampVariantsRow('{"stampId": "s1", "numbers": "a", "baseCanBeMainType": "yes"}')), /"baseCanBeMainType" must be true or false/);
    assert.match(reason(parseStampVariantsRow('{"stampId": "s1", "numbers": "a", "checklist": "none"}')), /"checklist" is not a field of a stamp_variants row/);
  });

  it("is refused in its own spelling", () => {
    assert.equal(
      issueRowSpelling('Send "number_mode": "full", name "issue_id" or leave "base_can_be_main_type" out.'),
      'Send "numberMode": "full", name "issueId" or leave "baseCanBeMainType" out.'
    );
  });

  it("is walked in the order of the file: the first row to give a base stamp a variant makes it an umbrella", () => {
    const at = (line: number, label: string, flags: { makesUmbrella?: boolean; needsUmbrella?: boolean; held?: boolean } = {}, stampId = "s1") => ({
      line,
      stampId,
      held: flags.held ?? false,
      makesUmbrella: flags.makesUmbrella ?? false,
      needsUmbrella: flags.needsUmbrella ?? false,
      identities: [{ key: label, label }],
    });
    const walked = simulateVariantRows([
      at(1, "1x", { needsUmbrella: true }),
      // Creates nothing, so it makes no umbrella either.
      at(2, "1a", { held: true, makesUmbrella: true }),
      at(3, "1b", { makesUmbrella: true }),
      at(4, "1c", { makesUmbrella: true }),
      at(5, "1d", { needsUmbrella: true }),
      at(6, "1b", { makesUmbrella: true }, "s2"),
      // Line 1 was refused, so its number is free.
      at(7, "1x", {}, "s2"),
    ]);
    assert.deepEqual(
      walked.map((verdict) => [verdict.line, verdict.notUmbrella, verdict.firstVariants, verdict.taken.map((number) => number.line)]),
      [
        [1, true, false, []],
        [2, false, false, []],
        [3, false, true, []],
        [4, false, false, []],
        [5, false, false, []],
        [6, false, false, [3]],
        [7, false, false, []],
      ]
    );
  });

  it("keeps the run the preview read, and knows another one", () => {
    const run = { issueId: "i1", catalogVendorId: "v1", subtypeId: null, numbers: ["1a", "1b"] };
    const payload = { stampId: "s1", body: { numbers: "a-b" }, run };
    assert.deepEqual(readStampVariantsPayload(JSON.parse(JSON.stringify(payload))), payload);
    assert.deepEqual(readStampVariantsPayload({ ...payload, mainTypeSet: true }), { ...payload, mainTypeSet: true });
    assert.equal(readStampVariantsPayload({ ...payload, mainTypeSet: "yes" }), null);
    assert.equal(readStampVariantsPayload({ ...payload, run: { ...run, numbers: null } }), null);
    assert.equal(readStampVariantsPayload({ stampId: "s1", body: {} }), null);

    assert.equal(sameVariantRun(run, { ...run, numbers: ["1a", "1b"] }), true);
    for (const other of [{ issueId: "i2" }, { catalogVendorId: "v2" }, { subtypeId: "t1" }, { numbers: ["2a", "2b"] }, { numbers: ["1a"] }]) {
      assert.equal(sameVariantRun(run, { ...run, ...other }), false, JSON.stringify(other));
    }
  });
});

describe("what a row made (#3110)", () => {
  it("joins the row's detail, which is otherwise kept as it was", () => {
    assert.deepEqual(JSON.parse(importDetailWithMade('{"area":"Poland","stamps":3}', { issueId: "i1", stampIds: ["s1", "s2", "s3"] })), {
      area: "Poland",
      stamps: 3,
      issueId: "i1",
      stampIds: ["s1", "s2", "s3"],
    });
    assert.deepEqual(JSON.parse(importDetailWithMade(null, { checklistId: "c1" })), { checklistId: "c1" });
    assert.deepEqual(JSON.parse(importDetailWithMade("not json", { checklistId: "c1" })), { checklistId: "c1" });
    // And it reads back on the row's line of the result file.
    const line = importResultLine({
      line: 2,
      status: "write",
      reason: null,
      detail: importDetailWithMade('{"name":"Imperforate","creates":true}', { checklistId: "c1" }),
      outcome: "written",
      outcomeReason: null,
    });
    assert.deepEqual(JSON.parse(line), { line: 2, status: "write", name: "Imperforate", creates: true, checklistId: "c1", outcome: "written" });
  });
});
