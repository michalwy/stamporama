import { actionCalls } from "./isolation/actions";
import { buyingActions } from "./isolation/lists/actions/buying";
import { isolationSuite } from "./isolation/suite";

isolationSuite("actions buying", { "server actions": () => actionCalls(buyingActions) });
