import { catalogOperations, importRows } from "./isolation/lists/operations/catalog";
import { importCalls, pathCalls, toolCalls } from "./isolation/operations";
import { isolationSuite } from "./isolation/suite";

isolationSuite("operations catalog", {
  "tools of /api/mcp": async () => toolCalls(catalogOperations),
  "operations of /api/v1": () => pathCalls(catalogOperations),
  imports: async () => importCalls(importRows),
});
