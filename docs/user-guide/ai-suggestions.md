# AI suggestions

An AI model can read your card-scan tiles and suggest which stamps of **your own catalogue** each
one could be. The suggestions go into the tile's *It could be* list, best guess first; you still
pick. Pressing a suggestion identifies the tile exactly as pressing any row of that list does. The
AI never identifies, prices or writes anything else.

It is off until you add your own API key. Without one, nothing in the app changes.

## Setting it up

**Settings → AI suggestions**, in the *System* group.

1. Create an API key in the [Anthropic Console](https://console.anthropic.com/) under **API keys**.
   The key is yours, and so is the bill. While you are there, set a **spending limit** for the
   account: the provider enforces that one whatever happens in this app.
2. On the page, press **Add a key…**, paste the key and press **Save key**. The key is checked
   straight away with a request of a few tokens, and the page says whether the provider accepted it.
   Adding the first key switches suggestions **on**.

The key is stored encrypted and is **never shown again**, not even to you — not masked, not its last
characters. To change it, press **Replace…**; to stop using it, **Remove**, which also switches
suggestions off. **Check** asks the provider again whether the saved key works.

Storing a key needs the instance's encryption key, `STAMPORAMA_SECRET_KEY` — the one the Allegro
connection uses. If it is not set, the page says so and a key cannot be saved.

## The settings

- **Suggestions** — on or off. Off keeps the key but sends nothing.
- **Provider** — Anthropic (Claude). What is sent: the tile's picture; the numbers, names, areas
  and issues of the stamps of your catalogue its searches find; and the catalogue photos of at most
  ten of them. Nothing about buyers, prices, sales or your copies is sent. Anthropic does not train
  its models on data sent through the API.
- **Model** — *Claude Haiku 5.5*, about 1.30 USD per 1000 tiles, is the one to start with. *Claude
  Sonnet 5.5*, about 25 USD per 1000 tiles, is there if Haiku's suggestions are not good enough.
- **When** — *As soon as a card is cut* reads every tile in the background right after the cut, so
  the shortlists are ready within a minute or two. *Only when I press Suggest* reads a tile only when
  you ask.
- **Monthly limit** — in US dollars, 5.00 to start. It is checked before every tile: when this
  month's spend reaches it, suggestions pause until the 1st of the next month or until you raise it.
  Months are calendar months in UTC.
- **This month** — what has been spent against the limit and how many tiles were read, with earlier
  months below.

## On the tile

Open a tile from **Card scans** and its suggestions are already in **✦ It could be**, best guess
first. Each row the AI filled has a violet edge, a word for how sure it is — *most likely*,
*possible*, *less likely* — and one short line on what it saw. Press a row to identify the tile as
that stamp: the usual *Set condition* step follows, exactly as for any row of the list. Rows you add
yourself look as they always did.

Under the rows, one quiet line says who suggested them, how soon after the cut and what the read
cost, with **Suggest again**. Suggesting again replaces only the AI's rows: the ones you added stay,
and a stamp you ruled out with **✕** is never suggested again for that tile (adding it back yourself
takes the ruling out back).

How the AI works: it reads the picture, searches **your** catalogue the way you would — a word of the
name, a face value, an area, a span of years — and compares the likely stamps with their catalogue
photos. It can only suggest stamps its searches found; a number it made up is dropped before it
reaches the tile. When the picture cannot tell a variant apart (perforation, watermark, paper,
shade), the main stamp comes first; on a cover, the stamp of the lowest value.

What you may see instead:

- **✦ It could be — reading this tile…** — you opened a tile the AI has not got to yet. It is read
  next, ahead of the rest of the card, and the rows appear within seconds.
- **✦ Suggest what it could be** — a tile that was never read: an older card cut before suggestions
  were on, or every tile when *When* is *Only when I press Suggest*.
- **No stamp in your catalogue fits** — with what the AI read off the piece, so you know what to
  add. Add the issue to the catalogue, then **Suggest again**.
- **AI suggestions are paused: this month's limit … is reached** — nothing is sent until the next
  month or until you raise the limit; the waiting tiles are read then.
- **AI suggestions are not working: …** — the key was refused or the account has no credit. The rest
  of the dialog works as without AI.

Only a tile still waiting to be identified is ever sent. A tile you set aside keeps the suggestions
it had and is not read again; putting it (or a discarded one) back in the queue forgets its
suggestions and what you ruled out, as it forgets the rest of the shortlist, and offers *Suggest*
again.

## When the key stops working

If the provider refuses the key — revoked, mistyped, or the account has no credit left — the page
says so under **API key**, and suggestions stop until a **Check** succeeds or you save a new key. A
provider that is only busy or briefly unreachable stops nothing; the tile is tried again later.
