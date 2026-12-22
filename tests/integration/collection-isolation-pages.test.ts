import { collectionPages, linkPages, otherPages } from "./isolation/lists/pages";
import { linkRoutes, otherLinkRoutes, otherRoutes } from "./isolation/lists/routes/shared";
import { pageCalls } from "./isolation/pages";
import { routeCalls } from "./isolation/routes";
import { isolationSuite } from "./isolation/suite";

isolationSuite("pages", {
  "pages of a collection": () => pageCalls(collectionPages),
  "other pages": () => pageCalls(otherPages),
  "pages of a shared link": () => pageCalls(linkPages),
  "routes of a shared link": () => routeCalls(linkRoutes),
  "a shared link asked for another link's records": () => routeCalls(otherLinkRoutes),
  "routes outside a collection's address": () => routeCalls(otherRoutes),
});
