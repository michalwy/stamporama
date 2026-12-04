import { normalizeLanguage } from "./languages";

// The buyer's copy-choice page's own words (#2759), **in the language the seller set on the link**,
// which the buyer can switch on the page itself.
//
// The wording is neutral and impersonal (the owner, 2026-12-04, #2766): no seller's first person
// (*I have more than one copy…*) and no *the seller has…*; copies *are available* and *go in the
// parcel*. The seller is named only where the buyer is told to contact them. Every
// word the buyer can read is here: the heading, the subtitle, the intro, the questions and hints, the
// save states, the notices about a closed question and the refusals a dead link gives. What is **not**
// here is data: the stamp names and catalogue numbers come from the sale as they always did.
//
// Languages: the ones listed in `LABELS`, which is what the buyer's switcher offers. A language
// outside them (a code typed by hand on a contact) gets English, and the seller's link dialog says so
// rather than leaving them to find out from a buyer. Adding a language is adding one entry here; the
// unit test fails until it carries every string.

export interface SaleShareLabels {
  /** The page's heading and its tab title. */
  title: string;
  /** Before the marketplace's order number in the subtitle: *Delcampe · order 123*. */
  order: string;
  /** Said when nothing is left to choose on the order. */
  nothingLeft: string;
  /** The intro, neutral and impersonal (#2766). */
  intro: string;
  /** The question when one copy is left; `{n}` is not used. */
  promptOne: string;
  /** The question when several copies are offered; `{n}` is how many. */
  promptMany: string;
  /** Under the picker, while the buyer may still answer. */
  hint: string;
  /** The badge on the copy the buyer picked. */
  picked: string;
  /** The word before an option's number: *Copy 2*. */
  copy: string;
  noScan: string;
  saving: string;
  saved: string;
  saveFailed: string;
  /** A line that is a set of several stamps; `{n}` is how many. */
  setNote: string;
  /** The parcel is packed. */
  closedPacked: string;
  /** The parcel is on its way or delivered. */
  closedSent: string;
  /** Any other status the question is closed in. */
  closedSettled: string;
  refusalUnknown: string;
  refusalExpired: string;
  tooManyRequests: string;
  /** The language switcher's label. */
  language: string;
}

const EN: SaleShareLabels = {
  title: "Choose your copy",
  order: "order",
  nothingLeft:
    "There is nothing left to choose on this order. The copies for the parcel have already been chosen. You can close this page.",
  intro:
    "Several copies are available, and they are not identical: the centring, the perforation and the cancel differ. Choose the one that should go in the parcel.",
  promptOne: "One copy of this stamp is still available. Confirm it and it will go in the parcel.",
  promptMany: "{n} copies of this stamp are available. Which one would you like?",
  hint: "You can change this until the parcel is packed.",
  picked: "Your choice",
  copy: "Copy",
  noScan: "No scan",
  saving: "Saving…",
  saved: "Saved",
  saveFailed: "That could not be saved.",
  setNote: "{n} stamps go together on this line, so you are choosing between whole sets.",
  closedPacked:
    "This parcel has been packed, so the copies are settled. Message the seller if something needs to change.",
  closedSent: "This parcel is on its way, so the copies are settled.",
  closedSettled: "The copies on this order are settled.",
  refusalUnknown: "This link is not valid. It may have been withdrawn, or replaced by a newer one.",
  refusalExpired: "This link has expired. Ask the seller for a new one.",
  tooManyRequests: "Too many requests. Please wait a moment and reload the page.",
  language: "Language",
};

