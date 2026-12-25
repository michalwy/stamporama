# Stamporama Assistant — Privacy Policy

_Last updated: 2026-12-25_

The Stamporama Assistant is a browser extension for [Stamporama](https://github.com/michalwy/stamporama),
a stamp collection manager. It works between your Stamporama collection and the stamp sites you use:
Colnect, Allegro, Delcampe and Philasearch.

## Who the extension talks to

- **The Stamporama address you set.** You set it by connecting the extension from your Stamporama, or
  by typing it into the extension's options.
- **Colnect, Allegro, Delcampe and Philasearch**, on their own pages, to do the work described below.

The extension has no other destination of its own. It contains no analytics, advertising, tracking or
crash-reporting code, and it sends no usage statistics.

## What the extension reads

- On **Colnect**: catalog items (item IDs, catalog numbers and the details printed beside them), your
  sales and transactions, your list exports, and the offers on an item's market page.
- On **Allegro**: auction and offer pages, and your own offer list and listing form.
- On **Delcampe**: your sold items.
- On **Philasearch**: the lot page you capture with the extension.
- On **your Stamporama**: the pages that connect the extension or hand it a task.

Some of this is read and sent to your Stamporama as soon as a page loads, so that the page can show
what your collection already has. Automatic matching of catalog pages can be turned off in the
extension's options.

## What is sent to your Stamporama

What the extension reads is sent to your Stamporama address when it is needed for a feature:
catalog identifiers and details to match stamps, matches and changes you confirm, listing IDs and addresses,
offers from a Colnect market page, your Colnect list exports, lots you capture (title, seller, prices,
your bid, closing time and, when you ask for the lot to be read, its description and photo addresses),
and sold orders, including the buyer's marketplace user name, name and user ID where the page shows
them.

## What is sent to the marketplaces

The extension acts in your own signed-in session on a marketplace. When you ask it to, from
Stamporama or with a button it adds to a page, it can:

- fill in a listing form on Colnect or Allegro with the offer's text, prices, settings and photos
  (photos are uploaded to the site as soon as they are attached; you submit the listing yourself);
- fill in a message or a rating for a buyer on Colnect (you send it yourself);
- change your Colnect lists and close your Colnect sales;
- request your Colnect list exports and market pages.

The extension does not read your marketplace passwords or cookies.

## What the extension stores, and where

The extension keeps the following in the browser's own extension storage (`chrome.storage.local`) on
your machine:

- **Connection profiles** — your Stamporama address, the collection to write to, and its display name.
- **Access tokens** — issued by your Stamporama and sent only to it, to authorize requests. You can
  revoke them there at any time.
- **Preferences** — a small number of on/off switches for the extension's behaviour.
- **Work in progress** — tasks that are not finished yet, such as a listing waiting to be submitted or
  a Colnect list update under way.

Uninstalling the extension deletes all of it.

## Permissions

The extension requests broad host access because the address of a Stamporama — a home server, a LAN
host name, a personal domain — cannot be known when the extension is built. No remote code is loaded at
runtime: everything the extension runs ships inside the package.

## Contact

Questions and reports: <https://github.com/michalwy/stamporama/issues>
