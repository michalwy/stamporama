import { runsAsTheRestrictedRole } from "./isolation/restricted-run";

// The tiles cut from a card scan (#3467): cutting and cutting again, marking, naming the stamp, and the
// copy made of one, which takes the tile's photos with it.
runsAsTheRestrictedRole("scan tiles", [
  "agent-api-scan-tiles.test.ts",
  "commit-detected-cuts.test.ts",
  "scan-recut-around-copies.test.ts",
  "scan-tile-identification.test.ts",
  "scan-tile-marks.test.ts",
  "tile-stamp-photo.test.ts",
]);
