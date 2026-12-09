# ADR-0041: Recording a Colnect transaction as a sale

## Status

Accepted

## Context

[ADR-0038](0038-delcampe-order-import.md) closed the far end of a Delcampe sale from the seller's own
screens (#612): the page states which order a row is, the instance states whether it is recorded
here, and one click writes it. The identical question is asked on Colnect fifteen times a parcel and
answered by retyping — the buyer, the date, the amount, and which of our copies goes in the envelope
— off a screen the collector is already looking at while they pack.

Colnect is not Delcampe with a different stylesheet, and every difference below is something Colnect
**states** that Delcampe did not, plus one thing Colnect does not state that Delcampe did.

The screens were verified live on transaction `hflVE` (15 listings, 2026-08-23), read-only.

`/<locale>/transaction/show/id/<id>` — the detail, and the only screen carrying a whole order:

- the **order id is in the address**; the form container also spells it as `_fn-transaction-hflVE`,
  which is not read — a class is what the page looked like the day this was written;
- `Buyer: Andrzej Palacz [jedrus67]`, the login linked as `/en/collectors/collector/jedrus67`;
- `Started: August 23, 2026 2:21 PM` — the transaction's own start, one date for the whole order;
- 15 rows, each linking `/en/market/sale/<code>` from both its picture and its title, with
  `Item count:`, `Item condition:`, `Catalog codes:`, `Sale status:` and its own price;
- totals: `Items total € 9.97`, `Shipping price € 2.40`, `Discount -€ 0.37` (the 3% bank-transfer
  discount), `Total with shipping € 12.00`. The 15 row prices sum to `9.97` exactly;
- `Shipping method: Stamps→domestic: Registered mail (Poczta Polska)` with its price ladder;
- the buyer's full postal address;
- Colnect's own status ladder (`Payment sent` / `Payment received` / `Items sent` / `Items received`)
  with its confirm buttons.

`/<locale>/transaction/list` — the list. Each row carries a *Details* link whose href is
`/transaction/show/id/hflVE`, **with no locale segment** unlike every other address on the detail
page. The list also **truncates its items** (`+ 12 more listings`), so it can never state a whole
order.

## Decision

### 1. The list marks, the detail imports

#466's split, and the truncation decides where the button goes. Both screens get the read-only half —
**recorded → a link to the sale**, **not yet → *Not recorded*** — and the ***Import*** affordance
exists only on the detail page, which is the only screen that knows all fifteen rows.

Which screen may act is a fact about the screen, so the module that read it says so:
`PlatformOrder.canImport`. The mark then draws a third state (`not-recorded`) that offers neither a
link nor the act — the alternative was a button that writes an order missing lines it should have
carried, which is exactly what §3 below refuses.

The mark sits in the transaction's **own block** — the `Started: …` line, or the `Buyer: …` line
beside it. Both are in the served markup, both state a fact about this order, and neither moves.

That took three tries, and the two rejected answers are the useful part. The first hung the mark on
the buyer's link, which on the live page resolved to Colnect's own site-header greeting (§9) and put
it beside the banner. The second used the **heading** (`Transactions › Transaction #hflVE`), found as
the smallest drawn element naming the id — right about the page and wrong about **time**: Colnect
keeps a copy of the page title in a sticky header and hides it with its own script *after* the
document settles, so a reading taken at idle picked the copy and drew into an element that was about
to disappear. The mark then materialised on the first scroll, whose mutations triggered a second
reading. A served block cannot be raced that way, which is why it wins over a heading — the heading
remains the fallback for a page that states no such block.

Each of those lines states its fact as **text**, so there is no element to sit beside and the mark
goes *inside* the line — `PlatformOrder.markPlacement`, the module's own answer, since where an order
names itself is a fact about the screen. On the list it goes after the row's own *Details* link, which
is that row's answer to the same question.

`GET …/sales/by-colnect-order` — batched, session-or-token, answering a **relative** path, matched on
`Sale.externalRef` narrowed to the Colnect platform. All four exactly as `by-delcampe-order` is, for
exactly its reasons. A **second address** rather than a field on that one, and the extension builds
both from the **module id** the page's own module reported: an order id means nothing without the
site that issued it, the two are matched against different columns, and a third marketplace then
needs nothing in the client that talks to us.

### 2. The extension reports, the instance decides

#409, kept strictly. `extension/src/platform/colnect/orders.ts` reads the block and reports what it
printed — `€ 0.46`, `Item count: 1`, `August 23, 2026 2:21 PM` — and decides nothing. The reading is
anchored on **addresses**: the order off `transaction/show/id/<id>` (accepted with and without a
locale segment, since the list's own link carries none), each item off `market/sale/<code>`, the
buyer off `collectors/collector/<login>`.

What has no address is read from its **printed label** — `Item count:`, `Started:`,
`Shipping method:`, and each of the header's four figures — and Colnect's own classes (`_sl-entry`,
`_sl-price`, `_t-transaction-price`) are tried first as a shortcut and never relied on: a page whose
classes have changed is still read by its labels and its addresses.

A label reading is three rules, and the live page taught all three (see *Consequences*): a value is
the text of the **smallest element whose own text begins with the label**, read **forward through
text nodes** where no element holds both, ending at the page's **next label** — and stopping at any
**list** inside it, because `Shipping method:` is printed with its whole price ladder underneath and
a method's name is not a price list.

`PlatformOrderLine` gains `quantityText` and `PlatformOrder` gains `soldAtText` and
`shippingMethodText`, all as printed, because Colnect states three things Delcampe did not. The
header's figures keep **the words beside them** (`Total with shipping € 12.00`): four amounts that
differ only in meaning cannot be told apart by their size, and dropping the label would destroy the
decision rather than defer it.

`reference` is **always null** here: Colnect prints no seller reference on a transaction row, which
is why #696 exists.

Currency, dates, item counts, which offer each row is, and whether the order can be recorded are
settled in `src/lib/colnect-order-rules.ts` as pure functions with tests, and performed by
`src/lib/colnect-order.ts`.

### 3. All lines or nothing, and the only join is the sale code

ADR-0038 §3 unchanged: the click happens on Colnect's page with nothing reviewed in between, so an
order that cannot be recorded whole is not recorded at all, and **every** reason is named at once.

A row finds its offer one way — `Offer.colnectSaleId` (#696) — because Colnect prints no reference to
read back. The way through a refusal is to put the listing's address on the offer, or to record that
one from the offer's own sell flow, and then press the same button again; which is harmless, because
one transaction is one sale for ever and a re-import answers with the sale that claims it and writes
nothing.

### 4. A multi-quantity offer is picked, not guessed (#697)

`mapLineToSets` stays as it is for Delcampe. Here, a matched offer with **more available sets than
the row bought** is not a refusal: the sale is recorded with the lowest-`sortOrder` available sets and
those lines are flagged `setChoicePending` (#697), because the sets of one offer are the same thing at
the same price — that is why they are one listing — and which identical copy leaves is the seller's
own choice at the packing table rather than a fact about the order. Quantity **greater** than the
available sets still refuses: that is the order disagreeing with the inventory, and no pick fixes it.

### 5. A row with `Item count` greater than 1 refuses, for now

**Open question.** Every row on the observed transaction is `Item count: 1`, and the fifteen printed
prices sum exactly to `Items total`, which does not separate "the row's unit price" from "the row's
line total". `SaleLine.price` is per set, so the two readings write different money. Until a
multi-item row is seen on a real transaction, such a row refuses the order and says why. Answer it on
the next one and lift the refusal.

A row whose count cannot be read at all refuses for the same reason: how many copies left is the
whole question a sale line answers.

### 6. What the page's money means

- The sale's currency is the **platform's** (#196) — Colnect's currency is a seller-level setting,
  not a form field (#402), which is why a Colnect platform locks its currency here. The transaction
  page renders every figure in the **viewer's own display currency** (`Euro - €` at the top), so a
  row or total whose printed symbol names a different currency **refuses the order** rather than
  recording a foreign amount, and the refusal says to set Colnect's display currency and open the
  transaction again.
- A **bare `$` is not dollars**, ADR-0038 §5's rule kept rather than re-argued: an unrecognised symbol
  reads as no currency and refuses, and that transaction is recorded by hand until a real one says
  what Colnect prints for it.
- `buyerPaidTotal` (#205's anchor) is `Total with shipping`, chosen **by its label** and not by
  arithmetic — on a transaction with no postage `Items total` is the same number, and picking the
  larger figure would be picking the meaning by accident. Taken only when stated exactly, in the
  sale's currency, and not below what the rows add up to. The `Discount` line is thereby absorbed
  where it belongs — in what actually arrived — and `Shipping price` is *not* stored beside it: #205
  allows exactly one buyer-side anchor.
- A row Colnect prices at zero refuses.

### 7. Colnect names the shipping method, so it is read (#468)

`shippingMethodName` is written **as printed** (`Stamps→domestic: Registered mail (Poczta Polska)`) —
that is the fact, and it is a snapshot for the same reason every sale's is. `matchShippingMethod`
sets `shippingMethodId` where the printed name is one the platform's dictionary already keeps (matched
case- and space-insensitively, so a matched sale carries the dictionary row's own wording, which is
the same name); an unmatched name still records the sale, with the name alone. The FK is the
convenience, not the record.

**No cost is written**, matched or not: the dictionary states what postage *usually* costs the
collector, and nothing on Colnect's page says what this parcel cost them (#206). That is learned when
the receipt turns up.

This is the one place ADR-0038 §6's "read nothing about shipping" is departed from, and only because
Delcampe's rows genuinely stated no method.

### 8. The date is the transaction's own

`Started: August 23, 2026 2:21 PM`, through `parseSaleDate`. Colnect states one date for the whole
transaction, so ADR-0038's latest-of-the-rows rule is not needed here and is not repeated. Read in
**English** and month-first, where Delcampe led with the day: a month name this app cannot read is no
date, and refuses the order rather than dating a sale by guesswork.

### 9. The buyer is a login and a name

`buyerIdentityFor` (#463) unchanged: the login leads, the printed name goes to `fullName`. The **full
postal address printed on the same page is not read and not stored** — `Contact` gains no address
field here, exactly as ADR-0038 §4 refused Delcampe's.

The login is read from the collector link **inside the `Buyer:` line and nowhere else**. Colnect
greets the signed-in collector in its site header with a link of exactly that shape, so "the first
`collectors/collector/<login>` on the page" is the **seller** — which is what the first cut read, and
it filed a sale under its own owner. A page stating no buyer line leaves the sale anonymous: better
nobody than somebody else.

> **Amended by #2918**: the buyer's **numeric Colnect user id** is read too, and stored on the
> contact (`Contact.colnectUserId`). Colnect's private-message and profile addresses take it and the
> login does not give it. It is the `to_uid` of the page's own "send message" link
> (`…/forums/ucp.php?i=pm&mode=compose&ask=<base64 of {"to_uid","mode":"trans","trans"}>`), taken
> only from a link whose `trans` is this transaction and only as digits — the header's and any other
> transaction's links never answer. Filled only where the contact has none, never overwritten. A
> sale imported before this gains it on a revisit: the lookup answers `buyerUserIdWanted` and the
> Assistant posts the page's id once to `POST …/sales/colnect-order/buyer`. Reading only; nothing goes
> to Colnect.

### 10. Colnect's phases are not mirrored, and nothing is written to Colnect

`Sale.status` is the collector's own workflow with its own transition log (#191/#492); an imported
transaction starts at `ordered`, where every sale starts. Nothing here confirms `Items sent`, adds a
tracking number, or rates the buyer — the Assistant reads these screens and clicks none of their
buttons.

> **Amended by #2788** for the buyer rating: the Assistant now **fills** Colnect's own rating form —
> and still clicks none of its buttons. See §12.

### 11. The act reports in a window, on both marketplaces

ADR-0038 gave the click no surface of its own: the mark said `Sale #34` or `Not imported`, with the
refusal in a `title`. That is as much as a mark can carry and less than the moment deserves — a
refusal naming three listings became one hover-only run-on sentence, and a success became a number
with nothing to check the screen against. It is also the wrong division of labour: **a mark answers a
question, and this one also performs an act**, which is precisely the asymmetry ADR-0038 §1 noted and
left standing.

So *Import* opens a window (`extension/src/core/order-dialog.ts`) on the click, before anything is
known, and it reports what happened: the sale's number as a link plus the few figures worth reading
against the page underneath — buyer, date, lines, what they add up to, what the buyer paid, how it is
going — or **every** refusal, one sentence per line, which is the all-or-nothing rule finally shown
the way it was always worded. A sale that was **already** there is described the same way, a
re-import being a link and a link worth following being worth describing. The lines nobody has chosen
a set for (#697) are named there too: the collector is holding the parcel, which is exactly when that
question can be answered.

It is **not** a confirmation — nothing is asked before the write, #515's rule unchanged — and the
mark keeps its own answer beside the row, since the row is where the question was asked and the
window is closed as soon as it has been read.

This applies to **Delcampe too**, and deliberately: one act with two behaviours would be a worse
answer than the one it replaces. The instance therefore states an `ImportedSaleSummary`
(`src/lib/order-import-summary.ts`) on both imports, and the extension carries the refusals through
as a list rather than only as the joined sentence.

### 12. The buyer rating is filled, never submitted (#2788)

After a sale Colnect lets the seller rate the buyer on the transaction's details page — *Positive*,
*Neutral* or *Negative* (radio `transaction_comment[rating]` = `1` / `0` / `-1`) and a comment of up
to 4000 characters (`transaction_comment[comment]`), posted to `/<lang>/transaction/comment/id/<id>`
(read on the owner's live transaction on 2026-12-04, nothing submitted). Colnect's help states that a
marketplace rating **cannot be changed once given**.

The owner decided on 2026-12-04, and approved crossing the marketplace guardrail for exactly this:
**the Assistant fills Colnect's own form and stops; the collector submits it with Colnect's button.**
One-click or automatic submission from Stamporama was offered and rejected. It is #409's contract for
the sale form — fill, stop before Save — applied to a form whose consequence cannot be undone, which
is the strongest case for leaving the last press to a person. Stamporama **proposes** the content
(the owner, "Niech proponuje"): *Positive* and a short English comment once the sale is paid, nothing
before payment or for a cancelled sale (`buyer-rating-rules.ts`). Sales only; swap ratings for trades
are out of scope (the owner, same day).

- The extension's `platform/colnect/rating.ts` finds the form by its **field names**, fills the radio
  and the textarea with `input`/`change` events, and has no submit path at all; a unit test asserts
  that filling fires no `submit` and no `click`.
- After the collector submits, the page states the rating under *Rating by seller*; the next reading
  of the page reports the page's own word to `POST …/sales/colnect-order/rating`, and the instance
  stores it on the sale (`Sale.buyerRating`, `buyerRatedAt`) **once** — a later report never
  overwrites it, as Colnect never changes it.
- The shape of a *given* rating was not seen (the one eligible transaction was unrated while this was
  written), so the reading takes Colnect's word from the value's text, an `alt`/`title`, or a class
  token, and records nothing when none of the three words is there. The worst case is a rating left
  unrecorded here, never one recorded wrong.
- **Started from the sale, not from Colnect's page** (#2792, the owner, 2026-12-05). A *Fill rating*
  control drawn on the transaction page beside Colnect's own *Rate now* was redundant; what the owner
  wanted was to start it from the sale in Stamporama. The sale's screen offers **Rate buyer on
  Colnect** (a Colnect sale with a transaction link and a proposal — `SaleDetail.buyerRatingDraft`),
  which hands the transaction URL and the proposal to the Assistant over an eighth handoff node
  (`#stamporama-assistant-buyer-rating`). The worker opens the transaction beside Stamporama, rides
  out Colnect's anti-bot reload (#419) as the listing fill does, and has the content script there fill
  the form with the same `rating.fill` — and stop. The control on Colnect's page was removed; the
  reading and reporting of a given rating there stays. What reaches Colnect is unchanged: the form is
  filled, the collector submits.

### 13. A message to the buyer is filled, never sent (#2919)

The owner decided on 2026-12-09, approving the marketplace guardrail for exactly this: **the
Assistant fills Colnect's own private-message form to the buyer and stops; the collector presses
Colnect's *Submit*.** It is §12's contract for a second form. The first message is the copy-choice
invitation, started from *Ask the buyer* (only there, the owner's word), with built-in wording per
page language (`SaleShareLabels.invitationMessage`), never the collector's own text.

**Amended 2026-12-09 (#2926):** the owner reversed the last point the same day — "Te teksty
wiadomości wysyłanych do kupującego zróbmy jednak konfigurowalne." The collection now keeps its own
invitation per page language (`BuyerInvitationTemplate`, edited in Settings → Buyer messages), with
the placeholders `{link}`, `{expires}` and `{buyer}`; a language with no text of its own reads the
built-in one, which stays the default (`buyer-invitation-rules.ts`). Only the words change: the form
is still filled, never sent, and only on the collector's click.

- The compose page is phpBB's (`/<lang>/forums/ucp.php?i=pm&mode=compose`), with Colnect's `ask`
  parameter: base64 of `{"to_uid","mode":"trans","trans"}`. Opened with it, Colnect writes the
  recipient (`address_list[u][<uid>]`), the subject (`Transaction <code>`) and a first line ending in
  `[tr]<code>[/tr]`, its link to the transaction (read on the owner's account on 2026-12-09, nothing
  typed or sent).
- Stamporama builds that address itself from the buyer contact's `colnectUserId` (§9 amendment) and
  `Sale.externalRef` (`colnect-buyer-message-rules.ts`); without the id the Assistant opens the
  transaction page and follows Colnect's own link. Either address is checked to be Colnect's compose
  page before a tab goes there.
- `platform/colnect/message.ts` replaces Colnect's first line with the message, keeps the `[tr]` tag
  under it, writes a subject only into an empty field, fires only `input`/`change` and has no send
  path; a unit test asserts no `submit` and no `click`.

## Consequences

- The Colnect loop is closed end to end: list a copy through the Assistant (#408), keep the listing's
  own code on the offer (#696), and record the sale from the screen the parcel is packed on.
- A sale recorded this way is indistinguishable from one recorded by hand, except that it carries the
  transaction id — which is what makes a second import a link — and that a quantity line arrives
  flagged for a set choice (#697) rather than silently claiming a copy.
- A transaction holding a listing this collection has no `colnectSaleId` for can never be imported;
  it is recorded by hand, as it is today. That is the deliberate cost of §3, and the fix is one
  address pasted onto the offer.
- The orders half now serves two marketplaces, so the shell learned two things it did not need for
  one: a screen that may be read but not imported from (`canImport`), and endpoints addressed per
  module. Neither names a marketplace.
- The screens are read in **English**, like Delcampe's, and in the platform's own currency. Two
  settings on Colnect's side therefore decide whether the button works, and both refusals say so.
- Reading a value printed **beside** its label rather than inside an element of its own is what the
  live page actually does (`<b>Started:</b> August 23, 2026 2:21 PM`), and a reader that walked
  elements alone saw the label and refused the transaction over a date printed right there. Labels
  are therefore read off elements' own text, forward through text nodes where no element holds both,
  and every value ends where the page's next label begins.
- The header's figures are read **by their labels** for the same reason. Pairing a bare amount with
  the words before it assumes the figure is one leaf, and Colnect prints `<b>€</b> <b>12.00</b>`:
  neither half is an amount on its own, so `Total with shipping` was never reported and the first
  imported sale carried no anchor (#205) and therefore no handling. An element's text puts the halves
  back together, which is what a person reading the page sees.
- A value ends at the **list** beneath it as well as at the next label, or the method's name is
  `Registered mail (Poczta Polska)1-100 items - € 2.40101-500 items…` — and where the ladder is not a
  list, the name ends at its first figure.
- Delcampe's import gained the window with Colnect's, so #612's flow changed without #612 asking. The
  alternative was the same button behaving differently on two marketplaces.
- One label can introduce two facts: Colnect prints the payment method's `Discount: 3%` as well as
  the order's own `Discount: -€ 0.37`, and the shorter is the rate. A total is therefore the smallest
  line under its label **that states money**.
- **A page is not finished when the document goes idle.** The reading that picks where a mark goes
  has to hold against markup a script is still rearranging, which is what ruled the heading out and
  what the mark now avoids by living in a served block. It is also why the module never reads back
  its own marks: the mark sits *inside* the line it answers about, and a re-scan would otherwise hand
  the instance `August 23, 2026 2:21 PM Import`.
- Nothing is read from what the browser does not draw. `textContent` reports a script's source as
  text, so an inline script carrying the transaction id was a smaller "element naming this order"
  than the heading — and the mark went inside it, invisible. Every scan now skips `script`, `style`,
  `noscript`, `template`, `title` and `iframe`, and the heading must say `Transaction` as well as the
  id. Nor was that enough: Colnect keeps a copy of the page's title in its header under
  `visibility: hidden`, shorter than the breadcrumb and carrying a layout rectangle all the same, so
  "is this drawn" is the **computed `display`/`visibility`** rather than `getClientRects()`.
- Every one of these corrections is the same mistake: a rule that was true of the **fixture** and not
  of the page — the first collector link, the first labelled leaf, an amount that is one leaf. What
  survived contact is the principle underneath them, that a fact is read from the thing that states
  it: the buyer from the buyer's line, a value from its label, a heading from the id in the address.
