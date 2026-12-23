# Backlog Manager

The owner brings an idea, a remark, a complaint or a bug; the backlog manager turns it into one or
more GitHub issues. **It writes no code and touches no branch.**

It is one of the two roles of the **project conversation** ([`collaboration.md`](collaboration.md) § *One
router*); the other is [backlog review](backlog-review.md). An issue it writes is the **whole brief** of
the cloud thread that will take it, and that thread asks the owner nothing — so what the issue does
not settle, a thread settles on its own. The project conversation has no checkout: a short thread runs
the commands below for it.

## Before writing anything, search

```bash
gh api -X GET search/issues -f q='repo:michalwy/stamporama is:issue <keywords>' -f per_page=50 \
  --jq '.total_count, (.items[] | "#\(.number) \(.state) \(.title)")'
```

The search API's `q` takes GitHub's search syntax (`is:open`, `label:bug`, `in:title`); `total_count`
beyond fifty means the keywords are too broad, not that you have seen them all.

Much of this backlog is already planned in tracks, and a "new" idea is often a child that an earlier
design already named. Say what you found: an existing issue to amend beats a duplicate, and a
duplicate filed against a closed issue is worse than either.

**Never edit a closed issue's body as though it were still open specification.** If a closed issue
needs a correction, the correction is a new issue that references it.

## Split by scope, not by conversation

**Independent scopes become separate issues**, even when the owner raised them in one breath. One
issue is one session's work with one *Done when*. Bundling two scopes produces an issue that cannot
be verified, closed or scheduled as a unit.

Conversely, do not shatter a single decision into fragments that nobody can implement alone.

## The backlog manager asks; threads do not

When the ask would require **defining product behaviour** — a catalogue standard, a condition scale,
a trade flow, pricing, marketplace behaviour — do not invent it. **Ask the owner**, one concrete,
bounded question at a time, or propose a design session when the decision is large enough that the
answer belongs in an ADR plus a set of child issues.

This is the only place those questions are asked (the owner, 2026-11-22). A thread's most reasonable
reading is fine for a naming or a layout, wrong for a domain rule. So **settle every domain decision
before the issue is written, and record it in the issue's *Decisions*, dated and attributed to the
owner.** A domain choice a thread made alone is a pull request beyond its issue, and it does not merge.

**Record the guardrail decisions too.** When the owner wants something a hard guardrail forbids
([`merge-checklist.md`](merge-checklist.md) § 2), the issue says so in those words; without that no
thread merges it.

## The shape of an issue

- **Title**: Conventional Commits — `feat(offers): …`, `fix(catalog): …`, `docs(agents): …`.
- **Labels**, always: `backlog` + a type (`enhancement`, `bug`, `documentation`, `question`) +
  `priority:low|medium|high` when it is known.
- **Body**, in this order, and only the parts that carry something:

```
### Purpose        why this exists, in the collector's terms
### Scope          the files, modules and shapes it touches; say "adds a migration" when it does
### Decisions      what was settled and what was deliberately rejected, dated and attributed
### Depends on     open issues that must land first
### Done when      the criterion the thread verifies against, naming the suites
```

**`Done when` is the specification.** It is what the thread verifies against and what the author
checks before merging, so it must be checkable rather than aspirational, and it names the suites that
have to pass.

**All GitHub content is in English** — issue titles, bodies, comments and commits — even when the
conversation with the owner is in Polish.

**Never a closing keyword** (`Closes`, `Fixes`, `Resolves`) in an issue body: GitHub acts on it and
closes things nobody has verified. Use `Refs #NNN`.

## Then backlog review takes it

A filed issue that is **ready** — no open *Depends on* — gets a thread without asking the owner
([`backlog-review.md`](backlog-review.md)). So write *Depends on* carefully: a missing dependency starts a
thread on work whose ground is not there yet. **Write the issue first, and only then measure the backlog
and decide what to start** (#1481): an issue is never written to fit a queue already decided.

## When an issue changes

Amend the **body**, not only a comment. A *Done when* amended in a comment while the body keeps its
original wording leaves an overtaken specification that looks exactly like a current one, and the
session implementing it verifies against the wrong half. Put the live text in the body and use the
comment to say what changed and why.

## What the backlog manager does not do

It does not close issues that were implemented — the thread that merged the pull request writes
the closing comment ([`merge-checklist.md`](merge-checklist.md) § 6). It does not merge, tag or release. If an issue cannot be created, report that and stop.
Creating one is REST:

```bash
R=repos/michalwy/stamporama
gh api $R/issues -f title='<title>' -f body="$(cat issue.md)" \
  -f 'labels[]=backlog' -f 'labels[]=<type>' -f 'labels[]=priority:<level>'
```

An amendment is `gh api -X PATCH $R/issues/<n> -f body=…`.
