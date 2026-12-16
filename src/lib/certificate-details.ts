// The details of a copy's certificate (#3270): who signed it, its number, its date and its verdict,
// beside the certificate status the copy already carries. All four are optional and independent —
// a copy can say "certificate by Mikulski" with no number, or carry a status with no details at all.
// Pure: read by the copy form, the domain write and the AI certificate read alike.

/** The verdict a certificate gives — a closed set (owner, 2026-12-15). Stored as these words; the
 *  column's CHECK holds the same three. */
export const CERTIFICATE_VERDICTS = ["genuine", "with_remarks", "forgery"] as const;
export type CertificateVerdict = (typeof CERTIFICATE_VERDICTS)[number];

export const CERTIFICATE_VERDICT_LABELS: Record<CertificateVerdict, string> = {
  genuine: "Genuine",
  with_remarks: "With remarks",
  forgery: "Forgery",
};

export function isCertificateVerdict(value: unknown): value is CertificateVerdict {
  return typeof value === "string" && (CERTIFICATE_VERDICTS as readonly string[]).includes(value);
}

/** The four details as one record. `date` is a calendar day, `YYYY-MM-DD`, with no time zone. */
export interface CopyCertificateDetails {
  expert: string | null;
  number: string | null;
  date: string | null;
  verdict: CertificateVerdict | null;
}

export const EMPTY_CERTIFICATE_DETAILS: CopyCertificateDetails = {
  expert: null,
  number: null,
  date: null,
  verdict: null,
};

/** The longest expert name or certificate number kept; anything longer is cut, not refused. */
export const MAX_CERTIFICATE_TEXT = 200;

/** An expert name or certificate number as stored: whitespace folded, blank as none, cut to length. */
export function cleanCertificateText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.slice(0, MAX_CERTIFICATE_TEXT).trim();
}

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether `raw` is a real calendar day written `YYYY-MM-DD`, from 1840 (the first stamp) to 2200. */
export function isCertificateDate(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const m = ISO_DAY.exec(raw);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year < 1840 || year > 2200) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** The form's date field: blank is none, anything else must be a real day. */
export function parseCertificateDateInput(
  raw: string
): { ok: true; value: string | null } | { ok: false; message: string } {
  const text = raw.trim();
  if (!text) return { ok: true, value: null };
  if (!isCertificateDate(text)) return { ok: false, message: "The certificate date is not a valid date." };
  return { ok: true, value: text };
}

/** A stored `DATE` column (read back as midnight UTC) as `YYYY-MM-DD`. */
export function isoOfCertificateDate(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

/** `YYYY-MM-DD` as the `Date` Prisma writes into a `DATE` column. */
export function dateOfCertificateIso(iso: string): Date {
  return new Date(`${iso}T00:00:00.000Z`);
}

/** Whether a copy has any of the four details. */
export function hasCertificateDetails(details: CopyCertificateDetails): boolean {
  return Boolean(details.expert || details.number || details.date || details.verdict);
}
