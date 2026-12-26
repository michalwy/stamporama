import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { prisma } from "./owner-db";
import { createAssistantToken } from "../../src/lib/api-tokens";
import { OPERATIONS } from "../../src/lib/agent-api/registry";
import { DELETE, GET, PATCH, POST } from "../../src/app/api/v1/[...path]/route";
import type { AgentIssueDetail, AgentStampDetail } from "../../src/lib/agent-api/collection-reads";
import type { AgentCreatedStamp } from "../../src/lib/agent-api/operations/catalog-edits";
import type { CollectionVocabulary } from "../../src/lib/agent-api/vocabulary";

// **Building the catalogue through the agent API (#1438), driven through the real route with real
// tokens.** `tests/unit/agent-api-catalog-edits.test.ts` holds the entry grammar, the date bounds and
// the duplicate sentence; `tests/unit/agent-api-operation-boundary.test.ts` holds *nothing is
// deleted, moved or reordered* as a fact about imports. This file holds the *Done when* as calls: an
// issue created with its stamps generated from catalogue ranges, stamps and variant runs added,
// names, translations, numbers and attributes corrected with only what was sent changing, a number
// already held refused naming the stamp that holds it — in a collection whose duplicate setting is
// only a warning — a grouping-only area refused, and a read-only token refused on every write.

const ts = Date.now();

type Method = "GET" | "POST" | "PATCH" | "DELETE";
const HANDLERS = { GET, POST, PATCH, DELETE };

interface ApiErrorBody {
  error: { code: string; message: string; accepted?: string[] };
}

