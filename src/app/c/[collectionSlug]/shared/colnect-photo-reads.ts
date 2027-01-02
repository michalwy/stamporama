// **When Colnect is asked for a stamp's picture** (#3788), and when it is not. Pure: how the question
// is carried is `assistant-photo-handoff.ts`'s business, and the clock is handed in.
//
// Every read is a visit to a page on Colnect in the collector's own session, and Colnect stops a
// browser that makes too many (#3247). So:
//
//   - a stamp is asked for only while its picture is being looked at — the pointer on its button's icon,
//     or the panel pinned (#3818) — never in advance;
//   - one read at a time; of the icons passed meanwhile only what is still looked at is read next;
//   - what was read is kept until the page is reloaded, "Colnect has no picture" included;
//   - a challenge stops the reading. It starts again once the collector has opened Colnect from a
//     row's link — where the challenge is answered — or after a while. Never by asking on regardless.

/**
 * What Colnect says of the stamp's variants (#3812), which is what the collector decides on whether to
 * pick the stamp at once. `unread` and `outdated` are kept apart from a `read` that names none: neither
 * says anything about the stamp.
 */
export type ColnectVariants =
  | {
      state: "read";
      /** It is one of several variants Colnect lists side by side. */
      variants: boolean;
      /** How many minor variants stand under it. */
      minorVariants: number;
      /** The Colnect item-ID of the stamp it is a minor variant of. */
      minorVariantOf: string | null;
    }
  /** The page was read, and what it says of variants could not be told. */
  | { state: "unread" }
  /** The Assistant is from before it read them. */
  | { state: "outdated" };

/** What one question to the Assistant came back with. */
export type ColnectPhotoAnswer =
  | { state: "done"; imageUrl: string | null; variants: ColnectVariants }
  | { state: "challenged" }
  | { state: "error"; message: string };

/** What the panel for one stamp has to show. */
export type ColnectPhotoView =
  | { state: "waiting" }
  | { state: "photo"; imageUrl: string; variants: ColnectVariants }
  | { state: "none"; variants: ColnectVariants }
  | { state: "challenged" }
  | { state: "error"; message: string };

/** How long after a challenge the reading stays stopped when the collector does nothing about it. */
export const CHALLENGE_PAUSE_MS = 10 * 60_000;

const WAITING: ColnectPhotoView = { state: "waiting" };
const CHALLENGED: ColnectPhotoView = { state: "challenged" };

/** The picture's address as this page will draw it, or null for anything not on Colnect's own picture
 *  server: what the Assistant hands over was read off somebody else's page. */
export function colnectPictureUrl(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && url.hostname.endsWith(".colnect.net") ? url.href : null;
  } catch {
    return null;
  }
}

/** The variants as the Assistant wrote them on the node, `null` where it wrote nothing. Anything that is
 *  not wholly the contract is `unread`, never "no variants". */
export function parseColnectVariants(raw: string | null): ColnectVariants {
  if (raw === null) return { state: "outdated" };
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return { state: "unread" };
  }
  if (typeof data !== "object" || data === null) return { state: "unread" };
  const { variants, minorVariants, minorVariantOf } = data as Record<string, unknown>;
  if (
    typeof variants !== "boolean" ||
    typeof minorVariants !== "number" ||
    !Number.isInteger(minorVariants) ||
    minorVariants < 0 ||
    !(minorVariantOf === null || (typeof minorVariantOf === "string" && /^\d+$/.test(minorVariantOf)))
  ) {
    return { state: "unread" };
  }
  return { state: "read", variants, minorVariants, minorVariantOf };
}

function viewOf(answer: ColnectPhotoAnswer): ColnectPhotoView {
  if (answer.state === "challenged") return CHALLENGED;
  if (answer.state === "error") return answer;
  const imageUrl = colnectPictureUrl(answer.imageUrl);
  const { variants } = answer;
  return imageUrl ? { state: "photo", imageUrl, variants } : { state: "none", variants };
}

export interface ColnectPhotoReads {
  subscribe(onChange: () => void): () => void;
  view(colnectId: string): ColnectPhotoView;
  /** A panel for this stamp is on screen. Returns what to call when it goes. Two can be up at once: one
   *  pinned, one under the pointer. */
  look(colnectId: string): () => void;
  /** The collector opened Colnect from a link: a challenge can have been answered there. */
  openedColnect(): void;
}

export function createColnectPhotoReads({
  ask,
  now = Date.now,
}: {
  ask: (colnectId: string) => Promise<ColnectPhotoAnswer>;
  now?: () => number;
}): ColnectPhotoReads {
  const views = new Map<string, ColnectPhotoView>();
  const listeners = new Set<() => void>();
  /** What is looked at and has no answer to this look yet, the latest look last. */
  let wanted: { id: string }[] = [];
  let reading: string | null = null;
  let stoppedUntil = -Infinity;

  const changed = () => listeners.forEach((l) => l());

  const isSettled = (id: string) => {
    const state = views.get(id)?.state;
    return state === "photo" || state === "none";
  };

  function readNext(): void {
    if (reading !== null || wanted.length === 0) return;
    if (now() < stoppedUntil) {
      for (const look of wanted) views.set(look.id, CHALLENGED);
      wanted = [];
      changed();
      return;
    }
    const { id } = wanted[wanted.length - 1];
    reading = id;
    views.delete(id);
    changed();
    void ask(id)
      .catch((e: unknown): ColnectPhotoAnswer => ({ state: "error", message: e instanceof Error ? e.message : String(e) }))
      .then((answer) => {
        if (answer.state === "challenged") stoppedUntil = now() + CHALLENGE_PAUSE_MS;
        views.set(id, viewOf(answer));
        reading = null;
        // Answered, a failed read included: that is asked again on the next look, never by itself.
        wanted = wanted.filter((look) => look.id !== id);
        changed();
        readNext();
      });
  }

  return {
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    view: (colnectId) => views.get(colnectId) ?? WAITING,
    look(colnectId) {
      if (isSettled(colnectId)) return () => {};
      const look = { id: colnectId };
      wanted.push(look);
      // What an earlier look failed with is not this one's answer.
      if (reading !== colnectId && views.delete(colnectId)) changed();
      readNext();
      return () => {
        wanted = wanted.filter((other) => other !== look);
      };
    },
    openedColnect() {
      stoppedUntil = -Infinity;
    },
  };
}
