import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { createRestrictedRole, type RestrictedRole } from "./isolation/restricted-role";
import { rolledBack } from "./isolation/policies";

// Eleven child tables have the collection of their parent in a column of their own (ADR-0095, decision 1),
// because the policy that looks it up through the parent makes a long list slow: eight since
// `20261222091000_collection_of_stamp_and_issue_rows` (#3464) and three of a copy's since
// `20261222111000_collection_of_copy_rows` (#3466). A later release's policies compare that column and
// nothing else, so from its migration on it has to be right in every row: those that were there, those
// the previous release writes without knowing of it, and those written as the role the policies bind.
//
// `prisma migrate deploy` runs a migration on a fresh database, where there is nothing to fill. So the
// test makes a database of its own as it was before the first of them, with two collections in it, and
// then runs the migrations' own bytes. The suite's database is never touched.

const MIGRATIONS = path.join(process.cwd(), "prisma", "migrations");
const FIRST = "20261222091000_collection_of_stamp_and_issue_rows";
const LAST = "20261222111000_collection_of_copy_rows";
const migrationSql = (name: string) => readFileSync(path.join(MIGRATIONS, name, "migration.sql"), "utf8");

type Parent = "stamp" | "issue" | "item";
/** Each table, its parent, and a new row under `parent` for collection `c`, as the previous release writes it. */
const TABLES: readonly (readonly [table: string, parent: Parent, insert: (parent: string, c: string) => string])[] = [
  ["stamp_translation", "stamp", (p) => `("stampId", language, name) values ('${p}', 'fr', 'Nouveau')`],
  ["stamp_collection_area", "stamp", (p, c) => `("stampId", "collectionAreaId") values ('${p}', '${c}-area2')`],
  ["stamp_catalog_number", "stamp", (p, c) => `("stampId", "catalogVendorId", number) values ('${p}', '${c}-vendor2', '77')`],
  ["stamp_catalog_price", "stamp", (p, c) => `(id, "stampId", "catalogEditionId", "conditionId", price, currency) values ('new', '${p}', '${c}-edition', '${c}-used', 7, 'EUR')`],
  ["stamp_unsettled_price", "stamp", (p, c) => `(id, "stampId", "catalogEditionId", "conditionId", price, currency) values ('new', '${p}', '${c}-edition', '${c}-used', 7, 'EUR')`],
  ["issue_translation", "issue", (p) => `("issueId", language, name) values ('${p}', 'fr', 'Nouveau')`],
  ["issue_catalog_number", "issue", (p, c) => `("issueId", "catalogVendorId", "firstNumber") values ('${p}', '${c}-vendor2', '77')`],
  ["issue_member", "issue", (p, c) => `("issueId", "stampId") values ('${p}', '${c}-stamp2')`],
  ["item_stamp", "item", (p, c) => `(id, "itemId", "stampId", "sortOrder") values ('new', '${p}', '${c}-stamp', 1)`],
  ["item_platform_exclusion", "item", (p, c) => `(id, "itemId", "platformId") values ('new', '${p}', '${c}-platform')`],
  ["item_variant_history", "item", (p, c) => `(id, "itemId", "fromStampId", "toStampId") values ('new', '${p}', '${c}-stamp2', '${c}-stamp')`],
];

