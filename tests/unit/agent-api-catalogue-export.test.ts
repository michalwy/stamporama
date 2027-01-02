import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CSV_COLUMNS,
  MAX_EXPORT_ISSUE_IDS,
  catalogueExportFileName,
  checkExportEdition,
  checkExportYears,
  compareExportPrices,
  csvCell,
  csvHeader,
  csvLine,
  exportChecklistRow,
  exportCopiesRow,
  exportFormat,
  exportIssueRow,
  exportKinds,
  exportPriceRow,
  exportScopeRequest,
  exportStampRow,
  jsonlLine,
  readCatalogueExportSpec,
  type CatalogueExportSpec,
  type ExportPriceSource,
} from "../../src/lib/agent-api/catalogue-export";
import { CATALOGUE_EXPORT_KINDS, exportYearSpan, inBatches, orderedExportKinds } from "../../src/lib/catalogue-export-rules";
import { isApiError } from "../../src/lib/agent-api/errors";

// The pure half of `export_catalogue` (#3107): which calls make an export, what a link stores, what
// each row says and how a row becomes a line of JSONL or CSV. The operation, the file and the link
// are driven end to end in `tests/integration/agent-api-catalogue-export.test.ts`.

function refusal(run: () => unknown) {
  try {
    run();
  } catch (err) {
    assert.ok(isApiError(err), `expected an ApiError, got ${String(err)}`);
    return err;
  }
  assert.fail("expected a refusal");
}

describe("which part of the catalogue a call asks for", () => {
  const nothing = { area: null, subAreas: null, issueIds: [], checklistId: null };

  it("is an area with its sub-areas unless told otherwise", () => {
    assert.deepEqual(exportScopeRequest({ ...nothing, area: "Poland" }), { kind: "area", area: "Poland", subAreas: true });
    assert.deepEqual(exportScopeRequest({ ...nothing, area: "Poland", subAreas: false }), {
      kind: "area",
      area: "Poland",
      subAreas: false,
    });
  });

  it("is the issues named, each once", () => {
    assert.deepEqual(exportScopeRequest({ ...nothing, issueIds: ["i1", "i2", "i1"] }), { kind: "issues", issueIds: ["i1", "i2"] });
  });

  it("is one checklist", () => {
    assert.deepEqual(exportScopeRequest({ ...nothing, checklistId: "c1" }), { kind: "checklist", checklistId: "c1" });
  });

  it("is refused when nothing is named — everything is never the default", () => {
    const err = refusal(() => exportScopeRequest(nothing));
    assert.equal(err.code, "invalid_request");
    assert.deepEqual(err.accepted, ["area", "issue_ids", "checklist_id"]);
  });

  it("is refused when two are named, saying which", () => {
    const err = refusal(() => exportScopeRequest({ ...nothing, area: "Poland", issueIds: ["i1"] }));
    assert.match(err.message, /"area" and "issue_ids"/);
  });

  it("refuses sub_areas without an area, and more issues than one export takes", () => {
    assert.match(refusal(() => exportScopeRequest({ ...nothing, checklistId: "c1", subAreas: true })).message, /"sub_areas"/);
    const many = Array.from({ length: MAX_EXPORT_ISSUE_IDS + 1 }, (_, i) => `i${i}`);
    assert.match(refusal(() => exportScopeRequest({ ...nothing, issueIds: many })).message, /at most 200/);
    assert.equal(exportScopeRequest({ ...nothing, issueIds: many.slice(1) }).kind, "issues");
  });
});

describe("which rows a call asks for", () => {
  it("is the kinds named, once each, in the file's order whatever order they came in", () => {
    assert.deepEqual(exportKinds(["copies", "stamps", "issues", "stamps"]), ["issues", "stamps", "copies"]);
    assert.deepEqual(orderedExportKinds(["prices", "checklists"]), ["checklists", "prices"]);
    // An issue before its stamps, a stamp before whatever names it.
    assert.deepEqual([...CATALOGUE_EXPORT_KINDS], ["issues", "stamps", "checklists", "prices", "copies"]);
  });

  it("is refused when empty or holding a kind there is none of", () => {
    assert.deepEqual(refusal(() => exportKinds([])).accepted, [...CATALOGUE_EXPORT_KINDS]);
    assert.deepEqual(refusal(() => exportKinds(["stamps", "photos"])).accepted, [...CATALOGUE_EXPORT_KINDS]);
  });

  it("is JSONL unless said, and a CSV of one kind only", () => {
    assert.equal(exportFormat(null, ["stamps", "prices"]), "jsonl");
    assert.equal(exportFormat("csv", ["stamps"]), "csv");
    assert.match(refusal(() => exportFormat("csv", ["stamps", "prices"])).message, /one kind of row/);
    assert.deepEqual(refusal(() => exportFormat("xlsx", ["stamps"])).accepted, ["jsonl", "csv"]);
  });

  it("takes an edition only with prices, and years the right way round", () => {
    checkExportEdition(null, ["stamps"]);
    checkExportEdition("Mi 2024", ["stamps", "prices"]);
    assert.match(refusal(() => checkExportEdition("Mi 2024", ["stamps"])).message, /add "prices"/);
    checkExportYears(1940, 1940);
    checkExportYears(null, 1940);
    assert.match(refusal(() => checkExportYears(1950, 1940)).message, /is after/);
  });
});

