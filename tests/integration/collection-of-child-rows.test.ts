import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { Client } from "pg";
import { createRestrictedRole, type RestrictedRole } from "./isolation/restricted-role";
import { rolledBack } from "./isolation/policies";

// Twenty-two child tables have the collection of their parent in a column of their own (ADR-0095), for one
// of two reasons. A policy that looks it up through the parent makes a long list slow (decision 1), or the
// row is found before anybody knows which collection to act for, and says it (decisions 3 and 5).
//
// - Of a stamp and an issue eight, since `20261222091000_collection_of_stamp_and_issue_rows` (#3464), and of
//   a copy three, since `20261222111000_collection_of_copy_rows` (#3466): all for the first reason.
// - Of an offer four, since `20261222131000_collection_of_offer_rows` (#3468): the queue of its photos and the
//   link to its specification for the second, its sets and their copies for the first. And the photo of a
//   Facebook lot, a queue again, since `20261222181000_collection_of_lot_photo_rows` (#3472).
// - Of a sale three, since `20261222141000_collection_of_sale_rows` (#3469): its link for the second, its lines
//   and their copies for the first.
// - Of a trade its link, and followed lots with their lines, since
//   `20261222161000_collection_of_lot_and_trade_link_rows` (#3470).
//
// Their policies compare that column and nothing else since the migrations in `TURNS` (#3521, #3549), so a
// row with an empty one would be lost from sight. The column has to be right in every row: those that were
// there, those the previous release writes without knowing of it, and those written as the role the policies
// bind.
//
// `prisma migrate deploy` runs a migration on a fresh database, where there is nothing to fill. So the
// test makes a database of its own as it was before the first of them, with two collections in it, and
// then runs the migrations' own bytes. Before each that turns the policies it empties the column of one
// collection's rows, which nothing in the app can do. The suite's database is never touched.

const MIGRATIONS = path.join(process.cwd(), "prisma", "migrations");
const FIRST = "20261222091000_collection_of_stamp_and_issue_rows";
const migrationSql = (name: string) => readFileSync(path.join(MIGRATIONS, name, "migration.sql"), "utf8");

type Parent = "stamp" | "issue" | "item" | "offer" | "offer_set" | "sale" | "sale_line" | "trade" | "auction_sale" | "auction_lot";
const keyOf = (parent: Parent) => `"${parent.replace(/_(.)/, (_, letter: string) => letter.toUpperCase())}Id"`;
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
  ["offer_photo_generation", "offer", (p) => `(id, "offerId") values ('new', '${p}')`],
  ["offer_specification_share_token", "offer", (p) => `(id, "offerId", "tokenHash", "contentsHash") values ('new', '${p}', 'new', 'new')`],
  ["offer_set", "offer", (p) => `(id, "offerId") values ('new', '${p}')`],
  ["offer_set_item", "offer_set", (p, c) => `("offerSetId", "itemId") values ('${p}', '${c}-item2')`],
  ["facebook_lot_photo", "offer", (p) => `(id, "offerId") values ('new', '${p}')`],
  ["sale_share_token", "sale", (p) => `(id, "saleId", "tokenHash") values ('new', '${p}', 'new')`],
  ["sale_line", "sale", (p) => `(id, "saleId", price) values ('new', '${p}', 5)`],
  ["sale_line_item", "sale_line", (p, c) => `("saleLineId", "itemId") values ('${p}', '${c}-item2')`],
  ["trade_share_token", "trade", (p) => `(id, "tradeId", "tokenHash") values ('new', '${p}', 'new')`],
  ["auction_lot", "auction_sale", (p) => `(id, "auctionSaleId", "auctionLotNo", "endsAt") values ('new', '${p}', 7, now())`],
  ["auction_lot_line", "auction_lot", (p, c) => `(id, "auctionLotId", "stampId") values ('new', '${p}', '${c}-stamp2')`],
];

