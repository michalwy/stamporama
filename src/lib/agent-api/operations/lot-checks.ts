import "server-only";
import {
  getLotCheck,
  listLotChecks,
  updateLotCheck,
  updateLotCheckStamp,
  type LotCheckView,
} from "../../ai-suggestions/lot-check";
import { assessLot, type LotEntry } from "../../ai-suggestions/lot-check-assess";
import { findInCatalogue, type FoundStamp } from "../../ai-suggestions/lot-check-catalogue";
import { MAX_LOT_CHECKS_KEPT, readStampText } from "../../ai-suggestions/lot-check-rules";
import { COMMON_CURRENCIES } from "../../currencies";
import { parseAuctionAmount } from "../auction-writes";
import { compact } from "../collection-reads";
import { invalidRequest, notFound } from "../errors";
import { listResponse, parseListWindow } from "../list";
import {
  MAX_JUDGED_STAMPS,
  agentLotEntry,
  agentLotTotals,
  parseEntryChange,
  parseSeenStamp,
  type SeenStampSpec,
} from "../lot-check-reads";
import { optionalString, requiredString, stringList } from "../params";
import { agentPhotoUrl } from "../photo-url";
import type { Operation, OperationContext, ParameterSpec, ParsedParams } from "../types";
import { resolveVocabularyValue } from "../vocabulary";
import { resolveStampRefsEach, type StampRefAnswer } from "./stamp-refs";
import { readCollectionVocabulary } from "./vocabulary";

// **Is this lot worth buying?** for the assistant (#3815; ADR-0089 §18). It looks at a picture itself and
// sends what it sees (`judge_lot`), or it opens the checks the collector made on a phone and puts a stamp
// right. Both are judged by `assessLot`, the function the screens call, so the answers are theirs.
//
// **Nothing here asks the app's AI to read a photo**: that costs the collector money by their own key, and
// an assistant that can see the photo does not need it. Starting a check and deleting one stay the
// collector's too.

const AS_SEEN = "as seen";

const TERMS_PARAMETERS: readonly ParameterSpec[] = [
  { name: "price", in: "body", type: "string", required: false, description: 'What is asked for the whole lot, "25.00". Without it the answer says what the lot is worth and gives no verdict on a price.' },
  { name: "currency", in: "body", type: "string", required: false, description: "The price's currency, and the one every figure is answered in. The collection's base currency when left out." },
  { name: "condition", in: "body", type: "string", required: false, description: `The condition all the stamps are judged in, a name from \`get_collection_vocabulary\`. \`${AS_SEEN}\`, the default, goes by each stamp's postmark and says where the grade decides.` },
];

/** The price, currency and condition as sent; a key is absent when nothing was sent for it. */
async function readTerms(context: OperationContext, params: ParsedParams) {
  const vocabulary = await readCollectionVocabulary(context);
  const [price, currency, condition] = ["price", "currency", "condition"].map((name) => optionalString(params, name));
  const wanted = currency?.trim().toUpperCase();
  if (wanted !== undefined && !(COMMON_CURRENCIES as readonly string[]).includes(wanted)) {
    throw invalidRequest(`"${currency}" is not a currency this app takes.`, COMMON_CURRENCIES);
  }
  const conditions = vocabulary.conditions.filter((c) => !c.priceOnly);
  return {
    baseCurrency: vocabulary.baseCurrency,
    conditionName: (id: string | null) => (id === null ? AS_SEEN : (conditions.find((c) => c.id === id)?.name ?? AS_SEEN)),
    ...(price === null ? {} : { amount: price.toLowerCase() === "none" ? null : Number(parseAuctionAmount(price, "price")) }),
    ...(wanted === undefined ? {} : { currency: wanted }),
    ...(condition === null
      ? {}
      : {
          conditionId:
            condition.trim().toLowerCase() === AS_SEEN
              ? null
              : resolveVocabularyValue(condition, conditions, { vocabulary: "condition", parameter: "condition" }),
        }),
  };
}

