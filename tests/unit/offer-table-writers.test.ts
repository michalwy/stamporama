import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { moduleOf } from "../../src/lib/modules";

// **Only the offers module writes the offer table** (#3310, ADR-0092). A marketplace, a sale or a
// proposal decides what happens to an offer and calls an exported function of the offers module to
// write it (`src/lib/offers/marketplace-writes.ts`, `src/lib/offers/sale-writes.ts`, and the
// module's lifecycle and update functions). One writer per table is what lets the offer row change
// shape without a search through every marketplace.
//
// This reads every source file under `src/` as text and looks for a write on the `offer` delegate
// of a Prisma client or transaction (`prisma.offer.update(`, `tx.offer.deleteMany(`, …) and for raw
// SQL that writes the `offer` table. It sees the spelling, not the types: a client held under a name
// that hides the delegate would pass, and so would a nested write through another table's relation.
// Neither exists today; the count below is what was checked by hand when the test landed.
//
// The demo data (`src/lib/demo/`) may seed any table and is let through.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(HERE, "../../src");
const LIB = path.join(SRC, "lib");

const DELEGATE_WRITE =
  /\.offer\s*\.\s*(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)\s*\(/g;
const RAW_WRITE = /\b(UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+"?offer"?[\s(]/g;

/**
 * Files outside the offers module that still write `Offer` rows themselves, below `src/`. **It only
 * shrinks**: an entry is removed by the pull request that moves its writes into the offers module,
 * and none is added. The three Facebook files move in #3311.
 */
const WRITERS_OUTSIDE_OFFERS: readonly string[] = [
  "lib/facebook-auctions.ts",
  "lib/facebook-posts.ts",
  "lib/post-proposal-lots.ts",
];

/** Every source file under `src/` but the generated client, as its path below `src/`. */
function sourceFiles(dir = SRC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      return full === path.join(SRC, "generated") ? [] : sourceFiles(full);
    }
    if (!/\.(ts|tsx|mjs)$/.test(name)) return [];
    return [path.relative(SRC, full).split(path.sep).join("/")];
  });
}

/** How many writes of the offer table a file spells out. */
function offerWrites(file: string): number {
  const text = readFileSync(path.join(SRC, file), "utf8");
  return (
    (text.match(DELEGATE_WRITE) ?? []).length +
    (text.match(RAW_WRITE) ?? []).length
  );
}

/** May this file write the offer table: the offers module, and the demo data. */
function mayWriteOffers(file: string): boolean {
  if (!file.startsWith("lib/")) return false;
  const below = path.relative(LIB, path.join(SRC, file)).split(path.sep).join("/");
  return below.startsWith("demo/") || moduleOf(below) === "offers";
}

describe("the writers of the offer table", () => {
  const writers = new Map(
    sourceFiles()
      .map((file) => [file, offerWrites(file)] as const)
      .filter(([, count]) => count > 0),
  );

  it("finds the offers module's own writes", () => {
    // A pattern that matches nothing would pass every check below.
    const own = [...writers].filter(([file]) => mayWriteOffers(file));
    const total = own.reduce((sum, [, count]) => sum + count, 0);
    assert.ok(
      own.length >= 10 && total >= 40,
      `expected the offers module's writes, found ${total} in ${own.length} files`,
    );
    for (const file of [
      "lib/offers/marketplace-writes.ts",
      "lib/offers/sale-writes.ts",
      "lib/offers/lifecycle.ts",
    ]) {
      assert.ok(writers.has(file), `the scan did not see the writes in ${file}`);
    }
  });

  it("writes the offer table only from the offers module", () => {
    const outside = [...writers.keys()].filter(
      (file) =>
        !mayWriteOffers(file) && !WRITERS_OUTSIDE_OFFERS.includes(file),
    );
    assert.deepEqual(
      outside,
      [],
      "these files write Offer rows themselves. Decide what changes there, and call an exported " +
        "function of the offers module to write it: src/lib/offers/marketplace-writes.ts for a " +
        "marketplace, src/lib/offers/sale-writes.ts for a sale or a proposal (#3310)",
    );
  });

  it("keeps no baseline entry that is no longer true", () => {
    const stale = WRITERS_OUTSIDE_OFFERS.filter((file) => !writers.has(file));
    assert.deepEqual(
      stale,
      [],
      "these no longer write Offer rows: remove them from WRITERS_OUTSIDE_OFFERS — the list only " +
        "shrinks",
    );
  });
});