/** A collection with a row in each of the tables, written with the columns there were before. */
const collection = (c: string) => `
  insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") values ('${c}-user', '${c}', '${c}@example.com', true, now(), now());
  insert into collection (id, slug, name, "baseCurrency", "ownerId") values ('${c}', '${c}', '${c}', 'EUR', '${c}-user');
  insert into catalog_vendor (id, "collectionId", name, abbreviation) values ('${c}-vendor', '${c}', 'Michel', 'Mi'), ('${c}-vendor2', '${c}', 'Scott', 'Sc');
  insert into catalog_name (id, "vendorId", name, currency) values ('${c}-catalog', '${c}-vendor', 'Europa', 'EUR');
  insert into catalog_edition (id, "catalogNameId", year) values ('${c}-edition', '${c}-catalog', 2026);
  insert into stamp_condition (id, "collectionId", name, abbreviation, "sortOrder") values ('${c}-mint', '${c}', 'Mint', '**', 0), ('${c}-used', '${c}', 'Used', 'o', 1);
  insert into collection_area (id, "collectionId", name) values ('${c}-area', '${c}', 'Poland'), ('${c}-area2', '${c}', 'Danzig');
  insert into issue (id, "collectionId", "collectionAreaId", "issueNo", name) values ('${c}-issue', '${c}', '${c}-area', 1, 'Birds'), ('${c}-issue2', '${c}', '${c}-area', 2, 'Trains');
  insert into stamp (id, "collectionId", name) values ('${c}-stamp', '${c}', 'Stork'), ('${c}-stamp2', '${c}', 'Crane');
  insert into stamp_translation ("stampId", language, name) values ('${c}-stamp', 'de', 'Storch'), ('${c}-stamp2', 'de', 'Kranich');
  insert into stamp_collection_area ("stampId", "collectionAreaId", "isPrimary") values ('${c}-stamp', '${c}-area', true), ('${c}-stamp2', '${c}-area', true);
  insert into stamp_catalog_number ("stampId", "catalogVendorId", number) values ('${c}-stamp', '${c}-vendor', '12'), ('${c}-stamp2', '${c}-vendor', '13');
  insert into stamp_catalog_price (id, "stampId", "catalogEditionId", "conditionId", price, currency) values ('${c}-price', '${c}-stamp', '${c}-edition', '${c}-mint', 5, 'EUR');
  insert into stamp_unsettled_price (id, "stampId", "catalogEditionId", "conditionId", price, currency) values ('${c}-unsettled', '${c}-stamp', '${c}-edition', '${c}-mint', 2, 'EUR');
  insert into issue_translation ("issueId", language, name) values ('${c}-issue', 'de', 'Vögel');
  insert into issue_catalog_number ("issueId", "catalogVendorId", "firstNumber", "lastNumber") values ('${c}-issue', '${c}-vendor', '12', '13');
  insert into issue_member ("issueId", "stampId", "sortOrder") values ('${c}-issue', '${c}-stamp', 0);
  insert into platform (id, "collectionId", name) values ('${c}-platform', '${c}', 'Allegro');
  insert into item (id, "collectionId", "itemNo", "stampId", "conditionId") values ('${c}-item', '${c}', 1, '${c}-stamp', '${c}-mint'), ('${c}-item2', '${c}', 2, '${c}-stamp2', '${c}-mint');
  insert into item_stamp (id, "itemId", "stampId", "sortOrder") values ('${c}-carried', '${c}-item', '${c}-stamp', 0), ('${c}-carried2', '${c}-item2', '${c}-stamp2', 0);
  insert into item_platform_exclusion (id, "itemId", "platformId") values ('${c}-kept-off', '${c}-item', '${c}-platform');
  insert into item_variant_history (id, "itemId", "fromStampId", "toStampId") values ('${c}-refined', '${c}-item', '${c}-stamp2', '${c}-stamp');`;

