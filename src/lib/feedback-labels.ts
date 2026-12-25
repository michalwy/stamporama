import type { FeedbackKind } from "./feedback-rules";

// The words of the "Report a problem" dialog (#2720). Inside the app they are English like the rest
// of it; on a page shared with a customer they follow that page's language where one of these is
// written, and English otherwise — the same rule every shared document's own labels follow.

export interface FeedbackLabels {
  /** The discreet link under a shared page, and the dialog's title. */
  entry: string;
  kind: Record<FeedbackKind, string>;
  message: string;
  messagePlaceholder: string;
  contact: string;
  contactPlaceholder: string;
  /** Under the form: everything that rides along, and a word about pictures (#3641). A visitor of a
   *  shared page is not told of an account or a collection, which their report does not carry. */
  attached: { signedIn: string; visitor: string };
  /** The button that picks pictures (#2727). */
  attach: string;
  /** The one line beside it: pasting works, and the limits. */
  attachHint: string;
  /** A chosen picture's remove button, with its name after it. */
  removePicture: string;
  pictureTooMany: string;
  pictureTooLarge: string;
  pictureNotPicture: string;
  send: string;
  sending: string;
  cancel: string;
  sent: string;
  failed: string;
  tooMany: string;
}

const LABELS: Record<string, FeedbackLabels> = {
  en: {
    entry: "Report a problem",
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
    },
    attach: "Add pictures",
    attachHint: "Or paste a screenshot. Up to 5 pictures (PNG, JPEG, WebP), 10 MB each.",
    removePicture: "Remove",
    pictureTooMany: "Up to 5 pictures can go with one report.",
    pictureTooLarge: "A picture may be at most 10 MB.",
    pictureNotPicture: "Only pictures can be attached: PNG, JPEG or WebP.",
    send: "Send",
    sending: "Sending…",
    cancel: "Cancel",
    sent: "Thank you — your report was sent",
    failed: "The report could not be sent. Try again in a moment.",
    tooMany: "Too many reports from this address. Try again later.",
  },
  pl: {
    entry: "Zgłoś problem",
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
    },
    attach: "Dodaj obrazy",
    attachHint: "Albo wklej zrzut ekranu. Do 5 obrazów (PNG, JPEG, WebP), po 10 MB.",
    removePicture: "Usuń",
    pictureTooMany: "Do jednego zgłoszenia można dołączyć do 5 obrazów.",
    pictureTooLarge: "Obraz może mieć najwyżej 10 MB.",
    pictureNotPicture: "Można dołączać tylko obrazy: PNG, JPEG lub WebP.",
    send: "Wyślij",
    sending: "Wysyłanie…",
    cancel: "Anuluj",
    sent: "Dziękujemy — zgłoszenie zostało wysłane",
    failed: "Nie udało się wysłać zgłoszenia. Spróbuj ponownie za chwilę.",
    tooMany: "Zbyt wiele zgłoszeń z tego adresu. Spróbuj ponownie później.",
  },
  de: {
    entry: "Problem melden",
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
    },
    attach: "Bilder hinzufügen",
    attachHint: "Oder fügen Sie einen Screenshot ein. Bis zu 5 Bilder (PNG, JPEG, WebP), je 10 MB.",
    removePicture: "Entfernen",
    pictureTooMany: "Einer Meldung können bis zu 5 Bilder beigefügt werden.",
    pictureTooLarge: "Ein Bild darf höchstens 10 MB groß sein.",
    pictureNotPicture: "Nur Bilder können angehängt werden: PNG, JPEG oder WebP.",
    send: "Senden",
    sending: "Wird gesendet…",
    cancel: "Abbrechen",
    sent: "Danke — Ihre Meldung wurde gesendet",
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
