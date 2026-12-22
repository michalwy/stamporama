import { actionCalls } from "./isolation/actions";
import { holdingsActions } from "./isolation/lists/actions/holdings";
import { isolationSuite } from "./isolation/suite";

isolationSuite("actions holdings", { "server actions": () => actionCalls(holdingsActions) });
