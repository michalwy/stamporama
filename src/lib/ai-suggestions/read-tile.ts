import "server-only";
import type Anthropic from "@anthropic-ai/sdk";
import { prisma } from "../db";
import { ApiError } from "../agent-api/errors";
import { listIssuesOperation } from "../agent-api/operations/issue-list";
import { getScanTileImageOperation, getStampImagesOperation } from "../agent-api/operations/scan-tiles";
import { listStampsOperation } from "../agent-api/operations/stamp-list";
import { ImageAnswer, type OperationContext, type ParsedParams } from "../agent-api/types";
import type { AgentStampListRow } from "../agent-api/collection-reads";
import type { AgentIssueListRow } from "../agent-api/issue-list-reads";
import type { ListResponse } from "../agent-api/list";
import { tokenUsageOf } from "./access";
import { NO_TOKENS, addTokenUsage, requestCostMicroUsd, type AiTokenUsage } from "./models";
import {
  AI_BROWSE_ISSUES,
  AI_BROWSE_STAMPS_PER_ISSUE,
  AI_SEARCH_ROWS,
  AI_STAMP_EDGE,
  AI_SYSTEM_PROMPT,
  AI_TILE_EDGE,
  AI_TOOLS,
  AI_VIEW_STAMPS,
  AI_VIEW_STAMPS_PER_TILE,
  BROWSE_TOOL,
  LAST_TURN_TEXT,
  MAX_AI_AREAS,
  MAX_AI_TURNS,
  SEARCH_TOOL,
  SUBMIT_TOOL,
  VIEW_TOOL,
  areaPathsInOrder,
  browseIssueLine,
  checkShortlist,
  maxTileCostMicroUsd,
  normalizeRef,
  resolveAreaPath,
  tileIntroText,
  type AiAreaPath,
  type AiShortlistRow,
} from "./shortlist-rules";

// One tile, read by the model (#3181; ADR-0089). The model is given the tile's picture and four
// tools over the collector's own catalogue — search it, browse its issues (#3187), look at its
// pictures, give the answer — and they are the Assistant's own operations (`list_stamps`,
// `list_issues`, `get_stamp_images`), called in-process with the collection's context, so what the
// model can see is exactly what the Assistant can. It can write nothing: its answer comes back here,
// is checked against what it was shown, and only then does the queue put it on the tile.

/** Room for the model's thinking and its answer in one turn. */
const MAX_TOKENS = 8_000;

export type TileReadResult =
  | { kind: "answer"; rows: AiShortlistRow[]; readout: string; dropped: number }
  | { kind: "no_answer"; why: "turns" | "cost" | "refusal" | "cut_short" }
  | { kind: "error"; error: unknown };

export interface TileRead {
  result: TileReadResult;
  usage: AiTokenUsage;
  costMicroUsd: number;
  /** Requests made — each turn is one. */
  turns: number;
}

/** The tools as the provider takes them. */
function providerTools(): Anthropic.Tool[] {
  return AI_TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.input_schema as Anthropic.Tool.InputSchema,
    ...(tool.strict ? { strict: true } : {}),
  }));
}

/** Every area as its path, in the catalogue's own order (#3187). */
async function areaPaths(collectionId: string): Promise<AiAreaPath[]> {
  const rows = await prisma.collectionArea.findMany({
    where: { collectionId },
    select: { id: true, name: true, parentId: true, sortOrder: true },
  });
  return areaPathsInOrder(
    rows.map((r) => ({ id: r.id, name: r.name, parentId: r.parentId, position: r.sortOrder })),
    MAX_AI_AREAS
  );
}

/** What an operation's refusal tells the model, so it can correct itself. */
function refusalText(err: unknown): string {
  if (err instanceof ApiError) {
    const accepted = err.accepted ? ` Accepted: ${err.accepted.slice(0, 30).join("; ")}.` : "";
    return `${err.message}${accepted}`;
  }
  throw err;
}