/** What one stamp of the picture is taken for, before it is judged. */
function entryOf(spec: SeenStampSpec, id: string, named: StampRefAnswer | undefined, found: FoundStamp | undefined): LotEntry {
  const base = { id, photoId: String(spec.photo), postmark: spec.postmark, doubt: null, countedApart: false, leftOut: false };
  if (named) {
    const stampId = "stampId" in named ? named.stampId : null;
    const candidateIds = "accepted" in named ? (named.accepted ?? []) : [];
    return { ...base, stampId, candidateIds, sure: stampId !== null, chosenByHand: stampId !== null, notCollected: false };
  }
  const settled = found?.settled ?? null;
  return {
    ...base,
    stampId: settled,
    candidateIds: settled === null ? (found?.families.map((f) => f.rootId) ?? []) : [],
    sure: settled !== null,
    chosenByHand: false,
    notCollected: found?.notCollected ?? false,
  };
}

export async function judgeLot(context: OperationContext, params: ParsedParams) {
  const entries = stringList(params, "stamps");
  if (entries.length === 0) throw invalidRequest('"stamps" is empty. Send each stamp of the lot as one entry.');
  if (entries.length > MAX_JUDGED_STAMPS) {
    throw invalidRequest(`One call takes at most ${MAX_JUDGED_STAMPS} stamps and ${entries.length} were sent. Send the rest in another.`);
  }
  const specs = entries.map((entry, i) => parseSeenStamp(entry, i + 1));
  const terms = await readTerms(context, params);
  const described = specs.filter((spec) => spec.stamp === null);
  const [named, found] = await Promise.all([
    resolveStampRefsEach(context, specs.flatMap((spec) => spec.stamp ?? [])),
    described.length === 0 ? [] : findInCatalogue(context.collectionId, described.map((spec) => ({ ...spec, sure: true }))),
  ]);
  const answerOf = (spec: SeenStampSpec) => (spec.stamp === null ? undefined : named.get(spec.stamp.trim()));
  const taken = specs.map((spec, i) => entryOf(spec, String(i + 1), answerOf(spec), found[described.indexOf(spec)]));
  const answer = await assessLot(context.ownerId, context.collectionId, {
    amount: terms.amount ?? null,
    currency: terms.currency ?? terms.baseCurrency,
    conditionId: terms.conditionId ?? null,
    entries: taken,
  });
  return {
    condition: terms.conditionName(terms.conditionId ?? null),
    ...agentLotTotals(answer),
    stamps: specs.map((spec, i) => {
      const judged = answer.entries[i];
      const { stampId, candidateIds } = taken[i];
      const refused = answerOf(spec);
      return agentLotEntry(judged, {
        photo: spec.photo,
        position: i + 1,
        seen: spec.stamp ?? readStampText(spec),
        stamp: stampId === null ? null : (answer.stamps.get(stampId) ?? null),
        candidates: candidateIds.flatMap((id) => answer.stamps.get(id) ?? []),
        sameAs: judged.sameAs === null ? undefined : `stamp ${judged.sameAs}`,
        note: refused && "reason" in refused ? refused.reason : undefined,
      });
    }),
  };
}

const CHECK_ID_PARAMETER: ParameterSpec = {
  name: "checkId",
  in: "path",
  type: "string",
  required: true,
  description: "The check, by the id `list_lot_checks` gives.",
};

async function openCheck(context: OperationContext, checkId: string): Promise<LotCheckView> {
  const check = await getLotCheck(context.ownerId, context.collectionId, checkId);
  if (!check) throw notFound(`No lot check "${checkId}" is in this collection. \`list_lot_checks\` lists the ones kept.`);
  return check;
}

function agentLotCheck(context: OperationContext, check: LotCheckView, conditionName: (id: string | null) => string) {
  const photoNo = new Map(check.photos.map((p) => [p.id, p.position]));
  const placeOf = new Map(check.stamps.map((s) => [s.id, `photo ${photoNo.get(s.checkPhotoId)}, stamp ${s.position}`]));
  return compact({
    checkId: check.id,
    createdAt: check.createdAt,
    condition: conditionName(check.conditionId),
    stillReading: check.reading || undefined,
    purchaseId: check.purchaseId ?? undefined,
    photos: check.photos.map((p) =>
      compact({
        photo: p.position,
        status: p.status,
        message: p.message ?? undefined,
        url: p.photoId === null ? undefined : agentPhotoUrl(context.collectionId, p.photoId),
      })
    ),
    ...agentLotTotals(check),
    stamps: check.stamps.map((s) => ({
      entry: s.id,
      ...agentLotEntry(s, { ...s, photo: photoNo.get(s.checkPhotoId)!, sameAs: s.sameAs === null ? undefined : placeOf.get(s.sameAs) }),
    })),
  });
}

