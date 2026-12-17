import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { listItemsPaginated } from "../../src/lib/holdings/copy-list";
import { listStampsPaginated } from "../../src/lib/shell/stamp-reads";
import { searchStampsForPicker } from "../../src/lib/stamps";
import { listIssuesPaginated } from "../../src/lib/shell/issue-reads";
import { searchIssues } from "../../src/lib/issues";
import { searchCollection } from "../../src/lib/collection-search";
import { listStampsOperation } from "../../src/lib/agent-api/operations/stamp-list";
import type { ParsedParams } from "../../src/lib/agent-api/types";
import {
  SEARCH_FOLD_FROM,
  SEARCH_FOLD_PAIRS,
  SEARCH_FOLD_SEPARATORS,
  foldSearchText,
} from "../../src/lib/search-fold";

// #3274: the catalogue search does not care about case, diacritics or punctuation. The database
// folds a name with `search_fold(text)` into `searchName` (a trigger, on every insert and update),
// the app folds the search box's text with `foldSearchText`, and the two must agree to the
// character — so the first half of this file asks the database to fold everything the tables
// name and compares. The second half asks every search box, and the AI search tool's stamp list,
// the same question with and without the Polish letters (ł, ą, ę, ó, ś, ż, ź, ć, ń) and a
// non-Polish accent, and expects the same rows.

async function sqlFold(values: string[]): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ i: bigint; f: string }[]>`
    SELECT i, search_fold(v) AS f FROM unnest(${values}::text[]) WITH ORDINALITY AS t(v, i) ORDER BY i`;
  return rows.map((r) => r.f);
}

describe("search_fold agrees with foldSearchText (#3274)", () => {
  it("for every letter, pair and separator in the tables, alone and between words", async () => {
    const singles = [
      ...SEARCH_FOLD_FROM,
      ...SEARCH_FOLD_PAIRS.map(([from]) => from),
      ...SEARCH_FOLD_SEPARATORS,
    ];
    const values = [...singles, ...singles.map((ch) => `Ab${ch}cD ${ch}x`)];
    assert.deepEqual(await sqlFold(values), values.map(foldSearchText));
  });

  it("for whole names", async () => {
    const values = [
      "Zażółć gęślą jaźń",
      "  „Solidarność” – 1980/81 ... ",
      "Café Müller, Straße 5",
      "Łódź — Manufaktura",
      "ŒUVRE Ærø Þing ĳs",
      "Ab   c\td\ne",
      "",
      "1 zł",
    ];
    assert.deepEqual(await sqlFold(values), values.map(foldSearchText));
  });
});

