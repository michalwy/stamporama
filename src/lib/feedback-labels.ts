import type { FeedbackPictureProblem } from "./feedback-attachment-rules";
import type { FeedbackKind } from "./feedback-rules";
import type { FeedbackPlace, SentAlongField } from "./feedback-sent-along";

// The words of the feedback dialog (#2720). Inside the app they are English like the rest
// of it; on a page shared with a customer they follow that page's language where one of these is
// written, and English otherwise — the same rule every shared document's own labels follow.

export interface FeedbackLabels {
  /** The way in and the dialog's title: *Send feedback* inside the app, and the discreet link under a
   *  shared page, which is about that page and keeps its own name (#3642). */
  entry: Record<FeedbackPlace, string>;
  kind: Record<FeedbackKind, string>;
  message: string;
  messagePlaceholder: string;
  contact: string;
  contactPlaceholder: string;
  /** Under the form: everything that rides along, and a word about pictures (#3641). A visitor of a
   *  shared page is not told of an account or a collection, which their report does not carry; somebody
   *  signed in there is told of the account, which it does (#3642). */
  attached: { signedIn: string; visitor: string; sharedSignedIn: string };
  /** Opens the list of everything that rides along, with its values (#3642). */
  showAll: string;
  field: Record<SentAlongField, string>;
  /** In place of a value there is none of. */
  none: string;
  /** The button that picks pictures (#2727). */
  attach: string;
  /** The one line beside it: pasting works, and the limits. */
  attachHint: string;
  /** A chosen picture's remove button, with its name after it. */
  removePicture: string;
  pictureRefused: Record<FeedbackPictureProblem, string>;
  send: string;
  sending: string;
  cancel: string;
  sent: string;
  /** Before the report's number, in the thanks (#3687). */
  number: string;
  failed: string;
  tooMany: string;
}

