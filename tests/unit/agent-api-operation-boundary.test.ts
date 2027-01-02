import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// **The agent writes inside Stamporama and nowhere else** (#711, #712; `agent-api.md`, *What is
// deliberately absent*). It never publishes to a marketplace, never moves a listing's lifecycle,
// never claims a live listing has been brought back into step with this record — and since #712 it
// never reaches a **counterparty** either: no trade proposal, no share token, no partner feedback,
// no closing, nothing to Colnect.
//
// That boundary is enforced by **absence** — there is no such operation in the registry — and an
// absence is exactly the kind of thing that stops being true without anything going red. #711's
// *Done when* says *no publish-shaped operation exists in the registry* and #712's says the same of
// a send-shaped one, and a sentence is not a check.
//
// **Two tests answer each of them and they fail on different things, which is why there are two.**
// `tests/integration/agent-api-offers.test.ts` and `tests/integration/agent-api-trades.test.ts`
// enumerate `OPERATIONS` and fail on a publish-shaped or send-shaped **name** — the mistake
// somebody makes deliberately. This one fails on an operation module **reaching a domain function
// that does the act**, whatever the operation is called, which is the mistake somebody makes
// without noticing. A name guard alone would pass an operation called `finalize_listing` or
// `tidy_up_trade`; this one would not.
//
// **The two boundaries are not the same shape, and reading this file as one list of one thing is
// the mistake to avoid** (#712). Publishing is an **outbound act** with a handful of entry points
// all doing one kind of thing, which is what made #711's list tight. Nothing in this app posts
// anything to a trading partner at all — the partner opens a link — so *sending* has no single
// chokepoint, and the trade half of the map below is **six kinds of act** rather than one: minting
// or altering or revoking the share link, writing as the partner, moving the lifecycle, recording
// what actually arrived, closing into a purchase, and claiming a Colnect list is in step. Each is
// labelled with which it is, because a seventh kind is what a later reader will have to recognise
// and there is no pattern here to recognise it by.
//
// **It is a unit test even though it is about the registry**, because it *reads* the modules off
// disk rather than importing them: `tests/unit/` may not import `registry.ts`, which carries
// handlers and so reaches Prisma (`agent-api.md`). Reading is not importing, and the walk is the
// one `unit-suite-purity.test.ts` already does for the other direction of the same cut.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const AGENT_API = path.join(ROOT, "src/lib/agent-api");

/**
 * The domain functions that take a listing public or move its lifecycle, and what each one is.
 *
 * **It is a list of *acts*, not of modules**, which is what makes it survive a refactor: a function
 * that moves house keeps its name, and a new way of publishing gets a new name that whoever adds it
 * will have to add here — with the issue body in front of them, which is the moment the question is
 * worth asking.
 *
 * `markOfferListingSynced` is on it and looks out of place. It writes nothing to a marketplace; it
 * *asserts* that the live listing already matches this record (#542), which clears the one flag
 * telling the collector a public listing is wrong. An agent that could clear it could hide exactly
 * the thing this surface is not allowed to touch.
 */
const FORBIDDEN = new Map<string, string>([
  // ── Publishing to a marketplace (#711) — one kind of act, several doors ──
  ["publishOffer", "posts a listing to its marketplace and moves it to `active`"],
  ["recordOfferListed", "records a listing as posted, activating the offer (#412)"],
  ["setOfferState", "moves a listing's lifecycle, `active` included"],
  ["markOfferListingSynced", "claims the live listing matches this record, clearing the drift flag (#542)"],
  ["publishOfferToAllegro", "creates the listing on Allegro through its API (#477)"],
  ["activateAllegroDraft", "takes an Allegro draft live (#477)"],
  ["buildDelcampeUploadBundle", "writes the CSV Delcampe's uploader creates listings from (#610)"],

  // ── Reaching a counterparty (#712) — six different kinds of act ──
  // 1. The share link **is** how a trade reaches a partner (#640). There is no *send*: minting the
  //    link is the act, altering what it discloses is a second one, and revoking it breaks an
  //    address somebody is halfway through reading.
  ["createTradeShareToken", "mints the link a trading partner reads the list at (#640)"],
  ["setTradeShareOptions", "changes what the partner's link discloses, the figures included (#640)"],
  ["revokeTradeShareToken", "breaks the link a partner is holding (#640)"],
  // 2. Writing **as** the partner. These are the endpoints behind the page with no session on it;
  //    an agent calling them would be putting words in a real person's mouth.
  ["savePartnerTradeFeedback", "writes what the partner said about a line, as the partner (#641)"],
  ["saveTradeCopyProposal", "writes the partner's request for a particular copy, as the partner (#658)"],
  // 3. Answering the partner. #712 puts trade feedback out of scope in both directions: accepting a
  //    rejection deletes a line off a list somebody agreed to, and dismissing one closes a question
  //    the partner asked and is waiting on.
  ["resolveTradeFeedback", "settles what the partner asked for, which can delete a line (#641)"],
  ["dismissTradeCopyProposal", "closes the partner's copy request without answering it (#658)"],
  // 4. Moving the lifecycle. `shared` is the partner being handed the list, `agreed` is the
  //    handshake that freezes it, `closed` and `cancelled` end it — one function, all four.
  ["setTradeStatus", "moves a trade's lifecycle: `shared`, `agreed`, `closed` and `cancelled` (ADR-0039 §5)"],
  ["setTradeShipping", "records that a parcel was posted or arrived, which is after the handshake (ADR-0039 §4)"],
  // 5. Recording what actually moved, and closing. Both are past `agreed` by construction.
  ["setTradeLineFulfillment", "records what became of a line after the handshake (#642)"],
  ["createTradePurchase", "closes a trade into a purchase, carrying the cost basis over (#644)"],
  // 6. Claiming Colnect is in step. **The `markOfferListingSynced` analogue exactly**: it writes
  //    nothing to Colnect and it clears the one flag telling the collector that the public record
  //    and this one disagree.
  ["markColnectApplied", "claims a difference has been carried out on Colnect, clearing the report (#689)"],
]);

// **The Colnect clause is guarded by the architecture rather than by this list, and that is worth
// stating because it is the one entry nobody can add correctly by reading `src/` alone.**
//
// **This app does write to Colnect.** `extension/src/platform/colnect/list-write.ts` builds
// `POST /item/col` — `act=check` for list membership, and since #704 `act=cond` / `act=quantity` /
// `act=x_cond_qty` to correct the quantity and grades of an entry the run has just created
// (#689, ADR-0042 §*What is written* and §*An addition carries its quantity and grades*).
// `list-export.ts` asks for a list's export under the same authority and is a **read** (#690).
// It runs in the **content script**, on a colnect.com page, under the collector's
// own session cookie, same-origin because the call carries no CSRF token. No `/api/v1` handler can
// reach it: it is a different package, shipped to the collector's browser rather than run on the
// server, so there is no import for this list to forbid and nothing for it to catch.
//
// `markColnectApplied` above is the one thing on **this** side that touches the Colnect story at
// all, and it writes nothing outbound: it clears the flag saying the public record and this one
// disagree, which is why it is forbidden for `markOfferListingSynced`'s reason and not for being a
// Colnect write.
//
// **An earlier draft of this comment said the clause was *vacuous today* because *nothing in this
// tree writes to Colnect over the wire*.** It is quoted because it was asserted in a report before
// it was checked, and because the mistake is the reusable part: the grep behind it was
// `grep -rln 'colnect.com' src/`, which is one package of a two-package repository, and the
// conclusion was stated about *the tree*. `git grep -lF 'colnect.com'` answers **59 files**, 17 of
// them under `extension/`.

// **`deleteTrade` was weighed and left off, on `getOfferListingKit`'s reasoning.** It destroys a
// trade, which is worse than most things here — and it is not a *send*, and no operation calls it.
// Putting it on this list would make the list mean *anything dangerous* rather than *the acts that
// reach somebody else*, and a list that means two things is one a later reader cannot add to
// correctly. That there is no `delete_trade` operation is a fact about the registry, which is what
// the name guards beside this one are for.

// **`getOfferListingKit` was weighed and left off, and the reasoning matters more than the verdict.**
// The listing kit (#405) is the payload a marketplace form is filled from, so it *looks* like the
// sharpest thing to ban. It publishes nothing and moves nothing: it is a read, it already answers to
// this same Assistant token on its own endpoint, and its refusals are about whether the goods are
// described truthfully. Banning it here would make this list mean *anything near a marketplace*
// rather than *the acts that go public*, and a list that means two things is one a later reader
// cannot add to correctly. The kit is out of #711's scope because #711 did not ask for it, which is
// a fact about the registry and is what the name guard beside this one is for.

/** Every module the registry reaches for a handler — the server side of the layer. */
function operationModules(): string[] {
  const dir = path.join(AGENT_API, "operations");
  return readdirSync(dir)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => path.join(dir, name))
    .concat(path.join(AGENT_API, "registry.ts"));
}

/**
 * The value bindings a file imports, read off the real parse tree.
 *
 * A regex over the source would count a **comment** naming `publishOffer` as a hit, and every one
 * of these modules explains at length why it does not publish — so the first thing a hand-written
 * pattern would flag is the documentation of the rule it is checking. That is not a hypothetical:
 * `operations/offers.ts` names five of these seven in its own header.
 */
function importedBindings(file: string): { name: string; from: string }[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.ESNext,
    /* setParentNodes */ false,
    ts.ScriptKind.TS
  );
  const found: { name: string; from: string }[] = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    // `import type` is erased before the module runs and can call nothing.
    if (statement.importClause?.isTypeOnly) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    const from = ts.isStringLiteral(statement.moduleSpecifier) ? statement.moduleSpecifier.text : "";
    for (const element of bindings.elements) {
      if (element.isTypeOnly) continue;
      // The *imported* name, not the local alias: renaming on the way in must not get past this.
      found.push({ name: (element.propertyName ?? element.name).text, from });
    }
  }
  return found;
}

