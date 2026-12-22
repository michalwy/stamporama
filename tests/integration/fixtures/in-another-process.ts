import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import type { AnotherProcessTask } from "./another-process";

/** Have another process of the app do one thing (`another-process.ts`), and answer once it is gone. */
export async function inAnotherProcess<T>(task: AnotherProcessTask): Promise<T> {
  // The loader this process runs under comes along with `process.execArgv`, the secret key and the
  // database with the environment.
  const child = fork(path.join(__dirname, "another-process.ts"), [JSON.stringify(task)], {
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  let said: { answer: T } | undefined;
  child.on("message", (message) => (said = message as { answer: T }));
  const [code] = await once(child, "exit");
  assert.equal(code, 0, `the other process failed at ${task.do}`);
  assert.ok(said);
  return said.answer;
}
