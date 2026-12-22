import path from "node:path";
import { build, type Plugin } from "esbuild";

const root = path.resolve(__dirname, "..", "..");

/**
 * What only Next.js has. `server-only` throws outside its server build, and this is one. `headers()`
 * throws where there is no request, and the worker serves none, so it does without Next.js (#3564).
 */
const WITHOUT_NEXT: Readonly<Record<string, string>> = {
  "server-only": "",
  "next/headers": 'export async function headers() { throw new Error("The worker serves no request."); }',
};

const withoutNext: Plugin = {
  name: "without-next",
  setup({ onResolve, onLoad }) {
    onResolve({ filter: /^(server-only|next\/headers)$/ }, ({ path }) => ({ path, namespace: "without-next" }));
    onLoad({ filter: /.*/, namespace: "without-next" }, ({ path }) => ({ contents: WITHOUT_NEXT[path] }));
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
    plugins: [withoutNext],
    // Two classes of one name in one file: each keeps it, in a log line too.
    keepNames: true,
    logLevel: "warning",
    // One large file is what is wanted here.
    logOverride: { "large-output": "silent" },
  });
}
