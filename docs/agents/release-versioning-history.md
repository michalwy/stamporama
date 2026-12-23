# Release Versioning — history

**Read only when needed**: when you are about to change a rule in
[`release-versioning.md`](release-versioning.md), or one of them looks wrong. The passages below stood in
that file and are kept word for word; "step 3" and "step 5" are steps of its procedure.

## Reading `main`'s run before a tag

There is always one to read: since
dc4577f, runs on `main` and on release tags are never cancelled by a later push. Before that fix,
7 of the last 40 runs had been cancelled and *every one of them was on `main`* — including the
very commit v0.129.0 was tagged from. **A tag placed on a commit whose run was cancelled is a
release nobody has checked**, and that hazard has not gone away: the release workflow looks for another
run of the same files, or runs the suites itself (below).

**`head_sha` matches on the full forty characters and answers nothing for an abbreviated SHA**, so
the first line is `git rev-parse origin/main` and never `git rev-parse --short origin/main`
(#1147). The trap is not that the short form is confusing: an empty answer is byte-identical to the
truthful *no run exists*, which this step reads as the cancelled run above and so as a reason not to tag.
The session would decline the release, be right by this procedure, and be wrong about the world.
Measured first through the GraphQL CLI on `f158a4d`, the head of `main` on 2026-09-11, with the
same result, and again through REST on `6aa0196`, the head of `main` on 2026-11-22 (#2687), both forms against
that one commit:

| command | answer |
| --- | --- |
| `gh api "…/runs?branch=main&head_sha=6aa0196" --jq .total_count` | `0` |
| `gh api "…/runs?branch=main&head_sha=6aa0196722e0d2df2b043b743a850aecf4d9363e" …` | `1`, `45011894080 completed success` |

**Do not shorten it back.** Every SHA this project writes down is short — status tables, handover
files, and the commit references in prose. Measured over `AGENTS.md` and `docs/agents/` when this was first
written: five seven-character SHAs, two of them the demonstration, and exactly one
forty-character SHA, the one in the table. So the value a release session already has in front of
it is the value that silently fails, and the command is where the correction has to live — a
warning beside a copyable command is answerable only by remembering. Step 5's
`branch=vX.Y.Z` selects by the run's `head_branch` rather than by commit and is unaffected.

**Green is not the whole answer, and since #798 it is frequently not an answer at all.** When
`Static checks`, `Unit tests`, `Integration tests` and `Extension checks` all report
**`skipped`**, this run exercised nothing: `Detect changes` found the whole diff inside its safe list,
or found that the pull request's run had tested the very same files (#3611; its notice names that
run). (`Closing reference check` does not run on a push to `main` at all — it lives in its own
workflow, `closing-refs.yml`, which pull requests alone trigger (#935) — so it is never part of
this answer either way.) That is the ordinary case here rather
than a curiosity: this project ships a great deal of process prose, so the head of `main` at
release time is often a documentation commit. **v0.136.0 was tagged from one**, on a green run in
which nothing ran, and this step was discharged by it.

**A skipped run does not stop the release.** The release then takes the pull request's green run that
ran every suite on the same Git tree, and when there is none **runs the suites itself**, before
anything exists, in the job `Check the commit`. The same goes for a run that is missing or was
cancelled. A red one, or one still going, stops the release, whatever a pull request's run said.
[`scripts/ci/main-run.sh`](../../scripts/ci/main-run.sh) decides it, from the job conclusions this step
reads and never from the run's colour, and `tests/unit/main-run.test.ts` holds it: a suite added to
`ci.yml` as a job of its own is added to `scripts/ci/ran-every-suite.sh` too.

**"The same tree" is the tree the pull request's run had checked out**, its merge with `main` at that
moment. The run leaves that tree's name as an artifact, `tested-tree-<tree>`, for 30 days
(`scripts/ci/tested-tree.sh`). Only a pull request from a branch of this repository counts, never one from
a fork. `Detect changes` asks the same question on `main`, so the two change together.

## There is no version bump commit

The `chore: bump version to X.Y.Z` commit that used to open a release has been **dropped**.
`package.json`'s `version` is `0.0.0` and stays there: an honest "this number means nothing" marker,
so that a frozen `0.129.0` cannot be mistaken for the current release.

**Nothing in this repository reads it.** This was checked exhaustively, not assumed — the list is
here so that a later reader does not reintroduce the bump as an oversight:

- `getAppVersion()` in `src/lib/version.ts` reads only `process.env.STAMPORAMA_VERSION`, falling
  back to `"dev"`.
- The Dockerfile takes that as a build arg (`ARG STAMPORAMA_VERSION=dev`), and the release workflow
  passes `${{ steps.meta.outputs.version }}` from `docker/metadata-action`'s `type=semver` — i.e. **the
  version the release was started with, which it then writes as the git tag**.
- The extension's version comes from the tag too: `pnpm assistant:zip --version "${GITHUB_REF_NAME#v}"`,
  stamped into the manifest by `extension/pack.mjs`.
- `docker-compose.prod.yml` and `scripts/install.sh` pull the image by tag (`${TAG:-latest}`).
- The package is `"private": true` and is never published.

So the bump was ceremony even before `main` was protected. Under a protected `main` it would cost a
pull request and five CI jobs per release, at several releases a day — and it is what used to make
"a release session changes nothing else" aspirational rather than true.

**The git tag is the version.** If you find yourself wanting a number written down somewhere, the
answer is the releases list, which is what step 1 already says.

## Publishing the extension: what was measured

**Do not grep the job log for `::notice::`.** The log echoes the step's script before running it, so
both messages appear in every run's log whichever one fired; the one that fired is rendered
`##[notice]…`. Measured on v0.140.0's tag run (34579424931): conclusion `success`, and the single
annotation `Nothing shipped in extension/ changed since v0.133.0 — nothing to submit.` A
**`skipped`** conclusion is a third, different case: `CWS_PUBLISH_ENABLED` is off and the job never
ran.

**The baseline is not the previous tag.** The job asks the store which version it already holds —
the newer of the published and the in-review revision — and diffs what the ZIP is built from between
that release's tag and the one being built. When every submission has gone through, that is **the
last release whose shipped `extension/` content changed**, and it can be many releases back: for
v0.140.0 it was **v0.133.0, seven releases back**. So do not recompute it as
`git diff <previous tag>..vX.Y.Z -- extension/`. On v0.140.0 that happened to agree, because both
windows were empty; it disagrees as soon as a change sits in a release whose submission failed or was
cut while publishing was paused, and on a change to the extension's README or unit tests, which the
job excludes because they never reach the ZIP. The notice names the baseline the job used — read it
there.
