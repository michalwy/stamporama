import { actionCalls } from "./isolation/actions";
import { sellingActions } from "./isolation/lists/actions/selling";
import { isolationSuite } from "./isolation/suite";

isolationSuite("actions selling", { "server actions": () => actionCalls(sellingActions) });
