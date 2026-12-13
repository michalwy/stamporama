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
- **Provider** — Anthropic (Claude). What is sent: the tile's picture, and the catalogue photos,
  numbers and names of up to ten candidate stamps from your catalogue. Nothing about buyers, prices,
  sales or your copies is sent. Anthropic does not train its models on data sent through the API.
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

## When the key stops working

If the provider refuses the key — revoked, mistyped, or the account has no credit left — the page
says so under **API key**, and suggestions stop until a **Check** succeeds or you save a new key. A
provider that is only busy or briefly unreachable stops nothing; the tile is tried again later.
