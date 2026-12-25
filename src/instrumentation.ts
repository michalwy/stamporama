// Next.js server boot hook. The actual work lives in `instrumentation-node.ts` and is loaded
// only in the Node.js runtime. The positive `=== "nodejs"` guard around the dynamic import lets
// the bundler dead-code-eliminate it when compiling this entry for the Edge runtime, so no
// server-only module (Prisma, fs, the GCS SDK which needs node's `stream`) is ever bundled for
// Edge. See `instrumentation-node.ts` for why the previous `!== "nodejs"` early-return didn't.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    // First, and before anything that would import the rest of the app (#3479, ADR-0096): a wrong
    // setting about where accounts come from stops the process with the setting's name, and never
    // falls back to the accounts the app keeps itself.
    const { IdentitySourceError, externalProvider } = await import("./lib/auth-source");
    try {
      const provider = externalProvider();
      if (provider) console.log(`[auth] people sign in through the external provider ${provider.issuer}`);
    } catch (error) {
      if (!(error instanceof IdentitySourceError)) throw error;
      console.error(`[auth] Stamporama cannot start: ${error.message}`);
      process.exit(1);
    }
    // The same for an address of the privacy policy or the terms that no page could link to (#3654).
    const { policyLinksProblem } = await import("./lib/policy-links");
    const policyProblem = policyLinksProblem();
    if (policyProblem) {
      console.error(`[policy] Stamporama cannot start: ${policyProblem}`);
      process.exit(1);
    }
    const { start } = await import("./instrumentation-node");
    await start();
  }
}
