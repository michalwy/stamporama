import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

// The AI provider, as a server several processes of the app reach (#3452): its Message Batches API and
// single messages, answering every request the way the tile read and the catalogue fill expect. What it
// was sent is kept, so a test can say that nothing was sent, or paid for, twice.

const PROVIDER = "https://api.anthropic.com";

/** Send this process's requests for the provider to `url` instead. Returns what undoes it. */
export function reachProviderAt(url: string): () => void {
  const real = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const asked = String(input instanceof Request ? input.url : input);
    if (!asked.startsWith(PROVIDER)) throw new Error(`Only the provider is reached here, not ${asked}`);
    return real(url + asked.slice(PROVIDER.length), init);
  }) as typeof fetch;
  return () => void (globalThis.fetch = real);
}

interface Params {
  model: string;
  tools?: unknown[];
  messages: { role: string; content: unknown }[];
}

export interface TakenBatch {
  id: string;
  requests: { custom_id: string; params: Params }[];
  createdAt: Date;
}

/** What happens to a request that would cost money. `taken` is whether the provider did take it. */
export interface Reply {
  taken: boolean;
  /** `yes` answers it, `hold` never does and leaves the connection open, `drop` closes it, and a number
   *  is the error it is refused with. */
  answer: "yes" | "hold" | "drop" | number;
}

const TAKEN: Reply = { taken: true, answer: "yes" };

/** The read's tool loop in two turns: one search, then a shortlist of nothing. */
function contentFor(params: Params): unknown[] {
  if (!params.tools) {
    const answer = { denomination: "10 Mk", color: "", design: "A rider", inscriptions: "POCZTA POLSKA", readout: "A rider." };
    return [{ type: "text", text: JSON.stringify(answer) }];
  }
  const turn = params.messages.filter((m) => m.role === "assistant").length + 1;
  const tool = (name: string, input: unknown) => ({ type: "tool_use", id: `t${turn}`, name, input });
  return [turn === 1 ? tool("search_catalogue", { text: "Birds" }) : tool("submit_shortlist", { reads: "A bird.", candidates: [] })];
}

const messageFor = (params: Params) => ({
  id: "msg_test",
  type: "message",
  role: "assistant",
  model: params.model,
  content: contentFor(params),
  stop_reason: params.tools ? "tool_use" : "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 2000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
});

let batchNo = 0;

export class AiProvider {
  /** The batches it took, in order. */
  readonly batches: TakenBatch[] = [];
  /** How many requests to take a batch, and for a single message, reached it. */
  batchRequests = 0;
  messageRequests = 0;
  /** When it was asked how each batch is getting on, by the batch. */
  readonly looks = new Map<string, number[]>();
  /** How often a batch's results were asked for, and whether it leaves whoever asks without an answer. */
  resultRequests = 0;
  holdResults = false;
  /** What becomes of the n-th of each, counted from 1. */
  onBatch: (n: number) => Reply | Promise<Reply> = () => TAKEN;
  onMessage: (n: number) => Reply | Promise<Reply> = () => TAKEN;
  /** Per key: the single messages it is answering now, and the most it was ever asked at once. */
  readonly answering = new Map<string, { now: number; most: number }>();
  /** Whether the batches it took have ended. */
  ended = true;
  url = "";
  private readonly server = createServer((req, res) => void this.serve(req, res).catch(() => res.destroy()));

  async start(): Promise<this> {
    this.server.listen(0, "127.0.0.1");
    await once(this.server, "listening");
    this.url = `http://127.0.0.1:${(this.server.address() as { port: number }).port}`;
    return this;
  }

  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  /** The requests it was sent in batches, by their own ids, once per turn of the conversation. */
  sent(): string[] {
    return this.batches.flatMap((b) => b.requests.map((r) => `${r.custom_id} ${r.params.messages.length}`));
  }

  private describe(batch: TakenBatch) {
    const n = batch.requests.length;
    return {
      id: batch.id,
      type: "message_batch",
      processing_status: this.ended ? "ended" : "in_progress",
      request_counts: { processing: this.ended ? 0 : n, succeeded: this.ended ? n : 0, errored: 0, canceled: 0, expired: 0 },
      created_at: batch.createdAt.toISOString(),
      expires_at: new Date(batch.createdAt.getTime() + 86_400_000).toISOString(),
      ended_at: this.ended ? new Date().toISOString() : null,
      archived_at: null,
      cancel_initiated_at: null,
      results_url: this.ended ? `${PROVIDER}/v1/messages/batches/${batch.id}/results` : null,
    };
  }

  private async serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let text = "";
    for await (const chunk of req) text += chunk;
    const url = new URL(req.url ?? "/", PROVIDER);
    const json = (body: unknown, status = 200) => {
      res.writeHead(status, { "content-type": "application/json", "request-id": "req_test" });
      res.end(JSON.stringify(body));
    };
    const reply = ({ answer }: Reply, body: () => unknown) => {
      if (answer === "yes") return json(body());
      if (answer === "drop") return void res.destroy();
      if (answer !== "hold") json({ type: "error", error: { type: "api_error", message: "Not now." } }, answer);
    };

    if (req.method === "POST" && url.pathname === "/v1/messages") {
      this.messageRequests += 1;
      const key = (req.headers.authorization ?? "").replace(/^Bearer /, "");
      const counts = this.answering.get(key) ?? { now: 0, most: 0 };
      this.answering.set(key, counts);
      counts.now += 1;
      counts.most = Math.max(counts.most, counts.now);
      res.once("close", () => (counts.now -= 1));
      return reply(await this.onMessage(this.messageRequests), () => messageFor(JSON.parse(text) as Params));
    }
    if (url.pathname === "/v1/messages/batches") {
      if (req.method !== "POST") {
        const data = this.batches.map((b) => this.describe(b)).reverse();
        return json({ data, has_more: false, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null });
      }
      this.batchRequests += 1;
      const said = await this.onBatch(this.batchRequests);
      const batch: TakenBatch = {
        id: `msgbatch_test${process.pid}x${Date.now()}x${(batchNo += 1)}`,
        requests: (JSON.parse(text) as Pick<TakenBatch, "requests">).requests,
        createdAt: new Date(),
      };
      if (said.taken) this.batches.push(batch);
      return reply(said, () => this.describe(batch));
    }
    const [, id, results] = /^\/v1\/messages\/batches\/(\w+)(\/results)?$/.exec(url.pathname) ?? [];
    const batch = this.batches.find((b) => b.id === id);
    if (!batch) return json({ type: "error", error: { type: "not_found_error", message: `No ${req.url}` } }, 404);
    if (!results) {
      this.looks.set(id, [...(this.looks.get(id) ?? []), Date.now()]);
      return json(this.describe(batch));
    }
    this.resultRequests += 1;
    if (this.holdResults) return;
    res.writeHead(200, { "content-type": "application/binary" });
    res.end(
      batch.requests
        .map((r) => JSON.stringify({ custom_id: r.custom_id, result: { type: "succeeded", message: messageFor(r.params) } }))
        .join("\n")
    );
  }
}