describe("the agent API's operation modules (#711, #712)", () => {
  it("reach no domain function that publishes a listing, moves a state, or reaches a counterparty", () => {
    const modules = operationModules();
    assert.ok(
      modules.length >= 6,
      `expected to find the operation modules, found ${modules.length}`
    );

    const breaches: string[] = [];
    for (const file of modules) {
      for (const { name, from } of importedBindings(file)) {
        const why = FORBIDDEN.get(name);
        if (why) {
          breaches.push(
            `${path.relative(ROOT, file)} imports \`${name}\` from "${from}" — it ${why}`
          );
        }
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `The agent API never publishes to a marketplace, never moves a listing's or a trade's lifecycle, and never reaches a counterparty (#711, #712).\n  ${breaches.join("\n  ")}`
    );
  });

  it("would notice one, which is the half a green control cannot show on its own", () => {
    // The control's own control. A guard that has never been seen to fail is indistinguishable from
    // one that cannot fail (#814), and here the thing most likely to break it is silent: the parse
    // walk returning nothing at all — a renamed directory, a changed file extension — would leave
    // every assertion above green over an empty set.
    //
    // **Two fixtures since #712, because the two halves of the map are proved by different files**:
    // a green offers module says nothing about whether the walk can see the trade modules at all.
    for (const [relative, allowed] of [
      // `patchOffer` is a write this surface *is* allowed to make, so it is exactly the binding that
      // proves the instrument sees writing imports and is not simply blind to all of them.
      ["operations/offers.ts", "patchOffer"],
      // The same, one boundary over: `addTradeGiveLines` writes lines onto a trade, which is #712's
      // whole point, while `setTradeStatus` four lines away in the same module's domain is not.
      ["operations/trades.ts", "addTradeGiveLines"],
    ] as const) {
      const fixture = path.join(AGENT_API, relative);
      const names = importedBindings(fixture).map((binding) => binding.name);
      assert.ok(
        names.length > 10,
        `the walk read almost nothing out of ${path.relative(ROOT, fixture)}`
      );
      assert.ok(
        names.includes(allowed),
        `the walk did not see the writes that are allowed in ${relative}`
      );
      assert.ok(
        !names.some((name) => FORBIDDEN.has(name)),
        `${relative} was expected to be clean`
      );
    }
  });
});

/**
 * **The one listing state the agent may reach is `withdrawn`** (#2511). The collector opened
 * withdrawing on 2026-11-14, and it is opened as the app's own *Withdraw…* — `withdrawOfferOrPost` —
 * never as `setOfferState`, which can reach `active` and stays in {@link FORBIDDEN}. So what is
 * checked is the door: imported by `operations/offers.ts` alone, and its body passing nothing but
 * `"withdrawn"` to `setOfferState` and calling no other mover. A later edit that let it reach another
 * state turns this red whoever calls it.
 */
describe("the agent API's one listing state move (#2511)", () => {
  const offersModule = path.join(AGENT_API, "operations/offers.ts");
  const domain = readFileSync(path.join(ROOT, "src/lib/facebook-posts.ts"), "utf8");

  it("is reached from operations/offers.ts and nowhere else", () => {
    const misplaced: string[] = [];
    for (const file of operationModules()) {
      if (file === offersModule) continue;
      for (const { name, from } of importedBindings(file)) {
        if (name === "withdrawOfferOrPost") misplaced.push(`${path.relative(ROOT, file)} imports it from "${from}"`);
      }
    }
    assert.deepEqual(misplaced, [], misplaced.join("\n  "));
    assert.ok(
      importedBindings(offersModule).some((binding) => binding.name === "withdrawOfferOrPost"),
      "the walk did not see `withdrawOfferOrPost` in operations/offers.ts"
    );
  });

  it("moves an offer to `withdrawn` and to nothing else", () => {
    const body = exportedFunctionBody(domain, "withdrawOfferOrPost");
    const moves = [...body.matchAll(/setOfferState\(([^)]*)\)/g)].map((match) => match[1]);
    assert.ok(moves.length >= 1, "the walk found no `setOfferState` call in `withdrawOfferOrPost`");
    for (const args of moves) {
      assert.match(args, /,\s*"withdrawn"\s*$/, `\`withdrawOfferOrPost\` moves an offer elsewhere: setOfferState(${args})`);
    }
    assert.doesNotMatch(
      body,
      /transitionOffer|takeFacebook|publish|markOfferReady|rejectOffer|\.update(Many)?\(/,
      "`withdrawOfferOrPost` reaches another way of moving an offer"
    );
  });
});

/**
 * The domain functions that write to the **auction watchlist** (#1036), and what each one does.
 *
 * **A third boundary, and deliberately a map of its own rather than more rows in {@link FORBIDDEN}.**
 * That map is *the acts that go public or reach somebody else*, and none of these does either: they
 * write a sale, a lot, a bid, a line or a settlement inside Stamporama. They are forbidden here for a
 * different reason — the collector decided on 2026-09-10 that *the agent only reads from Stamporama —
 * it does not create auctions automatically, at least at this stage* — and a list that means two
 * things is one a later reader cannot add to correctly.
 *
 * So the rule for adding a row is plain: **anything in `auctions.ts` that writes**. `listAuctionLots`,
 * `auctionLotExposure`, `countAuctionLots` and `findLotsForListings` are the reads #1036 exposes; a
 * `captureAuctionLot` dry run is a read in practice and is still here, because the same function
 * with `dryRun: false` creates the lot and an import cannot say which it will be called with.
 *
 * **#1627 opened the auction writes without taking a row off this map.** What the agent may write
 * goes through writers of its own — {@link AUCTION_API_WRITES} — each of which sets the *to review*
 * marker in its own transaction and none of which writes the collector's bid. So every writer here
 * stays closed: the screen's writers do not mark, and `setAuctionLotMyBid`, `recordAuctionLotTransition`,
 * `settleAuctionSale` and the deletes are acts the collector kept. #1628 recorded outcomes the same way,
 * through `recordAuctionLotOutcomeThroughApi`, which shares the transition's closing rules but marks,
 * and cannot reopen a lot; `recordAuctionLotTransition` stays here.
 */
const AUCTION_WRITES = new Map<string, string>([
  ["createAuctionSale", "creates a sale"],
  ["updateAuctionSale", "edits a sale's terms"],
  ["setAuctionSaleStatus", "opens or closes a sale"],
  ["answerAuctionSaleFinish", "records the settle-or-close answer, closing the sale on close (#1954)"],
  ["deleteAuctionSale", "deletes a sale"],
  ["createAuctionLot", "adds a lot to the watchlist"],
  ["captureAuctionLot", "adds a listing to the watchlist, or refreshes its bid (#355)"],
  ["updateAuctionLot", "edits a lot"],
  ["setAuctionLotBid", "records what the auction stands at"],
  ["touchAuctionLotChecked", "stamps a bid as freshly checked"],
  ["setAuctionLotMyBid", "records a bid the collector placed"],
  ["setAuctionLotMaxBid", "sets the collector's ceiling"],
  // Missing from this map from #1515 until #1627's verb sweep below found it.
  ["setAuctionLotMyBidAndCeiling", "records the collector's bid and ceiling in one write (#1515)"],
  ["setAuctionLotNotStamps", "marks a lot as not stamps, or removes the mark (#1624)"],
  ["recordAuctionLotTransition", "closes, cancels or reopens a lot, recording its result"],
  ["createAuctionLotLine", "describes what a lot holds"],
  ["updateAuctionLotLine", "edits what a lot holds"],
  ["deleteAuctionLotLine", "removes a line from a lot"],
  ["replaceAuctionLotLines", "writes the lines the collector accepted from an AI read of the lot (#3266)"],
  ["deleteAuctionLot", "deletes a lot"],
  ["settleAuctionSale", "transcribes a won parcel into a purchase (#28)"],
  ["markAuctionLotWrittenByApi", "sets the to-review marker on a lot (#1626)"],
  ["markAuctionSaleWrittenByApi", "sets the to-review marker on a sale (#1626)"],
  ["confirmAuctionLotReviews", "clears the to-review marker on lots (#1626)"],
  ["confirmAuctionSaleReview", "clears the to-review marker on a sale and its lots (#1626)"],
]);

/**
 * The writers #1627 and #1628 opened to the agent, and the one module that may reach them.
 *
 * **A map of what is allowed, where every other map in this file is what is not**, because the rule
 * here is a property of the writers rather than of their callers: each one sets the *to review*
 * marker (#1626) in the write's own transaction — a current bid alone, an observation, excepted
 * (#1652) — and none writes `myBid` — the collector's bid,
 * placed by hand on the platform (*the API writes the register and never bids*, the collector,
 * 2026-10-04). Both are read off `auctions.ts` below, so a writer that stopped marking, or started
 * bidding, turns this red whoever calls it.
 */
const AUCTION_API_WRITES = new Map<string, string>([
  ["addAuctionLotThroughApi", "adds a lot, joining or starting its sale"],
  ["updateAuctionLotThroughApi", "corrects a lot and records the auction's current bid"],
  ["replaceAuctionLotLinesThroughApi", "replaces what a lot holds"],
  ["setAuctionLotCeilingThroughApi", "sets or clears a lot's ceiling, with its note"],
  ["recordAuctionLotOutcomeThroughApi", "closes a lot with its final price, or cancels it (#1628)"],
  ["updateAuctionSaleThroughApi", "edits a sale's terms"],
]);

const AUCTION_API_MODULE = path.join(AGENT_API, "operations/auction-writes.ts");

/** The source of one exported function of `auctions.ts`, from its signature to its closing brace. */
function exportedFunctionBody(source: string, name: string): string {
  const file = ts.createSourceFile("auctions.ts", source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);
  for (const statement of file.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name && statement.body) {
      return statement.body.getText(file);
    }
  }
  throw new Error(`\`${name}\` is not a function of src/lib/auctions.ts any more`);
}

