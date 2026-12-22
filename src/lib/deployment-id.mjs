// Which build a page came from (#3458, ADR-0094 decision 14). Next.js puts the identifier in every
// page and every answer, and a page that is answered by another build loads that build's page at its
// next navigation instead of mixing the two. Plain `.mjs` for the reason `security-headers.mjs` is.

import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * The identifier of a build being made: the version and the moment it is stamped with, in the
 * characters Next.js takes (letters, digits, `-` and `_`).
 *
 * **An unstamped build has none.** Two of them would share `dev`, and a shared identifier says "the
 * same build"; without one Next.js compares its own random build id, which is right for them.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {string | undefined}
 */
export function deploymentIdToBuild(env) {
  const version = env.STAMPORAMA_VERSION?.trim();
  if (!version || version === "dev") return undefined;
  return [version, env.STAMPORAMA_BUILD_DATE?.trim()]
    .filter(Boolean)
    .join("_")
    .replace(/[^a-zA-Z0-9_-]/g, "-");
}

/**
 * The identifier the build in `distDir` was made with, for `next start`. Read from the build rather
 * than worked out again: the version is an environment variable, and one that differs when the server
 * starts would have every page disagree with the server that sent it.
 *
 * @param {string} distDir
 * @returns {string | undefined}
 */
export function deploymentIdOfBuild(distDir) {
  try {
    const manifest = readFileSync(path.join(distDir, "required-server-files.json"), "utf8");
    return JSON.parse(manifest).config.deploymentId || undefined;
  } catch {
    return undefined;
  }
}
