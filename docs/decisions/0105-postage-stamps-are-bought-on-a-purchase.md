# ADR-0105: Postage Stamps Are Bought on a Purchase, and a Sale Costs What Was Paid for Them

## Status

Accepted (#3753) and implemented by it. That postage stamps are a purchase line, that a sale is charged what was paid
for them with the oldest going first, and that what to stick on is still chosen by face value are the owner's
decisions (2026-12-29), recorded in the issue. How it is built was chosen in it without the owner. It follows
[ADR-0068](0068-packing-supplies.md) and differs from it in decisions 2, 3 and 5.

## Context

Postage stamps for franking letters (#3746) were a count and a value for each kind. They are often bought below face
value, and the app had no place for that: *Add stamps* only raised the count, and a sale was charged the face value.
Entered as packing supplies they would be a second stock the suggestion cannot see, and their cost would come on top
of the postage.

## Decisions

### 1. A line of the purchase is a batch

`PurchasePostageLine` is a fourth kind of priced line, beside lots, expenses and packing supplies. It takes its share
of the shipping by price as they do, and its unit cost, *(price + share) ÷ quantity*, is derived and never stored. A
correction of the price, the shipping or the rate therefore reaches the sales that used it.

### 2. The count stays stored, and what no batch accounts for is older than all of them

`PostageStamp.onHand` stays the number on hand. `PostageStampBatch` says how many each purchase, or a day of adding
without one, brought in. Stamps on hand that belong to no batch are stamps without a purchase, older than any batch.

That is what was on hand when this shipped, without the migration writing a row. It is also whatever the previous
release adds, takes or puts back while it still runs on the new schema, since it knows only the count. Where it takes
more than those, the batches are lowered by the rule of decision 4 when they are read, and saved so by the next write.

### 3. Which stamp a letter took is recorded, and never worked out again

`SaleFrankingTake` names the batch of each stamp on a letter, recorded when it is stuck on. Supplies may be used
before they are bought and are then covered by the next purchase (ADR-0068). Stamps on a letter cannot be missing, so
there is nothing to cover: lowering or deleting a line below what letters used is refused with the number, and so is
deleting its purchase, with the sales named. For the same reason the agent API may correct and remove such a line,
which it may not do with a supply line: no sale is left short by it.

Stamps with no take came without a purchase. So a letter franked before this needs nothing: all of its stamps cost
what they pay, as they did.

### 4. Oldest first, with those without a purchase first where a count is corrected

A letter takes first the stamps in no batch, then the batches by the day of their purchase or of adding, then by the
order of entry. A count corrected downwards takes those without a purchase first, whatever their day, then the oldest
bought. No sale is charged for them.

### 5. Face value decides the letter, cost only the money

`Sale.shippingCost` stays the postage at face value: what pays the letter, what is over, and what *Undo* compares
with. `postageCost` in `sale-core.ts` says what the sale is charged. While the postage still equals the stamps' face
value it is their cost, with those without a purchase at face value; once the collector has typed another postage, it
is that one. Every net, list and report goes through it.

A stamp whose purchase has no exchange rate has no cost, and marks the figure incomplete rather than adding zero.

### 6. A kind is locked before its batches are read

Every write locks the kinds it touches, in the order of their ids, after its sale or purchase. Two letters cannot take
the same stamp.

## Consequences

- The count and the batches are two records of one number. They cannot disagree on purpose: only
  `postage-batches.ts` writes a batch, always with the count, and what does not add up is read by decision 2.
- A sale's net can differ from its postage row. Both screens and the agent API say what the stamps cost beside what
  they pay wherever the two differ.
- Correcting an old purchase changes the profit of the sales that used its stamps, as it does for supplies.
- Stamps entered earlier as packing supplies stay there. The user guide says how to move them by hand; the app does
  not guess from a supply's name.
