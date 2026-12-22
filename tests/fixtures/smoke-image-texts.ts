import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * What `scripts/ci/smoke-image.sh` waits for in the logs of a built image. It runs only in a release, so a
 * text changed on either side would first show there (#3574). The suites that make a process say these
 * things ask for them by the script's own words.
 */
export function smokeImageTexts(): (name: string) => string {
  const script = readFileSync(path.join(process.cwd(), "scripts", "ci", "smoke-image.sh"), "utf8");
  const said = new Map([...script.matchAll(/^says_(\w+)='(.*)'$/gm)].map(([, name, text]) => [name, text.replaceAll(`'\\''`, "'")]));
  return (name) => {
    const text = said.get(name);
    if (!text) throw new Error(`scripts/ci/smoke-image.sh has no says_${name}='…' line`);
    if (script.split(`$says_${name}"`).length < 2) throw new Error(`scripts/ci/smoke-image.sh does not use says_${name}`);
    return text;
  };
}