describe("the catalogue search folds diacritics (#3274)", () => {
  const ts = Date.now();
  let userId: string;
  let collectionId: string;
  let areaId: string;
  const stamp = { lodz: "", cafe: "", waz: "", decoy: "" };
  const copy = { lodz: "", cafe: "", waz: "" };
  let pangramIssue = "";
  let decoyIssue = "";

  before(async () => {
    userId = (
      await prisma.user.create({
        data: {
          id: `test-user-searchfold-${ts}`,
          name: "Search fold",
          email: `test-searchfold-${ts}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      })
    ).id;
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-searchfold-${ts}`, name: "S", baseCurrency: "EUR", ownerId: userId },
      })
    ).id;
    const conditionId = (
      await prisma.stampCondition.create({
        data: { collectionId, name: "Mint", abbreviation: "M", sortOrder: 0 },
      })
    ).id;
    areaId = (await prisma.collectionArea.create({ data: { collectionId, name: "Łódzkie" } })).id;
    pangramIssue = (
      await prisma.issue.create({
        data: { collectionId, collectionAreaId: areaId, issueNo: 1, name: "Zażółć, gęślą jaźń!" },
      })
    ).id;
    decoyIssue = (
      await prisma.issue.create({
        data: {
          collectionId,
          collectionAreaId: areaId,
          issueNo: 2,
          name: "Plain issue",
          translations: { create: [{ language: "pl", name: "Gołębie" }] },
        },
      })
    ).id;
    const make = async (stampNo: number, name: string, issueId: string, extra: object = {}) =>
      (
        await prisma.stamp.create({
          data: {
            collectionId,
            stampNo,
            name,
            stampAreaLinks: { create: [{ collectionAreaId: areaId, isPrimary: true }] },
            issueMemberships: { create: [{ issueId }] },
            ...extra,
          },
        })
      ).id;
    stamp.lodz = await make(1, "Widok Łodzi – Piotrkowska", pangramIssue);
    stamp.cafe = await make(2, "Café Müller", pangramIssue);
    stamp.waz = await make(3, "Snake", decoyIssue, {
      translations: { create: [{ language: "pl", name: "Wąż Eskulapa" }] },
    });
    stamp.decoy = await make(4, "Lodge", decoyIssue);
    for (const key of ["lodz", "cafe", "waz"] as const) {
      copy[key] = (await createItem(userId, collectionId, { stampId: stamp[key], conditionId })).id;
    }
  });

  after(async () => {
    await prisma.item.deleteMany({ where: { collectionId } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.collectionArea.deleteMany({ where: { collectionId } });
    await prisma.stampCondition.deleteMany({ where: { collectionId } });
    await prisma.collection.delete({ where: { id: collectionId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  const sorted = (ids: string[]) => [...ids].sort();

  /** Every search box's answer to one text, as sorted ids per box. */
  async function everyBox(text: string) {
    const [stamps, picker, issues, issuePicker, copies, window, agent] = await Promise.all([
      listStampsPaginated(userId, collectionId, { search: text }),
      searchStampsForPicker(userId, collectionId, text),
      listIssuesPaginated(userId, collectionId, { search: text }),
      searchIssues(userId, collectionId, text),
      listItemsPaginated(userId, collectionId, { search: text }),
      searchCollection(userId, collectionId, text),
      listStampsOperation.handler({ ownerId: userId, collectionId }, { text, limit: 50 } as unknown as ParsedParams),
    ]);
    return {
      stamps: sorted(stamps.items.map((s) => s.id)),
      picker: sorted(picker.map((s) => s.stampId)),
      issues: sorted(issues.items.map((i) => i.id)),
      issuePicker: sorted(issuePicker.map((i) => i.id)),
      copies: sorted(copies.items.map((i) => i.id)),
      windowStamps: sorted(window.stamps.map((s) => s.stampId)),
      windowIssues: sorted(window.issues.map((i) => i.issueId)),
      agent: sorted((agent as { items: { stampId: string }[] }).items.map((s) => s.stampId)),
    };
  }

  it("finds a stamp by its name with or without ł and ó, in any case", async () => {
    const want = await everyBox("Łodzi");
    assert.deepEqual(want.stamps, [stamp.lodz]);
    assert.deepEqual(want.copies, [copy.lodz]);
    for (const text of ["lodzi", "LODZI", "łodzi", "widok lodzi piotrkowska", "Widok Łodzi - Piotrkowska"]) {
      assert.deepEqual(await everyBox(text), want, text);
    }
  });

  it("finds an issue and its stamps by the issue's name across ż, ó, ł, ć, ę, ś, ą, ź, ń and punctuation", async () => {
    const want = await everyBox("Zażółć, gęślą jaźń!");
    assert.deepEqual(want.issues, [pangramIssue]);
    assert.deepEqual(want.issuePicker, [pangramIssue]);
    assert.deepEqual(want.windowIssues, [pangramIssue]);
    assert.deepEqual(want.stamps, sorted([stamp.lodz, stamp.cafe]));
    assert.deepEqual(want.agent, sorted([stamp.lodz, stamp.cafe]));
    assert.deepEqual(want.copies, sorted([copy.lodz, copy.cafe]));
    for (const text of ["zazolc gesla jazn", "ZAZOLC GESLA JAZN", "zażółć gęślą jaźń", "Zazolc, gesla"]) {
      assert.deepEqual(await everyBox(text), want, text);
    }
  });

  it("folds a non-Polish accent too", async () => {
    const want = await everyBox("Café Müller");
    assert.deepEqual(want.stamps, [stamp.cafe]);
    assert.deepEqual(want.picker, [stamp.cafe]);
    assert.deepEqual(await everyBox("cafe muller"), want);
    assert.deepEqual(await everyBox("CAFE MÜLLER"), want);
  });

  it("finds a stamp and an issue by a translated name", async () => {
    const stampWant = await everyBox("Wąż");
    assert.deepEqual(stampWant.stamps, [stamp.waz]);
    assert.deepEqual(stampWant.picker, [stamp.waz]);
    assert.deepEqual(stampWant.agent, [stamp.waz]);
    assert.deepEqual(stampWant.copies, [copy.waz]);
    assert.deepEqual(await everyBox("waz"), stampWant);

    const issueWant = await everyBox("golebie");
    assert.deepEqual(issueWant.issues, [decoyIssue]);
    assert.deepEqual(issueWant.issuePicker, [decoyIssue]);
    assert.deepEqual(issueWant.stamps, sorted([stamp.waz, stamp.decoy]));
    assert.deepEqual(await everyBox("Gołębie"), issueWant);
  });

  it("reads an area named without its diacritics in the AI search tool's stamp list", async () => {
    const list = async (area: string) =>
      (
        (await listStampsOperation.handler(
          { ownerId: userId, collectionId },
          { area, limit: 50 } as unknown as ParsedParams
        )) as { items: { stampId: string }[] }
      ).items.map((s) => s.stampId);
    const want = sorted(await list("Łódzkie"));
    assert.equal(want.length, 4);
    assert.deepEqual(sorted(await list("lodzkie")), want);
  });

  it("keeps searchName in step with the name on insert and update", async () => {
    const read = async () =>
      (await prisma.stamp.findUniqueOrThrow({ where: { id: stamp.decoy }, select: { searchName: true } })).searchName;
    assert.equal(await read(), "lodge");
    await prisma.stamp.update({ where: { id: stamp.decoy }, data: { name: "Łoś – Żubr" } });
    assert.equal(await read(), "los zubr");
    await prisma.stamp.update({ where: { id: stamp.decoy }, data: { name: null } });
    assert.equal(await read(), null);
    await prisma.stamp.update({ where: { id: stamp.decoy }, data: { name: "Lodge" } });

    const issue = await prisma.issue.findUniqueOrThrow({ where: { id: pangramIssue }, select: { searchName: true } });
    assert.equal(issue.searchName, "zazolc gesla jazn");
    await prisma.stampTranslation.update({
      where: { stampId_language: { stampId: stamp.waz, language: "pl" } },
      data: { name: "Wąż Eskulapa Ł" },
    });
    const tr = await prisma.stampTranslation.findUniqueOrThrow({
      where: { stampId_language: { stampId: stamp.waz, language: "pl" } },
      select: { searchName: true },
    });
    assert.equal(tr.searchName, "waz eskulapa l");
    const itr = await prisma.issueTranslation.findUniqueOrThrow({
      where: { issueId_language: { issueId: decoyIssue, language: "pl" } },
      select: { searchName: true },
    });
    assert.equal(itr.searchName, "golebie");
  });
});
