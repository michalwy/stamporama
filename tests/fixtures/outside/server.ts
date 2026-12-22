import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";

// The outside world, for tests that run the app's own commands: the mail provider, Allegro, and an
// answer of 503 for everybody else. A process reaches it with `preload.mjs` loaded first.

/** A message the mail provider was given. Its answer is what `holdMail` is about. */
export interface SentMail {
  subject: string;
  idempotencyKey: string | undefined;
  answer(): void;
}

export class Outside {
  readonly mail: SentMail[] = [];
  /** While true a message is not answered until the test says so: it stays in the sender's hand. */
  holdMail = false;

  private readonly server = createServer((request, response) => void this.serve(request, response));

  async open(): Promise<this> {
    this.server.listen(0, "127.0.0.1");
    await once(this.server, "listening");
    return this;
  }

  get port(): number {
    return (this.server.address() as AddressInfo).port;
  }

  /** What `node` has to be started with, before the script. */
  readonly nodeArguments = ["--import", pathToFileURL(path.join(__dirname, "preload.mjs")).href];

  get env(): Record<string, string> {
    return { OUTSIDE_PORT: String(this.port) };
  }

  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const json = (status: number, value: object) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(value));
    };

    switch (`${request.headers["x-asked-of"]}${request.url?.split("?")[0]}`) {
      case "api.resend.com/emails": {
        const answer = () => json(200, { id: `sent-${this.mail.length}` });
        this.mail.push({
          subject: JSON.parse(body).subject,
          idempotencyKey: request.headers["idempotency-key"]?.toString(),
          answer,
        });
        if (!this.holdMail) answer();
        return;
      }
      case "allegro.pl/auth/oauth/token":
        if (new URLSearchParams(body).get("code") !== "the-code") return json(400, { error: "invalid_grant" });
        return json(200, { access_token: "access", refresh_token: "refresh", token_type: "bearer", expires_in: 43_200 });
      case "api.allegro.pl/me":
        return json(200, { id: "1", login: "collector" });
      default:
        return json(503, { error: "nobody is here" });
    }
  }
}