describe("the auction writes the agent API may make (#1627)", () => {
  const domain = readFileSync(path.join(ROOT, "src/lib/auctions.ts"), "utf8");

  it("are reached from their own operation module and nowhere else", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      if (file === AUCTION_API_MODULE) continue;
      for (const { name, from } of importedBindings(file)) {
        if (AUCTION_API_WRITES.has(name)) breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(breaches, [], `The auction writes belong to operations/auction-writes.ts.\n  ${breaches.join("\n  ")}`);
    // The control: the walk sees that module import every one of them.
    const names = importedBindings(AUCTION_API_MODULE).map((binding) => binding.name);
    for (const name of AUCTION_API_WRITES.keys()) {
      assert.ok(names.includes(name), `the walk did not see \`${name}\` in operations/auction-writes.ts`);
    }
  });

  it("each set the to-review marker", () => {
    for (const name of AUCTION_API_WRITES.keys()) {
      assert.match(
        exportedFunctionBody(domain, name),
        /markAuction(Lot|Sale)WrittenByApi\(tx,/,
        `\`${name}\` writes through the agent API without setting the to-review marker in its transaction (#1626)`
      );
    }
  });

  it("never write the collector's bid", () => {
    for (const name of AUCTION_API_WRITES.keys()) {
      assert.doesNotMatch(
        exportedFunctionBody(domain, name),
        /myBid/,
        `\`${name}\` touches \`myBid\` — the agent API never bids (#1627)`
      );
    }
  });

  it("leave every other writer of the module on the closed map", () => {
    // **Anything in `auctions.ts` that writes** is on one of the two maps — read off its exports by
    // verb, so a writer added later has to be placed before this goes green again.
    const writers = [...domain.matchAll(/export async function ((?:create|update|set|delete|record|settle|capture|confirm|mark|touch|add|replace)[A-Za-z]*)\(/g)].map(
      (match) => match[1]
    );
    assert.ok(writers.length >= AUCTION_WRITES.size, `found only ${writers.length} writers in auctions.ts`);
    const unplaced = writers.filter((name) => !AUCTION_WRITES.has(name) && !AUCTION_API_WRITES.has(name));
    assert.deepEqual(unplaced, [], "every writer in auctions.ts is on AUCTION_WRITES or AUCTION_API_WRITES");
    for (const name of AUCTION_API_WRITES.keys()) {
      assert.ok(!AUCTION_WRITES.has(name), `\`${name}\` is on both maps`);
    }
  });
});

describe("the agent API's operation modules (#1036)", () => {
  it("reach no domain function that writes to the auction watchlist", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        const why = AUCTION_WRITES.get(name);
        if (why) {
          breaches.push(
            `${path.relative(ROOT, file)} imports \`${name}\` from "${from}" — it ${why}`
          );
        }
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `The screen's auction writers stay closed to the agent (#1036); what it writes goes through AUCTION_API_WRITES (#1627).\n  ${breaches.join("\n  ")}`
    );
  });

  it("would notice one, because the walk sees the reads the auction module does import", () => {
    // The same control as above, for this map: an empty set of breaches means something only if the
    // walk demonstrably reads `operations/auctions.ts` and sees its domain imports.
    const fixture = path.join(AGENT_API, "operations/auctions.ts");
    const names = importedBindings(fixture).map((binding) => binding.name);
    for (const read of ["listAuctionLots", "auctionLotExposure", "findLotsForListings"]) {
      assert.ok(names.includes(read), `the walk did not see \`${read}\` in operations/auctions.ts`);
    }
    // And every name on the map is a real export of `auctions.ts`, so a renamed writer cannot leave
    // a row here guarding nothing.
    const domain = readFileSync(path.join(ROOT, "src/lib/auctions.ts"), "utf8");
    for (const name of AUCTION_WRITES.keys()) {
      assert.match(
        domain,
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of src/lib/auctions.ts any more`
      );
    }
  });
});

/**
 * The domain functions the purchase operations must never reach (#1390), grouped by why.
 *
 * **A fourth map, for a fourth reason.** The collector allowed the agent to create and edit a
 * purchase — its header, its empty lots and its expenses — and to create its seller, and drew the
 * line at three things: **copies** (they enter the collection's counts, goals and values), **anything
 * irreversible** (closing a lot freezes its cost basis, arriving moves copies, deleting a purchase
 * is gone), and **existing contacts** (their details are the collector's). Each row below is one of
 * those, and says which. #2611 opened editing a contact to the agent, through `update_contact` alone —
 * the test after this one holds `updateContact` to `operations/contacts.ts` — and #2612 merging two
 * and deleting an empty one, through `mergeContacts` and `deleteEmptyContact`, never `deleteContact`.
 *
 * `deleteLot` is here although removing an empty lot is allowed: it deletes the lot's copies with
 * it. The operation goes through `deleteEmptyLot`, whose emptiness is part of the delete itself.
 * `resolvePurchaseContact` is here although creating a seller is allowed: it creates a contact from
 * any name it does not recognise, which is the silent duplicate `create_seller` exists to prevent.
 */
const PURCHASE_BOUNDARY = new Map<string, { module: string; why: string }>([
  // Copies.
  ["intakeStamps", { module: "lots", why: "identifies copies into a lot" }],
  ["createLotWithStamps", { module: "lots", why: "creates a lot together with its copies" }],
  ["attachItemsToLot", { module: "lots", why: "moves existing copies into a lot" }],
  ["moveItemsToLot", { module: "lots", why: "moves copies between a purchase's lots" }],
  ["moveCopiesToDocument", { module: "lots", why: "moves every copy of a purchase or lot to another document" }],
  ["removeLotItem", { module: "lots", why: "deletes a copy off its lot" }],
  ["deleteLot", { module: "lots", why: "deletes a lot and every copy on it" }],
  ["bulkUpdateLotItems", { module: "lots", why: "edits a lot's copies" }],
  ["bulkUpdateLotItemsScoped", { module: "lots", why: "edits a lot's copies" }],
  // Irreversible, or past the purchase itself.
  ["closeLot", { module: "lots", why: "freezes a lot's cost basis onto its copies (ADR-0009 §3.5)" }],
  ["reopenLot", { module: "lots", why: "returns a closed lot's copies to pending" }],
  ["markPurchaseArrived", { module: "lots", why: "marks an order arrived, moving its copies to sort" }],
  ["setPurchaseStatus", { module: "purchases", why: "moves an order's delivery status" }],
  ["deletePurchase", { module: "purchases", why: "deletes a purchase" }],
  // Existing contacts. Editing one is `update_contact`'s since #2611, and held to its module below.
  ["deleteContact", { module: "contacts", why: "deletes a contact" }],
  ["resolvePurchaseContact", { module: "contacts", why: "creates a contact from any unknown name, silently" }],
]);

describe("the agent API's operation modules (#1390)", () => {
  it("reach no domain function that touches copies, cannot be undone, or edits a contact", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        const rule = PURCHASE_BOUNDARY.get(name);
        if (rule) {
          breaches.push(
            `${path.relative(ROOT, file)} imports \`${name}\` from "${from}" — it ${rule.why}`
          );
        }
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `The agent creates and edits purchases, their empty lots and expenses, and their sellers — never copies, nothing irreversible, no existing contact (#1390).\n  ${breaches.join("\n  ")}`
    );
  });

  it("would notice one, because the walk sees the writes the purchase module is allowed", () => {
    const fixture = path.join(AGENT_API, "operations/purchases.ts");
    const names = importedBindings(fixture).map((binding) => binding.name);
    for (const allowed of ["createPurchase", "updatePurchase", "createLot", "updateLot", "deleteEmptyLot", "createContact"]) {
      assert.ok(names.includes(allowed), `the walk did not see \`${allowed}\` in operations/purchases.ts`);
    }
    // Every name on the map is a real export of the module it names, so a renamed function cannot
    // leave a row here guarding nothing.
    for (const [name, { module }] of PURCHASE_BOUNDARY) {
      const domain = readFileSync(path.join(ROOT, `src/lib/${module}.ts`), "utf8");
      assert.match(
        domain,
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of src/lib/${module}.ts any more`
      );
    }
  });
});

/**
 * **A contact is edited from one module** (#2611): the collector opened every detail of a contact to the
 * agent, and `update_contact` is how — each edit noted in the contact's conversation log. No other
 * operation module may reach `updateContact`, so no other write can change a contact without that note.
 */
describe("the agent API's operation modules (#2611)", () => {
  const contactsModule = path.join(AGENT_API, "operations/contacts.ts");

  it("reach updateContact from the contact operations and nowhere else", () => {
    const misplaced: string[] = [];
    for (const file of operationModules()) {
      if (file === contactsModule) continue;
      for (const { name, from } of importedBindings(file)) {
        if (name === "updateContact") misplaced.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(misplaced, [], `A contact is edited by update_contact alone.\n  ${misplaced.join("\n  ")}`);
    const names = importedBindings(contactsModule).map((binding) => binding.name);
    for (const name of ["createContact", "updateContact", "writeAssistantEntries"]) {
      assert.ok(names.includes(name), `the walk did not see \`${name}\` in operations/contacts.ts`);
    }
    const domain = readFileSync(path.join(ROOT, "src/lib/contacts.ts"), "utf8");
    assert.match(domain, /export async function updateContact\(/, "`updateContact` is not an export of contacts.ts any more");
  });
});

/**
 * **A contact is merged and deleted from the same module** (#2612): `merge_contacts` notes each merge on
 * the remaining contact's conversation log, and `delete_contact` deletes only a contact with nothing
 * filed under it. The app's own `deleteContact` takes a contact's proposals and conversation log with
 * it, so no operation module may reach it (the purchase map above already says so); the empty-only
 * delete and the merge are held to `operations/contacts.ts`.
 */