async function readLotCheck(context: OperationContext, params: ParsedParams) {
  const { conditionName } = await readTerms(context, {});
  return agentLotCheck(context, await openCheck(context, requiredString(params, "checkId")), conditionName);
}

async function correctLotCheck(context: OperationContext, params: ParsedParams) {
  const checkId = requiredString(params, "checkId");
  const changes = stringList(params, "stamps").map((entry, i) => parseEntryChange(entry, i + 1));
  const { conditionName, baseCurrency: _baseCurrency, ...terms } = await readTerms(context, params);
  void _baseCurrency;
  if (changes.length === 0 && Object.keys(terms).length === 0) {
    throw invalidRequest('Nothing to change was sent. Send "price", "currency", "condition" or "stamps".');
  }
  const check = await openCheck(context, checkId);
  const known = new Set(check.stamps.map((s) => s.id));
  const strangers = changes.filter((c) => !known.has(c.entry)).map((c) => c.entry);
  if (strangers.length > 0) {
    throw invalidRequest(`This check has no stamp ${strangers.join(", ")}. \`get_lot_check\` gives each stamp's \`entry\`. Nothing was changed.`);
  }
  const named = await resolveStampRefsEach(context, changes.flatMap((c) => c.stamp ?? []));
  const stampIds = changes.map((change) => {
    if (!change.stamp) return change.stamp;
    const answer = named.get(change.stamp.trim());
    if (answer && "stampId" in answer) return answer.stampId;
    throw invalidRequest(`"${change.stamp}": ${answer?.reason ?? "no such stamp."} Nothing was changed.`, answer?.accepted);
  });
  const { ownerId, collectionId } = context;
  if (Object.keys(terms).length > 0) await updateLotCheck(ownerId, collectionId, checkId, terms);
  for (const [i, { entry, leftOut, countedApart }] of changes.entries()) {
    await updateLotCheckStamp(ownerId, collectionId, entry, { stampId: stampIds[i], leftOut, countedApart });
  }
  return agentLotCheck(context, await openCheck(context, checkId), conditionName);
}

const STAMPS_ANSWER =
  "`counts` (each stamp of the lot once: `wanted`, `better` than the copy held, to `check`, `notNeeded`), `price` (`answer`: whether the price asked is worth it; `worthOfNeeded`: the wanted and better ones together; `worthOfWhole`: every recognised stamp; `worthOfToCheck`: of that, the ones to check; `walkAway`: the most the collector's own band pays for the whole lot; `high` beside `low` where a grade or variant is open; `stampsWithoutValue`) and `stamps`, each with its `photo` and `position`, its `group`, the `reason` where there is something to check, what was `seen`, the `stamp` it is taken for with its `colnect` link, `couldBe` where the picture does not settle it, what the goal says (`goal`, `goalSays`), the `conditions` it was judged in, its `value`, and `sameAs` when it is another photo's stamp seen again and so not counted twice";

export const judgeLotOperation: Operation = {
  name: "judge_lot",
  method: "POST",
  path: "/lot-checks/judge",
  description:
    "Say whether a lot of stamps somebody offers is worth buying: which of them the collector's goals want, which are better than the copy held, which need a look, which are not needed, and how the price asked compares with what they are worth. Use it when the collector shows you a photo of stamps, or a seller's list: look at the picture yourself, and send every stamp on it. Name a stamp by its catalogue number only when the picture or the list shows one. Otherwise describe what is printed on it and the app looks it up; where several fit it answers `couldBe`, so compare those with the picture and ask again with `stamp`. A watermark, the gum and most shades cannot be seen on a photo: pass that on to the collector as something to check, never as settled. It reads the collection and changes nothing.",
  writes: false,
  parameters: [
    {
      name: "stamps",
      in: "body",
      type: "string[]",
      required: true,
      description: `The lot's stamps in order, up to ${MAX_JUDGED_STAMPS}, one entry each and the same stamp twice when there are two. An entry is \`name=value\` pairs separated by \`;\`: \`area=Danzig; value=10 Pf; year=1923; design=coat of arms; colour=red; postmark=seen; photo=1\`. \`stamp\` names it outright (an id, \`st 123\`, or a catalogue number such as \`Mi 123a\`). Otherwise: \`area\` (its country, an area's name from \`get_collection_vocabulary\` where there is one), \`value\` (the face value as printed), \`year\`, \`overprint\`, \`design\`, \`colour\` and \`number\` (its Michel number where you are sure of it). \`postmark\` is \`seen\`, \`none\` or \`unclear\`, and \`photo\` says which photo it is on, so that a stamp on two photos counts once.`,
    },
    ...TERMS_PARAMETERS,
  ],
  result: { kind: "object", description: `\`condition\`, ${STAMPS_ANSWER}. \`note\` says why a \`stamp\` you named is none or more than one.` },
  handler: judgeLot,
};

