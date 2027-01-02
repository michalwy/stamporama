"use client";

import { useRef, useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { deleteLotCheckAction } from "@/app/actions/lot-checks";
import { LotPhoto } from "@/app/c/[collectionSlug]/shared/lot-check-photo";
import {
  LOT_NOTE,
  LotConditionSwitch,
  LotCounts,
  LotPhotoStates,
  LotPrice,
  LotStampList,
  type LotCondition,
} from "@/app/c/[collectionSlug]/shared/lot-check-parts";
import { UploadsProgress } from "@/app/c/[collectionSlug]/shared/uploads-progress";
import { LOT_PHOTO_ID, useLotCheck, useLotPicking, type LotCheckScreen } from "@/app/c/[collectionSlug]/shared/use-lot-check";
import { photoThumbUrl } from "@/app/c/[collectionSlug]/shared/photo-url";
import { Icon } from "@/app/icons";
import { PHONE_TAP_TARGET, phoneButton, phoneRow } from "@/app/phone-screen";
import { THUMB_OBJECT_FIT } from "@/app/photo-viewer";
import { useToast } from "@/app/toast-provider";
import type { LotCheckSummary, LotCheckView } from "@/lib/ai-suggestions/lot-check";
import { MAX_LOT_CHECK_PHOTOS } from "@/lib/ai-suggestions/lot-check-rules";
import { lotCheckLine, lotRows } from "@/lib/ai-suggestions/lot-check-view";
import { phoneLotCheckPath, phonePurchaseNewPath, phonePurchasePath, phoneStampPath } from "@/lib/phone";
import { PhoneCameraButton } from "../purchases/phone-camera-button";

/**
 * The phone's *Worth buying?* (#3816): photos of a lot, what is on them held against the collection, and the
 * price asked against what it is worth. The pieces are the desk's too (`lot-check-parts.tsx`); what is here is
 * their order on a phone, the camera, and the way to a purchase.
 */
export function PhoneLotCheck({
  collectionId,
  collectionSlug,
  initial,
  earlier,
  conditions,
}: {
  collectionId: string;
  collectionSlug: string;
  initial: LotCheckView | null;
  earlier: LotCheckSummary[];
  conditions: readonly LotCondition[];
}) {
  const router = useRouter();
  const screen = useLotCheck(collectionId, initial, (id) =>
    router.replace(phoneLotCheckPath(collectionSlug, id), { scroll: false })
  );
  const { check, uploads, error } = screen;
  const sending = uploads !== null;
  return (
    <>
      {check ? (
        <CheckedLot collectionId={collectionId} collectionSlug={collectionSlug} check={check} screen={screen} conditions={conditions} />
      ) : (
        <>
          <p style={LOT_NOTE}>
            Photograph the lot, one page or card at a time. The AI reads every stamp on it, and you see which ones you
            look for, what they are worth and whether the price is right. Prices and what you own are never sent.
          </p>
          <PhoneCameraButton label="Take a photo" disabled={sending} style={PRIMARY} onPicture={(f) => void screen.addPhotos([f])} />
          <GalleryButton label="Choose photos" disabled={sending} style={BUTTON} onPictures={(f) => void screen.addPhotos(f)} />
          <UploadsProgress uploads={uploads} />
          {error && <ErrorLine>{error}</ErrorLine>}
          <EarlierChecks collectionId={collectionId} collectionSlug={collectionSlug} earlier={earlier} />
        </>
      )}
    </>
  );
}

function CheckedLot({
  collectionId,
  collectionSlug,
  check,
  screen,
  conditions,
}: {
  collectionId: string;
  collectionSlug: string;
  check: LotCheckView;
  screen: LotCheckScreen;
  conditions: readonly LotCondition[];
}) {
  const router = useRouter();
  const picking = useLotPicking(check);
  const { shown } = picking;
  const rows = lotRows(check);
  const sending = screen.uploads !== null;
  const open = check.purchaseId === null;
  const more = open && check.photos.length < MAX_LOT_CHECK_PHOTOS;
  const found = check.stamps.length > 0;
  return (
    <>
      <div id={LOT_PHOTO_ID} style={{ display: "flex", gap: "0.5rem", overflowX: "auto", padding: "2px", margin: "-2px", flexShrink: 0, scrollMarginTop: "5rem" }}>
        {check.photos.map((photo, i) => (
          <button
            key={photo.id}
            type="button"
            aria-label={`Photo ${i + 1}`}
            aria-pressed={photo.id === shown?.id}
            onClick={() => picking.showPhoto(photo.id)}
            style={{ ...STRIP_TILE, boxShadow: photo.id === shown?.id ? "0 0 0 2px var(--color-action-primary)" : undefined }}
          >
            {photo.photoId ? (
              // eslint-disable-next-line @next/next/no-img-element -- the collection's own photo route
              <img src={photoThumbUrl(collectionId, photo.photoId)} alt="" style={STRIP_PICTURE} />
            ) : (
              <Icon name="noPhoto" />
            )}
          </button>
        ))}
        {more && (
          <GalleryButton
            label="Choose more photos"
            glyph
            disabled={sending}
            style={{ ...STRIP_TILE, border: "1px dashed var(--color-border-strong)", color: "var(--color-accent)" }}
            onPictures={(f) => void screen.addPhotos(f)}
          />
        )}
      </div>
      <UploadsProgress uploads={screen.uploads} />
      {screen.error && <ErrorLine>{screen.error}</ErrorLine>}
      <LotPhotoStates check={check} screen={screen} button={SMALL} />
      {shown && (
        <LotPhoto
          collectionId={collectionId}
          photo={shown}
          stamps={check.stamps.filter((s) => s.checkPhotoId === shown.id)}
          numberOf={rows.numberOf}
          picked={picking.picked?.entryId ?? null}
          onPick={picking.pickOnPhoto}
        />
      )}
      {found && (
        <LotCounts
          counts={check.counts}
          onPick={(group) => document.getElementById(`lot-group-${group}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
        />
      )}
      {found && (
        <LotConditionSwitch conditions={conditions} chosen={check.conditionId} onChoose={(conditionId) => screen.setTerms({ conditionId })} thumb />
      )}
      <LotPrice key={`${check.id} ${screen.loaded}`} check={check} onTerms={screen.setTerms} disabled={!open} thumb />
      {found ? (
        <LotStampList
          collectionId={collectionId}
          check={check}
          rows={rows}
          screen={screen}
          picking={picking}
          stampHref={(stampId) => phoneStampPath(collectionSlug, stampId)}
          thumb
        />
      ) : (
        !check.reading && check.photos.some((p) => p.status === "done") && <p style={LOT_NOTE}>No stamps were found on the photo.</p>
      )}
      <LotEnd collectionId={collectionId} collectionSlug={collectionSlug} check={check} screen={screen} shownPhotoId={shown?.id ?? null} />
      <div style={BAR}>
        {check.purchaseId ? (
          <Link href={phonePurchasePath(collectionSlug, check.purchaseId)} style={{ ...PRIMARY, flex: 1, textDecoration: "none" }}>
            Open the purchase
          </Link>
        ) : (
          <>
            <PhoneCameraButton label="Another photo" disabled={sending || !more} style={{ flex: 1 }} onPicture={(f) => void screen.addPhotos([f])} />
            <button
              type="button"
              disabled={sending}
              style={{ ...PRIMARY, flex: 1 }}
              // A price typed a moment ago is saved first: the purchase opens with it.
              onClick={() => void screen.settled().then(() => router.push(phonePurchaseNewPath(collectionSlug, check.id)))}
            >
              I am buying it
            </button>
          </>
        )}
      </div>
    </>
  );
}

/** What is rarely wanted, at the end: another lot, a photo taken out, the check deleted. */
function LotEnd({
  collectionId,
  collectionSlug,
  check,
  screen,
  shownPhotoId,
}: {
  collectionId: string;
  collectionSlug: string;
  check: LotCheckView;
  screen: LotCheckScreen;
  shownPhotoId: string | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [asking, setAsking] = useState(false);
  const [deleting, startDeleting] = useTransition();
  const number = check.photos.findIndex((p) => p.id === shownPhotoId) + 1;
  const open = check.purchaseId === null;

  function remove() {
    startDeleting(async () => {
      const result = await deleteLotCheckAction(collectionId, check.id);
      if (result.status === "error") {
        toast({ message: result.message, tone: "error" });
        return;
      }
      router.replace(phoneLotCheckPath(collectionSlug));
    });
  }
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
      <Link href={phoneLotCheckPath(collectionSlug)} style={{ ...SMALL, textDecoration: "none" }}>
        Check another lot
      </Link>
      {open && check.photos.length > 1 && number > 0 && (
        <button type="button" disabled={screen.saving} style={SMALL} onClick={() => screen.removePhoto(shownPhotoId!)}>
          Take photo {number} out
        </button>
      )}
      {asking ? (
        <>
          <button type="button" disabled={deleting} style={{ ...SMALL, border: "1px solid var(--color-error-border)", color: "var(--color-error)" }} onClick={remove}>
            {deleting ? "Deleting…" : open ? "Delete it with its photos" : "Delete it, the purchase stays"}
          </button>
          <button type="button" disabled={deleting} style={SMALL} onClick={() => setAsking(false)}>
            Keep it
          </button>
        </>
      ) : (
        <button type="button" style={SMALL} onClick={() => setAsking(true)}>
          Delete this check
        </button>
      )}
    </div>
  );
}

function EarlierChecks({ collectionId, collectionSlug, earlier }: { collectionId: string; collectionSlug: string; earlier: LotCheckSummary[] }) {
  if (earlier.length === 0) return null;
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <h2 style={{ margin: 0, fontSize: "0.9375rem", fontWeight: 600, color: "var(--color-text-secondary)" }}>Earlier</h2>
      {earlier.map((e) => (
        <Link key={e.id} href={phoneLotCheckPath(collectionSlug, e.id)} style={{ ...phoneRow, padding: "0.5rem 0.75rem", fontWeight: 400 }}>
          {e.photoId ? (
            // eslint-disable-next-line @next/next/no-img-element -- the collection's own photo route
            <img src={photoThumbUrl(collectionId, e.photoId)} alt="" loading="lazy" style={EARLIER_PICTURE} />
          ) : (
            <span style={EARLIER_PICTURE} />
          )}
          <span style={{ flex: 1, minWidth: 0, fontSize: "0.9375rem", lineHeight: 1.4 }}>{lotCheckLine(e)}</span>
          <Icon name="next" />
        </Link>
      ))}
    </section>
  );
}

/** Photos already taken, several at once. */
function GalleryButton({
  label,
  glyph = false,
  disabled,
  style,
  onPictures,
}: {
  label: string;
  /** Drawn as a plus alone. */
  glyph?: boolean;
  disabled: boolean;
  style: CSSProperties;
  onPictures: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" disabled={disabled} aria-label={label} onClick={() => input.current?.click()} style={style}>
        {glyph ? (
          <Icon name="add" size="lg" />
        ) : (
          <>
            <Icon name="gallery" size="lg" />
            {label}
          </>
        )}
      </button>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          // Cleared so the same pictures can be chosen again after a failed upload.
          e.target.value = "";
          if (files.length > 0) onPictures(files);
        }}
      />
    </>
  );
}

const ErrorLine = ({ children }: { children: string }) => (
  <p role="alert" style={{ ...LOT_NOTE, color: "var(--color-error)" }}>
    {children}
  </p>
);

const PRIMARY: CSSProperties = {
  ...phoneButton,
  gap: "0.5rem",
  border: "1px solid transparent",
  background: "var(--color-action-primary)",
  color: "#fff",
  fontWeight: 600,
};

const BUTTON: CSSProperties = {
  ...phoneButton,
  gap: "0.5rem",
  background: "var(--color-bg-elevated)",
  border: "1px solid var(--color-border-strong)",
  color: "var(--color-text-primary)",
  fontWeight: 500,
};

const SMALL: CSSProperties = { ...BUTTON, minHeight: "2.5rem", padding: "0 0.75rem", fontSize: "0.9375rem" };

const STRIP_TILE: CSSProperties = {
  ...phoneButton,
  width: PHONE_TAP_TARGET,
  height: PHONE_TAP_TARGET,
  flexShrink: 0,
  padding: 0,
  overflow: "hidden",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  background: "var(--color-bg-muted)",
};

const STRIP_PICTURE: CSSProperties = { display: "block", width: "100%", height: "100%", objectFit: THUMB_OBJECT_FIT };

const EARLIER_PICTURE: CSSProperties = {
  width: "3rem",
  height: "3rem",
  objectFit: THUMB_OBJECT_FIT,
  borderRadius: "0.25rem",
  background: "var(--color-bg-muted)",
  flexShrink: 0,
};

const BAR: CSSProperties = {
  position: "sticky",
  bottom: 0,
  zIndex: 1,
  display: "flex",
  gap: "0.5rem",
  margin: "auto -1rem calc(-1 * max(1rem, env(safe-area-inset-bottom)))",
  padding: "0.75rem 1rem",
  paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))",
  borderTop: "1px solid var(--color-border)",
  background: "var(--color-bg-elevated)",
};
