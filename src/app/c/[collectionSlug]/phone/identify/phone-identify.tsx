"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/app/icons";
import { PHONE_TAP_TARGET, phoneButton, phoneRow } from "@/app/phone-screen";
import { TextInput } from "@/app/c/[collectionSlug]/shared/text-input";
import { NO_AUTOFILL } from "@/app/c/[collectionSlug]/shared/no-autofill";
import { PhoneCameraButton } from "../purchases/phone-camera-button";
import { PhoneStampThumb } from "../phone-stamp-thumb";
import { PhoneGoalChip } from "../phone-goal-chip";
import { phoneGoalRowMark } from "@/lib/phone-goal-view";
import { phoneStampPath } from "@/lib/phone";
import type { PhotoReadView } from "@/lib/ai-suggestions/photo-identify";
import {
  MAX_PHOTO_HINT_CHARS,
  PHOTO_READ_POLL_MS,
  clampCrop,
  initialCrop,
  type PhotoReadStatus,
} from "@/lib/ai-suggestions/photo-identify-rules";

// The phone screen of **"What stamp is this?"** (#3267; ADR-0089 §13): take a photo, drag the frame
// onto the stamp, send. The read runs on the server; the screen follows it and then lists the
// shortlist, each row with what the collection says of the stamp. The read's id goes into the page's
// address, so a reload shows the same result.

/** The longest edge of the cropped picture sent — the server scales it to the read's own edge. */
const SEND_EDGE = 1600;

const LIKELIHOOD_TEXT: Record<string, string> = {
  most_likely: "most likely",
  possible: "possible",
  less_likely: "less likely",
};

type Crop = { x: number; y: number; w: number; h: number };

interface Picked {
  url: string;
  width: number;
  height: number;
}

function CropFrame({ picked, crop, onCrop }: { picked: Picked; crop: Crop; onCrop: (c: Crop) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: "move" | "nw" | "se"; x: number; y: number; start: Crop } | null>(null);

  const scale = () => {
    const el = box.current;
    return el ? picked.width / el.clientWidth : 1;
  };

  /** A press on the frame (`data-drag="move"`) or one of its corners (`nw`, `se`). */
  function down(e: ReactPointerEvent<HTMLElement>) {
    e.preventDefault();
    e.stopPropagation();
    const mode = e.currentTarget.dataset.drag === "nw" ? "nw" : e.currentTarget.dataset.drag === "se" ? "se" : "move";
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { mode, x: e.clientX, y: e.clientY, start: crop };
  }

  function move(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d) return;
    const k = scale();
    const dx = (e.clientX - d.x) * k;
    const dy = (e.clientY - d.y) * k;
    const s = d.start;
    const next =
      d.mode === "move"
        ? { ...s, x: s.x + dx, y: s.y + dy }
        : d.mode === "nw"
          ? { x: s.x + dx, y: s.y + dy, w: s.w - dx, h: s.h - dy }
          : { ...s, w: s.w + dx, h: s.h + dy };
    onCrop(clampCrop(next, picked.width, picked.height));
  }

  function up() {
    drag.current = null;
  }

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const handle: CSSProperties = {
    position: "absolute",
    width: "2.25rem",
    height: "2.25rem",
    borderRadius: "50%",
    background: "var(--color-action-primary)",
    border: "3px solid #fff",
    boxSizing: "border-box",
    touchAction: "none",
  };
  return (
    <div
      ref={box}
      style={{ position: "relative", width: "100%", touchAction: "none", userSelect: "none" }}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- a picture the phone just took, as a blob URL */}
      <img src={picked.url} alt="The photo" style={{ display: "block", width: "100%", height: "auto", borderRadius: "0.5rem" }} />
      <div
        aria-label="The part sent: drag it onto the stamp"
        data-drag="move"
        onPointerDown={down}
        style={{
          position: "absolute",
          left: pct(crop.x, picked.width),
          top: pct(crop.y, picked.height),
          width: pct(crop.w, picked.width),
          height: pct(crop.h, picked.height),
          border: "2px solid #fff",
          boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
          boxSizing: "border-box",
          touchAction: "none",
          cursor: "move",
        }}
      >
        <span aria-hidden data-drag="nw" onPointerDown={down} style={{ ...handle, left: "-1.125rem", top: "-1.125rem" }} />
        <span aria-hidden data-drag="se" onPointerDown={down} style={{ ...handle, right: "-1.125rem", bottom: "-1.125rem" }} />
      </div>
    </div>
  );
}