export const lotChecksOperations: readonly Operation[] = [
  judgeLotOperation,
  {
    name: "list_lot_checks",
    method: "GET",
    path: "/lot-checks",
    description: `List the lots the collector checked from photos ("Worth buying?"), newest first. The app keeps the last ${MAX_LOT_CHECKS_KEPT}. Open one with \`get_lot_check\`.`,
    writes: false,
    parameters: [],
    result: {
      kind: "list",
      description:
        "Each check's `checkId`, `createdAt`, the price `asked` and its `currency`, how many `photos` and `stamps` it has, `stillReading` while a photo is being read, and `purchaseId` once the lot became a purchase.",
    },
    handler: async (context, params) => {
      const window = parseListWindow(params);
      const all = await listLotChecks(context.ownerId, context.collectionId);
      const page = all.slice(window.offset, window.offset + window.limit).map((c) =>
        compact({
          checkId: c.id,
          createdAt: c.createdAt,
          asked: c.asked ?? undefined,
          currency: c.currency,
          photos: c.photos,
          stamps: c.stamps,
          stillReading: c.reading || undefined,
          purchaseId: c.purchaseId ?? undefined,
        })
      );
      return listResponse(page, all.length, window);
    },
  },
  {
    name: "get_lot_check",
    method: "GET",
    path: "/lot-checks/{checkId}",
    description:
      "Open one lot the collector checked from photos: what the app read on each photo, what each stamp is to the collector, and whether the price is worth it. It is worked out now, so a copy bought since is in it. Use it to go through the stamps to check with the collector; put one right with `update_lot_check`.",
    writes: false,
    parameters: [CHECK_ID_PARAMETER],
    result: {
      kind: "object",
      description: `\`checkId\`, \`createdAt\`, \`condition\`, the \`photos\` (\`status\`: \`reading\`, \`done\`, \`no_answer\` or \`failed\`, with a \`message\`, and the photo's \`url\`), ${STAMPS_ANSWER}. \`entry\` is what \`update_lot_check\` names a stamp by; \`leftOut\` and \`countedApart\` are the collector's own corrections.`,
    },
    handler: readLotCheck,
  },
  {
    name: "update_lot_check",
    method: "PATCH",
    path: "/lot-checks/{checkId}",
    description:
      "Correct a lot the collector checked from photos: the price asked, its currency, the condition the stamps are judged in, or a stamp the app took for another. Change a stamp only on the collector's word or when its photo plainly shows it. It answers with the whole check as it stands after.",
    writes: true,
    parameters: [
      CHECK_ID_PARAMETER,
      ...TERMS_PARAMETERS.map((p) => (p.name === "price" ? { ...p, description: 'What is asked for the whole lot, "25.00", or `none` to take the price away.' } : p)),
      {
        name: "stamps",
        in: "body",
        type: "string[]",
        required: false,
        description:
          "The stamps to put right, one entry each: `entry=<its id>` with any of `stamp=st 123` (the stamp it is; `none` when the catalogue has no such stamp), `left_out=yes` (not part of the lot, counted nowhere) and `counted_apart=yes` (another copy than the one on the other photo).",
      },
    ],
    result: { kind: "object", description: "The check, as `get_lot_check` answers it." },
    handler: correctLotCheck,
  },
];
