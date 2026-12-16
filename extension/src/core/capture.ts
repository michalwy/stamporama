// The instance's answer to a captured lot (#355), mirrored by hand exactly as `decisions.ts` mirrors
// the matcher response — the extension is a separate build with no import path into the app.
//
// What the window shows is this object twice: once as a **preview** (`dryRun`, before the collector
// presses Save) and once as the **outcome**. Both come out of the same server function, so the
// preview can never describe something the save would not do.

export interface CaptureOutcome {
  /** `created` wrote a new lot; `refreshed` found the lot already tracking this listing and
   *  re-recorded its bid. */
  outcome: "created" | "refreshed";
  /** Null in a preview of a `created` — nothing exists yet. */
  lotId: string | null;
  saleId: string | null;
  /** The parcel this lot belongs to, named as the collection names it. */
  saleName: string;
  saleCurrency: string;
  /** True when this capture starts the seller's parcel rather than joining an open one. */
  saleCreated: boolean;
  sellerId: string | null;
  sellerName: string;
  /** True when the page's seller matches no contact of the collection and one is created for them. */
  sellerCreated: boolean;
  platformName: string;
  /** What the lot carried before a refresh, so the window can say whether the price moved. */
  previousBid: string | null;
  /** The collector's own bid the lot carried before a refresh (#742). */
  previousMyBid: string | null;
  /** Which figures a refresh writes (#742): a standing bid where the marketplace states one, the
   *  collector's own where it states that. Empty on `created`, and on a refresh with nothing to say. */
  refreshes: ("currentBid" | "myBid")[];
  /** True when the instance offers **Read lot** (#3266): AI switched on with a key saved. Absent
   *  from an instance older than that, which reads as false. */
  aiRead?: boolean;
}

/** One line a **Read lot** proposes (#3266), as the instance words it. */
export interface LotReadLine {
  stampId: string;
  quantity: number;
  conditionIds: string[];
  note: string;
  catalogNumbers: string[];
  stampName: string | null;
  issue: string | null;
  year: number | null;
  conditionLabel: string;
  goals: { goalName: string; headline: string }[];
}

export interface LotReadFigure {
  allIn: string;
  bid: string | null;
}

/** The instance's answer to **Read lot** (#3266) — a proposal; nothing is written by it. */
export interface LotReadProposal {
  readout: string;
  lines: LotReadLine[];
  dropped: number;
  photosDropped: boolean;
  recommendation: { currency: string; floor: LotReadFigure; fair: LotReadFigure; walkAway: LotReadFigure } | null;
  existingLines: number;
}