function stampLine(row: AgentStampListRow, refOf: ReadonlyMap<string, string>): string {
  const parts = [`st ${row.stampNo}`];
  if (row.catalogNumbers.length > 0) parts.push(row.catalogNumbers.join(", "));
  if (row.issuedYear ?? row.issueYear) parts.push(String(row.issuedYear ?? row.issueYear));
  if (row.name) parts.push(row.name);
  const where = [row.area, row.issue].filter((p): p is string => Boolean(p)).join(" › ");
  if (where) parts.push(where);
  if (row.subtype) parts.push(row.subtype);
  if (row.issueFormat) parts.push(row.issueFormat);
  if (row.parentStampId) parts.push(`variant of ${refOf.get(row.parentStampId) ?? "another stamp"}`);
  if (row.hasVariants) parts.push("has variants");
  return parts.join(" · ");
}

interface ReadState {
  context: OperationContext;
  /** The areas the first message named, to read an area the model names by its path. */
  areas: readonly AiAreaPath[];
  /** Every ref the model was shown, normalised, to the stamp it names. */
  seen: Map<string, string>;
  ruledOut: ReadonlySet<string>;
  /** Stamps whose pictures were already sent, against the per-tile cap. */
  viewed: Set<string>;
}

async function runSearch(state: ReadState, input: Record<string, unknown>): Promise<Anthropic.ToolResultBlockParam["content"]> {
  const params: Record<string, string | number> = { limit: AI_SEARCH_ROWS };
  if (typeof input.text === "string" && input.text.trim() !== "") params.text = input.text.trim();
  if (typeof input.area === "string" && input.area.trim() !== "") params.area = areaParam(state, input.area);
  if (Number.isInteger(input.year_from)) params.year_from = input.year_from as number;
  if (Number.isInteger(input.year_to)) params.year_to = input.year_to as number;
  if (Object.keys(params).length === 1) return "Give at least one of text, area, year_from, year_to.";

  let page: ListResponse<AgentStampListRow>;
  try {
    page = (await listStampsOperation.handler(state.context, params as ParsedParams)) as ListResponse<AgentStampListRow>;
  } catch (err) {
    return refusalText(err);
  }
  const rows = page.items.filter((row) => !state.ruledOut.has(row.stampId));
  const hidden = page.items.length - rows.length;

  // A variant names the stamp it hangs under by its ref, which may not be on this page.
  const refOf = new Map<string, string>(page.items.map((row) => [row.stampId, `st ${row.stampNo}`]));
  const missing = [...new Set(rows.map((r) => r.parentStampId).filter((id): id is string => !!id && !refOf.has(id)))];
  if (missing.length > 0) {
    const parents = await prisma.stamp.findMany({
      where: { id: { in: missing }, collectionId: state.context.collectionId },
      select: { id: true, stampNo: true },
    });
    for (const p of parents) refOf.set(p.id, `st ${p.stampNo}`);
  }
  for (const row of rows) state.seen.set(normalizeRef(`st ${row.stampNo}`), row.stampId);

  if (rows.length === 0) {
    return hidden > 0
      ? "Only stamps the collector already ruled out for this piece match. Search another way."
      : "No stamp matches. Search another way: another word, a face value, the area alone or a span of years.";
  }
  const lines = rows.map((row) => stampLine(row, refOf));
  if (page.total > page.items.length) {
    lines.push(`${page.total} stamps match; these are the first ${page.items.length}. Narrow the search for the others.`);
  }
  if (hidden > 0) lines.push(`${hidden} the collector ruled out for this piece are left out.`);
  return lines.join("\n");
}

/** An area as the model named it — a path from the list, or its last part — as the operations take
 *  it: the area's id when the path says which, the words as written when it does not. */
function areaParam(state: ReadState, value: string): string {
  return resolveAreaPath(value, state.areas) ?? value.trim();
}

/**
 * The issues of an area in a span of years (#3187): for the stamps whose catalogue entry is an issue
 * title and a number, which no search by words reaches. Each issue names its first main stamps by
 * ref — shown, so the model may look at them and put them on the shortlist — and says which have no
 * catalogue picture, so a look is not spent on one. Nothing about the collector's copies.
 */
