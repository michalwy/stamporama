import { actionCalls } from "./isolation/actions";
import { catalogActions } from "./isolation/lists/actions/catalog";
import { isolationSuite } from "./isolation/suite";

isolationSuite("actions catalog", { "server actions": () => actionCalls(catalogActions) });
