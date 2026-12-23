import { createHash } from "node:crypto";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
  type CompletedPart,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { CACHE_CONTROL, leastSeconds, signedPeriod } from "./signed-address";
import type {
  HeldPart,
  PartUploads,
  ResolveResult,
  Storage,
  StorageAccess,
  StorageInput,
  StorageKnown,
  StorageObject,
  StorageStat,
  StorageUsage,
} from "./types";

// Any storage that speaks the S3 protocol (#3580, ADR-0011 §11): the same keys as object names, and
// short-lived signed URLs so that a picture's bytes bypass the app, as with GCS.
//
// Compatible stores agree on the old, plain part of the protocol only, so this uses nothing else: no
// ACL, tag, policy or version call, no checksum header beyond `Content-MD5`, one delete per object.

/** A stream is sent in parts of this size, so this times {@link PARTS_AT_ONCE} is what one upload holds
 * in memory. At least 5 MB, and all parts but the last alike: some stores insist on both. */
const PART_BYTES = 8 * 1024 * 1024;
const PARTS_AT_ONCE = 3;
/** The largest object the protocol takes in one request. */
const WHOLE_MAX_BYTES = 5 * 1024 * 1024 * 1024;
const DELETES_AT_ONCE = 16;
/** How long a browser may send a part to the address it was given (#3579). It asks for another when that
 * is over, so this need not outlast a slow line. */
const PART_ADDRESS_SECONDS = 15 * 60;

function setting(name: string): string {
  return process.env[`STAMPORAMA_S3_${name}`]?.trim() ?? "";
}

function required(name: string): string {
  const value = setting(name);
  if (!value) throw new Error(`S3 storage is selected but STAMPORAMA_S3_${name} is not set.`);
  return value;
}

function endpoint(): string | undefined {
  const value = setting("ENDPOINT");
  if (!value) return undefined;
  if (!/^https?:\/\//.test(value) || !URL.canParse(value)) {
    throw new Error("STAMPORAMA_S3_ENDPOINT must be a whole address, beginning with https:// or http://.");
  }
  return value;
}

function keyPrefix(): string {
  return setting("KEY_PREFIX").replace(/^\/+|\/+$/g, "");
}

function signedUrlTtlSeconds(): number {
  return leastSeconds(setting("SIGNED_URL_TTL_SECONDS"));
}

function md5(bytes: Buffer): string {
  return createHash("md5").update(bytes).digest("base64");
}

/** A stream's bytes in pieces of `PART_BYTES`, the last one shorter. An empty stream is one empty piece. */
async function* inParts(input: Readable): AsyncGenerator<Buffer> {
  let held: Buffer[] = [];
  let size = 0;
  let any = false;
  for await (const chunk of input) {
    let rest = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    while (size + rest.length >= PART_BYTES) {
      const fits = PART_BYTES - size;
      yield Buffer.concat([...held, rest.subarray(0, fits)]);
      any = true;
      rest = rest.subarray(fits);
      held = [];
      size = 0;
    }
    if (rest.length > 0) {
      held.push(rest);
      size += rest.length;
    }
  }
  if (size > 0 || !any) yield Buffer.concat(held);
}

/** The upload in parts was completed or given up, by whoever did it. */
function isNoSuchUpload(err: unknown): boolean {
  const { name, $metadata } = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return name === "NoSuchUpload" || ($metadata?.httpStatusCode === 404 && name !== "NoSuchBucket");
}

export class S3Storage implements Storage {
  readonly backend = "s3" as const;

