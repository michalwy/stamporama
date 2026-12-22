import "server-only";
import { collectionDb } from "./db-handles";
import { assertCarrierServiceInCollection } from "./carriers";

// Per-platform shipping options (#468, #1909, ADR-0069) — what a platform offers its buyers, at the
// price **the buyer** pays, and the list a sale's shipping is picked from. What sending costs the
// collector is not here: each option links to at most one service of a carrier's global rate list
// (`carriers.ts`), and choosing the option on a sale takes the postage and the usual packing supplies
// from that service.
//
// Shaped after `certificate-statuses.ts` (owner assertion, `*InUseError` on delete); the parent is
// the **platform**, since what buyers are offered is the marketplace's. Ordered by name.

/** One shipping option as the dictionary UI and the sale pickers read it. */
export interface ShippingOptionData {
  id: string;
  platformId: string;
  name: string;
  /** What the buyer pays for it now, fixed to 2 decimals — what `{shippingOptions}` lists. */
  price: string;
  currency: string;
  /** The carrier service it is sent by, or null where it was never said: a sale choosing it then has
   * its postage entered by hand and no supplies filled in. */
  service: ShippingOptionServiceData | null;
}

/** The linked service, as much of it as the option's readers need. */
export interface ShippingOptionServiceData {
  id: string;
  carrierId: string;
  carrierName: string;
  name: string;
  /** The collector's postage now, fixed to 2 decimals — what a sale's postage is pre-filled with. */
  cost: string;
  currency: string;
  /** Its usual packing supplies, by supply name (#1899). */
  supplies: { supplyId: string; name: string; quantity: number }[];
}

async function assertCollectionOwner(ownerId: string, collectionId: string): Promise<void> {
  const col = await collectionDb(collectionId).collection.findUnique({
    where: { id: collectionId },
    select: { ownerId: true },
  });
  if (!col || col.ownerId !== ownerId) {
    throw new Error("Collection not found or access denied.");
  }
}

/** The option is one of the collection's, and the collection is the caller's — or this throws. */
async function assertOptionOwner(
  ownerId: string,
  collectionId: string,
  optionId: string
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  const option = await collectionDb(collectionId).shippingOption.findUnique({
    where: { id: optionId, collectionId },
    select: { id: true },
  });
  if (!option) throw new Error("Shipping option not found.");
}

/** Check the platform exists in the collection — the same guard the sale/offer writers apply
 * before routing anything to a platform. */
async function assertPlatform(collectionId: string, platformId: string): Promise<void> {
  const platform = await collectionDb(collectionId).platform.findFirst({
    where: { id: platformId, collectionId },
    select: { id: true },
  });
  if (!platform) throw new Error("Platform not found in this collection.");
}

const SERVICE_SELECT = {
  select: {
    id: true,
    carrierId: true,
    name: true,
    cost: true,
    currency: true,
    carrier: { select: { name: true } },
    supplies: {
      orderBy: { supply: { name: "asc" } },
      select: { supplyId: true, quantity: true, supply: { select: { name: true } } },
    },
  },
} as const;

export async function getShippingOptions(
  ownerId: string,
  collectionId: string,
  platformId: string
): Promise<ShippingOptionData[]> {
  await assertCollectionOwner(ownerId, collectionId);
  const platform = await collectionDb(collectionId).platform.findUnique({
    where: { id: platformId, collectionId },
    select: { id: true },
  });
  if (!platform) throw new Error("Platform not found.");
  const rows = await collectionDb(collectionId).shippingOption.findMany({
    where: { platformId, collectionId },
    orderBy: { name: "asc" },
    select: {
      id: true,
      platformId: true,
      name: true,
      price: true,
      currency: true,
      service: SERVICE_SELECT,
    },
  });
  return rows.map((o) => ({
    id: o.id,
    platformId: o.platformId,
    name: o.name,
    price: o.price.toFixed(2),
    currency: o.currency,
    service: o.service && {
      id: o.service.id,
      carrierId: o.service.carrierId,
      carrierName: o.service.carrier.name,
      name: o.service.name,
      cost: o.service.cost.toFixed(2),
      currency: o.service.currency,
      supplies: o.service.supplies.map((s) => ({
        supplyId: s.supplyId,
        name: s.supply.name,
        quantity: s.quantity,
      })),
    },
  }));
}

