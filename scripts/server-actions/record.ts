import { writeFileSync } from "node:fs";
import { formatRecord, readActionInputs, readRecord, RECORD, actionModules, whatOlderPagesCannotFollow } from "./inputs";

// `pnpm actions:record`: writes what the browser sends to each server action into `inputs.json`
// (#3661). It refuses a change that a page of the version before cannot follow, unless the action is
// named: `pnpm actions:record --knowingly <action>`.

const flag = process.argv.indexOf("--knowingly");
const knowingly = new Set(flag === -1 ? [] : process.argv.slice(flag + 1));

const now = readActionInputs(actionModules().modules);
const refused = whatOlderPagesCannotFollow(readRecord(), now).filter(
  (line) => !knowingly.has(line.slice(line.indexOf("#") + 1, line.indexOf(": "))),
);
if (refused.length > 0) {
  console.error(
    [
      "A page opened before the update still sends what it sent before, and these actions would misread it:",
      ...refused.map((line) => `  ${line}`),
      "Make the new part optional and say in the code what a page without it means, or give the action a new",
      "name: an old page is then told that Stamporama was updated. If no release has the action yet, or it",
      "answers the old input with a refusal: pnpm actions:record --knowingly <action>",
    ].join("\n"),
  );
  process.exit(1);
}
writeFileSync(RECORD, formatRecord(now));
console.log(`Recorded the inputs of ${Object.keys(now).length} server actions.`);
