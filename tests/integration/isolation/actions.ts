// Running a list of server actions (#3461).
import path from "node:path";
import type { Call } from "./harness";
import type { ActionList } from "./lists/types";

/** An action refuses by throwing, or with one of the shapes the actions answer a refusal in. */
export function actionSucceeded(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return value !== false;
  const answer = value as Record<string, unknown>;
  return answer.status !== "error" && answer.ok !== false && !answer.error;
}

/** The calls of every file in a list of actions. */
export async function actionCalls(lists: readonly ActionList[]): Promise<Call[]> {
  const calls: Call[] = [];
  for (const { file, entries } of lists) {
    const actions = (await import(path.join(process.cwd(), "src", "app", "actions", file))) as Record<string, unknown>;
    for (const [name, entry] of Object.entries(entries)) {
      const { args, ...notes } = typeof entry === "function" ? { args: entry } : entry;
      const action = actions[name];
      if (typeof action !== "function") throw new Error(`${file}.ts has no action ${name}`);
      calls.push({ name, ...notes, succeeded: actionSucceeded, make: async (ask) => action(...args(ask)) });
    }
  }
  return calls;
}
