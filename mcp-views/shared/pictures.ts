// Thumbnails for a view (#3237): asked of `get_view_pictures` a screenful at a time and kept as
// `data:` addresses, which is the only kind of picture a view's sandbox lets it draw without the
// host being asked for an exception. No DOM here, so `pnpm test:unit` holds it.

import {
  MAX_VIEW_PICTURES,
  VIEW_PICTURES_TOOL,
  viewPictureKey,
  type ViewPictureKind,
  type ViewPictureRef,
} from "../../src/lib/agent-api/view-picture-reads";
import type { ToolAnswer } from "./answers";

export { viewPictureKey, type ViewPictureKind, type ViewPictureRef };

/** A picture ready to be an `<img src>`. */
export interface ViewPicture {
  readonly src: string;
  readonly widthPx: number;
  readonly heightPx: number;
}

/** How a view calls a tool: `ViewHost.call`. */
export type CallTool = (tool: string, input?: Readonly<Record<string, unknown>>) => Promise<ToolAnswer>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const KINDS: readonly string[] = ["stamp", "copy", "offer"];

function refsIn(value: unknown): ViewPictureRef[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) =>
    isRecord(entry) && typeof entry.id === "string" && typeof entry.kind === "string" && KINDS.includes(entry.kind)
      ? [{ kind: entry.kind as ViewPictureKind, id: entry.id }]
      : []
  );
}

/**
 * The pictures of `refs`, by `viewPictureKey`. What has no picture is simply absent.
 *
 * It asks in calls of at most `MAX_VIEW_PICTURES`, and asks again for whatever an answer says it
 * left out (`remaining` — an answer carries only so many bytes). `onBatch` is told after each
 * answer, so a list can fill in as the pictures arrive instead of all at once at the end.
 *
 * **It stops rather than loops** when an answer makes no progress, and it lets a refusal through as
 * the error it is: a view decides whether pictures missing is worth a word to the person.
 */
export async function loadPictures(
  call: CallTool,
  refs: readonly ViewPictureRef[],
  options: { readonly maxEdge?: number; readonly onBatch?: (pictures: ReadonlyMap<string, ViewPicture>) => void } = {}
): Promise<Map<string, ViewPicture>> {
  const loaded = new Map<string, ViewPicture>();
  const seen = new Set<string>();
  let queue = refs.filter((ref) => {
    const key = viewPictureKey(ref);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  while (queue.length > 0) {
    const batch = queue.slice(0, MAX_VIEW_PICTURES);
    const ids = (kind: ViewPictureKind) => batch.filter((ref) => ref.kind === kind).map((ref) => ref.id);
    const answer = await call(VIEW_PICTURES_TOOL, {
      ...(ids("stamp").length > 0 ? { stamps: ids("stamp") } : {}),
      ...(ids("copy").length > 0 ? { copies: ids("copy") } : {}),
      ...(ids("offer").length > 0 ? { offers: ids("offer") } : {}),
      ...(options.maxEdge !== undefined ? { max_edge: options.maxEdge } : {}),
    });

    const arrived = new Map<string, ViewPicture>();
    for (const picture of Array.isArray(answer.data.pictures) ? answer.data.pictures : []) {
      if (!isRecord(picture)) continue;
      const [ref] = refsIn([picture]);
      if (ref === undefined || typeof picture.data !== "string" || typeof picture.mimeType !== "string") continue;
      arrived.set(viewPictureKey(ref), {
        src: `data:${picture.mimeType};base64,${picture.data}`,
        widthPx: typeof picture.widthPx === "number" ? picture.widthPx : 0,
        heightPx: typeof picture.heightPx === "number" ? picture.heightPx : 0,
      });
    }
    for (const [key, picture] of arrived) loaded.set(key, picture);
    if (arrived.size > 0) options.onBatch?.(arrived);

    const asked = new Set(batch.map(viewPictureKey));
    const again = refsIn(answer.data.remaining).filter((ref) => asked.has(viewPictureKey(ref)));
    // Everything asked for came back as `remaining`: asking again would get the same answer.
    if (again.length === batch.length) break;
    queue = [...again, ...queue.slice(batch.length)];
  }
  return loaded;
}
