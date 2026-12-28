import { formatAttachmentSize } from "@/lib/conversation-attachment-rules";

/**
 * How far a batch of files has got, how fast it goes and how long it will take (#3725): for each file on its
 * way, and for all of them together. One for every place that sends several files.
 *
 * **A speed is what went up in the last ten seconds**, so it follows a line that gets slower, and does not jump
 * with every part. There is none in a file's first second, and no time left without one.
 *
 * **What was there before is no speed.** A file taken up again starts with what the server holds of it; that
 * counts as sent and not as sent just now (`alreadyThere`).
 *
 * **A round** is the files added while something was still to be sent. The whole is counted over it, the files
 * already in included, so its share only grows. A file that fails or is dropped leaves the round.
 *
 * Told to the screen twice a second and not with each event of the browser, of which there are dozens.
 */

/** Told by whatever sends a file: how much of it is there, from 0 to 1. */
export type OnProgress = (fraction: number, alreadyThere?: boolean) => void;

export interface Transfer {
  /** From 0 to 1. */
  fraction: number;
  bytesPerSecond: number | null;
  secondsLeft: number | null;
}

export interface WholeTransfer extends Transfer {
  /** Files of the round, and how many of them are in. */
  files: number;
  sent: number;
}

const WINDOW_MS = 10_000;
const FIRST_SPEED_AFTER_MS = 1_000;
const TELL_EVERY_MS = 500;

/** The speed of something that only grows, over the last {@link WINDOW_MS}. */
class Speed {
  private readonly samples: { at: number; bytes: number }[];
  constructor(at: number, bytes: number) {
    this.samples = [{ at, bytes }];
  }
  at(now: number, bytes: number): number | null {
    this.samples.push({ at: now, bytes });
    while (this.samples.length > 2 && this.samples[1].at <= now - WINDOW_MS) this.samples.shift();
    const [first] = this.samples;
    return now - first.at < FIRST_SPEED_AFTER_MS ? null : ((bytes - first.bytes) * 1000) / (now - first.at);
  }
}

interface Going {
  bytes: number;
  state: "waiting" | "sending" | "sent";
  fraction: number;
  /** Bytes that went up, those of a part sent twice counted twice: the line carried both. */
  moved: number;
  speed: Speed | null;
  shown: Transfer;
}

const NOT_YET: Transfer = { fraction: 0, bytesPerSecond: null, secondsLeft: null };

function transferOf(sentBytes: number, bytes: number, bytesPerSecond: number | null): Transfer {
  const left = bytes - sentBytes;
  return {
    fraction: bytes > 0 ? sentBytes / bytes : 1,
    bytesPerSecond,
    secondsLeft: bytesPerSecond && left > 0 ? left / bytesPerSecond : null,
  };
}

export class UploadProgress {
  private readonly files = new Map<string, Going>();
  private moved = 0;
  private speed: Speed | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** All of the round. */
  whole: WholeTransfer = { ...NOT_YET, files: 0, sent: 0 };

  constructor(private readonly onChange: () => void) {}

  private count(state: Going["state"]): number {
    let n = 0;
    for (const file of this.files.values()) if (file.state === state) n++;
    return n;
  }

  /** Whether anything of the round is still to come in. */
  get open(): boolean {
    return this.count("sent") < this.files.size;
  }

  /** Files to be sent: into the round, or a new one where nothing was left of the last. */
  add(files: readonly { key: string; bytes: number }[]): void {
    if (!this.open) this.files.clear();
    for (const { key, bytes } of files) {
      this.files.set(key, { bytes, state: "waiting", fraction: 0, moved: 0, speed: null, shown: NOT_YET });
    }
    this.tell();
  }

  begin(key: string): void {
    const file = this.files.get(key);
    if (!file) return;
    const now = Date.now();
    file.state = "sending";
    file.speed = new Speed(now, file.moved);
    if (!this.timer) {
      this.speed = new Speed(now, this.moved);
      this.timer = setInterval(() => this.tell(), TELL_EVERY_MS);
    }
    this.tell();
  }

  report(key: string, fraction: number, alreadyThere = false): void {
    const file = this.files.get(key);
    if (file?.state !== "sending") return;
    const more = Math.max(0, fraction - file.fraction) * file.bytes;
    file.fraction = fraction;
    if (alreadyThere) return;
    file.moved += more;
    this.moved += more;
  }

  finish(key: string): void {
    const file = this.files.get(key);
    if (!file) return;
    this.report(key, 1);
    file.state = "sent";
    this.tell();
  }

  /** The file failed, was refused or is no longer wanted. */
  leave(key: string): void {
    if (this.files.delete(key)) this.tell();
  }

  /** A file on its way; null for one that is not. */
  file(key: string): Transfer | null {
    const file = this.files.get(key);
    return file?.state === "sending" ? file.shown : null;
  }

  private tell(): void {
    const now = Date.now();
    let bytes = 0;
    let sentBytes = 0;
    for (const file of this.files.values()) {
      bytes += file.bytes;
      sentBytes += file.fraction * file.bytes;
      if (file.state === "sending") {
        file.shown = transferOf(file.fraction * file.bytes, file.bytes, file.speed!.at(now, file.moved));
      }
    }
    if (this.timer && this.count("sending") === 0) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.whole = {
      ...transferOf(sentBytes, bytes, this.timer ? this.speed!.at(now, this.moved) : null),
      files: this.files.size,
      sent: this.count("sent"),
    };
    this.onChange();
  }
}

/** *12 s left*, *3 min left*, *1 h 5 min left*: rounded up, and more coarsely the longer it is. */
export function timeLeftText(seconds: number): string {
  if (seconds <= 10) return `${Math.max(1, Math.ceil(seconds))} s left`;
  if (seconds <= 55) return `${Math.ceil(seconds / 5) * 5} s left`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} min left`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest > 0 ? ` ${rest} min` : ""} left`;
}

/** *42% · 3.2 MB/s · 15 s left*, as far as it is known. A file that is all there and only waits for the server to
 * take it has no speed any more. */
export function transferText({ fraction, bytesPerSecond, secondsLeft }: Transfer): string {
  if (fraction >= 1) return "100%";
  const parts = [`${Math.round(fraction * 100)}%`];
  if (bytesPerSecond !== null) parts.push(`${formatAttachmentSize(Math.round(bytesPerSecond))}/s`);
  if (secondsLeft !== null) parts.push(timeLeftText(secondsLeft));
  return parts.join(" · ");
}