export interface ShippingOptionInput {
  name: string;
  /** What the buyer pays, already parsed to a 2-dp amount. */
  price: string;
  currency: string;
  /** The carrier service it is sent by, or null for none. Checked against the option's own
   * collection, since the rate list is the collection's. */
  serviceId: string | null;
}

async function resolveService(collectionId: string, serviceId: string | null): Promise<string | null> {
  if (!serviceId) return null;
  await assertCarrierServiceInCollection(collectionId, serviceId);
  return serviceId;
}

export async function createShippingOption(
  ownerId: string,
  collectionId: string,
  platformId: string,
  input: ShippingOptionInput
): Promise<void> {
  await assertCollectionOwner(ownerId, collectionId);
  await assertPlatform(collectionId, platformId);
  await collectionDb(collectionId).shippingOption.create({
    data: {
      collectionId,
      platformId,
      serviceId: await resolveService(collectionId, input.serviceId),
      name: input.name,
      price: input.price,
      currency: input.currency,
    },
  });
}

export async function updateShippingOption(
  ownerId: string,
  collectionId: string,
  optionId: string,
  input: ShippingOptionInput
): Promise<void> {
  await assertOptionOwner(ownerId, collectionId, optionId);
  await collectionDb(collectionId).shippingOption.update({
    where: { id: optionId, collectionId },
    data: {
      serviceId: await resolveService(collectionId, input.serviceId),
      name: input.name,
      price: input.price,
      currency: input.currency,
    },
  });
}

/** How many sales still point at this option. The FK is `Restrict`, so this only turns the database
 * error into a sentence naming the count — and a rename remains the way to correct an option whose
 * sales you want to keep. */
export async function countSalesUsingShippingOption(
  collectionId: string,
  optionId: string
): Promise<number> {
  return collectionDb(collectionId).sale.count({ where: { shippingOptionId: optionId } });
}

export class ShippingOptionInUseError extends Error {
  constructor(readonly saleCount: number) {
    super("Shipping option is in use by sales.");
    this.name = "ShippingOptionInUseError";
  }
}

export async function deleteShippingOption(
  ownerId: string,
  collectionId: string,
  optionId: string
): Promise<void> {
  await assertOptionOwner(ownerId, collectionId, optionId);
  const saleCount = await countSalesUsingShippingOption(collectionId, optionId);
  if (saleCount > 0) throw new ShippingOptionInUseError(saleCount);
  await collectionDb(collectionId).shippingOption.delete({ where: { id: optionId, collectionId } });
}

/** An option a sale claims its buyer chose, as the sale writer needs it: its name to snapshot and the
 * linked service's postage to pre-fill, or null postage where it links to none. */
export interface ResolvedShippingOption {
  id: string;
  name: string;
  /** The carrier service the option is linked to — what a sale choosing it is *sent as* unless the
   * sale names another (#1923). */
  serviceId: string | null;
  postage: { cost: string; currency: string } | null;
}

/** Resolve an option a sale claims its buyer chose (#468): it must exist and belong to the sale's own
 * platform, since the list is the platform's. */
export async function resolveShippingOptionForPlatform(
  collectionId: string,
  platformId: string,
  optionId: string
): Promise<ResolvedShippingOption> {
  const option = await collectionDb(collectionId).shippingOption.findFirst({
    where: { id: optionId, collectionId, platformId },
    select: { id: true, name: true, serviceId: true, service: { select: { cost: true, currency: true } } },
  });
  if (!option) throw new Error("Shipping option not found on this sale's platform.");
  return {
    id: option.id,
    name: option.name,
    serviceId: option.serviceId,
    postage: option.service
      ? { cost: option.service.cost.toFixed(2), currency: option.service.currency }
      : null,
  };
}
