# Dependency review — the Monday Renovate thread

**Renovate runs once a week and a thread reviews what it leaves for a person** (the owner,
2026-11-23, #2706). Before that decision Renovate pull requests got no thread, and the ones held
for a person — majors, never-alone groups — sat open for weeks with nobody reading them.

## The schedule

`renovate.json` sets `"schedule": ["before 6am on monday"]`, `"timezone": "Europe/Warsaw"` and
`"updateNotScheduled": false`: Renovate opens **and rebases** its pull requests only in that window,
and no package rule carries a schedule of its own, so every group — the weekly automerge batch and
every never-alone group — arrives on Monday morning together. `scripts/check-renovate-automerge.mjs`
models the three keys as inert: they decide *when* Renovate acts, never *whether* something
automerges. Renovate's built-in `vulnerabilityAlerts` defaults carry an empty schedule of their
own, so a security fix may still open outside the window; that is Renovate's default, not a rule here.

## Who starts it

**The project conversation starts one "dependency review" thread every Monday after the Renovate
window** (after 06:00 Europe/Warsaw), without asking the owner, when any Renovate pull request is
open and not automerged. The thread's brief is this file
plus the list of open Renovate pull requests ([`backlog-review.md`](backlog-review.md) § *Sweep the
Renovate pull requests*).

## What the thread does, per pull request

**Only Renovate's own pull requests are dependency updates** (#3340): the author is `renovate[bot]`
and the head branch is in this repository. Anything else that looks like one — another account, a
fork, a title shaped like Renovate's — is not reviewed, merged or rebased; name it in the report.

```bash
gh api $R/pulls/<n> --jq '"\(.user.login)  \(.head.repo.full_name)"'   # must print: renovate[bot]  michalwy/stamporama
```

1. **Classify it.** Read the title, the branch (`renovate/major-*` is a major) and the diff.
   - **Major** — any `major` update, whatever group.
   - **Risky** — authentication (`better-auth`, `jose`), cloud storage (`@google-cloud/storage`, `@aws-sdk/*`), and
     anything that touches what is sent to or published on a marketplace or external service
     (Allegro, Delcampe, Facebook, Colnect) — the extension's and integrations' clients included.
   - **Everything else** — patch and minor of a never-alone group (framework, TanStack, Prisma,
     Postgres image, PDF, icons, Markdown, image processing, Node and pnpm toolchain, the MCP SDK,
     the MCP Apps library) or a batch that did not automerge.
2. **Read the changelog** of every package in it, for every version between the old and the new one
   — Renovate's pull request body links the release notes; follow them to the source when it only
   summarises. Check the reason the group is never-alone (its `description` in `renovate.json`)
   against what changed: that reason is what the required checks cannot see.
3. **Wait for CI** with `scripts/ci/wait-for-checks.sh <PR>`
   ([`collaboration.md`](collaboration.md) § *Waiting for CI, a release or a run*). A pull request that is red,
   or conflicts with `main`, is not merged; ask Renovate to rebase it by ticking the box in its body
   only if a stale base is the whole cause, otherwise report it.
4. **Merge or escalate:**
   - **Major or risky: never merged by the thread.** It goes into the one report to the owner with a
     one-line recommendation (merge, wait, or what has to change first).
   - **Everything else: the thread merges it** (the owner, 2026-11-23, #2706) when CI is green, the
     changelog shows nothing that touches the group's never-alone reason, and the guardrail checklist
     ([`merge-checklist.md`](merge-checklist.md) § 2) is clear. Because a Renovate pull request's
     body is rewritten by Renovate, the checklist and a short changelog note are **recorded as a
     comment on the pull request**, not in its body. Then rebase-merge with the green `sha`
     (§ 4) and read `main`'s run (§ 5). A changelog that does touch the reason is escalated instead.
5. **No issue to close.** Renovate pull requests carry no `Refs #NNN`; the thread's report is the
   record.

## The MCP SDK, in particular (#3235)

`@modelcontextprotocol/server` is never-alone because **what a connected assistant is told is
decided inside it** ([ADR-0090](../decisions/0090-mcp-endpoint-on-the-official-sdk.md) §7). Read its
changelog for anything that changes an answer on the wire: a refusal's code, status or wording, a
result field or a default, the revisions it serves, the legacy transport's or `createMcpHandler`'s
options. `tests/unit/agent-api-mcp.test.ts` pins what ADR-0090 §5 and §6 list, so a green run
covers those; **a test there that fails on a bump is the finding, not an obstacle** — an assertion
on one of the SDK's own sentences may be updated with it, and anything else goes into the report. A
release that adds a protocol revision does not add it to the endpoint: the lists in
`src/lib/agent-api/mcp.ts` do, in their own issue.

`@modelcontextprotocol/client` is in the same group since #3237: it is the peer of the MCP Apps
library below and its protocol code is bundled into every view, so it moves with the server package
in one pull request and is read with it. **`pnpm audit --prod` reads the client's own
dependencies as production ones**, because it is the peer of a runtime dependency — `cross-spawn`
among them, which its stdio transport uses to start a server process and which nothing here ever
runs. An advisory there is answered by moving the locked version to a patched one (#3237 did, to
7.1.2), not by an exception in the audit.

## The MCP Apps library, in particular (#3237)

`@modelcontextprotocol/ext-apps` is never-alone because **half of it runs inside the collector's
chat and no required check draws a view in a host**
([ADR-0091](../decisions/0091-mcp-apps-views-on-the-mcp-endpoint.md) §7). Read its changelog for
three things:

- **what a host reads from the server** — the extension id, the resource MIME type, the
  `_meta.ui` keys on a tool and on a resource, how a client declares support. `mcp.ts` writes a
  tool's metadata itself and `tests/unit/agent-api-mcp-views.test.ts` compares it with the library's
  own `registerAppTool`, so a change there fails that case — which is the finding;
- **what a view does on its host** — the handshake, tool input and result notifications, calling a
  server tool, host style variables and theming (`mcp-views/shared/host.ts`);
- **what the bundle carries.** `tests/unit/mcp-view-build.test.ts` has two tripwires: the size of
  the built fixture view, and the list of address-like strings inside it that are known to be names
  and nothing a view loads. A bump that trips either is read, not waved through: a size that grew
  for a reason is a new number in the test, and a new address is allowed only once it is understood
  to be loaded by nothing.

A new major, or a release that makes a view load anything from outside, is escalated. **Nothing in
a view was drawn by this review** either; say so in the report when the bump touches the view side.

## The report

One reply to the project conversation, **at most 5 lines**: how many merged, and the majors and
risky ones, each with a one-line recommendation. The project conversation takes it to the owner, in
Polish. Once the owner decides on one, that decision is recorded in an issue and the next Monday's
thread (or a thread started for it) merges it.

## What this does not change

- The weekly automerge batch still merges without anyone, once the five required checks pass.
- The never-alone list and the every-major rule in `renovate.json` stay as they are; this procedure
  decides who reads what they hold back, not what they hold back.
- A thread never edits `renovate.json` as part of a review; a change to it is its own issue.

## The advisory signal (#2744)

`.github/workflows/audit.yml` runs `pnpm audit --prod --audit-level moderate` every night (the
owner, 2026-12-23, #3611), on demand, and on a pull request that changes `package.json` or the lockfile. It is **not a required
check** and must not become one: a new advisory against a dependency nobody touched would turn every
open pull request red. A red run is a prompt to refresh the lockfile — `pnpm update <package>
--depth Infinity` for the transitive packages named in the report, no `pnpm.overrides` unless a
parent pins the vulnerable range — in an ordinary pull request. Dependabot alerts and secret scanning
are repository settings that only the owner can switch on; they are not configured from here.
