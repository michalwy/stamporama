"use client";

import { useRef, useState, useTransition, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { deleteLotCheckAction } from "@/app/actions/lot-checks";
import { AuctionLotFormDialog } from "@/app/c/[collectionSlug]/auctions/auction-lot-form-dialog";
import { useInvalidateAuctions } from "@/app/c/[collectionSlug]/auctions/use-auctions-query";
import { PurchaseFormDialog } from "@/app/c/[collectionSlug]/purchases/purchase-form-dialog";
import { useInvalidatePurchases } from "@/app/c/[collectionSlug]/purchases/use-purchases-query";
import { LotPhoto } from "@/app/c/[collectionSlug]/shared/lot-check-photo";
import {
  LOT_CARD,
  LOT_NOTE,
  LotConditionSwitch,
  LotCounts,
  LotPhotoStates,
  LotPrice,
  LotStampList,
  type LotCondition,
} from "@/app/c/[collectionSlug]/shared/lot-check-parts";
import { photoFullUrl, photoThumbUrl } from "@/app/c/[collectionSlug]/shared/photo-url";
import { RowActionsMenu, type RowAction } from "@/app/c/[collectionSlug]/shared/row-actions-menu";
import { UploadsProgress } from "@/app/c/[collectionSlug]/shared/uploads-progress";
import { LOT_PHOTO_ID, useLotCheck, useLotPicking, type LotCheckScreen } from "@/app/c/[collectionSlug]/shared/use-lot-check";
import { usePictureDrop } from "@/app/c/[collectionSlug]/shared/use-picture-drop";
import { baseBtn } from "@/app/button-style";
import { ConfirmDialog } from "@/app/dialog-shell";
import { Icon } from "@/app/icons";
import { PhotoLightbox, THUMB_OBJECT_FIT } from "@/app/photo-viewer";
import { Screen } from "@/app/screen";
import { useToast } from "@/app/toast-provider";
import type { LotCheckSummary, LotCheckView } from "@/lib/ai-suggestions/lot-check";
import { MAX_LOT_CHECK_PHOTOS } from "@/lib/ai-suggestions/lot-check-rules";
import { boughtLot, checkedLotLines, lotCheckLine, lotRows } from "@/lib/ai-suggestions/lot-check-view";
import type { CollectionAreaData } from "@/lib/areas";
import { PHONE_PURCHASE_STAMP_LIMIT } from "@/lib/phone-purchase-rules";
import { LotToAuctionDialog, newAuctionLines } from "./lot-to-auction-dialog";

const screenPath = (slug: string, checkId?: string) =>
  `/c/${slug}/worth-buying${checkId ? `?check=${encodeURIComponent(checkId)}` : ""}`;

/**
 * *Worth buying?* at the desk (#3817): a lot seen online, its pictures dropped or pasted in, the photo with its
 * numbered stamps beside the list of them. The pieces are the phone's (`lot-check-parts.tsx`).
 */
export function DeskLotCheck({
  collectionId,
  collectionSlug,
  initial,
  earlier,
  conditions,
  areas,
  today,
}: {
  collectionId: string;
  collectionSlug: string;
  initial: LotCheckView | null;
  earlier: LotCheckSummary[];
  conditions: readonly LotCondition[];
  areas: CollectionAreaData[];
  today: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const screen = useLotCheck(collectionId, initial, (id) => router.replace(screenPath(collectionSlug, id), { scroll: false }));
  const { check, uploads } = screen;
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const takes = uploads === null && (check === null || (check.purchaseId === null && check.photos.length < MAX_LOT_CHECK_PHOTOS));
  const { over, dropProps } = usePictureDrop({
    enabled: takes && dialog === null,
    onPictures: (files) => void screen.addPhotos(files),
    onNothing: () => toast({ message: "That was no picture. Copy the picture itself and paste it here.", tone: "error" }),
  });
  return (
    <Screen height="window">
      <div {...dropProps} style={{ display: "flex", flexDirection: "column", gap: "1rem", flex: 1, minHeight: 0, ...(over ? DROPPING : {}) }}>
        {check ? (
          <CheckedLot
            collectionId={collectionId}
            collectionSlug={collectionSlug}
            check={check}
            screen={screen}
            conditions={conditions}
            areas={areas}
            today={today}
            takes={takes}
            dialog={dialog}
            setDialog={setDialog}
          />
        ) : (
          <>
            <h2 style={TITLE}>Worth buying?</h2>
            <PictureButton
              label="Drop the lot’s photos here, paste them, or press to choose"
              disabled={!takes}
              style={DROP_AREA}
              onPictures={(files) => void screen.addPhotos(files)}
            />
            <UploadsProgress uploads={uploads} />
            {screen.error && <ErrorLine>{screen.error}</ErrorLine>}
            <p style={{ ...LOT_NOTE, maxWidth: "44rem" }}>
              The AI reads every stamp on the photos, and you see which ones you look for, what they are worth and whether
              the price is right. Prices and what you own are never sent.
            </p>
            <EarlierChecks collectionId={collectionId} collectionSlug={collectionSlug} earlier={earlier} />
          </>
        )}
      </div>
    </Screen>
  );
}

type OpenDialog = "buy" | "auction" | "newLot" | "delete" | { enlarged: number } | null;

function CheckedLot({
  collectionId,
  collectionSlug,
  check,
  screen,
  conditions,
  areas,
  today,
  takes,
  dialog,
  setDialog,
}: {
  collectionId: string;
  collectionSlug: string;
  check: LotCheckView;
  screen: LotCheckScreen;
  conditions: readonly LotCondition[];
  areas: CollectionAreaData[];
  today: string;
  takes: boolean;
  dialog: OpenDialog;
  setDialog: (dialog: OpenDialog) => void;
}) {
  const { toast } = useToast();
  const { invalidateAll: invalidateAuctions } = useInvalidateAuctions();
  const picking = useLotPicking(check, true);
  const { shown } = picking;
  const rows = lotRows(check);
  const open = check.purchaseId === null;
  const found = check.stamps.length > 0;
  const { lines, unknown } = checkedLotLines(check);
  const pictures = check.photos.flatMap((p, i) =>
    p.photoId ? [{ key: p.id, src: photoFullUrl(collectionId, p.photoId), label: `Photo ${i + 1}` }] : []
  );
  const shownNumber = check.photos.findIndex((p) => p.id === shown?.id) + 1;
  const close = () => setDialog(null);
  const rest: RowAction[] = [
    ...(open && check.photos.length > 1 && shown
      ? [{ key: "photo", label: `Take photo ${shownNumber} out`, icon: "remove" as const, disabled: screen.saving, onSelect: () => screen.removePhoto(shown.id) }]
      : []),
    { key: "delete", label: "Delete this check", icon: "delete", danger: true, separatorBefore: true, onSelect: () => setDialog("delete") },
  ];

  return (
    <>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
        <h2 style={{ ...TITLE, marginRight: "auto" }}>Worth buying?</h2>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
          <Link href={screenPath(collectionSlug)} style={{ ...SECONDARY, textDecoration: "none" }}>
            Check another lot
          </Link>
          <PictureButton label="Add photos" disabled={!takes} style={SECONDARY} onPictures={(files) => void screen.addPhotos(files)} />
          {check.purchaseId ? (
            <Link href={`/c/${collectionSlug}/purchases/${check.purchaseId}`} style={{ ...PRIMARY, textDecoration: "none" }}>
              Open the purchase
            </Link>
          ) : (
            <>
              <button type="button" disabled={lines.length === 0} style={{ ...SECONDARY, ...(lines.length === 0 ? OFF : {}) }} onClick={() => setDialog("auction")}>
                <Icon name="auctions" /> It is at an auction
              </button>
              <button
                type="button"
                disabled={screen.uploads !== null}
                style={PRIMARY}
                // A price typed a moment ago is saved first: the purchase opens with it.
                onClick={() => void screen.settled().then(() => setDialog("buy"))}
              >
                I am buying it
              </button>
            </>
          )}
          <RowActionsMenu actions={rest} />
        </div>
      </header>
      <UploadsProgress uploads={screen.uploads} />
      {screen.error && <ErrorLine>{screen.error}</ErrorLine>}
      <LotPhotoStates check={check} screen={screen} button={SECONDARY} />
      <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 3fr) minmax(26rem, 2fr)", gap: "1.25rem", flex: 1, minHeight: 0 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem", minHeight: 0 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem", padding: "2px" }}>
            {check.photos.length > 1 &&
              check.photos.map((photo, i) => (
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
            {shown?.photoId && (
              <button
                type="button"
                style={{ ...SECONDARY, marginLeft: "auto" }}
                onClick={() => setDialog({ enlarged: pictures.findIndex((p) => p.key === shown.id) })}
              >
                <Icon name="enlarge" /> Full size
              </button>
            )}
          </div>
          <div id={LOT_PHOTO_ID} style={{ flex: 1, minHeight: 0, overflowY: "auto", borderRadius: "0.5rem" }}>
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
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem", minHeight: 0, overflowY: "auto", padding: "2px" }}>
          {found && (
            <LotCounts
              counts={check.counts}
              onPick={(group) => document.getElementById(`lot-group-${group}`)?.scrollIntoView({ behavior: "smooth", block: "start" })}
            />
          )}
          {found && (
            <LotConditionSwitch conditions={conditions} chosen={check.conditionId} onChoose={(conditionId) => screen.setTerms({ conditionId })} thumb={false} />
          )}
          <LotPrice key={`${check.id} ${screen.loaded}`} check={check} onTerms={screen.setTerms} disabled={!open} thumb={false} />
          {found ? (
            <LotStampList
              collectionId={collectionId}
              check={check}
              rows={rows}
              screen={screen}
              picking={picking}
              stampHref={(stampId) => `/c/${collectionSlug}/stamps/${stampId}`}
              thumb={false}
            />
          ) : (
            !check.reading && check.photos.some((p) => p.status === "done") && <p style={LOT_NOTE}>No stamps were found on the photo.</p>
          )}
        </div>
      </div>

      {typeof dialog === "object" && dialog !== null && (
        <PhotoLightbox photos={pictures} index={dialog.enlarged} onIndex={(i) => setDialog({ enlarged: i })} onClose={close} />
      )}
      {dialog === "buy" && (
        <BuyDialog collectionId={collectionId} collectionSlug={collectionSlug} check={check} today={today} onClose={close} />
      )}
      {dialog === "auction" && (
        <LotToAuctionDialog
          collectionId={collectionId}
          lines={lines}
          unknown={unknown}
          onClose={close}
          onNew={() => setDialog("newLot")}
          onSaved={(lot) => {
            close();
            void invalidateAuctions(collectionId);
            toast({
              message: "The lot’s lines are saved",
              href: `/c/${collectionSlug}/auctions/sales/${lot.saleId}?lot=${lot.id}`,
              linkLabel: "Open the auction lot",
            });
          }}
        />
      )}
      {dialog === "newLot" && (
        <AuctionLotFormDialog
          mode="add"
          collectionId={collectionId}
          areas={areas}
          initialLines={newAuctionLines(lines)}
          onClose={close}
          onSaved={() => {
            close();
            void invalidateAuctions(collectionId);
            toast({ message: "Auction lot added", href: `/c/${collectionSlug}/auctions`, linkLabel: "Open auction lots" });
          }}
        />
      )}
      {dialog === "delete" && (
        <DeleteDialog collectionId={collectionId} collectionSlug={collectionSlug} checkId={check.id} bought={!open} onClose={close} />
      )}
    </>
  );
}

/** The purchase the lot becomes, in the form every purchase is added with. */
function BuyDialog({
  collectionId,
  collectionSlug,
  check,
  today,
  onClose,
}: {
  collectionId: string;
  collectionSlug: string;
  check: LotCheckView;
  today: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const { invalidateList, invalidateContacts } = useInvalidatePurchases();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <PurchaseFormDialog
      mode="add"
      collectionId={collectionId}
      baseCurrency={check.price.currency}
      today={today}
      lot={boughtLot(check, PHONE_PURCHASE_STAMP_LIMIT)}
      isPending={isPending}
      error={error}
      onClose={onClose}
      onSubmit={(formData) =>
        startTransition(async () => {
          const { createPurchaseAction } = await import("@/app/actions/purchases");
          const result = await createPurchaseAction(collectionId, formData);
          if (result.status === "error") {
            setError(result.message);
            return;
          }
          void invalidateList(collectionId);
          void invalidateContacts(collectionId);
          router.push(`/c/${collectionSlug}/purchases/${result.id}`);
        })
      }
    />
  );
}

function DeleteDialog({
  collectionId,
  collectionSlug,
  checkId,
  bought,
  onClose,
}: {
  collectionId: string;
  collectionSlug: string;
  checkId: string;
  bought: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <ConfirmDialog
      title="Delete this check"
      message={bought ? "The check goes. The purchase and its photos stay." : "The check goes, with its photos."}
      actionLabel="Delete"
      pendingLabel="Deleting…"
      onClose={onClose}
      onConfirm={() =>
        startTransition(async () => {
          const result = await deleteLotCheckAction(collectionId, checkId);
          if (result.status === "error") {
            setError(result.message);
            return;
          }
          // The screen stays, without a check: what is open on it is its own to close.
          onClose();
          router.replace(screenPath(collectionSlug));
        })
      }
      isPending={isPending}
      error={error}
    />
  );
}

function EarlierChecks({ collectionId, collectionSlug, earlier }: { collectionId: string; collectionSlug: string; earlier: LotCheckSummary[] }) {
  if (earlier.length === 0) return null;
  return (
    <section style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
      <h3 style={{ margin: "0.5rem 0 0", fontSize: "0.9375rem", fontWeight: 600, color: "var(--color-text-secondary)" }}>Earlier checks</h3>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(26rem, 1fr))", gap: "0.5rem" }}>
        {earlier.map((e) => (
          <Link
            key={e.id}
            href={screenPath(collectionSlug, e.id)}
            style={{ ...LOT_CARD, display: "flex", alignItems: "center", gap: "0.75rem", color: "var(--color-text-primary)", textDecoration: "none" }}
          >
            {e.photoId ? (
              // eslint-disable-next-line @next/next/no-img-element -- the collection's own photo route
              <img src={photoThumbUrl(collectionId, e.photoId)} alt="" loading="lazy" style={EARLIER_PICTURE} />
            ) : (
              <span style={EARLIER_PICTURE} />
            )}
            <span style={{ minWidth: 0, fontSize: "0.875rem", lineHeight: 1.4 }}>{lotCheckLine(e)}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/** Chooses pictures off the disk, several at once. */
function PictureButton({
  label,
  disabled,
  style,
  onPictures,
}: {
  label: string;
  disabled: boolean;
  style: CSSProperties;
  onPictures: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" disabled={disabled} onClick={() => input.current?.click()} style={{ ...style, ...(disabled ? OFF : {}) }}>
        <Icon name="add" /> {label}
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

const TITLE: CSSProperties = { margin: 0, fontSize: "1.25rem", fontWeight: 600, color: "var(--color-text-primary)" };
const SECONDARY: CSSProperties = {
  ...baseBtn,
  gap: "0.375rem",
  background: "var(--color-bg-elevated)",
  border: "1px solid var(--color-border-strong)",
  color: "var(--color-text-secondary)",
};
const PRIMARY: CSSProperties = { ...baseBtn, background: "var(--color-action-primary)", color: "#fff", fontWeight: 600 };
const OFF: CSSProperties = { opacity: 0.6, cursor: "default" };
const DROPPING: CSSProperties = { outline: "2px dashed var(--color-accent)", outlineOffset: "0.5rem", borderRadius: "0.5rem" };
const DROP_AREA: CSSProperties = {
  ...baseBtn,
  gap: "0.375rem",
  minHeight: "11rem",
  border: "1px dashed var(--color-border-strong)",
  borderRadius: "0.5rem",
  background: "var(--color-bg-elevated)",
  color: "var(--color-text-secondary)",
};
const STRIP_TILE: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "3rem",
  height: "3rem",
  padding: 0,
  overflow: "hidden",
  borderRadius: "0.375rem",
  border: "1px solid var(--color-border)",
  background: "var(--color-bg-muted)",
  cursor: "pointer",
};
const STRIP_PICTURE: CSSProperties = { display: "block", width: "100%", height: "100%", objectFit: THUMB_OBJECT_FIT };
const EARLIER_PICTURE: CSSProperties = {
  width: "3.5rem",
  height: "3.5rem",
  objectFit: THUMB_OBJECT_FIT,
  borderRadius: "0.25rem",
  background: "var(--color-bg-muted)",
  flexShrink: 0,
};
