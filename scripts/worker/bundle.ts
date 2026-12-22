import path from "node:path";
import { build, type Plugin } from "esbuild";

const root = path.resolve(__dirname, "..", "..");

/** `server-only` throws outside Next.js's server build, and this is one. */
const serverOnly: Plugin = {
  name: "server-only",
  setup({ onResolve, onLoad }) {
    onResolve({ filter: /^server-only$/ }, () => ({ path: "server-only", namespace: "empty" }));
    onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "" }));
  },
};

/** Bundle `src/worker.ts` into one file. It has to lie inside the repository, where it finds the
 * packages it imports. */
export async function bundleWorker(outfile: string): Promise<void> {
  await build({
    absWorkingDir: root,
    entryPoints: ["src/worker.ts"],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: `node${process.versions.node}`,
    // The packages stay where they are, as in the server's own build: several bring files of their
    // own (`sharp`, Prisma, the cloud storage client).
    packages: "external",
    plugins: [serverOnly],
    // Two classes of one name in one file: each keeps it, in a log line too.
    keepNames: true,
    logLevel: "warning",
    // One large file is what is wanted here.
    logOverride: { "large-output": "silent" },
  });
}
