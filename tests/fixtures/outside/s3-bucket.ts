import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const BUCKET = "stamps";

/**
 * As much of the S3 protocol as the app uses, in memory (#3580). Strict where compatible stores are:
 * it answers 501 to a call or a header that not all of them know, and refuses bytes whose `Content-MD5`
 * is missing or wrong. It does not check signatures.
 *
 * A browser's part (#3579) comes to a signed address and carries no `Content-MD5`; it has to be as long as
 * the address says, and to come from a page the bucket allows.
 */
export class S3Bucket {
  /** `tag` is what the store says of an object that came in parts: not the MD5 of its bytes. */
  readonly objects = new Map<string, { bytes: Buffer; type: string; cache?: string; tag?: string }>();
  /** Uploads in parts that were begun and neither completed nor aborted. */
  readonly uploads = new Map<string, { key: string; type: string; cache?: string; parts: Map<number, Buffer> }>();
  /** Every request, as `METHOD name`. */
  readonly asked: string[] = [];
  /** Asked before each request is answered: a status refuses it. */
  refuse: (method: string, key: string, url: URL) => number | undefined = () => undefined;
  /** The pages whose requests a browser lets through, as the bucket's CORS rule has them. */
  allows: (origin: string) => boolean = () => true;
  /** How many objects one page of a listing holds. */
  page = 1000;

  private uploadsBegun = 0;
  private readonly server = createServer((request, response) => {
    this.serve(request, response).catch((err: unknown) => response.writeHead(500).end(String(err)));
  });

  async open(): Promise<this> {
    this.server.listen(0, "127.0.0.1");
    await once(this.server, "listening");
    return this;
  }

  get env(): Record<string, string> {
    return {
      STAMPORAMA_STORAGE_BACKEND: "s3",
      STAMPORAMA_S3_ENDPOINT: `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`,
      STAMPORAMA_S3_BUCKET: BUCKET,
      STAMPORAMA_S3_ACCESS_KEY_ID: "nobody",
      STAMPORAMA_S3_SECRET_ACCESS_KEY: "nothing",
    };
  }

  close(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { origin } = request.headers;
    if (origin && this.allows(origin)) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Access-Control-Allow-Methods", "PUT");
      response.setHeader("Access-Control-Allow-Headers", "content-type");
    }
    if (request.method === "OPTIONS") return void response.writeHead(origin && this.allows(origin) ? 200 : 403).end();
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const url = new URL(request.url!, "http://bucket");
    const method = request.method!;
    const [, bucket, ...rest] = url.pathname.split("/");
    const key = rest.map(decodeURIComponent).join("/");
    this.asked.push(`${method} ${key}`);

    const xml = (status: number, value: string) => {
      response.writeHead(status, { "Content-Type": "application/xml" });
      response.end(`<?xml version="1.0" encoding="UTF-8"?>${value}`);
    };
    const error = (status: number, code: string) =>
      xml(status, `<Error><Code>${code}</Code><Message>${code}</Message></Error>`);

    const refused = this.refuse(method, key, url);
    if (refused) return error(refused, "Refused");
    if (bucket !== BUCKET) return error(404, "NoSuchBucket");
    const unknown = Object.keys(request.headers).find((name) =>
      /^x-amz-(?!content-sha256$|date$|user-agent$|copy-source$)/.test(name)
    );
    if (unknown) return error(501, `NotImplemented: ${unknown}`);

    const query = url.searchParams;
    const uploadId = query.get("uploadId");
    const cache = request.headers["cache-control"];
    const signedAddress = query.has("X-Amz-Signature");
    const bytesArrived = () =>
      (signedAddress && query.get("X-Amz-SignedHeaders") === "content-length;host") ||
      request.headers["content-md5"] === createHash("md5").update(body).digest("base64");

