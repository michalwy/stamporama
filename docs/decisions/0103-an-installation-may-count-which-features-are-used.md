# ADR-0103: An Installation May Count Which Features Are Used

## Status

Accepted (#3685) and implemented by it. That the app may send counts of use, that they are off by default, go only to
an address the administrator enters and never to the authors, and that every collection has a switch which starts on,
are the owner's decisions (2026-12-25), recorded in the issue. How it is built was chosen in it without the owner.

## Context

Whoever runs an installation for more people than themselves cannot tell which features anybody uses. The usual tools
for this watch people: pages opened, clicks, recordings, a cookie. What is wanted here is a count of work done.

## Decisions

### 1. A third mode of the setting there is

`STAMPORAMA_TELEMETRY=all` reports errors as ADR-0102 has it and counts use as well, at the same address, and needs
`STAMPORAMA_TELEMETRY_KEY`. There is no counting without the reports of errors. With the key missing or short neither
is sent: half of what was asked for would look like all of it.

### 2. The server counts, once the work is kept

`countUse` stands beside the return of a server action, and one table does it for the agent operations. A browser
sends nothing and keeps nothing for it. Work that was refused is not counted, and neither is what a background job
does by itself.

### 3. An event is made of words of our own

`use-events.ts` lists the events and, for each, the words that may stand beside it. A number is told as a range. What
is not on a list cannot be sent: `used` drops it, whatever the caller gives. Beside them stand the installation's
word, the version, the part of the app, and whether it was the app, MCP or the API.

### 4. It belongs to a collection, under a code, and to nobody

The code is an HMAC of the collection's identifier with the installation's key. It is the same for each event, so that
"how many collections use this" has an answer, and nobody without the key can make it from an identifier. Which
person did it is not said, and the provider is told to make no profile. This is a pseudonym and not anonymity: whoever
holds the key and the database can find the collection.

### 5. The switch is read for each event

It holds from the next event in every process, at the price of one read by primary key where the installation counts.

### 6. Every feature is on the list, or says why not

`tests/unit/use-events.test.ts` and `tests/integration/agent-api-use-events.test.ts` go through the server actions, the
addresses that take something and the agent operations that write. One without an event has to stand in
`tests/fixtures/uncounted-use.json` under a reason. Two of the reasons are limits and not matters of taste: what the
**browser extension** does is not counted, because its policy says that it sends no statistics, and neither is what
**somebody with a link** does, because they are not the one who may switch it off.

### 7. Limits

A thousand events an hour for each process, one request each, five seconds, no queue. What cannot be sent is lost and
the log says so once.

## Consequences

- A count is a little low: what is lost is not made up for, and a restart forgets what was on its way.
- Changing the key gives every collection a new code, and what was counted before stands apart.
- The switch does not reach what was sent already. How long that is kept is up to whoever takes it.