const LABELS: Record<string, SaleShareLabels> = {
  en: EN,
  pl: {
    title: "Wybierz egzemplarz",
    order: "zamówienie",
    nothingLeft:
      "Nie ma już nic do wyboru w tym zamówieniu. Egzemplarze do paczki zostały już wybrane. Możesz zamknąć tę stronę.",
    intro:
      "Dostępnych jest kilka egzemplarzy i nie są identyczne: różnią się centrowaniem, ząbkowaniem i stemplem. Wybierz ten, który ma trafić do paczki.",
    promptOne: "Dla tego znaczka dostępny jest jeszcze jeden egzemplarz. Potwierdź go, a trafi do paczki.",
    promptMany: "Dostępne egzemplarze tego znaczka: {n}. Który chcesz dostać?",
    hint: "Możesz to zmienić do czasu spakowania paczki.",
    picked: "Twój wybór",
    copy: "Egzemplarz",
    noScan: "Brak skanu",
    saving: "Zapisywanie…",
    saved: "Zapisano",
    saveFailed: "Nie udało się zapisać.",
    setNote: "W tej pozycji razem idzie {n} znaczków, więc wybierasz między całymi kompletami.",
    closedPacked:
      "Ta paczka została już spakowana, więc egzemplarze są ustalone. Napisz do sprzedawcy, jeśli trzeba coś zmienić.",
    closedSent: "Ta paczka jest już w drodze, więc egzemplarze są ustalone.",
    closedSettled: "Egzemplarze w tym zamówieniu są ustalone.",
    refusalUnknown: "Ten link jest nieprawidłowy. Mógł zostać wycofany albo zastąpiony nowszym.",
    refusalExpired: "Ten link wygasł. Poproś sprzedawcę o nowy.",
    tooManyRequests: "Zbyt wiele żądań. Poczekaj chwilę i odśwież stronę.",
    language: "Język",
  },
  es: {
    title: "Elige tu ejemplar",
    order: "pedido",
    nothingLeft:
      "No queda nada por elegir en este pedido. Los ejemplares del paquete ya están elegidos. Puedes cerrar esta página.",
    intro:
      "Hay varios ejemplares disponibles y no son idénticos: el centrado, el dentado y el matasellos son distintos. Elige el que debe ir en el paquete.",
    promptOne: "Queda un ejemplar disponible de este sello. Confírmalo e irá en el paquete.",
    promptMany: "Hay {n} ejemplares disponibles de este sello. ¿Cuál prefieres?",
    hint: "Puedes cambiarlo mientras el paquete no esté preparado.",
    picked: "Tu elección",
    copy: "Ejemplar",
    noScan: "Sin escaneo",
    saving: "Guardando…",
    saved: "Guardado",
    saveFailed: "No se ha podido guardar.",
    setNote: "En esta línea van juntos {n} sellos, así que eliges entre series completas.",
    closedPacked:
      "Este paquete ya está empaquetado, así que los ejemplares están decididos. Escribe al vendedor si hay que cambiar algo.",
    closedSent: "Este paquete ya está en camino, así que los ejemplares están decididos.",
    closedSettled: "Los ejemplares de este pedido ya están decididos.",
    refusalUnknown: "Este enlace no es válido. Puede que se haya retirado o sustituido por uno más reciente.",
    refusalExpired: "Este enlace ha caducado. Pide uno nuevo al vendedor.",
    tooManyRequests: "Demasiadas solicitudes. Espera un momento y recarga la página.",
    language: "Idioma",
  },
  de: {
    title: "Wählen Sie Ihr Exemplar",
    order: "Bestellung",
    nothingLeft:
      "Bei dieser Bestellung gibt es nichts mehr auszuwählen. Die Exemplare für das Paket stehen bereits fest. Sie können diese Seite schließen.",
    intro:
      "Es sind mehrere Exemplare verfügbar, und sie sind nicht identisch: Zentrierung, Zähnung und Stempel unterscheiden sich. Wählen Sie das Exemplar, das in das Paket kommen soll.",
    promptOne: "Für diese Marke ist noch ein Exemplar verfügbar. Bestätigen Sie es, und es kommt in das Paket.",
    promptMany: "Von dieser Marke sind {n} Exemplare verfügbar. Welches möchten Sie?",
    hint: "Sie können das ändern, bis das Paket gepackt ist.",
    picked: "Ihre Wahl",
    copy: "Exemplar",
    noScan: "Kein Scan",
    saving: "Wird gespeichert…",
    saved: "Gespeichert",
    saveFailed: "Das konnte nicht gespeichert werden.",
    setNote: "In dieser Position gehören {n} Marken zusammen, Sie wählen also zwischen ganzen Sätzen.",
    closedPacked:
      "Dieses Paket wurde bereits gepackt, die Exemplare stehen also fest. Schreiben Sie dem Verkäufer, wenn sich etwas ändern soll.",
    closedSent: "Dieses Paket ist unterwegs, die Exemplare stehen also fest.",
    closedSettled: "Die Exemplare dieser Bestellung stehen fest.",
    refusalUnknown: "Dieser Link ist ungültig. Er wurde möglicherweise zurückgezogen oder durch einen neueren ersetzt.",
    refusalExpired: "Dieser Link ist abgelaufen. Bitten Sie den Verkäufer um einen neuen.",
    tooManyRequests: "Zu viele Anfragen. Bitte warten Sie einen Moment und laden Sie die Seite neu.",
    language: "Sprache",
  },
  fr: {
    title: "Choisissez votre exemplaire",
    order: "commande",
    nothingLeft:
      "Il n'y a plus rien à choisir sur cette commande. Les exemplaires du colis sont déjà choisis. Vous pouvez fermer cette page.",
    intro:
      "Plusieurs exemplaires sont disponibles, et ils ne sont pas identiques : le centrage, la dentelure et l'oblitération diffèrent. Choisissez celui qui doit partir dans le colis.",
    promptOne: "Un exemplaire est encore disponible pour ce timbre. Confirmez-le et il partira dans le colis.",
    promptMany: "{n} exemplaires de ce timbre sont disponibles. Lequel souhaitez-vous ?",
    hint: "Vous pouvez modifier ce choix jusqu'à ce que le colis soit emballé.",
    picked: "Votre choix",
    copy: "Exemplaire",
    noScan: "Pas de scan",
    saving: "Enregistrement…",
    saved: "Enregistré",
    saveFailed: "L'enregistrement a échoué.",
    setNote: "Sur cette ligne, {n} timbres vont ensemble : vous choisissez donc entre des séries complètes.",
    closedPacked:
      "Ce colis a été emballé, les exemplaires sont donc fixés. Écrivez au vendeur si quelque chose doit changer.",
    closedSent: "Ce colis est en route, les exemplaires sont donc fixés.",
    closedSettled: "Les exemplaires de cette commande sont fixés.",
    refusalUnknown: "Ce lien n'est pas valide. Il a peut-être été retiré ou remplacé par un plus récent.",
    refusalExpired: "Ce lien a expiré. Demandez-en un nouveau au vendeur.",
    tooManyRequests: "Trop de requêtes. Patientez un instant et rechargez la page.",
    language: "Langue",
  },
  it: {
    title: "Scegli il tuo esemplare",
    order: "ordine",
    nothingLeft:
      "Non c'è più nulla da scegliere in questo ordine. Gli esemplari per il pacco sono già stati decisi. Puoi chiudere questa pagina.",
    intro:
      "Sono disponibili più esemplari e non sono identici: centratura, dentellatura e annullo differiscono. Scegli quello che deve andare nel pacco.",
    promptOne: "Per questo francobollo è ancora disponibile un esemplare. Confermalo e andrà nel pacco.",
    promptMany: "Di questo francobollo sono disponibili {n} esemplari. Quale preferisci?",
    hint: "Puoi cambiare la scelta finché il pacco non viene imballato.",
    picked: "La tua scelta",
    copy: "Esemplare",
    noScan: "Nessuna scansione",
    saving: "Salvataggio…",
    saved: "Salvato",
    saveFailed: "Impossibile salvare.",
    setNote: "In questa riga {n} francobolli vanno insieme, quindi scegli tra serie complete.",
    closedPacked:
      "Questo pacco è stato imballato, quindi gli esemplari sono stabiliti. Scrivi al venditore se qualcosa deve cambiare.",
    closedSent: "Questo pacco è in viaggio, quindi gli esemplari sono stabiliti.",
    closedSettled: "Gli esemplari di questo ordine sono stabiliti.",
    refusalUnknown: "Questo link non è valido. Potrebbe essere stato ritirato o sostituito da uno più recente.",
    refusalExpired: "Questo link è scaduto. Chiedine uno nuovo al venditore.",
    tooManyRequests: "Troppe richieste. Attendi un momento e ricarica la pagina.",
    language: "Lingua",
  },
  nl: {
    title: "Kies uw exemplaar",
    order: "bestelling",
    nothingLeft:
      "Er valt niets meer te kiezen bij deze bestelling. De exemplaren voor het pakket liggen al vast. U kunt deze pagina sluiten.",
    intro:
      "Er zijn meerdere exemplaren beschikbaar en ze zijn niet identiek: de centrering, de tanding en de afstempeling verschillen. Kies het exemplaar dat in het pakket moet.",
    promptOne: "Van deze postzegel is nog één exemplaar beschikbaar. Bevestig het en het gaat in het pakket.",
    promptMany: "Van deze postzegel zijn {n} exemplaren beschikbaar. Welke wilt u?",
    hint: "U kunt dit wijzigen totdat het pakket is ingepakt.",
    picked: "Uw keuze",
    copy: "Exemplaar",
    noScan: "Geen scan",
    saving: "Opslaan…",
    saved: "Opgeslagen",
    saveFailed: "Dat kon niet worden opgeslagen.",
    setNote: "Op deze regel horen {n} postzegels bij elkaar, dus u kiest tussen hele series.",
    closedPacked:
      "Dit pakket is ingepakt, dus de exemplaren liggen vast. Stuur de verkoper een bericht als er iets moet veranderen.",
    closedSent: "Dit pakket is onderweg, dus de exemplaren liggen vast.",
    closedSettled: "De exemplaren van deze bestelling liggen vast.",
    refusalUnknown: "Deze link is ongeldig. Hij is mogelijk ingetrokken of vervangen door een nieuwere.",
    refusalExpired: "Deze link is verlopen. Vraag de verkoper om een nieuwe.",
    tooManyRequests: "Te veel verzoeken. Wacht even en laad de pagina opnieuw.",
    language: "Taal",
  },
  pt: {
    title: "Escolha o seu exemplar",
    order: "encomenda",
    nothingLeft:
      "Não há mais nada a escolher nesta encomenda. Os exemplares para a encomenda já foram escolhidos. Pode fechar esta página.",
    intro:
      "Há vários exemplares disponíveis, e não são idênticos: a centragem, o denteado e a obliteração diferem. Escolha o que deve seguir na encomenda.",
    promptOne: "Resta um exemplar disponível deste selo. Confirme-o e seguirá na encomenda.",
    promptMany: "Há {n} exemplares disponíveis deste selo. Qual prefere?",
    hint: "Pode alterar a escolha até a encomenda ser embalada.",
    picked: "A sua escolha",
    copy: "Exemplar",
    noScan: "Sem digitalização",
    saving: "A guardar…",
    saved: "Guardado",
    saveFailed: "Não foi possível guardar.",
    setNote: "Nesta linha vão juntos {n} selos, por isso escolhe entre séries completas.",
    closedPacked:
      "Esta encomenda já foi embalada, por isso os exemplares estão decididos. Escreva ao vendedor se algo tiver de mudar.",
    closedSent: "Esta encomenda já seguiu a caminho, por isso os exemplares estão decididos.",
    closedSettled: "Os exemplares desta encomenda estão decididos.",
    refusalUnknown: "Esta ligação não é válida. Pode ter sido retirada ou substituída por uma mais recente.",
    refusalExpired: "Esta ligação expirou. Peça uma nova ao vendedor.",
    tooManyRequests: "Demasiados pedidos. Aguarde um momento e volte a carregar a página.",
    language: "Idioma",
  },
  cs: {
    title: "Vyberte si kus",
    order: "objednávka",
    nothingLeft:
      "V této objednávce už není co vybírat. Kusy do zásilky jsou už určeny. Tuto stránku můžete zavřít.",
    intro:
      "K dispozici je více kusů a nejsou stejné: liší se centrací, zoubkováním a razítkem. Vyberte ten, který má jít do zásilky.",
    promptOne: "Pro tuto známku zbývá ještě jeden kus. Potvrďte ho a půjde do zásilky.",
    promptMany: "Počet dostupných kusů této známky: {n}. Který chcete?",
    hint: "Můžete to změnit, dokud zásilka nebude zabalená.",
    picked: "Vaše volba",
    copy: "Kus",
    noScan: "Bez skenu",
    saving: "Ukládání…",
    saved: "Uloženo",
    saveFailed: "Uložení se nepodařilo.",
    setNote: "Na této řádce patří k sobě {n} známek, vybíráte tedy mezi celými sériemi.",
    closedPacked:
      "Tato zásilka je již zabalená, kusy jsou tedy určeny. Napište prodávajícímu, pokud je třeba něco změnit.",
    closedSent: "Tato zásilka je na cestě, kusy jsou tedy určeny.",
    closedSettled: "Kusy v této objednávce jsou určeny.",
    refusalUnknown: "Tento odkaz není platný. Mohl být stažen nebo nahrazen novějším.",
    refusalExpired: "Platnost tohoto odkazu vypršela. Požádejte prodávajícího o nový.",
    tooManyRequests: "Příliš mnoho požadavků. Chvíli počkejte a stránku znovu načtěte.",
    language: "Jazyk",
  },
};

