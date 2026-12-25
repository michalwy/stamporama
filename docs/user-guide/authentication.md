# Authentication

Stamporama uses email and password authentication. No external accounts or third-party services are required.

Whoever runs an instance can have it take its people from an outside sign-in instead, one that a larger
setup already has. If pressing *Sign in* takes you to another site, yours is one of those: read
[When you sign in somewhere else](#when-you-sign-in-somewhere-else), and skip what this page says about
accounts and passwords.

## Creating an account

**Registration is closed by default.** A new instance takes exactly one sign-up — its first account —
and after that nobody can create another one: the sign-in form shows no **Sign up** link, and
`/sign-up` says *Registration closed*. An administrator opens or closes it with the switch in the
[administrator's panel](admin.md), at once. Until that switch has been used, the instance follows
`STAMPORAMA_ALLOW_REGISTRATION` in its `.env` (read at start). Existing accounts sign in as
always.

An address listed as an administrator's (`ADMIN_EMAILS`, see the [administrator's
panel](admin.md#who-is-an-administrator)) can be used for a new account **only as the instance's
first account**. Once any account exists, signing up with such an address is refused even while
registration is open.

While registration is open:

1. Open Stamporama in your browser. If you are not signed in, you will be redirected to the sign-in page.
2. Click **Sign up** at the bottom of the sign-in form.
3. Enter your name, email address, and a password (minimum 8 characters).
4. Click **Create account**. You will be taken to your collections page immediately.

## Signing in

1. Navigate to the Stamporama URL. You will be redirected to `/sign-in` if you are not already signed in.
2. Enter your email address and password.
3. Click **Sign in**.

If your credentials are incorrect, an error message is shown and you can try again.

If your account was [deleted](admin.md#closed-collections-and-deleted-accounts), the form says so once the
password is right. Until it is removed for good, an administrator of the instance can restore it.

The small **Source code** link under the form opens the program's source; it needs no account.
Beside it, and on the registration page, stand the installation's [privacy policy and terms](share-links.md#privacy-policy-and-terms),
where it has them.

### Where signing in takes you

**Back to the screen you came from.** If being sent to the sign-in page interrupted you — on an intake sheet, an offer, an album page — signing in returns you there rather than to your collections page, so you do not have to find it again through the sidebar. This works whether you signed out yourself or the session ended for one of the reasons below.

**Otherwise, into the collection you used last.** When there is no screen to return to — you opened `/sign-in` deliberately, or you were signed out by something happening in the background rather than by a screen you were looking at — signing in opens the collection you last worked in at the desk, straight on its home screen. It is remembered for your account, so it holds on another computer too. Opening Stamporama's address while already signed in does the same.

You are taken to your **collections page** instead when no collection is remembered yet, or the one remembered has since been deleted. **All collections** at the bottom of a collection's sidebar always leads to that page, so switching takes one click. The [phone screens](phone.md) remember a collection of their own: what you open on the phone does not change where the desk starts, and the other way round.

Only a screen of Stamporama itself is ever returned to. An address on the sign-in URL pointing anywhere else is ignored — you are taken where signing in goes without one, with nothing to read and nothing to do.

## Staying signed in

**Being signed in lasts until you sign out.** There is no inactivity window and no fixed lifetime: coming back to Stamporama after a fortnight finds you exactly as signed in as coming back an hour later would, and restarting the instance — or a development server — changes nothing. Closing the browser changes nothing either. The one limit is **400 days without opening Stamporama at all** — the longest any browser keeps a sign-in — and every visit starts those 400 days again.

Three things do end a session, and all three are changes to the instance rather than to what you were doing:

- **Signing out.** Immediate and complete: nothing is reachable afterwards without signing in again.
- **Rotating `BETTER_AUTH_SECRET`, or moving the instance between `http` and `https`.** Every session is signed with that secret, so changing it ends all of them at once. This is the correct outcome, not a fault.
- **Replacing or resetting the database.** Sessions are stored rows; a new database does not have them.

**Moving the instance to a different address** ends your session too, and it is the one case Stamporama cannot explain when it happens: your browser keeps its session for the old address and simply does not offer it at the new one, so the new address sees a first-time visitor and shows a plain sign-in form.

## Why you were signed out

Whenever a session ends without your asking, the sign-in page says so in one sentence above the form — which change it was, and that signing in again is the whole of the remedy. That sentence stays until you sign in.

You will not see it after signing out yourself, nor when you simply have not signed in yet: there is nothing to explain in either case.

## Signing out

Click the **Sign out** button on the collections page, or in the sidebar of a collection. You will be redirected to the sign-in page and your session will be ended. Signing in again brings you back to the screen you signed out from.

## Accessing protected pages

All collection pages (`/c/...`) and the collections picker (`/collections`) require a valid session. Navigating to these pages without being signed in redirects you to `/sign-in` automatically, and the page you asked for is the one you land on once you have signed in.

## When you sign in somewhere else

This is for an instance whose operator connected it to an **external OpenID Connect provider**: a sign-in
that belongs to a larger setup, with one account for several applications. An instance that stands alone
has no use for it. How it is set up is in the README, *Accounts from an external provider*.

**Signing in.** Opening Stamporama takes you to the provider's own page, and back to the screen you asked
for once you have signed in there. If you are signed in there already, you may not see that page at all.
Everything about the account itself — the password, your name, your email address — is looked after there.
**Account**, beside **Sign out**, takes you to it. A new name or address reaches Stamporama the next time
you sign in.

**Who is let in.** Being signed in there is not enough: you need a collection in this Stamporama, or a link
to [create one](collections.md#when-you-sign-in-somewhere-else). Otherwise you see one of these, with a link
to your account and **Use another account**:

- **No collection here** — your account has no collection in this instance. If you expected one, you are
  probably signed in with another account.
- **Address not verified** — verify your email address in your account, then sign in again.
- **Collection not created** — you came with a link to create your first collection, and it is no good. The
  page says why: see [Creating a collection there](collections.md#when-you-sign-in-somewhere-else).
- **Account deleted** — your account in this instance was deleted. Until it is removed for good, whoever runs
  the instance can restore it.
- **Sign-in did not complete** — something went wrong on the way, or the provider could not be reached. Try
  again in a moment.

**All your collections.** Your account can have collections in more than one Stamporama. Where the operator set
it up, **All collections** in the sidebar and **Other collections** on the phone open the list in your
account, with every one of them, whichever instance it is in.

**Staying signed in** works [as everywhere](#staying-signed-in): until you sign out, or for 400 days without
a visit. While the provider is away, you notice nothing if you are signed in; signing in works again as soon
as it is back.

**Signing out** ends your session here and at the provider, and leaves you on a page that says so. If it says
that you may still be signed in elsewhere, sign out in your account too when the computer is not yours alone.

**If your address passed to somebody else**, your collection stays yours: it belongs to your account and not
to the address. Until you sign in with the address you have now, Stamporama has none for you, and
[mail](email.md) to you waits and says why.

**Assistants and the API** are connected in your account too: see
[Connecting an AI assistant](agent-api.md#when-you-sign-in-somewhere-else). The browser extension is connected
in Stamporama, as usual.
