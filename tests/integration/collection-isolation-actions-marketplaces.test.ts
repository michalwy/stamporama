import { actionCalls } from "./isolation/actions";
import { marketplaceActions } from "./isolation/lists/actions/marketplaces";
import { isolationSuite } from "./isolation/suite";

isolationSuite("actions marketplaces", { "server actions": () => actionCalls(marketplaceActions) });
