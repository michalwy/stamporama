import { normalizeLanguage } from "./languages";

// The buyer's copy-choice page's own words (#2759), **in the language the seller set on the link**,
// which the buyer can switch on the page itself.
//
// The page is the seller speaking to one buyer, so the intro is in the seller's first person. Every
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
  /** The seller's intro, in the first person. */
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
    "There is nothing left to choose on this order. The seller has already picked which copies go in the parcel. You can close this page.",
  intro:
    "I have more than one copy of what you bought, and they are not identical: the centring, the perforation and the cancel differ. Pick the one you would like, and that is the one I will pack.",
  promptOne: "One copy is still available for this stamp. Confirm it and the seller will pack it.",
  promptMany: "The seller has {n} of this stamp. Which one would you like?",
  hint: "You can change this until the seller packs the parcel.",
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
      "Nie ma już nic do wyboru w tym zamówieniu. Sprzedawca sam wybrał, które egzemplarze trafią do paczki. Możesz zamknąć tę stronę.",
    intro:
      "Mam więcej niż jeden egzemplarz tego, co kupiono w tym zamówieniu, i nie są identyczne: różnią się centrowaniem, zębowaniem i stemplem. Wybierz ten, który chcesz dostać, a ten spakuję.",
    promptOne: "Dla tego znaczka dostępny jest jeszcze jeden egzemplarz. Potwierdź go, a sprzedawca go spakuje.",
    promptMany: "Sprzedawca ma {n} egzemplarzy tego znaczka. Który chcesz dostać?",
    hint: "Możesz to zmienić, dopóki sprzedawca nie spakuje paczki.",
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
      "No queda nada por elegir en este pedido. El vendedor ya ha escogido qué ejemplares van en el paquete. Puedes cerrar esta página.",
    intro:
      "Tengo más de un ejemplar de lo que has comprado, y no son idénticos: el centrado, la dentellación y el matasellos son distintos. Elige el que prefieras y ese es el que empaquetaré.",
    promptOne: "Queda un ejemplar disponible de este sello. Confírmalo y el vendedor lo empaquetará.",
    promptMany: "El vendedor tiene {n} de este sello. ¿Cuál prefieres?",
    hint: "Puedes cambiarlo hasta que el vendedor empaquete el paquete.",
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
      "Bei dieser Bestellung gibt es nichts mehr auszuwählen. Der Verkäufer hat bereits festgelegt, welche Exemplare in das Paket kommen. Sie können diese Seite schließen.",
    intro:
      "Ich habe mehr als ein Exemplar von dem, was Sie gekauft haben, und sie sind nicht identisch: Zentrierung, Zähnung und Stempel unterscheiden sich. Wählen Sie das Exemplar, das Sie möchten, und genau dieses packe ich ein.",
    promptOne: "Für diese Marke ist noch ein Exemplar verfügbar. Bestätigen Sie es, und der Verkäufer packt es ein.",
    promptMany: "Der Verkäufer hat {n} Exemplare dieser Marke. Welches möchten Sie?",
    hint: "Sie können das ändern, bis der Verkäufer das Paket packt.",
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
      "Il n'y a plus rien à choisir sur cette commande. Le vendeur a déjà choisi les exemplaires qui partent dans le colis. Vous pouvez fermer cette page.",
    intro:
      "J'ai plusieurs exemplaires de ce que vous avez acheté, et ils ne sont pas identiques : le centrage, la dentelure et l'oblitération diffèrent. Choisissez celui que vous préférez, et c'est celui que j'emballerai.",
    promptOne: "Un exemplaire est encore disponible pour ce timbre. Confirmez-le et le vendeur l'emballera.",
    promptMany: "Le vendeur a {n} exemplaires de ce timbre. Lequel souhaitez-vous ?",
    hint: "Vous pouvez modifier ce choix jusqu'à ce que le vendeur emballe le colis.",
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
      "Non c'è più nulla da scegliere in questo ordine. Il venditore ha già deciso quali esemplari vanno nel pacco. Puoi chiudere questa pagina.",
    intro:
      "Ho più di un esemplare di ciò che hai acquistato e non sono identici: centratura, dentellatura e annullo differiscono. Scegli quello che preferisci, e sarà quello che imballerò.",
    promptOne: "Per questo francobollo è ancora disponibile un esemplare. Confermalo e il venditore lo imballerà.",
    promptMany: "Il venditore ha {n} esemplari di questo francobollo. Quale preferisci?",
    hint: "Puoi cambiare la scelta finché il venditore non imballa il pacco.",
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
      "Er valt niets meer te kiezen bij deze bestelling. De verkoper heeft zelf al bepaald welke exemplaren in het pakket gaan. U kunt deze pagina sluiten.",
    intro:
      "Ik heb meer dan één exemplaar van wat u gekocht heeft en ze zijn niet identiek: de centrering, de tanding en de afstempeling verschillen. Kies het exemplaar dat u wilt, en dat is het exemplaar dat ik inpak.",
    promptOne: "Van deze postzegel is nog één exemplaar beschikbaar. Bevestig het en de verkoper pakt het in.",
    promptMany: "De verkoper heeft {n} exemplaren van deze postzegel. Welke wilt u?",
    hint: "U kunt dit wijzigen totdat de verkoper het pakket inpakt.",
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
      "Não há mais nada a escolher nesta encomenda. O vendedor já escolheu que exemplares vão na embalagem. Pode fechar esta página.",
    intro:
      "Tenho mais de um exemplar do que comprou, e não são idênticos: a centragem, a denteação e a obliteração diferem. Escolha o que preferir, e é esse que vou embalar.",
    promptOne: "Resta um exemplar disponível deste selo. Confirme-o e o vendedor embala-o.",
    promptMany: "O vendedor tem {n} exemplares deste selo. Qual prefere?",
    hint: "Pode alterar a escolha até o vendedor embalar a encomenda.",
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
      "V této objednávce už není co vybírat. Prodávající už sám určil, které kusy půjdou do zásilky. Tuto stránku můžete zavřít.",
    intro:
      "Mám víc než jeden kus toho, co jste koupili, a nejsou stejné: liší se centrací, zoubkováním a razítkem. Vyberte si ten, který chcete, a ten vám zabalím.",
    promptOne: "Pro tuto známku zbývá ještě jeden kus. Potvrďte ho a prodávající ho zabalí.",
    promptMany: "Prodávající má těchto známek {n}. Který chcete?",
    hint: "Můžete to změnit, dokud prodávající zásilku nezabalí.",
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