  /** Files a browser sends in parts, straight to the store (#3579). */
  readonly uploads: PartUploads = {
    partBytes: () => PART_BYTES,
    // Smaller parts are not taken by every store, and what stops these is rarely their size: it is a
    // bucket that does not allow the app's address.
    otherwise: () => "app",
    begin: async (key, mime) => {
      const { UploadId } = await this.client().send(
        new CreateMultipartUploadCommand({ ...this.at(key), ContentType: mime, CacheControl: CACHE_CONTROL })
      );
      if (!UploadId) throw new Error(`The storage began no upload for ${key}.`);
      return UploadId;
    },
    // The length is signed with it, so an address is good for the part it was made for and no larger file.
    address: ({ key, ref }, PartNumber, ContentLength) =>
      getSignedUrl(this.client(), new UploadPartCommand({ ...this.at(key), UploadId: ref, PartNumber, ContentLength }), {
        expiresIn: PART_ADDRESS_SECONDS,
      }),
    held: async ({ key, ref }) => {
      const held: HeldPart[] = [];
      let PartNumberMarker: string | undefined;
      try {
        do {
          const page = await this.client().send(
            new ListPartsCommand({ ...this.at(key), UploadId: ref, PartNumberMarker })
          );
          for (const { PartNumber, Size, ETag } of page.Parts ?? []) {
            held.push({ part: Number(PartNumber), sizeBytes: Number(Size ?? 0), tag: ETag });
          }
          PartNumberMarker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
        } while (PartNumberMarker);
      } catch (err) {
        if (isNoSuchUpload(err)) return null;
        throw err;
      }
      return held;
    },
    complete: async ({ key, ref }, parts) => {
      await this.client().send(
        new CompleteMultipartUploadCommand({
          ...this.at(key),
          UploadId: ref,
          MultipartUpload: { Parts: parts.map(({ part, tag }) => ({ PartNumber: part, ETag: tag })) },
        })
      );
    },
    abort: ({ key, ref }) => this.abortUpload({ ...this.at(key), UploadId: ref }),
  };

  // Made on first use, so that an installation without it needs none of its settings.
  private made: S3Client | null = null;

  private client(): S3Client {
    if (!this.made) {
      const address = endpoint();
      this.made = new S3Client({
        endpoint: address,
        region: setting("REGION") || "us-east-1",
        // The bucket in the path is what every compatible store answers to; as a name in front of the
        // host it needs a DNS entry and a certificate that one run at home does not have.
        forcePathStyle: address !== undefined,
        credentials: {
          accessKeyId: required("ACCESS_KEY_ID"),
          secretAccessKey: required("SECRET_ACCESS_KEY"),
        },
        // The client would otherwise add a checksum of its own to every request, which only some
        // stores know.
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
        requestHandler: { connectionTimeout: 10_000 },
      });
    }
    return this.made;
  }

  /** Where the object of a storage key is. */
  private at(key: string): { Bucket: string; Key: string } {
    const prefix = keyPrefix();
    return { Bucket: required("BUCKET"), Key: prefix ? `${prefix}/${key}` : key };
  }

  async put(
    key: string,
    input: StorageInput,
    mime: string,
    _access?: StorageAccess,
    known?: StorageKnown
  ): Promise<void> {
    if (Buffer.isBuffer(input)) return this.putWhole(key, input, mime);
    if (known && known.sizeBytes >= PART_BYTES && known.sizeBytes <= WHOLE_MAX_BYTES) {
      return this.putKnown(key, input, mime, known);
    }
    const parts = inParts(input);
    const first = (await parts.next()).value as Buffer;
    if (first.length < PART_BYTES) return this.putWhole(key, first, mime);
    await this.putInParts(key, first, parts, mime);
  }

  private async putWhole(key: string, bytes: Buffer, mime: string): Promise<void> {
    await this.client().send(
      new PutObjectCommand({
        ...this.at(key),
        Body: bytes,
        ContentType: mime,
        CacheControl: CACHE_CONTROL,
        ContentMD5: md5(bytes),
      })
    );
  }

