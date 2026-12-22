import "server-only";
import { collectionDb } from "../db-handles";
import { isOfferState, isTerminalState } from "../offer-rules";
import { isListedState } from "../offer-listing-drift";
import { markListingContentChanged } from "../offer-listing-sync";
import { assertOfferOwner, type PlatformTemplates, assertPlatform } from "./access";
import {
  type OfferTextField,
  effectiveTemplate,
  hasEffectiveTemplate,
  generateListingTexts,
  platformTemplatesUseOfferContext,
  offerComposition,
} from "./listing-texts";
import { syncFollowingPostTitles } from "./one-lot-post";

// Storing generated listing texts (#266, #267): regenerating one field on request, and keeping the
// texts nobody edited by hand in step with the composition after every write that changes it. The
// generation itself is in `listing-texts.ts`. Split out of `offers.ts` (#3303).

/** Render the listing texts once more, now that the offer has an id (#415). A no-op for every
 * platform whose templates do not name an offer-level token, which is why it can sit on the creation
 * path at all: the texts were already generated over the same composition a moment ago, and the only
 * thing that changed is that `{offerUrl}` now has an answer. It goes through
 * {@link syncGeneratedTexts} rather than repeating the write, so the edited-flag and terminal-state
 * rules stay in one place. */
export async function syncOfferContextTexts(
  ownerId: string,
  collectionId: string,
  offerId: string,
  platform: PlatformTemplates
): Promise<void> {
  if (!platformTemplatesUseOfferContext(platform)) return;
  // Only the texts that can name the offer: a title never does, and re-rendering it here would fill
  // in a title the collector cleared on the form a moment ago (#1794).
  await syncGeneratedTexts(ownerId, collectionId, offerId, ["description", "privateNote"]);
}

/** Regenerate **one** of an offer's generated listing texts (#209/#210, #266, #267) — its title,
 * description or private note — from the platform's current template over the offer's present
 * composition, overwriting any manual edit. That is also how a hand-written field is handed **back**
 * to the template (#380): the ↻ clears the field's edited flag, so it follows the composition again.
 * Returns the new value (null when the platform has no
 * template for that field, or the offer lists nothing yet: the title then falls back to the derived
 * label and the longer texts stay empty). Allowed in every state — these are record-keeping, never a
 * live claim.
 *
 * `language` (#297) regenerates in a language other than the platform's own — a one-off override,
 * not remembered: only the resulting text is stored, and it stays editable (#209). */
export async function regenerateOfferText(
  ownerId: string,
  collectionId: string,
  offerId: string,
  field: OfferTextField,
  language?: string | null
): Promise<string | null> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  const platform = await assertPlatform(collectionId, ref.platformId);
  const composition = await offerComposition(collectionId, offerId);
  // The offer's own template wins where it has one (#774), exactly as it does when the composition
  // changes — ↻ is the *explicit* form of the same act, so the two must render the same text.
  const own = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { nameTemplate: true, descriptionTemplate: true },
  });
  // Only the asked-for field's template is handed to the generator, so the others are neither
  // rendered nor written — a regenerated description never disturbs a hand-edited title. Which
  // template that is comes from {@link effectiveTemplate}, the same call `getOfferDetail` enables
  // the control on, so *would ↻ produce something* and *what does ↻ render* cannot part (#1146).
  const template = effectiveTemplate(field, own, platform);
  const only: PlatformTemplates = {
    titleTemplate: null,
    descriptionTemplate: null,
    privateNoteTemplate: null,
    titleLanguage: platform.titleLanguage,
    ...(field === "name"
      ? { titleTemplate: template }
      : field === "description"
        ? { descriptionTemplate: template }
        : { privateNoteTemplate: template }),
  };
  const texts = await generateListingTexts(
    ownerId,
    collectionId,
    composition,
    only,
    language === undefined ? platform.titleLanguage : language,
    offerId,
    platform.platformModule
  );
  const value = texts[field];
  // What the field said before, so a ↻ that reproduces the text already there is not reported as a
  // change to the live listing (#542) — which is exactly what it is on an unedited field following
  // the template. Read only while the offer is up.
  const before = isListedState(ref.state)
    ? await collectionDb(collectionId).offer.findUnique({
        where: { id: offerId, collectionId },
        select: { name: true, description: true, privateNote: true },
      })
    : null;
  await collectionDb(collectionId).offer.update({
    where: { id: offerId, collectionId },
    data: { [field]: value, [EDITED_FLAG[field]]: false },
  });
  if (field === "name") await syncFollowingPostTitles(collectionId, [offerId]); // #2116
  if (before && before[field] !== value) {
    await markListingContentChanged(collectionId, offerId);
  }
  return value;
}

/**
 * ↻ Regenerate on the title and on the description at once (#1983): each field with a template to
 * render from ({@link hasEffectiveTemplate}, the control's own enablement) is regenerated exactly as
 * {@link regenerateOfferText} does, a hand-written one included; a field with none is left as it is
 * rather than emptied.
 */