/** The migrations that turned the policies to the column, and the parents of the tables each did it for. */
const TURNS: readonly (readonly [migration: string, parents: readonly Parent[]])[] = [
  ["20261222125000_child_rows_kept_by_their_own_collection", ["stamp", "issue", "item"]],
  [
    "20261223010000_offer_sale_and_auction_rows_kept_by_their_own_collection",
    ["offer", "offer_set", "sale", "sale_line", "trade", "auction_sale", "auction_lot"],
  ],
];
const LAST = TURNS.at(-1)![0];
const TABLE_NAMES = TABLES.map(([table]) => table);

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
  insert into item_variant_history (id, "itemId", "fromStampId", "toStampId") values ('${c}-refined', '${c}-item', '${c}-stamp2', '${c}-stamp');
  insert into offer (id, "collectionId", "offerNo", "platformId", price, currency) values ('${c}-offer', '${c}', 1, '${c}-platform', 5, 'EUR'), ('${c}-offer2', '${c}', 2, '${c}-platform', 5, 'EUR');
  insert into offer_photo_generation (id, "offerId") values ('${c}-run', '${c}-offer');
  insert into facebook_lot_photo (id, "offerId") values ('${c}-lot-photo', '${c}-offer');
  insert into offer_specification_share_token (id, "offerId", "tokenHash", "contentsHash") values ('${c}-link', '${c}-offer', '${c}-hash', 'contents');
  insert into offer_set (id, "offerId") values ('${c}-offer_set', '${c}-offer'), ('${c}-offer_set2', '${c}-offer2');
  insert into offer_set_item ("offerSetId", "itemId") values ('${c}-offer_set', '${c}-item');
  insert into sale (id, "collectionId", "saleNo", "platformId", "soldAt", currency) values ('${c}-sale', '${c}', 1, '${c}-platform', now(), 'EUR'), ('${c}-sale2', '${c}', 2, '${c}-platform', now(), 'EUR');
  insert into sale_share_token (id, "saleId", "tokenHash") values ('${c}-buyers', '${c}-sale', '${c}-buyers');
  insert into sale_line (id, "saleId", price) values ('${c}-sale_line', '${c}-sale', 5), ('${c}-sale_line2', '${c}-sale2', 5);
  insert into sale_line_item ("saleLineId", "itemId") values ('${c}-sale_line', '${c}-item');
  insert into contact (id, "collectionId", name) values ('${c}-partner', '${c}', 'Karel');
  insert into trade (id, "collectionId", "tradeNo", "partnerId", currency) values ('${c}-trade', '${c}', 1, '${c}-partner', 'EUR'), ('${c}-trade2', '${c}', 2, '${c}-partner', 'EUR');
  insert into trade_share_token (id, "tradeId", "tokenHash") values ('${c}-partners', '${c}-trade', '${c}-partners');
  insert into auction_sale (id, "collectionId", "sellerId", "platformId", name, currency) values ('${c}-auction_sale', '${c}', '${c}-partner', '${c}-platform', 'Köhler 385', 'EUR'), ('${c}-auction_sale2', '${c}', '${c}-partner', '${c}-platform', 'Köhler 386', 'EUR');
  insert into auction_lot (id, "auctionSaleId", "auctionLotNo", "endsAt") values ('${c}-auction_lot', '${c}-auction_sale', 1, now()), ('${c}-auction_lot2', '${c}-auction_sale2', 2, now());
  insert into auction_lot_line (id, "auctionLotId", "stampId") values ('${c}-line', '${c}-auction_lot', '${c}-stamp');`;

describe("the collection of a child row (#3464, #3466, #3468, #3469, #3470, #3472, #3521, #3549)", () => {
  const name = `child_rows_${process.pid}_${Date.now()}`;
  let server: Client;
  let client: Client;
  let role: RestrictedRole;
  let asBefore: Record<string, unknown[]>;
  /** Whose each row was once the column was there, before its policy turned to it. */
  const onceFilled: Awaited<ReturnType<typeof collections>> = {};
  /** How many rows of each table had an empty column when the policies turned to it. */
  const emptied: Record<string, number> = {};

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

  /** Each row's own collection next to its parent's. */
  const collections = async (tables = TABLES) => {
    const all: Record<string, { own: string | null; parents: string }[]> = {};
    for (const [table, parent] of tables) {
      all[table] = (await client.query(`select c."collectionId" as own, p."collectionId" as parents from "${table}" c join "${parent}" p on p.id = c.${keyOf(parent)}`)).rows;
    }
    return all;
  };
  const assertEachItsParents = (found: Awaited<ReturnType<typeof collections>>) => {
    for (const [table, rowsFound] of Object.entries(found)) {
      assert.ok(rowsFound.length >= 2, `${table} has a row in each collection`);
      for (const row of rowsFound) assert.equal(row.own, row.parents, table);
    }
  };

  before(async () => {
    server = new Client({ connectionString: process.env.DATABASE_URL! });
    await server.connect();
    await server.query(`create database ${name}`);
    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = `/${name}`;
    client = new Client({ connectionString: url.toString() });
    await client.connect();
    const migrations = readdirSync(MIGRATIONS).filter((dir) => /^\d{14}_/.test(dir) && dir <= LAST).sort();
    for (const migration of migrations.filter((dir) => dir < FIRST)) await client.query(migrationSql(migration));
    for (const c of ["own", "other"]) await client.query(collection(c));
    asBefore = await rows();
    for (const migration of migrations.filter((dir) => dir >= FIRST)) {
      const turn = TURNS.find(([name]) => name === migration);
      if (turn) {
        const turned = TABLES.filter(([, parent]) => turn[1].includes(parent));
        Object.assign(onceFilled, await collections(turned));
        await client.query("set session_replication_role = replica");
        for (const [table] of turned) {
          emptied[table] = (await client.query(`update "${table}" set "collectionId" = null where "collectionId" = 'own'`)).rowCount ?? 0;
        }
        await client.query("reset session_replication_role");
      }
      await client.query(migrationSql(migration));
    }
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
    assert.deepEqual(Object.keys(onceFilled).sort(), [...TABLE_NAMES].sort());
    assertEachItsParents(onceFilled);
  });

  it("fills what is empty before a policy relies on it, and lets no row be empty from then on", async () => {
    for (const table of TABLE_NAMES) assert.ok(emptied[table] > 0, `${table} had an empty row`);
    assertEachItsParents(await collections());
    const { rows: nullable } = await client.query(
      `select table_name from information_schema.columns where column_name = 'collectionId' and is_nullable = 'YES' and table_name = any($1)`,
      [TABLE_NAMES]
    );
    assert.deepEqual(nullable, []);
  });

  it("loses no row from sight: each collection reads all of its own, by the row alone", async () => {
    const all = await collections();
    await rolledBack(client, async () => {
      for (const c of ["own", "other"]) {
        await client.query("select set_config('stamporama.collection_id', $1, true)", [c]);
        await client.query(`set local role ${role.name}`);
        for (const [table] of TABLES) {
          const { rows: seen } = await client.query(`select "collectionId" as c, count(*)::int as n from "${table}" group by 1`);
          assert.deepEqual(seen, [{ c, n: all[table].filter((row) => row.parents === c).length }], table);
        }
        await client.query("reset role");
      }
    });
    const { rows: policies } = await client.query(
      `select tablename, qual, with_check from pg_policies where policyname = 'collection_scope' and tablename = any($1)`,
      [TABLE_NAMES]
    );
    assert.equal(policies.length, TABLE_NAMES.length);
    for (const { tablename, qual, with_check } of policies) {
      assert.equal(qual, `("collectionId" = current_setting('stamporama.collection_id'::text, true))`, tablename);
      assert.equal(with_check, qual, tablename);
    }
  });

  for (const [table, parent, insert] of TABLES) {
    const key = keyOf(parent);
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
