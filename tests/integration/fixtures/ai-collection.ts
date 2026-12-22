import sharp from "sharp";
import { saveAiApiKey } from "../../../src/lib/ai-suggestions/settings";
import { prisma } from "../../../src/lib/db";
import { createPurchase } from "../../../src/lib/purchases";
import type { Box } from "../../../src/lib/scan-boxes";
import { commitCut, uploadSheet } from "../../../src/lib/scan-sheets";
import { getActiveStorage } from "../../../src/lib/storage";
import { variantKey } from "../../../src/lib/storage/keys";

const KEY = "sk-ant-api03-test-key-0123456789abcdefghijklmnopqrstuvwxyz";
const HOUR = 3600_000;

export async function aiUser(id: string): Promise<string> {
  const at = new Date();
  const user = { id, name: id, email: `${id}@example.com`, emailVerified: true, createdAt: at, updatedAt: at };
  await prisma.user.create({ data: user });
  return id;
}

/** A collection with AI suggestions on and a key added an hour ago. */
export async function aiCollection(ownerId: string, slug: string, key = KEY): Promise<string> {
  const { id: collectionId } = await prisma.collection.create({ data: { slug, name: slug, baseCurrency: "EUR", ownerId } });
  await saveAiApiKey(ownerId, collectionId, key);
  await prisma.aiSuggestionSettings.update({
    where: { collectionId },
    data: { enabled: true, monthlyLimitCents: 500, keyAddedAt: new Date(Date.now() - HOUR) },
  });
  return collectionId;
}

/** Nothing is left of the month's limit. */
export async function spendTheLimit(collectionId: string): Promise<void> {
  await prisma.aiUsage.create({
    data: { collectionId, purpose: "check", model: "claude-haiku-5-5", inputTokens: 1, outputTokens: 1, costMicroUsd: 5_000_000 },
  });
}

const picture = (width: number, height: number, red = 180) =>
  sharp({ create: { width, height, channels: 3, background: { r: red, g: 40, b: 60 } } });

export const phonePhoto = (): Promise<Buffer> => picture(900, 700).jpeg().toBuffer();

/** Stamps with a photo and every catalogue field empty: what a catalogue fill sends. */
export async function stampsToFill(collectionId: string, count: number): Promise<string[]> {
  const bytes = await picture(40, 50).png().toBuffer();
  const storage = getActiveStorage();
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const { id } = await prisma.stamp.create({ data: { collectionId } });
    const storageKey = `test/ai-fill-${id}`;
    await storage.put(variantKey(storageKey, "full", "image/png"), bytes, "image/png", "work");
    await prisma.photo.create({
      data: {
        stampId: id,
        role: "main",
        storageBackend: storage.backend,
        storageKey,
        mime: "image/png",
        width: 40,
        height: 50,
        sizeBytes: bytes.length,
      },
    });
    ids.push(id);
  }
  return ids;
}

/** Tiles cut from a card and waiting to be identified, none of them in line for a live read. */
export async function waitingTiles(ownerId: string, collectionId: string, count: number): Promise<string[]> {
  const boxes: Box[] = Array.from({ length: count }, (_, i) => ({ x: 50 + i * 300, y: 50, w: 236, h: 354 }));
  const profile = await prisma.scanningProfile.create({ data: { collectionId, name: "Scanner", nominalDpi: 1200 } });
  await prisma.collection.update({ where: { id: collectionId }, data: { defaultScanningProfileId: profile.id } });
  const purchase = await createPurchase(ownerId, collectionId, { currency: "EUR", purchasedAt: "2026-12-01" });
  const source = await sharp({ create: { width: 100 + count * 300, height: 460, channels: 3, background: { r: 0, g: 0, b: 0 } } })
    .composite(
      await Promise.all(boxes.map(async (b, i) => ({ input: await picture(b.w, b.h, 90 + i * 50).png().toBuffer(), left: b.x, top: b.y })))
    )
    .png()
    .toBuffer();
  const sheet = await uploadSheet(ownerId, { collectionId, purchaseId: purchase.id }, { source, mime: "image/png", side: "front" });
  await commitCut(ownerId, collectionId, sheet.id, boxes);
  const tiles = await prisma.scanTile.findMany({ where: { frontSheetId: sheet.id }, orderBy: { position: "asc" }, select: { id: true } });
  const ids = tiles.map((t) => t.id);
  await prisma.scanTileSuggestion.deleteMany({ where: { tileId: { in: ids } } });
  return ids;
}

/** The minutes go by after which a batch whose sending was cut off is looked for. */
export async function whileBatchWasUnknown(collectionId: string): Promise<void> {
  await prisma.aiBatch.updateMany({
    where: { collectionId, status: "sending" },
    data: { createdAt: new Date(Date.now() - 4 * 60_000) },
  });
}

/** Everything that hangs on these users, and the users. */
export async function removeAiUser(id: string): Promise<void> {
  await prisma.collection.deleteMany({ where: { ownerId: id } });
  await prisma.user.deleteMany({ where: { id } });
}
