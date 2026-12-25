# Appearance

Stamporama supports light and dark themes.

## Theme modes

- **Light** — always uses the light theme.
- **Dark** — always uses the dark theme.
- **Auto** — follows your operating system's appearance setting. When your OS switches between light and dark mode, Stamporama switches with it automatically.

## Changing the theme

Use the theme toggle to switch between Light, Dark, and Auto. On collection pages it is one icon in the sidebar's footer — a sun for Light, a moon for Dark, sun and moon together for Auto — and each click switches to the next mode, Light → Dark → Auto; hover it to see which mode is on and which comes next. On the collections list page, it is the Light / Dark / Auto switch in the top header bar.

Your choice is saved in the browser and persists across sessions. It does not require an account setting — each browser remembers its own preference independently.

## Screen width

Every screen uses the **whole width of the window**: on a wide monitor, lists get more columns and
side-by-side panes get more room, rather than everything sitting in a narrow strip down the middle.
No single field or paragraph is stretched across the window, though — the extra width goes to
columns, grids and panes.

A few screens are narrower on purpose:

- **Areas** stays bounded, so each area's catalog chips stay close to the name they describe.
- **Printable sheets** — packing lists, a trade's enclosure, an album's cutting list, reference
  cards and an offer's specification — are drawn about a page wide, so you see on screen where their
  lines will wrap on paper. Printing uses the full page.
- In **Settings**, *Collage templates*, *Auction reminder* and *Email* are still a single column of
  fields, so they keep a narrower width until they are laid out as cards.

## Typing into a field

**The spaces around what you type are dropped.** Leave a field — Tab, Enter, or a click somewhere
else — and a stray space before or after the text goes, and the field redraws without it, so what
you are looking at is what gets saved. You never have to hunt for one: a space on the end of a name
is invisible on screen but changes how the row sorts, stops a search for the same text typed
cleanly from finding it, and travels out onto a marketplace listing.

**Only the ends.** Inside a longer text — a description, a listing text, an album template — your
line breaks and your indentation are left exactly as you wrote them. Nothing is ever reflowed.

**A field with nothing but spaces in it counts as empty**, so a field that needs a value asks for
one just as it would if you had typed nothing at all.

**Search boxes too**, so a stray space on the end of what you are looking for never changes what
comes back.

The one field this does not touch is a **password**: a space there is a character you chose, and
the app will not quietly drop it.

## Confirmations

When an action finishes and you cannot see the result from where you are standing, Stamporama says so
in a small note at the bottom right of the screen. It carries a **link to what changed** wherever
there is somewhere to go — the copy you just saved, the purchase you edited, the issue that has moved
to another area — so getting back to it is one click rather than a search.

The note goes away by itself. One with a link stays longer, because there is something to do about
it. A newer note appears above the ones already showing, so nothing you are reading moves, and
**none of them counts down while your pointer is on any of them** so a link is never pulled away as
you reach for it. Close it early with the ✕, and dismiss nothing if you would rather ignore it — it costs
nothing to let it pass.

Not every action gets one. Where the result is right there — a new row appearing in the list you are
looking at, a title redrawing as you save it — the app says so by showing you, and a note on top of
that would be the same news twice. Rows added to a list you are looking at flash briefly instead.

Things that went **wrong** are not reported this way. A form that could not be saved says so inside
the form, next to the field that caused it, and stays there until you deal with it.

## When Stamporama is updated

A page you left open while Stamporama was updated still belongs to the old version. Moving to another
screen loads the new version by itself. If you go on working first, what you save is saved, and the
page may then load again to show the new version. Now and then the new version no longer has what the
old page asks for. Then a message at the top says:

> Stamporama was updated. Reload the page to go on.

Nothing was saved by that press, and nothing reloads until you press **Reload**: what you typed stays
on the screen, so copy anything long before you do. The message is the same on the phone's screens.

The same message comes when the page would load again while it still holds something you would lose:
a token that is shown only once, or text you typed somewhere else on the page. Then what you pressed
**was** done, and the page waits so that you can copy or save the rest. If you are not sure which of the
two it was, look again after **Reload**.

## Scrolling in dialogs

**While a dialog is open, the page behind it stays where it is.** Scroll a list or a form in a
dialog to its end and keep going, and nothing else moves — not the page underneath, and not the
dialog's own body when the list sits inside it. The same holds for a long dropdown or picker on a
page: it stops at its last row rather than carrying the page along. Close the dialog and the page is
exactly where you left it. Wherever the pointer rests in a dialog — on a name cut short, on something
with a hint — the wheel and the trackpad scroll what is under it.

## Reduced motion

If your operating system is set to **reduce motion**, Stamporama takes the animation out rather
than slowing it down.

- Rows and cards that would flash as they arrive are marked **without the fade**: the tint (and,
  on a card you clicked through to, the outline) is simply there for the same second or two the
  flash would have lasted, then gone in one step. The mark is the message, so it stays; only the
  movement goes.
- A confirmation note appears without sliding in from the edge. It is still shown — it is the
  message, not the movement.
- When the app takes you somewhere — a lot you clicked through to, the first line that needs
  attention on a trade — the page **jumps** to it rather than gliding.
- The browser extension follows the same setting: the progress bar in its popup steps forward
  instead of sliding. It is the only thing in the extension that moves.

There is nothing to configure here: Stamporama reads the setting your system already has, and
follows it as soon as you change it.
