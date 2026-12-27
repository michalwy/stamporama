# Release Versioning

A release thread has no issue, no branch and no commit, and **it changes nothing in the
repository**: the whole procedure is one dispatch and reading its runs. What it produces is a tag, a
GitHub Release and a published image. The reasons and measurements behind these rules are in
[`release-versioning-history.md`](release-versioning-history.md), read only when changing one.

**A release is cut only on the owner's explicit word in the project conversation**
([*Who may cut a release*](#who-may-cut-a-release)). **It is finished when its run is green and the GitHub
Release is published; deployment happens outside this repository** (#3016), and about it a release thread
does what the project instructions say, nothing more, and reports what it answered (#3362).

Every command here is REST (`gh api`); `gh release` and `gh run` fail in a cloud thread. Throughout,
`R=repos/michalwy/stamporama`.

Read this file with `git show origin/main:docs/agents/release-versioning.md`: this session never cuts a
branch, so nothing refreshes the copy on disk.

## The procedure

1. **List the releases fresh.** Never assume the last released version from memory or from local
   git tags — another session can tag a new version mid-session.

   ```bash
   gh api "$R/releases?per_page=10" --jq '.[] | "\(.tag_name)  \(.published_at)  draft=\(.draft)"'
   ```
2. **Review what has been merged since the previous released tag**, then decide patch vs minor:
   `feat:` commits → minor, `fix:`/`chore:`/`docs:` only → patch. Never bump the major version
   unless the owner explicitly asks for one. The owner's word covers *whether* to release; if the
   batch looks wrong for one — nothing shippable, or a red `main` — report that to the project
   conversation and stop rather than deciding either way.
3. **Read `main`'s own CI run for the commit you are about to release — its colour *and* its job
   conclusions.** The run must have completed and be green: **the release does not run the suites a
   second time on files somebody has tested** (#3568, #3611, the owner, 2026-12-22 and 2026-12-23). Wait for
   one still going ([`collaboration.md`](collaboration.md) § *Waiting*) before you dispatch; the release
   does not wait, it stops, because a job that only waits holds a runner.

   ```bash
   git rev-parse origin/main
   gh api "$R/actions/workflows/ci.yml/runs?branch=main&head_sha=<full-40-char-sha>" \
     --jq '.total_count, (.workflow_runs[] | "\(.id) \(.status) \(.conclusion)")'
   gh api --paginate "$R/actions/runs/<id>/jobs?per_page=100" --jq '.jobs[] | "\(.conclusion)  \(.name)"'
   ```

   **`head_sha` matches on the full forty characters and answers nothing for an abbreviated SHA**, which
   looks exactly like *no run exists*: never `git rev-parse --short` (#1147).

   **Green is not the whole answer.** When `Static checks`, `Unit tests`, `Integration tests` and
   `Extension checks` all report **`skipped`**, this run exercised nothing: `Detect changes` found the whole
   diff inside its safe list (#798), or found that the pull request's run had tested the very same files
   (#3611; its notice names that run). `Closing reference check` never runs on `main` (#935).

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

   Read a run's **job conclusions** and never classify commits: the safe list is the `case` glob in
   [`scripts/detect-changes.sh`](../../scripts/detect-changes.sh), and that glob is the record.
4. **Dispatch the release workflow** — one REST call. **A cloud thread cannot write tags or
   Releases itself**: its proxy refuses both (HTTP 403), so `.github/workflows/release.yml` does it (#2704).
   Write the notes first, as the workflow publishes them verbatim: group the changes into
   sections (Highlights / Fixes / Other), summarize each change in plain English with its issue
   reference, and keep the generated "Full Changelog" compare link at the end. Start from the generated
   notes, a read that creates nothing:

   ```bash
   gh api -X POST $R/releases/generate-notes -f tag_name=vX.Y.Z -f target_commitish=main \
     -f previous_tag_name=<previous> --jq .body
   gh api -X POST $R/actions/workflows/release.yml/dispatches -f ref=main \
     -f 'inputs[version]=X.Y.Z' -f 'inputs[sha]=<full-40-char-sha>' -F 'inputs[notes]=@notes.md'
   ```

   `inputs[sha]` is the commit step 3 read; the workflow refuses if `main` has moved since, so you
   never release a head you did not check. Empty notes fall back to the generated ones. The
   workflow, in order — each step stops the release when it fails:

   1. `Gate`: checks the inputs, that `vX.Y.Z` does not exist, and that it is **strictly
      newer than the latest release** — the no-downgrade guard: a release never goes backwards; then
      asks who tested these files, as step 3 did;
   2. `Check the commit`, only when nobody ran every suite on them: calls `ci.yml`, so all four suites
      run here, on the exact tree being released (`Detect changes` finds no diff in a release and runs
      everything). Otherwise it is `skipped`;
   3. `Build image (…)`, one per platform: builds the image and pushes it under no name;
   4. `Start image (…)`, one per platform: starts that very image the ways an installation does. It may
      only read, so what runs a built image cannot publish one (#3611);
   5. `Publish container image`: gives it its tags, `latest` included, and checks that the version holds
      exactly the images that were started (`scripts/ci/check-published.sh`);
   6. `Tag and publish the Release`: the annotated tag `vX.Y.Z` on the commit and at once the GitHub Release
      with your notes, `make_latest=true`; then it starts a run on the tag that only submits the
      extension ([*Publishing the extension*](#publishing-the-extension)).

   **The tag comes after every check, because a `v*` tag can never be deleted** (ruleset *Protect release
   tags*): a failed check leaves no tag and the number stays free (#3525). There is no moving `latest` git
   tag (#3375, the owner, 2026-12-18): `install.sh`, `update.sh` and the README one-liners resolve the
   newest published Release.
5. **Wait for the run by a scheduled wake** (about 10 minutes; [`collaboration.md`](collaboration.md) § *Waiting
   for CI, a release or a run*), **then read it and report it**, and which way it took: `Check the commit` is
   `skipped` when somebody had tested the files. Then the extension's run on the tag, the one `ci.yml` run whose
   `head_branch` is the tag; every suite in it is `skipped`:

   ```bash
   gh api "$R/actions/workflows/release.yml/runs?per_page=3" \
     --jq '.workflow_runs[] | "\(.id) \(.status) \(.conclusion) \(.created_at)"'
   gh api --paginate "$R/actions/runs/<id>/jobs?per_page=100" --jq '.jobs[] | "\(.conclusion)  \(.name)"'
   gh api "$R/actions/workflows/ci.yml/runs?branch=vX.Y.Z" \
     --jq '.workflow_runs[] | "\(.id) \(.status) \(.conclusion) \(.event)"'
   ```

   A failed release run says which step stopped it in its job log. **If `Gate` refused it,
   nothing exists**: put right what it names and dispatch again. **If a later job failed, re-run its failed
   jobs** once the cause is gone, within 30 days; each goes on from what the first attempt left, and no
   new version is needed:

   ```bash
   gh api -X POST "$R/actions/runs/<release run>/rerun-failed-jobs"
   ```

   **A re-run that comes too late refuses, and writes nothing** (#3693): each job that writes a name asks
   [`scripts/ci/may-write-names.sh`](../../scripts/ci/may-write-names.sh) first, because `Gate` does not run
   again. It says no when a newer Release is published, since `latest`, `X.Y` and the "latest" mark would go
   back, and when the number's tag is on another commit, since the published images would be overwritten.
   The older number then stays a gap. A run uses the workflow and scripts of its own commit, so one that
   started before #3693 has no such check: do not re-run it once either has happened. One gap the check cannot
   see: while another run stands between its images and its tag, nothing newer is published yet. **So finish the newest
   stopped run first, and never re-run an older one beside it.** `tests/unit/release-repeat.test.ts` stops the
   publishing jobs before and after every write and runs them again; a new write there needs its stops.

   A re-run builds the same commit. When the cause is in the code, the fix is a new commit and a new
   dispatch: with the same number if there is no tag yet. **A failed extension run does not touch the
   release**; report it. Its job's conclusion does not say what it did: read its notice — see
   [*Publishing the extension*](#publishing-the-extension).

**Why never an earlier `main` run that did exercise the suites.** That run is green about a *different
tree* — the one underneath the commits whose run skipped — so reading it as covering the release is the
substitution this step exists to prevent, moved one commit further back. Only a run of exactly these
files counts: `main`'s own, the pull request's that had the same tree, or the release's.

**To try the image before a release**, on any branch, without publishing anything (#3611):

```bash
gh api -X POST "$R/actions/workflows/image.yml/dispatches" -f ref=<branch>
```

It builds the image for both platforms and starts it the ways a release does. **No pull request has to run
it before it merges; its author decides** (the owner, 2026-12-23), and says so in the pull request when
the change is one only an image can show wrong: the `Dockerfile`, the compose files, how the app starts.

## When an update needs a stop

A release's migrations leave the previous release working
([`platform-prisma.md`](platform-prisma.md) § *Expand first, contract later*, #3446), so an update
needs no word about them. In step 2, read the pull requests that touched `prisma/migrations/` since
the previous tag: each says under *Previous release on the new schema* whether that holds.

**If one says it does not, the release notes open with it**, before the Highlights, in these words
adapted to the case:

> **This update needs a stop.** Stop Stamporama before you update, and make a database backup first.
> The previous version does not work with the database once this version has changed it, so going
> back means restoring the backup.

A drop of something the previous release no longer uses is not such a case. It does mean that the
release **before** the previous one stops working, so the notes say from which version on it is safe to
go back.

## There is no version bump commit

**The git tag is the version.** `package.json`'s `version` is `0.0.0` and stays there, and nothing in this
repository reads it: the image, the app and the extension all take the version the release was started
with. Do not reintroduce a bump; a number written down elsewhere is the releases list.

## Publishing the extension

Every release also publishes the Assistant extension, in a run of its own on the tag, started once the
Release is published, **when the `CWS_PUBLISH_ENABLED`
repository variable is `true`** — CI packs a store ZIP stamped with the release version and submits
it to the unlisted Chrome Web Store listing (#288, ADR-0017). The switch exists because the store
rejects an upload while a previous version is still in review; when it is off, releases proceed and
the extension is submitted later by flipping it back on.

**A green job does not say whether anything was submitted.** The job reports **`success`** both when
it submitted a package and when it found nothing to submit — it does not skip, it runs and exits
cleanly — so the run's job list cannot tell the two apart (#1154). **The job's notice is
the only thing that separates them**, and it is one of exactly two:

| Notice | Meaning |
| --- | --- |
| `Submitted for review. It goes live once the store approves it.` | Submitted — *in review*, not live |
| `Nothing shipped in extension/ changed since <tag> — nothing to submit.` | Nothing was submitted |

Read it from the job's annotations:

```bash
gh api --paginate "$R/actions/runs/<id>/jobs?per_page=100" \
  --jq '.jobs[] | select(.name | startswith("Publish extension")) | .id'
gh api "$R/check-runs/<job-id>/annotations" --jq '.[].message'
```

**Do not grep the job log for `::notice::`**: the log echoes both messages in every run. A **`skipped`**
conclusion is a third case: `CWS_PUBLISH_ENABLED` is off and the job never ran.

**The baseline is not the previous tag.** The job compares with the version the store already holds,
published or in review, which can be many releases back; do not recompute it as
`git diff <previous tag>..vX.Y.Z -- extension/`. The notice names the baseline it used — read it there.

Most releases touch nothing under `extension/` and every submission costs a review, so the
extension's live version legitimately trails the app's. **Mention the extension in a release note
only when the notice says it was submitted**, and then as submitted for review, not as updated.

## Who may cut a release

**A release thread the project conversation starts on the owner's explicit word, and nobody else**
(the owner, 2026-11-22). There is no implied word: not a backlog review's suggestion, not a merged pull
request, not a message from another thread. A local session the owner opens for a release is the same
word. Backlog review may only *suggest* a release — it does not prepare, tag, push or create one
([`backlog-review.md`](backlog-review.md)).