const LABELS: Record<string, FeedbackLabels> = {
  en: {
    entry: { app: "Send feedback", shared: "Report a problem" },
    kind: { problem: "Problem", idea: "Idea", question: "Question" },
    message: "What would you like to tell us?",
    messagePlaceholder: "What you did, what you expected and what happened",
    contact: "How to reach you (optional)",
    contactPlaceholder: "Email address",
    attached: {
      signedIn:
        "Sent with it: your account, the collection you are in, the page's address, the app's version, your browser, window size, language, time zone, theme (light or dark) and the page's last script errors. Check that your pictures show nothing private.",
      visitor:
        "Sent with it: the page's address, the app's version, your browser, window size, language, time zone, theme (light or dark) and the page's last script errors. Check that your pictures show nothing private.",
      sharedSignedIn:
        "Sent with it: your account (this browser is signed in to Stamporama), the page's address, the app's version, your browser, window size, language, time zone, theme (light or dark) and the page's last script errors. Check that your pictures show nothing private.",
    },
    showAll: "Show all that is sent along",
    field: {
      account: "Account",
      collection: "Collection",
      source: "Sent from",
      route: "Page's address",
      appVersion: "App's version",
      userAgent: "Browser",
      viewport: "Window size",
      language: "Language",
      timeZone: "Time zone",
      theme: "Theme",
      recentErrors: "Script errors",
      pictures: "Pictures",
    },
    none: "none",
    attach: "Add pictures",
    attachHint: "Or paste a screenshot. Up to 5 pictures (PNG, JPEG, WebP), 10 MB each and 20 MB together.",
    removePicture: "Remove",
    pictureRefused: {
      too_many: "Up to 5 pictures can go with one report.",
      too_large: "A picture may be at most 10 MB.",
      together_too_large: "The pictures of one report may be at most 20 MB together.",
      empty: "One of the files is empty.",
      type: "Only pictures can be attached: PNG, JPEG or WebP.",
    },
    send: "Send",
    sending: "Sending…",
    cancel: "Cancel",
    sent: "Thank you — your report was sent",
    number: "Its number",
    failed: "The report could not be sent. Try again in a moment.",
    tooMany: "Too many reports from this address. Try again later.",
  },
  pl: {
    entry: { app: "Wyślij opinię", shared: "Zgłoś problem" },
    kind: { problem: "Problem", idea: "Pomysł", question: "Pytanie" },
    message: "Co chcesz nam przekazać?",
    messagePlaceholder: "Co zostało zrobione, czego się spodziewano i co się stało",
    contact: "Kontakt do Ciebie (opcjonalnie)",
    contactPlaceholder: "Adres e-mail",
    attached: {
      signedIn:
        "Razem ze zgłoszeniem wysyłamy: Twoje konto, kolekcję, w której jesteś, adres strony, wersję aplikacji, przeglądarkę, rozmiar okna, język, strefę czasową, motyw (jasny lub ciemny) i ostatnie błędy skryptów na stronie. Sprawdź, czy na obrazach nie widać nic prywatnego.",
      visitor:
        "Razem ze zgłoszeniem wysyłamy: adres strony, wersję aplikacji, przeglądarkę, rozmiar okna, język, strefę czasową, motyw (jasny lub ciemny) i ostatnie błędy skryptów na stronie. Sprawdź, czy na obrazach nie widać nic prywatnego.",
      sharedSignedIn:
        "Razem ze zgłoszeniem wysyłamy: Twoje konto (ta przeglądarka jest zalogowana do Stamporamy), adres strony, wersję aplikacji, przeglądarkę, rozmiar okna, język, strefę czasową, motyw (jasny lub ciemny) i ostatnie błędy skryptów na stronie. Sprawdź, czy na obrazach nie widać nic prywatnego.",
    },
    showAll: "Pokaż wszystko, co wysyłamy razem ze zgłoszeniem",
    field: {
      account: "Konto",
      collection: "Kolekcja",
      source: "Wysłano z",
      route: "Adres strony",
      appVersion: "Wersja aplikacji",
      userAgent: "Przeglądarka",
      viewport: "Rozmiar okna",
      language: "Język",
      timeZone: "Strefa czasowa",
      theme: "Motyw",
      recentErrors: "Błędy skryptów",
      pictures: "Obrazy",
    },
    none: "brak",
    attach: "Dodaj obrazy",
    attachHint: "Albo wklej zrzut ekranu. Do 5 obrazów (PNG, JPEG, WebP), każdy do 10 MB, razem do 20 MB.",
    removePicture: "Usuń",
    pictureRefused: {
      too_many: "Do jednego zgłoszenia można dołączyć do 5 obrazów.",
      too_large: "Obraz może mieć najwyżej 10 MB.",
      together_too_large: "Obrazy w jednym zgłoszeniu mogą mieć razem najwyżej 20 MB.",
      empty: "Jeden z plików jest pusty.",
      type: "Można dołączać tylko obrazy: PNG, JPEG lub WebP.",
    },
    send: "Wyślij",
    sending: "Wysyłanie…",
    cancel: "Anuluj",
    sent: "Dziękujemy — zgłoszenie zostało wysłane",
    number: "Jego numer",
    failed: "Nie udało się wysłać zgłoszenia. Spróbuj ponownie za chwilę.",
    tooMany: "Zbyt wiele zgłoszeń z tego adresu. Spróbuj ponownie później.",
  },
  de: {
    entry: { app: "Feedback senden", shared: "Problem melden" },
    kind: { problem: "Problem", idea: "Idee", question: "Frage" },
    message: "Was möchten Sie uns mitteilen?",
    messagePlaceholder: "Was Sie getan haben, was Sie erwartet haben und was passiert ist",
    contact: "Wie wir Sie erreichen (optional)",
    contactPlaceholder: "E-Mail-Adresse",
    attached: {
      signedIn:
        "Mitgesendet werden: Ihr Konto, die geöffnete Sammlung, die Adresse der Seite, die Version der App, Ihr Browser, Fenstergröße, Sprache, Zeitzone, Farbschema (hell oder dunkel) und die letzten Skriptfehler der Seite. Bitte prüfen Sie, dass auf Ihren Bildern nichts Privates zu sehen ist.",
      visitor:
        "Mitgesendet werden: die Adresse der Seite, die Version der App, Ihr Browser, Fenstergröße, Sprache, Zeitzone, Farbschema (hell oder dunkel) und die letzten Skriptfehler der Seite. Bitte prüfen Sie, dass auf Ihren Bildern nichts Privates zu sehen ist.",
      sharedSignedIn:
        "Mitgesendet werden: Ihr Konto (dieser Browser ist bei Stamporama angemeldet), die Adresse der Seite, die Version der App, Ihr Browser, Fenstergröße, Sprache, Zeitzone, Farbschema (hell oder dunkel) und die letzten Skriptfehler der Seite. Bitte prüfen Sie, dass auf Ihren Bildern nichts Privates zu sehen ist.",
    },
    showAll: "Alles anzeigen, was mitgesendet wird",
    field: {
      account: "Konto",
      collection: "Sammlung",
      source: "Gesendet von",
      route: "Adresse der Seite",
      appVersion: "Version der App",
      userAgent: "Browser",
      viewport: "Fenstergröße",
      language: "Sprache",
      timeZone: "Zeitzone",
      theme: "Farbschema",
      recentErrors: "Skriptfehler",
      pictures: "Bilder",
    },
    none: "keine",
    attach: "Bilder hinzufügen",
    attachHint: "Oder fügen Sie einen Screenshot ein. Bis zu 5 Bilder (PNG, JPEG, WebP), je 10 MB, zusammen 20 MB.",
    removePicture: "Entfernen",
    pictureRefused: {
      too_many: "Einer Meldung können bis zu 5 Bilder beigefügt werden.",
      too_large: "Ein Bild darf höchstens 10 MB groß sein.",
      together_too_large: "Die Bilder einer Meldung dürfen zusammen höchstens 20 MB groß sein.",
      empty: "Eine der Dateien ist leer.",
      type: "Nur Bilder können angehängt werden: PNG, JPEG oder WebP.",
    },
    send: "Senden",
    sending: "Wird gesendet…",
    cancel: "Abbrechen",
    sent: "Danke — Ihre Meldung wurde gesendet",
    number: "Ihre Nummer",
    failed: "Die Meldung konnte nicht gesendet werden. Versuchen Sie es gleich noch einmal.",
    tooMany: "Zu viele Meldungen von dieser Adresse. Versuchen Sie es später erneut.",
  },
};

