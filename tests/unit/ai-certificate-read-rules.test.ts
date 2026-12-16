import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  acceptedChanges,
  certificateFileKind,
  certificateValueLabel,
  defaultTickedFields,
  matchCertificateStatus,
  pdfRequestText,
  proposalIsEmpty,
  proposalOf,
  readCertificateDate,
  readCitedAnswer,
  readVerdict,
} from "@/lib/ai-suggestions/certificate-read-rules";
import {
  cleanCertificateText,
  EMPTY_CERTIFICATE_DETAILS,
  hasCertificateDetails,
  isCertificateDate,
  parseCertificateDateInput,
} from "@/lib/certificate-details";

// **Read certificate** (#3270): the two answer shapes — a photo's schema-forced JSON and a PDF's
// cited five lines — read into one proposal, matched against the collection's certificate kinds, and
// compared with the copy as it stands.

const STATUSES = [
  { id: "s-att", name: "Attest", abbreviation: "A" },
  { id: "s-fa", name: "Fotoattest", abbreviation: "FA" },
  { id: "s-cert", name: "Certificate", abbreviation: "C" },
];

describe("certificate details", () => {
  it("checks a calendar day", () => {
    assert.equal(isCertificateDate("2024-02-29"), true);
    assert.equal(isCertificateDate("2023-02-29"), false);
    assert.equal(isCertificateDate("1700-01-01"), false);
    assert.equal(isCertificateDate("12.03.2020"), false);
  });

  it("reads the form's date field, blank as none", () => {
    assert.deepEqual(parseCertificateDateInput(" "), { ok: true, value: null });
    assert.deepEqual(parseCertificateDateInput("2020-03-12"), { ok: true, value: "2020-03-12" });
    assert.equal(parseCertificateDateInput("2020-13-01").ok, false);
  });

  it("folds and cuts text, blank as none", () => {
    assert.equal(cleanCertificateText("  Dr.   Mikulski "), "Dr. Mikulski");
    assert.equal(cleanCertificateText("   "), null);
    assert.equal(cleanCertificateText("x".repeat(300))?.length, 200);
  });

  it("knows an empty set", () => {
    assert.equal(hasCertificateDetails(EMPTY_CERTIFICATE_DETAILS), false);
    assert.equal(hasCertificateDetails({ ...EMPTY_CERTIFICATE_DETAILS, verdict: "forgery" }), true);
  });
});

