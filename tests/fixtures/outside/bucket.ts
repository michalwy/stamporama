import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { CRC32C } from "@google-cloud/storage";

const BUCKET = "stamps";
const OBJECTS = `/storage/v1/b/${BUCKET}/o`;

/**
 * As much of Google Cloud Storage as the app uses, in memory, so that copies with no disk in common
 * share one bucket through the real client library.
 */
export class Bucket {
  readonly objects = new Map<string, { bytes: Buffer; type: string; cache?: string }>();
  /** Every name that was ever stored, those deleted since among them. */
  readonly written: string[] = [];
  /** Until this ends, nobody gets the bytes of an object whose name begins with `prefix`. */
  held: { prefix: string; until: Promise<void> } | null = null;

  private readonly server = createServer((request, response) => void this.serve(request, response));
  private readonly keys = mkdtempSync(path.join(tmpdir(), "bucket-"));

  async open(): Promise<this> {
    this.server.listen(0, "127.0.0.1");
    await once(this.server, "listening");
    // The client signs in before it asks for anything. These credentials are given their token here too.
    writeFileSync(this.key, "nobody");
    writeFileSync(
      this.credentials,
      JSON.stringify({
        type: "external_account",
        audience: "nobody",
        subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
        token_url: `${this.address}/token`,
        credential_source: { file: this.key },
      })
    );
    return this;
  }

  private readonly key = path.join(this.keys, "key");
  private readonly credentials = path.join(this.keys, "credentials.json");
  private get address(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  get env(): Record<string, string> {
    return {
      STAMPORAMA_STORAGE_BACKEND: "gcs",
      STAMPORAMA_GCS_BUCKET: BUCKET,
      STORAGE_EMULATOR_HOST: this.address,
      GOOGLE_APPLICATION_CREDENTIALS: this.credentials,
      GOOGLE_CLOUD_PROJECT: "nobody",
    };
  }

  close(): void {
    this.server.closeAllConnections();
    this.server.close();
    rmSync(this.keys, { recursive: true, force: true });
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const url = new URL(request.url!, "http://bucket");
    const json = (status: number, value?: object) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(value && JSON.stringify(value));
    };
    // With checksums, by which the client sees whether all of it arrived.
    const about = (name: string) => {
      const { bytes } = this.objects.get(name)!;
      const md5Hash = createHash("md5").update(bytes).digest("base64");
      return { bucket: BUCKET, name, size: String(bytes.length), crc32c: checksum(bytes), md5Hash };
    };

    if (url.pathname === "/token") {
      const token_type = "Bearer";
      const issued_token_type = "urn:ietf:params:oauth:token-type:access_token";
      return json(200, { access_token: "token", issued_token_type, token_type, expires_in: 3600 });
    }
    if (request.method === "POST" && url.pathname === `/upload${OBJECTS}`) {
      const { name, type, cache, bytes } = readUpload(request, body);
      const stored = name ?? url.searchParams.get("name")!;
      this.objects.set(stored, { bytes, type, cache });
      this.written.push(stored);
      return json(200, about(stored));
    }
    if (url.pathname === `/storage/v1/b/${BUCKET}`) return json(200, { name: BUCKET });
    if (url.pathname === OBJECTS) {
      const prefix = url.searchParams.get("prefix") ?? "";
      return json(200, { items: [...this.objects.keys()].filter((name) => name.startsWith(prefix)).map(about) });
    }
    if (!url.pathname.startsWith(`${OBJECTS}/`)) return json(501);

    const [name, , , target] = url.pathname.slice(OBJECTS.length + 1).split("/").map(decodeURIComponent);
    const object = this.objects.get(name);
    if (!object) return json(404, { error: { code: 404, message: `No such object: ${name}` } });
    if (url.pathname.includes("/rewriteTo/")) {
      const to = decodeURIComponent(url.pathname.split("/o/").at(-1)!);
      this.objects.set(to, object);
      return json(200, { done: true, resource: about(to), rewrittenTo: target });
    }
    if (request.method === "DELETE") {
      this.objects.delete(name);
      return json(204);
    }
    if (url.searchParams.get("alt") !== "media") return json(200, about(name));
    if (this.held && name.startsWith(this.held.prefix)) await this.held.until;
    response.writeHead(200, {
      "Content-Type": object.type,
      "Content-Length": object.bytes.length,
      "x-goog-hash": `crc32c=${checksum(object.bytes)}`,
    });
    response.end(object.bytes);
  }
}

function checksum(bytes: Buffer): string {
  const sum = new CRC32C();
  sum.update(bytes);
  return sum.toString();
}

/** The two parts of a `multipart/related` upload: what is said of the object, and its bytes. */
function readUpload(request: IncomingMessage, body: Buffer): { name?: string; type: string; cache?: string; bytes: Buffer } {
  const boundary = /boundary="?([^";]+)/.exec(request.headers["content-type"] ?? "")![1];
  const metadata = body.subarray(body.indexOf("{"), body.indexOf(`\r\n--${boundary}`));
  const second = body.indexOf(`--${boundary}`, body.indexOf(`--${boundary}`) + 1);
  const start = body.indexOf("\r\n\r\n", second) + 4;
  const end = body.lastIndexOf(`\r\n--${boundary}--`);
  const { name, contentType, cacheControl } = JSON.parse(metadata.toString());
  return { name, type: contentType ?? "application/octet-stream", cache: cacheControl, bytes: body.subarray(start, end) };
}