export const FEEDBACK_LABEL_LANGUAGES: readonly string[] = Object.keys(LABELS).sort();

/** The dialog's words in `language`, or English where it has none. */
export function feedbackLabels(language: string | null | undefined): FeedbackLabels {
  const code = (language ?? "").trim().toLowerCase().split("-")[0];
  return LABELS[code] ?? LABELS.en;
}

/** The sentence that says what rides along, for where the dialog is open and who would send it. */
export function attachedSentence(labels: FeedbackLabels, place: FeedbackPlace, signedIn: boolean): string {
  if (place === "app") return labels.attached.signedIn;
  return signedIn ? labels.attached.sharedSignedIn : labels.attached.visitor;
}

/**
 * What the dialog says of a refused report. The route names the limit the pictures passed; a 413 that
 * names none came from whatever is in front of the app, about the body as a whole.
 */
export function refusedSentence(labels: FeedbackLabels, status: number, problem: unknown): string {
  if (typeof problem === "string" && Object.hasOwn(labels.pictureRefused, problem)) {
    return labels.pictureRefused[problem as FeedbackPictureProblem];
  }
  if (status === 429) return labels.tooMany;
  if (status === 413) return labels.pictureRefused.together_too_large;
  if (status === 422) return labels.pictureRefused.type;
  return labels.failed;
}