  /** A large stream in one request. The store then knows the object's MD5, which it does not of one that
   * came in parts, so nobody has to read it back to learn whether it is what was sent (#3581). */
  private async putKnown(key: string, input: Readable, mime: string, known: StorageKnown): Promise<void> {
    let size = 0;
    const counted = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        done(null, chunk);
      },
      flush(done) {
        done(size === known.sizeBytes ? null : new Error(`${key} has ${size} B and was to have ${known.sizeBytes} B`));
      },
    });
    // The client does not notice a body that breaks off: it would wait for the rest of it.
    const stop = new AbortController();
    let broken: unknown;
    const fed = pipeline(input, counted).catch((err: unknown) => {
      broken ??= err;
      stop.abort();
    });
    try {
      await this.client().send(
        new PutObjectCommand({
          ...this.at(key),
          Body: counted,
          ContentType: mime,
          CacheControl: CACHE_CONTROL,
          ContentLength: known.sizeBytes,
          ContentMD5: Buffer.from(known.md5, "hex").toString("base64"),
        }),
        { abortSignal: stop.signal }
      );
    } catch (err) {
      broken ??= err;
      counted.destroy();
    }
    await fed;
    if (broken) throw broken;
  }

  /** The object appears only when every part has arrived, so a stream that breaks leaves nothing. */
  private async putInParts(
    key: string,
    first: Buffer,
    rest: AsyncIterable<Buffer>,
    mime: string
  ): Promise<void> {
    const at = this.at(key);
    const client = this.client();
    const { UploadId } = await client.send(
      new CreateMultipartUploadCommand({ ...at, ContentType: mime, CacheControl: CACHE_CONTROL })
    );
    const parts: CompletedPart[] = [];
    const sending = new Set<Promise<void>>();
    const send = async (bytes: Buffer) => {
      const PartNumber = parts.length + 1;
      const part: CompletedPart = { PartNumber };
      parts.push(part);
      const sent = client
        .send(new UploadPartCommand({ ...at, UploadId, PartNumber, Body: bytes, ContentMD5: md5(bytes) }))
        .then(({ ETag }) => {
          part.ETag = ETag;
          sending.delete(sent);
        });
      // Whoever waits for it hears of a failure; until somebody does, it is not an unhandled one.
      sent.catch(() => {});
      sending.add(sent);
      if (sending.size >= PARTS_AT_ONCE) await Promise.race(sending);
    };
    try {
      await send(first);
      for await (const bytes of rest) await send(bytes);
      await Promise.all(sending);
      await client.send(
        new CompleteMultipartUploadCommand({ ...at, UploadId, MultipartUpload: { Parts: parts } })
      );
    } catch (err) {
      // A part still on its way would be kept, and paid for, after the upload was given up.
      await Promise.allSettled(sending);
      await client.send(new AbortMultipartUploadCommand({ ...at, UploadId })).catch(() => {});
      throw err;
    }
  }

  private async abortUpload(upload: { Bucket: string; Key: string; UploadId: string }): Promise<void> {
    await this.client()
      .send(new AbortMultipartUploadCommand(upload))
      .catch((err: unknown) => {
        if (!isNoSuchUpload(err)) throw err;
      });
  }

  async stat(key: string): Promise<StorageStat> {
    const said = await this.client()
      .send(new HeadObjectCommand(this.at(key)))
      .catch(async (err: { $metadata?: { httpStatusCode?: number } }) => {
        if (err.$metadata?.httpStatusCode !== 404) throw err;
        // This answer has no body, so it does not say whether the object is missing or the bucket.
        const found = await this.client().send(new GetObjectCommand(this.at(key)));
        (found.Body as Readable).destroy();
        return found;
      });
    // The tag is the MD5 of an object that came in one request, and something else of one that came in parts.
    const tag = said.ETag?.replaceAll('"', "").toLowerCase() ?? "";
    return { sizeBytes: Number(said.ContentLength ?? 0), md5: /^[0-9a-f]{32}$/.test(tag) ? tag : null };
  }

  async get(key: string, mime: string): Promise<StorageObject> {
    const { Body, ContentLength } = await this.client().send(new GetObjectCommand(this.at(key)));
    return { stream: Body as Readable, sizeBytes: Number(ContentLength ?? 0), mime };
  }

  async delete(key: string): Promise<void> {
    await this.deleteObject(this.at(key));
  }

  /** An object that is not there is deleted already. The protocol says so, and one store or another
   * answers 404 all the same. */
  private async deleteObject(at: { Bucket: string; Key: string }): Promise<void> {
    await this.client()
      .send(new DeleteObjectCommand(at))
      .catch((err: { $metadata?: { httpStatusCode?: number }; name?: string }) => {
        if (err.$metadata?.httpStatusCode !== 404 || err.name === "NoSuchBucket") throw err;
      });
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    await this.copy(fromKey, toKey);
    await this.delete(fromKey);
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    // The store copies it, its content type with it, and no byte passes through this process (#1134).
    const { Bucket, Key } = this.at(fromKey);
    await this.client().send(
      new CopyObjectCommand({
        ...this.at(toKey),
        CopySource: `${Bucket}/${Key}`.split("/").map(encodeURIComponent).join("/"),
      })
    );
  }

  /** Every object under a key prefix, a page at a time. The trailing slash keeps `abc` from matching
   * `abcd/…`, and an empty prefix, which would be the whole bucket, is refused. */
  private async *under(prefix: string) {
    const trimmed = prefix.replace(/^\/+|\/+$/g, "");
    if (trimmed.length === 0) throw new Error("A storage prefix must name something under the root.");
    const { Bucket, Key } = this.at(trimmed);
    let ContinuationToken: string | undefined;
    do {
      const page = await this.client().send(
        new ListObjectsV2Command({ Bucket, Prefix: `${Key}/`, ContinuationToken })
      );
      yield page.Contents ?? [];
      ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (ContinuationToken);
  }

  async usage(prefix: string): Promise<StorageUsage> {
    const total: StorageUsage = { bytes: 0, objects: 0 };
    for await (const page of this.under(prefix)) {
      total.objects += page.length;
      for (const { Size } of page) total.bytes += Number(Size ?? 0);
    }
    return total;
  }

  async deletePrefix(prefix: string): Promise<void> {
    await this.abortUnder(prefix);
    const failures: unknown[] = [];
    for await (const page of this.under(prefix)) {
      const queue = page.map(({ Key }) => ({ Bucket: required("BUCKET"), Key: Key! }));
      await Promise.all(
        Array.from({ length: DELETES_AT_ONCE }, async () => {
          for (let next = queue.pop(); next; next = queue.pop()) {
            // One refusal does not leave the rest of a deleted collection's bytes behind.
            await this.deleteObject(next).catch((err) => failures.push(err));
          }
        })
      );
    }
    if (failures.length > 0) {
      throw new AggregateError(failures, `${failures.length} object(s) under ${prefix} could not be deleted.`);
    }
  }

  /** Give up what is still on its way in under a prefix (#3579). It is no object, so no listing of those
   * shows it. Not every store tells, and there the bucket's own rule for unfinished uploads ends them. */
  private async abortUnder(prefix: string): Promise<void> {
    const trimmed = prefix.replace(/^\/+|\/+$/g, "");
    if (trimmed.length === 0) return;
    const { Bucket, Key } = this.at(trimmed);
    try {
      const { Uploads } = await this.client().send(
        new ListMultipartUploadsCommand({ Bucket, Prefix: `${Key}/` })
      );
      for (const { Key: key, UploadId } of Uploads ?? []) {
        if (key && UploadId) await this.abortUpload({ Bucket, Key: key, UploadId });
      }
    } catch {
      // As said above.
    }
  }

  async resolveUrl(key: string): Promise<ResolveResult> {
    const { from, seconds } = signedPeriod(signedUrlTtlSeconds());
    const url = await getSignedUrl(this.client(), new GetObjectCommand(this.at(key)), {
      signingDate: from,
      expiresIn: seconds,
    });
    return { kind: "redirect", url };
  }

  describe(): string {
    const prefix = keyPrefix();
    return (
      `s3 (endpoint=${setting("ENDPOINT") || "<default>"}, bucket=${setting("BUCKET") || "<unset>"}` +
      (prefix ? `, prefix=${prefix}` : "") +
      `, signedUrlTtl=${signedUrlTtlSeconds()}s)`
    );
  }

  async healthCheck(): Promise<void> {
    // A listing of one, because a key for objects only may not be allowed to ask about the bucket itself.
    await this.client().send(new ListObjectsV2Command({ Bucket: required("BUCKET"), MaxKeys: 1 }));
  }
}