describe("certificate read rules", () => {
  it("takes photos and PDFs only", () => {
    assert.equal(certificateFileKind("image/jpeg"), "image");
    assert.equal(certificateFileKind("application/pdf"), "pdf");
    assert.equal(certificateFileKind("text/plain"), null);
  });

  it("matches a status by name or abbreviation, accents and case aside", () => {
    assert.equal(matchCertificateStatus("fotoattest", STATUSES)?.id, "s-fa");
    assert.equal(matchCertificateStatus("FA", STATUSES)?.id, "s-fa");
    assert.equal(matchCertificateStatus("Fotoattest (FA)", STATUSES)?.id, "s-fa");
    assert.equal(matchCertificateStatus("Befund", STATUSES), null);
  });

  it("reads the three verdicts and nothing else", () => {
    assert.equal(readVerdict("genuine"), "genuine");
    assert.equal(readVerdict("Genuine, with remarks"), "with_remarks");
    assert.equal(readVerdict("with remarks"), "with_remarks");
    assert.equal(readVerdict("forgery"), "forgery");
    assert.equal(readVerdict("Not genuine"), "forgery");
    assert.equal(readVerdict("none"), null);
    assert.equal(readVerdict("maybe"), null);
  });

  it("reads a date written day first", () => {
    assert.equal(readCertificateDate("2019-05-04"), "2019-05-04");
    assert.equal(readCertificateDate("4.5.2019"), "2019-05-04");
    assert.equal(readCertificateDate("May 2019"), null);
  });

  it("turns a photo answer into a proposal", () => {
    const p = proposalOf(
      { status: "Fotoattest", expert: "Mikulski", number: "12/2019", date: "2019-05-04", verdict: "genuine" },
      STATUSES
    );
    assert.equal(p.statusId, "s-fa");
    assert.deepEqual(p.details, { expert: "Mikulski", number: "12/2019", date: "2019-05-04", verdict: "genuine" });
    assert.deepEqual(p.sources, {});
  });

  it("keeps what the certificate said when no kind fits", () => {
    const p = proposalOf({ status: "Befund", expert: null, number: null, date: null, verdict: null }, STATUSES);
    assert.equal(p.statusId, null);
    assert.equal(p.statusText, "Befund");
    assert.equal(proposalIsEmpty(p), false);
    assert.equal(proposalIsEmpty(proposalOf({ status: "none" }, STATUSES)), true);
  });

  it("reads a cited PDF answer, each value with its pages", () => {
    const blocks = [
      { text: "Status: Certificate\nExpert: ", citations: [] },
      { text: "Ferchenbauer", citations: [{ citedText: "Signed: Ulrich Ferchenbauer", startPage: 1 }] },
      { text: "\nNumber: ", citations: [] },
      { text: "A-4711", citations: [{ citedText: "Nr. A-4711", startPage: 1 }] },
      { text: "\nDate: 2021-11-30\nVerdict: ", citations: [{ citedText: "Wien, 30.11.2021", startPage: 2 }] },
      {
        text: "with remarks",
        citations: [
          { citedText: "echt, Zahnfehler", startPage: 2 },
          { citedText: "echt, Zahnfehler", startPage: 2 },
        ],
      },
    ];
    const p = readCitedAnswer(blocks, STATUSES);
    assert.equal(p.statusId, "s-cert");
    assert.deepEqual(p.details, { expert: "Ferchenbauer", number: "A-4711", date: "2021-11-30", verdict: "with_remarks" });
    assert.deepEqual(p.sources.expert, [{ page: 1, text: "Signed: Ulrich Ferchenbauer" }]);
    assert.deepEqual(p.sources.number, [{ page: 1, text: "Nr. A-4711" }]);
    assert.deepEqual(p.sources.date, [{ page: 2, text: "Wien, 30.11.2021" }]);
    // The block holding "Date…\nVerdict: " overlaps both lines; the duplicate passage shows once.
    assert.deepEqual(p.sources.verdict, [
      { page: 2, text: "Wien, 30.11.2021" },
      { page: 2, text: "echt, Zahnfehler" },
    ]);
    assert.equal(p.sources.status, undefined);
  });

  it("drops a source under a value it could not use", () => {
    const p = readCitedAnswer(
      [{ text: "Status: none\nExpert: none\nNumber: none\nDate: ", citations: [] }, { text: "spring 2020", citations: [{ citedText: "Frühjahr 2020", startPage: 1 }] }],
      STATUSES
    );
    assert.equal(p.details.date, null);
    assert.equal(p.sources.date, undefined);
  });

  it("asks the PDF for the five lines and lists the kinds", () => {
    const text = pdfRequestText(STATUSES);
    assert.match(text, /- Fotoattest \(FA\)/);
    for (const line of ["Status:", "Expert:", "Number:", "Date:", "Verdict:"]) assert.ok(text.includes(line));
  });

  it("ticks what differs and accepts only the ticked", () => {
    const p = proposalOf(
      { status: "Attest", expert: "Mikulski", number: "7", date: "2019-05-04", verdict: "forgery" },
      STATUSES
    );
    const current = { statusId: "s-att", details: { ...EMPTY_CERTIFICATE_DETAILS, expert: "Mikulski" } };
    assert.deepEqual(defaultTickedFields(p, current), ["number", "date", "verdict"]);
    assert.deepEqual(acceptedChanges(p, ["status", "verdict"]), {
      certificateStatusId: "s-att",
      certificate: { verdict: "forgery" },
    });
    assert.deepEqual(acceptedChanges(p, []), { certificate: {} });
  });

  it("prints values for the dialog", () => {
    assert.equal(certificateValueLabel("status", "s-fa", STATUSES), "Fotoattest");
    assert.equal(certificateValueLabel("verdict", "with_remarks", STATUSES), "With remarks");
    assert.equal(certificateValueLabel("expert", null, STATUSES), "—");
  });
});
