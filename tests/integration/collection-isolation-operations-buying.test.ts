import { buyingOperations } from "./isolation/lists/operations/buying";
import { pathCalls, toolCalls } from "./isolation/operations";
import { isolationSuite } from "./isolation/suite";

isolationSuite("operations buying", {
  "tools of /api/mcp": async () => toolCalls(buyingOperations),
  "operations of /api/v1": () => pathCalls(buyingOperations),
});
