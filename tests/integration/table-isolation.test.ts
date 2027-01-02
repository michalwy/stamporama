import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Client } from "pg";
import { COMMANDS_WITHOUT_A_POLICY, INSTALLATION_TABLES } from "../fixtures/table-isolation";
import { createIsolationDatabase, type IsolationDatabase } from "./isolation/database";
import { coverageProblems, guardedTables, rolledBack, tableProblems } from "./isolation/policies";
import { createRestrictedRole, type RestrictedRole } from "./isolation/restricted-role";
import { addPeople, fillWorld, worldOf, OTHER_MARK, OWN_MARK } from "./isolation/world";

// **The database keeps one collection's rows from another** (#3462, ADR-0095 decision 8). Both
// questions are in `isolation/policies.ts`: has every table a policy or a place on a list, and does
// each policy work for a role it binds, as the app's own is.
//
// The questions are asked about made-up tables too, each with one thing wrong and all rolled back.
// Without that, a check that finds nothing would look like a database with nothing to find.

const SHARED = process.env.DATABASE_URL!;
const own = worldOf(OWN_MARK);
const other = worldOf(OTHER_MARK);

const SCOPE = `"collectionId" = (select current_setting('stamporama.collection_id', true))`;
const FOR_EACH_ROW = SCOPE.replace("(select ", "").replace(/\)$/, "");
const enabled = "alter table made_up enable row level security;";
const guarded = `${enabled} create policy collection_scope on made_up using (${SCOPE});`;

describe("every table has a policy or a reason", () => {
  // The database `prisma migrate deploy` made, so Prisma's own table is there as well.
  let client: Client;
  before(async () => {
    client = new Client({ connectionString: SHARED });
    await client.connect();
  });
  after(() => client.end());

  it("holds for the tables there are", async () => {
    assert.deepEqual(await coverageProblems(client), []);
  });

  const lists = { installation: Object.keys(INSTALLATION_TABLES), without: COMMANDS_WITHOUT_A_POLICY };
  const problemsAfter = (sql: string, changed: Partial<typeof lists> = {}) =>
    rolledBack(client, async () => {
      await client.query(sql);
      return coverageProblems(client, { ...lists, ...changed });
    });
  const table = `create table made_up (id text primary key, "collectionId" text not null, words text);`;

  for (const [what, sql, expected] of [
    ["a new table with neither", table, [/^made_up has no policy and is on no list/]],
    ["one in another schema", "create schema elsewhere; create table elsewhere.made_up (id text);", [/^elsewhere\.made_up has no policy/]],
    ["row-level security with no policy", table + enabled, [/^made_up has no policy and is on no list/]],
    ["a policy that is not switched on", table + guarded.replace(enabled, ""), [/^made_up has a policy that binds nobody/]],
    [
      "a policy for reading only",
      `${table}${enabled} create policy collection_scope on made_up for select using (${SCOPE});`,
      [/^made_up has no policy for INSERT/, /^made_up has no policy for UPDATE/, /^made_up has no policy for DELETE/],
    ],
    [
      "a policy that can only narrow another",
      `${table}${enabled} create policy collection_scope on made_up as restrictive using (${SCOPE});`,
      [/^made_up has no policy and is on no list/],
    ],
    ["a policy that asks for every row", table + guarded.replace(SCOPE, FOR_EACH_ROW), [/^made_up has a policy collection_scope that asks for every row/]],
    [
      "one that asks for every row it writes",
      `${table}${guarded.replace(/;$/, "")} with check (${FOR_EACH_ROW});`,
      [/^made_up has a policy collection_scope that asks for every row/],
    ],
    ["a policy for one role", `${table}${guarded.replace(" using", " to current_user using")}`, [/^made_up has a policy for \w+: a policy names no role/]],
    ["a view that reads as its owner", "create view made_up as select id from stamp;", [/^made_up reads as its owner/]],
    ["a function that runs as its owner", "create function made_up() returns int language sql security definer as 'select 1';", [/^made_up\(\) reads as its owner/]],
  ] as const) {
    it(`finds ${what}`, async () => {
      const problems = await problemsAfter(sql);
      assert.equal(problems.length, expected.length, problems.join("\n"));
      expected.forEach((pattern, i) => assert.match(problems[i]!, pattern));
    });
  }

  it("finds what a list says and the database does not", async () => {
    assert.match((await problemsAfter(table + guarded, { installation: [...lists.installation, "made_up"] })).join("\n"), /^made_up has a policy: take it off INSTALLATION_TABLES$/);
    assert.match((await problemsAfter("", { installation: [...lists.installation, "gone"] })).join("\n"), /^gone is no table of the database: take it off INSTALLATION_TABLES$/);
    assert.match(
      (await problemsAfter(table + guarded, { without: { made_up: { DELETE: "a reason" } } })).join("\n"),
      /^made_up has a policy for DELETE: take that off COMMANDS_WITHOUT_A_POLICY$/
    );
  });

  it("finds nothing in a table that is right, or has its reason", async () => {
    assert.deepEqual(await problemsAfter(table + guarded), []);
    assert.deepEqual(await problemsAfter(table, { installation: [...lists.installation, "made_up"] }), []);
    const reading = `${table}${enabled} create policy collection_scope on made_up for select using (${SCOPE});`;
    const reasons = { INSERT: "a reason", UPDATE: "a reason", DELETE: "a reason" };
    assert.deepEqual(await problemsAfter(reading, { without: { made_up: reasons } }), []);
  });
});

