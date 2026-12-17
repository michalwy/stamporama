#!/usr/bin/env node
// Who may write in this repository's issues and comments (#3341).
//
// The repository is public, so any GitHub account can open an issue or comment on one, and agents
// read both. **Only the owner's own text is an instruction** (`AGENTS.md`, #3340); this script is
// the repository's half of that rule: it tells `.github/workflows/outsider-guard.yml` whether the
// event's author is outside the project, so the workflow can close the issue or hide the comment.
//
// **It reads only author fields and ids from the event** — `author_association`, `user.login`, the
// issue's number and the comment's node id — never a title or a body, and it prints a validated
// action line that the workflow passes to `gh api` as arguments. Nothing an outsider wrote reaches
// a shell.
//
// Usage: node scripts/outsider-guard.mjs <event-name> <event.json>
// Prints exactly one line:
//   none
//   close-issue <number>
//   hide-comment <number> <comment-node-id>

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Associations GitHub gives the people who can write here: the owner and invited collaborators. */
export const INSIDE_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"];

/** The repository's own automation, which carries no association of its own. */
export const INSIDE_BOTS = ["renovate[bot]", "github-actions[bot]", "dependabot[bot]"];

/** Is this author outside the project? Anything not positively known as inside is outside. */
export function isOutside(user, association) {
  if (typeof association === "string" && INSIDE_ASSOCIATIONS.includes(association)) return false;
  const login = user && typeof user.login === "string" ? user.login : "";
  if (user && user.type === "Bot" && INSIDE_BOTS.includes(login)) return false;
  return true;
}

const NUMBER = /^[1-9][0-9]{0,9}$/;
const NODE_ID = /^[A-Za-z0-9_=-]{1,100}$/;

/** The action for one event, as the line the workflow reads. */
export function decide(eventName, event) {
  const issue = event && event.issue;
  const number = issue && String(issue.number);
  if (!number || !NUMBER.test(number)) return "none";

  if (eventName === "issues" && event.action === "opened") {
    // An issue is never a pull request on this event; a pull request opened by an outsider is a
    // fork's, handled by the rules in `docs/agents/` and the `main` ruleset, not here.
    return isOutside(issue.user, issue.author_association) ? `close-issue ${number}` : "none";
  }
  if (eventName === "issue_comment" && event.action === "created") {
    const comment = event.comment;
    if (!comment || !isOutside(comment.user, comment.author_association)) return "none";
    const nodeId = String(comment.node_id ?? "");
    return NODE_ID.test(nodeId) ? `hide-comment ${number} ${nodeId}` : "none";
  }
  return "none";
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [eventName, eventPath] = process.argv.slice(2);
  if (!eventName || !eventPath) {
    console.error("usage: outsider-guard.mjs <event-name> <event.json>");
    process.exit(2);
  }
  console.log(decide(eventName, JSON.parse(readFileSync(eventPath, "utf8"))));
}
