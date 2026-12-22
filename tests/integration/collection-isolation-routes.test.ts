import { collectionRoutes } from "./isolation/lists/routes/collections";
import { routeCalls } from "./isolation/routes";
import { isolationSuite } from "./isolation/suite";

isolationSuite("routes", { "routes of a collection": () => routeCalls(collectionRoutes) });
