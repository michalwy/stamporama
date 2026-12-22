import { holdingOperations } from "./isolation/lists/operations/holdings";
import { pathCalls, toolCalls } from "./isolation/operations";
import { isolationSuite } from "./isolation/suite";

isolationSuite("operations holdings", {
  "tools of /api/mcp": async () => toolCalls(holdingOperations),
  "operations of /api/v1": () => pathCalls(holdingOperations),
});
