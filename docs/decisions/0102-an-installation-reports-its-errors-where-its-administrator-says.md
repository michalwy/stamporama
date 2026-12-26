# ADR-0102: An Installation Reports Its Errors Where Its Administrator Says

## Status

Accepted (#3674) and implemented by it. That the app may send such reports, that they are off by default, that they
go only to an address the administrator enters and never to the authors, that a message leaves only when it is
known, and that a wrong setting leaves the app running are the owner's decisions (2026-12-25), recorded in the
issue. How it is built was chosen in it without the owner.

## Context

An error of the server stands in its log (#3653), and an error in a browser stands nowhere. Whoever runs an
installation for more people than themselves hears of either when somebody complains. Error trackers exist for this,
but their libraries collect far more than an error by default: addresses, texts of messages, clicks.

## Decisions

### 1. Off, with no default address

`STAMPORAMA_TELEMETRY=errors` with an address, a token and a word for the installation. Without all four nothing is
sent. No provider's address stands in the repository, and nothing asks whether to turn it on. A wrong setting is said
in the log and leaves the reports off: an app that would not start over them is the larger fault.

### 2. The form is PostHog's, without its library

It is one `POST` with one kind of event. The library would bring its own idea of what to collect, and each update of
it could change that. Another tracker needs something in front of it that takes this form.

### 3. A report says less than the log

`errorFacts` gives the type, the code, the message when its words are known, and places in the code. The log also has
the database's names and values of settings, and those stay there. Of a line's text only its tag goes, because the
text names things by their identifiers. Type and code are held to 60 characters of letters, digits, `_` and `-`:
anybody can set them.

### 4. The log is where errors are reported from

`logError` and what the libraries print already see every error, so no code has to remember to report. Next.js also
hands over an error of a request with its route as a pattern; that report is taken first and the printed copy of the
same error is left out.

### 5. A browser tells its own server, and only for somebody signed in

The page sends to `/api/browser-errors`, never to the provider, so the provider sees no browser. The message stays in
the browser. The address that was open is compared with a generated list of our own pages and only the pattern is
used. Pages opened from a share link, sign-in and registration carry no marker and report nothing: those people have
no account here and were told less.

An error without a place in the app's script is left out: it is a browser extension's. So is a request that got no
answer.

### 6. Limits

The same error once a minute, 60 an hour from the server and 30 from browsers for each process, 20 an hour from one
account, 5 from one open page. A report that cannot be sent within five seconds is lost, and the log says so once.
There is no queue: a report is worth less than what it would cost to keep.

## Consequences

- Places in a browser's script are those of the built file. The version and the file's name say which build it was;
  no source maps are published.
- A place that nobody can read because the message was changed after the error was made is left out.
- An error that stops the process before the settings are read, such as a wrong sign-in setting, is in the log only.
- Counting how the app is used is not part of this; ADR-0103 has it.
