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
  /** The switch that shows the order's lines with nothing to choose (#3120); `{n}` is how many. */
  restShow: string;
  /** Said above those lines once shown. */
  restNote: string;
  /** A copy put in the parcel for nothing (#2408). */
  freeExtra: string;
  /** Under a copy that is an unknown variant (#3120). */
  unknownVariant: string;
  /** Copies found missing at the packing table (#3162): the banner's title and its one line. */
  missingTitle: string;
  missingNote: string;
  /** The mark on a missing copy wherever it is on the page. */
  missingPill: string;
  /** After the rest-of-order switch when a missing copy is behind it; `{n}` is how many. */
  restMissing: string;
  /** The same four for copies found damaged there (#3718), which are not in the parcel. */
  damagedTitle: string;
  damagedNote: string;
  damagedPill: string;
  restDamaged: string;
  /** The viewer that browses a line's choices (#3150): where the buyer is — `{i}` of `{n}`. */
  viewerSetOf: string;
  viewerCopyOf: string;
  /** A set in the choices strip; `{n}` is its number. */
  viewerSet: string;
  /** Back from one stamp of a set to the whole set. */
  viewerWholeSet: string;
  /** The side switch's third button: fronts over backs. */
  viewerBoth: string;
  /** Picks the choice from the viewer, as the radio does. */
  viewerChooseSet: string;
  viewerChooseCopy: string;
  /** The ‹ › buttons, for a screen reader and the tooltip. */
  viewerPrevious: string;
  viewerNext: string;
  /** On a stamp of the whole set under the pointer: it opens alone. */
  viewerLookClosely: string;
  /** The keys, under the strip: in the whole set or a single copy, and in one stamp of a set. */
  viewerKeys: string;
  viewerKeysStamp: string;
  /** In place of the keys on a touch screen. */
  viewerSwipe: string;
  /** The choices strip, for a screen reader. */
  viewerChoices: string;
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
  /** The buyer confirmed the choice as final before the parcel was marked packed (#2910). */
  closedConfirmed: string;
  /** The title of the closed banner when the buyer confirmed the choice (#2910). */
  closedTitleConfirmed: string;
  /** The panel under the lines while the choice is open (#2910): its heading, one line on why, and
   *  the button that opens the confirm step. */
  confirmTitle: string;
  confirmNote: string;
  confirmButton: string;
  /** The confirm step: the question, said with what it means. */
  confirmQuestion: string;
  /** Added to the confirm step while some line has no pick (#2910): those lines are left for the
   *  seller to settle. */
  confirmUnanswered: string;
  confirmYes: string;
  confirmBack: string;
  /** The title of the countdown shown while an open link has an expiry (#2886). */
  countdownTitle: string;
  /** Under the countdown; `{date}` is the closing date and time in the buyer's own time zone. Says
   *  until when the choice can be changed, not that the copies *will be settled* afterwards (the
   *  owner found that wording odd, 2026-12-08, #2910). */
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
  /**
   * The built-in private message that invites the buyer to this page (#2919), written into Colnect's
   * own message form by *Write on Colnect* in *Ask the buyer* for the collector to read and send.
   * Plain text with `{link}` where the page's address goes, impersonal like the page (#2766). The
   * collector's own text for a language, set in Settings → Buyer messages, replaces it (the owner,
   * 2026-12-09, #2926); this is what a language with none reads. Rendered by
   * `buyer-invitation-rules.ts`.
   */
  invitationMessage: string;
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
  setNote: "{n} stamps go together on this line, so you are choosing between whole sets. Stamps are not mixed between sets.",
  restShow: "Show the rest of this order ({n})",
  restNote: "Nothing to choose here: these copies go in the parcel as they are.",
  freeExtra: "Free extra",
  unknownVariant: "Variant not determined",
  missingTitle: "Not found while packing",
  missingNote: "These copies from the order could not be found while the parcel was being packed.",
  missingPill: "Not found",
  restMissing: "{n} not found",
  damagedTitle: "Damaged, not sent",
  damagedNote: "These copies from the order turned out to be damaged and are not in the parcel.",
  damagedPill: "Damaged",
  restDamaged: "{n} damaged",
  viewerSetOf: "Set {i} of {n}",
  viewerCopyOf: "Copy {i} of {n}",
  viewerSet: "Set {n}",
  viewerWholeSet: "Whole set",
  viewerBoth: "Both",
  viewerChooseSet: "Choose this set",
  viewerChooseCopy: "Choose this copy",
  viewerPrevious: "Previous",
  viewerNext: "Next",
  viewerLookClosely: "Look closely",
  viewerKeys: "← → other choices · Esc closes",
  viewerKeysStamp: "← → this stamp in the other sets · Esc back to the set",
  viewerSwipe: "Swipe for the other choices",
  viewerChoices: "Choices",
  closedPacked: "This parcel has been packed, so the choice can no longer be changed. Message the seller if something needs to change.",
  closedSent: "This parcel is on its way, so the choice can no longer be changed.",
  closedSettled: "The choice on this order can no longer be changed.",
  closedLocked: "The choice is locked and can no longer be changed. Message the seller if something needs to change.",
  closedTitleLocked: "Choice locked",
  closedTitle: "Choice closed",
  closedExpired: "The time for choosing has ended, so the choice can no longer be changed. Message the seller if something needs to change.",
  closedConfirmed: "You confirmed your choice, so it can no longer be changed. Message the seller if something needs to change.",
  closedTitleConfirmed: "Choice confirmed",
  confirmTitle: "Done choosing?",
  confirmNote: "Confirm your choice so the parcel can be packed sooner.",
  confirmButton: "Confirm my choice",
  confirmQuestion: "Confirm your choice? After this, the copies can no longer be changed.",
  confirmUnanswered: "Some stamps have no copy picked yet. A copy will be chosen for them.",
  confirmYes: "Confirm",
  confirmBack: "Back",
  countdownTitle: "Time left to choose",
  countdownCloses: "You can change your choice until {date}.",
  dayOne: "day",
  dayFew: "days",
  dayMany: "days",
  dayOther: "days",
  refusalUnknown: "This link is not valid. It may have been withdrawn, or replaced by a newer one.",
  tooManyRequests: "Too many requests. Please wait a moment and reload the page.",
  language: "Language",
  invitationMessage:
    "Hello,\n\nSome stamps in this order are available in more than one copy. You can choose the ones you like best here:\n{link}\n\nBest regards",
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
    setNote: "W tej pozycji razem idzie {n} znaczków, więc wybierasz między całymi kompletami. Znaczków nie można mieszać między kompletami.",
    restShow: "Pokaż resztę zamówienia ({n})",
    restNote: "Tu nie ma nic do wyboru: te egzemplarze trafią do paczki takie, jakie są.",
    freeExtra: "Gratis",
    unknownVariant: "Wariant nieustalony",
    missingTitle: "Nie znaleziono podczas pakowania",
    missingNote: "Tych egzemplarzy z zamówienia nie udało się znaleźć podczas pakowania paczki.",
    missingPill: "Nie znaleziono",
    restMissing: "nie znaleziono: {n}",
    damagedTitle: "Uszkodzone, nie zostaną wysłane",
    damagedNote: "Te egzemplarze z zamówienia okazały się uszkodzone i nie znajdą się w paczce.",
    damagedPill: "Uszkodzony",
    restDamaged: "uszkodzone: {n}",
    viewerSetOf: "Komplet {i} z {n}",
    viewerCopyOf: "Egzemplarz {i} z {n}",
    viewerSet: "Komplet {n}",
    viewerWholeSet: "Cały komplet",
    viewerBoth: "Oba",
    viewerChooseSet: "Wybierz ten komplet",
    viewerChooseCopy: "Wybierz ten egzemplarz",
    viewerPrevious: "Poprzedni",
    viewerNext: "Następny",
    viewerLookClosely: "Obejrzyj z bliska",
    viewerKeys: "← → inne wybory · Esc zamyka",
    viewerKeysStamp: "← → ten znaczek w innych kompletach · Esc wraca do kompletu",
    viewerSwipe: "Przesuń, aby zobaczyć inne wybory",
    viewerChoices: "Wybory",
    closedPacked: "Ta paczka została spakowana, więc wyboru nie można już zmienić. Napisz do sprzedawcy, jeśli trzeba coś zmienić.",
    closedSent: "Ta paczka jest już w drodze, więc wyboru nie można już zmienić.",
    closedSettled: "Wyboru w tym zamówieniu nie można już zmienić.",
    closedLocked: "Wybór został zablokowany i nie można go już zmienić. Napisz do sprzedawcy, jeśli trzeba coś zmienić.",
    closedTitleLocked: "Wybór zablokowany",
    closedTitle: "Wybór zamknięty",
    closedExpired: "Czas na wybór minął, więc wyboru nie można już zmienić. Napisz do sprzedawcy, jeśli trzeba coś zmienić.",
    closedConfirmed: "Twój wybór został potwierdzony, więc nie można go już zmienić. Napisz do sprzedawcy, jeśli trzeba coś zmienić.",
    closedTitleConfirmed: "Wybór potwierdzony",
    confirmTitle: "Wybór gotowy?",
    confirmNote: "Potwierdź wybór, a paczka będzie mogła zostać spakowana szybciej.",
    confirmButton: "Potwierdzam wybór",
    confirmQuestion: "Potwierdzić wybór? Potem nie będzie można już zmienić egzemplarzy.",
    confirmUnanswered: "Dla niektórych znaczków nie wybrano jeszcze egzemplarza. Zostanie on wybrany za Ciebie.",
    confirmYes: "Potwierdź",
    confirmBack: "Wróć",
    countdownTitle: "Pozostały czas na wybór",
    countdownCloses: "Termin zmiany wyboru: {date}.",
    dayOne: "dzień",
    dayFew: "dni",
    dayMany: "dni",
    dayOther: "dni",
    refusalUnknown: "Ten link jest nieprawidłowy. Mógł zostać wycofany albo zastąpiony nowszym.",
    tooManyRequests: "Zbyt wiele żądań. Poczekaj chwilę i odśwież stronę.",
    language: "Język",
    invitationMessage:
      "Dzień dobry,\n\nniektóre znaczki z tego zamówienia są dostępne w kilku egzemplarzach. Tutaj możesz wybrać te, które najbardziej Ci odpowiadają:\n{link}\n\nPozdrowienia",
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
    setNote: "En esta línea van juntos {n} sellos, así que eliges entre series completas. Los sellos no se mezclan entre series.",
    restShow: "Mostrar el resto del pedido ({n})",
    restNote: "Aquí no hay nada que elegir: estos ejemplares van en el paquete tal como están.",
    freeExtra: "Regalo",
    unknownVariant: "Variante sin determinar",
    missingTitle: "No encontrado al empaquetar",
    missingNote: "Estos ejemplares del pedido no se han podido encontrar al preparar el paquete.",
    missingPill: "No encontrado",
    restMissing: "no encontrados: {n}",
    damagedTitle: "Dañado, no enviado",
    damagedNote: "Estos ejemplares del pedido han resultado estar dañados y no van en el paquete.",
    damagedPill: "Dañado",
    restDamaged: "dañados: {n}",
    viewerSetOf: "Serie {i} de {n}",
    viewerCopyOf: "Ejemplar {i} de {n}",
    viewerSet: "Serie {n}",
    viewerWholeSet: "Serie completa",
    viewerBoth: "Ambos",
    viewerChooseSet: "Elegir esta serie",
    viewerChooseCopy: "Elegir este ejemplar",
    viewerPrevious: "Anterior",
    viewerNext: "Siguiente",
    viewerLookClosely: "Ver de cerca",
    viewerKeys: "← → otras opciones · Esc cierra",
    viewerKeysStamp: "← → este sello en las otras series · Esc vuelve a la serie",
    viewerSwipe: "Desliza para ver las otras opciones",
    viewerChoices: "Opciones",
    closedPacked: "Este paquete ya está empaquetado, así que la elección ya no se puede cambiar. Escribe al vendedor si hay que cambiar algo.",
    closedSent: "Este paquete ya está en camino, así que la elección ya no se puede cambiar.",
    closedSettled: "La elección de este pedido ya no se puede cambiar.",
    closedLocked: "La elección está bloqueada y ya no se puede cambiar. Escribe al vendedor si hay que cambiar algo.",
    closedTitleLocked: "Elección bloqueada",
    closedTitle: "Elección cerrada",
    closedExpired: "El plazo para elegir ha terminado, así que la elección ya no se puede cambiar. Escribe al vendedor si hay que cambiar algo.",
    closedConfirmed: "Has confirmado tu elección, así que ya no se puede cambiar. Escribe al vendedor si hay que cambiar algo.",
    closedTitleConfirmed: "Elección confirmada",
    confirmTitle: "¿Has terminado de elegir?",
    confirmNote: "Confirma tu elección para que el paquete pueda prepararse antes.",
    confirmButton: "Confirmar mi elección",
    confirmQuestion: "¿Confirmar tu elección? Después ya no se podrán cambiar los ejemplares.",
    confirmUnanswered: "Algunos sellos aún no tienen ejemplar elegido. Se elegirá uno por ti.",
    confirmYes: "Confirmar",
    confirmBack: "Volver",
    countdownTitle: "Tiempo restante para elegir",
    countdownCloses: "Puedes cambiar tu elección hasta el {date}.",
    dayOne: "día",
    dayFew: "días",
    dayMany: "días",
    dayOther: "días",
    refusalUnknown: "Este enlace no es válido. Puede que se haya retirado o sustituido por uno más reciente.",
    tooManyRequests: "Demasiadas solicitudes. Espera un momento y recarga la página.",
    language: "Idioma",
    invitationMessage:
      "Hola:\n\nAlgunos sellos de este pedido están disponibles en más de un ejemplar. Aquí puedes elegir los que más te gusten:\n{link}\n\nSaludos cordiales",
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
    setNote: "In dieser Position gehören {n} Marken zusammen, Sie wählen also zwischen ganzen Sätzen. Marken werden nicht zwischen Sätzen getauscht.",
    restShow: "Rest der Bestellung anzeigen ({n})",
    restNote: "Hier gibt es nichts zu wählen: Diese Exemplare kommen so ins Paket, wie sie sind.",
    freeExtra: "Gratiszugabe",
    unknownVariant: "Variante nicht bestimmt",
    missingTitle: "Beim Packen nicht gefunden",
    missingNote: "Diese Exemplare der Bestellung konnten beim Packen des Pakets nicht gefunden werden.",
    missingPill: "Nicht gefunden",
    restMissing: "nicht gefunden: {n}",
    damagedTitle: "Beschädigt, nicht versandt",
    damagedNote: "Diese Exemplare der Bestellung haben sich als beschädigt erwiesen und liegen dem Paket nicht bei.",
    damagedPill: "Beschädigt",
    restDamaged: "beschädigt: {n}",
    viewerSetOf: "Satz {i} von {n}",
    viewerCopyOf: "Exemplar {i} von {n}",
    viewerSet: "Satz {n}",
    viewerWholeSet: "Ganzer Satz",
    viewerBoth: "Beide",
    viewerChooseSet: "Diesen Satz wählen",
    viewerChooseCopy: "Dieses Exemplar wählen",
    viewerPrevious: "Zurück",
    viewerNext: "Weiter",
    viewerLookClosely: "Genau ansehen",
    viewerKeys: "← → andere Auswahl · Esc schließt",
    viewerKeysStamp: "← → diese Marke in den anderen Sätzen · Esc zurück zum Satz",
    viewerSwipe: "Wischen für die andere Auswahl",
    viewerChoices: "Auswahl",
    closedPacked: "Dieses Paket wurde bereits gepackt, die Auswahl lässt sich also nicht mehr ändern. Schreiben Sie dem Verkäufer, wenn sich etwas ändern soll.",
    closedSent: "Dieses Paket ist bereits unterwegs, die Auswahl lässt sich also nicht mehr ändern.",
    closedSettled: "Die Auswahl für diese Bestellung lässt sich nicht mehr ändern.",
    closedLocked: "Die Auswahl ist gesperrt und lässt sich nicht mehr ändern. Schreiben Sie dem Verkäufer, wenn sich etwas ändern soll.",
    closedTitleLocked: "Auswahl gesperrt",
    closedTitle: "Auswahl abgeschlossen",
    closedExpired: "Die Zeit zum Auswählen ist abgelaufen, die Auswahl lässt sich also nicht mehr ändern. Schreiben Sie dem Verkäufer, wenn sich etwas ändern soll.",
    closedConfirmed: "Sie haben Ihre Auswahl bestätigt, sie lässt sich also nicht mehr ändern. Schreiben Sie dem Verkäufer, wenn sich etwas ändern soll.",
    closedTitleConfirmed: "Auswahl bestätigt",
    confirmTitle: "Fertig mit der Auswahl?",
    confirmNote: "Bestätigen Sie Ihre Auswahl, damit das Paket früher gepackt werden kann.",
    confirmButton: "Auswahl bestätigen",
    confirmQuestion: "Auswahl bestätigen? Danach lassen sich die Exemplare nicht mehr ändern.",
    confirmUnanswered: "Für einige Marken ist noch kein Exemplar gewählt. Dafür wird eines für Sie ausgewählt.",
    confirmYes: "Bestätigen",
    confirmBack: "Zurück",
    countdownTitle: "Verbleibende Zeit für die Auswahl",
    countdownCloses: "Sie können Ihre Auswahl bis zum {date} ändern.",
    dayOne: "Tag",
    dayFew: "Tage",
    dayMany: "Tage",
    dayOther: "Tage",
    refusalUnknown: "Dieser Link ist ungültig. Er wurde möglicherweise zurückgezogen oder durch einen neueren ersetzt.",
    tooManyRequests: "Zu viele Anfragen. Bitte warten Sie einen Moment und laden Sie die Seite neu.",
    language: "Sprache",
    invitationMessage:
      "Hallo,\n\neinige Marken dieser Bestellung sind in mehreren Exemplaren verfügbar. Hier können Sie die auswählen, die Ihnen am besten gefallen:\n{link}\n\nMit freundlichen Grüßen",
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
    setNote: "Sur cette ligne, {n} timbres vont ensemble : vous choisissez donc entre des séries complètes. Les timbres ne sont pas mélangés entre les séries.",
    restShow: "Afficher le reste de la commande ({n})",
    restNote: "Rien à choisir ici : ces exemplaires partent dans le colis tels quels.",
    freeExtra: "Offert",
    unknownVariant: "Variété non déterminée",
    missingTitle: "Introuvable lors de l'emballage",
    missingNote: "Ces exemplaires de la commande n'ont pas pu être retrouvés lors de la préparation du colis.",
    missingPill: "Introuvable",
    restMissing: "introuvables : {n}",
    damagedTitle: "Endommagé, non expédié",
    damagedNote: "Ces exemplaires de la commande se sont révélés endommagés et ne sont pas dans le colis.",
    damagedPill: "Endommagé",
    restDamaged: "endommagés : {n}",
    viewerSetOf: "Série {i} sur {n}",
    viewerCopyOf: "Exemplaire {i} sur {n}",
    viewerSet: "Série {n}",
    viewerWholeSet: "Série entière",
    viewerBoth: "Les deux",
    viewerChooseSet: "Choisir cette série",
    viewerChooseCopy: "Choisir cet exemplaire",
    viewerPrevious: "Précédent",
    viewerNext: "Suivant",
    viewerLookClosely: "Voir de près",
    viewerKeys: "← → autres choix · Échap ferme",
    viewerKeysStamp: "← → ce timbre dans les autres séries · Échap revient à la série",
    viewerSwipe: "Balayez pour voir les autres choix",
    viewerChoices: "Choix",
    closedPacked: "Ce colis a été emballé, le choix ne peut donc plus être modifié. Écrivez au vendeur si quelque chose doit changer.",
    closedSent: "Ce colis est en route, le choix ne peut donc plus être modifié.",
    closedSettled: "Le choix pour cette commande ne peut plus être modifié.",
    closedLocked: "Le choix est verrouillé et ne peut plus être modifié. Écrivez au vendeur si quelque chose doit changer.",
    closedTitleLocked: "Choix verrouillé",
    closedTitle: "Choix clos",
    closedExpired: "Le temps pour choisir est écoulé, le choix ne peut donc plus être modifié. Écrivez au vendeur si quelque chose doit changer.",
    closedConfirmed: "Vous avez confirmé votre choix, il ne peut donc plus être modifié. Écrivez au vendeur si quelque chose doit changer.",
    closedTitleConfirmed: "Choix confirmé",
    confirmTitle: "Vous avez terminé ?",
    confirmNote: "Confirmez votre choix pour que le colis puisse être emballé plus tôt.",
    confirmButton: "Confirmer mon choix",
    confirmQuestion: "Confirmer votre choix ? Ensuite, les exemplaires ne pourront plus être modifiés.",
    confirmUnanswered: "Certains timbres n'ont pas encore d'exemplaire choisi. Un exemplaire sera choisi pour vous.",
    confirmYes: "Confirmer",
    confirmBack: "Retour",
    countdownTitle: "Temps restant pour choisir",
    countdownCloses: "Vous pouvez modifier votre choix jusqu'au {date}.",
    dayOne: "jour",
    dayFew: "jours",
    dayMany: "jours",
    dayOther: "jours",
    refusalUnknown: "Ce lien n'est pas valide. Il a peut-être été retiré ou remplacé par un plus récent.",
    tooManyRequests: "Trop de requêtes. Patientez un instant et rechargez la page.",
    language: "Langue",
    invitationMessage:
      "Bonjour,\n\nCertains timbres de cette commande sont disponibles en plusieurs exemplaires. Vous pouvez choisir ici ceux qui vous conviennent le mieux :\n{link}\n\nCordialement",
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
    setNote: "In questa riga {n} francobolli vanno insieme, quindi scegli tra serie complete. I francobolli non si mescolano tra le serie.",
    restShow: "Mostra il resto dell'ordine ({n})",
    restNote: "Qui non c'è niente da scegliere: questi esemplari vanno nel pacco così come sono.",
    freeExtra: "Omaggio",
    unknownVariant: "Varietà non determinata",
    missingTitle: "Non trovato durante l'imballaggio",
    missingNote: "Questi esemplari dell'ordine non sono stati trovati durante la preparazione del pacco.",
    missingPill: "Non trovato",
    restMissing: "non trovati: {n}",
    damagedTitle: "Danneggiato, non spedito",
    damagedNote: "Questi esemplari dell'ordine sono risultati danneggiati e non sono nel pacco.",
    damagedPill: "Danneggiato",
    restDamaged: "danneggiati: {n}",
    viewerSetOf: "Serie {i} di {n}",
    viewerCopyOf: "Esemplare {i} di {n}",
    viewerSet: "Serie {n}",
    viewerWholeSet: "Serie intera",
    viewerBoth: "Entrambi",
    viewerChooseSet: "Scegli questa serie",
    viewerChooseCopy: "Scegli questo esemplare",
    viewerPrevious: "Precedente",
    viewerNext: "Successivo",
    viewerLookClosely: "Guarda da vicino",
    viewerKeys: "← → altre scelte · Esc chiude",
    viewerKeysStamp: "← → questo francobollo nelle altre serie · Esc torna alla serie",
    viewerSwipe: "Scorri per vedere le altre scelte",
    viewerChoices: "Scelte",
    closedPacked: "Questo pacco è stato imballato, quindi la scelta non si può più cambiare. Scrivi al venditore se qualcosa deve cambiare.",
    closedSent: "Questo pacco è già in viaggio, quindi la scelta non si può più cambiare.",
    closedSettled: "La scelta per questo ordine non si può più cambiare.",
    closedLocked: "La scelta è bloccata e non si può più cambiare. Scrivi al venditore se qualcosa deve cambiare.",
    closedTitleLocked: "Scelta bloccata",
    closedTitle: "Scelta chiusa",
    closedExpired: "Il tempo per scegliere è scaduto, quindi la scelta non si può più cambiare. Scrivi al venditore se qualcosa deve cambiare.",
    closedConfirmed: "Hai confermato la tua scelta, quindi non si può più cambiare. Scrivi al venditore se qualcosa deve cambiare.",
    closedTitleConfirmed: "Scelta confermata",
    confirmTitle: "Hai finito di scegliere?",
    confirmNote: "Conferma la scelta, così il pacco può essere imballato prima.",
    confirmButton: "Conferma la mia scelta",
    confirmQuestion: "Confermare la scelta? Dopo non sarà più possibile cambiare gli esemplari.",
    confirmUnanswered: "Per alcuni francobolli non è ancora stato scelto un esemplare. Ne verrà scelto uno per te.",
    confirmYes: "Conferma",
    confirmBack: "Indietro",
    countdownTitle: "Tempo rimasto per scegliere",
    countdownCloses: "Puoi cambiare la tua scelta fino al {date}.",
    dayOne: "giorno",
    dayFew: "giorni",
    dayMany: "giorni",
    dayOther: "giorni",
    refusalUnknown: "Questo link non è valido. Potrebbe essere stato ritirato o sostituito da uno più recente.",
    tooManyRequests: "Troppe richieste. Attendi un momento e ricarica la pagina.",
    language: "Lingua",
    invitationMessage:
      "Buongiorno,\n\nalcuni francobolli di questo ordine sono disponibili in più esemplari. Qui puoi scegliere quelli che preferisci:\n{link}\n\nCordiali saluti",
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
    setNote: "Op deze regel horen {n} postzegels bij elkaar, dus u kiest tussen hele series. Postzegels worden niet tussen series gewisseld.",
    restShow: "Rest van de bestelling tonen ({n})",
    restNote: "Hier valt niets te kiezen: deze exemplaren gaan zoals ze zijn in het pakket.",
    freeExtra: "Gratis extra",
    unknownVariant: "Variant niet bepaald",
    missingTitle: "Niet gevonden bij het inpakken",
    missingNote: "Deze exemplaren uit de bestelling konden bij het inpakken van het pakket niet worden gevonden.",
    missingPill: "Niet gevonden",
    restMissing: "niet gevonden: {n}",
    damagedTitle: "Beschadigd, niet verzonden",
    damagedNote: "Deze exemplaren uit de bestelling bleken beschadigd te zijn en zitten niet in het pakket.",
    damagedPill: "Beschadigd",
    restDamaged: "beschadigd: {n}",
    viewerSetOf: "Serie {i} van {n}",
    viewerCopyOf: "Exemplaar {i} van {n}",
    viewerSet: "Serie {n}",
    viewerWholeSet: "Hele serie",
    viewerBoth: "Beide",
    viewerChooseSet: "Kies deze serie",
    viewerChooseCopy: "Kies dit exemplaar",
    viewerPrevious: "Vorige",
    viewerNext: "Volgende",
    viewerLookClosely: "Van dichtbij bekijken",
    viewerKeys: "← → andere keuzes · Esc sluit",
    viewerKeysStamp: "← → deze postzegel in de andere series · Esc terug naar de serie",
    viewerSwipe: "Veeg voor de andere keuzes",
    viewerChoices: "Keuzes",
    closedPacked: "Dit pakket is ingepakt, dus de keuze kan niet meer worden gewijzigd. Stuur de verkoper een bericht als er iets moet veranderen.",
    closedSent: "Dit pakket is onderweg, dus de keuze kan niet meer worden gewijzigd.",
    closedSettled: "De keuze voor deze bestelling kan niet meer worden gewijzigd.",
    closedLocked: "De keuze is vergrendeld en kan niet meer worden gewijzigd. Stuur de verkoper een bericht als er iets moet veranderen.",
    closedTitleLocked: "Keuze vergrendeld",
    closedTitle: "Keuze gesloten",
    closedExpired: "De tijd om te kiezen is voorbij, dus de keuze kan niet meer worden gewijzigd. Stuur de verkoper een bericht als er iets moet veranderen.",
    closedConfirmed: "U hebt uw keuze bevestigd, dus die kan niet meer worden gewijzigd. Stuur de verkoper een bericht als er iets moet veranderen.",
    closedTitleConfirmed: "Keuze bevestigd",
    confirmTitle: "Klaar met kiezen?",
    confirmNote: "Bevestig uw keuze, dan kan het pakket eerder worden ingepakt.",
    confirmButton: "Mijn keuze bevestigen",
    confirmQuestion: "Keuze bevestigen? Daarna kunnen de exemplaren niet meer worden gewijzigd.",
    confirmUnanswered: "Voor sommige zegels is nog geen exemplaar gekozen. Er wordt er een voor u gekozen.",
    confirmYes: "Bevestigen",
    confirmBack: "Terug",
    countdownTitle: "Resterende tijd om te kiezen",
    countdownCloses: "U kunt uw keuze wijzigen tot {date}.",
    dayOne: "dag",
    dayFew: "dagen",
    dayMany: "dagen",
    dayOther: "dagen",
    refusalUnknown: "Deze link is ongeldig. Hij is mogelijk ingetrokken of vervangen door een nieuwere.",
    tooManyRequests: "Te veel verzoeken. Wacht even en laad de pagina opnieuw.",
    language: "Taal",
    invitationMessage:
      "Hallo,\n\nEnkele postzegels in deze bestelling zijn in meer dan één exemplaar beschikbaar. Hier kunt u de exemplaren kiezen die u het meest aanspreken:\n{link}\n\nMet vriendelijke groet",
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
    setNote: "Nesta linha vão juntos {n} selos, por isso escolhe entre séries completas. Os selos não se misturam entre séries.",
    restShow: "Mostrar o resto da encomenda ({n})",
    restNote: "Aqui não há nada a escolher: estes exemplares vão na encomenda tal como estão.",
    freeExtra: "Oferta",
    unknownVariant: "Variante não determinada",
    missingTitle: "Não encontrado ao embalar",
    missingNote: "Estes exemplares da encomenda não foram encontrados ao preparar o pacote.",
    missingPill: "Não encontrado",
    restMissing: "não encontrados: {n}",
    damagedTitle: "Danificado, não enviado",
    damagedNote: "Estes exemplares da encomenda estavam danificados e não seguem no pacote.",
    damagedPill: "Danificado",
    restDamaged: "danificados: {n}",
    viewerSetOf: "Série {i} de {n}",
    viewerCopyOf: "Exemplar {i} de {n}",
    viewerSet: "Série {n}",
    viewerWholeSet: "Série inteira",
    viewerBoth: "Ambos",
    viewerChooseSet: "Escolher esta série",
    viewerChooseCopy: "Escolher este exemplar",
    viewerPrevious: "Anterior",
    viewerNext: "Seguinte",
    viewerLookClosely: "Ver de perto",
    viewerKeys: "← → outras opções · Esc fecha",
    viewerKeysStamp: "← → este selo nas outras séries · Esc volta à série",
    viewerSwipe: "Deslize para ver as outras opções",
    viewerChoices: "Opções",
    closedPacked: "Esta encomenda já foi embalada, por isso a escolha já não pode ser alterada. Escreva ao vendedor se algo tiver de mudar.",
    closedSent: "Esta encomenda já está a caminho, por isso a escolha já não pode ser alterada.",
    closedSettled: "A escolha desta encomenda já não pode ser alterada.",
    closedLocked: "A escolha está bloqueada e já não pode ser alterada. Escreva ao vendedor se algo tiver de mudar.",
    closedTitleLocked: "Escolha bloqueada",
    closedTitle: "Escolha encerrada",
    closedExpired: "O prazo para escolher terminou, por isso a escolha já não pode ser alterada. Escreva ao vendedor se algo tiver de mudar.",
    closedConfirmed: "Confirmou a sua escolha, por isso já não pode ser alterada. Escreva ao vendedor se algo tiver de mudar.",
    closedTitleConfirmed: "Escolha confirmada",
    confirmTitle: "Terminou de escolher?",
    confirmNote: "Confirme a escolha para que a encomenda possa ser embalada mais cedo.",
    confirmButton: "Confirmar a minha escolha",
    confirmQuestion: "Confirmar a escolha? Depois disso, os exemplares já não podem ser alterados.",
    confirmUnanswered: "Alguns selos ainda não têm exemplar escolhido. Será escolhido um por si.",
    confirmYes: "Confirmar",
    confirmBack: "Voltar",
    countdownTitle: "Tempo restante para escolher",
    countdownCloses: "Pode alterar a escolha até {date}.",
    dayOne: "dia",
    dayFew: "dias",
    dayMany: "dias",
    dayOther: "dias",
    refusalUnknown: "Esta ligação não é válida. Pode ter sido retirada ou substituída por uma mais recente.",
    tooManyRequests: "Demasiados pedidos. Aguarde um momento e volte a carregar a página.",
    language: "Idioma",
    invitationMessage:
      "Olá,\n\nAlguns selos desta encomenda estão disponíveis em mais de um exemplar. Pode escolher aqui os que mais lhe agradam:\n{link}\n\nCom os melhores cumprimentos",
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
    setNote: "Na této řádce patří k sobě {n} známek, vybíráte tedy mezi celými sériemi. Známky se mezi sériemi nemíchají.",
    restShow: "Zobrazit zbytek objednávky ({n})",
    restNote: "Zde není co vybírat: tyto exempláře půjdou do balíku tak, jak jsou.",
    freeExtra: "Zdarma navíc",
    unknownVariant: "Varianta neurčena",
    missingTitle: "Při balení nenalezeno",
    missingNote: "Tyto exempláře z objednávky se při balení balíku nepodařilo najít.",
    missingPill: "Nenalezeno",
    restMissing: "nenalezeno: {n}",
    damagedTitle: "Poškozeno, neodesláno",
    damagedNote: "Tyto exempláře z objednávky se ukázaly být poškozené a v balíku nejsou.",
    damagedPill: "Poškozeno",
    restDamaged: "poškozeno: {n}",
    viewerSetOf: "Série {i} z {n}",
    viewerCopyOf: "Kus {i} z {n}",
    viewerSet: "Série {n}",
    viewerWholeSet: "Celá série",
    viewerBoth: "Obojí",
    viewerChooseSet: "Vybrat tuto sérii",
    viewerChooseCopy: "Vybrat tento kus",
    viewerPrevious: "Předchozí",
    viewerNext: "Další",
    viewerLookClosely: "Prohlédnout zblízka",
    viewerKeys: "← → další možnosti · Esc zavře",
    viewerKeysStamp: "← → tato známka v ostatních sériích · Esc zpět na sérii",
    viewerSwipe: "Přejeďte prstem pro další možnosti",
    viewerChoices: "Možnosti",
    closedPacked: "Tato zásilka je již zabalená, výběr tedy už nelze změnit. Napište prodávajícímu, pokud je třeba něco změnit.",
    closedSent: "Tato zásilka je již na cestě, výběr tedy už nelze změnit.",
    closedSettled: "Výběr v této objednávce už nelze změnit.",
    closedLocked: "Výběr je uzamčen a už ho nelze změnit. Napište prodávajícímu, pokud je třeba něco změnit.",
    closedTitleLocked: "Výběr uzamčen",
    closedTitle: "Výběr uzavřen",
    closedExpired: "Čas na výběr vypršel, výběr tedy už nelze změnit. Napište prodávajícímu, pokud je třeba něco změnit.",
    closedConfirmed: "Svůj výběr jste potvrdili, už ho tedy nelze změnit. Napište prodávajícímu, pokud je třeba něco změnit.",
    closedTitleConfirmed: "Výběr potvrzen",
    confirmTitle: "Máte vybráno?",
    confirmNote: "Potvrďte svůj výběr, aby mohla být zásilka zabalena dříve.",
    confirmButton: "Potvrdit můj výběr",
    confirmQuestion: "Potvrdit výběr? Potom už kusy nebude možné změnit.",
    confirmUnanswered: "U některých známek ještě není vybrán kus. Bude vybrán za vás.",
    confirmYes: "Potvrdit",
    confirmBack: "Zpět",
    countdownTitle: "Zbývající čas na výběr",
    countdownCloses: "Lhůta pro změnu volby: {date}.",
    dayOne: "den",
    dayFew: "dny",
    dayMany: "dne",
    dayOther: "dní",
    refusalUnknown: "Tento odkaz není platný. Mohl být stažen nebo nahrazen novějším.",
    tooManyRequests: "Příliš mnoho požadavků. Chvíli počkejte a stránku znovu načtěte.",
    language: "Jazyk",
    invitationMessage:
      "Dobrý den,\n\nněkteré známky z této objednávky jsou k dispozici ve více kusech. Zde si můžete vybrat ty, které vám nejvíce vyhovují:\n{link}\n\nS pozdravem",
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
