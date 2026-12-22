import { sellingOperations } from "./isolation/lists/operations/selling";
import { pathCalls, toolCalls } from "./isolation/operations";
import { isolationSuite } from "./isolation/suite";

isolationSuite("operations selling", {
  "tools of /api/mcp": async () => toolCalls(sellingOperations),
  "operations of /api/v1": () => pathCalls(sellingOperations),
});
