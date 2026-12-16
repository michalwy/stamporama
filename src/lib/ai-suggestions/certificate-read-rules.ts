import {
  CERTIFICATE_VERDICT_LABELS,
  cleanCertificateText,
  isCertificateDate,
  type CertificateVerdict,
  type CopyCertificateDetails,
} from "../certificate-details";
import type { CitedTextBlock } from "./structured-call";

// **Read certificate** (#3270; ADR-0089 §14): a photo or a PDF of a copy's certificate read by the
// model into a proposal — the certificate status from the collection's own dictionary, and the
// expert, number, date and verdict — which the collector ticks and accepts into the copy, or
// cancels. Nothing is written by the read itself, and the file is not kept. Pure: the prompt, the
// schema, reading the two answer shapes and comparing a proposal with the copy as it stands.

/** The five things a certificate read proposes, in the order the dialog lists them. */
export const CERTIFICATE_FIELDS = ["status", "expert", "number", "date", "verdict"] as const;
export type CertificateField = (typeof CERTIFICATE_FIELDS)[number];

export const CERTIFICATE_FIELD_LABELS: Record<CertificateField, string> = {
  status: "Certificate",
  expert: "Expert",
  number: "Certificate number",
  date: "Certificate date",
  verdict: "Verdict",
};

/** The picture types sent as an image; a PDF goes as a document with citations. */
export const CERTIFICATE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const CERTIFICATE_PDF_TYPE = "application/pdf";
/** The largest file accepted — a phone photo or a scanned certificate of a few pages. */
export const MAX_CERTIFICATE_BYTES = 10 * 1024 * 1024;
/** A photo is scaled to this longest edge before it is sent: enough for an expert's small print. */
export const CERTIFICATE_PHOTO_EDGE = 1600;
/** The longest cited passage shown under a value. */
export const MAX_CITED_TEXT = 160;

export type CertificateFileKind = "image" | "pdf";

/** What kind of file `mimeType` is, or null for one the read does not take. */
export function certificateFileKind(mimeType: string): CertificateFileKind | null {
  const type = mimeType.toLowerCase().split(";")[0].trim();
  if (type === CERTIFICATE_PDF_TYPE) return "pdf";
  if ((CERTIFICATE_IMAGE_TYPES as readonly string[]).includes(type)) return "image";
  return null;
}

/** A certificate status as the dictionary holds it. */
export interface CertificateStatusOption {
  id: string;
  name: string;
  abbreviation: string;
}

/** Where one proposed value was read: a page of the PDF and the passage cited. */
export interface CertificateSource {
  page: number | null;
  text: string;
}

/** What the read proposes. `statusText` is what the certificate said when no dictionary entry fits. */
export interface CertificateProposal {
  statusId: string | null;
  statusName: string | null;
  statusText: string | null;
  details: CopyCertificateDetails;
  /** Per field, the places the value was cited from — a PDF read only; empty for a photo. */
  sources: Partial<Record<CertificateField, CertificateSource[]>>;
}

export const CERTIFICATE_SYSTEM_PROMPT = [
  "You read a philatelic certificate (an expertise, attest or certificate of authenticity) for a",
  "stamp collector. Report only what the certificate itself says; never guess a value that is not",
  "written on it. The certificate may be in any language: report names and numbers as written.",
  "The status is which of the collector's certificate kinds this document is, chosen from the list",
  "given; answer none when no entry fits. The expert is the person (or the society) who signed",
  "it. The number is the certificate's own number. The date is the day it was issued, as",
  "YYYY-MM-DD. The verdict is one of: genuine, with remarks (genuine but with faults, repairs,",
  "regumming or other remarks noted), forgery (forged, fake, falsified overprint or cancel).",
].join("\n");

/** The statuses the model chooses from, one per line. */
export function statusListText(statuses: readonly CertificateStatusOption[]): string {
  if (statuses.length === 0) return "The collector has no certificate kinds: answer none for the status.";
  return [
    "The collector's certificate kinds:",
    ...statuses.map((s) => `- ${s.name}${s.abbreviation ? ` (${s.abbreviation})` : ""}`),
  ].join("\n");
}

/** What the photo request asks, after the picture. */
export function imageRequestText(statuses: readonly CertificateStatusOption[]): string {
  return [statusListText(statuses), "", "Read the certificate in the picture above."].join("\n");
}

