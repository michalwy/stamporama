import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";

// What one delete meets on its way, read from the database's own constraints (#3551).
//
// A deleted row takes along what belongs to it (`ON DELETE CASCADE`), and is refused while something else
// still holds it (`RESTRICT`, `NO ACTION`). PostgreSQL works in rounds: the rows that go in one round are
// asked in the next who holds them, among the cascades of that round. So a holder that goes no later than
// what it holds is never in the way. One that goes a round later is in the way or not **by the order of the
// triggers' names**, which nobody chose and which a dump and restore changes, and one that goes later still
// always is. No delete of the app may rest on such an order.

interface Reference {
  readonly from: string;
  readonly column: string;
  readonly to: string;
  readonly cascade: boolean;
  readonly required: boolean;
}

describe("the order of deleting", () => {
  let references: Reference[];
  let holds: Reference[];

  before(async () => {
    references = await prisma.$queryRaw<Reference[]>`
      SELECT f.relname AS "from", a.attname AS "column", t.relname AS "to",
             c.confdeltype = 'c' AS "cascade", a.attnotnull AS "required"
      FROM pg_constraint c
      JOIN pg_class f ON f.oid = c.conrelid
      JOIN pg_class t ON t.oid = c.confrelid
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND c.confdeltype IN ('c', 'r', 'a')
        AND f.relnamespace = 'public'::regnamespace`;
    holds = references.filter((reference) => !reference.cascade);
  });

  /** The tables a delete from `table` reaches, each with the round its rows go in. */
  function roundsFrom(table: string): Map<string, number> {
    const rounds = new Map([[table, 0]]);
    for (const [reached, round] of rounds) {
      for (const { from, to, cascade } of references) {
        if (cascade && to === reached && !rounds.has(from)) rounds.set(from, round + 1);
      }
    }
    return rounds;
  }

  /** What may still hold a row that a delete from `table` takes, once the tables in `empty` are empty. */
  function inTheWay(table: string, empty: ReadonlySet<string>, given: readonly Reference[] = holds): string[] {
    const rounds = roundsFrom(table);
    return given
      .filter(({ from, to }) => {
        const goes = rounds.get(to);
        return goes !== undefined && !empty.has(from) && !((rounds.get(from) ?? Infinity) <= goes);
      })
      .map(({ from, column, to }) => `${from}.${column} holds ${to}`);
  }

  it("matters for no table but the collection and the account", () => {
    const wrong = [...new Set(references.map(({ to }) => to))]
      .filter((table) => table !== "collection" && table !== "user")
      .flatMap((table) => {
        const reached = roundsFrom(table);
        // A holder the delete does not reach at all is a refusal somebody wanted: a condition in use.
        const own = holds.filter(({ from }) => reached.has(from));
        return inTheWay(table, new Set(), own).map((what) => `deleting from ${table}: ${what}`);
      });
    assert.deepEqual(wrong, []);
  });

  it("matters for no account once its collections are gone", () => {
    const withCollections = roundsFrom("collection");
    const own = holds.filter(({ to }) => !withCollections.has(to));
    assert.deepEqual(inTheWay("user", new Set(withCollections.keys()), own), []);
  });

  it("leaves no ring in a collection emptied table by table, whatever the order", () => {
    // `emptyCollectionTableByTable` deletes the give lines of trades first, so no copy is held by one.
    const given = holds.filter(({ from, to }) => !(from === "trade_line" && to === "item"));
    assert.equal(given.length, holds.length - 1, "the ring that step breaks is still there");

    const empty = new Set<string>();
    const direct = references.filter(({ to, cascade }) => cascade && to === "collection").map(({ from }) => from);
    let left = [...new Set(direct)].sort();
    for (;;) {
      const refused = left.filter((table) => inTheWay(table, empty, given).length > 0);
      if (refused.length === left.length) break;
      for (const table of left) if (!refused.includes(table)) empty.add(table);
      left = refused;
      // What cannot be without a row of an emptied table is empty too.
      for (let size = -1; size !== empty.size; ) {
        size = empty.size;
        for (const { from, to, cascade, required } of references) if (cascade && required && empty.has(to)) empty.add(from);
      }
    }
    // The collection's own row holds one of its scanning profiles, so that table goes with the collection.
    const why = left.flatMap((table) => inTheWay(table, empty, given).map((what) => `${table}: ${what}`));
    assert.deepEqual(left, ["scanning_profile"], why.join("\n"));
  });
});
