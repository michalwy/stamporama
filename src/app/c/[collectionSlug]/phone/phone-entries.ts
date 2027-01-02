import type { IconName } from "@/app/icons";

/**
 * What the phone start screen offers (#2002, ADR-0072 §5) — one row per phone screen, in the order
 * the collector reaches for them.
 *
 * Each of #2005–#2011 and #2625 adds its own row here — the stamp screen (#2003) has none, a stamp being
 * opened from search or browsing, never chosen bare, and the search (#2004) is the start screen's
 * own field above the rows — and a new phone screen is a decision of its own, named in
 * `docs/agents/phone.md` before it is added.
 */
export interface PhoneEntry {
  label: string;
  /** Under the collection's phone start, without a leading slash: `stamps`, `sales`. */
  path: string;
  icon: IconName;
  /** Offered only while AI suggestions are on with a key saved (#3267). */
  needsAi?: boolean;
}

export const PHONE_ENTRIES: readonly PhoneEntry[] = [
  // #2005 — the stamp in hand without its catalogue number: area → year → issue → stamp.
  { label: "Browse by area", path: "browse", icon: "areas" },
  // #3267 — a stamp in hand, found by a photo: the AI's shortlist with held, goals and own prices.
  { label: "What stamp is this?", path: "identify", icon: "camera", needsAi: true },
  // #3816 — a lot at a fair, from photos: which of its stamps are looked for, and whether it is worth the price.
  { label: "Worth buying?", path: "worth-buying", icon: "lotCheck", needsAi: true },
  // #2006 — bought at a fair: seller, amount, date, what it was; completed at the desk.
  { label: "Start a purchase", path: "purchases/new", icon: "purchases" },
  // #2007 — the sales that move during the day: paid, packed, sent.
  { label: "Sales to do", path: "sales", icon: "sales" },
  // #2008 — offers that change during the day: pause, resume, withdraw.
  { label: "Offers", path: "offers", icon: "offers" },
  // #2626 — Facebook group auctions followed during the day: a post and all its lots.
  { label: "Facebook posts", path: "posts", icon: "bidding" },
  // #2625 — proposals handed to a buyer from the phone, through its share menu.
  { label: "Proposals", path: "proposals", icon: "share" },
];
