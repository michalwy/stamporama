import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { createItem } from "../../src/lib/holdings/copies";
import { createOffer, duplicateOffer } from "../../src/lib/offers/create";
import {
  addOfferSet,
  addOfferSetsPerCopy,
  addItemsToOfferSet,
} from "../../src/lib/offers/sets";
import { regenerateOfferText } from "../../src/lib/offers/text-writes";
import { patchOffer } from "../../src/lib/offers/update";
import { previewNewOfferTitle } from "../../src/lib/offers/listing-texts";
import { getOfferDetail } from "../../src/lib/offers/detail";

// The offer's generated description (#266) and seller-only private note (#267): produced at creation
// (and on duplicate) from the platform's own templates, regenerated per field over the offer's real
// set composition, and freely editable. The rendering rules themselves are unit-tested
// (`tests/unit/offer-listing-template.test.ts`); what is exercised here is the domain wiring.

describe("offer description + private note (#266, #267)", () => {
  let userId: string;
  let collectionId: string;
  /** Platform with all three templates configured. */
  let fullPlatformId: string;
  /** Platform with only a title template — no description, no private note. */
  let titleOnlyPlatformId: string;
  /** Platform with no templates at all — every offer on it stays on its derived label. */
  let noTemplatePlatformId: string;
  let mercuryId: string;
  let venusId: string;

  const DESCRIPTION_TEMPLATE = "{name} {year}\nCondition: {condition}\n\n{#set}- {catalog} {name}\n{/set}";
  const NOTE_TEMPLATE = "{#copy}{catalog} · {location}\n{/copy}";

  before(async () => {
    const ts = Date.now();
    userId = `test-user-listing-text-${ts}`;
    await prisma.user.create({
      data: {
        id: userId,
        name: `Test User listing-text-${ts}`,
        email: `test-listing-text-${ts}@example.com`,
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });
    const col = await prisma.collection.create({
      data: {
        slug: `col-listing-text-${ts}`,
        name: `Collection listing-text-${ts}`,
        baseCurrency: "EUR",
        ownerId: userId,
        defaultLanguage: "en",
      },
    });
    collectionId = col.id;

    const area = await prisma.collectionArea.create({
      data: { collectionId, name: "Poland", titleName: "Poland" },
    });
    const vendor = await prisma.catalogVendor.create({
      data: { collectionId, name: "Michel", abbreviation: "Mi" },
    });
    const condition = await prisma.stampCondition.create({
      data: { collectionId, name: "Used", abbreviation: "U", sortOrder: 0 },
    });
    const location = await prisma.location.create({
      data: { collectionId, code: "L1", name: "Stockbook A", assignable: true },
    });

    const mkStamp = async (name: string, number: string, year: number) => {
      const stamp = await prisma.stamp.create({
        data: {
          collectionId,
          name,
          issuedYear: year,
          stampAreaLinks: { create: [{ collectionAreaId: area.id, isPrimary: true }] },
          catalogNumbers: { create: [{ catalogVendorId: vendor.id, number }] },
        },
      });
      return (
        await createItem(userId, collectionId, {
          stampId: stamp.id,
          conditionId: condition.id,
          locationId: location.id,
          forSale: true,
        })
      ).id;
    };
    mercuryId = await mkStamp("Mercury", "12", 1850);
    venusId = await mkStamp("Venus", "13", 1851);

    fullPlatformId = (
      await prisma.platform.create({
        data: {
          collectionId,
          name: "Allegro",
          platformCurrency: "EUR",
          titleTemplate: "{catalog} {name}",
          descriptionTemplate: DESCRIPTION_TEMPLATE,
          privateNoteTemplate: NOTE_TEMPLATE,
          descriptionFormat: "markdown",
        },
      })
    ).id;
    titleOnlyPlatformId = (
      await prisma.platform.create({
        data: {
          collectionId,
          name: "Delcampe",
          platformCurrency: "EUR",
          titleTemplate: "{catalog} {name}",
        },
      })
    ).id;
    noTemplatePlatformId = (
      await prisma.platform.create({
        data: { collectionId, name: "Flea market", platformCurrency: "EUR" },
      })
    ).id;
  });

  after(async () => {
    await prisma.collection.deleteMany({ where: { ownerId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });

  async function offerOn(platformId: string, seedItemIds?: string[]): Promise<string> {
    return createOffer(
      userId,
      collectionId,
      { platformId, url: null, price: "5.00", currency: "EUR", listingDate: null },
      seedItemIds ? { seedItemIds } : {}
    );
  }

  it("generates all three texts at creation from the platform's templates", async () => {
    const offerId = await offerOn(fullPlatformId, [mercuryId]);
    const detail = await getOfferDetail(userId, collectionId, offerId);
    assert.equal(detail?.name, "Mi 12 Mercury");
    assert.equal(detail?.description, "Mercury 1850\nCondition: Used\n\n- Mi 12 Mercury");
    assert.equal(detail?.privateNote, "Mi 12 · Stockbook A");
  });

  it("seeds the description format from the platform, and keeps it when the platform changes", async () => {
    // The format (#319) is copied at creation like the photo defaults, so a listing keeps the
    // interpretation it was written for even after the platform is reconfigured.
    const offerId = await offerOn(fullPlatformId, [mercuryId]);
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.descriptionFormat, "markdown");

    await prisma.platform.update({
      where: { id: fullPlatformId },
      data: { descriptionFormat: "html" },
    });
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.descriptionFormat, "markdown");

    // The offer's own value is editable, and anything unknown falls back to plain text.
    await patchOffer(userId, collectionId, offerId, { descriptionFormat: "html" });
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.descriptionFormat, "html");
    await patchOffer(userId, collectionId, offerId, { descriptionFormat: "rtf" });
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.descriptionFormat, "plain");

    await prisma.platform.update({
      where: { id: fullPlatformId },
      data: { descriptionFormat: "markdown" },
    });
  });

  it("starts a platform with no format configured on plain text", async () => {
    const offerId = await offerOn(titleOnlyPlatformId, [mercuryId]);
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.descriptionFormat, "plain");
  });

  it("generates nothing for a field the platform has no template for", async () => {
    const offerId = await offerOn(titleOnlyPlatformId, [mercuryId]);
    const detail = await getOfferDetail(userId, collectionId, offerId);
    assert.equal(detail?.name, "Mi 12 Mercury");
    assert.equal(detail?.description, null);
    assert.equal(detail?.privateNote, null);
    // …and the detail read model says which fields can be regenerated at all. This offer carries no
    // template of its own, so here the answer *is* the platform's — the case where it is not is the
    // #1146 block below.
    assert.deepEqual(detail?.regeneratable, { name: true, description: false, privateNote: false });
  });

  it("leaves every text null when the offer lists nothing yet", async () => {
    const detail = await getOfferDetail(userId, collectionId, await offerOn(fullPlatformId));
    assert.equal(detail?.name, null);
    assert.equal(detail?.description, null);
    assert.equal(detail?.privateNote, null);
  });

  it("titles an offer that was created empty as soon as it lists something (#365)", async () => {
    // Created with nothing to render over, the title stayed null forever — the detail screen fell
    // back to the derived label while the copy control and the bulk workspace had nothing to hand
    // over. Composing the offer is what generates it.
    const offerId = await offerOn(fullPlatformId);
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.name, null);

    await addOfferSet(userId, collectionId, offerId, [mercuryId]);
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.name, "Mi 12 Mercury");
    // Every text the platform has a template for is written, not just the title (#380).
    assert.match((await getOfferDetail(userId, collectionId, offerId))?.description ?? "", /Mi 12 Mercury/);

    // Growing the listing rewrites what it lists, because nothing here was written by hand (#380):
    // a title that still says one stamp under an offer holding two is simply wrong.
    await addOfferSet(userId, collectionId, offerId, [venusId]);
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.name, "Mi 12-13 Mercury / Venus");
    assert.equal(await regenerateOfferText(userId, collectionId, offerId, "name"), "Mi 12-13 Mercury / Venus");
  });

  it("does not overwrite a title the collector wrote first (#365)", async () => {
    const offerId = await offerOn(fullPlatformId);
    await patchOffer(userId, collectionId, offerId, { name: "Hand-written title" });
    await addOfferSet(userId, collectionId, offerId, [mercuryId]);
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.name, "Hand-written title");
    // …and the detail screen can say why it stayed put (#380).
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.edited.name, true);
    // The description beside it was never touched, so it still follows the composition.
    assert.match((await getOfferDetail(userId, collectionId, offerId))?.description ?? "", /Mi 12 Mercury/);
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.edited.description, false);
  });

  it("hands an edited text back to the template when it is cleared, and on ↻ (#380)", async () => {
    const offerId = await offerOn(fullPlatformId);
    await addOfferSet(userId, collectionId, offerId, [mercuryId]);
    await patchOffer(userId, collectionId, offerId, { name: "Hand-written title" });

    // Blanking the field asks for the derived wording back — there is no wording left to protect.
    await patchOffer(userId, collectionId, offerId, { name: null });
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.edited.name, false);
    await addOfferSet(userId, collectionId, offerId, [venusId]);
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.name, "Mi 12-13 Mercury / Venus");

    // ↻ Regenerate is the other way back: it rewrites the field *and* re-subscribes it.
    await patchOffer(userId, collectionId, offerId, { name: "Hand-written title" });
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.edited.name, true);
    await regenerateOfferText(userId, collectionId, offerId, "name");
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.edited.name, false);
  });

  it("titles an empty offer composed one set per copy too (#365)", async () => {
    const offerId = await offerOn(fullPlatformId);
    await addOfferSetsPerCopy(userId, collectionId, offerId, [mercuryId, venusId]);
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.name, "Mi 12-13 Mercury / Venus");
  });

  it("titles an empty offer whose first copies land in an existing set (#365)", async () => {
    const offerId = await offerOn(fullPlatformId);
    const setId = await addOfferSet(userId, collectionId, offerId, [mercuryId]);
    await patchOffer(userId, collectionId, offerId, { name: null });
    await addItemsToOfferSet(userId, collectionId, setId, [venusId]);
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.name, "Mi 12-13 Mercury / Venus");
  });

  it("writes no title on a platform that configures no template (#365)", async () => {
    const offerId = await offerOn(noTemplatePlatformId);
    await addOfferSet(userId, collectionId, offerId, [mercuryId]);
    // Nothing to generate from — the offer keeps falling back to its derived label.
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.name, null);
  });

  it("repeats a set block over the offer's real composition when regenerating", async () => {
    const offerId = await offerOn(fullPlatformId, [mercuryId]);
    await addOfferSet(userId, collectionId, offerId, [venusId]);
    const description = await regenerateOfferText(userId, collectionId, offerId, "description");
    assert.equal(
      description,
      "Mercury / Venus 1850–1851\nCondition: Used\n\n- Mi 12 Mercury\n- Mi 13 Venus"
    );
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.description, description);
  });

  it("regenerates one field without disturbing the others", async () => {
    const offerId = await offerOn(fullPlatformId, [mercuryId]);
    await patchOffer(userId, collectionId, offerId, { name: "Hand-written title", privateNote: "Hand-written note" });
    await regenerateOfferText(userId, collectionId, offerId, "description");
    const detail = await getOfferDetail(userId, collectionId, offerId);
    assert.equal(detail?.name, "Hand-written title");
    assert.equal(detail?.privateNote, "Hand-written note");
    assert.equal(detail?.description, "Mercury 1850\nCondition: Used\n\n- Mi 12 Mercury");
  });

  it("regenerating a field with no template clears it", async () => {
    const offerId = await offerOn(titleOnlyPlatformId, [mercuryId]);
    await patchOffer(userId, collectionId, offerId, { description: "Written by hand" });
    assert.equal(await regenerateOfferText(userId, collectionId, offerId, "description"), null);
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.description, null);
  });

  it("edits and clears the texts in place", async () => {
    const offerId = await offerOn(fullPlatformId, [mercuryId]);
    await patchOffer(userId, collectionId, offerId, { description: "Line one\nLine two" });
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.description, "Line one\nLine two");
    await patchOffer(userId, collectionId, offerId, { description: null });
    assert.equal((await getOfferDetail(userId, collectionId, offerId))?.description, null);
  });

  // #1146: the offer's own template (#774) is the one `regenerateOfferText` renders from, and until
  // this issue `getOfferDetail.regeneratable` read the *platform's* alone — so a listing carrying
  // its own template on a platform with none showed ↻ disabled over wording it would have rendered.
  // A bulk lot is the case that meets it; the failure direction is the quiet one, a greyed-out
  // control nobody reports. **Both halves are asserted deliberately**: the projection alone goes
  // green the moment it changes and says nothing about whether it now agrees with what ↻ does.
  describe("regeneratable answers what regeneration would actually do (#1146)", () => {
    /** A listing carrying its own templates, exactly as `commitLotProposal` writes them (#774) —
     *  the columns directly, `*Edited` left false, then one sync. */
    async function lotOn(platformId: string, itemIds: string[]): Promise<string> {
      const offerId = await offerOn(platformId);
      await prisma.offer.update({
        where: { id: offerId },
        data: {
          nameTemplate: "Job lot — {count} stamps",
          descriptionTemplate: "A lot of {count} from {area}.",
        },
      });
      await addOfferSet(userId, collectionId, offerId, itemIds);
      return offerId;
    }

    it("enables ↻ on a field the *offer* has a template for, on a platform with none", async () => {
      const offerId = await lotOn(noTemplatePlatformId, [mercuryId, venusId]);
      const detail = await getOfferDetail(userId, collectionId, offerId);

      // The platform configures nothing at all; the offer configures title and description.
      assert.deepEqual(detail?.regeneratable, { name: true, description: true, privateNote: false });

      // …and the other half, which is the one that makes this a test of the *agreement* rather than
      // of the projection: ↻ renders the offer's own template, not the platform's absent one.
      assert.equal(await regenerateOfferText(userId, collectionId, offerId, "name"), "Job lot — 2 stamps");
      assert.equal(
        await regenerateOfferText(userId, collectionId, offerId, "description"),
        "A lot of 2 from Poland."
      );
      const after = await getOfferDetail(userId, collectionId, offerId);
      assert.equal(after?.name, "Job lot — 2 stamps");
      assert.equal(after?.description, "A lot of 2 from Poland.");
    });

    it("prefers the offer's template over a platform that has one of its own", async () => {
      const offerId = await lotOn(fullPlatformId, [mercuryId]);
      assert.equal((await getOfferDetail(userId, collectionId, offerId))?.regeneratable.name, true);
      // `{catalog} {name}` is the platform's; the offer's wins wherever the platform's is read.
      assert.equal(await regenerateOfferText(userId, collectionId, offerId, "name"), "Job lot — 1 stamps");
    });

    it("leaves the private note the platform's alone, because an offer carries no note template", async () => {
      // Not an oversight to be tidied up: `Offer` has `nameTemplate` and `descriptionTemplate` and
      // deliberately no `privateNoteTemplate` (#774), so the platform's is the only one this field
      // could ever have. The pair below is what says the projection reads the schema and not a rule.
      assert.equal(
        (await getOfferDetail(userId, collectionId, await lotOn(fullPlatformId, [mercuryId])))?.regeneratable
          .privateNote,
        true
      );
      assert.equal(
        (await getOfferDetail(userId, collectionId, await lotOn(titleOnlyPlatformId, [mercuryId])))?.regeneratable
          .privateNote,
        false
      );
    });

    it("stays true on a hand-edited field, because ↻ is how one is handed back (#380)", async () => {
      // `nameEdited` is weighed here rather than assumed. `regenerateOfferText` never reads the
      // `*Edited` flags — it renders and *clears* them, which `offers.md` states as ↻ being
      // "literally hand this back to the template". Following the flag would therefore disable the
      // control on precisely the fields it exists for, and would re-open the same disagreement this
      // issue closes, in the other direction. (The `null` template on an edited field lives in
      // `syncGeneratedTexts`, the *automatic* path, which ↻ is the deliberate exception to.)
      const offerId = await lotOn(noTemplatePlatformId, [mercuryId]);
      await patchOffer(userId, collectionId, offerId, { name: "Hand-written title" });
      const edited = await getOfferDetail(userId, collectionId, offerId);
      assert.equal(edited?.edited.name, true);
      assert.equal(edited?.regeneratable.name, true, "the control must still offer the way back");

      assert.equal(await regenerateOfferText(userId, collectionId, offerId, "name"), "Job lot — 1 stamps");
      assert.equal((await getOfferDetail(userId, collectionId, offerId))?.edited.name, false);
    });

    it("says no when neither the offer nor the platform has one", async () => {
      const offerId = await offerOn(noTemplatePlatformId);
      await addOfferSet(userId, collectionId, offerId, [mercuryId]);
      assert.deepEqual((await getOfferDetail(userId, collectionId, offerId))?.regeneratable, {
        name: false,
        description: false,
        privateNote: false,
      });
    });

    // **And what that `false` is protecting, asserted rather than described** (#1163). The header's
    // ⋮ *Regenerate title* entry read this answer **not at all** until that issue, so a collector
    // on a listing with neither template could take it by name and lose the wording — nothing
    // errored, the title was simply replaced with nothing, and the title is the one generated text
    // with no ↻ of its own to hand it back. The gate itself is a property of the menu array, which
    // nothing here can see (`tests/unit/offer-regenerate-title-gate.test.ts` reads it statically and
    // says so); this is the other half — the destruction the gate exists to prevent, on the exact
    // state the projection above reports.
    it("empties a hand-written title when neither has a template (#1163)", async () => {
      const offerId = await offerOn(noTemplatePlatformId);
      await addOfferSet(userId, collectionId, offerId, [mercuryId]);
      await patchOffer(userId, collectionId, offerId, { name: "Mercury 1850 — nice used copy" });

      const before = await getOfferDetail(userId, collectionId, offerId);
      assert.equal(before?.name, "Mercury 1850 — nice used copy");
      assert.equal(before?.regeneratable.name, false, "nothing to render from");

      // The generator answers `null`, and `regenerateOfferText` writes that answer — it does not
      // refuse. Whether it *should* refuse is a wider question about its contract, deliberately left
      // alone (#1163, *Out of scope*): while it writes, the caller is what must not call it.
      assert.equal(await regenerateOfferText(userId, collectionId, offerId, "name"), null);
      assert.equal(
        (await getOfferDetail(userId, collectionId, offerId))?.name,
        null,
        "the collector's title is gone — this is why the ⋮ entry is disabled rather than hidden"
      );
    });

    it("counts a blank offer template as absent, exactly as the generator does", async () => {
      // `generateListingTexts` trims before deciding, so a whitespace-only template renders nothing
      // and ↻ would empty the field. `??` picks the blank string over the platform's, which is what
      // regeneration does too — the two must agree about that as well.
      const offerId = await offerOn(fullPlatformId);
      await prisma.offer.update({ where: { id: offerId }, data: { nameTemplate: "   " } });
      await addOfferSet(userId, collectionId, offerId, [mercuryId]);
      assert.equal((await getOfferDetail(userId, collectionId, offerId))?.regeneratable.name, false);
      assert.equal(await regenerateOfferText(userId, collectionId, offerId, "name"), null);
    });
  });

  it("gives a duplicate the *new* platform's wording", async () => {
    const source = await offerOn(fullPlatformId, [mercuryId]);
    const { id } = await duplicateOffer(userId, collectionId, source, {
      platformId: titleOnlyPlatformId,
      url: null,
      price: "7.00",
      currency: "EUR",
      listingDate: null,
    });
    const detail = await getOfferDetail(userId, collectionId, id);
    assert.equal(detail?.name, "Mi 12 Mercury");
    // The target platform has no description / note template, so the clone gets neither.
    assert.equal(detail?.description, null);
    assert.equal(detail?.privateNote, null);
  });

  describe("a title given on the New offer form (#1794)", () => {
    async function offerTitled(platformId: string, name: string | undefined, seedItemIds: string[]) {
      return createOffer(
        userId,
        collectionId,
        { platformId, url: null, price: "5.00", currency: "EUR", listingDate: null, name },
        { seedItemIds }
      );
    }

    it("prefills exactly the title an untouched form creates", async () => {
      const preview = await previewNewOfferTitle(userId, collectionId, fullPlatformId, [mercuryId, venusId]);
      const offerId = await offerTitled(fullPlatformId, undefined, [mercuryId, venusId]);
      assert.equal(preview, "Mi 12-13 Mercury / Venus");
      assert.equal((await getOfferDetail(userId, collectionId, offerId))?.name, preview);
      assert.equal((await getOfferDetail(userId, collectionId, offerId))?.edited.name, false);
      // No template, no copies: nothing to prefill, as there is nothing generated on creation either.
      assert.equal(await previewNewOfferTitle(userId, collectionId, noTemplatePlatformId, [mercuryId]), null);
      assert.equal(await previewNewOfferTitle(userId, collectionId, fullPlatformId, []), null);
    });

    it("keeps a typed title as the collector's, through later composition changes", async () => {
      const offerId = await offerTitled(fullPlatformId, "My own title", [mercuryId]);
      assert.equal((await getOfferDetail(userId, collectionId, offerId))?.name, "My own title");
      assert.equal((await getOfferDetail(userId, collectionId, offerId))?.edited.name, true);
      await addOfferSet(userId, collectionId, offerId, [venusId]);
      assert.equal((await getOfferDetail(userId, collectionId, offerId))?.name, "My own title");
    });

    it("saves a cleared title empty, even where the creation re-renders for {offerUrl}", async () => {
      const linkedPlatformId = (
        await prisma.platform.create({
          data: {
            collectionId,
            name: "Linked",
            platformCurrency: "EUR",
            titleTemplate: "{catalog} {name}",
            descriptionTemplate: "{name} — {offerUrl}",
          },
        })
      ).id;
      const offerId = await offerTitled(linkedPlatformId, "", [mercuryId]);
      const detail = await getOfferDetail(userId, collectionId, offerId);
      assert.equal(detail?.name, null);
      assert.equal(detail?.edited.name, false);
      // The description, which the re-render once the offer has its id is for, is still written.
      assert.match(detail?.description ?? "", /^Mercury/);
    });
  });
});
