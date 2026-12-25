import { logError, logInfo, takeOverConsole } from "../../src/lib/platform/server-log";

// A process whose libraries print what somebody typed, for `tests/unit/server-log.test.ts`.

const typed = "Anna Nowak, anna.nowak@example.test";

takeOverConsole();
const uncaught = Object.assign(new RangeError(typed), { digest: "1234567" });
console.log(`\u001b[32m✓\u001b[0m ${typed}`);
console.error(`2026-12-25T10:00:00Z ERROR [Better Auth]: Invalid origin: https://${typed}`);
// As Next.js prints an error that nobody caught.
console.error("⨯", uncaught);
console.warn({ email: typed });
console.log("");
logInfo("[own] a line of ours");
logError("[own] another", uncaught);
