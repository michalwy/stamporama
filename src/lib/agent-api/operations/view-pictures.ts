import "server-only";
import { collectionDb } from "../../db-handles";
import { readThumbnailForView, type StoredPhotoRef } from "../../agent-pictures";
import { compareSets, sortSetItems } from "../../offer-set-order";
import { normalizeRole, sortPhotos } from "../../photos";
import { invalidRequest, notFound } from "../errors";
import { optionalInteger, stringList } from "../params";
import { pictureEdge } from "../scan-tile-reads";
import { ViewAnswer, type Operation, type OperationContext } from "../types";
import {
  DEFAULT_VIEW_PICTURE_EDGE,
  MAX_VIEW_PICTURES,
  MAX_VIEW_PICTURE_EDGE,
  MIN_VIEW_PICTURE_EDGE,
  VIEW_PICTURES_TOOL,
  base64Length,
  fitsPictureBudget,
  viewPictureKey,
  viewPictureRefs,
  viewPicturesSummary,
  type ViewPictureKind,
  type ViewPictureRef,
} from "../view-picture-reads";

// `get_view_pictures` — the thumbnails a view draws (#3237, ADR-0091; the project conversation,
// 2026-12-15).
//
// **For views only.** It is in `VIEW_ONLY_OPERATIONS`, not in `OPERATIONS`: no `/api/v1` path
// answers for it, the OpenAPI document does not list it, and `/api/mcp` offers it only to a request
// that declares the MCP Apps extension — where the host keeps it out of the model's tool list. A
// view calls it through its host and draws what comes back as `data:` addresses.
//
// **The pictures travel as bytes, and that is the decision** rather than a convenience. The other
// way to show a view a photo is an address it can load — and a view runs in a frame on the host's
// origin, with none of the collector's sign-in, so that address would have to work without one: a
// signed or public link to a collector's photo, in a page the host renders and may keep. Bytes in
// the answer are read with the credential the call carries and go nowhere else.
//
// It reads and nothing more, in the caller's collection only. A view-only tool may not write
// (`validateViews`): a call a view makes is not put to the collector for approval.

const PHOTO_SELECT = {
  role: true,
  sortOrder: true,
  storageBackend: true,
  storageKey: true,
  mime: true,
  width: true,
  height: true,
} as const;

type PhotoRow = StoredPhotoRef & { readonly role: string | null; readonly sortOrder: number };

/** The picture a list shows for something with several: front before back, then the rest in order. */
function firstPhoto<T extends PhotoRow>(photos: readonly T[]): T | undefined {
  return photos.map((photo) => ({ ...photo, role: normalizeRole(photo.role) })).sort(sortPhotos)[0];
}

const KIND_ONE: Record<ViewPictureKind, string> = { stamp: "a stamp", copy: "a copy", offer: "an offer" };
const KIND_MANY: Record<ViewPictureKind, string> = { stamp: "stamps", copy: "copies", offer: "offers" };
const KIND_PARAMETER: Record<ViewPictureKind, string> = { stamp: "stamps", copy: "copies", offer: "offers" };

/** Refuse the whole call when any id is not this collection's — as a wrong id is everywhere else. */
function assertAllFound(kind: ViewPictureKind, asked: readonly string[], found: ReadonlySet<string>): void {
  const missing = asked.filter((id) => !found.has(id));
  if (missing.length === 0) return;
  const shown = missing.slice(0, 5).map((id) => `"${id}"`).join(", ");
  const more = missing.length > 5 ? ` and ${missing.length - 5} more` : "";
  throw notFound(
    `"${KIND_PARAMETER[kind]}" names ${missing.length === 1 ? KIND_ONE[kind] : KIND_MANY[kind]} this collection does not have: ${shown}${more}. Send ids from this collection's own answers; nothing was read.`
  );
}

/** The photo to show for each thing named, by `kind:id`. Absent where it has none. */
async function choosePhotos(
  context: OperationContext,
  refs: readonly ViewPictureRef[]
): Promise<Map<string, PhotoRow>> {
  const ids = (kind: ViewPictureKind) => refs.filter((ref) => ref.kind === kind).map((ref) => ref.id);
  const stampIds = ids("stamp");
  const copyIds = ids("copy");
  const offerIds = ids("offer");
  const mine = { collectionId: context.collectionId, collection: { ownerId: context.ownerId } };

  const [stamps, copies, offers] = await Promise.all([
    stampIds.length === 0
      ? []
      : collectionDb(context.collectionId).stamp.findMany({
          where: { id: { in: stampIds }, ...mine },
          select: { id: true, photos: { select: PHOTO_SELECT } },
        }),
    copyIds.length === 0
      ? []
      : collectionDb(context.collectionId).item.findMany({
          where: { id: { in: copyIds }, ...mine },
          select: { id: true, photos: { select: PHOTO_SELECT } },
        }),
    offerIds.length === 0
      ? []
      : collectionDb(context.collectionId).offer.findMany({
          where: { id: { in: offerIds }, ...mine },
          select: {
            id: true,
            sets: {
              select: {
                id: true,
                sortOrder: true,
                items: {
                  select: {
                    itemId: true,
                    sortOrder: true,
                    item: {
                      select: {
                        stamp: { select: { primaryCatalogSortKey: true } },
                        photos: { select: PHOTO_SELECT },
                      },
                    },
                  },
                },
              },
            },
          },
        }),
  ]);
  assertAllFound("stamp", stampIds, new Set(stamps.map((row) => row.id)));
  assertAllFound("copy", copyIds, new Set(copies.map((row) => row.id)));
  assertAllFound("offer", offerIds, new Set(offers.map((row) => row.id)));

  const chosen = new Map<string, PhotoRow>();
  const choose = (kind: ViewPictureKind, id: string, photo: PhotoRow | undefined) => {
    if (photo !== undefined) chosen.set(viewPictureKey({ kind, id }), photo);
  };
  for (const stamp of stamps) choose("stamp", stamp.id, firstPhoto(stamp.photos));
  for (const copy of copies) choose("copy", copy.id, firstPhoto(copy.photos));
  // An offer is shown by its first copy that has a picture, in the order the offer lists its copies
  // — the picture the app's own Merge window shows for an offer (#3073).
  for (const offer of offers) {
    const inOrder = [...offer.sets].sort(compareSets).flatMap((set) =>
      sortSetItems(
        set.items.map((line) => ({
          itemId: line.itemId,
          sortOrder: line.sortOrder,
          catalogSortKey: line.item.stamp.primaryCatalogSortKey,
          photos: line.item.photos,
        }))
      )
    );
    choose("offer", offer.id, inOrder.map((line) => firstPhoto(line.photos)).find((photo) => photo !== undefined));
  }
  return chosen;
}

