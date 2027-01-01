"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { signInPath } from "@/lib/sign-in-redirect";
import { auth } from "@/lib/auth";
import {
  createCatalogVendor,
  updateCatalogVendor,
  deleteCatalogVendor,
  createCatalogName,
  updateCatalogName,
  deleteCatalogName,
  createCatalogEdition,
  updateCatalogEdition,
  deleteCatalogEdition,
  getCatalogTree,
  loadStandardCatalogs,
  type CatalogVendorData,
} from "@/lib/catalog";
import { resolveStandardPicks, type StandardCatalogPick } from "@/lib/standard-catalogs";
import { parseManualShare, type ManualShare } from "@/lib/manual-percentage";

export type CatalogActionState =
  | { status: "idle" }
  | { status: "success" }
  | { status: "error"; message: string };

const MANUAL_PERCENT_ERROR = "Enter a percent of the catalogue price, such as 15 or 6.5, or leave it blank.";

/** The manual percentage of a catalogue or a vendor, or the divisor an older page sends (#3773). */
function readManualShare(formData: FormData): ManualShare | undefined | "invalid" {
  return parseManualShare({
    percent: formData.get("manualPercent") as string | null,
    factor: formData.get("manualFactor") as string | null,
  });
}

async function getSession() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) redirect(await signInPath());
  return session;
}

export async function createCatalogVendorAction(
  collectionId: string,
  formData: FormData
): Promise<CatalogActionState> {
  const session = await getSession();
  const name = ((formData.get("name") as string | null) ?? "").trim();
  const abbreviation = ((formData.get("abbreviation") as string | null) ?? "").trim();
  if (!name) return { status: "error", message: "Name is required." };
  if (!abbreviation) return { status: "error", message: "Abbreviation is required." };
  const manual = readManualShare(formData);
  if (manual === "invalid") return { status: "error", message: MANUAL_PERCENT_ERROR };
  try {
    await createCatalogVendor(session.user.id, collectionId, { name, abbreviation, manual });
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to create vendor. Please try again." };
  }
}

/** *Load standard catalogs* (#3607): the ticked vendors and books, and only those the set holds. */
export async function loadStandardCatalogsAction(
  collectionId: string,
  picks: StandardCatalogPick[]
): Promise<CatalogActionState> {
  const session = await getSession();
  const vendors = resolveStandardPicks(picks);
  if (!vendors) return { status: "error", message: "The list has changed. Close it, reload the page and try again." };
  if (vendors.length === 0) return { status: "error", message: "Tick at least one book to load." };
  try {
    await loadStandardCatalogs(session.user.id, collectionId, vendors);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to load the catalogs. Please try again." };
  }
}

export async function updateCatalogVendorAction(
  collectionId: string,
  vendorId: string,
  formData: FormData
): Promise<CatalogActionState> {
  const session = await getSession();
  const name = ((formData.get("name") as string | null) ?? "").trim();
  const abbreviation = ((formData.get("abbreviation") as string | null) ?? "").trim();
  if (!name) return { status: "error", message: "Name is required." };
  if (!abbreviation) return { status: "error", message: "Abbreviation is required." };
  const manual = readManualShare(formData);
  if (manual === "invalid") return { status: "error", message: MANUAL_PERCENT_ERROR };
  try {
    await updateCatalogVendor(session.user.id, collectionId, vendorId, { name, abbreviation, manual });
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to update vendor. Please try again." };
  }
}

export async function deleteCatalogVendorAction(
  collectionId: string,
  vendorId: string
): Promise<CatalogActionState> {
  const session = await getSession();
  try {
    await deleteCatalogVendor(session.user.id, collectionId, vendorId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to delete vendor. Please try again." };
  }
}

export async function createCatalogNameAction(
  collectionId: string,
  vendorId: string,
  formData: FormData
): Promise<CatalogActionState> {
  const session = await getSession();
  const name = ((formData.get("name") as string | null) ?? "").trim();
  const currency = ((formData.get("currency") as string | null) ?? "").trim();
  if (!name) return { status: "error", message: "Name is required." };
  if (!currency) return { status: "error", message: "Currency is required." };
  const manual = readManualShare(formData);
  if (manual === "invalid") return { status: "error", message: MANUAL_PERCENT_ERROR };
  try {
    await createCatalogName(session.user.id, collectionId, vendorId, { name, currency, manual });
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to create catalog name. Please try again." };
  }
}

export async function updateCatalogNameAction(
  collectionId: string,
  nameId: string,
  formData: FormData
): Promise<CatalogActionState> {
  const session = await getSession();
  const name = ((formData.get("name") as string | null) ?? "").trim();
  const currency = ((formData.get("currency") as string | null) ?? "").trim();
  if (!name) return { status: "error", message: "Name is required." };
  if (!currency) return { status: "error", message: "Currency is required." };
  const manual = readManualShare(formData);
  if (manual === "invalid") return { status: "error", message: MANUAL_PERCENT_ERROR };
  try {
    await updateCatalogName(session.user.id, collectionId, nameId, { name, currency, manual });
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to update catalog name. Please try again." };
  }
}

export async function deleteCatalogNameAction(
  collectionId: string,
  nameId: string
): Promise<CatalogActionState> {
  const session = await getSession();
  try {
    await deleteCatalogName(session.user.id, collectionId, nameId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to delete catalog name. Please try again." };
  }
}

export async function createCatalogEditionAction(
  collectionId: string,
  catalogNameId: string,
  formData: FormData
): Promise<CatalogActionState> {
  const session = await getSession();
  const yearRaw = ((formData.get("year") as string | null) ?? "").trim();
  const year = parseInt(yearRaw, 10);
  if (!yearRaw || isNaN(year) || year < 1840 || year > 2100) {
    return { status: "error", message: "A valid year is required." };
  }
  try {
    await createCatalogEdition(session.user.id, collectionId, catalogNameId, { year });
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to create edition. Please try again." };
  }
}

export async function updateCatalogEditionAction(
  collectionId: string,
  editionId: string,
  formData: FormData
): Promise<CatalogActionState> {
  const session = await getSession();
  const yearRaw = ((formData.get("year") as string | null) ?? "").trim();
  const year = parseInt(yearRaw, 10);
  if (!yearRaw || isNaN(year) || year < 1840 || year > 2100) {
    return { status: "error", message: "A valid year is required." };
  }
  try {
    await updateCatalogEdition(session.user.id, collectionId, editionId, { year });
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to update edition. Please try again." };
  }
}

export async function deleteCatalogEditionAction(
  collectionId: string,
  editionId: string
): Promise<CatalogActionState> {
  const session = await getSession();
  try {
    await deleteCatalogEdition(session.user.id, collectionId, editionId);
    return { status: "success" };
  } catch {
    return { status: "error", message: "Failed to delete edition. Please try again." };
  }
}

export async function getCatalogTreeAction(
  collectionId: string
): Promise<CatalogVendorData[]> {
  const session = await getSession();
  return getCatalogTree(session.user.id, collectionId);
}
