# Who opened a share link

Every link you hand out — a Facebook post's **preview**, an offer's **specification**, a
**proposal**, a sale's **buyer link** and a trade's **partner link** — keeps a record of each time it
was opened. It answers what *last opened* alone could not: one look on the day and ten from different
places no longer read the same.

## In the link's dialog

The line under the link says when it was made, when it was last opened and how often, to the minute
and in your own time zone:

> Created 17 Nov 2026, 14:02 · last opened 17 Nov 2026, 18:45 · 7 visits

**Your own opens are counted apart.** Opening the link while you are signed in here — **Open as the
buyer sees it** included — is recorded and marked *You*, but it does not make *last opened* and is
added after the count (*7 visits + 2 yours*), so checking the link yourself is never mistaken for a
buyer reading it.

## Visit history

**Visit history**, beside that line, opens every visit in its own window, newest first: the time, the
visitor's **IP address** exactly as it arrived (no lookup of who or where it is), and the **browser and
system** it came from — *Chrome · Android*, *Safari · iOS*, *Facebook app · Android*. Hover the browser
to see the full text the browser sent.

The window is large and the list scrolls inside it, so a long history never pushes it off the screen.

**Your own visits are hidden when the window opens.** Each time you check the link yourself — *Open as
the buyer sees it*, or opening the address while signed in — the visit is recorded and marked *You*,
and those checks would otherwise be most of the list. Tick **Show my own visits** (the number beside it
says how many there are) to see them among the others; the next time you open the window they are
hidden again. A link that only you have opened says so instead of showing an empty table.

- **A visit is an opening of the page**, a reload included. The photos and files the page loads are
  not visits, and moving around inside a page already open (the grouping chips on a trade's page) is
  not a new one.
- **A link pasted into a message is often fetched before anyone taps it.** Facebook, Messenger and
  WhatsApp read the page to draw a preview of it; those visits are named *Facebook link preview*,
  *WhatsApp link preview* and so on, so you can tell them from the buyer.
- **New link keeps the old link's visits.** The history lists them under *Replaced link*, and if
  somebody still opens the old address — they are told it no longer works — that visit is recorded
  there too.
- **Withdraw keeps them as well**, under *Withdrawn link*, and an opening of a withdrawn link is
  recorded. After a withdrawal the dialog has no link, but **Visit history** is still there while the
  old link has visits.

The buyer's page does not change and says nothing about visits being recorded.

## Which address the links have

A link starts with the address you have Stamporama open at. Whoever runs the installation can give the
links an address of their own (`STAMPORAMA_CLIENT_LINKS_URL` in its `.env`, for example
`https://links.example.com`). Every link you copy, share from the phone or put into a Colnect message
then starts with it, those made earlier included. A link you have already sent keeps working at the
address it was sent with.

**Open as the buyer sees it** still opens the page at the address you work at, because you are signed
in there and your own look is counted apart. The page itself is the same at both addresses.

## How long visits are kept

**90 days.** An IP address is a buyer's personal data, so each visit is removed 90 days after it
happened, and the count and *last opened* cover what is still kept. A replaced or withdrawn link with
no visits left disappears from the history.

## Privacy policy and terms

Whoever runs the installation can have it link to their privacy policy and their terms of use. The links
are small, open in a new tab, and stand at the foot of

- every page opened from a link you send — a choice of copies, a proposal, an exchange, a specification, a
  post's preview — in that page's language, and also where the page only says that the link no longer works;
- the pages for signing in and registering;
- the sidebar, beside **Source code**.

They are set in the installation's `.env`, each without the other: `STAMPORAMA_PRIVACY_POLICY_URL` and
`STAMPORAMA_TERMS_URL`. With neither, no page shows anything. Stamporama has no such text and writes none; the
address leads to a page of your own. Where you have it in several languages, write `{language}` in the
address, for example `https://example.com/{language}/privacy`, and a Polish page links to
`https://example.com/pl/privacy`. The languages that can come are Czech (`cs`), Danish (`da`), Dutch (`nl`),
English (`en`), Finnish (`fi`), French (`fr`), German (`de`), Hungarian (`hu`), Italian (`it`), Norwegian
(`no`), Polish (`pl`), Portuguese (`pt`), Romanian (`ro`), Russian (`ru`), Slovak (`sk`), Spanish (`es`),
Swedish (`sv`) and Ukrainian (`uk`), so have the address answer for each of them.

An address that does not start with `https://` stops the app from starting, and its log names the setting.