async function call(token: string, method: Method, path: string, body?: unknown) {
  const request = new NextRequest(`http://localhost/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const response = await HANDLERS[method](request, {
    params: Promise.resolve({ path: path.split("?")[0].split("/").filter(Boolean) }),
  });
  return { status: response.status, body: (await response.json()) as unknown };
}

async function ok<T>(token: string, method: Method, path: string, body?: unknown): Promise<T> {
  const answer = await call(token, method, path, body);
  assert.equal(answer.status, 200, `${method} ${path} → ${JSON.stringify(answer.body)}`);
  return answer.body as T;
}

async function refused(token: string, method: Method, path: string, body?: unknown) {
  const answer = await call(token, method, path, body);
  assert.ok(answer.status >= 400, `expected a refusal, got ${JSON.stringify(answer.body)}`);
  return { status: answer.status, error: (answer.body as ApiErrorBody).error };
}

type CreatedIssue = AgentIssueDetail & { createdStamps: AgentCreatedStamp[] };
type Created = { createdStamps: AgentCreatedStamp[] };

// `create_issues` and `update_stamps` are #2175's and #2174's batch forms of two of them, driven in
// `agent-api-batch-writes.test.ts`, and they publish nothing the single calls do not.
const CATALOG_OPERATIONS = [
  "create_issue",
  "create_issues",
  "add_issue_stamps",
  "add_stamp_variants",
  "update_issue",
  "update_stamp",
  "update_stamps",
];

describe("the catalogue writes (#1438)", () => {
  let userId: string;
  let collectionId: string;
  let token: string;
  let readOnlyToken: string;
  let europeId: string;
  let polandId: string;
  let michelId: string;
  let fischerId: string;
  let presetId: string;
  let perforationSubtypeId: string;
  let redId: string;
  /** Catalogued `Mi·PL 900`, on no issue — the number every duplicate below collides with. */
  let heldStamp: string;

  const stampCount = () => prisma.stamp.count({ where: { collectionId } });
  const issueCount = () => prisma.issue.count({ where: { collectionId } });

  before(async () => {
    userId = `test-user-catedit-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User catedit-${ts}`,
        email: `test-catedit-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    // The default duplicate setting — a warning, which lets a person type a duplicate on purpose.
    collectionId = (
      await prisma.collection.create({
        data: { slug: `col-catedit-${ts}`, name: "Catalogue edits", baseCurrency: "PLN", ownerId: userId },
      })
    ).id;
    michelId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Michel", abbreviation: "Mi" } })).id;
    fischerId = (await prisma.catalogVendor.create({ data: { collectionId, name: "Fischer", abbreviation: "Fi" } })).id;
    // A catalogue the collection has and Poland does not keep.
    await prisma.catalogVendor.create({ data: { collectionId, name: "Scott", abbreviation: "Sc" } });
    europeId = (await prisma.collectionArea.create({ data: { collectionId, name: "Europe", assignable: false } })).id;
    polandId = (
      await prisma.collectionArea.create({
        data: {
          collectionId,
          name: "Poland",
          parentId: europeId,
          catalogPrefix: "PL",
          primaryCatalogVendorId: michelId,
          collectionAreaVendors: {
            create: [
              { catalogVendorId: michelId, areaPrefix: null },
              { catalogVendorId: fischerId, areaPrefix: "" },
            ],
          },
        },
      })
    ).id;
    // A marketplace listing in German is what makes German a translation language (#293).
    await prisma.platform.create({ data: { collectionId, name: "Delcampe", titleLanguage: "de" } });
    await prisma.stampSubtype.create({ data: { collectionId, name: "Color", actsAsVariant: true, isDefault: true, sortOrder: 0 } });
    perforationSubtypeId = (
      await prisma.stampSubtype.create({ data: { collectionId, name: "Perforation", actsAsVariant: true, sortOrder: 1 } })
    ).id;
    redId = (await prisma.stampColor.create({ data: { collectionId, name: "Red", sortOrder: 0 } })).id;
    presetId = (
      await prisma.stampSizePreset.create({ data: { collectionId, widthMm: 21.5, heightMm: 25, name: "Small", sortOrder: 0 } })
    ).id;
    heldStamp = (
      await prisma.stamp.create({
        data: {
          collectionId,
          name: "Already here",
          catalogNumbers: { create: [{ catalogVendorId: michelId, number: "900" }] },
          stampAreaLinks: { create: [{ collectionAreaId: polandId, isPrimary: true }] },
        },
      })
    ).id;

    token = (await createAssistantToken(userId, collectionId, { label: "catalogue agent", scope: "read_write", kind: "agent" })).token;
    readOnlyToken = (
      await createAssistantToken(userId, collectionId, { label: "catalogue agent, read", scope: "read", kind: "agent" })
    ).token;
  });

  after(async () => {
    await prisma.assistantToken.deleteMany({ where: { collectionId } });
    await prisma.checklist.deleteMany({ where: { collectionId } });
    await prisma.issueMember.deleteMany({ where: { issue: { collectionId } } });
    await prisma.stamp.updateMany({ where: { collectionId }, data: { parentId: null } });
    await prisma.stamp.deleteMany({ where: { collectionId } });
    await prisma.issue.deleteMany({ where: { collectionId } });
    await prisma.stampSizePreset.deleteMany({ where: { collectionId } });
    await prisma.stampColor.deleteMany({ where: { collectionId } });
    await prisma.stampSubtype.deleteMany({ where: { collectionId } });
    await prisma.contact.deleteMany({ where: { collectionId } });
    await prisma.collectionArea.deleteMany({ where: { collectionId, parentId: { not: null } } });
    await prisma.collectionArea.deleteMany({ where: { collectionId } });
    await prisma.catalogVendor.deleteMany({ where: { collectionId } });
    await prisma.collection.deleteMany({ where: { id: collectionId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.$disconnect();
  });

  describe("creating an issue", () => {
    it("generates its stamps from each catalogue's range, matched by position, sized and on its checklist", async () => {
      const issue = await ok<CreatedIssue>(token, "POST", "/issues", {
        area: "Poland",
        year: 1924,
        name: "Definitives",
        names: ["de: Freimarken"],
        catalog_numbers: ["Mi: 100-102", "Fi: 200-202"],
        size_preset: "Small",
      });
      assert.equal(issue.name, "Definitives");
      assert.equal(issue.year, 1924);
      assert.equal(issue.area, "Poland");
      assert.deepEqual(issue.catalogRanges.sort(), ["Fi 200–02", "Mi·PL 100–02"]);
      assert.equal(issue.memberCount, 3);
      assert.equal(issue.requiredCount, 3);
      assert.deepEqual(
        issue.createdStamps.map((stamp) => stamp.catalogNumbers),
        [
          ["Mi·PL 100", "Fi 200"],
          ["Mi·PL 101", "Fi 201"],
          ["Mi·PL 102", "Fi 202"],
        ]
      );

      const rows = await prisma.stamp.findMany({
        where: { id: { in: issue.createdStamps.map((stamp) => stamp.stampId) } },
        select: { id: true, issuedYear: true, widthMm: true, heightMm: true, issueMemberships: { select: { sortOrder: true } } },
      });
      for (const row of rows) {
        assert.equal(row.issuedYear, 1924);
        assert.deepEqual([row.widthMm?.toNumber(), row.heightMm?.toNumber()], [21.5, 25]);
      }
      const order = issue.createdStamps.map((stamp) => rows.find((row) => row.id === stamp.stampId)!.issueMemberships[0].sortOrder);
      assert.deepEqual(order, [...order].sort((a, b) => a - b), "the stamps take the issue's order as the numbers were given");

      const translation = await prisma.issueTranslation.findUnique({
        where: { issueId_language: { issueId: issue.issueId, language: "de" } },
      });
      assert.equal(translation?.name, "Freimarken");
    });

    it("generates from the catalogues named in stamps_from, and only declares the others' ranges", async () => {
      const issue = await ok<CreatedIssue>(token, "POST", "/issues", {
        area: polandId,
        year: 1925,
        catalog_numbers: ["Mi: 110-111", "Fi: 210-214"],
        stamps_from: ["Mi"],
      });
      assert.deepEqual(issue.createdStamps.map((stamp) => stamp.catalogNumbers), [["Mi·PL 110"], ["Mi·PL 111"]]);
      assert.deepEqual(issue.catalogRanges.sort(), ["Fi 210–14", "Mi·PL 110–11"]);
    });

    it("creates an issue with no stamps when told not to generate any", async () => {
      const issue = await ok<CreatedIssue>(token, "POST", "/issues", {
        area: "Poland",
        name: "Empty",
        catalog_numbers: ["Mi: 120-125"],
        generate_stamps: false,
      });
      assert.equal(issue.memberCount, 0);
      assert.deepEqual(issue.createdStamps, []);
    });

    it("refuses catalogues whose spans differ, and writes nothing", async () => {
      const before = [await issueCount(), await stampCount()];
      const err = await refused(token, "POST", "/issues", { area: "Poland", catalog_numbers: ["Mi: 130-132", "Fi: 230-231"] });
      assert.equal(err.status, 400);
      assert.match(err.error.message, /stamps_from/);
      assert.deepEqual([await issueCount(), await stampCount()], before);
    });

    it("refuses a grouping-only area, naming the areas under it", async () => {
      const before = await issueCount();
      const err = await refused(token, "POST", "/issues", { area: "Europe", name: "Nowhere" });
      assert.equal(err.status, 400);
      assert.match(err.error.message, /grouping-only/);
      assert.deepEqual(err.error.accepted, ["Poland"]);
      assert.equal(await issueCount(), before);
    });

    it("refuses a catalogue the area does not keep, naming the ones it does", async () => {
      const err = await refused(token, "POST", "/issues", { area: "Poland", catalog_numbers: ["Sc: 1-2"] });
      assert.equal(err.status, 400);
      assert.deepEqual(err.error.accepted, ["Fischer (Fi)", "Michel (Mi)"]);
    });

    it("refuses a catalogue number the collection already has, naming the stamp, although duplicates only warn here", async () => {
      const before = [await issueCount(), await stampCount()];
      const err = await refused(token, "POST", "/issues", { area: "Poland", catalog_numbers: ["Mi: 899-901"] });
      assert.equal(err.status, 400);
      assert.match(err.error.message, /Mi·PL 900 is already "Already here"/);
      assert.deepEqual(err.error.accepted, [heldStamp]);
      assert.deepEqual([await issueCount(), await stampCount()], before);
    });

    it("refuses a translation in a language the collection does not keep", async () => {
      const err = await refused(token, "POST", "/issues", { area: "Poland", names: ["fr: Timbres"] });
      assert.deepEqual(err.error.accepted, ["de"]);
    });
  });

  describe("adding stamps and variants", () => {
    let issue: CreatedIssue;
    before(async () => {
      issue = await ok<CreatedIssue>(token, "POST", "/issues", {
        area: "Poland",
        year: 1930,
        name: "Airmail",
        catalog_numbers: ["Mi: 300-301"],
      });
    });

    it("adds stamps at the end of the issue's order, on its checklist, with its year", async () => {
      const added = await ok<Created>(token, "POST", `/issues/${issue.issueId}/stamps`, {
        catalog_numbers: ["Mi: 302, 304"],
        size_preset: presetId,
      });
      assert.deepEqual(added.createdStamps.map((stamp) => stamp.catalogNumbers), [["Mi·PL 302"], ["Mi·PL 304"]]);
      const members = await prisma.issueMember.findMany({
        where: { issueId: issue.issueId },
        orderBy: { sortOrder: "asc" },
        select: { stampId: true },
      });
      assert.deepEqual(
        members.map((member) => member.stampId),
        [...issue.createdStamps, ...added.createdStamps].map((stamp) => stamp.stampId)
      );
      const reread = await ok<AgentIssueDetail>(token, "GET", `/issues/${issue.issueId}`);
      assert.equal(reread.requiredCount, 4);
      const row = await prisma.stamp.findUniqueOrThrow({ where: { id: added.createdStamps[0].stampId }, select: { issuedYear: true } });
      assert.equal(row.issuedYear, 1930);
    });

    it("refuses a number already held, and adds nothing", async () => {
      const before = await stampCount();
      const err = await refused(token, "POST", `/issues/${issue.issueId}/stamps`, { catalog_numbers: ["Mi: 305, 900"] });
      assert.deepEqual(err.error.accepted, [heldStamp]);
      assert.equal(await stampCount(), before);
    });

    it("adds a variant run under a stamp, with its subtype and the base stamp's year, on no checklist", async () => {
      const base = issue.createdStamps[0].stampId;
      const variants = await ok<Created>(token, "POST", `/stamps/${base}/variants`, { numbers: "a-c", subtype: "Perforation" });
      assert.deepEqual(variants.createdStamps.map((stamp) => stamp.catalogNumbers), [["Mi·PL 300a"], ["Mi·PL 300b"], ["Mi·PL 300c"]]);
      const rows = await prisma.stamp.findMany({
        where: { id: { in: variants.createdStamps.map((stamp) => stamp.stampId) } },
        select: { parentId: true, subtypeId: true, issuedYear: true, checklistEntries: { select: { checklistId: true } } },
      });
      for (const row of rows) {
        assert.equal(row.parentId, base);
        assert.equal(row.subtypeId, perforationSubtypeId);
        assert.equal(row.issuedYear, 1930);
        assert.deepEqual(row.checklistEntries, []);
      }
    });

    it("reads numbers as suffixes by default, digits or not, and as full numbers when told (#2672)", async () => {
      const added = await ok<Created>(token, "POST", `/issues/${issue.issueId}/stamps`, { catalog_numbers: ["Mi: 320-321"] });
      const [suffixBase, fullBase] = added.createdStamps.map((stamp) => stamp.stampId);

      const suffixes = await ok<Created>(token, "POST", `/stamps/${suffixBase}/variants`, { numbers: "x2, y3" });
      assert.deepEqual(suffixes.createdStamps.map((stamp) => stamp.catalogNumbers), [["Mi·PL 320x2"], ["Mi·PL 320y3"]]);

      const full = await ok<Created>(token, "POST", `/stamps/${fullBase}/variants`, {
        numbers: "321a-321c",
        number_mode: "full",
      });
      assert.deepEqual(full.createdStamps.map((stamp) => stamp.catalogNumbers), [["Mi·PL 321a"], ["Mi·PL 321b"], ["Mi·PL 321c"]]);

      const unreadable = await refused(token, "POST", `/stamps/${fullBase}/variants`, { numbers: "a-c", number_mode: "full" });
      assert.match(unreadable.error.message, /cannot be read as full numbers.*"number_mode"/);
      const badMode = await refused(token, "POST", `/stamps/${fullBase}/variants`, { numbers: "d", number_mode: "guess" });
      assert.deepEqual(badMode.error.accepted, ["suffixes", "full"]);
    });

    it("refuses a variant number already held, and adds nothing", async () => {
      const base = issue.createdStamps[1].stampId;
      await ok<Created>(token, "POST", `/stamps/${base}/variants`, { numbers: "a" });
      const before = await stampCount();
      const err = await refused(token, "POST", `/stamps/${base}/variants`, { numbers: "a-b" });
      assert.match(err.error.message, /Mi·PL 301a is already/);
      assert.equal(await stampCount(), before);
    });

    it("keeps a priced base stamp's own prices when it gains its first variants, and says so (#1573)", async () => {
      type WithOwnPrices = Created & {
        ownPricesKept: { priceCount: number; editions: string[]; note: string } | null;
      };
      const added = await ok<Created>(token, "POST", `/issues/${issue.issueId}/stamps`, { catalog_numbers: ["Mi: 310"] });
      const base = added.createdStamps[0].stampId;
      const conditionId = (
        await prisma.stampCondition.create({ data: { collectionId, name: "Mint", abbreviation: "**", sortOrder: 0 } })
      ).id;
      const catalogNameId = (
        await prisma.catalogName.create({ data: { vendorId: michelId, name: "Michel Polen", currency: "EUR" } })
      ).id;
      const editionId = (await prisma.catalogEdition.create({ data: { catalogNameId, year: 2024 } })).id;
      await prisma.stampCatalogPrice.create({
        data: { stampId: base, catalogEditionId: editionId, conditionId, price: "12.00", currency: "EUR" },
      });

      const first = await ok<WithOwnPrices>(token, "POST", `/stamps/${base}/variants`, { numbers: "a-b" });
      assert.equal(first.createdStamps.length, 2);
      assert.equal(first.ownPricesKept?.priceCount, 1);
      assert.deepEqual(first.ownPricesKept?.editions, ["Michel Polen 2024"]);
      assert.match(first.ownPricesKept?.note ?? "", /clear_catalog_prices/);
      // Nothing is changed: the price stays as the umbrella's recorded one.
      assert.equal(await prisma.stampCatalogPrice.count({ where: { stampId: base } }), 1);

      // Already an umbrella, so a further run reports nothing.
      const more = await ok<WithOwnPrices>(token, "POST", `/stamps/${base}/variants`, { numbers: "c" });
      assert.equal(more.ownPricesKept, null);
    });
  });

  describe("the checklist added stamps join (#3677)", () => {
    type Joined = Created & { checklist: { checklistId: string; name: string } | null };
    let issue: CreatedIssue;
    let firstId: string;
    let blockId: string;
    let varietiesId: string;
    let spanningId: string;

    const add = (issueId: string, numbers: string, checklist?: string) =>
      ok<Joined>(token, "POST", `/issues/${issueId}/stamps`, {
        catalog_numbers: [`Mi: ${numbers}`],
        ...(checklist === undefined ? {} : { checklist }),
      });
    const ids = (answer: Created) => answer.createdStamps.map((stamp) => stamp.stampId);
    const checklistsOf = async (stampIds: string[]) =>
      (await prisma.checklistStamp.findMany({ where: { stampId: { in: stampIds } }, select: { checklistId: true } })).map(
        (row) => row.checklistId
      );
    const stampsOf = async (checklistId: string) =>
      (await ok<{ items: { stampId: string }[] }>(token, "GET", `/checklists/${checklistId}/stamps`)).items.map((row) => row.stampId);
    const newChecklist = async (body: Record<string, string>) =>
      (await ok<{ checklistId: string }>(token, "POST", "/checklists", body)).checklistId;

    before(async () => {
      issue = await ok<CreatedIssue>(token, "POST", "/issues", {
        area: "Poland",
        year: 1935,
        name: "Several sets",
        catalog_numbers: ["Mi: 1600-1601"],
      });
      firstId = issue.checklists[0].checklistId;
      blockId = await newChecklist({ name: "Block", issue_id: issue.issueId });
      varietiesId = await newChecklist({ name: "Varieties", issue_id: issue.issueId, type: "specialised" });
      spanningId = await newChecklist({ name: "Across issues" });
    });

    it("is the issue's first standard one when left out, and the answer names it", async () => {
      const added = await add(issue.issueId, "1602");
      assert.deepEqual(added.checklist, { checklistId: firstId, name: "Several sets" });
      assert.deepEqual(await checklistsOf(ids(added)), [firstId]);
    });

    it("is the one named, and only that one, a specialised one included", async () => {
      const onBlock = await add(issue.issueId, "1603-1604", blockId);
      assert.deepEqual(onBlock.checklist, { checklistId: blockId, name: "Block" });
      assert.deepEqual(await checklistsOf(ids(onBlock)), [blockId, blockId]);
      const onVarieties = await add(issue.issueId, "1605", varietiesId);
      assert.deepEqual(onVarieties.checklist, { checklistId: varietiesId, name: "Varieties" });
      assert.deepEqual(await checklistsOf(ids(onVarieties)), [varietiesId]);
    });

    it("takes them at its end when it has an order of its own", async () => {
      const [first, second] = await stampsOf(blockId);
      await ok(token, "POST", `/checklists/${blockId}/order`, { stamps: [second, first] });
      const added = await add(issue.issueId, "1606", blockId);
      assert.deepEqual(await stampsOf(blockId), [second, first, ...ids(added)]);
    });

    it("is none when told so, and none is created for an issue without one", async () => {
      const added = await add(issue.issueId, "1607", "none");
      assert.equal(added.checklist, null);
      assert.deepEqual(await checklistsOf(ids(added)), []);
      const members = await prisma.issueMember.count({ where: { issueId: issue.issueId, stampId: { in: ids(added) } } });
      assert.equal(members, 1, "the stamp is in the issue");

      const bare = await ok<CreatedIssue>(token, "POST", "/issues", { area: "Poland", year: 1936, name: "Bare" });
      const onBare = await add(bare.issueId, "1620", "none");
      assert.equal(onBare.checklist, null);
      assert.equal(await prisma.checklist.count({ where: { issueId: bare.issueId } }), 0);

      const started = await add(bare.issueId, "1621");
      assert.equal(started.checklist?.name, "Bare", "left out, the issue's set is started and named");
      assert.deepEqual(await checklistsOf(ids(started)), [started.checklist!.checklistId]);
    });

    it("refuses another issue's checklist, one spanning issues and an unknown one, adding nothing", async () => {
      const other = await ok<CreatedIssue>(token, "POST", "/issues", {
        area: "Poland",
        year: 1937,
        name: "Another",
        catalog_numbers: ["Mi: 1630"],
      });
      const before = await stampCount();
      for (const checklist of [other.checklists[0].checklistId, spanningId, "nope"]) {
        const err = await refused(token, "POST", `/issues/${issue.issueId}/stamps`, { catalog_numbers: ["Mi: 1608"], checklist });
        assert.equal(err.status, 400);
        assert.equal(err.error.code, "invalid_request");
        assert.deepEqual(err.error.accepted, [firstId, blockId, varietiesId, "none"]);
        assert.match(err.error.message, /"Block"/);
      }
      assert.equal(await stampCount(), before);
    });
  });

  describe("editing", () => {
    let issue: CreatedIssue;
    before(async () => {
      issue = await ok<CreatedIssue>(token, "POST", "/issues", {
        area: "Poland",
        year: 1933,
        name: "Castles",
        catalog_numbers: ["Mi: 400-401", "Fi: 500-501"],
      });
    });

    it("corrects an issue's name, keeping its year, and one catalogue's range, keeping the other's", async () => {
      const updated = await ok<AgentIssueDetail>(token, "PATCH", `/issues/${issue.issueId}`, {
        name: "Castles and towns",
        names: ["de: Burgen"],
        catalog_numbers: ["Mi: 400-405"],
      });
      assert.equal(updated.name, "Castles and towns");
      assert.equal(updated.year, 1933);
      assert.deepEqual(updated.catalogRanges.sort(), ["Fi 500–01", "Mi·PL 400–05"]);
      assert.equal(updated.memberCount, 2, "a range edit creates no stamp");

      const cleared = await ok<AgentIssueDetail>(token, "PATCH", `/issues/${issue.issueId}`, { clear: ["year"], clear_names: ["de"] });
      assert.equal(cleared.year, undefined);
      assert.equal(cleared.name, "Castles and towns");
      assert.equal(await prisma.issueTranslation.count({ where: { issueId: issue.issueId } }), 0);
    });

    it("corrects a stamp, changing only what was sent", async () => {
      const stampId = issue.createdStamps[0].stampId;
      await prisma.stamp.update({ where: { id: stampId }, data: { denomination: "5 gr", perforation: "12" } });

      const updated = await ok<AgentStampDetail>(token, "PATCH", `/stamps/${stampId}`, {
        name: "Wawel",
        names: ["de: Wawel-Burg"],
        issued_month: 5,
        catalog_numbers: ["Mi: 400a"],
        color: "red",
        clear: ["perforation"],
      });
      assert.equal(updated.name, "Wawel");
      assert.equal(updated.issuedYear, 1933, "the year was not sent and stays");
      assert.equal(updated.issuedMonth, 5);
      assert.deepEqual(updated.catalogNumbers, ["Mi·PL 400a", "Fi 500"]);
      assert.equal(updated.color, "Red");
      assert.equal(updated.denomination, "5 gr", "not sent, not cleared");
      assert.equal(updated.perforation, undefined);
      const row = await prisma.stamp.findUniqueOrThrow({
        where: { id: stampId },
        select: { colorId: true, translations: { select: { language: true, name: true } } },
      });
      assert.equal(row.colorId, redId);
      assert.deepEqual(row.translations, [{ language: "de", name: "Wawel-Burg" }]);
    });

    it("refuses a stamp number another stamp has, and writes nothing", async () => {
      const stampId = issue.createdStamps[1].stampId;
      const err = await refused(token, "PATCH", `/stamps/${stampId}`, { name: "Renamed", catalog_numbers: ["Mi: 900"] });
      assert.deepEqual(err.error.accepted, [heldStamp]);
      const row = await prisma.stamp.findUniqueOrThrow({
        where: { id: stampId },
        select: { name: true, catalogNumbers: { where: { catalogVendorId: michelId }, select: { number: true } } },
      });
      assert.equal(row.name, null);
      assert.deepEqual(row.catalogNumbers, [{ number: "401" }]);
    });

    it("keeps a stamp's own number when it is sent back unchanged", async () => {
      const stampId = issue.createdStamps[1].stampId;
      const updated = await ok<AgentStampDetail>(token, "PATCH", `/stamps/${stampId}`, { catalog_numbers: ["Mi: 401"] });
      assert.deepEqual(updated.catalogNumbers, ["Mi·PL 401", "Fi 501"]);
    });

    it("takes a range-like number as the stamp's own (#2875), resolves it exactly, and refuses a list and an edit that changes nothing", async () => {
      const stampId = issue.createdStamps[1].stampId;
      // A se-tenant strip catalogued as a range is one stamp's number, as the stamp form saves it.
      const strip = await ok<AgentStampDetail>(token, "PATCH", `/stamps/${stampId}`, { catalog_numbers: ["Mi: 401B-404B"] });
      assert.deepEqual(strip.catalogNumbers, ["Mi·PL 401B-404B", "Fi 501"]);
      const resolved = await ok<{ items: { verdict: string; stamps: { stampId: string }[] }[] }>(
        token,
        "GET",
        `/catalog/resolve?numbers=${encodeURIComponent("Mi PL 401B-404B")}&numbers=${encodeURIComponent("Mi 401B–404B")}`
      );
      for (const row of resolved.items) {
        assert.equal(row.verdict, "resolved", JSON.stringify(row));
        assert.equal(row.stamps[0].stampId, stampId);
      }
      const dashed = await ok<AgentStampDetail>(token, "PATCH", `/stamps/${stampId}`, { catalog_numbers: ["Mi: 401B–404B"] });
      assert.deepEqual(dashed.catalogNumbers, ["Mi·PL 401B–404B", "Fi 501"]);

      const list = await refused(token, "PATCH", `/stamps/${stampId}`, { catalog_numbers: ["Mi: 401, 402"] });
      assert.match(list.error.message, /one number in each catalogue/);
      const nothing = await refused(token, "PATCH", `/stamps/${stampId}`, {});
      assert.match(nothing.error.message, /Nothing to change/);

      const back = await ok<AgentStampDetail>(token, "PATCH", `/stamps/${stampId}`, { catalog_numbers: ["Mi: 401"] });
      assert.deepEqual(back.catalogNumbers, ["Mi·PL 401", "Fi 501"]);
    });
  });

  describe("an issue's own prefixes (#1606)", () => {
    type UpdatedIssue = AgentIssueDetail & { prefixChange?: { changed: boolean; before: string[]; after: string[] } };
    const prefixRows = (issueId: string) =>
      prisma.issueCatalogPrefix.findMany({ where: { issueId }, select: { catalogVendorId: true, areaPrefix: true }, orderBy: { catalogVendorId: "asc" } });

    it("creates an issue with a prefix of its own, which its generated stamps carry, and reads it back", async () => {
      const issue = await ok<CreatedIssue>(token, "POST", "/issues", {
        area: "Poland",
        name: "Occupation",
        catalog_numbers: ["Mi: 700-701"],
        prefixes: ["Mi: GG", "Fi"],
      });
      assert.deepEqual(issue.createdStamps.map((stamp) => stamp.catalogNumbers), [["Mi·GG 700"], ["Mi·GG 701"]]);
      assert.deepEqual(issue.catalogues, { own: ["Fi", "Mi: GG"], resolved: ["Fi", "Mi·GG"] });
      assert.deepEqual(issue.catalogRanges, ["Mi·GG 700–01"]);
      assert.deepEqual(await prefixRows(issue.issueId), [{ catalogVendorId: michelId, areaPrefix: "GG" }]);

      const read = await ok<AgentIssueDetail>(token, "GET", `/issues/${issue.issueId}`);
      assert.deepEqual(read.catalogues, { own: ["Fi", "Mi: GG"], resolved: ["Fi", "Mi·GG"] });
    });

    it("checks a new issue's numbers under the prefix it is created with", async () => {
      const before = [await issueCount(), await stampCount()];
      // `Mi·PL 700` is free; `Mi·GG 700` is the issue above's.
      const err = await refused(token, "POST", "/issues", { area: "Poland", catalog_numbers: ["Mi: 700"], prefixes: ["Mi: GG"] });
      assert.equal(err.status, 400);
      assert.match(err.error.message, /Mi·GG 700 is already/);
      assert.deepEqual([await issueCount(), await stampCount()], before);
    });

    it("sets, changes and clears an issue's prefix, only for the catalogues sent, saying what changed", async () => {
      const issue = await ok<CreatedIssue>(token, "POST", "/issues", { area: "Poland", catalog_numbers: ["Mi: 710-711", "Fi: 810-811"] });
      assert.deepEqual(issue.catalogues, { own: ["Fi", "Mi"], resolved: ["Fi", "Mi·PL"] });

      const set = await ok<UpdatedIssue>(token, "PATCH", `/issues/${issue.issueId}`, { prefixes: ["Mi: XX", "Fi: F"] });
      assert.deepEqual(set.prefixChange, { changed: true, before: ["Fi", "Mi·PL"], after: ["Fi·F", "Mi·XX"] });
      assert.deepEqual(set.catalogues, { own: ["Fi: F", "Mi: XX"], resolved: ["Fi·F", "Mi·XX"] });

      const changed = await ok<UpdatedIssue>(token, "PATCH", `/issues/${issue.issueId}`, { prefixes: ["Michel: YY"] });
      assert.deepEqual(changed.catalogues.own, ["Fi: F", "Mi: YY"], "Fischer was not sent and keeps its prefix");

      const cleared = await ok<UpdatedIssue>(token, "PATCH", `/issues/${issue.issueId}`, { prefixes: ["Mi"] });
      assert.deepEqual(cleared.prefixChange, { changed: true, before: ["Fi·F", "Mi·YY"], after: ["Fi·F", "Mi·PL"] });
      assert.deepEqual(await prefixRows(issue.issueId), [{ catalogVendorId: fischerId, areaPrefix: "F" }]);

      const stamp = await ok<AgentStampDetail>(token, "GET", `/stamps/${issue.createdStamps[0].stampId}`);
      assert.deepEqual(stamp.catalogNumbers, ["Mi·PL 710", "Fi·F 810"]);

      const untouched = await ok<UpdatedIssue>(token, "PATCH", `/issues/${issue.issueId}`, { name: "Renamed" });
      assert.equal(untouched.prefixChange, undefined);
      assert.deepEqual(await prefixRows(issue.issueId), [{ catalogVendorId: fischerId, areaPrefix: "F" }], "an edit without prefixes keeps them");
    });

    it("refuses a prefix that would duplicate a number the collection has, naming both stamps, and writes nothing", async () => {
      const holder = await ok<CreatedIssue>(token, "POST", "/issues", { area: "Poland", catalog_numbers: ["Mi: 720"], prefixes: ["Mi: ZZ"] });
      const issue = await ok<CreatedIssue>(token, "POST", "/issues", { area: "Poland", name: "Plain", catalog_numbers: ["Mi: 720-721"] });
      const err = await refused(token, "PATCH", `/issues/${issue.issueId}`, { name: "Moved over", prefixes: ["Mi: ZZ"] });
      assert.equal(err.status, 400);
      assert.match(err.error.message, new RegExp(`Mi·ZZ 720 would be this issue's stamp \\(id ${issue.createdStamps[0].stampId}\\)`));
      assert.match(err.error.message, /Nothing was written/);
      assert.deepEqual(err.error.accepted, [holder.createdStamps[0].stampId]);
      assert.deepEqual(await prefixRows(issue.issueId), []);
      const row = await prisma.issue.findUniqueOrThrow({ where: { id: issue.issueId }, select: { name: true } });
      assert.equal(row.name, "Plain");
    });

    it("refuses *no prefix*, which an issue cannot state, and a catalogue the area does not keep", async () => {
      const issue = await ok<CreatedIssue>(token, "POST", "/issues", { area: "Poland", generate_stamps: false, catalog_numbers: ["Mi: 730"] });
      const none = await refused(token, "PATCH", `/issues/${issue.issueId}`, { prefixes: ["Mi: -"] });
      assert.equal(none.status, 400);
      assert.match(none.error.message, /an issue cannot state that/);
      const scott = await refused(token, "POST", "/issues", { area: "Poland", prefixes: ["Sc: X"] });
      assert.deepEqual(scott.error.accepted, ["Fischer (Fi)", "Michel (Mi)"]);
    });
  });

  describe("a variant's subtype (#2138) and the subtype dictionary (#2139)", () => {
    type SubtypeEntry = { id: string; name: string; actsAsVariant: boolean; isDefault: boolean };
    type Edited = AgentStampDetail & { ownPricesKept: { priceCount: number; editions: string[]; note: string } | null };
    let base: string;
    let variant: string;
    let colorSubtypeId: string;
    const subtypeOf = async (stampId: string) =>
      (await prisma.stamp.findUniqueOrThrow({ where: { id: stampId }, select: { subtypeId: true } })).subtypeId;
    const subtypeCount = () => prisma.stampSubtype.count({ where: { collectionId } });

    before(async () => {
      const issue = await ok<CreatedIssue>(token, "POST", "/issues", { area: "Poland", year: 1935, name: "Kinds", catalog_numbers: ["Mi: 600"] });
      base = issue.createdStamps[0].stampId;
      const variants = await ok<Created>(token, "POST", `/stamps/${base}/variants`, { numbers: "a" });
      variant = variants.createdStamps[0].stampId;
      colorSubtypeId = (await prisma.stampSubtype.findFirstOrThrow({ where: { collectionId, name: "Color" } })).id;
    });

    it("sets, changes and clears a variant's subtype, the clear giving it the collection's default", async () => {
      assert.equal(await subtypeOf(variant), colorSubtypeId, "a new variant is given the default");

      const set = await ok<Edited>(token, "PATCH", `/stamps/${variant}`, { subtype: "perforation" });
      assert.equal(set.subtype, "Perforation");
      assert.equal(set.ownPricesKept, null);
      assert.deepEqual(set.catalogNumbers, ["Mi·PL 600a"], "only the subtype was sent");
      assert.equal(await subtypeOf(variant), perforationSubtypeId);

      const changed = await ok<Edited>(token, "PATCH", `/stamps/${variant}`, { subtype: colorSubtypeId });
      assert.equal(changed.subtype, undefined, "the default subtype reads as none");
      assert.equal(await subtypeOf(variant), colorSubtypeId);

      await ok<Edited>(token, "PATCH", `/stamps/${variant}`, { subtype: "Perforation" });
      const cleared = await ok<Edited>(token, "PATCH", `/stamps/${variant}`, { clear: ["subtype"] });
      assert.equal(cleared.subtype, undefined);
      assert.equal(await subtypeOf(variant), colorSubtypeId);
    });

    it("refuses a subtype the collection does not have, naming those it has, and writes nothing", async () => {
      const err = await refused(token, "PATCH", `/stamps/${variant}`, { name: "Renamed", subtype: "Shade" });
      assert.match(err.error.message, /Shade/);
      assert.deepEqual(err.error.accepted?.slice(0, 2), ["Color", "Perforation"]);
      const row = await prisma.stamp.findUniqueOrThrow({ where: { id: variant }, select: { name: true, subtypeId: true } });
      assert.deepEqual(row, { name: null, subtypeId: colorSubtypeId });
    });

    it("refuses a subtype on a stamp under no other, and one both sent and cleared", async () => {
      const topLevel = await refused(token, "PATCH", `/stamps/${base}`, { subtype: "Perforation" });
      assert.match(topLevel.error.message, /only a variant/);
      const clearTop = await refused(token, "PATCH", `/stamps/${base}`, { clear: ["subtype"] });
      assert.match(clearTop.error.message, /only a variant/);
      assert.equal(await subtypeOf(base), null);
      const both = await refused(token, "PATCH", `/stamps/${variant}`, { subtype: "Perforation", clear: ["subtype"] });
      assert.match(both.error.message, /both sent and named in "clear"/);
    });

    it("adds a subtype at the end of the order, never the default, which both stamp writes can name at once", async () => {
      const created = await ok<SubtypeEntry>(token, "POST", "/subtypes", { name: "Plate flaw", acts_as_variant: false });
      assert.deepEqual(
        [created.name, created.actsAsVariant, created.isDefault],
        ["Plate flaw", false, false]
      );
      const last = await prisma.stampSubtype.findFirstOrThrow({ where: { collectionId }, orderBy: { sortOrder: "desc" } });
      assert.equal(last.id, created.id);

      const flaws = await ok<Created>(token, "POST", `/stamps/${base}/variants`, { numbers: "b", subtype: "plate flaw" });
      assert.equal(await subtypeOf(flaws.createdStamps[0].stampId), created.id);
      const edited = await ok<Edited>(token, "PATCH", `/stamps/${variant}`, { subtype: "Plate flaw" });
      assert.equal(edited.subtype, "Plate flaw");

      const shade = await ok<SubtypeEntry>(token, "POST", "/subtypes", { name: "Shade" });
      assert.equal(shade.actsAsVariant, true, "a subtype acts as a variant unless told otherwise, as the panel's form does");
      const vocabulary = await ok<CollectionVocabulary>(token, "GET", "/vocabulary");
      assert.deepEqual(vocabulary.subtypes.map((row) => row.name).slice(-2), ["Plate flaw", "Shade"]);
    });

    it("refuses a name the collection already has, whatever its case, and adds nothing", async () => {
      const before = await subtypeCount();
      const err = await refused(token, "POST", "/subtypes", { name: " PERFORATION " });
      assert.match(err.error.message, /already has a subtype named "Perforation"/);
      assert.deepEqual(err.error.accepted, [perforationSubtypeId]);
      assert.equal(await subtypeCount(), before);
    });

    it("corrects a subtype's name, by id or by name, and its stamps read under the new one", async () => {
      const plateFlaw = await prisma.stampSubtype.findFirstOrThrow({ where: { collectionId, name: "Plate flaw" } });
      const renamed = await ok<SubtypeEntry>(token, "PATCH", "/subtypes/Plate%20flaw", { name: "Plate variety" });
      assert.deepEqual(renamed, { id: plateFlaw.id, name: "Plate variety", actsAsVariant: false, isDefault: false });
      const stamp = await ok<AgentStampDetail>(token, "GET", `/stamps/${variant}`);
      assert.equal(stamp.subtype, "Plate variety");

      const recased = await ok<SubtypeEntry>(token, "PATCH", `/subtypes/${plateFlaw.id}`, { name: "Plate Variety" });
      assert.equal(recased.name, "Plate Variety", "its own name in another case is not a duplicate");

      const taken = await refused(token, "PATCH", `/subtypes/${plateFlaw.id}`, { name: "shade" });
      assert.deepEqual(taken.error.accepted, [(await prisma.stampSubtype.findFirstOrThrow({ where: { collectionId, name: "Shade" } })).id]);
      const unknown = await refused(token, "PATCH", "/subtypes/Nonesuch", { name: "Anything" });
      assert.match(unknown.error.message, /Nonesuch/);
      assert.equal((await prisma.stampSubtype.findUniqueOrThrow({ where: { id: plateFlaw.id } })).name, "Plate Variety");
    });

    it("keeps the base stamp's own prices when a changed subtype makes it an umbrella, and says so (#1573)", async () => {
      const added = await ok<Created>(token, "POST", `/issues/${(await prisma.issueMember.findFirstOrThrow({ where: { stampId: base } })).issueId}/stamps`, {
        catalog_numbers: ["Mi: 610"],
      });
      const priced = added.createdStamps[0].stampId;
      const flaw = await ok<Created>(token, "POST", `/stamps/${priced}/variants`, { numbers: "a", subtype: "Plate Variety" });
      const conditionId = (
        await prisma.stampCondition.create({ data: { collectionId, name: "Hinged", abbreviation: "*", sortOrder: 1 } })
      ).id;
      const catalogNameId = (
        await prisma.catalogName.create({ data: { vendorId: michelId, name: "Michel Spezial", currency: "EUR" } })
      ).id;
      const editionId = (await prisma.catalogEdition.create({ data: { catalogNameId, year: 2025 } })).id;
      await prisma.stampCatalogPrice.create({
        data: { stampId: priced, catalogEditionId: editionId, conditionId, price: "3.00", currency: "EUR" },
      });

      const edited = await ok<Edited>(token, "PATCH", `/stamps/${flaw.createdStamps[0].stampId}`, { subtype: "Perforation" });
      assert.equal(edited.ownPricesKept?.priceCount, 1);
      assert.deepEqual(edited.ownPricesKept?.editions, ["Michel Spezial 2025"]);
      assert.match(edited.ownPricesKept?.note ?? "", /clear_catalog_prices/);
      assert.equal(await prisma.stampCatalogPrice.count({ where: { stampId: priced } }), 1);
    });

    it("refuses a read-only token on both dictionary writes, and writes nothing", async () => {
      const before = await subtypeCount();
      for (const [method, path] of [["POST", "/subtypes"], ["PATCH", `/subtypes/${perforationSubtypeId}`]] as [Method, string][]) {
        const err = await refused(readOnlyToken, method, path, { name: "Read-only" });
        assert.equal(err.status, 403, `${method} ${path}`);
      }
      assert.equal(await subtypeCount(), before);
      assert.equal((await prisma.stampSubtype.findUniqueOrThrow({ where: { id: perforationSubtypeId } })).name, "Perforation");
    });

    it("publishes exactly these two subtype writes, and nothing that deletes or reorders one", () => {
      const subtypes = OPERATIONS.filter((op) => /^\/subtypes(\/|$)/.test(op.path));
      assert.deepEqual(subtypes.map((op) => [op.name, op.writes]).sort(), [["create_subtype", true], ["update_subtype", true]]);
    });
  });

  describe("the vocabulary", () => {
    it("carries the attribute dictionaries update_stamp takes", async () => {
      const vocabulary = await ok<CollectionVocabulary>(token, "GET", "/vocabulary");
      assert.deepEqual(vocabulary.colors, [{ id: redId, name: "Red" }]);
      assert.deepEqual([vocabulary.watermarks, vocabulary.papers, vocabulary.printings], [[], [], []]);
    });
  });

  describe("the boundary", () => {
    it("refuses a read-only token on every catalogue write, and writes nothing", async () => {
      const issue = await prisma.issue.findFirstOrThrow({ where: { collectionId }, select: { id: true } });
      const before = [await issueCount(), await stampCount()];
      const calls: [Method, string][] = [
        ["POST", "/issues"],
        ["POST", `/issues/${issue.id}/stamps`],
        ["POST", `/stamps/${heldStamp}/variants`],
        ["PATCH", `/issues/${issue.id}`],
        ["PATCH", `/stamps/${heldStamp}`],
        ["POST", "/issues/batch"],
        ["PATCH", "/stamps"],
      ];
      for (const [method, path] of calls) {
        const err = await refused(readOnlyToken, method, path, { name: "x" });
        assert.equal(err.status, 403, `${method} ${path}`);
        assert.equal(err.error.code, "forbidden");
        assert.ok(err.error.accepted?.includes("read_write"));
      }
      assert.deepEqual([await issueCount(), await stampCount()], before);
    });

    it("publishes exactly these catalogue writes, and nothing that deletes, moves or reorders an issue or a stamp", () => {
      // **`move_issue_to_area` is #1539's, not #1438's**: the collector allowed an issue to be moved to
      // another area, and `agent-api-areas.test.ts` pins it with the area operations. The two
      // variant-tree operations are #2140's the same way, pinned in `agent-api-variant-tree.test.ts`,
      // and #2169's, #2171's and #2172's three, pinned in `agent-api-issue-tree.test.ts`.
      const EXEMPT_WRITES = new Set([
        "move_issue_to_area",
        "move_stamp_variant",
        "delete_stamp_variant",
        "move_stamp_to_issue",
        "delete_stamp",
        "delete_issue",
      ]);
      const catalogue = OPERATIONS.filter(
        (op) => /^\/(issues|stamps)(\/|$)/.test(op.path) && op.writes && !EXEMPT_WRITES.has(op.name)
      ).map((op) => op.name);
      assert.deepEqual(catalogue.sort(), [...CATALOG_OPERATIONS].sort());
      for (const name of CATALOG_OPERATIONS) {
        assert.equal(OPERATIONS.find((op) => op.name === name)?.writes, true, name);
      }
      // **A named exception, with its reason, rather than a narrower pattern** (#1512): the
      // collector allowed a checklist's stamps to be taken off it, and the stamps themselves stay in
      // the catalogue. `agent-api-checklists.test.ts` pins the checklist operations exactly.
      // `move_issue_to_area` is exempted the same way (#1539): the collector allowed an issue to be
      // moved between areas, and #2140's two the same way: the collector allowed a stamp to be moved
      // under another stamp of its issue and a variant nothing names to be deleted, and #2169, #2171
      // and #2172's the same way: a stamp moved to another issue of its area, a base stamp nothing
      // names deleted and an issue with no stamps deleted — and nothing else.
      const exempt = new Set(["remove_checklist_stamps", ...EXEMPT_WRITES]);
      const destructive = OPERATIONS.filter(
        (op) =>
          !exempt.has(op.name) &&
          (op.method === "DELETE" && /^\/(issues|stamps)/.test(op.path) ||
            /^(delete|remove|move|merge|reorder|reparent)_.*(issue|stamp|variant)/.test(op.name))
      );
      assert.deepEqual(destructive.map((op) => op.name), []);
    });
  });
});
