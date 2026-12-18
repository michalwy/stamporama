import "server-only";
import { ALLEGRO_SERVER_MODULE } from "./allegro-server-module";
import { COLNECT_SERVER_MODULE } from "./colnect-server-module";
import { DELCAMPE_SERVER_MODULE } from "./delcampe-server-module";
import { FACEBOOK_SERVER_MODULE } from "./facebook-server-module";
import type { ServerPlatformModule } from "./platform-module-registry";

// The content of the server-side platform module registry (#3311, #3313, ADR-0093): every
// marketplace module's server half, one line each. A marketplace joins by exporting a
// `ServerPlatformModule` from a file of its own and being listed here.
//
// **The order is the order the core asks in.** A group of handlers several modules register is
// asked of each in turn, top to bottom: Allegro before Delcampe, as the offers core called them by
// name until #3313. Facebook and Colnect each register a group no other module has, so their place
// decides nothing.
//
// **Nothing imports this file statically.** It imports every marketplace, and the marketplaces
// import the offers and sales cores, so it is loaded on demand by `platform-module-registry.ts` and
// by nothing else. Ask the registry.

export const SERVER_PLATFORM_MODULES: readonly ServerPlatformModule[] = [
  ALLEGRO_SERVER_MODULE,
  DELCAMPE_SERVER_MODULE,
  FACEBOOK_SERVER_MODULE,
  COLNECT_SERVER_MODULE,
];
