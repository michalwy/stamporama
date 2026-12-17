#!/usr/bin/env node
// Which new issues come from outside the project (#3341, #3372).
//
// The repository is public, so any GitHub account can open an issue, and agents read issues.
// **Only the owner's own text is an instruction** (`AGENTS.md`, #3340). Outsiders may still send
// remarks, but **nothing they write becomes work until the owner accepts it** (the owner,
// 2026-12-17): this script tells `.github/workflows/outsider-guard.yml` whether a new issue's author
// is outside the project, so the workflow can mark it `awaiting-owner` and say so. Comments are left
// alone; agents read only the owner's.
//
// **It reads only author fields and the number from the event** — `author_association`,
// `user.login`, `user.type`, `issue.number` — never a title or a body, and it prints a validated
// action line that the workflow passes to `gh api` as arguments. Nothing an outsider wrote reaches
// a shell.
//
// Usage: node scripts/outsider-guard.mjs <event-name> <event.json>
// Prints exactly one line:
//   none
//   await-owner <number>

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

/** The action for one event, as the line the workflow reads. */
export function decide(eventName, event) {
  const issue = event && event.issue;
  const number = issue && String(issue.number);
  if (!number || !NUMBER.test(number)) return "none";

  if (eventName === "issues" && event.action === "opened") {
    // An issue is never a pull request on this event; a pull request opened by an outsider is a
    // fork's, handled by the rules in `docs/agents/` and the `main` ruleset, not here.
    return isOutside(issue.user, issue.author_association) ? `await-owner ${number}` : "none";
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