/** What the PDF request asks, after the document: a fixed line format, read by {@link readCitedAnswer}. */
export function pdfRequestText(statuses: readonly CertificateStatusOption[]): string {
  return [
    statusListText(statuses),
    "",
    "Read the certificate in the document above. Answer with exactly these five lines and nothing",
    "else, writing none where the certificate does not say:",
    "Status: <one of the certificate kinds, or none>",
    "Expert: <who signed it>",
    "Number: <the certificate number>",
    "Date: <YYYY-MM-DD>",
    "Verdict: <genuine, with remarks or forgery>",
  ].join("\n");
}

/** The photo answer's schema (structured outputs). */
export const CERTIFICATE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["status", "expert", "number", "date", "verdict"],
  properties: {
    status: { type: ["string", "null"], description: "One of the collector's certificate kinds, or null." },
    expert: { type: ["string", "null"] },
    number: { type: ["string", "null"] },
    date: { type: ["string", "null"], description: "YYYY-MM-DD" },
    verdict: { type: ["string", "null"], description: "genuine, with remarks or forgery; null when not stated." },
  },
} as const;

/** The answer as the model gave it, before it is matched and checked. */
export interface RawCertificateAnswer {
  status: string | null;
  expert: string | null;
  number: string | null;
  date: string | null;
  verdict: string | null;
}

const NONE_WORDS = new Set(["none", "null", "n/a", "na", "unknown", "not stated", "not given", "-", "—", ""]);