export const getViewPicturesOperation: Operation = {
  name: VIEW_PICTURES_TOOL,
  method: "GET",
  path: "/view-pictures",
  description: `For Stamporama's views, not for the assistant: the thumbnails a view draws beside its lines. Names up to ${MAX_VIEW_PICTURES} catalogue stamps, copies and offers of this collection by id and answers one small picture of each — a stamp's main picture, a copy's front, an offer's first pictured copy — as WebP bytes no longer than \`max_edge\` pixels on the longest edge.`,
  writes: false,
  view: { visibility: ["app"] },
  parameters: [
    {
      name: "stamps",
      in: "query",
      type: "string[]",
      required: false,
      description: "Catalogue stamps, by id.",
    },
    {
      name: "copies",
      in: "query",
      type: "string[]",
      required: false,
      description: "Copies, by id.",
    },
    {
      name: "offers",
      in: "query",
      type: "string[]",
      required: false,
      description: "Offers, by id.",
    },
    {
      name: "max_edge",
      in: "query",
      type: "integer",
      required: false,
      description: `The longest edge in pixels, ${MIN_VIEW_PICTURE_EDGE}–${MAX_VIEW_PICTURE_EDGE}; ${DEFAULT_VIEW_PICTURE_EDGE} when omitted.`,
    },
  ],
  result: {
    kind: "object",
    description:
      "As structured content: `pictures` (each `kind`, `id`, `mimeType`, base64 `data`, `widthPx`, `heightPx`), `withoutPicture` (what has none) and `remaining` (what did not fit this answer — ask for those again). An id that is not this collection's refuses the whole call.",
  },
  handler: async (context, params) => {
    const refs = viewPictureRefs({
      stamps: stringList(params, "stamps"),
      copies: stringList(params, "copies"),
      offers: stringList(params, "offers"),
    });
    if (refs.length === 0) {
      throw invalidRequest('Name at least one stamp, copy or offer: send ids as "stamps", "copies" or "offers".');
    }
    if (refs.length > MAX_VIEW_PICTURES) {
      throw invalidRequest(
        `This call names ${refs.length} things; one call answers at most ${MAX_VIEW_PICTURES}. Send the first ${MAX_VIEW_PICTURES} and ask for the rest in another call.`
      );
    }
    const edge = pictureEdge(optionalInteger(params, "max_edge"), {
      min: MIN_VIEW_PICTURE_EDGE,
      max: MAX_VIEW_PICTURE_EDGE,
      fallback: DEFAULT_VIEW_PICTURE_EDGE,
    });
    const chosen = await choosePhotos(context, refs);

    const pictures: Record<string, unknown>[] = [];
    const withoutPicture: ViewPictureRef[] = [];
    const remaining: ViewPictureRef[] = [];
    let used = 0;
    for (const ref of refs) {
      const photo = chosen.get(viewPictureKey(ref));
      if (photo === undefined) {
        withoutPicture.push(ref);
        continue;
      }
      // Once one picture has not fitted, the rest wait too: an answer keeps the order it was asked in.
      if (remaining.length > 0) {
        remaining.push(ref);
        continue;
      }
      const thumbnail = await readThumbnailForView(photo, edge);
      const chars = base64Length(thumbnail.bytes.length);
      if (!fitsPictureBudget(used, chars, pictures.length)) {
        remaining.push(ref);
        continue;
      }
      used += chars;
      pictures.push({
        kind: ref.kind,
        id: ref.id,
        mimeType: thumbnail.mimeType,
        data: thumbnail.bytes.toString("base64"),
        widthPx: thumbnail.widthPx,
        heightPx: thumbnail.heightPx,
      });
    }
    return new ViewAnswer(
      { pictures, withoutPicture, remaining },
      viewPicturesSummary({
        pictures: pictures.length,
        withoutPicture: withoutPicture.length,
        remaining: remaining.length,
      })
    );
  },
};