async function runBrowse(state: ReadState, input: Record<string, unknown>): Promise<Anthropic.ToolResultBlockParam["content"]> {
  if (typeof input.area !== "string" || input.area.trim() === "") return "Give an area from the list.";
  const params: Record<string, string | number | boolean> = {
    area: areaParam(state, input.area),
    limit: AI_BROWSE_ISSUES,
    include_numbers: true,
  };
  if (Number.isInteger(input.year_from)) params.year_from = input.year_from as number;
  if (Number.isInteger(input.year_to)) params.year_to = input.year_to as number;

  let page: ListResponse<AgentIssueListRow>;
  try {
    page = (await listIssuesOperation.handler(state.context, params as ParsedParams)) as ListResponse<AgentIssueListRow>;
  } catch (err) {
    return refusalText(err);
  }
  if (page.items.length === 0) return "No issue matches. Try the country itself, or a wider span of years.";

  const mainOf = (row: AgentIssueListRow) =>
    (row.stamps ?? []).filter((st) => !st.isVariant && !state.ruledOut.has(st.stampId));
  const named = page.items.flatMap((row) => mainOf(row).slice(0, AI_BROWSE_STAMPS_PER_ISSUE));
  const photos = await prisma.photo.findMany({
    where: { stampId: { in: named.map((st) => st.stampId) } },
    select: { stampId: true },
    distinct: ["stampId"],
  });
  const pictured = new Set(photos.map((p) => p.stampId));
  for (const st of named) state.seen.set(normalizeRef(`st ${st.stampNo}`), st.stampId);

  const lines = page.items.map((row) =>
    browseIssueLine({
      issueNo: row.issueNo,
      year: row.year,
      area: row.area,
      name: row.name,
      catalogRanges: row.catalogRanges,
      mainStamps: mainOf(row).map((st) => ({
        stampNo: st.stampNo,
        catalogNumbers: st.catalogNumbers,
        picture: pictured.has(st.stampId),
      })),
      variants: (row.stamps ?? []).filter((st) => st.isVariant).length,
    })
  );
  if (page.total > page.items.length) {
    lines.push(`${page.total} issues match; these are the oldest ${page.items.length}. Narrow the years for the others.`);
  }
  lines.push("Look at a stamp by its ref; search an issue's name to see all of its stamps.");
  return lines.join("\n");
}

async function runView(state: ReadState, input: Record<string, unknown>): Promise<Anthropic.ToolResultBlockParam["content"]> {
  const refs = Array.isArray(input.refs) ? input.refs.filter((r): r is string => typeof r === "string") : [];
  const known: { ref: string; stampId: string }[] = [];
  const unknown: string[] = [];
  for (const ref of refs) {
    const stampId = state.seen.get(normalizeRef(ref));
    if (stampId && !known.some((k) => k.stampId === stampId)) known.push({ ref, stampId });
    else if (!stampId) unknown.push(ref);
  }
  const content: (Anthropic.TextBlockParam | Anthropic.ImageBlockParam)[] = [];
  if (unknown.length > 0) {
    content.push({ type: "text", text: `Not from a search, so not shown: ${unknown.join(", ")}.` });
  }
  // A stamp already looked at is shown again without counting twice; a new one only while the
  // tile's allowance lasts.
  const room = Math.max(0, AI_VIEW_STAMPS_PER_TILE - state.viewed.size);
  const fresh = known.filter((k) => !state.viewed.has(k.stampId)).slice(0, room);
  const shown = known.filter((k) => state.viewed.has(k.stampId) || fresh.includes(k)).slice(0, AI_VIEW_STAMPS);
  if (known.length > shown.length) {
    content.push({
      type: "text",
      text:
        room === 0
          ? `You have looked at the ${AI_VIEW_STAMPS_PER_TILE} stamps one piece allows. Answer from what you have seen.`
          : `One look shows at most ${AI_VIEW_STAMPS} stamps; the rest were left out.`,
    });
  }
  for (const k of shown) state.viewed.add(k.stampId);
  if (shown.length === 0) {
    if (content.length === 0) content.push({ type: "text", text: "Name the stamps to look at by their ref." });
    return content;
  }
  let answer: unknown;
  try {
    answer = await getStampImagesOperation.handler(state.context, {
      stamps: shown.map((k) => k.stampId),
      max_edge: AI_STAMP_EDGE,
    });
  } catch (err) {
    content.push({ type: "text", text: refusalText(err) });
    return content;
  }
  if (!(answer instanceof ImageAnswer)) return [...content, { type: "text", text: "No pictures." }];
  const stamps = (answer.caption.stamps ?? []) as { picture?: boolean }[];
  let next = 0;
  stamps.forEach((stamp, i) => {
    const ref = shown[i]?.ref ?? "";
    if (!stamp.picture) {
      content.push({ type: "text", text: `${ref}: no catalogue picture.` });
      return;
    }
    const picture = answer.pictures[next++];
    if (!picture) return;
    content.push({ type: "text", text: picture.label ?? ref });
    content.push({
      type: "image",
      source: { type: "base64", media_type: picture.mimeType as Anthropic.Base64ImageSource["media_type"], data: picture.data },
    });
  });
  return content;
}

