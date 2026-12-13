# Product Brief

## Name

Stamporama

## Purpose

Stamporama is a self-hosted web application for stamp collectors. It helps manage a personal stamp catalog, track collection state, coordinate trades with other collectors, and hunt for new stamps.

It is used at a desk, in a desktop browser. A small set of **phone screens** (ADR-0072) carries it away from the desk: browsing on the go at a fair — do I have this stamp, how many, is it wanted, what is it worth — starting a purchase there, and the day's moves on offers and sales. The phone always works online against the collector's own server; it is the same web app, not a separate one.

## Language

English first. Additional languages may be added later.

## Core Concepts

### Collection

A collection is the top-level organizing unit. Each user may own multiple collections (e.g. "Polish definitive stamps", "Airmail", "Thematic — birds"). Collections are scoped to a user. Collection URLs use `/c/[collectionSlug]/...`.

### Stamps (catalog)

Stamps in a collection are identified by catalog number (e.g. Michel, Scott, Fischer) and belong to a series. They may carry topics, country/area of origin, year of issue, and other descriptive attributes. This is not a full philatelic catalog — it only contains stamps the collector has defined.

### Collection items

Each physical copy a collector owns is a separate item (no quantity field — see ADR-0007). An item links a stamp to a copy's condition, certificate status, disposition (in collection / for sale / for trade), physical storage location (see ADR-0010), and any notes. Acquisition and cost — supplier, date, price — live on the purchase model (see ADR-0009), which also carries the copy's cost-basis; a copy references its acquisition through the purchase lot it came from. Copies of the same stamp and condition can differ (e.g. by postmark), so each is its own record.

## Planned Feature Areas

1. **Catalog** — stamps by catalog number, series, topic, country/area
2. **Collection** — ownership, condition, acquisition, duplicates for trade/sale. **Collecting
   goals** (ADR-0087) say what is collected and to what standard — areas with year ranges read
   through the checklists already kept, the collector's own order of conditions, and certificate
   requirements that start at a value — and what is missing, below the standard or without its
   certificate is derived from that rule and the copies held, never stored per stamp.
3. **Trading** — scope agreement and progress tracking with other collectors
4. **Purchases** — what was bought, where, for how much, in what condition
5. **Sales** — what was sold, where listed, final price, profit/loss, and the conversation with the buyer (ADR-0073); a sale the buyer never paid for is cancelled and kept as a record that counts nowhere (ADR-0082);
   an offer prepared for one buyer is a **proposal**, its lots ordinary offers on a Direct platform (ADR-0075) — or a Facebook post not yet up made into one, sharing the post's lots (#2602), sent to them as photos, a document or live link, and a message
6. **Stamp hunting** — want list, auction tracking, price history. A want is an **acceptance
   criterion, not a disposition** (ADR-0032): a stamp plus what would satisfy it, on condition,
   certificate and format, where an empty set means "any". It closes only when the collector says
   so, at intake. Auction tracking is a **bidding
   watchlist with a fork at the end** (ADR-0021): lots being bid on, each resolved as won or lost.
   A won settlement is transcribed into a purchase; a lost lot's final price is what feeds price
   history. Market data is a by-product of bidding, not a register to populate.
7. **Integrations** — Collnect, Delcampe. A collection can also be handed to an AI assistant over
   MCP (and the same operations over `/api/v1`), through a read-only or read-and-write token scoped
   to that one collection, or — for an app that adds it as a connector, such as Claude — by signing
   in and choosing the collections — all of them or a selection — and the scope (ADR-0084); it never publishes to a marketplace and never reaches a counterparty —
   those are absent, not switched off (ADR-0050).

## Deployment

Self-hosted via Docker Compose. Using the phone screens away from home needs the server reachable at one HTTPS address, the same on the desk and on the phone (ADR-0072).

## Open Questions

- Should a collection be shareable with other users (read-only or collaborative)?
- Should catalog numbers be per-catalog-standard (Michel vs Scott vs Fischer) or free-form?
- Should condition follow a standard scale (e.g. VF/F/VG) or be free-form?
