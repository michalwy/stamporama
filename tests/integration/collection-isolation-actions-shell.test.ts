import { actionCalls } from "./isolation/actions";
import { shellActions } from "./isolation/lists/actions/shell";
import { isolationSuite } from "./isolation/suite";

isolationSuite("actions shell", { "server actions": () => actionCalls(shellActions) });
