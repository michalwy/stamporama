import { normalizeLanguage } from "./languages";

// The buyer's copy-choice page's own words (#2759), **in the language the seller set on the link**,
// which the buyer can switch on the page itself.
//
// The wording is neutral and impersonal (the owner, 2026-12-04, #2766): no seller's first person
// (*I have more than one copy…*) and no *the seller has…*; copies *are available*. The intro does
// not list how the copies differ (the owner, 2026-12-04). The seller is named only where the buyer is told to contact them. Every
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
  /** Said on a line where only one copy is left; `{n}` is not used. A line with several copies says
   *  nothing of its own: the intro and the hint at the top of the page ask once (#2770). */
  promptOne: string;
  /** Once at the top of the page, under the intro, while the buyer may still answer (#2770). */
  hint: string;
  /** The badge on the copy the buyer picked. */
  picked: string;
  /** Before a line's other catalogue numbers, the ones after the main number (#2897). */
  alsoNumbers: string;
  /** The viewer's side switch (#2898). */
  front: string;
  back: string;
  /** The button on a copy's picture that puts it in the comparison (#2898, #2909). It is on the
   *  picture, not beside the radio, so it cannot be read as the buyer's choice. */
  compare: string;
  /** The same button once the copy is in the comparison; a ✕ follows it. */
  inComparison: string;
  /** The button in the bar that opens the two copies side by side. */
  compareBoth: string;
  /** Take both out of the comparison. */
  clearCompare: string;
  /** The bar above the button: `{a}` and `{b}` are the two copies' numbers. */
  comparing: string;
  /** A picture's scale as the viewer names it (#2913): a scanner, never the collector's name for it,
   *  or a resolution stated for the picture. */
  scaleScan: string;
  scaleStated: string;
  /** Under two viewers drawn at one scale, and under two that could not be. */
  sameScale: string;
  notSameScale: string;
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
  /** The seller locked the choice before the parcel was marked packed (#2802): the picks stay on the
   *  page, read-only. */
  closedLocked: string;
  /** The title of the closed banner when the seller locked the choice (#2828). */
  closedTitleLocked: string;
  /** The title of the closed banner for any other reason: packed, sent, settled (#2828). */
  closedTitle: string;
  /** The link's expiry has passed before the parcel was marked packed (#2886): closed like the
   *  seller's lock, under the same *Choice locked* title. */
  closedExpired: string;
  /** The title of the countdown shown while an open link has an expiry (#2886). */
  countdownTitle: string;
  /** Under the countdown; `{date}` is the closing date and time in the buyer's own time zone. */
  countdownCloses: string;
  /** The word after the number of days in the countdown, by the language's plural category
   *  (`Intl.PluralRules`): *one*, *few*, *many* and *other*. A language without a category repeats
   *  its *other* word, so every language carries all four. */
  dayOne: string;
  dayFew: string;
  dayMany: string;
  dayOther: string;
  refusalUnknown: string;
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
    "Several copies are available. Choose the ones you like best.",
  promptOne: "One copy of this stamp is still available. Confirm it and it will go in the parcel.",
  hint: "You can change your choice until the parcel is packed.",
  picked: "Your choice",
  alsoNumbers: "Also",
  front: "Front",
  back: "Back",
  compare: "Compare",
  inComparison: "In comparison",
  compareBoth: "Compare 2 copies",
  clearCompare: "Clear",
  comparing: "Comparing {a} and {b}",
  scaleScan: "Scan",
  scaleStated: "Stated resolution",
  sameScale: "Same scale: equal sizes on screen are equal sizes on paper.",
  notSameScale: "Not to the same scale: the scan resolution of one of these pictures is not known.",
  noScan: "No scan",
  saving: "Saving…",
  saved: "Saved",
  saveFailed: "That could not be saved.",
  setNote: "{n} stamps go together on this line, so you are choosing between whole sets.",
  closedPacked:
    "This parcel has been packed, so the copies are settled. Message the seller if something needs to change.",
  closedSent: "This parcel is on its way, so the copies are settled.",
  closedSettled: "The copies on this order are settled.",
  closedLocked:
    "The choice is locked, so the copies for this parcel are settled. Message the seller if something needs to change.",
  closedTitleLocked: "Choice locked",
  closedTitle: "Choice closed",
  closedExpired:
    "The time for choosing has ended, so the copies for this parcel are settled. Message the seller if something needs to change.",
  countdownTitle: "Time left to choose",
  countdownCloses: "The choice closes on {date}. After that the copies are settled.",
  dayOne: "day",
  dayFew: "days",
  dayMany: "days",
  dayOther: "days",
  refusalUnknown: "This link is not valid. It may have been withdrawn, or replaced by a newer one.",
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
      "Dostępnych jest kilka egzemplarzy. Wybierz te, które najbardziej Ci odpowiadają.",
    promptOne: "Dla tego znaczka dostępny jest jeszcze jeden egzemplarz. Potwierdź go, a trafi do paczki.",
    hint: "Wybór możesz zmienić do czasu spakowania paczki.",
    picked: "Twój wybór",
    alsoNumbers: "Także",
    front: "Przód",
    back: "Tył",
    compare: "Porównaj",
    inComparison: "W porównaniu",
    compareBoth: "Porównaj 2 egzemplarze",
    clearCompare: "Wyczyść",
    comparing: "Porównujesz {a} i {b}",
    scaleScan: "Skan",
    scaleStated: "Podana rozdzielczość",
    sameScale: "Ta sama skala: równe rozmiary na ekranie to równe rozmiary na papierze.",
    notSameScale: "Nie w tej samej skali: rozdzielczość skanu jednego ze zdjęć nie jest znana.",
    noScan: "Brak skanu",
    saving: "Zapisywanie…",
    saved: "Zapisano",
    saveFailed: "Nie udało się zapisać.",
    setNote: "W tej pozycji razem idzie {n} znaczków, więc wybierasz między całymi kompletami.",
    closedPacked:
      "Ta paczka została już spakowana, więc egzemplarze są ustalone. Napisz do sprzedawcy, jeśli trzeba coś zmienić.",
    closedSent: "Ta paczka jest już w drodze, więc egzemplarze są ustalone.",
    closedSettled: "Egzemplarze w tym zamówieniu są ustalone.",
    closedLocked:
      "Wybór został zablokowany, więc egzemplarze do tej paczki są ustalone. Napisz do sprzedawcy, jeśli trzeba coś zmienić.",
    closedTitleLocked: "Wybór zablokowany",
    closedTitle: "Wybór zamknięty",
    closedExpired:
      "Czas na wybór minął, więc egzemplarze do tej paczki są ustalone. Napisz do sprzedawcy, jeśli trzeba coś zmienić.",
    countdownTitle: "Pozostały czas na wybór",
    countdownCloses: "Wybór zostanie zamknięty {date}. Potem egzemplarze będą ustalone.",
    dayOne: "dzień",
    dayFew: "dni",
    dayMany: "dni",
    dayOther: "dni",
    refusalUnknown: "Ten link jest nieprawidłowy. Mógł zostać wycofany albo zastąpiony nowszym.",
    tooManyRequests: "Zbyt wiele żądań. Poczekaj chwilę i odśwież stronę.",
    language: "Język",
  },
  es: {
    title: "Elige tu ejemplar",
    order: "pedido",
    nothingLeft:
      "No queda nada por elegir en este pedido. Los ejemplares del paquete ya están elegidos. Puedes cerrar esta página.",
    intro:
      "Hay varios ejemplares disponibles. Elige los que más te gusten.",
    promptOne: "Queda un ejemplar disponible de este sello. Confírmalo e irá en el paquete.",
    hint: "Puedes cambiar tu elección mientras el paquete no esté preparado.",
    picked: "Tu elección",
    alsoNumbers: "También",
    front: "Anverso",
    back: "Reverso",
    compare: "Comparar",
    inComparison: "En comparación",
    compareBoth: "Comparar 2 ejemplares",
    clearCompare: "Borrar",
    comparing: "Comparando {a} y {b}",
    scaleScan: "Escaneo",
    scaleStated: "Resolución indicada",
    sameScale: "Misma escala: tamaños iguales en pantalla son tamaños iguales en papel.",
    notSameScale: "No están a la misma escala: no se conoce la resolución de escaneo de una de las imágenes.",
    noScan: "Sin escaneo",
    saving: "Guardando…",
    saved: "Guardado",
    saveFailed: "No se ha podido guardar.",
    setNote: "En esta línea van juntos {n} sellos, así que eliges entre series completas.",
    closedPacked:
      "Este paquete ya está empaquetado, así que los ejemplares están decididos. Escribe al vendedor si hay que cambiar algo.",
    closedSent: "Este paquete ya está en camino, así que los ejemplares están decididos.",
    closedSettled: "Los ejemplares de este pedido ya están decididos.",
    closedLocked:
      "La elección está bloqueada, así que los ejemplares de este paquete están decididos. Escribe al vendedor si hay que cambiar algo.",
    closedTitleLocked: "Elección bloqueada",
    closedTitle: "Elección cerrada",
    closedExpired:
      "El plazo para elegir ha terminado, así que los ejemplares de este paquete están decididos. Escribe al vendedor si hay que cambiar algo.",
    countdownTitle: "Tiempo restante para elegir",
    countdownCloses: "La elección se cierra el {date}. Después, los ejemplares quedan decididos.",
    dayOne: "día",
    dayFew: "días",
    dayMany: "días",
    dayOther: "días",
    refusalUnknown: "Este enlace no es válido. Puede que se haya retirado o sustituido por uno más reciente.",
    tooManyRequests: "Demasiadas solicitudes. Espera un momento y recarga la página.",
    language: "Idioma",
  },
  de: {
    title: "Wählen Sie Ihr Exemplar",
    order: "Bestellung",
    nothingLeft:
      "Bei dieser Bestellung gibt es nichts mehr auszuwählen. Die Exemplare für das Paket stehen bereits fest. Sie können diese Seite schließen.",
    intro:
      "Es sind mehrere Exemplare verfügbar. Wählen Sie die aus, die Ihnen am besten gefallen.",
    promptOne: "Für diese Marke ist noch ein Exemplar verfügbar. Bestätigen Sie es, und es kommt in das Paket.",
    hint: "Sie können Ihre Wahl ändern, bis das Paket gepackt ist.",
    picked: "Ihre Wahl",
    alsoNumbers: "Auch",
    front: "Vorderseite",
    back: "Rückseite",
    compare: "Vergleichen",
    inComparison: "Im Vergleich",
    compareBoth: "2 Exemplare vergleichen",
    clearCompare: "Leeren",
    comparing: "Vergleich von {a} und {b}",
    scaleScan: "Scan",
    scaleStated: "Angegebene Auflösung",
    sameScale: "Gleicher Maßstab: gleich groß auf dem Bildschirm ist gleich groß auf Papier.",
    notSameScale: "Nicht im gleichen Maßstab: Die Scanauflösung eines der Bilder ist nicht bekannt.",
    noScan: "Kein Scan",
    saving: "Wird gespeichert…",
    saved: "Gespeichert",
    saveFailed: "Das konnte nicht gespeichert werden.",
    setNote: "In dieser Position gehören {n} Marken zusammen, Sie wählen also zwischen ganzen Sätzen.",
    closedPacked:
      "Dieses Paket wurde bereits gepackt, die Exemplare stehen also fest. Schreiben Sie dem Verkäufer, wenn sich etwas ändern soll.",
    closedSent: "Dieses Paket ist unterwegs, die Exemplare stehen also fest.",
    closedSettled: "Die Exemplare dieser Bestellung stehen fest.",
    closedLocked:
      "Die Auswahl ist gesperrt, die Exemplare für dieses Paket stehen also fest. Schreiben Sie dem Verkäufer, wenn sich etwas ändern soll.",
    closedTitleLocked: "Auswahl gesperrt",
    closedTitle: "Auswahl abgeschlossen",
    closedExpired:
      "Die Zeit für die Auswahl ist abgelaufen, die Exemplare für dieses Paket stehen also fest. Schreiben Sie dem Verkäufer, wenn sich etwas ändern soll.",
    countdownTitle: "Verbleibende Zeit für die Auswahl",
    countdownCloses: "Die Auswahl schließt am {date}. Danach stehen die Exemplare fest.",
    dayOne: "Tag",
    dayFew: "Tage",
    dayMany: "Tage",
    dayOther: "Tage",
    refusalUnknown: "Dieser Link ist ungültig. Er wurde möglicherweise zurückgezogen oder durch einen neueren ersetzt.",
    tooManyRequests: "Zu viele Anfragen. Bitte warten Sie einen Moment und laden Sie die Seite neu.",
    language: "Sprache",
  },
  fr: {
    title: "Choisissez votre exemplaire",
    order: "commande",
    nothingLeft:
      "Il n'y a plus rien à choisir sur cette commande. Les exemplaires du colis sont déjà choisis. Vous pouvez fermer cette page.",
    intro:
      "Plusieurs exemplaires sont disponibles. Choisissez ceux qui vous conviennent le mieux.",
    promptOne: "Un exemplaire est encore disponible pour ce timbre. Confirmez-le et il partira dans le colis.",
    hint: "Vous pouvez modifier votre choix jusqu'à ce que le colis soit emballé.",
    picked: "Votre choix",
    alsoNumbers: "Aussi",
    front: "Recto",
    back: "Verso",
    compare: "Comparer",
    inComparison: "En comparaison",
    compareBoth: "Comparer 2 exemplaires",
    clearCompare: "Effacer",
    comparing: "Comparaison de {a} et {b}",
    scaleScan: "Scan",
    scaleStated: "Résolution indiquée",
    sameScale: "Même échelle : des tailles égales à l’écran sont des tailles égales sur papier.",
    notSameScale: "Pas à la même échelle : la résolution de numérisation de l’une des images n’est pas connue.",
    noScan: "Pas de scan",
    saving: "Enregistrement…",
    saved: "Enregistré",
    saveFailed: "L'enregistrement a échoué.",
    setNote: "Sur cette ligne, {n} timbres vont ensemble : vous choisissez donc entre des séries complètes.",
    closedPacked:
      "Ce colis a été emballé, les exemplaires sont donc fixés. Écrivez au vendeur si quelque chose doit changer.",
    closedSent: "Ce colis est en route, les exemplaires sont donc fixés.",
    closedSettled: "Les exemplaires de cette commande sont fixés.",
    closedLocked:
      "Le choix est verrouillé, les exemplaires de ce colis sont donc fixés. Écrivez au vendeur si quelque chose doit changer.",
    closedTitleLocked: "Choix verrouillé",
    closedTitle: "Choix clos",
    closedExpired:
      "Le temps pour choisir est écoulé, les exemplaires de ce colis sont donc fixés. Écrivez au vendeur si quelque chose doit changer.",
    countdownTitle: "Temps restant pour choisir",
    countdownCloses: "Le choix se termine le {date}. Ensuite, les exemplaires sont fixés.",
    dayOne: "jour",
    dayFew: "jours",
    dayMany: "jours",
    dayOther: "jours",
    refusalUnknown: "Ce lien n'est pas valide. Il a peut-être été retiré ou remplacé par un plus récent.",
    tooManyRequests: "Trop de requêtes. Patientez un instant et rechargez la page.",
    language: "Langue",
  },
  it: {
    title: "Scegli il tuo esemplare",
    order: "ordine",
    nothingLeft:
      "Non c'è più nulla da scegliere in questo ordine. Gli esemplari per il pacco sono già stati decisi. Puoi chiudere questa pagina.",
    intro:
      "Sono disponibili più esemplari. Scegli quelli che preferisci.",
    promptOne: "Per questo francobollo è ancora disponibile un esemplare. Confermalo e andrà nel pacco.",
    hint: "Puoi cambiare la scelta finché il pacco non viene imballato.",
    picked: "La tua scelta",
    alsoNumbers: "Anche",
    front: "Fronte",
    back: "Retro",
    compare: "Confronta",
    inComparison: "In confronto",
    compareBoth: "Confronta 2 esemplari",
    clearCompare: "Cancella",
    comparing: "Confronto tra {a} e {b}",
    scaleScan: "Scansione",
    scaleStated: "Risoluzione indicata",
    sameScale: "Stessa scala: dimensioni uguali sullo schermo sono dimensioni uguali sulla carta.",
    notSameScale: "Non alla stessa scala: la risoluzione di scansione di una delle immagini non è nota.",
    noScan: "Nessuna scansione",
    saving: "Salvataggio…",
    saved: "Salvato",
    saveFailed: "Impossibile salvare.",
    setNote: "In questa riga {n} francobolli vanno insieme, quindi scegli tra serie complete.",
    closedPacked:
      "Questo pacco è stato imballato, quindi gli esemplari sono stabiliti. Scrivi al venditore se qualcosa deve cambiare.",
    closedSent: "Questo pacco è in viaggio, quindi gli esemplari sono stabiliti.",
    closedSettled: "Gli esemplari di questo ordine sono stabiliti.",
    closedLocked:
      "La scelta è bloccata, quindi gli esemplari di questo pacco sono stabiliti. Scrivi al venditore se qualcosa deve cambiare.",
    closedTitleLocked: "Scelta bloccata",
    closedTitle: "Scelta chiusa",
    closedExpired:
      "Il tempo per scegliere è scaduto, quindi gli esemplari di questo pacco sono stabiliti. Scrivi al venditore se qualcosa deve cambiare.",
    countdownTitle: "Tempo rimasto per scegliere",
    countdownCloses: "La scelta si chiude il {date}. Dopo, gli esemplari sono stabiliti.",
    dayOne: "giorno",
    dayFew: "giorni",
    dayMany: "giorni",
    dayOther: "giorni",
    refusalUnknown: "Questo link non è valido. Potrebbe essere stato ritirato o sostituito da uno più recente.",
    tooManyRequests: "Troppe richieste. Attendi un momento e ricarica la pagina.",
    language: "Lingua",
  },
  nl: {
    title: "Kies uw exemplaar",
    order: "bestelling",
    nothingLeft:
      "Er valt niets meer te kiezen bij deze bestelling. De exemplaren voor het pakket liggen al vast. U kunt deze pagina sluiten.",
    intro:
      "Er zijn meerdere exemplaren beschikbaar. Kies de exemplaren die u het meest aanspreken.",
    promptOne: "Van deze postzegel is nog één exemplaar beschikbaar. Bevestig het en het gaat in het pakket.",
    hint: "U kunt uw keuze wijzigen totdat het pakket is ingepakt.",
    picked: "Uw keuze",
    alsoNumbers: "Ook",
    front: "Voorkant",
    back: "Achterkant",
    compare: "Vergelijken",
    inComparison: "In vergelijking",
    compareBoth: "2 exemplaren vergelijken",
    clearCompare: "Wissen",
    comparing: "{a} en {b} vergelijken",
    scaleScan: "Scan",
    scaleStated: "Opgegeven resolutie",
    sameScale: "Zelfde schaal: even groot op het scherm is even groot op papier.",
    notSameScale: "Niet op dezelfde schaal: de scanresolutie van een van de afbeeldingen is niet bekend.",
    noScan: "Geen scan",
    saving: "Opslaan…",
    saved: "Opgeslagen",
    saveFailed: "Dat kon niet worden opgeslagen.",
    setNote: "Op deze regel horen {n} postzegels bij elkaar, dus u kiest tussen hele series.",
    closedPacked:
      "Dit pakket is ingepakt, dus de exemplaren liggen vast. Stuur de verkoper een bericht als er iets moet veranderen.",
    closedSent: "Dit pakket is onderweg, dus de exemplaren liggen vast.",
    closedSettled: "De exemplaren van deze bestelling liggen vast.",
    closedLocked:
      "De keuze is vergrendeld, dus de exemplaren voor dit pakket liggen vast. Stuur de verkoper een bericht als er iets moet veranderen.",
    closedTitleLocked: "Keuze vergrendeld",
    closedTitle: "Keuze gesloten",
    closedExpired:
      "De tijd om te kiezen is voorbij, dus de exemplaren voor dit pakket liggen vast. Stuur de verkoper een bericht als er iets moet veranderen.",
    countdownTitle: "Resterende tijd om te kiezen",
    countdownCloses: "De keuze sluit op {date}. Daarna liggen de exemplaren vast.",
    dayOne: "dag",
    dayFew: "dagen",
    dayMany: "dagen",
    dayOther: "dagen",
    refusalUnknown: "Deze link is ongeldig. Hij is mogelijk ingetrokken of vervangen door een nieuwere.",
    tooManyRequests: "Te veel verzoeken. Wacht even en laad de pagina opnieuw.",
    language: "Taal",
  },
  pt: {
    title: "Escolha o seu exemplar",
    order: "encomenda",
    nothingLeft:
      "Não há mais nada a escolher nesta encomenda. Os exemplares para a encomenda já foram escolhidos. Pode fechar esta página.",
    intro:
      "Há vários exemplares disponíveis. Escolha os que mais lhe agradam.",
    promptOne: "Resta um exemplar disponível deste selo. Confirme-o e seguirá na encomenda.",
    hint: "Pode alterar a escolha até a encomenda ser embalada.",
    picked: "A sua escolha",
    alsoNumbers: "Também",
    front: "Frente",
    back: "Verso",
    compare: "Comparar",
    inComparison: "Em comparação",
    compareBoth: "Comparar 2 exemplares",
    clearCompare: "Limpar",
    comparing: "A comparar {a} e {b}",
    scaleScan: "Digitalização",
    scaleStated: "Resolução indicada",
    sameScale: "Mesma escala: tamanhos iguais no ecrã são tamanhos iguais no papel.",
    notSameScale: "Não estão à mesma escala: a resolução de digitalização de uma das imagens não é conhecida.",
    noScan: "Sem digitalização",
    saving: "A guardar…",
    saved: "Guardado",
    saveFailed: "Não foi possível guardar.",
    setNote: "Nesta linha vão juntos {n} selos, por isso escolhe entre séries completas.",
    closedPacked:
      "Esta encomenda já foi embalada, por isso os exemplares estão decididos. Escreva ao vendedor se algo tiver de mudar.",
    closedSent: "Esta encomenda já seguiu a caminho, por isso os exemplares estão decididos.",
    closedSettled: "Os exemplares desta encomenda estão decididos.",
    closedLocked:
      "A escolha está bloqueada, por isso os exemplares desta encomenda estão decididos. Escreva ao vendedor se algo tiver de mudar.",
    closedTitleLocked: "Escolha bloqueada",
    closedTitle: "Escolha encerrada",
    closedExpired:
      "O prazo para escolher terminou, por isso os exemplares desta encomenda estão decididos. Escreva ao vendedor se algo tiver de mudar.",
    countdownTitle: "Tempo restante para escolher",
    countdownCloses: "A escolha fecha em {date}. Depois disso, os exemplares ficam decididos.",
    dayOne: "dia",
    dayFew: "dias",
    dayMany: "dias",
    dayOther: "dias",
    refusalUnknown: "Esta ligação não é válida. Pode ter sido retirada ou substituída por uma mais recente.",
    tooManyRequests: "Demasiados pedidos. Aguarde um momento e volte a carregar a página.",
    language: "Idioma",
  },
  cs: {
    title: "Vyberte si kus",
    order: "objednávka",
    nothingLeft:
      "V této objednávce už není co vybírat. Kusy do zásilky jsou už určeny. Tuto stránku můžete zavřít.",
    intro:
      "K dispozici je více kusů. Vyberte si ty, které vám nejvíce vyhovují.",
    promptOne: "Pro tuto známku zbývá ještě jeden kus. Potvrďte ho a půjde do zásilky.",
    hint: "Svou volbu můžete změnit, dokud zásilka nebude zabalená.",
    picked: "Vaše volba",
    alsoNumbers: "Také",
    front: "Líc",
    back: "Rub",
    compare: "Porovnat",
    inComparison: "V porovnání",
    compareBoth: "Porovnat 2 exempláře",
    clearCompare: "Zrušit",
    comparing: "Porovnání {a} a {b}",
    scaleScan: "Sken",
    scaleStated: "Uvedené rozlišení",
    sameScale: "Stejné měřítko: stejná velikost na obrazovce je stejná velikost na papíře.",
    notSameScale: "Není ve stejném měřítku: rozlišení skenu jednoho z obrázků není známé.",
    noScan: "Bez skenu",
    saving: "Ukládání…",
    saved: "Uloženo",
    saveFailed: "Uložení se nepodařilo.",
    setNote: "Na této řádce patří k sobě {n} známek, vybíráte tedy mezi celými sériemi.",
    closedPacked:
      "Tato zásilka je již zabalená, kusy jsou tedy určeny. Napište prodávajícímu, pokud je třeba něco změnit.",
    closedSent: "Tato zásilka je na cestě, kusy jsou tedy určeny.",
    closedSettled: "Kusy v této objednávce jsou určeny.",
    closedLocked:
      "Výběr je uzamčen, kusy pro tuto zásilku jsou tedy určeny. Napište prodávajícímu, pokud je třeba něco změnit.",
    closedTitleLocked: "Výběr uzamčen",
    closedTitle: "Výběr uzavřen",
    closedExpired:
      "Čas na výběr vypršel, kusy pro tuto zásilku jsou tedy určeny. Napište prodávajícímu, pokud je třeba něco změnit.",
    countdownTitle: "Zbývající čas na výběr",
    countdownCloses: "Výběr se uzavře {date}. Poté budou kusy určeny.",
    dayOne: "den",
    dayFew: "dny",
    dayMany: "dne",
    dayOther: "dní",
    refusalUnknown: "Tento odkaz není platný. Mohl být stažen nebo nahrazen novějším.",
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
