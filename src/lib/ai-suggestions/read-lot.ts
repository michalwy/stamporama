import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { OperationContext } from "../agent-api/types";
import { tokenUsageOf } from "./access";
import { NO_TOKENS, addTokenUsage, requestCostMicroUsd, type AiTokenUsage } from "./models";
import { areaPaths, providerTools, runTool, type ReadState } from "./read-tile";
import { tileAreasText, readProgressText } from "./shortlist-rules";
import {
  LOT_LAST_TURN_TEXT,
  LOT_SYSTEM_PROMPT,
  LOT_TOOLS,
  MAX_LOT_TURNS,
  READING_LOT_TEXT,
  SUBMIT_LOT_TOOL,
  checkLotRead,
  maxLotCostMicroUsd,
  type CheckedLotRead,
  type LotGrade,
  type LotPhoto,
} from "./lot-read-rules";

// One auction lot, read by the model (#3266; ADR-0089 §11). The conversation is the tile read's
// (`read-tile.ts`): the same catalogue tools, answered by the Assistant's own operations in-process
// with the collection's context, so the model sees what the Assistant sees and can write nothing.
// What differs is what it is shown — the seller's description and the lot's photos — and the answer
// it gives: proposed lines, checked against what it was shown before anyone sees them.

const MAX_TOKENS = 12_000;

export type LotReadResult =
  | ({ kind: "answer"; photosDropped: boolean } & CheckedLotRead)
  | { kind: "no_answer"; why: "turns" | "cost" | "refusal" | "cut_short" }
  | { kind: "error"; error: unknown };

export interface LotRead {
  result: LotReadResult;
  usage: AiTokenUsage;
  costMicroUsd: number;
  turns: number;
}

function photoBlock(photo: LotPhoto): Anthropic.ImageBlockParam {
  return photo.kind === "url"
    ? { type: "image", source: { type: "url", url: photo.url } }
    : { type: "image", source: { type: "base64", media_type: photo.mediaType, data: photo.data } };
}

/**
 * A request with the page's photo addresses turned away as a bad request: most likely the provider
 * could not fetch a picture — a marketplace's picture server that refuses it, a picture gone since
 * the page loaded. Told by the SDK's error type, never by the message's wording (as
 * `provider-errors.ts`). The read is then made once more without those photos, rather than not at
 * all; a request that is bad for another reason fails the second time too, and is reported then.
 */
function isPhotoFetchError(err: unknown): boolean {
  return err instanceof Anthropic.BadRequestError;
}

/**
 * Read one lot. Never throws for the provider: a failed request comes back as `error`, with the
 * tokens spent before it, so the ledger is right whatever happened.
 */
export async function readLot(input: {
  client: Anthropic;
  model: string;
  context: OperationContext;
  /** The lot as the first message states it (`lotIntroText`). */
  intro: string;
  photos: readonly LotPhoto[];
  grades: readonly LotGrade[];
  onProgress?: (text: string) => void;
}): Promise<LotRead> {
  const { client, model } = input;
  input.onProgress?.(READING_LOT_TEXT);
  const areas = await areaPaths(input.context.collectionId);
  const state: ReadState = { context: input.context, areas, seen: new Map(), ruledOut: new Set(), viewed: new Set() };
  const system: Anthropic.TextBlockParam[] = [{ type: "text", text: LOT_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }];
  const tools = providerTools(LOT_TOOLS);

  const opening = (photos: readonly LotPhoto[], intro: string): Anthropic.MessageParam => ({
    role: "user",
    content: [
      { type: "text", text: tileAreasText(areas.map((a) => a.path)), cache_control: { type: "ephemeral" } },
      { type: "text", text: intro },
      ...photos.map(photoBlock),
    ],
  });
  let photosDropped = false;
  const messages: Anthropic.MessageParam[] = [opening(input.photos, input.intro)];

  let usage = NO_TOKENS;
  let costMicroUsd = 0;
  let turns = 0;
  const done = (result: LotReadResult): LotRead => ({ result, usage, costMicroUsd, turns });

  for (let turn = 1; turn <= MAX_LOT_TURNS; turn++) {
    let response: Anthropic.Message;
    try {
      response = await client.messages.create({
        model,
        max_tokens: MAX_TOKENS,
        system,
        tools,
        messages,
        cache_control: { type: "ephemeral" },
        output_config: { effort: "medium" },
      });
    } catch (error) {
      if (turn === 1 && !photosDropped && input.photos.some((p) => p.kind === "url") && isPhotoFetchError(error)) {
        photosDropped = true;
        const kept = input.photos.filter((p) => p.kind === "base64");
        messages[0] = opening(kept, `${input.intro}\nThe page's photos could not be fetched; read the description.`);
        turn--;
        continue;
      }
      return done({ kind: "error", error });
    }
    turns++;
    const spent = tokenUsageOf(response.usage);
    usage = addTokenUsage(usage, spent);
    costMicroUsd += requestCostMicroUsd(model, spent);

    if (response.stop_reason === "refusal") return done({ kind: "no_answer", why: "refusal" });
    if (response.stop_reason === "max_tokens") return done({ kind: "no_answer", why: "cut_short" });
    // Tools run only at `tool_use`, as in a tile read (`takeTileTurn`, #3439).
    if (response.stop_reason !== "tool_use" && response.stop_reason !== "end_turn") {
      return done({ kind: "no_answer", why: "cut_short" });
    }

    const uses = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    const submit = uses.find((u) => u.name === SUBMIT_LOT_TOOL.name);
    if (submit) {
      return done({ kind: "answer", photosDropped, ...checkLotRead(submit.input, state.seen, input.grades) });
    }
    if (turn === MAX_LOT_TURNS) break;
    if (costMicroUsd >= maxLotCostMicroUsd(model)) return done({ kind: "no_answer", why: "cost" });

    messages.push({ role: "assistant", content: response.content });
    const progress = readProgressText(uses);
    if (progress) input.onProgress?.(progress);
    const answers = await Promise.all(uses.map((use) => runTool(state, use)));
    const reply: Anthropic.ContentBlockParam[] = uses.map((use, i) => ({
      type: "tool_result",
      tool_use_id: use.id,
      content: answers[i],
    }));
    if (uses.length === 0) reply.push({ type: "text", text: "Answer with submit_lot." });
    if (turn === MAX_LOT_TURNS - 1) reply.push({ type: "text", text: LOT_LAST_TURN_TEXT });
    messages.push({ role: "user", content: reply });
  }
  return done({ kind: "no_answer", why: "turns" });
}
