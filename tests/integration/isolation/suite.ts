// The body of a `collection-isolation-*.test.ts` file (#3461): one accounts' database for the file,
// and one test for each list it holds.
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { openIsolation, type Call, type Isolation } from "./harness";

/** Ask only the entries whose name matches, while one of them is being worked on. */
const ONLY = process.env.ISOLATION_ONLY ? new RegExp(process.env.ISOLATION_ONLY) : null;

export function isolationSuite(name: string, lists: Readonly<Record<string, () => Promise<Call[]>>>): void {
  describe(`collection isolation, ${name} (#3461)`, () => {
    let isolation: Isolation;

    before(async () => {
      isolation = await openIsolation(name.replaceAll(/\W+/g, "_"));
    });

    after(() => isolation.close());

    for (const [list, calls] of Object.entries(lists)) {
      it(`${list}: no account reaches another's collection, or its own once that is closed`, async () => {
        const reached: string[] = [];
        const entry: string[] = [];
        const closed: string[] = [];
        for (const call of await calls()) {
          if (ONLY && !ONLY.test(call.name)) continue;
          const verdict = await isolation.check(call);
          reached.push(...verdict.reached);
          entry.push(...verdict.entry);
          closed.push(...verdict.closed);
        }
        assert.deepEqual(entry, [], "with the caller's own ids an entry did something else than its list says");
        // A CI log can be read by anybody, so there it says only that there is something to look at.
        if (process.env.CI) assert.equal(reached.length, 0, "something was reached: run this file locally to read what");
        assert.deepEqual(reached, []);
        assert.deepEqual(closed, [], "the caller's own collection was closed (#3485), and this reached it all the same");
      });
    }
  });
}
