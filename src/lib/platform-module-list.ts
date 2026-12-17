import "server-only";
import { FACEBOOK_SERVER_MODULE } from "./facebook-server-module";
import type { ServerPlatformModule } from "./platform-module-registry";

// The content of the server-side platform module registry (#3311, ADR-0093): every marketplace
// module's server half, one line each. A marketplace joins by exporting a `ServerPlatformModule`
// from a file of its own and being listed here.
//
// **Nothing imports this file statically.** It imports every marketplace, and the marketplaces
// import the offers and sales cores, so it is loaded on demand by `platform-module-registry.ts` and
// by nothing else. Ask the registry.

export const SERVER_PLATFORM_MODULES: readonly ServerPlatformModule[] = [FACEBOOK_SERVER_MODULE];
