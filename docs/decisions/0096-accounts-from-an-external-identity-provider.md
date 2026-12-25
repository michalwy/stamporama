# ADR-0096: Accounts from an External OpenID Connect Provider

## Status

Accepted (#3476) and implemented by the issues of the milestone *Sign-in through an external identity
provider*; the last section says which built what.

A statement marked **(the owner, 2026-12-21)** is the owner's decision. Everything else is the chosen
reading of #3476; an issue that builds it may refine it, with the reason in its pull request and this
document changed with it. Amends ADR-0052 and ADR-0084, which describe an installation that keeps its
own accounts and stay true for it.

## Context

An installation keeps its own accounts: it stores passwords, signs people in, is the authorization
server for its connected apps (ADR-0084) and issues tokens for its API and for the browser
extension. That is right for an installation that stands alone.

It does not fit one that belongs to a larger setup with a sign-in of its own, where a person has one
account for several applications. There the password, the name, the address and the list of
connected apps belong to that system, and a second copy of any of them here would be a second answer
to the same question.

Not in question: a collection has one owner, and only the owner acts on it. Every call acts on one
collection, and what a credential reaches is a hard limit (ADR-0050, ADR-0084). The sign-in library
stays Better Auth.

## Decisions

### 1. One source of accounts, chosen by configuration

- **An installation has exactly one source: *local* or *external*** (the owner, 2026-12-21). Local is
  the default and works as today. External takes people from one OpenID Connect provider. Never both.
- **The provider says who someone is, never what they may do** (the owner, 2026-12-21).
- **The app knows an issuer at an address and nothing else about it** (the owner, 2026-12-21): no
  provider's name, no call, setting or branch for a particular one.

| Setting | Meaning |
| --- | --- |
| `STAMPORAMA_IDENTITY_SOURCE` | `local` or `external`; absent or empty means `local` |
| `STAMPORAMA_OIDC_ISSUER` | the provider's issuer address; `https`, or `http` on a loopback address for tests |
| `STAMPORAMA_OIDC_CLIENT_ID`, `STAMPORAMA_OIDC_CLIENT_SECRET` | the app's credentials there |
| `STAMPORAMA_OIDC_ACCOUNT_URL` | a person's account at the provider (decision 8) |
| `STAMPORAMA_OIDC_NEW_COLLECTION_URL` | optional: where *New collection* leads (decision 6) |
| `STAMPORAMA_OIDC_COLLECTIONS_URL` | optional: where all of a person's collections are listed (decision 8) |
| `STAMPORAMA_OIDC_API_AUDIENCE` | optional: one more audience accepted on access tokens (decision 7) |

**A wrong configuration stops the process and never falls back to local**, which would open password
sign-in where there was to be none. The source is not a switch on a screen, and one function answers
which it is.

### 2. What is asked of the provider

- Discovery at `<issuer>/.well-known/openid-configuration`, the authorization code flow with PKCE, a
  client secret, the scopes `openid email profile`, a `nonce`, and ID tokens signed with an asymmetric
  key from its `jwks_uri`.
- In the ID token: `sub`, stable for the person and never given to another; `email` with
  `email_verified: true`, an address reported for one person at a time; `name`, optional.
- Two registered addresses: `<public address>/api/auth/callback/oidc` and
  `<public address>/signed-out`.
- For creating collections the grant of decision 6, and for MCP and the API the tokens of decision 7.

The app asks for nothing else and offers the provider nothing.

**How long the app keeps the provider's signing keys** (#3479), for everything they sign, ID tokens,
grants and access tokens alike:

- **Ten minutes at most.** After that they are read again before anything more is accepted, and an old
  copy is not used even when the provider does not answer. So a key it withdraws is refused everywhere
  within ten minutes.
- **A key id that is not in the copy has them read again once**, and such a reading happens no more than
  once in 30 seconds, however many tokens arrive. A key published without notice is found by the first
  token it signs, and a stranger's tokens cannot make the app ask the provider at every request.
- It follows that **a provider should publish a key at least ten minutes before it signs with it**. One
  that does so a quarter of an hour ahead is always known in time, and nobody waits for a reading.

### 3. The person's row

- A person is a `User` row with one `Account` row whose `providerId` is `oidc`, and no password.
  Collections hang on it as on any account.
- **The key is the issuer and the `sub` together**, never the email. An address can pass from one
  person to another, and a row found by it would pass with it. `Account.accountId` holds the issuer, a
  space and the `sub`, built by one function. `(providerId, accountId)` becomes unique, so two first
  arrivals at once cannot make two rows. Joining accounts by email is off.
- The address and the name follow the provider at every sign-in. Nobody edits them here.
- When a person arrives with a verified address that another person's row still holds, that row is out
  of date by definition. It gets a placeholder that cannot be an address, until its person arrives
  again. **Nothing is sent to a placeholder**: mail for such an account fails and says why.
- **An address held by a row the installation made while it kept its own accounts is not taken from it**
  (#3479), or going back to local (decision 10) would not find it as it was. The arriving person cannot
  sign in while it is held there: they are told that the sign-in did not complete, and the log says why.
- Of what the provider hands over, only the ID token is kept, as the hint for signing out there.

### 4. Who is let in

Only a person with a ground is let in, and there are two:

1. **they own a collection here**;
2. **they bring a valid grant to create one** (decision 6).

Sharing a collection is not part of this (the owner, 2026-12-21). If it ever comes, an invitation
would be a third ground.

- An address the provider does not report as verified is refused before the grounds are looked at.
- The rule runs at every sign-in and at a first arrival by access token, **before** a row or a session
  is made. **A refusal writes nothing**, and neither does a sign-in that is begun and left: what it has to
  remember travels with the browser, encrypted.
- A person who has a row and no longer owns a collection is refused like anybody else, and the row stays.
- A refused person sees a page of the app that says what happened (*no collection here*, *address not
  verified*, *sign-in did not complete*), with the link to their account at the provider and *Use
  another account*. It never sends the browser on by itself, so a refusal cannot loop.

### 5. Signing in, sessions, signing out

- Registration, the sign-in form, passwords and the registration switch are off, refused by the server
  and not only hidden.
- `/sign-in` keeps its address and its rule about where signing in lands (#1176), but passes the
  browser straight on to the provider. Every place that sends somebody to it stays as it is.
- **A session lasts 400 days and is renewed at each visit, with an external provider too** (the owner,
  2026-12-21), as ADR-0052 has it: nobody is signed out in the middle of their work.
- What follows has to be said plainly: the app asks the provider again only at the next sign-in, so a
  person who keeps coming back is never checked again. **Whoever has to be cut off sooner is cut off by
  deleting their session rows** in the installation's database. The app reads them on every request.
- Signing out ends the session here and then at the provider, when it names an address for that, and
  lands on `/signed-out`, which sends the browser nowhere by itself.
- Running sessions do not notice when the provider is away. **Once it is back, people can sign in
  without a restart.** For both, the provider is asked to describe itself when somebody signs in and not
  when the process starts (#3479): the installed library (1.7.30) asks at the start, without a time limit,
  and has every read of a session wait for the answer. A sign-in waits ten seconds at most, ends on the
  page of decision 4 when there is no answer, and the next one asks again.
- A provider that calls itself something else than `STAMPORAMA_OIDC_ISSUER` signs nobody in, and the log
  says so.

### 6. Creating a collection needs a grant

With accounts from outside, no screen here says who may add a collection, and nobody could be let in
for the first time. So the provider says it, for one collection at a time:

- A collection is created only by a person who brings **a signed grant, issued for them, valid for ten
  minutes at most and good once**. It fixes the collection's address. The app still creates the
  collection itself, with its starting data, as today.
- It is a compact JWS under a key from the provider's `jwks_uri`:

| Where | Value |
| --- | --- |
| header `typ` | `stamporama-collection-grant+jwt` |
| `iss`, `aud` | the issuer; the app's client id |
| `sub` | the person it is for |
| `iat`, `exp`, `jti` | when it was issued, when it ends, its own identifier |
| `stamporama_collection_slug` | the address: lower-case letters and digits with single hyphens between them, 63 characters at most |
| `stamporama_collection_name` | optional: the name, at most 100 characters |

- It arrives in the browser at `<public address>/collections/new?grant=…`, is taken out of the address
  into a cookie scripts cannot read, and is a ground for admission of the person it names.
- The page shows the address, fixed, and the rest of today's form. Submitting checks the grant again
  and, in one transaction, records its `jti` as spent and creates the collection.
  A name in the grant is fixed like the address (#3480).
- Refused, with nothing created: a wrong signature, issuer, audience, type or shape; one that has ended
  or lives too long; one for somebody else; one already spent; an address this person already uses
  here. Addresses stay unique per owner, as they are.
- **The person is told which of these it was** (#3480), unlike a caller of decision 7: they hold their own
  grant, and each has a different way on. While the provider's keys cannot be read, a grant is neither
  taken nor called bad: the page says it cannot be checked at the moment.
- Its cookie lasts an hour, longer than the grant, so that somebody who took too long is told so. A spent
  `jti` is kept for eleven minutes after the grant's end, longer than two clocks may differ, and removed
  when the next collection is created.
- A `jti` is at most 255 printable characters, because it is the key of a table (#3480).
- Without a grant, *New collection* leads to `STAMPORAMA_OIDC_NEW_COLLECTION_URL`, or is not shown.

### 7. Tokens for MCP and the API

In external mode the app's own authorization server answers *not found*, and no token for an agent is
made. `/api/mcp` and `/api/v1` accept access tokens issued by the provider, signed JWTs after RFC 9068,
checked without a call to it:

| Where | Requirement |
| --- | --- |
| signature | by a key from `jwks_uri`: RS256, PS256, ES256 or EdDSA |
| header `typ` | `at+jwt`; an ID token or a grant is never an access token |
| `iss` | the configured issuer |
| `aud` | the address of what is called, `<public address>/api/mcp` or `<public address>/api/v1`, or `STAMPORAMA_OIDC_API_AUDIENCE` when set, for an installation reached through another address |
| `sub` | the person, as at sign-in |
| `iat`, `exp` | both present, at most an hour apart |
| `stamporama_collections` | `"*"` for every collection of the person, later ones included, or a list of collection addresses (the name after `/c/`) |
| `stamporama_access` | `read-only` or `read-write` |
| `email`, `email_verified`, `name` | optional, used as at sign-in |

- **It is a connection like any other from there on**: what it reaches and whether it may write become
  the reach and the scope of ADR-0084 § 2, read against the collections the person owns when the call
  is made. An address in the token that names no collection of theirs adds nothing.
- **`/api/v1` learns to choose among several.** A token of the app's own names one collection, so a
  call never says which. A provider's token can reach more, and then the call names one in the header
  `Stamporama-Collection`. With one reachable collection it may be left out. This is an addition to
  the contract of ADR-0050 and changes no call made today.
- A token that lives longer than an hour is refused whatever it says about itself, because its life is
  how long an end at the provider takes to arrive here. A clock may differ by 60 seconds.
- A token that is not valid is answered `401`, with the address where the provider is named, and does
  not say which check failed.
- A first arrival by token meets the rule of decision 4: without a collection there is no row and no
  answer but `401`.

Building it (#3481) settled the rest:

- **What does not say a token is bad is not answered as one.** While the provider's keys cannot be read, a
  call is answered `503` with `Retry-After`: a client that is told `401` throws away a token that is good.
- **A token that names no collection of its person's is refused** like any other that is not valid, but for
  the feedback tools below (#3670). One that names some is good for those.
- **The name and the address in a token are followed as at sign-in, with one difference.** An address that is
  not reported as verified, or that an account of the installation's own holds, changes nothing, and the call
  goes on. Refusing is for signing in, where a person is there to read why.
- **The header takes a collection's address or its id**, and one that names a collection the token does not
  reach is refused in local mode too, where a token has one: the call was meant for another. The refusal lists
  what the token reaches, and does not tell somebody else's collection from one that does not exist.
- **These tokens open these two surfaces and nothing else.** The links to photos and attached files in an answer
  lead to the screens' routes, which take a session or the extension's token, so they open for the person and
  not for the token. That is what a connected app has in local mode (ADR-0084).
- **The metadata of both surfaces names the provider and lists no scopes**, because what can be asked for is the
  provider's to say. It gives the installation's own address as the resource; an installation reached at another
  one has it answered there.
- **An agent's token from the time the installation kept its own accounts** is refused everywhere, the
  screens' routes included, and Settings does not list it. It is not deleted (decision 10).

**The feedback tools of a token that names none of its person's collections here** (#3670; the owner,
2026-12-25: a connection given only some collections still sees all of the person's own feedback reports).
A report belongs to the account and says nothing of a collection, so which collections a connection was
given must not decide whether its person sees what they sent. This changes the answer to such a token, which
#3481 refused altogether:

- **`/api/mcp` lets it in for the five tools about the person's own reports** (`send_feedback`,
  `list_my_feedback`, `get_my_feedback`, `comment_on_my_feedback`, `reopen_my_feedback`), whether it may write
  or only read. It is offered these and no others, and is told when it connects that it reaches no collection.
- **Any other tool is answered with the same `401` as before**: one that acts in a collection,
  `list_collections`, an administrator's, also to an administrator, and one that does not exist. Nothing it is
  answered holds a collection's data, name, address or id. That the `401` tells an app to get a new
  token is accepted: the app was never offered that tool, and it is what it was told until now.
- **Nobody new is let in.** The person needs a collection here that is not closed, as for everything else
  (decision 4), and the token has to be valid in every other way. Whoever has none is refused with the answer
  of any bad token, and so is a token that names none where the installation takes no feedback.
- `/api/v1` has no feedback tools, and refuses such a token as before.

**What stays the app's own in external mode:**

- **The browser extension's token.** The extension speaks to the app's screens' own routes, for one
  collection, with a token made in Settings. It is accepted there and nowhere else: neither
  `/api/v1` nor `/api/mcp` takes a token of the app's own in external mode.
- **One-time file links** (ADR-0086). They are made by a call that was already authorised and lead to
  the installation's own address.
- **Shared pages and their photos.** They need no account in either mode and do not depend on the
  provider.

### 8. What the screens show

- An *Account* link beside *Sign out*, to `STAMPORAMA_OIDC_ACCOUNT_URL`.
- *Settings → Assistant & API* keeps the extension. In place of connected apps and tokens for agents it
  says that these are managed in the person's account, with the link.
- **Where the provider lists all of a person's collections, that list is the one shown** (#3608; the owner,
  2026-12-23: a person sees all the collections of their account wherever a list of them is shown).
  Several installations can share one provider, and then each holds only some of a person's collections.
  With `STAMPORAMA_OIDC_COLLECTIONS_URL` set, *All collections*, `/collections`, and *Other collections* and
  `/phone/collections` on the phone lead there. The rest of the app stays as it is: signing in opens
  the collection last used here, and the list only when there is none.
  - The app passes the browser on and reads nothing from there. Drawing the list itself would take a call
    of its own, a credential for it and an answer for when it fails.
  - Somebody signed out is passed on too, not asked to sign in here first: with all their collections
    elsewhere they would be refused.
  - From the phone the address carries `view=phone`, which asks for links to `/c/<address>/phone` in place of
    `/c/<address>`. A page that does not know it ignores it.
  - The app's own list is then not shown, nor the link to the administrator's panel on it: the panel is
    at `/admin`.
- Everything else is as it is.

### 9. Administration

- **Administrators stay those named in `ADMIN_EMAILS`**, in both modes. It is the installation's
  configuration, so it is not the provider saying what someone may do; whoever names an address there
  relies on the provider for whose it is. With an empty list nobody administers from inside the app.
- Being named there is not a ground for being let in.
- The administration panel stays (the owner, 2026-12-21). The registration switch is not shown in
  external mode, because it would switch nothing.

### 10. Upgrading, and changing the source

- An installation that changes nothing stays local and notices nothing (the owner, 2026-12-21). The
  migration only adds the unique key of decision 3, which every present row satisfies, and the table of
  spent grants. Should an installation hold two equal rows after all, the migration names them and stops
  with nothing changed: they can hold different passwords, so it never picks one.
- **Turning an installation with accounts into an external one is not supported by a setting alone.**
  Nothing is lost by trying: the old rows are not reachable while the source is external, and are back
  when it is local again. Carrying people over with their collections would be a decision of its own.
- **A session counts only under the source it was made under** (#3479): external mode signs its sessions
  with a secret derived from `BETTER_AUTH_SECRET` and the issuer. Otherwise a browser signed in with a
  password would stay so for as long as it keeps coming back.
- External mode requires the database's own protection: such an installation does not report ready while
  its connection is one the policies do not bind (ADR-0095; from #3475 on). In local mode that stays a
  message in the log.

### 11. The library

- Used, from the installed Better Auth: `genericOAuth` with one provider, `requireIdTokenVerification`,
  `accountSubject` for the key and `overrideUserInfo`; `user.validateUserInfo` for the rule of decision
  4; `accountLinking` and `emailAndPassword` off; `disabledPaths` for what decision 5 switches off.
- The library looks for a person by the key first and then by email, and stops with *account not
  linked* when only the email matches. The stale address of decision 3 therefore has to be freed
  before that, and the rule of decision 4 has to run before the address is touched, or a refusal would
  have written something.
- `jose` becomes a direct dependency, pinned: it checks grants and access tokens, and signs for the
  tests. It is in the tree already, through the library.
- The provider in the tests is the repository's own: discovery, keys, the two addresses of the code
  flow, signing out, and signed tokens. The repository has no suite that drives a browser, so signing in
  from end to end is an integration suite that follows the redirects through the app's own routes and
  pages (#3479).

## Consequences

- **External mode needs more than a sign-in system.** Without grants nobody can create a first
  collection, and without the tokens of decision 7 MCP and the API stay closed. An ordinary provider
  gives sign-in to people who already have a collection, and nothing more. It is for an installation
  whose surroundings take care of the rest, and the documentation says so before it names a setting.
- Every suite about signing in gains a second state. What is there keeps running in local mode,
  unchanged.
- An external installation holds one more secret, the client secret.
- A name or an address here can be out of date until its person signs in again, which with sessions of
  400 days can take long. Reminders go to the address the app knows.

## Alternatives considered

- **Both sources in one installation**, as *Sign in with …* beside a password: two places would know
  how somebody signs in, and joining them means matching by email.
- **A shorter session in external mode**, so that everybody passes the provider once a day. It would
  bound how long a removed person keeps access, and would interrupt everybody's work for it. The owner
  chose the present length.
- **Asking the provider on every call** whether a token still stands: an end there would count at once,
  for a call per request, or a store of answers with a life of its own.
- **An administrator named by a claim**: that is the provider saying what someone may do.
- **Moving the extension to the provider's tokens.** It works on other sites' pages, for one
  collection, and has no way to sign in anywhere by itself.
- **`@better-auth/sso`**, which keeps providers in the database and adds SAML: one issuer from the
  configuration needs neither.

## Who builds what

| Part | Issue |
| --- | --- |
| the unique key and the table of spent grants | #3478 |
| decisions 1 to 5 and 8 to 11 | #3479 |
| decision 6, and the grant as a ground | #3480 |
| decision 7, and what decision 8 says about Settings | #3481 |
| the list of all of a person's collections, decision 8 | #3608 |
| the feedback tools of a token that names no collection here, decision 7 | #3670 |