describe("a year span", () => {
  it("is open at either end, and absent when neither is given", () => {
    assert.equal(exportYearSpan({ yearFrom: null, yearTo: null }), undefined);
    assert.deepEqual(exportYearSpan({ yearFrom: 1930, yearTo: null }), { gte: 1930 });
    assert.deepEqual(exportYearSpan({ yearFrom: 1930, yearTo: 1939 }), { gte: 1930, lte: 1939 });
  });
});

describe("reading a list a batch at a time", () => {
  it("cuts it into runs in order, the last one short", () => {
    assert.deepEqual(inBatches([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(inBatches([], 2), []);
  });
});

describe("what a link stores", () => {
  const spec: CatalogueExportSpec = {
    scope: { kind: "area", areaIds: ["a1", "a2"] },
    yearFrom: 1930,
    yearTo: null,
    kinds: ["stamps", "prices"],
    editionId: "e1",
    includeSpecialised: false,
    format: "jsonl",
  };

  it("reads back as it was written, through JSON", () => {
    assert.deepEqual(readCatalogueExportSpec(JSON.parse(JSON.stringify(spec))), spec);
    const checklist = { ...spec, scope: { kind: "checklist" as const, checklistId: "c1" }, format: "csv" as const, kinds: ["copies" as const] };
    assert.deepEqual(readCatalogueExportSpec(JSON.parse(JSON.stringify(checklist))), checklist);
    const issues = { ...spec, scope: { kind: "issues" as const, issueIds: ["i1"] }, editionId: null };
    assert.deepEqual(readCatalogueExportSpec(JSON.parse(JSON.stringify(issues))), issues);
  });

  it("is read as nothing when any part of it is not what this build writes", () => {
    const broken: unknown[] = [
      null,
      "spec",
      {},
      { ...spec, scope: { kind: "everything" } },
      { ...spec, scope: { kind: "area", areaIds: "a1" } },
      { ...spec, scope: { kind: "issues", issueIds: [1] } },
      { ...spec, yearFrom: "1930" },
      { ...spec, kinds: [] },
      { ...spec, kinds: ["stamps", "photos"] },
      { ...spec, editionId: 5 },
      { ...spec, includeSpecialised: "no" },
      { ...spec, format: "xlsx" },
    ];
    for (const value of broken) assert.equal(readCatalogueExportSpec(value), null, JSON.stringify(value));
  });
});

describe("a stamp's row", () => {
  const source = {
    id: "s1",
    stampNo: 12,
    parentId: null,
    name: "Mermaid",
    nameByLanguage: { pl: "Syrenka" },
    issuedYear: 1938,
    issuedMonth: 5,
    issuedDay: null,
    denomination: "10 h",
    perforation: "comb 11½",
    color: "Red",
    watermark: null,
    paper: null,
    printing: "Photogravure",
    colnectId: "1133075",
    issueFormat: null,
    hasVariants: true,
    issueId: "i1",
  };

  it("states the stamp, its numbers as labelled, and leaves out what it has nothing to say about", () => {
    assert.deepEqual(exportStampRow(source, { catalogNumbers: ["Mi·PL 300", "Fi 280"], area: "Poland" }), {
      kind: "stamp",
      stampId: "s1",
      stampNo: 12,
      hasVariants: true,
      name: "Mermaid",
      translatedNames: { pl: "Syrenka" },
      issuedYear: 1938,
      issuedMonth: 5,
      denomination: "10 h",
      perforation: "comb 11½",
      color: "Red",
      printing: "Photogravure",
      catalogNumbers: ["Mi·PL 300", "Fi 280"],
      colnectId: "1133075",
      issueId: "i1",
      area: "Poland",
    });
  });

  it("keeps `hasVariants: false` and an empty number list — both are answers", () => {
    const row = exportStampRow(
      { ...source, parentId: "s0", name: null, nameByLanguage: {}, issuedYear: null, issuedMonth: null, issuedDay: null, denomination: null, perforation: null, color: null, watermark: null, paper: null, printing: null, colnectId: null, issueFormat: "Souvenir sheet", hasVariants: false, issueId: null },
      { catalogNumbers: [], area: null }
    );
    assert.deepEqual(row, {
      kind: "stamp",
      stampId: "s1",
      stampNo: 12,
      parentStampId: "s0",
      hasVariants: false,
      catalogNumbers: [],
      issueFormat: "Souvenir sheet",
    });
  });
});

describe("an issue's row", () => {
  it("names the issue as list_issues does, without its counts", () => {
    const row = exportIssueRow(
      { id: "i1", issueNo: 7, name: "Castles", nameByLanguage: { pl: "Zamki" }, year: 1940 },
      { area: "Generalgouvernement", catalogRanges: ["Mi·GG 1–5"], prefixes: ["Mi: GG"], joinedPrefixes: [] }
    );
    assert.deepEqual(row, {
      kind: "issue",
      issueId: "i1",
      issueNo: 7,
      name: "Castles",
      translatedNames: { pl: "Zamki" },
      year: 1940,
      area: "Generalgouvernement",
      catalogRanges: ["Mi·GG 1–5"],
      prefixes: ["Mi: GG"],
    });
    const bare = exportIssueRow(
      { id: "i2", issueNo: 8, name: null, nameByLanguage: {}, year: null },
      { area: null, catalogRanges: [], prefixes: [], joinedPrefixes: [] }
    );
    assert.deepEqual(bare, { kind: "issue", issueId: "i2", issueNo: 8, catalogRanges: [] });
  });
});

describe("a checklist's row", () => {
  it("carries every stamp in the checklist's order, and no issue when it spans issues", () => {
    assert.deepEqual(
      exportChecklistRow({ id: "c1", issueId: null, name: "Towers", kind: "standard", nameByLanguage: {}, stampIds: ["s2", "s1"] }),
      { kind: "checklist", checklistId: "c1", name: "Towers", type: "standard", stampIds: ["s2", "s1"] }
    );
    const own = exportChecklistRow({
      id: "c2",
      issueId: "i1",
      name: "Varieties",
      kind: "specialised",
      nameByLanguage: { pl: "Odmiany" },
      stampIds: [],
    });
    assert.deepEqual(own, {
      kind: "checklist",
      checklistId: "c2",
      issueId: "i1",
      name: "Varieties",
      translatedNames: { pl: "Odmiany" },
      type: "specialised",
      stampIds: [],
    });
  });
});

describe("a price's row", () => {
  const names = {
    edition: new Map([["e1", "Michel Polen 2024"]]),
    condition: new Map([["mnh", "Mint Never Hinged"]]),
    certificate: new Map([["cert", "Certified"]]),
    format: new Map([["b4", "Block of four"]]),
  };
  const price: ExportPriceSource = {
    stampId: "s1",
    catalogEditionId: "e1",
    conditionId: "mnh",
    certificateStatusId: null,
    formatId: null,
    amount: "12.50",
    mark: null,
    currency: "EUR",
    unsettled: false,
  };

  it("is a figure with its currency, the axes named, none and single left out", () => {
    assert.deepEqual(exportPriceRow(price, names), {
      kind: "price",
      stampId: "s1",
      edition: "Michel Polen 2024",
      condition: "Mint Never Hinged",
      amount: "12.50",
      currency: "EUR",
    });
    assert.deepEqual(exportPriceRow({ ...price, certificateStatusId: "cert", formatId: "b4", unsettled: true }, names), {
      kind: "price",
      stampId: "s1",
      edition: "Michel Polen 2024",
      condition: "Mint Never Hinged",
      certificate: "Certified",
      format: "Block of four",
      amount: "12.50",
      currency: "EUR",
      unsettled: true,
    });
  });

  it("is a mark in place of the figure and its currency", () => {
    assert.deepEqual(exportPriceRow({ ...price, amount: null, mark: "undeterminable" }, names), {
      kind: "price",
      stampId: "s1",
      edition: "Michel Polen 2024",
      condition: "Mint Never Hinged",
      mark: "undeterminable",
    });
  });

  it("falls back to the id where a name is gone, rather than drop the row", () => {
    const row = exportPriceRow({ ...price, catalogEditionId: "e9", conditionId: "c9" }, names);
    assert.equal(row.edition, "e9");
    assert.equal(row.condition, "c9");
  });

  it("orders one stamp's prices by edition, own before unsettled, then the axes", () => {
    const compare = compareExportPrices({
      edition: new Map([["e1", 0], ["e2", 1]]),
      condition: new Map([["mnh", 0], ["used", 1]]),
    });
    const rows: ExportPriceSource[] = [
      { ...price, catalogEditionId: "e2" },
      { ...price, unsettled: true },
      { ...price, conditionId: "used" },
      { ...price, certificateStatusId: "cert" },
      price,
    ];
    const key = (p: ExportPriceSource) =>
      [p.catalogEditionId, p.unsettled ? "unsettled" : "own", p.certificateStatusId ?? "-", p.conditionId].join(" ");
    assert.deepEqual(rows.sort(compare).map(key), [
      "e1 own - mnh",
      "e1 own - used",
      "e1 own cert mnh",
      "e1 unsettled - mnh",
      "e2 own - mnh",
    ]);
  });
});

describe("a copy count's row", () => {
  it("is a stamp, a condition by name and a number", () => {
    assert.deepEqual(exportCopiesRow({ stampId: "s1", conditionId: "mnh", copies: 2 }, new Map([["mnh", "Mint Never Hinged"]])), {
      kind: "copies",
      stampId: "s1",
      condition: "Mint Never Hinged",
      copies: 2,
    });
  });
});

describe("a line of JSONL", () => {
  it("is one JSON object and a line feed, a line break inside a name escaped", () => {
    const line = jsonlLine({ kind: "copies", stampId: "s1", condition: "Mint\nNever Hinged", copies: 2 });
    assert.equal(line.endsWith("\n"), true);
    assert.equal(line.slice(0, -1).includes("\n"), false);
    assert.deepEqual(JSON.parse(line), { kind: "copies", stampId: "s1", condition: "Mint\nNever Hinged", copies: 2 });
  });
});

describe("a CSV file", () => {
  it("has a header per kind, with no kind column", () => {
    assert.equal(csvHeader("copies"), "stampId,condition,copies\r\n");
    for (const kind of CATALOGUE_EXPORT_KINDS) {
      assert.ok(CSV_COLUMNS[kind].length > 0);
      assert.ok(!CSV_COLUMNS[kind].includes("kind"));
    }
  });

  it("quotes a cell only where it must, doubling a quote", () => {
    assert.equal(csvCell("Mermaid"), "Mermaid");
    assert.equal(csvCell("Warsaw, the Mermaid"), '"Warsaw, the Mermaid"');
    assert.equal(csvCell('The "Mermaid"'), '"The ""Mermaid"""');
    assert.equal(csvCell("two\nlines"), '"two\nlines"');
    assert.equal(csvCell(" padded "), '" padded "');
    assert.equal(csvCell(undefined), "");
    assert.equal(csvCell(0), "0");
    assert.equal(csvCell(false), "false");
  });

  it("writes a list as one cell and the translated names as a JSON object", () => {
    assert.equal(csvCell(["Mi·PL 300", "Fi 280"]), "Mi·PL 300; Fi 280");
    assert.equal(csvCell([]), "");
    assert.equal(csvCell({ pl: "Zamki" }), '"{""pl"":""Zamki""}"');
  });

  it("writes a row's fields in the header's order, an absent one as an empty cell", () => {
    const row = exportStampRow(
      { id: "s1", stampNo: 12, parentId: null, name: "Warsaw, the Mermaid", nameByLanguage: { de: "Warschau" }, issuedYear: 1938, issuedMonth: null, issuedDay: 3, denomination: null, perforation: null, color: "Red", watermark: null, paper: null, printing: null, colnectId: null, issueFormat: null, hasVariants: false, issueId: "i1" },
      { catalogNumbers: ["Mi·PL 300", "Fi 280"], area: "Poland" }
    );
    assert.equal(csvLine("stamps", row), 's1,12,,false,"Warsaw, the Mermaid","{""de"":""Warschau""}",1938,Mi·PL 300; Fi 280,,,i1,Poland,,,Red,,,,,3\r\n');
    assert.equal(csvLine("stamps", { ...row, translatedNames: undefined }).split(",").length - 1, CSV_COLUMNS.stamps.length);
  });
});

describe("a downloaded file's name", () => {
  it("says what it is, when it was made and its format", () => {
    const now = new Date("2026-12-13T09:05:59.000Z");
    assert.equal(catalogueExportFileName("jsonl", now), "catalogue-export-20261213-0905.jsonl");
    assert.equal(catalogueExportFileName("csv", now), "catalogue-export-20261213-0905.csv");
  });
});