    if (method === "GET" && key === "" && query.get("list-type") === "2") {
      const names = [...this.objects.keys()].filter((name) => name.startsWith(query.get("prefix") ?? "")).sort();
      const after = query.get("continuation-token");
      const left = after ? names.filter((name) => name > after) : names;
      const page = left.slice(0, Math.min(this.page, Number(query.get("max-keys") ?? this.page)));
      const more = left.length > page.length;
      const items = page.map(
        (name) => `<Contents><Key>${name}</Key><Size>${this.objects.get(name)!.bytes.length}</Size></Contents>`
      );
      return xml(
        200,
        `<ListBucketResult>${items.join("")}<IsTruncated>${more}</IsTruncated>` +
          (more ? `<NextContinuationToken>${page.at(-1)}</NextContinuationToken>` : "") +
          "</ListBucketResult>"
      );
    }
    if (method === "POST" && query.has("uploads")) {
      const id = `upload-${++this.uploadsBegun}`;
      this.uploads.set(id, { key, type: request.headers["content-type"] ?? "", cache, parts: new Map() });
      return xml(200, `<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
    }
    if (uploadId) {
      const upload = this.uploads.get(uploadId);
      if (upload?.key !== key) return error(404, "NoSuchUpload");
      if (method === "GET") {
        const parts = [...upload.parts].sort(([a], [b]) => a - b);
        const items = parts.map(
          ([number, part]) =>
            `<Part><PartNumber>${number}</PartNumber><ETag>${etag(part)}</ETag><Size>${part.length}</Size></Part>`
        );
        return xml(200, `<ListPartsResult>${items.join("")}<IsTruncated>false</IsTruncated></ListPartsResult>`);
      }
      if (method === "PUT") {
        if (!bytesArrived()) return error(400, "BadDigest");
        upload.parts.set(Number(query.get("partNumber")), body);
        response.writeHead(200, { ETag: etag(body) });
        return void response.end();
      }
      if (method === "POST") {
        const named = [...body.toString().matchAll(/<Part>(.*?)<\/Part>/gs)].map(([, part]) => ({
          number: Number(/<PartNumber>(\d+)</.exec(part)![1]),
          etag: /<ETag>(.*?)</.exec(part)![1].replaceAll("&quot;", '"'),
        }));
        const parts = named.map(({ number }) => upload.parts.get(number));
        if (parts.some((part, at) => !part || etag(part) !== named[at].etag)) return error(400, "InvalidPart");
        if (parts.slice(0, -1).some((part) => part!.length < 5 * 1024 * 1024)) return error(400, "EntityTooSmall");
        const tag = `"${etag(Buffer.concat(parts as Buffer[])).slice(1, 33)}-${parts.length}"`;
        this.objects.set(key, { bytes: Buffer.concat(parts as Buffer[]), type: upload.type, cache: upload.cache, tag });
        this.uploads.delete(uploadId);
        return xml(200, `<CompleteMultipartUploadResult><Key>${key}</Key></CompleteMultipartUploadResult>`);
      }
      if (method === "DELETE") {
        this.uploads.delete(uploadId);
        return void response.writeHead(204).end();
      }
    }
    if (method === "PUT" && request.headers["x-amz-copy-source"]) {
      const [from, ...name] = String(request.headers["x-amz-copy-source"]).split("/").map(decodeURIComponent);
      const source = from === BUCKET ? this.objects.get(name.join("/")) : undefined;
      if (!source) return error(404, "NoSuchKey");
      this.objects.set(key, source);
      return xml(200, `<CopyObjectResult><ETag>${etag(source.bytes)}</ETag></CopyObjectResult>`);
    }
    if (method === "PUT") {
      if (!bytesArrived()) return error(400, "BadDigest");
      this.objects.set(key, { bytes: body, type: request.headers["content-type"] ?? "", cache });
      response.writeHead(200, { ETag: etag(body) });
      return void response.end();
    }
    if (method === "DELETE") {
      this.objects.delete(key);
      return void response.writeHead(204).end();
    }
    if (method === "GET" || method === "HEAD") {
      const object = this.objects.get(key);
      if (!object) return error(404, "NoSuchKey");
      response.writeHead(200, {
        "Content-Type": object.type,
        "Content-Length": object.bytes.length,
        ...(object.cache && { "Cache-Control": object.cache }),
        ETag: object.tag ?? etag(object.bytes),
      });
      return void response.end(object.bytes);
    }
    return error(501, "NotImplemented");
  }
}

function etag(bytes: Buffer): string {
  return `"${createHash("md5").update(bytes).digest("hex")}"`;
}