/** A model value with "none", "unknown" and blanks read as no value. */
function valueOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim().replace(/^["'<]+|["'>.]+$/g, "").trim();
  return NONE_WORDS.has(text.toLowerCase()) ? null : text;
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The dictionary entry the model named — by name or abbreviation, case and accents aside. */
export function matchCertificateStatus(
  text: string | null,
  statuses: readonly CertificateStatusOption[]
): CertificateStatusOption | null {
  if (!text) return null;
  const wanted = fold(text);
  if (!wanted) return null;
  return (
    statuses.find((s) => fold(s.name) === wanted) ??
    statuses.find((s) => s.abbreviation && fold(s.abbreviation) === wanted) ??
    // "Fotoattest (FA)" as the model may echo the list line back.
    statuses.find((s) => fold(`${s.name} ${s.abbreviation}`) === wanted) ??
    null
  );
}

/** A verdict word as one of the three, or null for anything else. */
export function readVerdict(text: string | null): CertificateVerdict | null {
  if (!text) return null;
  const v = fold(text);
  if (!v) return null;
  if (/\b(forg|fake|falsif|counterfeit|not genuine)/.test(v)) return "forgery";
  if (/\bremark|fault|repair|regum|with notes|defect/.test(v)) return "with_remarks";
  if (/\bgenuine\b|\bauthentic\b|\becht\b/.test(v)) return "genuine";
  for (const [key, label] of Object.entries(CERTIFICATE_VERDICT_LABELS)) {
    if (fold(label) === v) return key as CertificateVerdict;
  }
  return null;
}

/** A date as `YYYY-MM-DD`: taken as written when it already is, else from `D.M.YYYY` or `D/M/YYYY`. */
export function readCertificateDate(text: string | null): string | null {
  if (!text) return null;
  const t = text.trim();
  if (isCertificateDate(t)) return t;
  const m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(t);
  if (m) {
    const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    if (isCertificateDate(iso)) return iso;
  }
  return null;
}

/** The photo answer as a proposal: the status matched against the dictionary, the rest checked. */
export function proposalOf(
  raw: Partial<RawCertificateAnswer> | null | undefined,
  statuses: readonly CertificateStatusOption[],
  sources: CertificateProposal["sources"] = {}
): CertificateProposal {
  const statusText = valueOf(raw?.status);
  const status = matchCertificateStatus(statusText, statuses);
  return {
    statusId: status?.id ?? null,
    statusName: status?.name ?? null,
    statusText: status ? null : statusText,
    details: {
      expert: cleanCertificateText(valueOf(raw?.expert)),
      number: cleanCertificateText(valueOf(raw?.number)),
      date: readCertificateDate(valueOf(raw?.date)),
      verdict: readVerdict(valueOf(raw?.verdict)),
    },
    sources,
  };
}

const LINE = /^\s*[-*]?\s*\**(status|expert|number|date|verdict)\**\s*:\s*(.*)$/i;

/**
 * The PDF answer — text blocks in the five-line format, each with the passages it cites — as a
 * proposal. The text is laid end to end; a line takes the citations of every block that overlaps it,
 * so a value split across blocks keeps each of its sources. Duplicate passages are shown once.
 */
export function readCitedAnswer(
  blocks: readonly CitedTextBlock[],
  statuses: readonly CertificateStatusOption[]
): CertificateProposal {
  let text = "";
  const spans: { start: number; end: number; citations: CitedTextBlock["citations"] }[] = [];
  for (const block of blocks) {
    spans.push({ start: text.length, end: text.length + block.text.length, citations: block.citations });
    text += block.text;
  }
  const raw: Partial<RawCertificateAnswer> = {};
  const sources: CertificateProposal["sources"] = {};
  let offset = 0;
  for (const line of text.split("\n")) {
    const start = offset;
    const end = offset + line.length;
    offset = end + 1;
    const m = LINE.exec(line);
    if (!m) continue;
    const field = m[1].toLowerCase() as CertificateField;
    if (raw[field] !== undefined) continue;
    raw[field] = m[2];
    const seen = new Set<string>();
    const cited: CertificateSource[] = [];
    for (const span of spans) {
      if (span.end <= start || span.start >= end || span.citations.length === 0) continue;
      for (const c of span.citations) {
        const passage = c.citedText.replace(/\s+/g, " ").trim();
        const key = `${c.startPage ?? ""}|${passage}`;
        if (!passage || seen.has(key)) continue;
        seen.add(key);
        cited.push({
          page: c.startPage,
          text: passage.length > MAX_CITED_TEXT ? `${passage.slice(0, MAX_CITED_TEXT - 1).trimEnd()}…` : passage,
        });
      }
    }
    if (cited.length > 0) sources[field] = cited;
  }
  const proposal = proposalOf(raw, statuses, sources);
  // A source under a value the proposal dropped (none, or an unreadable date) would point at nothing.
  for (const field of CERTIFICATE_FIELDS) {
    if (proposedValue(proposal, field) === null && !(field === "status" && proposal.statusText)) {
      delete proposal.sources[field];
    }
  }
  return proposal;
}

/** Whether the read found anything at all. */
export function proposalIsEmpty(p: CertificateProposal): boolean {
  return CERTIFICATE_FIELDS.every((f) => proposedValue(p, f) === null) && !p.statusText;
}

/** The copy's certificate as it stands, compared against a proposal. */
export interface CurrentCertificate {
  statusId: string | null;
  details: CopyCertificateDetails;
}

/** A field's proposed value as a stored value: the status id, or the detail. */
export function proposedValue(p: CertificateProposal, field: CertificateField): string | null {
  return field === "status" ? p.statusId : p.details[field];
}

function currentValue(c: CurrentCertificate, field: CertificateField): string | null {
  return field === "status" ? c.statusId : c.details[field];
}

/** The fields ticked when the proposal opens: a value proposed that differs from the copy's. */
export function defaultTickedFields(p: CertificateProposal, current: CurrentCertificate): CertificateField[] {
  return CERTIFICATE_FIELDS.filter((f) => {
    const proposed = proposedValue(p, f);
    return proposed !== null && proposed !== currentValue(current, f);
  });
}

/** What accepting the ticked fields writes — only those, and only where a value was proposed. */
export function acceptedChanges(
  p: CertificateProposal,
  ticked: readonly CertificateField[]
): { certificateStatusId?: string; certificate: Partial<CopyCertificateDetails> } {
  const out: { certificateStatusId?: string; certificate: Partial<CopyCertificateDetails> } = { certificate: {} };
  for (const field of ticked) {
    const value = proposedValue(p, field);
    if (value === null) continue;
    if (field === "status") out.certificateStatusId = value;
    else if (field === "verdict") out.certificate.verdict = value as CertificateVerdict;
    else out.certificate[field] = value;
  }
  return out;
}

/** A field's value as the dialog prints it. */
export function certificateValueLabel(
  field: CertificateField,
  value: string | null,
  statuses: readonly CertificateStatusOption[]
): string {
  if (value === null) return "—";
  if (field === "status") return statuses.find((s) => s.id === value)?.name ?? "—";
  if (field === "verdict") return CERTIFICATE_VERDICT_LABELS[value as CertificateVerdict] ?? value;
  return value;
}