/**
 * Read one tile. Never throws for the provider: a failed request comes back as `error`, with the
 * tokens spent before it, so the ledger is right whatever happened.
 */
export async function readTile(input: {
  client: Anthropic;
  model: string;
  context: OperationContext;
  tileId: string;
  ruledOut: ReadonlySet<string>;
}): Promise<TileRead> {
  const { client, model } = input;
  const areas = await areaPaths(input.context.collectionId);
  const state: ReadState = { context: input.context, areas, seen: new Map(), ruledOut: input.ruledOut, viewed: new Set() };

  const tileAnswer = await getScanTileImageOperation.handler(input.context, {
    tile_id: input.tileId,
    side: "front",
    max_edge: AI_TILE_EDGE,
  });
  if (!(tileAnswer instanceof ImageAnswer) || tileAnswer.pictures.length === 0) {
    throw new Error("The tile has no front picture.");
  }
  const picture = tileAnswer.pictures[0];
  const boxMm = (tileAnswer.caption.boxMm ?? null) as { width: number; height: number } | null;

  // The instructions (and the tools before them) are the same for every tile, so they end in a cache
  // breakpoint; the top-level one caches each turn of this tile's conversation for the next turn.
  const system: Anthropic.TextBlockParam[] = [
    { type: "text", text: AI_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
  ];
  const tools = providerTools();
  const messages: Anthropic.MessageParam[] = [
    {
      role: "user",
      content: [
        { type: "text", text: tileIntroText({ boxMm, areas: areas.map((a) => a.path) }) },
        {
          type: "image",
          source: { type: "base64", media_type: picture.mimeType as Anthropic.Base64ImageSource["media_type"], data: picture.data },
        },
      ],
    },
  ];

  let usage = NO_TOKENS;
  let costMicroUsd = 0;
  let turns = 0;
  const done = (result: TileReadResult): TileRead => ({ result, usage, costMicroUsd, turns });

  for (let turn = 1; turn <= MAX_AI_TURNS; turn++) {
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
      return done({ kind: "error", error });
    }
    turns = turn;
    const spent = tokenUsageOf(response.usage);
    usage = addTokenUsage(usage, spent);
    costMicroUsd += requestCostMicroUsd(model, spent);

    if (response.stop_reason === "refusal") return done({ kind: "no_answer", why: "refusal" });
    if (response.stop_reason === "max_tokens") return done({ kind: "no_answer", why: "cut_short" });

    const uses = response.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    const submit = uses.find((u) => u.name === SUBMIT_TOOL.name);
    if (submit) return done({ kind: "answer", ...checkShortlist(submit.input, state.seen, state.ruledOut) });
    if (turn === MAX_AI_TURNS) break;
    if (costMicroUsd >= maxTileCostMicroUsd(model)) return done({ kind: "no_answer", why: "cost" });

    // Every block back as it came — thinking included — and every tool call answered.
    messages.push({ role: "assistant", content: response.content });
    const reply: Anthropic.ContentBlockParam[] = [];
    for (const use of uses) {
      const args = (use.input && typeof use.input === "object" ? use.input : {}) as Record<string, unknown>;
      const content =
        use.name === SEARCH_TOOL.name
          ? await runSearch(state, args)
          : use.name === BROWSE_TOOL.name
            ? await runBrowse(state, args)
            : use.name === VIEW_TOOL.name
              ? await runView(state, args)
              : `There is no tool called ${use.name}.`;
      reply.push({ type: "tool_result", tool_use_id: use.id, content });
    }
    if (uses.length === 0) reply.push({ type: "text", text: "Answer with submit_shortlist." });
    if (turn === MAX_AI_TURNS - 1) reply.push({ type: "text", text: LAST_TURN_TEXT });
    messages.push({ role: "user", content: reply });
  }
  return done({ kind: "no_answer", why: "turns" });
}