export async function regenerateOfferTitleAndDescription(
  ownerId: string,
  collectionId: string,
  offerId: string
): Promise<void> {
  const ref = await assertOfferOwner(ownerId, collectionId, offerId);
  const platform = await assertPlatform(collectionId, ref.platformId);
  const own = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: { nameTemplate: true, descriptionTemplate: true },
  });
  for (const field of ["name", "description"] as const) {
    if (hasEffectiveTemplate(field, own, platform)) await regenerateOfferText(ownerId, collectionId, offerId, field);
  }
}

/** The `Offer` column recording that a generated text was written by hand (#380). */
const EDITED_FLAG: Record<OfferTextField, "nameEdited" | "descriptionEdited" | "privateNoteEdited"> = {
  name: "nameEdited",
  description: "descriptionEdited",
  privateNote: "privateNoteEdited",
};

/**
 * Bring the offer's generated listing texts back in step with what it actually lists (#380).
 *
 * Called after **every** mutation that changes what {@link offerComposition} returns — a set added or
 * removed, copies added to one, a set renamed, either order rearranged. Each field is re-rendered
 * from the platform's template, and written only when:
 *
 * - the collector has **not** written that field themselves (`*Edited`, set by {@link patchOffer} and
 *   cleared by {@link regenerateOfferText}). A hand-written listing is the author's, and a listing
 *   growing by one copy is no reason to throw their wording away; and
 * - the platform actually configures a template for it. A template since cleared leaves the last
 *   generated text standing rather than emptying a live listing's description as a side effect of a
 *   settings change elsewhere.
 *
 * Terminal offers are left alone entirely: what a sold listing said is history.
 *
 * This subsumes the old title backfill (#365): an offer created empty rendered its title over no
 * copies at all, so nothing was written — composing it now writes the title, for the same reason it
 * refreshes it later.
 */
export async function syncGeneratedTexts(
  ownerId: string,
  collectionId: string,
  offerId: string,
  /** The fields to bring back in step — all three unless a caller knows only some can have moved. */
  fields: readonly OfferTextField[] = ["name", "description", "privateNote"]
): Promise<void> {
  await writeGeneratedTexts(ownerId, collectionId, offerId, fields);
  // The offer's title may have moved — its generated one, or the label its sets give it when it has
  // none — and a post of one following it moves with it (#2116).
  if (fields.includes("name")) await syncFollowingPostTitles(collectionId, [offerId]);
}

async function writeGeneratedTexts(
  ownerId: string,
  collectionId: string,
  offerId: string,
  fields: readonly OfferTextField[]
): Promise<void> {
  const offer = await collectionDb(collectionId).offer.findUnique({
    where: { id: offerId, collectionId },
    select: {
      collectionId: true,
      platformId: true,
      state: true,
      nameEdited: true,
      descriptionEdited: true,
      privateNoteEdited: true,
      nameTemplate: true,
      descriptionTemplate: true,
    },
  });
  if (!offer) return;
  // A sold or withdrawn listing is a *record* of what was listed, so nothing rewrites its wording
  // behind the collector's back — ↻ Regenerate still works there, deliberately, because that is an
  // explicit act. (The only composition change a terminal offer allows is removing a set.)
  if (isOfferState(offer.state) && isTerminalState(offer.state)) return;
  const platform = await assertPlatform(offer.collectionId, offer.platformId);
  // Only the fields still following the template are rendered at all — the generator is handed
  // nothing for the others, so an edited field costs neither a render nor a write.
  // **The offer's own template wins where it has one** (#774). A listing that carries one is saying
  // that the platform's is not the right wording *for this listing* — which is the whole of what a
  // bulk lot is: a hundred unrelated stamps whose title cannot be an enumeration. Null everywhere
  // else, which is what every offer written before this says, so nothing else changes.
  const templates: PlatformTemplates = {
    titleTemplate:
      offer.nameEdited || !fields.includes("name") ? null : (offer.nameTemplate ?? platform.titleTemplate),
    descriptionTemplate:
      offer.descriptionEdited || !fields.includes("description")
        ? null
        : (offer.descriptionTemplate ?? platform.descriptionTemplate),
    privateNoteTemplate:
      offer.privateNoteEdited || !fields.includes("privateNote") ? null : platform.privateNoteTemplate,
    titleLanguage: platform.titleLanguage,
  };
  if (!templates.titleTemplate?.trim() && !templates.descriptionTemplate?.trim() && !templates.privateNoteTemplate?.trim()) {
    return;
  }
  const composition = await offerComposition(collectionId, offerId);
  const texts = await generateListingTexts(
    ownerId,
    offer.collectionId,
    composition,
    templates,
    platform.titleLanguage,
    offerId,
    platform.platformModule
  );
  // A field whose template rendered nothing at all (an empty offer, every token blank) keeps what it
  // has: the derived label already stands in for a missing title, and blanking a description because
  // one render came out empty would lose more than it fixed.
  const data = Object.fromEntries(
    (Object.keys(texts) as OfferTextField[])
      .filter((field) => texts[field] !== null)
      .map((field) => [field, texts[field]])
  );
  if (Object.keys(data).length > 0) {
    await collectionDb(collectionId).offer.update({ where: { id: offerId, collectionId }, data });
  }
}
