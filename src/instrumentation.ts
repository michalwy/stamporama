import type { Instrumentation } from "next";
import { reportError, routePattern } from "./lib/platform/error-reporter";

// Next.js server boot hook. The actual work lives in `instrumentation-node.ts` and is loaded
// only in the Node.js runtime. The positive `=== "nodejs"` guard around the dynamic import lets
// the bundler dead-code-eliminate it when compiling this entry for the Edge runtime, so no
// server-only module (Prisma, fs, the GCS SDK which needs node's `stream`) is ever bundled for
// Edge. See `instrumentation-node.ts` for why the previous `!== "nodejs"` early-return didn't.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // Before anything that could fail: from here on Next.js prints an uncaught error through it (#3653).
    const { logError, logInfo, takeOverConsole } = await import("./lib/platform/server-log");
    takeOverConsole();
    // Then, before anything that would import the rest of the app (#3479, ADR-0096): a wrong
    // setting about where accounts come from stops the process with the setting's name, and never
    // falls back to the accounts the app keeps itself.
    const { IdentitySourceError, externalProvider } = await import("./lib/auth-source");
    try {
      const provider = externalProvider();
      if (provider) logInfo(`[auth] people sign in through the external provider ${provider.issuer}`);
    } catch (error) {
      if (!(error instanceof IdentitySourceError)) throw error;
      logError("[auth] Stamporama cannot start", error);
      process.exit(1);
    }
    // The same for an address of the privacy policy or the terms that no page could link to (#3654).
    const { policyLinksProblem } = await import("./lib/policy-links");
    const policyProblem = policyLinksProblem();
    if (policyProblem) {
      logError(`[policy] Stamporama cannot start: ${policyProblem}`);
      process.exit(1);
    }
    // Only where the installation asks for it, and a wrong setting stops nothing (#3674).
    const { startTelemetry } = await import("./lib/platform/telemetry");
    startTelemetry("app");
    // Nor does this one stop anything (#3695). Before the background work, whose start may wait for the storage.
    const { metricsPort } = await import("./lib/platform/process-settings");
    if (metricsPort() !== null) {
      const { startMcpMetrics } = await import("./lib/agent-api/mcp-metrics");
      await startMcpMetrics();
    }
    const { start } = await import("./instrumentation-node");
    await start();
  }
}

/** Next.js calls this with every error of a request that nobody caught. It prints the error as well. */
export const onRequestError: Instrumentation.onRequestError = (error, _request, { routePath, routeType }) => {
  reportError(error, { during: routeType, route: routePattern(routePath) });
};