/** The cropped part of the photo as a JPEG, at most {@link SEND_EDGE} on its longest edge. */
async function cropped(picked: Picked, crop: Crop): Promise<Blob> {
  const image = new Image();
  image.src = picked.url;
  await image.decode();
  const k = Math.min(1, SEND_EDGE / Math.max(crop.w, crop.h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(crop.w * k));
  canvas.height = Math.max(1, Math.round(crop.h * k));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("The photo could not be prepared.");
  ctx.drawImage(image, crop.x, crop.y, crop.w, crop.h, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The photo could not be prepared."))), "image/jpeg", 0.9)
  );
}

function ResultRows({
  collectionId,
  collectionSlug,
  read,
}: {
  collectionId: string;
  collectionSlug: string;
  read: PhotoReadView;
}) {
  return (
    <nav style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      {read.rows.map((row) => {
        const goal = phoneGoalRowMark(row.goalMarks);
        return (
          <Link
            key={row.stampId}
            href={phoneStampPath(collectionSlug, row.stampId)}
            style={{ ...phoneRow, alignItems: "flex-start" }}
          >
            <PhoneStampThumb collectionId={collectionId} photoId={row.photoId} />
            <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: "0.25rem" }}>
              <span style={ELLIPSIS}>{row.title}</span>
              <span style={{ ...SECONDARY, ...ELLIPSIS }}>{row.numbers}</span>
              {row.place && <span style={{ ...SECONDARY, ...ELLIPSIS }}>{row.place}</span>}
              <span style={{ ...SECONDARY, fontSize: "0.8125rem" }}>
                <span style={AI_MARK}>✦ {LIKELIHOOD_TEXT[row.likelihood] ?? row.likelihood}</span> — {row.reason}
              </span>
              <span style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem" }}>
                <span style={row.isHeld ? HELD_CHIP : CHIP}>{row.held}</span>
                {goal && <PhoneGoalChip mark={goal} style={CHIP} />}
              </span>
              {/* The collector's own prices (owner, 2026-12-15): shown here, never sent to the AI. */}
              {(row.catalogueValue || row.offers.length > 0) && (
                <span style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem" }}>
                  {row.catalogueValue && (
                    <span style={CHIP}>
                      Catalogue {row.catalogueValue.amount} {row.catalogueValue.currency}
                    </span>
                  )}
                  {row.offers.map((o) => (
                    <span key={o.offerId} style={CHIP}>
                      {o.platform} {o.price} {o.currency} · {o.state}
                    </span>
                  ))}
                </span>
              )}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

const STATUS_TEXT: Record<Exclude<PhotoReadStatus, "done">, string> = {
  reading: "Reading the photo… this takes a few seconds.",
  no_answer: "No answer.",
  failed: "The read failed.",
};

export function PhoneIdentify({
  collectionId,
  collectionSlug,
  initialRead,
  earlier,
}: {
  collectionId: string;
  collectionSlug: string;
  initialRead: PhotoReadView | null;
  earlier: { id: string; status: PhotoReadStatus; readout: string | null; createdAt: string }[];
}) {
  const router = useRouter();
  const [read, setRead] = useState<PhotoReadView | null>(initialRead);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [crop, setCrop] = useState<Crop | null>(null);
  const [hint, setHint] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const base = `/api/collections/${encodeURIComponent(collectionId)}/phone-identify`;

  // Follow a read in progress until it is done.
  const follow = useCallback(
    async (id: string) => {
      const res = await fetch(`${base}/${encodeURIComponent(id)}`, { cache: "no-store" });
      if (!res.ok) return null;
      const next = (await res.json()) as PhotoReadView;
      setRead(next);
      return next;
    },
    [base]
  );

  useEffect(() => {
    if (read?.status !== "reading") return;
    const id = read.id;
    const timer = setInterval(() => void follow(id), PHOTO_READ_POLL_MS);
    return () => clearInterval(timer);
  }, [read?.status, read?.id, follow]);

  useEffect(() => () => {
    if (picked) URL.revokeObjectURL(picked.url);
  }, [picked]);

  function pick(file: File) {
    setError(null);
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const p = { url, width: image.naturalWidth, height: image.naturalHeight };
      setPicked(p);
      setCrop(initialCrop(p.width, p.height));
      setRead(null);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setError("That photo could not be opened.");
    };
    image.src = url;
  }

  async function send() {
    if (!picked || !crop) return;
    setSending(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("photo", await cropped(picked, crop), "photo.jpg");
      if (hint.trim()) form.append("hint", hint.trim());
      const res = await fetch(base, { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as { readId?: string; error?: string };
      if (!res.ok || !body.readId) {
        setError(body.error ?? "The photo could not be sent.");
        return;
      }
      setPicked(null);
      setCrop(null);
      setHint("");
      router.replace(`?read=${encodeURIComponent(body.readId)}`, { scroll: false });
      await follow(body.readId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The photo could not be sent.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
      {!picked && (
        <>
          <p style={NOTE}>
            Take a photo of the stamp, drag the frame onto it, and the AI looks for it in your catalogue. You see whether
            you hold it, what your goals say and your own prices.
          </p>
          <PhoneCameraButton label={read ? "Take another photo" : "Take a photo"} onPicture={pick} />
        </>
      )}

      {picked && crop && (
        <section style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <CropFrame picked={picked} crop={crop} onCrop={setCrop} />
          <TextInput
            value={hint}
            onChange={(e) => setHint(e.target.value.slice(0, MAX_PHOTO_HINT_CHARS))}
            aria-label="A hint for the AI"
            placeholder="A hint, if you like: “Poland, 1920s”"
            {...NO_AUTOFILL}
            style={FIELD}
          />
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button type="button" onClick={() => void send()} disabled={sending} style={{ ...PRIMARY, flex: 1 }}>
              <Icon name="search" size="lg" />
              {sending ? "Sending…" : "What stamp is this?"}
            </button>
            <button
              type="button"
              onClick={() => {
                setPicked(null);
                setCrop(null);
              }}
              disabled={sending}
              style={SECONDARY_BUTTON}
            >
              Cancel
            </button>
          </div>
        </section>
      )}

      {error && <p style={{ ...NOTE, color: "var(--color-error)" }}>{error}</p>}

      {read && !picked && (
        <section style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
          <div style={{ display: "flex", gap: "0.75rem", alignItems: "flex-start" }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the read's own kept thumbnail */}
            <img
              src={`${base}/${encodeURIComponent(read.id)}/photo`}
              alt="The photo read"
              style={{ width: "5rem", height: "5rem", objectFit: "contain", borderRadius: "0.375rem", background: "var(--color-bg-muted)" }}
            />
            <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", minWidth: 0 }}>
              {read.status !== "done" && <p style={NOTE}>{STATUS_TEXT[read.status]}</p>}
              {read.readout && <p style={{ ...NOTE, color: "var(--color-text-secondary)" }}>{read.readout}</p>}
              {read.message && <p style={NOTE}>{read.message}</p>}
              {read.hint && <p style={{ ...NOTE, fontSize: "0.8125rem" }}>Your hint: “{read.hint}”</p>}
            </div>
          </div>
          {read.rows.length > 0 && <ResultRows collectionId={collectionId} collectionSlug={collectionSlug} read={read} />}
        </section>
      )}

      {earlier.filter((e) => e.id !== read?.id).length > 0 && !picked && (
        <section style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
          <h2 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600, color: "var(--color-text-secondary)" }}>Earlier</h2>
          {earlier
            .filter((e) => e.id !== read?.id)
            .slice(0, 5)
            .map((e) => (
              <Link key={e.id} href={`?read=${encodeURIComponent(e.id)}`} style={{ ...phoneRow, fontWeight: 400 }}>
                {/* eslint-disable-next-line @next/next/no-img-element -- the read's own kept thumbnail */}
                <img
                  src={`${base}/${encodeURIComponent(e.id)}/photo`}
                  alt=""
                  loading="lazy"
                  style={{ width: "3rem", height: "3rem", objectFit: "contain", borderRadius: "0.25rem", flexShrink: 0 }}
                />
                <span style={{ ...ELLIPSIS, fontSize: "0.9375rem" }}>
                  {e.readout ?? (e.status === "reading" ? "Still reading…" : "No answer")}
                </span>
              </Link>
            ))}
        </section>
      )}
    </div>
  );
}

const NOTE: CSSProperties = { margin: 0, fontSize: "0.9375rem", color: "var(--color-text-muted)", lineHeight: 1.45 };
const ELLIPSIS: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
const SECONDARY: CSSProperties = { fontSize: "0.875rem", fontWeight: 400, color: "var(--color-text-secondary)" };
const AI_MARK: CSSProperties = { color: "var(--color-tag-violet)", fontWeight: 600 };
const CHIP: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.25rem",
  padding: "0.125rem 0.5rem",
  borderRadius: "0.25rem",
  fontSize: "0.8125rem",
  fontWeight: 500,
  background: "var(--color-bg-muted)",
  color: "var(--color-text-secondary)",
  whiteSpace: "nowrap",
};
const HELD_CHIP: CSSProperties = { ...CHIP, background: "var(--color-success-soft)", color: "var(--color-success)" };
const FIELD: CSSProperties = {
  minHeight: PHONE_TAP_TARGET,
  padding: "0.5rem 0.75rem",
  border: "1px solid var(--color-border-strong)",
  borderRadius: "0.5rem",
  fontSize: "1rem",
  color: "var(--color-text-primary)",
  background: "var(--color-bg-elevated)",
  boxSizing: "border-box",
  width: "100%",
};
const PRIMARY: CSSProperties = {
  ...phoneButton,
  gap: "0.5rem",
  background: "var(--color-action-primary)",
  color: "#fff",
};
const SECONDARY_BUTTON: CSSProperties = {
  ...phoneButton,
  background: "var(--color-bg-elevated)",
  border: "1px solid var(--color-border-strong)",
  color: "var(--color-text-primary)",
};
