// Allegro with nothing new to tell (#3539): every request is answered with an empty page, after as long as
// the test says. The access token of a connection here is its collection's id, so it is known who asked.

/** One request, for the collection it was sent for. */
export interface AskedOfAllegro {
  collectionId: string;
  path: string;
  at: number;
}

export interface FakeAllegroOptions {
  /** How long Allegro takes over a request for a collection; nothing for one that is not named. */
  takesMs?: Record<string, number>;
  /** Collections that are told that Allegro does not serve them (403). */
  refuses?: readonly string[];
}

const EMPTY_PAGES = { events: [], offerEvents: [], checkoutForms: [], offers: [], latestEvent: { id: "latest" } };

/** Answer this process's requests; `heard` learns of each as it is sent and as it is answered. */
export function answerAsAllegro(
  { takesMs = {}, refuses = [] }: FakeAllegroOptions,
  heard: (what: "asked" | "answered", request: AskedOfAllegro) => void
): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const collectionId = (new Headers(init?.headers).get("Authorization") ?? "").replace("Bearer ", "");
    const { pathname: path } = new URL(String(input));
    heard("asked", { collectionId, path, at: Date.now() });
    await new Promise((resolve) => setTimeout(resolve, takesMs[collectionId] ?? 0));
    heard("answered", { collectionId, path, at: Date.now() });
    return refuses.includes(collectionId)
      ? Response.json({ errors: [{ code: "AccessDenied", message: "Not for this account." }] }, { status: 403 })
      : Response.json(EMPTY_PAGES);
  }) as typeof fetch;
}
