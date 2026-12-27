import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// Whoever comes with a secret (#3473): the extension's tokens and registration codes, apps connected by
// signing in, one-time links, and people who sign in at an external provider. And what the assistant's API
// says of itself.
runsAsTheRestrictedRole("connected apps", [
  "agent-api-attention.test.ts",
  "agent-api-buyer-choice-link.test.ts",
  "agent-api-auth.test.ts",
  "agent-api-issue-formats.test.ts",
  "agent-api-job-timing.test.ts",
  "agent-api-mcp-figures.test.ts",
  "agent-api-mcp.test.ts",
  "agent-api-rate-limit.test.ts",
  "agent-api-use-events.test.ts",
  "agent-api-view-pictures.test.ts",
  "agent-api-vocabulary.test.ts",
  "api-tokens.test.ts",
  "assistant-registration.test.ts",
  "credential-endpoint-rate-limits.test.ts",
  "external-access-tokens.test.ts",
  "external-collection-grant.test.ts",
  "external-collections-list.test.ts",
  "external-sign-in-off.test.ts",
  "external-sign-in-unusual-provider.test.ts",
  "external-sign-in.test.ts",
  "oauth-connector.test.ts",
  "rate-limit.test.ts",
]);