/** The languages the page has words in, English first and the rest by code — what the buyer's switcher
 *  and the seller's link dialog offer. */
export const SALE_SHARE_LANGUAGES: readonly string[] = [
  "en",
  ...Object.keys(LABELS)
    .filter((code) => code !== "en")
    .sort(),
];

/** Whether the page has words in this language, rather than falling back to English. */
export function hasSaleShareLabels(language: string | null | undefined): boolean {
  const code = normalizeLanguage(language);
  return !!code && Object.prototype.hasOwnProperty.call(LABELS, code);
}

/** The page's words in a language, English where it has none. */
export function saleShareLabels(language: string | null | undefined): SaleShareLabels {
  const code = normalizeLanguage(language);
  return code && hasSaleShareLabels(code) ? LABELS[code] : EN;
}

/** The language the page is actually written in: the code itself, or `en` where it has no words. */
export function saleShareLabelLanguage(language: string | null | undefined): string {
  const code = normalizeLanguage(language);
  return code && hasSaleShareLabels(code) ? code : "en";
}

/** The first of the candidates the page has words in, else English. Used to open the page: the
 *  buyer's own switch, then the language stored on the link. */
export function pickSaleShareLanguage(...candidates: (string | null | undefined)[]): string {
  for (const value of candidates) {
    const code = normalizeLanguage(value);
    if (code && hasSaleShareLabels(code)) return code;
  }
  return "en";
}

/** A language's own name for the switcher (*Polski*, *Español*); the bare code where the runtime has
 *  no name for it. */
export function saleShareLanguageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code);
    if (name) return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    // An unknown code: the bare code below.
  }
  return code;
}

/** `{n}` filled in. */
export function fillCount(template: string, n: number): string {
  return template.replace("{n}", String(n));
}
