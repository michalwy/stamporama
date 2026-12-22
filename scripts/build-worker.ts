// Builds the worker (#3459, ADR-0094 decision 5): `src/worker.ts` and the part of `src/` it needs, in one
// file that `node` runs as it is, as the image does: `node build/worker.mjs`.
//
// A build of its own because Next.js builds only what it serves. It runs after `pnpm build`, so the
// image and `Static checks` both have it.

import path from "node:path";
import { bundleWorker } from "./worker/bundle";

const outfile = path.join(__dirname, "..", "build", "worker.mjs");

bundleWorker(outfile).then(
  () => console.log("==> Built the worker: build/worker.mjs"),
  () => process.exit(1) // esbuild has said why
);
