# Authentication

Stamporama uses email and password authentication. No external accounts or third-party services are required.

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

The small **Source code** link under the form opens the program's source; it needs no account.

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