describe("the collection of a child row (#3464, #3466)", () => {
  const name = `child_rows_${process.pid}_${Date.now()}`;
  let server: Client;
  let client: Client;
  let role: RestrictedRole;
  let asBefore: Record<string, unknown[]>;

  /** Every row as JSON without the new column, so that a changed value of any other column shows. */
  const rows = async () => {
    const all: Record<string, unknown[]> = {};
    for (const [table] of TABLES) {
      all[table] = (await client.query(`select to_jsonb(t) - 'collectionId' as row from "${table}" t order by (to_jsonb(t) - 'collectionId')::text`)).rows.map((r) => r.row);
    }
    return all;
  };
  const collectionsOf = async (table: string, where = "true") =>
    (await client.query(`select "collectionId" as c from "${table}" where ${where} order by 1`)).rows.map((r) => r.c as string | null);

  before(async () => {
    server = new Client({ connectionString: process.env.DATABASE_URL! });
    await server.connect();
    await server.query(`create database ${name}`);
    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = `/${name}`;
    client = new Client({ connectionString: url.toString() });
    await client.connect();
    const upToLast = readdirSync(MIGRATIONS).filter((dir) => /^\d{14}_/.test(dir) && dir <= LAST).sort();
    for (const migration of upToLast.filter((dir) => dir < FIRST)) await client.query(migrationSql(migration));
    for (const c of ["own", "other"]) await client.query(collection(c));
    asBefore = await rows();
    for (const migration of upToLast.filter((dir) => dir >= FIRST)) await client.query(migrationSql(migration));
    role = await createRestrictedRole(client, url.toString());
  });
  after(async () => {
    await client?.end();
    await server.query(`drop database if exists ${name} with (force)`);
    await role?.drop(server);
    await server.end();
  });

  it("writes the parent's collection into every row there is, and changes nothing else", async () => {
    assert.deepEqual(await rows(), asBefore);
    for (const [table, parent] of TABLES) {
      const { rows: found } = await client.query(
        `select c."collectionId" as own, p."collectionId" as parents from "${table}" c join "${parent}" p on p.id = c."${parent}Id"`
      );
      assert.ok(found.length >= 2, `${table} has a row in each collection`);
      for (const row of found) assert.equal(row.own, row.parents, table);
    }
  });

  for (const [table, parent, insert] of TABLES) {
    const key = `"${parent}Id"`;
    const acting = async (sql: string) => {
      await client.query("savepoint acting");
      await client.query("select set_config('stamporama.collection_id', 'own', true)");
      await client.query(`set local role ${role.name}`);
      try {
        return await client.query(sql);
      } catch (error) {
        await client.query("rollback to savepoint acting");
        throw error;
      } finally {
        await client.query("reset role");
      }
    };

    it(`fills ${table} for a write that does not name the column`, async () => {
      await rolledBack(client, async () => {
        const { rows: made } = await client.query(`insert into "${table}" ${insert(`own-${parent}2`, "own")} returning "collectionId" as c`);
        assert.deepEqual(made, [{ c: "own" }]);
      });
    });

    it(`keeps the parent's collection in ${table} whatever a write says`, async () => {
      await rolledBack(client, async () => {
        await client.query(`update "${table}" set "collectionId" = 'other' where ${key} = 'own-${parent}'`);
        await client.query(`update "${table}" set "collectionId" = null where ${key} = 'other-${parent}'`);
        assert.deepEqual([...new Set(await collectionsOf(table, `${key} = 'own-${parent}'`))], ["own"]);
        assert.deepEqual([...new Set(await collectionsOf(table, `${key} = 'other-${parent}'`))], ["other"]);
      });
    });

    it(`follows ${table}'s row to another parent`, async () => {
      await rolledBack(client, async () => {
        await client.query(`delete from "${table}" where ${key} = 'other-${parent}'`);
        await client.query(`update "${table}" set ${key} = 'other-${parent}' where ${key} = 'own-${parent}'`);
        assert.deepEqual([...new Set(await collectionsOf(table, `${key} = 'other-${parent}'`))], ["other"]);
      });
    });

    it(`fills ${table} for the role the policies bind, and lets it write to its own parent only`, async () => {
      await rolledBack(client, async () => {
        assert.deepEqual((await acting(`insert into "${table}" ${insert(`own-${parent}2`, "own")} returning "collectionId" as c`)).rows, [{ c: "own" }]);
        await assert.rejects(acting(`insert into "${table}" ${insert(`other-${parent}2`, "other")}`), /row-level security policy/);
      });
    });
  }
});