describe("every policy works for a role it binds", () => {
  let database: IsolationDatabase;
  let role: RestrictedRole;
  before(async () => {
    database = await createIsolationDatabase("tables", { journal: false });
    role = await createRestrictedRole(database.client, process.env.DATABASE_URL!);
    await addPeople(database.client, [own.userId, other.userId]);
    for (const world of [own, other]) await fillWorld(database.client, world);
  });
  after(async () => {
    await database.drop();
    const server = new Client({ connectionString: SHARED });
    await server.connect();
    await role.drop(server);
    await server.end();
  });

  const problemsOf = (table: string) => tableProblems(database.client, role.name, table, own, other);

  it("holds for the tables there are", async () => {
    const tables = await guardedTables(database.client);
    assert.ok(tables.includes("collection"), tables.join(", "));
    const problems: string[] = [];
    for (const table of tables) problems.push(...(await rolledBack(database.client, () => problemsOf(table))));
    assert.deepEqual(problems, []);
  });

  // A link between two rows belongs to one of them, and its policy asks about that one: a tag's links
  // are the tag's collection's, whatever they point at; a member is its issue's, an area on a stamp is
  // the stamp's, a catalogue or a vendor on an area is the area's; a condition or a certificate chosen by
  // a preset or a goal is the preset's or the goal's, and a format row chosen by a line of a goal's scope
  // is the line's; a stamp on a copy, one it may be and a platform it is kept off are the copy's; a stamp
  // noted and a supply bought are the purchase's, what was taken of a batch for a parcel is the batch's and
  // for the collector's own use is that use's; whatever is said of a scan tile is the tile's; a copy in a
  // set is the set's, a variant chosen for a listing and a picture on an offer are the offer's; a copy sold
  // is the sale line's, and a supply that goes with a parcel the sale's or the carrier's service's; the
  // condition a section begins with, a stamp wanted and a copy kept out of a trade are the trade's; a stamp
  // in a lot is the lot's, and a condition it may be in the line's; a checklist in an album is the
  // album's, an area of a chapter the chapter's, what is said of a stamp's box the entry's, a picture on a
  // page the page's and what is on a printed card the card's; a stamp the AI saw in a photo is the
  // reading's. That the other end is the same collection's is checked where the link is written, not here.
  // What a link has to say besides its two ends comes last.
  const links: readonly (readonly [string, string, string, string, string, Readonly<Record<string, string>>?])[] = [
    ["issue_tag", "tagId", "tag", "issueId", "issue"],
    ["stamp_tag", "tagId", "tag", "stampId", "stamp"],
    ["item_tag", "tagId", "tag", "itemId", "item"],
    ["auction_lot_tag", "tagId", "tag", "auctionLotId", "auction_lot"],
    ["item_fault", "faultId", "fault", "itemId", "item"],
    ["checklist_stamp", "checklistId", "checklist", "stampId", "stamp"],
    ["issue_member", "issueId", "issue", "stampId", "stamp"],
    ["stamp_collection_area", "stampId", "stamp", "collectionAreaId", "collection_area"],
    ["collection_area_catalog", "collectionAreaId", "collection_area", "catalogNameId", "catalog_name"],
    ["collection_area_vendor", "collectionAreaId", "collection_area", "catalogVendorId", "catalog_vendor"],
    ["condition_preset_entry", "presetId", "condition_preset", "conditionId", "stamp_condition", { rank: "7" }],
    ["certificate_preset_step", "presetId", "certificate_preset", "certificateStatusId", "certificate_status", { id: "gen_random_uuid()", minValue: "7" }],
    ["collecting_goal_cert_step", "goalId", "collecting_goal", "certificateStatusId", "certificate_status", { id: "gen_random_uuid()", minValue: "7" }],
    ["collecting_goal_scope_format_row", "scopeId", "collecting_goal_scope", "rowId", "collecting_goal_format_row"],
    ["item_stamp", "itemId", "item", "stampId", "stamp", { id: "gen_random_uuid()", sortOrder: "7" }],
    ["item_candidate", "itemId", "item", "stampId", "stamp"],
    ["item_platform_exclusion", "itemId", "item", "platformId", "platform", { id: "gen_random_uuid()" }],
    ["purchase_noted_stamp", "purchaseId", "purchase", "stampId", "stamp", { id: "gen_random_uuid()", position: "7" }],
    ["purchase_supply_line", "purchaseId", "purchase", "supplyId", "packing_supply", { id: "gen_random_uuid()", quantity: "7", price: "7" }],
    ["sale_supply_use", "batchId", "purchase_supply_line", "lineId", "sale_supply_line", { id: "gen_random_uuid()", quantity: "7" }],
    ["supply_own_use_take", "useId", "supply_own_use", "batchId", "purchase_supply_line", { id: "gen_random_uuid()", quantity: "7" }],
    ["scan_tile_fault", "tileId", "scan_tile", "faultId", "fault"],
    ["scan_tile_tag", "tileId", "scan_tile", "tagId", "tag"],
    ["scan_tile_candidate", "tileId", "scan_tile", "stampId", "stamp"],
    ["scan_tile_ruled_out", "tileId", "scan_tile", "stampId", "stamp"],
    ["offer_set_item", "offerSetId", "offer_set", "itemId", "item"],
    ["offer_listed_variant", "offerId", "offer", "stampId", "stamp", { conditionId: "(select min(id) from stamp_condition)", variantStampId: "(select min(id) from stamp)" }],
    ["offer_photo_entry", "offerId", "offer", "photoId", "photo", { id: "gen_random_uuid()", sortOrder: "7" }],
    ["offer_photo_attachment", "offerId", "offer", "photoId", "photo", { id: "gen_random_uuid()", sortOrder: "7", source: "'upload'" }],
    ["offer_photo_attachment_tile", "attachmentId", "offer_photo_attachment", "photoId", "photo", { id: "gen_random_uuid()", sortOrder: "7", source: "'upload'" }],
    ["sale_line_item", "saleLineId", "sale_line", "itemId", "item"],
    ["sale_supply_line", "saleId", "sale", "supplyId", "packing_supply", { id: "gen_random_uuid()", quantity: "1" }],
    ["sale_packing_card", "saleId", "sale", "supplyId", "packing_supply", { id: "gen_random_uuid()", cardNo: "7", name: "'7'" }],
    ["carrier_service_supply", "serviceId", "carrier_service", "supplyId", "packing_supply", { id: "gen_random_uuid()", quantity: "1" }],
    ["trade_section", "tradeId", "trade", "defaultConditionId", "stamp_condition", { id: "gen_random_uuid()", name: "'7'" }],
    ["trade_line", "tradeId", "trade", "stampId", "stamp", { id: "gen_random_uuid()", side: "'receive'", sectionId: "(select min(id) from trade_section)", conditionId: "(select min(id) from stamp_condition)" }],
    ["trade_copy_block", "tradeId", "trade", "itemId", "item", { id: "gen_random_uuid()" }],
    ["auction_lot_line", "auctionLotId", "auction_lot", "stampId", "stamp", { id: "gen_random_uuid()" }],
    ["auction_lot_line_condition", "auctionLotLineId", "auction_lot_line", "conditionId", "stamp_condition"],
    ["album_entry", "albumId", "album", "checklistId", "checklist", { id: "gen_random_uuid()", sortOrder: "7" }],
    ["album_entry_stamp_order", "albumEntryId", "album_entry", "stampId", "stamp", { sortOrder: "7" }],
    ["album_box_adjustment", "albumEntryId", "album_entry", "stampId", "stamp"],
    ["album_row_break", "albumEntryId", "album_entry", "stampId", "stamp"],
    ["album_chapter_area", "chapterId", "album_chapter", "collectionAreaId", "collection_area"],
    ["album_free_page_element", "freePageId", "album_free_page", "pictureId", "album_picture", { id: "gen_random_uuid()", kind: "'picture'", xMm: "7", yMm: "7", widthMm: "7" }],
    ["album_printed_page_stamp", "albumPrintedPageId", "album_printed_page", "stampId", "stamp", { albumEntryId: "(select min(id) from album_entry)", sortOrder: "7" }],
    ["album_printed_page_picture", "albumPrintedPageId", "album_printed_page", "pictureId", "album_picture"],
    ["lot_check_candidate", "entryId", "lot_check_stamp", "stampId", "stamp", { position: "7" }],
    ["ai_photo_read_candidate", "readId", "ai_photo_read", "stampId", "stamp", { rank: "7", likelihood: "'possible'", reason: "'7'" }],
  ];
  for (const [table, parent, parentTable, end, endTable, more = {}] of links) {
    it(`holds for a link across two collections in ${table}`, async () => {
      const { client } = database;
      const columns = [parent, end, ...Object.keys(more)].map((column) => `"${column}"`);
      const insert = `insert into "${table}" (${columns.join(", ")}) values (${["$1", "$2", ...Object.values(more)].join(", ")})`;
      const across = [own.id(parentTable), other.id(endTable)];
      const back = [other.id(parentTable), own.id(endTable)];
      await rolledBack(client, async () => {
        const acting = async (world: typeof own, sql: string, params: unknown[] = []) => {
          await client.query("savepoint acting");
          await client.query("select set_config('stamporama.collection_id', $1, true)", [world.id("collection")]);
          await client.query(`set local role ${role.name}`);
          try {
            return await client.query(sql, params);
          } catch (error) {
            await client.query("rollback to savepoint acting");
            throw error;
          } finally {
            await client.query("reset role");
          }
        };
        const refused = /row-level security policy/;
        await assert.rejects(acting(own, insert, back), refused, "the other's row put on its own");
        assert.equal((await acting(own, insert, across)).rowCount, 1);
        assert.equal((await acting(other, insert, back)).rowCount, 1);

        const seen = async (world: typeof own) =>
          (await acting(world, `select "${parent}" as parent from "${table}" where "${end}" in ($1, $2)`, [across[1], back[1]])).rows.map((row) => row.parent as string);
        const [ownSees, otherSees] = [await seen(own), await seen(other)];
        assert.ok(ownSees.includes(across[0]!) && ownSees.every((id) => id.startsWith(own.mark)), ownSees.join(", "));
        assert.ok(otherSees.includes(back[0]!) && otherSees.every((id) => id.startsWith(other.mark)), otherSees.join(", "));

        const one = `where "${parent}" = $1 and "${end}" = $2`;
        await assert.rejects(acting(own, `update "${table}" set "${parent}" = '${other.id(parentTable)}' ${one}`, across), refused, "handed to the other");
        assert.equal((await acting(own, `update "${table}" set "${parent}" = '${own.id(parentTable)}' ${one}`, back)).rowCount, 0, "taken from the other");
        assert.equal((await acting(own, `delete from "${table}" ${one}`, back)).rowCount, 0);
        assert.equal((await acting(own, `delete from "${table}" ${one}`, across)).rowCount, 1);
      });
    });
  }

  // A photo says no collection: it belongs where its one owner does, and there are five kinds of owner
  // (`photo_owner_xor`). A cover belongs to its photo.
  const owners = [
    ["itemId", "item.to_sort"],
    ["stampId", "stamp"],
    ["offerId", "offer.preparing"],
    ["tileId", "scan_tile.second"],
    ["purchaseId", "purchase.second"],
    ["lotCheckId", "lot_check"],
  ] as const;

  it("knows every kind of owner a photo can have", async () => {
    const { rows } = await database.client.query<{ rule: string }>("select pg_get_constraintdef(oid) as rule from pg_constraint where conname = 'photo_owner_xor'");
    assert.deepEqual([...rows[0]!.rule.matchAll(/"(\w+)"/g)].map((match) => match[1]).sort(), owners.map(([column]) => column).sort());
  });

  for (const [column, owner] of owners) {
    it(`holds for a photo whose owner is its ${column}, and for its covers`, async () => {
      const { client } = database;
      await rolledBack(client, async () => {
        const acting = async (world: typeof own | null, sql: string, params: unknown[] = []) => {
          await client.query("savepoint acting");
          await client.query("select set_config('stamporama.collection_id', $1, true)", [world?.id("collection") ?? ""]);
          await client.query(`set local role ${role.name}`);
          try {
            return await client.query(sql, params);
          } catch (error) {
            await client.query("rollback to savepoint acting");
            throw error;
          } finally {
            await client.query("reset role");
          }
        };
        const refused = /row-level security policy/;
        const insert = `insert into photo (id, "${column}", "storageKey", mime, width, height, "sizeBytes") values ($1, $2, $1, 'image/jpeg', 1, 1, 1)`;
        const cover = `insert into photo_cover (id, photo_id, shape, style, strength, x, y, width, height) values ($1, $1, 'rect', 'blur', 3, 0, 0, 1, 1)`;
        await assert.rejects(acting(own, insert, ["put", other.id(owner)]), refused, "a photo put on the other's row");
        await assert.rejects(acting(null, insert, ["put", own.id(owner)]), refused, "a photo put by nobody");
        assert.equal((await acting(own, insert, ["put", own.id(owner)])).rowCount, 1);
        await assert.rejects(acting(other, cover, ["put"]), refused, "a cover drawn on the other's photo");
        assert.equal((await acting(own, cover, ["put"])).rowCount, 1);

        for (const table of ["photo", "photo_cover"]) {
          const read = `select id from ${table} where id = 'put'`;
          assert.equal((await acting(own, read)).rowCount, 1, table);
          assert.equal((await acting(other, read)).rowCount, 0, table);
          assert.equal((await acting(null, read)).rowCount, 0, table);
        }

        // Moved on, as a tile's crops go to the copy made of it: to a row of its own collection only.
        for (const [next, nextOwner] of owners.filter(([name]) => name !== column)) {
          const move = `update photo set "${column}" = null, "${next}" = $1 where id = 'put'`;
          await assert.rejects(acting(own, move, [other.id(nextOwner)]), refused, `handed to the other's ${next}`);
          assert.equal((await acting(other, move, [other.id(nextOwner)])).rowCount, 0, `taken to the other's ${next}`);
          assert.equal((await acting(own, move, [own.id(nextOwner)])).rowCount, 1, next);
          await acting(own, `update photo set "${column}" = $1, "${next}" = null where id = 'put'`, [own.id(owner)]);
        }

        assert.equal((await acting(other, "delete from photo_cover where id = 'put'")).rowCount, 0);
        assert.equal((await acting(other, "delete from photo where id = 'put'")).rowCount, 0);
        assert.equal((await acting(own, "delete from photo where id = 'put'")).rowCount, 1);
      });
    });
  }

  /** `sql` makes `made_up`, which gets a row for each collection and the role's rights. */
  const made = (sql: string, table = "made_up") =>
    rolledBack(database.client, async () => {
      await database.client.query(`create table made_up (id text primary key, "collectionId" text not null, words text);
        insert into made_up values ('${own.id("made")}', '${own.id("collection")}', 'a'), ('${other.id("made")}', '${other.id("collection")}', 'b');
        ${sql}
        grant select, insert, update, delete on all tables in schema public to ${role.name}`);
      assert.ok((await guardedTables(database.client)).includes(table), "a table with a policy is found by itself");
      return problemsOf(table);
    });
  const reads = `create policy collection_scope on made_up for select using (${SCOPE});`;
  const writes = (command: string, clause: string) => `create policy writes_${command} on made_up for ${command} ${clause};`;
  const inserts = writes("insert", `with check (${SCOPE})`);
  const updates = writes("update", `using (${SCOPE})`);
  const deletes = writes("delete", `using (${SCOPE})`);
  /** The names of made-up policies are nobody's way through, which is said once for each. */
  const besides = (problems: string[]) => problems.filter((problem) => !problem.includes("nothing here tries"));

  it("finds nothing in a table that is right", async () => {
    assert.deepEqual(await made(guarded), []);
    assert.deepEqual(besides(await made(enabled + reads + inserts + updates + deletes)), []);
  });

  it("finds nothing in one that belongs to a collection through its parent", async () => {
    const child = (rule: string) => `${guarded} create table made_up_child (id text primary key, "parentId" text not null);
      insert into made_up_child select id, id from made_up; alter table made_up_child enable row level security;
      create policy collection_scope on made_up_child using (${rule});`;
    const through = `exists (select 1 from made_up p where p.id = "parentId" and p.${SCOPE})`;
    assert.deepEqual(await made(child(through), "made_up_child"), []);
    assert.match((await made(child(`"parentId" is not null`), "made_up_child")).join("\n"), /with nothing set: reads 1 of its own 1 row\(s\) and 1 of the other's 1/);
  });

  it("finds nothing in the ways through, and each one that shows too much", async () => {
    const person = (rule: string) => `alter table made_up add "ownerId" text; update made_up set "ownerId" = replace(id, '-made', '-user');
      ${guarded} create policy person_scope on made_up for select using (${rule});`;
    assert.deepEqual(await made(person(`"ownerId" = current_setting('stamporama.person_id', true)`)), []);
    assert.match((await made(person(`current_setting('stamporama.person_id', true) <> ''`))).join("\n"), /^made_up, for a person: reads 1 of its own 1 row\(s\) and 1 of the other's 1$/);

    const secret = (rule: string) => `alter table made_up add "tokenHash" text; update made_up set "tokenHash" = 'h' || id;
      ${guarded} create policy credential on made_up for select using (${rule});`;
    assert.deepEqual(await made(secret(`"tokenHash" = current_setting('stamporama.credential', true)`)), []);
    assert.match((await made(secret(`current_setting('stamporama.credential', true) <> ''`))).join("\n"), /^made_up, for a secret: reads 1 of its own/);

    const forTask = (rule: string) => `${guarded} create policy background_work on made_up for select using (${rule});`;
    assert.deepEqual(await made(forTask(`current_setting('stamporama.task', true) = 'background_work'`)), []);
    assert.match((await made(forTask(`current_setting('stamporama.task', true) <> ''`))).join("\n"), /for the task administration: reads 1[\s\S]*for a task nobody named: reads 1/);
    assert.match((await made(forTask("true"))).join("\n"), /with nothing set: reads 1/);
    assert.match(
      (await made(`${guarded} create policy background_work on made_up using (current_setting('stamporama.task', true) = 'background_work');`)).join("\n"),
      /for the task background_work: adds a row for the other: 1 row\(s\)/
    );
    assert.match((await made(`${guarded} create policy another_way on made_up for select using (false);`)).join("\n"), /nothing here tries what its policy another_way lets through/);
  });

  for (const [what, sql, expected] of [
    ["a policy that is not switched on", guarded.replace(enabled, ""), /with nothing set: reads 1 of its own 1 row\(s\) and 1 of the other's 1/],
    ["a policy that lets everything through", `${enabled} create policy collection_scope on made_up using (true);`, /for a collection: reads 1 of its own 1 row\(s\) and 1 of the other's 1/],
    ["one that lets everything be written", `${guarded.replace(/;$/, "")} with check (true);`, /for a collection: adds a row for the other: 1 row/],
    ["one that guards reading and leaves adding open", enabled + reads + writes("insert", "with check (true)") + updates + deletes, /with nothing set: adds a row for the other: 1 row/],
    ["one that leaves changing open", enabled + reads + inserts + writes("update", "using (true)") + deletes, /with nothing set: takes over or changes the other's rows: 1 row/],
    ["one that lets a row be taken over", enabled + reads + inserts + writes("update", `using (true) with check (${SCOPE})`) + deletes, /for a collection: takes over or changes the other's rows: 1 row/],
    ["one that lets a row be moved away", enabled + reads + inserts + writes("update", `using (${SCOPE}) with check (true)`) + deletes, /for a collection: moves a row of its own to the other: 1 row/],
    ["one that leaves deleting open", enabled + reads + inserts + updates + writes("delete", "using (true)"), /with nothing set: deletes the other's rows: 1 row/],
    ["one that an empty setting satisfies", `${guarded} alter policy collection_scope on made_up using (${SCOPE} or coalesce(current_setting('stamporama.collection_id', true), '') = '');`, /with every setting empty: reads 1/],
    ["one that lets nobody in", `${enabled} create policy collection_scope on made_up using (false);`, /for a collection: reads 0 of its own 1 row\(s\) and 0 [\s\S]*adds refused by the policy of its own instead of 1/],
    ["reading only", enabled + reads, /adds refused by the policy of its own instead of 1[\s\S]*changes 0 row\(s\) of its own instead of 1[\s\S]*deletes 0 row\(s\) of its own instead of 1/],
    ["a row for one collection only", `${guarded} delete from made_up where id = '${other.id("made")}';`, /the fixtures need a row for each of two collections/],
    ["a row that is nobody's", `${guarded} insert into made_up values ('x', 'y', 'z');`, /the fixtures need a row for each of two collections/],
  ] as const) {
    it(`finds ${what}`, async () => {
      assert.match((await made(sql)).join("\n"), expected);
    });
  }
});