describe("the agent API's operation modules (#2612)", () => {
  const contactsModule = path.join(AGENT_API, "operations/contacts.ts");

  it("reach mergeContacts and deleteEmptyContact from the contact operations and nowhere else", () => {
    const held = new Set(["mergeContacts", "deleteEmptyContact"]);
    const misplaced: string[] = [];
    for (const file of operationModules()) {
      if (file === contactsModule) continue;
      for (const { name, from } of importedBindings(file)) {
        if (held.has(name)) misplaced.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(misplaced, [], `A contact is merged and deleted by the contact operations alone.\n  ${misplaced.join("\n  ")}`);
    const names = importedBindings(contactsModule).map((binding) => binding.name);
    for (const name of held) {
      assert.ok(names.includes(name), `the walk did not see \`${name}\` in operations/contacts.ts`);
    }
    assert.ok(!names.includes("deleteContact"), "operations/contacts.ts reaches the app's delete, which takes proposals with it");
    const domain = readFileSync(path.join(ROOT, "src/lib/contacts.ts"), "utf8");
    for (const name of held) {
      assert.match(domain, new RegExp(`export async function ${name}\\(`), `\`${name}\` is not an export of contacts.ts any more`);
    }
  });
});

/**
 * **A copy is edited through one door** (#2985). The collector lifted #1390's *no copies* for a copy's
 * condition, notes, flags, tags and filing on 2026-12-11, and for nothing else; the writes go through
 * `editCopyByApi` (`copy-edits-api.ts`), which refuses a copy that has left, filing one not in hand, a
 * condition on a piece or on a live listing, and sets the *to review* marker in the same transaction.
 *
 * So the copy form's own writers — and what creates, deletes, writes off or restores a copy — are
 * forbidden to every operation module, and the door is held to `operations/copy-edits.ts`. The bulk
 * editor's `bulkUpdateLotItems` is already on the purchase map above.
 */
const COPY_WRITERS = new Map<string, { module: string; why: string }>([
  ["updateItem", { module: "holdings/copies", why: "is the copy form's whole write, with no review marker of its own" }],
  ["createItem", { module: "holdings/copies", why: "creates a copy" }],
  ["deleteItem", { module: "holdings/copies", why: "deletes a copy" }],
  ["disposeItem", { module: "holdings/copies", why: "writes a copy off" }],
  ["restoreItem", { module: "holdings/copies", why: "restores a written-off copy" }],
  ["setItemTagEntries", { module: "tags", why: "replaces a copy's tags, and creates tags from names" }],
  ["setItemTags", { module: "tags", why: "replaces a copy's tags" }],
  ["applyItemTagChanges", { module: "tags", why: "changes copies' tags with no review marker" }],
  ["giveNewCopiesTags", { module: "tags", why: "tags new copies, creating tags from names" }],
]);

describe("the agent API's operation modules (#2985)", () => {
  const copyEditsModule = path.join(AGENT_API, "operations/copy-edits.ts");

  it("reach no copy writer but the door, and the door only from the copy edits", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        const rule = COPY_WRITERS.get(name);
        if (rule) breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}" — it ${rule.why}`);
        if (name === "editCopyByApi" && file !== copyEditsModule) {
          breaches.push(`${path.relative(ROOT, file)} imports \`editCopyByApi\` from "${from}" — a copy is edited by update_copy and update_copies alone`);
        }
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `The agent edits a copy's condition, notes, flags, tags and filing through copy-edits-api.ts alone (#2985).\n  ${breaches.join("\n  ")}`
    );
  });

  it("would notice one, because the walk sees the door in the copy edits", () => {
    const names = importedBindings(copyEditsModule).map((binding) => binding.name);
    assert.ok(names.includes("editCopyByApi"), "the walk did not see `editCopyByApi` in operations/copy-edits.ts");
    for (const [name, { module }] of COPY_WRITERS) {
      const domain = readFileSync(path.join(ROOT, `src/lib/${module}.ts`), "utf8");
      assert.match(
        domain,
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of src/lib/${module}.ts any more`
      );
    }
  });
});

/**
 * The size-preset writes the size operations must never reach (#1415).
 *
 * **A fifth map, for a fifth reason**: the collector asked for presets to be read, created and
 * corrected, and deleting one was left out on purpose — it was not asked for, and removing a preset
 * is a decision better made on the screen. Reordering is here too: the collector's dragged order is
 * muscle memory (ADR-0048), and nothing in #1415 asked for an assistant to move it.
 */
const SIZE_PRESET_BOUNDARY = new Map<string, string>([
  ["deleteStampSizePreset", "deletes a size preset"],
  ["reorderStampSizePresets", "rewrites the collector's dragged order of presets"],
]);

describe("the agent API's operation modules (#1415)", () => {
  it("reach no domain function that deletes or reorders a size preset", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        const why = SIZE_PRESET_BOUNDARY.get(name);
        if (why) {
          breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}" — it ${why}`);
        }
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `The agent reads, creates and corrects size presets, and never deletes or reorders one (#1415).\n  ${breaches.join("\n  ")}`
    );
  });

  it("would notice one, because the walk sees the preset writes that are allowed", () => {
    const fixture = path.join(AGENT_API, "operations/sizes.ts");
    const names = importedBindings(fixture).map((binding) => binding.name);
    for (const allowed of ["createStampSizePreset", "updateStampSizePreset", "applyStampSizePreset", "writeMeasuredStampSize"]) {
      assert.ok(names.includes(allowed), `the walk did not see \`${allowed}\` in operations/sizes.ts`);
    }
    const domain = readFileSync(path.join(ROOT, "src/lib/stamp-size-presets.ts"), "utf8");
    for (const name of SIZE_PRESET_BOUNDARY.keys()) {
      assert.match(
        domain,
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of src/lib/stamp-size-presets.ts any more`
      );
    }
  });
});

/**
 * The subtype writes the agent API must never reach (#2139).
 *
 * The collector asked for subtypes to be added and their names corrected; deleting, reordering,
 * choosing the default and flipping *acts as variant* were left in Settings on purpose. Each of the
 * last three changes how stamps already classified are valued, created or ordered — the default is
 * what a new variant is given and what a cleared subtype falls back to, and *acts as variant* turns
 * every stamp of the subtype into, or out of, its base stamp's variant tree.
 */
const SUBTYPE_BOUNDARY = new Map<string, string>([
  ["deleteStampSubtype", "deletes a subtype"],
  ["reorderStampSubtypes", "rewrites the collector's dragged order of subtypes"],
  ["setDefaultSubtype", "changes which subtype new and cleared variants are given"],
  ["setSubtypeActsAsVariant", "moves every stamp of a subtype into or out of its variant tree"],
]);

describe("the agent API's operation modules (#2139)", () => {
  it("reach no domain function that deletes, reorders, re-defaults or re-flags a subtype", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        const why = SUBTYPE_BOUNDARY.get(name);
        if (why) {
          breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}" — it ${why}`);
        }
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `The agent adds subtypes and corrects their names, and nothing else about the dictionary (#2139).\n  ${breaches.join("\n  ")}`
    );
  });

  it("would notice one, because the walk sees the subtype writes that are allowed", () => {
    const fixture = path.join(AGENT_API, "operations/subtypes.ts");
    const names = importedBindings(fixture).map((binding) => binding.name);
    for (const allowed of ["createStampSubtype", "updateStampSubtype"]) {
      assert.ok(names.includes(allowed), `the walk did not see \`${allowed}\` in operations/subtypes.ts`);
    }
    const domain = readFileSync(path.join(ROOT, "src/lib/subtypes.ts"), "utf8");
    for (const name of SUBTYPE_BOUNDARY.keys()) {
      assert.match(
        domain,
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of src/lib/subtypes.ts any more`
      );
    }
  });
});

/**
 * **The issue-format dictionary is added to, corrected and ordered, and never deleted** (#2445) —
 * #1438's rule for every catalogue write. Deleting an issue format stays in Settings.
 */
const ISSUE_FORMAT_BOUNDARY = new Map<string, string>([["deleteStampIssueFormat", "deletes an issue format"]]);

describe("the agent API's operation modules (#2445)", () => {
  it("reach no domain function that deletes an issue format", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        const why = ISSUE_FORMAT_BOUNDARY.get(name);
        if (why) breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}" — it ${why}`);
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `The agent adds, corrects and orders issue formats, and never deletes one (#2445).\n  ${breaches.join("\n  ")}`
    );
  });

  it("would notice one, because the walk sees the issue-format writes that are allowed", () => {
    const fixture = path.join(AGENT_API, "operations/issue-formats.ts");
    const names = importedBindings(fixture).map((binding) => binding.name);
    for (const allowed of ["createStampIssueFormat", "updateStampIssueFormat", "reorderStampIssueFormats"]) {
      assert.ok(names.includes(allowed), `the walk did not see \`${allowed}\` in operations/issue-formats.ts`);
    }
    const domain = readFileSync(path.join(ROOT, "src/lib/stamp-issue-formats.ts"), "utf8");
    for (const name of ISSUE_FORMAT_BOUNDARY.keys()) {
      assert.match(domain, new RegExp(`export async function ${name}\\(`), `\`${name}\` is not an export of src/lib/stamp-issue-formats.ts any more`);
    }
  });
});

/**
 * **The four stamp-attribute dictionaries are added to, and nothing else** (#3811). Renaming, ordering
 * and deleting a value, and what Colnect calls it, stay in Settings.
 */
const STAMP_ATTRIBUTE_BOUNDARY = new Map<string, string>([
  ["updateStampAttribute", "renames a value"],
  ["deleteStampAttribute", "deletes a value"],
  ["reorderStampAttributes", "rewrites the collector's dragged order of values"],
  ["setStampAttributeColnectValue", "changes what Colnect's word for a value is read as"],
]);

describe("the agent API's operation modules (#3811)", () => {
  it("reach no domain function that renames, deletes, reorders or maps a stamp attribute's value", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        const why = STAMP_ATTRIBUTE_BOUNDARY.get(name);
        if (why) breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}" — it ${why}`);
      }
    }
    assert.deepEqual(breaches, [], `The agent adds values to these dictionaries, and nothing else (#3811).\n  ${breaches.join("\n  ")}`);
  });

  it("would notice one, because the walk sees the write that is allowed", () => {
    const names = importedBindings(path.join(AGENT_API, "operations/stamp-attributes.ts")).map((binding) => binding.name);
    assert.ok(names.includes("createStampAttribute"), "the walk did not see `createStampAttribute` in operations/stamp-attributes.ts");
    const domain = readFileSync(path.join(ROOT, "src/lib/stamp-attributes.ts"), "utf8");
    for (const name of STAMP_ATTRIBUTE_BOUNDARY.keys()) {
      assert.match(domain, new RegExp(`export async function ${name}\\(`), `\`${name}\` is not an export of src/lib/stamp-attributes.ts any more`);
    }
  });
});

/**
 * **The catalogue writes create and correct, and never delete, move or reorder** (#1438). An issue,
 * a stamp or a variant is created and its names, numbers and attributes corrected; deleting one,
 * moving a stamp to another issue or under another parent, merging two issues, moving an issue to
 * another area and reordering the stamp tree are decisions for the screen. Each entry names its
 * module, so the control below can check the name is still a real export there.
 *
 * **#1512 lifted it for checklists, and for exactly its operations**: deleting a checklist nothing
 * prints and setting the order of a checklist's stamps (`deleteChecklist`, `reorderChecklistStamps`)
 * left this map for {@link CHECKLIST_WRITES}. The order of an issue's checklists among themselves
 * (`reorderChecklists`) was not asked for and joined it instead — until #2679 asked for it, and it
 * moved to {@link CHECKLIST_WRITES} too.
 *
 * **#1540 lifted it for one catalogue price at a time, through the grid's own write** — see
 * {@link CATALOG_PRICE_WRITES}. A catalogue, a book or an edition is not a price: deleting one takes
 * every price recorded in it, so the three Settings deletes joined this map.
 *
 * **#1539 lifted it for areas, and for exactly its operations**: moving an issue to another area
 * (`moveIssueToArea`) left this map for {@link AREA_WRITES}. Deleting an area (`deleteCollectionArea`)
 * was rejected for the API and joined it instead.
 *
 * **#2140 lifted it for the variant tree, and for exactly its operations**: moving a stamp under
 * another parent and deleting a stamp (`reparentStampNode`, `deleteStamp`) left this map for
 * {@link VARIANT_TREE_WRITES}. Only a variant is deleted there, and that is the handler's refusal,
 * not something an import can show — so the two may be reached from that module alone. #2171 added
 * a base stamp nothing names to the same module's deletes, through the same `deleteStamp`.
 *
 * **#2169 and #2172 lifted it for a stamp moved to another issue of its area and an empty issue
 * deleted**: `moveStampNode` and `deleteIssue` left this map for {@link ISSUE_TREE_WRITES}. Merging
 * two issues, taking a stamp out of its issue and reordering the stamp tree stay here.
 */
const CATALOG_BOUNDARY = new Map<string, { module: string; why: string }>([
  ["deleteCatalogVendor", { module: "src/lib/catalog.ts", why: "deletes a catalogue, with every book, edition and price in it" }],
  ["deleteCatalogName", { module: "src/lib/catalog.ts", why: "deletes a catalogue book, with its editions and their prices" }],
  ["deleteCatalogEdition", { module: "src/lib/catalog.ts", why: "deletes a catalogue edition, with every price recorded in it" }],
  ["deleteStampCatalogNumber", { module: "src/lib/stamps.ts", why: "takes a catalogue number off a stamp" }],
  ["removeStampFromIssue", { module: "src/lib/issues.ts", why: "takes a stamp out of its issue" }],
  ["mergeIssues", { module: "src/lib/issues.ts", why: "folds one issue into another and deletes it" }],
  ["reorderIssueMembers", { module: "src/lib/issues.ts", why: "rewrites the collector's order of the stamp tree" }],
  ["deleteCollectionArea", { module: "src/lib/areas.ts", why: "deletes an area" }],
]);

