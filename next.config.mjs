import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_SERVER } from "next/constants.js";
import { deploymentIdOfBuild, deploymentIdToBuild } from "./src/lib/deployment-id.mjs";
import { securityHeaders } from "./src/lib/security-headers.mjs";
import { SERVER_ACTION_KEY } from "./src/lib/server-action-key.mjs";

// Next.js has no setting for it but this variable, which it reads after this file. Set whatever the
// environment says: a build with another key would refuse the pages of every other one (#3661).
process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY = SERVER_ACTION_KEY;

const distDir = process.env.NEXT_DIST_DIR ?? ".next";

// `next start` reads this file too, so the image carries it (the runner stage of the Dockerfile).
/** @type {(phase: string) => import('next').NextConfig} */
const nextConfig = (phase) => ({
  reactStrictMode: true,
  // Keep the two cloud storage SDKs (and native/node-builtin-using deps like `paginator`) out of the
  // bundle — they are server-only packages that must be `require`d at runtime, not compiled into
  // the instrumentation/Edge bundle. Without this, webpack tries to bundle them for the Edge
  // runtime and fails to resolve node builtins (`Can't resolve 'stream'`), and every recompile
  // re-bundles both whole. `resolveUrl`/uploads only ever run in the Node.js runtime.
  serverExternalPackages: ["@google-cloud/storage", "@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner"],
  // `typescript.ignoreBuildErrors` is deliberately left off (#889), so `pnpm build` fails on a type
  // error on its own, whether or not anything else ran. That costs one `tsc` pass paid twice in
  // `Static checks` — 42–61 s inside `next build` on CI, beside `pnpm typecheck` — and it is kept
  // on purpose: a person running `pnpm build` locally is asking whether their change compiles, and
  // the Dockerfile's builder stage type-checks nothing else. Turning it off saved nothing
  // measurable either: `Static checks` finishes 50–190 s under `Integration tests`, which sets a
  // required run's wall clock. Reopen it only when that ceiling has moved below this job.
  distDir,
  // A page left open across an update loads the new version at its next navigation (#3458).
  deploymentId:
    phase === PHASE_PRODUCTION_SERVER ? deploymentIdOfBuild(distDir) : deploymentIdToBuild(process.env),
  // The browser's calls to server actions go through `src/app/call-server.ts`, which tells an action
  // the server no longer knows from any other failure (#3458). Next.js has no hook for it; this is how
  // Next.js itself swaps the module, by its resolved path, so the places that import it relatively are
  // covered. `tests/unit/stale-page.test.ts` fails if a Next.js update moves it.
  webpack(config, { isServer }) {
    if (!isServer) {
      const callServer = createRequire(import.meta.url).resolve("next/dist/client/app-call-server.js");
      config.resolve.alias[`${callServer}$`] = fileURLToPath(
        new URL("./src/app/call-server.ts", import.meta.url),
      );
    }
    return config;
  },
  // Every response carries the defence-in-depth headers (#2745); `securityHeaders` in
  // `src/lib/security-headers.mjs` is the list and the reasoning. No route of this app is meant to
  // be drawn inside another site's frame — the OAuth consent screen (#2715, ADR-0084) least of all.
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders({ development: phase === PHASE_DEVELOPMENT_SERVER }) }];
  },
});

export default nextConfig;
