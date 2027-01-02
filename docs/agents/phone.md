# Phone Screens

The phone-only screens under `/c/[collectionSlug]/phone/`, and the rule that keeps every other screen
desktop-only.

- **Mobile web, not an Android app** (#2000, ADR-0072, decided with the collector on 2026-10-17). The
  phone is always online against the collector's own server, signs in with the same account and
  password and keeps the desk's 400-day session (ADR-0052). It is **not an agent API client**: the
  moves the phone makes — sale status, shipment, offer state, a Facebook bid — are deliberately absent
  from `/api/v1` (ADR-0050), and the phone reuses the desk's server actions instead. No offline mode,
  no service worker cache; a web app manifest only, for the home-screen icon.
- **A separate, reduced set of phone screens, never a breakpoint on a desktop screen.** Phone pages
  live under `/c/[collectionSlug]/phone/…`, with `/phone` as the start (straight into the collection,
  the one last used on the phone when there are several, else the list — #2574). They are drawn at phone width without the desktop sidebar, and
  share the desk's domain logic and server actions — never a second copy of a rule. A phone screen has
  no desktop layout; a desktop screen gains no phone layout, and opened on a phone it renders as it
  always has. Making the existing screens responsive was rejected: they are built on the window's full
  width (#1851) with no breakpoint anywhere.
- **No redirect by device.** The home-screen icon opens `/phone`; every phone screen links to the full
  app and the full app links to `/phone`. A redirect guesses, and guesses wrong for a tablet or a
  narrow desktop window.
- **Reaching the server from outside home is the installation's job**: one HTTPS address, the same on
  the desk and on the phone, since a move to another address or between http and https ends the
  session. The app adds nothing for it.
- **The screen-frame rule (`Screen`, `SCREEN_CAPS`) is a desktop rule.** Phone pages use a phone frame
  of their own, and the screen-frame test knows the difference (#2002).

## The shell (#2002)

- **`/phone`** (`src/app/phone/page.tsx`) is the manifest's `start_url` and draws nothing: it
  redirects. `phoneStart` (`src/lib/phone.ts`, pure, unit-tested) decides where: one collection → its
  phone start; several → the one **last used on the phone** (#2574), else the phone's list,
  **`/phone/collections`** (`PHONE_COLLECTIONS_PATH`), which also says so when there are none, or
  the external provider's list of them all (#3608, [`platform-auth.md`](platform-auth.md)). Signed
  out, it goes to `/sign-in?next=/phone` like any screen (#1176), so signing in on the phone lands
  back on the phone. The screen-frame test lists `/phone` as a phone redirect.
- **The remembered collection (#2574, decided in writing the issue on 2026-11-18)** is
  `User.phoneCollectionId` (`src/lib/phone-collection.ts`) — **on the account**, not the device, so it
  holds across signing in again and on another phone; `ON DELETE SET NULL`, so a deleted collection
  sends the next start to the list. **Only a phone screen sets it**: `phone/layout.tsx` mounts
  `PhoneCollectionMemory`, which calls `rememberPhoneCollectionAction` in an effect. Never at render —
  Next renders a layout to prefetch a link, and the list links to every collection, so a write there
  would remember the last link prefetched. The desk never touches it. `phoneStart` trusts it only
  while it is among the collector's own collections. *Other collections* goes to the list, not to
  `/phone`, which would come straight back. #2002 had remembered nothing (*the list is one tap*); the
  collector found that tap at every start too many.
- **A collection's phone start** is `/c/[collectionSlug]/phone` (`phoneHomePath`). Its rows come from
  `PHONE_ENTRIES` (`phone/phone-entries.ts`) — each screen in the table below adds its own row,
  except the stamp screen, which search and browsing open, and the search, which is the start
  screen's own field above the rows. *Other collections* shows only when
  there are several.
- **No sidebar on a phone screen**: the collection layout hands the sidebar to `CollectionFrame`,
  which leaves it out when the open segment is `phone` (`useSelectedLayoutSegment`). The phone
  screens stay inside the layout's providers and collection check — no route group, no second copy.
- **`PhoneScreen`** (`src/app/phone-screen.tsx`) is the phone frame: `PHONE_SCREEN_WIDTH` (30rem,
  centred when opened on a desk), a sticky header with the title and **Full app**, `fullAppHref`
  required so every phone screen names its desk counterpart. `PHONE_TAP_TARGET` (3rem) is the floor
  for a thumb's control; `phoneRow` is the list row. `tests/unit/screen-frame.test.ts` holds every
  page under `phone/` and `src/app/phone/` to `PhoneScreen` and away from `Screen`.
- **The full app's link** is *Phone screens* in the sidebar footer.
- **The manifest** is `src/app/manifest.ts`, `scope: "/"` so *Full app* stays in the home-screen
  window. Its icons are in `public/`: `phone-icon-192/512.png` rendered from `src/app/icon.svg`, and
  `phone-icon-maskable-512.png` from `public/phone-icon-maskable.svg` (the mark inside Android's safe
  zone on white) — the render command is in that file. The manifest is fetched without the session
  cookie, so nothing in it depends on who is signed in.
- **The sign-in screen** keeps a margin from a phone's edges and shrinks its padding with the window
  (`clamp`); it is not a breakpoint, and the desk sees the card as before.

## Search (#2004)

- **On the start screen, above the rows** — the search is the start screen's, not a row of its own
  in `PHONE_ENTRIES`. A plain GET form (`phone-stamp-search.tsx`): the query is the page's `q`, read
  on the server, so the back gesture returns to the hits and there is no client state.
- **The desk's *have I got this?* search, its stamps only**: `searchCollection`
  (`collection-search.ts`), whose stamp half is the stamp pickers' `searchStampsForPicker`. Issues
  are reached by browsing (#2005) and a copy is read on its stamp's screen. The row's words are
  `phoneSearchHit` (`src/lib/phone-search-view.ts`, pure): the title as the stamp screen titles
  itself, *N held* / *Not held* with the variants' figure beside it (#528). A full answer (`PICKER_LIMIT`, 20) says so.
- **The goals' chip** (#3129, below): `Goal: missing` and its like, off the desk's
  goal marks for the page of hits.
- **The stamp's short number is matched in the shared search, not on the phone**
  (`parseStampNoSearch` in `quick-jump.ts`): `#901` as a row shows it, or `st 901` as the box takes
  it, finds that stamp *in addition to* the text and leads the list; a bare `901` stays a catalogue
  number (#1574's rule). It lives in `searchStampsForPicker` so the phone, the desk's pickers, *Find
  in Stamporama* and the agent API's `search_collection` match alike — a phone-only number match
  would have been a second notion of *match*. The numbered stamp is read on its own, beside the
  capped recall net, since `#901` also recalls every catalogue number containing 901.

## Stamp row thumbnails (#2075)

- **Every phone stamp row starts with the stamp's thumbnail** — an issue's stamps when browsing and
  the search's hits; area, year and issue rows have none. Decided with the collector on 2026-10-19.
- **One picture rule for the row and the stamp screen**: `stampPictures` (`photos/stamp-pictures.ts`,
  pure; out of the phone's files since #3318) — the stamp's own photos, else its copies' (#1290) — and
  a row's thumbnail is the lead of that list, chosen by `stampThumbIds` in the order the screen draws: own front → back → extras, else
  the lowest copy number's, the same order within it. The search's own `photoId` is **not** used: it
  is the stamp's photo only, with no copy fallback. One read per page, `loadStampThumbs`
  (`photos/stamp-thumbs.ts`); copies disposed of are left out, as on the screen.
- **`sortPhotos` moved to `photo-order.ts`** (pure) so the rule can be unit-tested; `photos.ts`
  re-exports it.
- **`PhoneStampThumb`** (`phone/phone-stamp-thumb.tsx`, a client module for the photo address and
  `THUMB_OBJECT_FIT`): a 4rem square at the row's start, fitted never cropped; a stamp with no picture
  keeps an empty frame of the same size so rows stay aligned. It is inside the row's link, not a
  target of its own.

## Sales to do (#2007)

- **`phone/sales`** lists the Dashboard's Sales section's three status groups — the same reader
  (`listSalesAwaitingFulfilment`), the same groups and order (`salesInStatus`), the row's wording from
  `saleDashboardItem`. The bell's *Sold on Allegro, no sale recorded* group is not here: it is the
  step before a sale exists, and recording a sale is the desk's. Rules in `phone-sales-rules.ts`
  (pure); *Full app* is the Sales list.
- **One step forward per sale** (`phoneSaleStep`): *Mark paid*, *Mark packed*, *Mark sent*. No other
  status, no step back.
- **The desk's writes and the desk's questions, never a copy of them**: `setSaleStatusAction`,
  `markSaleCopiesPackedAction`, `updateSaleShipmentAction`; the questions are `asksAboutUnpackedCopies`
  (#973) then `asksForShipment` (#491) in `sale-status.ts`, which the desk's sale screen asks through
  too, and the shipment step's *going by* is `shipmentGoingBy` (`sale-rules.ts`). The reader works the
  parcel out with `parcelInForce`, the one the sale screen's read uses. Asked inline in the row, not a
  dialog.
- **Mark paid asks nothing** — the desk's total-paid prompt (#443) is skippable, and the phone skips
  it, since the issue settled that *sent* is the one step that takes input and the amounts stay at the
  desk (decided in writing #2007).
- **Two buttons on each row** (#2198, `phone-sale-attachments.tsx`) keep pictures with the sale — its
  attachments on the desk. **Take photo** is #2011's `PhoneCameraButton` (back camera, one picture a
  tap); **From gallery** is a file input with `multiple` and no `capture`. #2198 shipped one input
  without `capture` to leave camera-or-gallery to the phone, but **a phone's picker for several
  pictures offers no camera**, so the camera got its own button (#2285). `accept="image/*"` on both
  for #2011's reason. Each picture is posted straight to the
  sale's upload route (`uploadSaleAttachments`, one at a time so one refusal does not hold back the
  rest) — no staging, since the sale already exists. Thumbnails come from `listAttachmentsOfSales`,
  one read for the page, kept out of `listSalesAwaitingFulfilment` so the Dashboard does not pay for
  them. A tap opens the file; **removing is the desk's**. Hidden while the row asks a question.

## Offers (#2008)

- **The list** (`phone/offers/`) is the desk's own pages of offers (`useOffersInfinite`, the offers
  route) under two narrowings kept in the URL as the desk keeps them, `platform` and `state` — one
  state or none, none being the desk's default of every offer not closed. **Two selects, not the
  desk's `FilterChip` row**: a toolbar chip is under `PHONE_TAP_TARGET`, and seven states do not fit a
  phone's width. The select keeps a style of its own at the tap target rather than spreading
  `formControl` and overriding its height, which `form-control-height.test.ts` forbids.
- **The offer screen** (`phone/offers/[offerId]/`) is a server page over `getPhoneOffer`
  (`src/lib/phone-offers.ts`), which takes its title, price and conversion from `getOfferDetail` so
  they are the desk's to the letter. **Its picture** (decided with the collector on 2026-10-17): the
  first image of the upload set (`readOfferUploadPlan`) — what a buyer sees first — else the photo of
  the first copy, in set order, that has one, front before back (`sortPhotos`).
- **The moves are pause, resume and withdraw**, from `phoneOfferMoves` (`src/lib/phone-offer-moves.ts`,
  pure, unit-tested), read off `manualTransitions` rather than listed: the phone offers a move exactly
  when the desk allows it. **Resume is `paused → active` only** — `ready → active` is publishing and
  `pending → active` an approval, both desk work that asks for the listing's link. Each move is the
  desk's `setOfferStateAction`, so a withdrawn lot of a pending Facebook post takes the post with it
  (#1779) here too; the confirmation's sentence is `withdrawOfferMessage`, shared with the desk's.
  Afterwards `router.refresh()` reads the page again and `invalidateAll` marks the lists stale.
- **No back link** on either screen, as on the shell's: the phone's own back gesture goes back, and
  keeps the list's narrowing, which a link would have to carry.

## Sell an offer (#2009)

- **On the offer screen, first among the moves**, while the offer has a set left to sell
  (`PhoneOffer.setsLeft`, from the desk's own `listSellableOffers`, narrowed to the offer by its
  `offerId` option — so the phone offers *Sell* exactly where the desk's sale flow would list the
  offer). Inline, not a dialog: buyer and price, nothing else.
- **The desk's *Sell* → *Create new sale*, in one act**: `sellPhoneOffer` (`src/lib/phone-offers.ts`)
  resolves the header through `resolveSaleHeader` — the buyer a picked contact or a typed name found
  or created, a Facebook offer's buyer by their profile (`buyerByFacebookProfile`, #1777) in the
  offer's currency (`facebookOfferSaleCurrency`) — dated today, the other header fields blank, and
  writes the sale **and** its line in one transaction (`createSaleWithLines`, which the agent API's
  new-sale branch now shares), so a refused set leaves no empty sale behind for the collector to find
  at the desk. Adding to a sale already open stays at the desk. The Facebook lookup and its words are
  `useFacebookBuyerLookup`, shared with the desk's sale form; the buyer picker is the desk's
  `PurchaseContactSelect`, drawn at the tap target through its `inputStyle`.
- **One set at a time** (decided with the collector on 2026-10-17): the first set left, at the price
  given (the offer's own, blank when it has none — `phoneSalePriceDefault`). With other sets left the
  line is **picked, not chosen** (`setChoicePending`, #697, also decided then), so the desk's *Set not
  chosen* chip and picker carry the choice to the packing table; the only set left is a choice. Pure,
  in `src/lib/phone-offer-sale.ts`.
- Afterwards the phone goes to **Sales to do** (`phoneSalesPath`), where the sale waits for payment —
  its further steps are #2007's.

## Proposals (#2625)

- **The list** (`phone/proposals/`) is the desk's own pages of proposals (`useProposalsInfinite`, the
  proposals route) under one narrowing in the URL, `show=all`, else the open ones
  (`OPEN_PROPOSAL_STATUSES`) — one select, as the offers list chose over chips. The row's total is the
  desk's `proposalTotalText`, the state the desk's `ProposalStatusChip`. Pure rules in
  `src/lib/phone-proposal-rules.ts`, unit-tested.
- **The screen** (`phone/proposals/[proposalNo]/`, addressed by the short number as the desk's is) is a
  server page over `getPhoneProposal` (`src/lib/phone-proposals.ts`), which gathers the desk's reads:
  `getProposalScreen`, `readProposalPhotos`, and — only while the proposal is open, nothing being
  left to send after — `readProposalMessage` and `readProposalShareState`. A lot's **picture** is the
  first photo the buyer is sent, else its first copy's front photo (dashed, as the desk's row draws
  it), `phoneProposalLotPicture`. A lot opens its offer's phone screen (#2008).
- **Share is the one way the phone differs from the desk** (settled with the collector on
  2026-11-21): a share through `navigator.share` that resolved marks a Preparing proposal Sent
  (`phoneShareMarksSent`, which asks `proposalMoveRefusal` — the desk's *Mark sent* rule — through the
  desk's `moveProposalAction(…, "send")`). A dismissed menu (`AbortError`, `isShareDismissed`) changes
  nothing. **Copy message / Copy link change nothing**, as at the desk (#2329), so *Mark sent* stands
  below them. The issue had said *as copying the message at the desk does*; since #2329 it does not,
  and the collector chose share-only. One share carries `phoneProposalShareText`: the message, a blank
  line, the link — the link alone when Direct has no template in the language, never words made up
  for it (#1692). The browser with no share menu gets a sentence instead of the button.
- **The link** is the desk's `ProposalShareToken`: used when it exists, made by
  `createProposalShareLinkAction` on the first share or *Copy link* (making a link changes no state,
  #2329), and when its address cannot be read the phone says to make a new one at the desk rather than
  replacing the link a buyer may hold. A share after a link was just made can fail because the tap's
  activation is spent waiting for the server; the error says to tap again, and the second tap has the
  link at hand.
- **The language** is the desk card's choice (#2603) at the tap target: `setProposalLanguageAction`,
  saved on the contact, then `router.refresh()` reads the message in it. Every write is the desk's own
  server action; afterwards the page is read again and `invalidateAll` marks the offer lists stale.
- **Stays at the desk**: making a proposal — bar one made from a Facebook post not yet up (#2632,
  below) — adding or removing lots, prices, the document (PDF) — the live link shows the buyer
  everything — and the photos.

## Closing a proposal (#2627)

- **Convert to sale, Reopen and Decline on the proposal's screen** (settled with the collector on
  2026-11-21), under *The buyer answered* in `phone-proposal-moves.tsx`. **Exactly the desk's moves in
  each state, never more** (decided in writing the issue): `phoneProposalMoves`
  (`phone-proposal-rules.ts`) reads them off `proposalMoveRefusal` and `proposalHasOpenLot` — the
  rule the desk's *Convert to sale…* button was rewired to — rather than listing them. *Mark sent*
  stays the handover's.
- **The conversion asks inline, not in a dialog**, as *Sell* does on an offer (#2009): the desk
  dialog's options from the desk's route (`useProposalSaleOptions`), the ticks starting from the
  buyer's picks (`proposalBuyerPickTicks`), a price field per ticked lot, the target a new sale or one
  of the contact's not yet sent (`proposalSaleTargetRefusal` greys the rest), and the write the desk's
  `convertProposalToSaleAction`. What the dialog decided inline — the starting ticks, the lots
  withdrawn, the sentence about them, the checks before the server's — moved to `proposal-rules.ts`
  (`proposalConversionWithdrawn`, `proposalConversionOutcomeText`, `proposalTicksRefusal`) so the two
  cannot drift. The catalogue/cost figures and the profit line are the desk's: the phone shows the
  ticked lots, sets and total. *Swap* for a copy listed elsewhere (#2339) stays at the desk.
- **Afterwards the phone goes to Sales to do** (`phoneSalesPath`), as after *Sell*.
- **Decline asks first** with the desk's own sentence (`declineProposalMessage`, which the desk's
  confirmation now uses too), inline. **Reopen** asks nothing, as the desk's button does. Each is
  `moveProposalAction`; afterwards `router.refresh()` and `invalidateAll`, as the handover's writes.

## The buyer's picks (#2628)

- **Shown, never pushed** (decided in writing the issue): the phone list's row and the proposal's
  screen carry the desk's `BuyerPickedChip` — *Buyer picked N lots · 3 minutes ago*, timed from the
  proposal's `buyerPicksChangedAt` — and no notification is sent when the buyer picks. The list's
  time is `ProposalListItem.picksChangedAt` (the desk's list item, read from the same row), the
  screen's the desk's `ProposalScreen.buyerPicks`, passed through `getPhoneProposal`. Each lot's
  *Picked by the buyer* was #2625's, and *Convert to sale* starting from the picks #2627's
  (`proposalBuyerPickTicks`).

## A Facebook group auction (#2010)

- **The desk card's *Bidding*, on the offer screen above *Sell***: `PhoneOfferBidding`
  (`phone/offers/[offerId]/phone-offer-bidding.tsx`), shown while `PhoneOffer.bidding` is set. When
  it is set is **one rule for both screens**, `facebookBidding` (`src/lib/facebook-bidding-rules.ts`,
  pure, unit-tested): an auction, `active` or `paused` — the caller has checked the group — closed once
  `endsAt` has passed, *has a bid* off a non-zero price. The desk's `OfferFacebookCard` was rewired to
  it, and the button's words (`recordBidLabel`) and the closed line's advice (`FACEBOOK_CLOSED_ADVICE`)
  are shared with it.
- **The write is the desk card's**, `patchOfferAction(…, "price")`, so the bid is the offer's price
  dated by `priceCheckedAt` (#1545) and the desk cannot tell where it was typed. `closed` is decided
  in `getPhoneOffer` at the read, so the server render and hydration agree; the relative times
  (*closes in*, *recorded … ago*) are the phone's clock and locale, drawn after mount (`useHydrated`).
  *Closes in …* is a line the desk card does not have — the desk shows the closing time on the
  offer's header and rows, the phone screen nowhere else.
- **Closing is the screen's existing *Sell* (#2009) and *Withdraw* (#2008)**, as #1777 made it at the
  desk — nothing of its own. `PhoneOfferSell` is keyed on the offer's price, so a bid just recorded
  becomes the price *Sell* starts at (`phoneSalePriceDefault`).

## Facebook posts (#2626)

- **`phone/posts`** (`phonePostsPath`) is the desk's own pages of posts (`useFacebookPostsInfinite`,
  `listFacebookPostsPaginated`) under one narrowing in the URL, `show`: absent is **not over** — a
  `notOver` filter on the shared read, `NOT` the over stage's query, so the two can never disagree —
  else one stage or `all`. A select, not chips, for #2008's reason. Rules in `phone-post-view.ts`
  (pure, unit-tested). The row's closing time is `dates.endsFrom/endsTo`, worded by the desk list's
  `auctionsEndWhen` (`post-list-dates.ts`), drawn after mount (#490).
- **`phone/posts/[postNo]`** (`phonePostPath`, the post's short number as at the desk) is a server
  page over `getPhonePost` (`src/lib/phone-posts.ts`): the desk's `getFacebookPostKit`,
  `readFacebookPostPhotos` and `readPostProposal` — **not** `getFacebookPostScreen`, whose texts,
  translations and titles are preparation the phone does not do. **When it closes** is
  `facebookPostAuctionsEnd` (`facebook-post-list-figures.ts`), the rule the list's *auctions end* was
  rewired to, read only while the post is up.
- **A lot's picture** (decided in writing #2626): the photo it goes into the post with, as the desk's
  post screen shows it — a captioned post's one drawn photo, else the first of its upload set
  (`phonePostLotPhotoId`). **Its price** is the desk post screen's `facebookLotPrice`: *Start* until a
  bid is recorded, then *Bid*; a quick buy's *Price*. A post of one numbers its lot 1.
- **A tap on a lot opens its phone offer screen** (`phoneOfferPath`), where the bid (#2010), *Sell*
  (#2009) and *Withdraw* (#2008) already are. The post's own moves are added here: publishing
  (#2629), bids lot by lot (#2630), closing it (#2631) and making it into a proposal (#2632), all below. A proposal made from the post links to `phoneProposalPath` —
  #2625's screen.

## Publishing a Facebook post (#2629)

- **The post goes up from the phone** (settled with the collector on 2026-11-21), since the Facebook
  app on the phone is where it is posted. `PhonePostPublishing` (`phone/posts/[postNo]/phone-post-publishing.tsx`)
  is above the lots while `facebookPostMoves(kit.lots).activate` (*Publish*), and while `approve` or
  `reject` (*Waiting for the group's approval*). `getPhonePost` now hands the screen the desk's
  `kit` and `photos` whole — the moves are read off the kit's lots as the desk reads them.
- **Nothing is written or drawn again for the phone.** *Copy text* is `renderFacebookKitPost(kit)` —
  the desk kit's render, at the tap, so `{closesAt}` is in the phone's zone (#490) — written through
  `writeClipboardText` (`shared/clipboard.ts`, which the desk's `CopyButton` now writes through too):
  HTML for Facebook's editor beside the plain text. A captioned post's lots each get *Copy caption of
  lot N* under their row (the collector's choice, 2026-11-21), the caption the desk kit gives that lot.
- **Photos are separate pictures, not the ZIP** (the issue's decision, confirmed by the collector on
  2026-11-21): the Facebook app takes pictures from the gallery or the share menu. Which files, in what
  order and under what names is `facebookPostPhotoFiles` (`facebook-post-publish-rules.ts`, pure) —
  the list the desk kit's lightbox and one-photo downloads were rewired to, the ZIP's names
  (`lot-NN-…`). The phone reads each photo's `full` bytes in parallel and keeps them for a second tap:
  **Share photos** is `navigator.share({ files })`, offered only where `navigator.canShare` exists,
  and says *tap again* on `NotAllowedError` — a browser opens the share menu only straight after a tap,
  and the reads may outlast it; **Save photos** clicks a download per file from blob URLs, 400 ms
  apart, so they land in lot order. Both wait while `facebookPostPhotosHeld` names lots — a captioned
  lot's photo drawing or failed (the ZIP's `lotPhotosNotReady`), or a lot's own photos being made
  again (`lotPhotosDrawing`, what holds the desk's *Publish…*, #2114) — and the page is read again
  every 3 s meanwhile (`router.refresh()`); the server page kicks the photo worker when a read finds
  photos drawing, as the desk's `lot-photos` route does.
- **The moves are the desk's.** *Published* / *Submitted for approval* is `publishOfferAction` through
  `facebookPostPublishVia` with the dialog's *Waiting for approval* tick (`canWait` = `moves.submit`,
  a `pending_posts` link ticking it, #1779); *Approved* is the same action from a pending lot, the link
  starting on `facebookPostLink`, asking the closing time through `useApprovalEndsAt` — the dialog's
  own hook, exported from `activate-offer-dialog.tsx` with `publishLinkLabel`, `publishLinkHint` and
  `closingHint`; *Rejected — back to Ready* is `setOfferStateAction(…, "ready")`, confirmed in the
  desk's words. The toast is `facebookPostPublishedMessage`, shared with the desk. While a proposal
  made from the post is open, *Published* asks first with `postProposalPublishConfirm` (#2602), the
  desk's sentence. Inline on the screen, not the desk's dialog, as the phone's other moves.

## Bids on the post's screen (#2630)

- **Bids are recorded lot by lot on the post's screen** (settled with the collector on 2026-11-21),
  since during an auction they come in on several lots of one post at once: a lot still bidding has
  *Record bid* under its row (`PhonePostLotBid`, `phone/posts/[postNo]/phone-post-lot-bid.tsx`), with
  when its bid was last recorded. **Which lots is the offer screen's rule**, `facebookBidding`, applied
  per kit lot by `phonePostLotBidding` (`phone-post-view.ts`, pure) and decided in `getPhonePost` at
  the read, as `getPhoneOffer` decides it — so a sold or withdrawn lot, a quick buy and a lot not yet
  up have no field, and a closed lot's button reads *Record winning bid*.
- **The write is the offer screen's**, `useRecordBid` (`phone/use-record-bid.ts`), now shared by
  `PhoneOfferBidding` and each row: `patchOfferAction(…, "price")`, the desk card's own (#1545), so the
  bid is the lot's price dated by `priceCheckedAt` and the desk cannot tell where it was typed. **Each
  row saves on its own** (decided in writing the issue): one hook per lot, so a bid typed in one row
  is kept while another row's is recorded and the screen re-reads.

## Closing a Facebook post (#2631)

- **The post is closed from the phone** (settled with the collector on 2026-11-21) **as the desk's post
  screen closes it**: one winner's lots ticked and sold into one sale, repeated per winner, then the
  lots left ticked and withdrawn. It does not read winners from Facebook, which the app does nowhere,
  and a lot without a bid is never withdrawn by itself (both decided in writing the issue).
- **Which lots take a tick** is `isPhoneClosingLot` (`src/lib/phone-post-close-rules.ts`, pure): a lot
  still up, `active` or `paused`. A post waiting for approval has none — withdrawing one of its lots
  takes the whole post back (#1779), the desk's *Withdraw post…* — nor one not yet up, whose early sales
  (#2560) are the desk's. A lot sold or withdrawn since it was ticked drops out (`phoneClosingTicks`).
  The ticks sit beside the rows, which keep opening the lot's screen; while any is ticked a bar pinned to
  the bottom (`PhonePostClosing`, `phone/posts/[postNo]/phone-post-closing.tsx`) offers *Sell…* and
  *Withdraw…*, and each asks inline under the lots, as the phone's other moves.
- **Selling is the desk's *Sell…* over ticked lots** (#2050): `sellPhonePostLots`
  (`src/lib/phone-post-close.ts`) plans the lines with the desk's `planOfferSale`, every set each lot
  still has at the price `facebookLotSalePrice` gives — the lot's price, so its last recorded bid
  (#1545) — and names a lot left out with the desk's reason. **A new sale** is the phone's *Sell* (#2009):
  `resolveSaleHeader` with the buyer by their Facebook profile, dated today, written with its lines in
  one transaction (`createSaleWithLines`). **The buyer's open sale** (the collector's choice, 2026-11-21)
  is the desk's `addSaleLines`, never to a sent sale; the choices are the sales list's own read narrowed
  to the contact `useFacebookBuyerLookup` found, on the post's platform (`PhonePost.platformId`, its
  group's), *Ordered*/*Paid*/*Packed* (#1950), in the lots' currency. A buyer not found yet has only a
  new sale. The prices are not edited on the phone: a winning bid is recorded first (#2630).
- **Withdrawing** is `withdrawPhonePostLots`: each ticked lot through `setOfferState`, as its own
  *Withdraw*, after the desk's confirmation — `facebookLotWithdrawMessage`, which the desk's lot `⋮`
  *Withdraw* now asks with too. A lot not up is refused by name, so a stale tick cannot take a pending
  post with it.
- **Afterwards the phone stays on the post** (`router.refresh()`), so the next winner can be handled,
  where the phone's other sales go to *Sales to do*; the toast names the lots and the sale
  (`phoneLotsSoldMessage`) and links there.

## A proposal made from a post (#2632)

- **A post not yet up is made into a proposal from its phone screen** (settled with the collector on
  2026-11-21): the buyer with first refusal is reached on the phone, so the proposal is made there too.
  `PhonePostProposal` (`phone/posts/[postNo]/phone-post-proposal.tsx`), under the post's header, is
  offered **exactly where the desk's ⋮ *Make a proposal…* is** — `phonePostCanPropose`
  (`phone-post-view.ts`, pure), the desk's own `postProposalRefusal` asked of `PhonePost`: not up, with
  lots, no open proposal made from it. An open one is the header's link instead; a closed one is still
  linked and the move comes back, as at the desk.
- **Only the contact is asked** (decided in writing the issue), picked as the phone's other contact
  fields pick one — `PurchaseContactSelect`, with no role, so every contact is suggested as in the
  desk's `ContactSelect`. A name typed without picking is resolved on the server by
  `resolvePurchaseContact`, whose `role` became optional for it: an existing contact of that name in any
  case, else a new one with no role, as the desk's *Create* makes. The sentence above the field is the
  desk dialog's, `POST_PROPOSAL_SHARES_LOTS` (`proposal-rules.ts`).
- **The write is the desk's**: `makePhonePostProposal` (`src/lib/phone-post-proposal.ts`, action
  `makePhonePostProposalAction`) asks `postProposalRefusal` first — so a refused proposal leaves no new
  contact behind — then calls `createProposalFromPost`, which asks it again in its transaction.
  Afterwards the phone opens the proposal's screen (`phoneProposalPath`), where it is shared (#2625).
  Tests: `tests/integration/phone-post-proposal.test.ts`, `tests/unit/phone-post-view.test.ts`.

## What stamp is this? (#3267)

- **A photo, read by the tile read** (ADR-0089 §13; owner 2026-12-15): `phone/identify/` — `PhoneCameraButton`, then a crop frame drawn over the photo (move + two corner handles, pointer events; `initialCrop`/`clampCrop` in `photo-identify-rules.ts`, pure), cropped on a canvas to ≤ 1600 px JPEG and posted to `POST /api/collections/<id>/phone-identify` (a route: a phone photo can pass an action's 1 MB body). `startPhotoRead` (`ai-suggestions/photo-identify.ts`) checks access (`"suggest"`), scales to `AI_TILE_EDGE`, stages the picture, stores an `ai_photo_read` with a 320 px WebP thumbnail and prunes to the latest 20; the photo worker (`photoReadWorker`, #3452) reads it with `readTile({ picture })` and deletes the staged picture; `GET …/phone-identify/<readId>` is what the screen polls every 1.5 s, `…/photo` the thumbnail. The read's id is the page's `?read=`, so a reload shows it.
- **The row**: the search row's shape plus the AI's likelihood and reason, the catalogue value (`getStampListItem`'s `mainCatalogPrice`) and open offers (`OPEN_OFFER_STATES`, through offer sets' items) — the owner's decision; nothing of it is sent. Goal chip and thumbnail are the search's (`getGoalMarks`, `loadStampThumbs`).
- **Offered only with AI on and a key** (`aiActionsAvailable`): `PHONE_ENTRIES`' `needsAi` row is filtered on the start screen, and the page says where to switch it on otherwise. Ledger purpose `phone`; no Sonnet second read.

## Worth buying? (#3816)

- **The screen** (ADR-0089 §18; approved by the owner as a drawing, 2027-01-02): `phone/worth-buying/`, the check in the address as `?check=`. Photos go up through `useUploads` and `stagePhoto`, then `startLotCheckAction` or `addLotCheckPhotosAction` with their ids. Every action of `actions/lot-checks.ts` answers with the whole check, because one correction moves other rows and every figure.
- **Its pieces are the desk's too** (`shared/lot-check-parts.tsx`, `lot-check-photo.tsx`, `use-lot-check.ts`): `thumb` draws them for a finger. The order, the numbers, the folds and the words are `ai-suggestions/lot-check-view.ts`, pure; a verdict is never worked out in a component, except what the typed price comes to, which is the same `judgePrice`.
- **Following a read**: `GET …/lot-checks/<id>?known=` every 2 s (`LOT_CHECK_POLL_MS`) while a photo is `reading`. `known` is `lotCheckProgress` of what the screen has, so nothing is judged again until a photo has moved on.
- **I am buying it** opens *Start a purchase* with `?lot=`, filled in by `boughtLot`. `startPurchaseOnPhone` calls `giveLotCheckToPurchase` (`purchase-lot-check.ts`) in its transaction: the photos **move** to the purchase, the check keeps showing them, and a lot is bought once.
- **Full app** opens the same check at the desk (#3817).

## Start a purchase (#2006)

- **What the phone writes** (decided with the collector on 2026-10-17): a real purchase through
  `startPurchaseOnPhone` (`purchases.ts`), never a loose note — stored **`arrived`** (bought at a fair
  is in hand), with **one open lot** priced at the amount paid and titled by the description, so the
  order has its figure, its spend and its ROI from the start. No copies and no cost split: closing
  the lot stays at the desk, which may re-price, split or add lots as for any purchase. A separate
  *amount* column on `Purchase` was rejected — it would have been a second notion of what an order
  cost beside its lines.
- **The stamps are noted, only the stamp** (`PurchaseNotedStamp`: stamp and position, no condition or
  quantity — the collector's choice): a reminder of what is in the parcel, which makes no copy and
  takes no part in intake. Picked through **the phone search** — the collection search route behind
  the start screen's field, rows worded by `phoneSearchHit` — so a hit says held / not held before
  paying, and what the collecting goals make of it (`phoneGoalRowMark` over `getGoalMarksAction`,
  #3129). At most `PHONE_PURCHASE_STAMP_LIMIT` (50). Read back by `listPurchaseNotedStamps`
  (`purchase-noted-stamps.ts`), labelled as the pickers label them.
- **The seller is the desk's own picker**, `PurchaseContactSelect` with `role="seller"`, drawn at the
  tap target through its `inputStyle` (as #2009's buyer): a picked seller by id, a typed name resolved
  on save by `resolvePurchaseContact` — an existing contact by name in any case, else a new seller.
- **The mark** is `Purchase.toCompleteSince` — when the phone started it, null once the collector
  says **Done at the desk** (`markPurchaseDoneAtDesk`; the label is `DONE_AT_DESK_LABEL`, named apart
  from the status's *Mark completed*, decided 2026-10-17). **Nothing else clears it** — not closing
  the lot, not marking the order completed (#2006's *Done when*). A purchase only, by CHECK
  `purchase_to_complete_kind`. The words are `PHONE_PURCHASE_MARK`, the same on the list row, the
  desk's card and the phone. Form rules in `phone-purchase-rules.ts` (pure, unit-tested).
- **Screens**: `phone/purchases/new` (the form; *Full app* is the purchase list) and
  `phone/purchases/[purchaseId]` (what was saved, read back; *Full app* is the desk's purchase
  screen). At the desk, `PurchasePhoneCard` on the purchase screen carries the mark, the noted stamps
  and *Done at the desk*; it stays after the mark only while stamps were noted.

## Photos on a purchase (#2011)

- **The purchase is a fifth `Photo` owner** (`Photo.purchaseId`, decided with the collector on
  2026-10-17): pictures of what was bought as a whole, never of single copies, which keep their own
  from intake. No role — a plain list in `sortOrder`. It goes through `PhotoOwner` in `photos.ts`
  (`addPurchasePhotos`, `removePurchasePhoto`, `listPurchasePhotos`), so ownership, the byte moves,
  serving and the storage total are the copies' own; it is added and removed one act at a time
  rather than through a dialog's change-set. `deletePurchase` reads the bytes' addresses first and
  deletes them only once the delete went through, as it does a card scan's.
- **The camera** is `PhoneCameraButton` (`phone/purchases/phone-camera-button.tsx`): a file input
  with `capture="environment"` and `accept="image/*"` — a narrower list makes some phones offer the
  file picker instead. Each picture is **staged the moment it is taken** through the collection's
  upload route (`stagePurchasePhoto`), so saving waits only for the last. On the form the upload ids
  go with the purchase (`photoUploadIds`): `startPurchaseOnPhone` checks every one is staged in the
  collection **before** writing, so a lost upload refuses the purchase rather than leaving one to be
  started twice, and attaches them after — a failure there keeps the purchase and says so
  (`warning`). On the purchase screen *Take a photo* adds to it at once (`addPurchasePhotosAction`).
  **Removing is the desk's**; a tap opens the full-size bytes, as on the stamp screen.
- **At the desk** `PurchasePhotosCard`, drawn once there is a photo (as the Expenses card, #1907); the
  header's `⋮ → Add photos` opens its file input, mounted regardless. A click enlarges one in the
  **bare** `PhotoLightbox` (`photo-viewer.tsx`), whose action is *Remove photo* — not the
  collection's lightbox, whose *Measure and mark* needs a stamp the picture does not have.

## The stamp screen (#2003)

- **`/c/[collectionSlug]/phone/stamps/[stampId]`** (`phoneStampPath`). It has **no row on the start
  screen**: a stamp is opened from a search hit (#2004) or a browsed issue (#2005), never chosen
  bare. *Full app* and *The stamp's full page* both go to the desk's stamp page.
- **The desk's reads, nothing of its own**: `getPhoneStamp` (`src/lib/phone-stamp.ts`) gathers the
  stamp as its page reads it, the copies as the Copies card (held only — `excludeGone`, disposed left
  out), market value from
  `getStampMarketEvidenceByStamp` (the Valuation dialog's) and the cross-catalogue average from
  `getStampPriceDetails` (the Catalog prices card's). The words are pure, in `phone-stamp-view.ts`,
  unit-tested.
- **One column, the desk's grids flattened**: a value is a row labelled `MNH · No cert.` (plus the
  format for a multiple), in the grid's order (`sortByValueAxes`). Market confidence is **spelled
  out** (`7 results · high confidence`), not a colour: the desk colours the amount and explains it on
  hover, and a phone has no hover.
- **The picture** is the stamp's own photos, else its copies' (#1290) with a line saying so, else
  *No picture*; a tap opens the full-size bytes — no lightbox, whose arrows and measuring are a
  desk's. It is the screen's one client module, because the photo addresses and `THUMB_OBJECT_FIT`
  live in client modules.
- Copies are listed up to `PHONE_STAMP_COPY_LIMIT` (100); past that the screen says the rest are at
  the desk.

## What the goals say (#3129)

At a dealer's table the question is *do I take it*. Beside *N held*, the phone says
where the stamp stands in the collecting goals (`collecting-goals.md`).

- **The desk's goal mark, read again — no second implementation.** `src/lib/phone-goals.ts`:
  `getPhoneGoalMarks` is `getGoalMarks(...).byStamp` (#3128) for a page of stamps, and
  `getPhoneStampGoals` (one stamp of the batched `getStampGoalSayings` in `goals/stamp-goal-sayings.ts`, which the search endpoint
  the browser extension reads uses too, #3131) is the same marks plus, for each goal with a ladder, the
  stamp's value per condition from `getGoalThresholdValues` (#3124's reader, the one behind *Set
  condition*) — a single without a certificate, base currency. Paused goals say nothing, as on the
  desk. An integration test holds the phone's marks equal to the desk's.
- **The words are pure**, unit-tested: `phoneGoalRowMark` (a row's chip, `src/lib/phone-goal-view.ts`),
  and the goals module's `stampGoalSections` (the stamp screen's entries) and `goalCertificateLines`
  (the rule before buying), in `src/lib/goals/stamp-goal-words.ts` since #3318, because the search
  endpoint words the extension's goal rows with them too. A phone has no hover, so what the desk's mark keeps in its panel is spelled out.
- **A row's chip** (`phone-goal-chip.tsx`) on a search hit and a browsed stamp: `Goal: missing`,
  `Goal: looking for better`, `Goal: no certificate`, `Goal: fine`; with several goals `2 goals: …`
  and the status furthest from fine (`worstStatus`, the desk's rule). Its colours are the desk
  mark's (`GOAL_STATUS_CHIP` in `collecting-goal-mark-rules.ts`, which the desk's `goal-mark.tsx`
  reads too). The purchase start's picker rows say the same as text.
- **The stamp screen's *Goals* section**, after *Copies*, one entry per goal: the
  status in words (*Missing* / *Held, looking for better* / *Held without the required certificate*
  / *Fine*), the copy the goal reads and its condition, the conditions that would be better (or,
  for a missing stamp, those the goal looks for — on or above the *good enough* line), and for a
  copy lacking its certificate the value and the step it reached.
- **The certificate rule before buying** — under each goal that has a ladder, one line per
  condition that has a price: `MNH, 1,400 PLN — from 1,000 PLN: Photo certificate`. The statuses
  named are those that meet the step (`statusesMeeting`: a higher step's certificate meets a lower
  one). Conditions under the lowest threshold share one line, *no certificate asked at this value*;
  a stamp with no price says the rule cannot be checked and states the ladder.
- **Singles only**: the answers are about a single of the stamp, as the goals are.
- **No goal, no change**: with no active goal covering a stamp the chip and the section are not
  drawn, and the reads cost one query.
- Nothing here edits a goal; goals are defined at the desk.

## Browse (#2005)

- **Area → year → issue → stamp, one page a level, the level in the path**: `phone/browse` (the
  top-level areas), `browse/areas/[areaId]` (its sub-areas, then the years of its **own** issues),
  `browse/areas/[areaId]/[year]` (`none` for no year, as the desk's Issues list says it) and
  `browse/issues/[issueId]`. Addresses in `src/lib/phone.ts`; the phone's back gesture walks back up.
- **A year is the issues of the area itself**, not of its sub-areas — those are browsed on their own,
  so a stamp is never reached twice by two routes. An area row's count is its whole subtree's,
  rolled up from each area's own (`phoneAreaChildren`), as the desk's area rail rolls them (#843).
- **The desk's reads**: the years are `listIssueYearFacets`, an area-year's issues are
  `listIssuesPaginated` under its area and year filters (up to `PHONE_BROWSE_ISSUE_LIMIT`), an issue's
  stamps are `listIssueMembers` — copies exactly as the issue tree shows them — and
  catalogue numbers are labelled by `makeCatalogLabeller`, as the stamp screen labels them. Reads in
  `src/lib/phone-browse.ts`; layout and words in `phone-browse-view.ts` (pure, unit-tested).
- **A stamp's marks** (`phoneStampMarks`): `N held` or *Not held* — the stamp's own copies, the desk
  badge's figure — the copies under its variants beside it, never in it (#528).
  The goals' chip follows (#3129, below).
- **Every empty level says so in a sentence**; *Full app* goes to the area tree, the Issues list under
  the same `areaId`/`year`, or the issue screen.

## The phone screens

The first step, each its own issue (ADR-0072 §5):

| Screen | Issue |
| --- | --- |
| Shell: path, manifest and icon, phone frame, links both ways, sign-in at phone width | #2002 |
| Stamp: picture, copies, market and catalogue value (wants until #3133) | #2003 |
| Search: catalogue number, name, stamp number, with held marks (*Wanted* until #3133) | #2004 |
| Browse: area → year → issue → stamp | #2005 |
| Start a purchase, completed at the desk | #2006 |
| Photos on a purchase, from the phone's camera | #2011 |
| Sales to do: paid, packed, sent | #2007 |
| Photos on a sale, from the camera or the gallery | #2198 |
| Offers: list, offer screen, pause / resume / withdraw | #2008 |
| Sell an offer: buyer and price, one set at a time | #2009 |
| Facebook group auction: record bid, close | #2010 |
| Facebook posts: list, a post's screen with all its lots | #2626 |
| Proposals: list, proposal screen, share to the buyer | #2625 |
| Proposals: convert to a sale, decline, reopen | #2627 |
| Publishing a Facebook post: copy text and captions, share or save photos, paste the link, approve | #2629 |
| A Facebook post's bids, lot by lot on the post's screen | #2630 |
| Closing a Facebook post: sell each winner's ticked lots, withdraw the rest | #2631 |
| A proposal made from a Facebook post not yet up | #2632 |
| What the collecting goals say: on search hits, browsed stamps and the stamp screen | #3129 |
| Worth buying?: a lot from photos against the goals and the price, on to a purchase | #3816 |

**Browsing is read only** except starting a purchase (#2006, above) and its photos (#2011). **Stays at the desk**: preparing,
editing and publishing offers — bar a Facebook post's publishing (#2629); intake, lots and the cost split; everything not in the table.
**Rejected for now**: recognising a stamp from a photo (2026-10-17). A new phone screen is a decision
of its own and is added to this table.