describe("the agent API's operation modules (#1438)", () => {
  it("reach no domain function that deletes, moves or reorders an issue or a stamp", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        const entry = CATALOG_BOUNDARY.get(name);
        if (entry) {
          breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}" — it ${entry.why}`);
        }
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `The agent creates and corrects issues, stamps and variants, and deletes, moves or reorders one only where a later issue allowed it (#1438).\n  ${breaches.join("\n  ")}`
    );
  });

  it("would notice one, because the walk sees the catalogue writes that are allowed", () => {
    const fixture = path.join(AGENT_API, "operations/catalog-edits.ts");
    const names = importedBindings(fixture).map((binding) => binding.name);
    for (const allowed of ["createIssue", "addStampRangeToIssue", "addVariantRangeToStamp", "updateIssue", "updateStampWithCatalog"]) {
      assert.ok(names.includes(allowed), `the walk did not see \`${allowed}\` in operations/catalog-edits.ts`);
    }
    for (const [name, { module }] of CATALOG_BOUNDARY) {
      assert.match(
        readFileSync(path.join(ROOT, module), "utf8"),
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of ${module} any more`
      );
    }
  });
});

/**
 * **The variant-tree writes the agent may make, and the one module that may make them** (#2140). The
 * collector allowed a stamp to be moved under another stamp of its issue, a variant brought up, and
 * a variant nothing names deleted — the stamp screen's own `reparentStampNode` and `deleteStamp`.
 * Pinned both ways, as {@link AREA_WRITES} is: the variant-tree module imports exactly these writes,
 * and no other operation module imports either, so `deleteStamp` cannot arrive through a module that
 * does not refuse a base stamp.
 */
const VARIANT_TREE_WRITES = new Map<string, string>([
  ["reparentStampNode", "src/lib/shell/issue-tree-writes.ts"],
  ["deleteStamp", "src/lib/shell/stamp-tree-writes.ts"],
  // The same delete for all the stamps a file import's row made, or none (#3789).
  ["deleteStampsWithoutCopies", "src/lib/shell/stamp-tree-writes.ts"],
]);

describe("the agent API's operation modules (#2140)", () => {
  it("make variant-tree writes only in the variant-tree module, and only the ones allowed", () => {
    const treeModule = path.join(AGENT_API, "operations/variant-tree.ts");
    const fromDomain = importedBindings(treeModule)
      .filter((binding) =>
        // The catalogue core, and the composition-layer files the two tree writes moved to (#3308).
        ["../../issues", "../../stamps", "../../shell/issue-tree-writes", "../../shell/stamp-tree-writes"].includes(
          binding.from
        )
      )
      .map((binding) => binding.name);
    assert.deepEqual(fromDomain.sort(), [...VARIANT_TREE_WRITES.keys()].sort());

    const elsewhere: string[] = [];
    for (const file of operationModules()) {
      if (file === treeModule) continue;
      for (const { name, from } of importedBindings(file)) {
        if (VARIANT_TREE_WRITES.has(name)) elsewhere.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(elsewhere, [], "variant-tree writes belong to operations/variant-tree.ts alone (#2140)");
  });

  it("names only real exports", () => {
    for (const [name, module] of VARIANT_TREE_WRITES) {
      assert.match(
        readFileSync(path.join(ROOT, module), "utf8"),
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of ${module} any more`
      );
    }
  });
});

/**
 * **The writes across issues the agent may make, and the one module that may make them** (#2169,
 * #2172). The collector allowed a stamp, with its variants, to be moved to another issue of its
 * area, and an issue with no stamps to be deleted — the Issues row's own `moveStampNode` and the
 * issue's own `deleteIssue`. `deleteIssue` deletes an issue's stamps with it on the screen, so only
 * the module that refuses an issue with stamps, and tells the write to refuse one too, may reach it.
 */
const ISSUE_TREE_WRITES = new Map<string, string>([
  ["moveStampNode", "src/lib/issues.ts"],
  ["deleteIssue", "src/lib/issues.ts"],
]);

describe("the agent API's operation modules (#2169, #2172)", () => {
  it("move a stamp between issues and delete an issue only in the issue-tree module", () => {
    const treeModule = path.join(AGENT_API, "operations/issue-tree.ts");
    const fromDomain = importedBindings(treeModule)
      .filter((binding) => binding.from === "../../issues")
      .map((binding) => binding.name);
    assert.deepEqual(fromDomain.sort(), [...ISSUE_TREE_WRITES.keys()].sort());

    const elsewhere: string[] = [];
    for (const file of operationModules()) {
      if (file === treeModule) continue;
      for (const { name, from } of importedBindings(file)) {
        if (ISSUE_TREE_WRITES.has(name)) elsewhere.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(elsewhere, [], "writes across issues belong to operations/issue-tree.ts alone (#2169, #2172)");
  });

  it("names only real exports", () => {
    for (const [name, module] of ISSUE_TREE_WRITES) {
      assert.match(
        readFileSync(path.join(ROOT, module), "utf8"),
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of ${module} any more`
      );
    }
  });
});

/**
 * **The checklist writes the agent may make, and the one module that may make them** (#1512). The
 * collector allowed a checklist to be created, renamed and translated, its stamps added, removed and
 * put in order, the checklists themselves put in order (#2679), and one nothing prints to be
 * deleted — and nothing else: every other catalogue delete, move and reorder stays in
 * {@link CATALOG_BOUNDARY}. Pinned both ways: the checklist module
 * imports exactly these writes, and no other operation module imports any of them, so a delete or a
 * reorder cannot arrive through a module whose own guards were written for something else.
 */
const CHECKLIST_WRITES = [
  "createChecklist",
  "renameChecklist",
  "addStampsToSpanningChecklist",
  "addStampsToIssueChecklist",
  "setChecklistStamps",
  "reorderChecklistStamps",
  "followIssueOrder",
  "reorderChecklists",
  "deleteChecklist",
] as const;

describe("the agent API's operation modules (#1512)", () => {
  it("make checklist writes only in the checklist module, and only the ones allowed", () => {
    const allowed = new Set<string>(CHECKLIST_WRITES);
    const checklistModule = path.join(AGENT_API, "operations/checklists.ts");
    const fromChecklists = importedBindings(checklistModule)
      .filter((binding) => binding.from === "../../checklists")
      .map((binding) => binding.name);
    const writes = fromChecklists.filter((name) => /^(create|rename|add|set|reorder|follow|delete|remove|put|ensure)/.test(name));
    assert.deepEqual([...writes].sort(), [...CHECKLIST_WRITES].sort());

    const elsewhere: string[] = [];
    for (const file of operationModules()) {
      if (file === checklistModule) continue;
      for (const { name, from } of importedBindings(file)) {
        if (allowed.has(name)) elsewhere.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(elsewhere, [], "checklist writes belong to operations/checklists.ts alone (#1512)");
  });

  it("reach the many-checklists core (#3106) only from the checklist module", () => {
    // `runChecklistUpdates` makes the same writes, many at once, on one transaction: it is the
    // checklist module's, beside the single writes above, and no other operation module's.
    const checklistModule = path.join(AGENT_API, "operations/checklists.ts");
    assert.ok(
      importedBindings(checklistModule).some(
        (binding) => binding.name === "runChecklistUpdates" && binding.from === "../../checklist-updates"
      ),
      "operations/checklists.ts makes `update_checklists`' writes through `runChecklistUpdates`"
    );
    const elsewhere: string[] = [];
    for (const file of operationModules()) {
      if (file === checklistModule) continue;
      for (const { name, from } of importedBindings(file)) {
        if (name === "runChecklistUpdates" || from.endsWith("/checklist-updates")) {
          elsewhere.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
        }
      }
    }
    assert.deepEqual(elsewhere, [], "the many-checklists core belongs to operations/checklists.ts alone (#3106)");
  });

  it("names only real exports of src/lib/checklists.ts", () => {
    const domain = readFileSync(path.join(ROOT, "src/lib/checklists.ts"), "utf8");
    for (const name of CHECKLIST_WRITES) {
      assert.match(domain, new RegExp(`export async function ${name}\\(`), `\`${name}\` is not an export of src/lib/checklists.ts any more`);
    }
  });
});

/**
 * **The collecting goal writes the agent may make, and the one module that may make them** (#3177).
 * The owner's word of 2026-12-13 opened creating and editing goals, their scope lines, condition
 * priority presets and certificate requirement sets, and putting each in order. Deleting any of them,
 * the *keep this one* marker and the replacement pairs were not in it: {@link GOAL_WRITES_ABSENT}
 * names those, and no operation module may import one. Pinned both ways, as {@link AREA_WRITES} is.
 */
const GOAL_WRITES = new Map<string, string>([
  ["createCollectingGoal", "src/lib/collecting-goals.ts"],
  ["updateCollectingGoal", "src/lib/collecting-goals.ts"],
  ["reorderCollectingGoals", "src/lib/collecting-goals.ts"],
  ["createConditionPreset", "src/lib/condition-presets.ts"],
  ["updateConditionPreset", "src/lib/condition-presets.ts"],
  ["reorderConditionPresets", "src/lib/condition-presets.ts"],
  ["createCertificatePreset", "src/lib/certificate-presets.ts"],
  ["updateCertificatePreset", "src/lib/certificate-presets.ts"],
  ["reorderCertificatePresets", "src/lib/certificate-presets.ts"],
]);

/** The goal writes that stay the collector's (#3177): no delete, no *keep this one*, no replacement. */
const GOAL_WRITES_ABSENT = new Map<string, string>([
  ["deleteCollectingGoal", "src/lib/collecting-goals.ts"],
  ["setItemKeepThisOne", "src/lib/collecting-goals.ts"],
  ["deleteConditionPreset", "src/lib/condition-presets.ts"],
  ["deleteCertificatePreset", "src/lib/certificate-presets.ts"],
  ["acceptGoalReplacement", "src/lib/collecting-goal-worklists.ts"],
  ["moveCopyToCollection", "src/lib/collecting-goal-worklists.ts"],
]);

describe("the agent API's operation modules (#3177)", () => {
  const GOAL_DOMAIN = ["../../collecting-goals", "../../condition-presets", "../../certificate-presets", "../../collecting-goal-worklists"];

  it("make goal writes only in the goal-writes module, and only the ones allowed", () => {
    const goalModule = path.join(AGENT_API, "operations/goal-writes.ts");
    const writes = importedBindings(goalModule)
      .filter((binding) => GOAL_DOMAIN.includes(binding.from))
      .map((binding) => binding.name)
      .filter((name) => /^(create|update|reorder|delete|set|rename|accept|move|remove)/.test(name));
    assert.deepEqual(writes.sort(), [...GOAL_WRITES.keys()].sort(), "operations/goal-writes.ts imports exactly the goal writes #3177 allows");

    const elsewhere: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        if (file !== goalModule && GOAL_WRITES.has(name)) elsewhere.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
        if (GOAL_WRITES_ABSENT.has(name)) elsewhere.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(elsewhere, [], "goal writes belong to operations/goal-writes.ts alone, and deletes to no operation (#3177)");
  });

  it("names only real exports", () => {
    for (const [name, module] of [...GOAL_WRITES, ...GOAL_WRITES_ABSENT]) {
      assert.match(
        readFileSync(path.join(ROOT, module), "utf8"),
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of ${module} any more`
      );
    }
  });
});

/**
 * **The agent reads albums and writes none of them** (#3264). Making an album, linking one to a
 * goal, gathering its checklists and changing its chapters each move pages that may already be on
 * paper, and no owner decision opens them to an assistant — so no operation module may import one
 * of these, whatever the operation is called. `list_albums` reads through the screens' own reads
 * (`getAlbums`, `getAlbumGathering`, `getAlbumChapters`, `getAlbumSheetCounts`), which are not on
 * the list.
 */
const ALBUM_WRITES_ABSENT = new Map<string, string>([
  // Making, changing and deleting an album; setting its goal and its checklist kinds.
  ["createAlbum", "src/lib/albums.ts"],
  ["updateAlbum", "src/lib/albums.ts"],
  ["deleteAlbum", "src/lib/albums.ts"],
  ["linkAlbumToGoal", "src/lib/albums.ts"],
  ["setAlbumChecklistKinds", "src/lib/albums.ts"],
  // What the album holds: gathering only ever adds, and it is still the collector's press.
  ["gatherAlbumEntries", "src/lib/albums.ts"],
  ["addAlbumEntry", "src/lib/albums.ts"],
  ["removeAlbumEntry", "src/lib/albums.ts"],
  ["reorderAlbumEntries", "src/lib/albums.ts"],
  // Its chapters (#3262): every gesture of the Chapters… dialog.
  ["reorderAlbumChapters", "src/lib/album-chapter-edits.ts"],
  ["mergeAlbumChapters", "src/lib/album-chapter-edits.ts"],
  ["splitAlbumChapter", "src/lib/album-chapter-edits.ts"],
  ["setAlbumChapterTitlePage", "src/lib/album-chapter-edits.ts"],
  ["removeAlbumChapter", "src/lib/album-chapter-edits.ts"],
  ["addChaptersForOutsideEntries", "src/lib/album-chapter-edits.ts"],
  // Paper: marking sheets printed is a deliberate act at the album's own screen (ADR-0047).
  ["markAlbumPagesPrinted", "src/lib/album-printing.ts"],
]);

describe("the agent API's operation modules (#3264)", () => {
  it("import no album write", () => {
    const found: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        if (ALBUM_WRITES_ABSENT.has(name)) found.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(found, [], "albums are read by the agent and written on the screen alone (#3264)");
  });

  it("names only real exports", () => {
    for (const [name, module] of ALBUM_WRITES_ABSENT) {
      assert.match(
        readFileSync(path.join(ROOT, module), "utf8"),
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of ${module} any more`
      );
    }
  });
});

/**
 * **The one catalogue delete the agent may make is clearing a price, and it is the grid's** (#1540).
 * The collector allowed an assistant to clear a catalogue price as clearing a cell of the variant
 * price grid does, and nothing else: so the price writes are `setVariantCatalogPrice` — the grid's
 * one write, a null amount clearing the cell's row — made from `operations/catalog-prices.ts` alone.
 * The other two paths that write prices are kept out by name: `quickSetCatalogPrices` is the quick
 * price dialog's, which an agent has no reason to reach past the grid, and `updateStampWithCatalog`
 * **deletes every price on a stamp** when it is handed `catalogPrices` — the stamp edit dialog's
 * whole-list rewrite — so no operation module may say that word at all.
 */
const CATALOG_PRICE_WRITES = ["setVariantCatalogPrice"] as const;

describe("the agent API's operation modules (#1540)", () => {
  const priceModule = path.join(AGENT_API, "operations/catalog-prices.ts");

  it("write catalogue prices only through the grid's write, and only in the price module", () => {
    const fromGrid = importedBindings(priceModule)
      .filter((binding) => binding.from === "../../variant-prices")
      .map((binding) => binding.name);
    assert.deepEqual(fromGrid.filter((name) => /^(set|delete|clear|remove|update|quick)/.test(name)), [...CATALOG_PRICE_WRITES]);

    const elsewhere: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        if (file !== priceModule && (CATALOG_PRICE_WRITES as readonly string[]).includes(name)) {
          elsewhere.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
        }
        if (name === "quickSetCatalogPrices") {
          elsewhere.push(`${path.relative(ROOT, file)} imports \`quickSetCatalogPrices\` — the quick price dialog's write`);
        }
      }
    }
    assert.deepEqual(elsewhere, [], "catalogue prices are written by operations/catalog-prices.ts through the grid's write alone (#1540)");
  });

  it("never hand a stamp edit a price list, which would delete every price on the stamp", () => {
    const sayers = operationModules()
      .filter((file) => /\bcatalogPrices\b/.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(ROOT, file));
    assert.deepEqual(sayers, []);
    assert.match(
      readFileSync(path.join(ROOT, "src/lib/shell/stamp-tree-writes.ts"), "utf8"),
      /tx\.stampCatalogPrice\.deleteMany\(\{ where: \{ stampId \} \}\)/,
      "the stamp edit no longer rewrites a stamp's prices whole — re-read this guard against shell/stamp-tree-writes.ts"
    );
  });

  it("names a real export of src/lib/variant-prices.ts, and the grid's write still clears with a null", () => {
    const domain = readFileSync(path.join(ROOT, "src/lib/variant-prices.ts"), "utf8");
    for (const name of CATALOG_PRICE_WRITES) {
      assert.match(domain, new RegExp(`export async function ${name}\\(`), `\`${name}\` is not an export of src/lib/variant-prices.ts any more`);
    }
    assert.match(domain, /if \(write\.amount == null\) \{\s*if \(existing\) await tx\.stampCatalogPrice\.delete/);
  });
});

/**
 * **The area writes the agent may make, and the one module that may make them** (#1539). The
 * collector allowed an area to be created and edited — its names, title names, catalogues and
 * prefixes — moved to another parent, put in order among its siblings, and an issue moved to another
 * area; deleting an area was rejected, and stays in {@link CATALOG_BOUNDARY} with every other
 * catalogue delete, move and reorder. Pinned both ways, as {@link CHECKLIST_WRITES} is: the area
 * module imports exactly these writes, and no other operation module imports any of them.
 */
const AREA_WRITES = new Map<string, string>([
  ["createCollectionArea", "src/lib/areas.ts"],
  ["updateCollectionArea", "src/lib/areas.ts"],
  ["syncAreaCatalogBooks", "src/lib/areas.ts"],
  ["syncAreaVendors", "src/lib/areas.ts"],
  ["reorderCollectionAreas", "src/lib/areas.ts"],
  ["moveIssueToArea", "src/lib/issues.ts"],
]);

describe("the agent API's operation modules (#1539)", () => {
  it("make area writes only in the area module, and only the ones allowed", () => {
    const areaModule = path.join(AGENT_API, "operations/areas.ts");
    const imported = importedBindings(areaModule);
    const fromAreas = imported
      .filter((binding) => binding.from === "../../areas")
      .map((binding) => binding.name)
      .filter((name) => /^(create|update|sync|reorder|delete|move|set|remove)/.test(name));
    const fromIssues = imported
      .filter((binding) => binding.from === "../../issues")
      .map((binding) => binding.name);
    assert.deepEqual(
      [...fromAreas, ...fromIssues].sort(),
      [...AREA_WRITES.keys()].sort(),
      "operations/areas.ts imports exactly the area writes #1539 allows"
    );

    const elsewhere: string[] = [];
    for (const file of operationModules()) {
      if (file === areaModule) continue;
      for (const { name, from } of importedBindings(file)) {
        if (AREA_WRITES.has(name)) elsewhere.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(elsewhere, [], "area writes belong to operations/areas.ts alone (#1539)");
  });

  it("names only real exports", () => {
    for (const [name, module] of AREA_WRITES) {
      assert.match(
        readFileSync(path.join(ROOT, module), "utf8"),
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of ${module} any more`
      );
    }
  });
});

/**
 * What clears the *to review* marker on an auction lot or sale (#1626), and why no operation may
 * reach it.
 *
 * **A boundary of its own, and meant to outlive {@link AUCTION_WRITES}.** That map holds the auction
 * writers away from the agent while it only reads auctions, and #1627 was expected to open most of
 * them — it opened writers of its own instead ({@link AUCTION_API_WRITES}). This
 * one does not open: the collector accepts an assistant writing lots only if everything it wrote is
 * visibly waiting for review, so the marker is set by every API write and cleared by the
 * collector's *Confirm* alone. An operation that could clear it could hide its own work from the
 * review it is waiting for — the same shape as `markOfferListingSynced` in {@link FORBIDDEN}.
 *
 * `CONFIRMED_API_REVIEW` is on it because it is what a confirm writes: a handler importing it is
 * clearing the marker by hand rather than through a function on this list.
 *
 * **A copy's marker (#2551) is on it too**: the lot-copy writes mark the copies they add or correct,
 * and only the collector's *Confirm* on the purchase's screen — `confirmCopyApiReviews` — clears it.
 * `CONFIRMED_API_REVIEW`, already here, is what that confirm writes.
 *
 * **A sale's marker (#1948) is on it too**, on the same terms: the sale writes #1949 opens mark the
 * sale through `markSaleWrittenByApi`, and only the collector's *Confirm* — `confirmSaleReview`, or
 * `CONFIRMED_SALE_API_REVIEW` written by hand — takes the mark off.
 */
const REVIEW_CLEARERS = new Map<string, string>([
  ["confirmAuctionLotReviews", "src/lib/auctions.ts"],
  ["confirmAuctionSaleReview", "src/lib/auctions.ts"],
  ["CONFIRMED_API_REVIEW", "src/lib/auction-review.ts"],
  ["confirmSaleReview", "src/lib/sales/sale-core.ts"],
  ["CONFIRMED_SALE_API_REVIEW", "src/lib/sale-review.ts"],
  ["confirmCopyApiReviews", "src/lib/lot-copies-api.ts"],
]);

describe("the agent API's operation modules (#1626)", () => {
  it("never reach what clears the to-review marker", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        if (REVIEW_CLEARERS.has(name)) {
          breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
        }
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `Only the collector clears the to-review marker; no API call can (#1626).\n  ${breaches.join("\n  ")}`
    );
  });

  it("names only real exports", () => {
    for (const [name, module] of REVIEW_CLEARERS) {
      assert.match(
        readFileSync(path.join(ROOT, module), "utf8"),
        new RegExp(`export (async function|const) ${name}\\b`),
        `\`${name}\` is not an export of ${module} any more`
      );
    }
  });
});

/**
 * **The shipping and packing writes the agent may make, the modules that may make them, and the
 * deletes it may not** (#1910). The collector allowed carriers, their services, platform shipping
 * options and packing supplies to be created and edited, supply lines to be added to a purchase, and
 * uses without a sale to be recorded and corrected — and **no deleting**, as #1438 and #1539 have it.
 * Pinned both ways, as {@link AREA_WRITES} is: each writer is imported by its one module and by no
 * other, and every delete stays out of every operation module.
 *
 * Correcting or removing a purchase's supply line is on the closed list with the deletes: #1910
 * asks for supply lines to be *added*, and a line lowered or moved after sales took from it hands
 * those sales' units back — a correction the order's screen makes with the batch in view. A sale's
 * supply lines are the sale's, which the agent does not write at all.
 */
const SHIPPING_WRITES = new Map<string, { module: string; operations: string }>([
  ["createCarrier", { module: "src/lib/carriers.ts", operations: "operations/shipping.ts" }],
  ["updateCarrier", { module: "src/lib/carriers.ts", operations: "operations/shipping.ts" }],
  ["createCarrierService", { module: "src/lib/carriers.ts", operations: "operations/shipping.ts" }],
  ["updateCarrierService", { module: "src/lib/carriers.ts", operations: "operations/shipping.ts" }],
  ["createShippingOption", { module: "src/lib/shipping-options.ts", operations: "operations/shipping.ts" }],
  ["updateShippingOption", { module: "src/lib/shipping-options.ts", operations: "operations/shipping.ts" }],
  ["createPackingSupply", { module: "src/lib/packing-supplies.ts", operations: "operations/shipping.ts" }],
  ["renamePackingSupply", { module: "src/lib/packing-supplies.ts", operations: "operations/shipping.ts" }],
  ["createSupplyOwnUse", { module: "src/lib/supply-own-uses.ts", operations: "operations/shipping.ts" }],
  ["updateSupplyOwnUse", { module: "src/lib/supply-own-uses.ts", operations: "operations/shipping.ts" }],
  ["createPurchaseSupplyLine", { module: "src/lib/packing-supplies.ts", operations: "operations/purchases.ts" }],
]);

const SHIPPING_CLOSED = new Map<string, string>([
  ["deleteCarrier", "src/lib/carriers.ts"],
  ["deleteCarrierService", "src/lib/carriers.ts"],
  ["deleteShippingOption", "src/lib/shipping-options.ts"],
  ["deletePackingSupply", "src/lib/packing-supplies.ts"],
  ["updatePurchaseSupplyLine", "src/lib/packing-supplies.ts"],
  ["deletePurchaseSupplyLine", "src/lib/packing-supplies.ts"],
  ["deleteSupplyOwnUse", "src/lib/supply-own-uses.ts"],
  ["createSaleSupplyLine", "src/lib/sale-supplies.ts"],
  ["updateSaleSupplyLine", "src/lib/sale-supplies.ts"],
  ["deleteSaleSupplyLine", "src/lib/sale-supplies.ts"],
]);

describe("the agent API's operation modules (#1910)", () => {
  it("make shipping and packing writes only in their own modules, and only the ones allowed", () => {
    const shippingModule = path.join(AGENT_API, "operations/shipping.ts");
    const fromDomain = importedBindings(shippingModule)
      .filter((binding) =>
        ["../../carriers", "../../shipping-options", "../../packing-supplies", "../../supply-own-uses"].includes(binding.from)
      )
      .map((binding) => binding.name)
      .filter((name) => /^(create|update|rename|delete|set|remove)/.test(name));
    assert.deepEqual(
      fromDomain.sort(),
      [...SHIPPING_WRITES]
        .filter(([, { operations }]) => operations === "operations/shipping.ts")
        .map(([name]) => name)
        .sort(),
      "operations/shipping.ts imports exactly the writes #1910 allows"
    );

    const misplaced: string[] = [];
    for (const file of operationModules()) {
      const relative = path.relative(AGENT_API, file);
      for (const { name, from } of importedBindings(file)) {
        const rule = SHIPPING_WRITES.get(name);
        if (rule && rule.operations !== relative) {
          misplaced.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
        }
      }
    }
    assert.deepEqual(misplaced, [], "each shipping write belongs to its one operation module (#1910)");
  });

  it("reach no delete of a carrier, service, option, supply or use, and no sale's supplies", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        if (SHIPPING_CLOSED.has(name)) breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `Deleting shipping and packing data stays in the app (#1910).\n  ${breaches.join("\n  ")}`
    );
  });

  it("names only real exports", () => {
    const all = [
      ...[...SHIPPING_WRITES].map(([name, { module }]) => [name, module] as const),
      ...SHIPPING_CLOSED,
    ];
    for (const [name, module] of all) {
      assert.match(
        readFileSync(path.join(ROOT, module), "utf8"),
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of ${module} any more`
      );
    }
  });
});

/**
 * **The franking writes the agent may make** (#3746), all in `operations/franking.ts`: what is on hand, and
 * the stamps on a sale's letter through the writers that mark the sale *to review*. The screen's own two
 * leave no mark, so no operation reaches them, and deleting a kind of stamp stays in the app (#1910).
 * Stamps bought on a purchase are written with the order's other lines (#3753).
 */
const FRANKING_WRITES = new Map<string, string>([
  ["addPostageStamps", "src/lib/postage-stamps.ts"],
  ["setPostageStampCount", "src/lib/postage-stamps.ts"],
  ["updatePostageStamp", "src/lib/postage-stamps.ts"],
  ["addPurchasePostageLines", "src/lib/purchase-postage.ts"],
  ["updatePurchasePostageLine", "src/lib/purchase-postage.ts"],
  ["deletePurchasePostageLine", "src/lib/purchase-postage.ts"],
  ["recordFrankingThroughApi", "src/lib/sales/franking.ts"],
  ["undoFrankingThroughApi", "src/lib/sales/franking.ts"],
  // Past letters and the warning (#3747).
  ["recordPastFrankingThroughApi", "src/lib/sales/franking.ts"],
  ["setPostageStampWarning", "src/lib/sales/letters.ts"],
]);

const FRANKING_CLOSED = new Map<string, string>([
  ["deletePostageStamp", "src/lib/postage-stamps.ts"],
  ["recordFranking", "src/lib/sales/franking.ts"],
  ["undoFranking", "src/lib/sales/franking.ts"],
  ["recordPastFranking", "src/lib/sales/franking.ts"],
]);

describe("the agent API's operation modules (#3746)", () => {
  it("write postage stamps only in operations/franking.ts and on a purchase, and only as allowed", () => {
    const breaches: string[] = [];
    for (const file of operationModules()) {
      const relative = path.relative(AGENT_API, file);
      for (const { name, from } of importedBindings(file)) {
        const allowed = FRANKING_WRITES.get(name) === "src/lib/purchase-postage.ts" ? "operations/purchases.ts" : "operations/franking.ts";
        if (FRANKING_CLOSED.has(name) || (FRANKING_WRITES.has(name) && relative !== allowed)) {
          breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
        }
      }
    }
    assert.deepEqual(breaches, []);
  });

  it("names only real exports", () => {
    for (const [name, module] of [...FRANKING_WRITES, ...FRANKING_CLOSED]) {
      assert.match(
        readFileSync(path.join(ROOT, module), "utf8"),
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of ${module} any more`
      );
    }
  });
});

/**
 * **The sale writes the agent may make, and the one module that may make them** (#1949). The
 * collector opened recording a sale — *Sell* and *Sell set*, into a sale already there or a new one —
 * and finding or adding its buyer, and kept everything else about a sale in the app: **no deleting,
 * and no moving a sale through payment and shipping.** So the map is of what is allowed, as
 * {@link AUCTION_API_WRITES} is: each writer is imported by `operations/sales.ts` and by nothing
 * else, the sale writer sets the *to review* marker (#1948) in its own transaction, and every other
 * writer of `sales/sale-core.ts` — read off its exports by verb, so one added later has to be placed — and of
 * the buyer's share link stays out of every operation module.
 */
const SALE_API_WRITES = new Map<string, string>([
  ["recordSaleLinesThroughApi", "src/lib/sales/sale-core.ts"],
  // Moving sold sets to another open sale of the same buyer (#2204), both sales marked.
  ["moveSaleLinesThroughApi", "src/lib/sales/sale-core.ts"],
  // Setting or clearing the collector's note (#2379), the sale marked.
  ["setSaleNoteThroughApi", "src/lib/sales/sale-core.ts"],
  // Cancelling a sale the buyer never paid for (#2500), the sale marked — the one status change open.
  ["cancelSaleThroughApi", "src/lib/sales/sale-core.ts"],
  // Copies on no offer sold as one set (#2531), the sale marked — new or added to.
  ["addSaleCopySetThroughApi", "src/lib/sales/sale-core.ts"],
  // Free extras given away with a sale already recorded (#2532), the sale marked.
  ["addSaleFreeExtrasThroughApi", "src/lib/sales/sale-core.ts"],
  ["findOrCreateBuyer", "src/lib/facebook-sales.ts"],
]);

const SALE_SHARE_WRITES = [
  "createSaleShareToken",
  "setSaleShareOptions",
  // The seller's lock on the buyer's choice (#2802), in the app like the rest of the link.
  "setSaleShareChoiceLocked",
  "revokeSaleShareToken",
];

describe("the agent API's operation modules (#1949)", () => {
  const salesModule = path.join(AGENT_API, "operations/sales.ts");
  const domain = readFileSync(path.join(ROOT, "src/lib/sales/sale-core.ts"), "utf8");
  const salesWriters = [
    ...domain.matchAll(
      /export async function ((?:create|update|set|delete|remove|add|swap|mark|confirm|record|settle|merge|move|cancel)[A-Za-z]*)\(/g
    ),
  ].map((match) => match[1]);

  it("reach the sale writes from their own module and nowhere else", () => {
    const misplaced: string[] = [];
    for (const file of operationModules()) {
      if (file === salesModule) continue;
      for (const { name, from } of importedBindings(file)) {
        if (SALE_API_WRITES.has(name)) misplaced.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(misplaced, [], `The sale writes belong to operations/sales.ts (#1949).\n  ${misplaced.join("\n  ")}`);
    // The control: the walk sees that module import every one of them.
    const names = importedBindings(salesModule).map((binding) => binding.name);
    for (const name of SALE_API_WRITES.keys()) {
      assert.ok(names.includes(name), `the walk did not see \`${name}\` in operations/sales.ts`);
    }
  });

  it("read the buyer's link with its address from one module, for one operation (#3678)", () => {
    // `get_sale` reads the link through the sale's own detail and names its fields; the address is
    // `get_buyer_choice_link`'s alone, which a `read` token is refused.
    const readers = operationModules().filter((file) =>
      importedBindings(file).some(({ name }) => name === "readSaleShareLink" || name === "readShareAddress")
    );
    assert.deepEqual(readers.map((file) => path.relative(ROOT, file)), ["src/lib/agent-api/operations/sales.ts"]);
    const source = readFileSync(salesModule, "utf8");
    assert.equal([...source.matchAll(/readSaleShareLink\(/g)].length, 1);
    assert.equal([...source.matchAll(/buyerChoiceLink\(/g)].length, 1);
    assert.equal([...source.matchAll(/needsWriteScope:/g)].length, 1);
  });

  it("record a sale only with the to-review marker, in the write's own transaction", () => {
    const body = exportedFunctionBody(domain, "recordSaleLinesThroughApi");
    const marks = [...body.matchAll(/markSaleWrittenByApi\(tx,/g)].length;
    // Both branches — adding to a sale already there, and starting one — mark it.
    assert.equal(marks, 2, "`recordSaleLinesThroughApi` writes a sale without the to-review marker (#1948)");
    // A move (#2204) writes two sales — the one the sets leave and the one they join — and marks both.
    const moveBody = exportedFunctionBody(domain, "moveSaleLinesThroughApi");
    assert.equal(
      [...moveBody.matchAll(/markSaleWrittenByApi\(tx,/g)].length,
      2,
      "`moveSaleLinesThroughApi` writes a sale without the to-review marker (#1948)"
    );
    // The note (#2379) is one write to one sale, marked once.
    assert.equal(
      [...exportedFunctionBody(domain, "setSaleNoteThroughApi").matchAll(/markSaleWrittenByApi\(tx,/g)].length,
      1,
      "`setSaleNoteThroughApi` writes a sale without the to-review marker (#1948)"
    );
    // A cancel (#2500) is one write to one sale, marked once.
    assert.equal(
      [...exportedFunctionBody(domain, "cancelSaleThroughApi").matchAll(/markSaleWrittenByApi\(tx,/g)].length,
      1,
      "`cancelSaleThroughApi` writes a sale without the to-review marker (#1948)"
    );
    // Copies on no offer (#2531): both branches — a sale already there, and a new one — mark it.
    assert.equal(
      [...exportedFunctionBody(domain, "addSaleCopySetThroughApi").matchAll(/markSaleWrittenByApi\(tx,/g)].length,
      2,
      "`addSaleCopySetThroughApi` writes a sale without the to-review marker (#1948)"
    );
    // Free extras (#2532) go only into a sale already recorded: one write, marked once.
    assert.equal(
      [...exportedFunctionBody(domain, "addSaleFreeExtrasThroughApi").matchAll(/markSaleWrittenByApi\(tx,/g)].length,
      1,
      "`addSaleFreeExtrasThroughApi` writes a sale without the to-review marker (#1948)"
    );
  });

  it("reach no other writer of a sale — no delete, no status, no header, line, packing or share link", () => {
    assert.ok(salesWriters.length >= 10, `found only ${salesWriters.length} writers in sales/sale-core.ts`);
    assert.ok(salesWriters.includes("deleteSale") && salesWriters.includes("setSaleStatus"));
    // Merging two sales (#2041) deletes one of them, so it is the collector's, like deleting.
    assert.ok(salesWriters.includes("mergeSales"));
    // The screen's own move (#2204) writes no marker, so only its API form is open.
    assert.ok(salesWriters.includes("moveSaleLines") && salesWriters.includes("moveSaleLinesThroughApi"));
    // The screen's note write (#2379) writes no marker either.
    assert.ok(salesWriters.includes("updateSaleNote") && salesWriters.includes("setSaleNoteThroughApi"));
    // The screen's cancel (#2500) writes no marker either — it clears one (#2516): the collector
    // deciding the sale's fate is the review. The clear lives in the screen's cancel alone, never in
    // the agent's, which leaves its own mark instead.
    assert.ok(salesWriters.includes("cancelSale") && salesWriters.includes("cancelSaleThroughApi"));
    // The screen's Add copies (#2021) writes no marker either (#2531).
    assert.ok(salesWriters.includes("addSaleCopySet") && salesWriters.includes("addSaleCopySetThroughApi"));
    // Nor does the screen's Add free extras (#2408, #2532).
    assert.ok(salesWriters.includes("addSaleFreeExtras") && salesWriters.includes("addSaleFreeExtrasThroughApi"));
    assert.match(exportedFunctionBody(domain, "cancelSale"), /CONFIRMED_SALE_API_REVIEW/);
    assert.doesNotMatch(exportedFunctionBody(domain, "cancelSaleThroughApi"), /CONFIRMED_SALE_API_REVIEW/);
    assert.doesNotMatch(
      domain.slice(domain.indexOf("async function cancelSaleIn("), domain.indexOf("function assertSaleCancellable(")),
      /CONFIRMED_SALE_API_REVIEW/,
      "the cancel both paths share must not clear the to-review marker (#2516)"
    );
    const closed = new Set([
      ...salesWriters.filter((name) => !SALE_API_WRITES.has(name)),
      ...SALE_SHARE_WRITES,
    ]);
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        if (closed.has(name)) breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `Deleting a sale and moving it through payment and shipping stay in the app (#1949).\n  ${breaches.join("\n  ")}`
    );
  });

  it("names only real exports", () => {
    for (const [name, module] of SALE_API_WRITES) {
      assert.match(
        readFileSync(path.join(ROOT, module), "utf8"),
        new RegExp(`export async function ${name}\\(`),
        `\`${name}\` is not an export of ${module} any more`
      );
    }
    const share = readFileSync(path.join(ROOT, "src/lib/sale-share.ts"), "utf8");
    for (const name of SALE_SHARE_WRITES) {
      assert.match(share, new RegExp(`export async function ${name}\\(`), `\`${name}\` is not an export of sale-share.ts any more`);
    }
  });
});

/**
 * **The conversation log is the agent's to write in full** (#2149, ADR-0073) — add, correct, move,
 * delete — and only through its own module, so every entry it writes is marked as the Assistant's.
 * The one writer it may not reach is the one that keeps entries true to a sale's buyer: that runs
 * inside the collector's own buyer change and merge, never on its own.
 */
const CONVERSATION_API_WRITES = ["createConversationEntries", "updateConversationEntry", "deleteConversationEntry"];

/** The writes of an entry's files (#2150), held to the same module. */
const ATTACHMENT_API_WRITES = ["addConversationAttachments", "removeConversationAttachment"];

describe("the agent API's operation modules (#2149)", () => {
  const logModule = path.join(AGENT_API, "operations/conversation-log.ts");

  it("reach the conversation log's writes from their own module and nowhere else", () => {
    const misplaced: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        if (name === "keepConversationWithBuyer") misplaced.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
        if (file !== logModule && [...CONVERSATION_API_WRITES, ...ATTACHMENT_API_WRITES].includes(name)) {
          misplaced.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
        }
      }
    }
    assert.deepEqual(misplaced, [], `The conversation log's writes belong to operations/conversation-log.ts.\n  ${misplaced.join("\n  ")}`);
    const names = importedBindings(logModule).map((binding) => binding.name);
    for (const name of [...CONVERSATION_API_WRITES, ...ATTACHMENT_API_WRITES]) {
      assert.ok(names.includes(name), `the walk did not see \`${name}\` in operations/conversation-log.ts`);
    }
  });

  it("writes every entry as the Assistant's", () => {
    const source = readFileSync(logModule, "utf8");
    const creates = [...source.matchAll(/createConversationEntries\(([^;]*?)\)\s*\)/gs)].map((match) => match[1]);
    assert.equal(creates.length, 1, "expected one call of createConversationEntries");
    assert.match(creates[0], /"assistant"\s*$/, "an entry the agent writes must be marked as the Assistant's");
  });

  it("names only real exports", () => {
    const domain = readFileSync(path.join(ROOT, "src/lib/conversation-log.ts"), "utf8");
    for (const name of [...CONVERSATION_API_WRITES, "keepConversationWithBuyer"]) {
      assert.match(domain, new RegExp(`export async function ${name}\\(`), `\`${name}\` is not an export of conversation-log.ts any more`);
    }
    const attachments = readFileSync(path.join(ROOT, "src/lib/conversation-attachments.ts"), "utf8");
    for (const name of ATTACHMENT_API_WRITES) {
      assert.match(attachments, new RegExp(`export async function ${name}\\(`), `\`${name}\` is not an export of conversation-attachments.ts any more`);
    }
  });
});

/**
 * **A sale's own files are the agent's to add, not to remove** (#2198): the one write is the sale
 * screen's own, reached from its own module, and removing a file stays the collector's.
 */
describe("the agent API's operation modules (#2198)", () => {
  const saleFilesModule = path.join(AGENT_API, "operations/sale-attachments.ts");

  it("reach a sale's file write from their own module only, and never the removal", () => {
    const misplaced: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        if (name === "removeSaleAttachment") misplaced.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
        if (name === "addSaleAttachments" && file !== saleFilesModule) {
          misplaced.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
        }
      }
    }
    assert.deepEqual(misplaced, [], `A sale's file write belongs to operations/sale-attachments.ts.\n  ${misplaced.join("\n  ")}`);
    assert.ok(
      importedBindings(saleFilesModule).some((binding) => binding.name === "addSaleAttachments"),
      "the walk did not see `addSaleAttachments` in operations/sale-attachments.ts"
    );
  });

  it("names only real exports", () => {
    const domain = readFileSync(path.join(ROOT, "src/lib/sale-attachments.ts"), "utf8");
    for (const name of ["addSaleAttachments", "removeSaleAttachment"]) {
      assert.match(domain, new RegExp(`export async function ${name}\\(`), `\`${name}\` is not an export of sale-attachments.ts any more`);
    }
  });
});

/**
 * **A proposal is the agent's to put together and to sell, not to hand over** (#2303, ADR-0075). The
 * writes it may make are the proposal screen's own — start one, add or make lots, take one out — and
 * *Convert to sale…* in its API form, which marks the sale *to review* (#1948) in its transaction.
 * Marking a proposal sent, declining it, the buyer's link, and the screen's unmarked conversion stay
 * in the app: each writer of `proposals.ts` and `proposal-handout.ts` is read off its exports by verb,
 * so one added later has to be placed. A post made into a proposal (#2608) is the post's own *Make a
 * proposal…*, `createProposalFromPost`. A lot's price is `patchOffer`, the offers' own write. The
 * buyer's picks (#2601) are read and sold from (#2607) but never written: `saveProposalBuyerPick` is
 * the buyer's own route's. A proposal is deleted (#2642) as *Delete proposal…* deletes it (#2641),
 * `deleteProposal`, which refuses a sold one inside its own transaction.
 */
const PROPOSAL_API_WRITES = [
  "createProposal",
  // A Facebook post not yet up made into a proposal (#2608): the post's *Make a proposal…* (#2602).
  "createProposalFromPost",
  "addProposalLots",
  "makeProposalLots",
  "removeProposalLot",
  "convertProposalToSaleThroughApi",
  // A proposal that is not sold deleted (#2642): the app's *Delete proposal…* (#2641).
  "deleteProposal",
];

describe("the agent API's operation modules (#2303)", () => {
  const proposalModule = path.join(AGENT_API, "operations/proposals.ts");
  const domain = readFileSync(path.join(ROOT, "src/lib/proposals.ts"), "utf8");
  const handout = readFileSync(path.join(ROOT, "src/lib/proposal-handout.ts"), "utf8");
  const writerPattern =
    /export async function ((?:create|update|set|save|delete|remove|add|make|move|mark|convert|write|revoke)[A-Za-z]*)\(/g;
  const proposalWriters = [...domain.matchAll(writerPattern), ...handout.matchAll(writerPattern)].map((match) => match[1]);

  it("reach the proposal writes from their own module and nowhere else", () => {
    const misplaced: string[] = [];
    for (const file of operationModules()) {
      if (file === proposalModule) continue;
      for (const { name, from } of importedBindings(file)) {
        if (PROPOSAL_API_WRITES.includes(name)) misplaced.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(misplaced, [], `The proposal writes belong to operations/proposals.ts (#2303).\n  ${misplaced.join("\n  ")}`);
    const names = importedBindings(proposalModule).map((binding) => binding.name);
    for (const name of PROPOSAL_API_WRITES) {
      assert.ok(names.includes(name), `the walk did not see \`${name}\` in operations/proposals.ts`);
    }
  });

  it("sell a proposal only with the to-review marker", () => {
    const body = exportedFunctionBody(domain, "convertProposalToSaleThroughApi");
    assert.equal(
      [...body.matchAll(/markSaleWrittenByApi\(tx,/g)].length,
      1,
      "`convertProposalToSaleThroughApi` writes a sale without the to-review marker (#1948)"
    );
  });

  it("reach no other writer of a proposal — no send, no decline, no link, no pick, no unmarked sale", () => {
    for (const closed of [
      "moveProposal",
      "convertProposalToSale",
      "createProposalShareToken",
      "revokeProposalShareToken",
      "saveProposalBuyerPick",
    ]) {
      assert.ok(proposalWriters.includes(closed), `the walk did not find \`${closed}\` among the proposal writers`);
    }
    const closed = new Set(proposalWriters.filter((name) => !PROPOSAL_API_WRITES.includes(name)));
    const breaches: string[] = [];
    for (const file of operationModules()) {
      for (const { name, from } of importedBindings(file)) {
        if (closed.has(name)) breaches.push(`${path.relative(ROOT, file)} imports \`${name}\` from "${from}"`);
      }
    }
    assert.deepEqual(
      breaches,
      [],
      `Sending, declining, the buyer's link and the buyer's picks stay in the app (#2303, #2607).\n  ${breaches.join("\n  ")}`
    );
  });

  it("names only real exports", () => {
    for (const name of PROPOSAL_API_WRITES) {
      assert.match(domain, new RegExp(`export async function ${name}\\(`), `\`${name}\` is not an export of proposals.ts any more`);
    }
  });
});
