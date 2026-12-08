import { normalizeLanguage } from "./languages";

// **The measuring viewer's own words** (#2913) — the tool names, their hints, the bars and the
// readings `TileZoomView` shows when it looks only.
//
// The collector's app is English and keeps the viewer's words exactly as they were: it passes
// nothing, and the viewer builds `englishViewerWords` for its subject. The buyer's copy choice page
// (#2898) passes the words for the page's language, so a buyer reading Polish does not meet
// *Perforation* and *Scan, 1200 dpi (calibrated)* in English. Only what a look-only viewer can show
// is here; the marks, the snapshot and the turning are the collector's and stay English.
//
// Placeholders: `{side}`, `{n}`, `{w}`, `{h}`, `{mm}`, `{name}`, `{dpi}`, `{state}`; `[[x]]` is a
// key, drawn as `<kbd>x</kbd>`. Every language carries every key and the same placeholders as
// English, which the unit test checks.

export interface ViewerWords {
  /** The side switch's hint; `{side}` is the side's name, lower case. */
  sideHint: string;
  ruler: string;
  rulerHint: string;
  size: string;
  sizeHint: string;
  perforation: string;
  perforationHint: string;
  watermark: string;
  watermarkHint: string;
  zoomInHint: string;
  zoomOutHint: string;
  fit: string;
  fitHint: string;
  actualSizeHint: string;
  /** The zoom figure's tooltip, while the picture's own image is on screen. */
  ownImage: string;
  /** The same, while a part is served at full resolution from the retained scan. */
  retainedScan: string;
  // The measuring bar.
  needScale: string;
  dragRuler: string;
  dragSize: string;
  dragPerforation: string;
  oneMark: string;
  howManyTeeth: string;
  notPerforation: string;
  /** Before a gauge: *Perf 12½ (12.48) — Scan, 1200 dpi (calibrated)*. */
  perf: string;
  scanPx: string;
  boxPx: string;
  mmTeeth: string;
  mmOverTeeth: string;
  teethAria: string;
  teethBetween: string;
  counted: string;
  countedHint: string;
  counting: string;
  tooShort: string;
  weak: string;
  noPicture: string;
  /** A scale's name: `{name}, {dpi} dpi ({state})`, `{state}` one of the two below. */
  profileScale: string;
  calibrated: string;
  uncalibrated: string;
  typedScale: string;
  scaleHint: string;
  scaleAria: string;
  anotherResolution: string;
  dpiAria: string;
  clear: string;
  clearHint: string;
  // The watermark bar.
  channel: string;
  blue: string;
  blueHint: string;
  green: string;
  greenHint: string;
  red: string;
  redHint: string;
  grey: string;
  greyHint: string;
  strength: string;
  strengthHint: string;
  strengthAria: string;
  processing: string;
  wmNoPicture: string;
  wmCaveat: string;
  // The line under the picture.
  helpMeasure: string;
  helpMeasureZoom: string;
  helpLook: string;
  helpSides: string;
  helpNoSize: string;
}

/** The words the viewer has always used, for a tile or a photo. */
export function englishViewerWords(subject: "tile" | "photo"): ViewerWords {
  const noun = subject === "photo" ? "photo" : "tile";
  return {
    sideHint: `Show the {side} of this ${noun} — the zoom and the position are kept`,
    ruler: "Ruler",
    rulerHint: `Measure between two points of the ${subject === "photo" ? "picture" : "scan"}, in millimetres`,
    size: "Size",
    sizeHint:
      "Drag a box around the stamp — its width and height in millimetres, offered to the stamp's size when a stamp form is open beside this",
    perforation: "Perforation",
    perforationHint:
      "Mark the first and last hole of a run — the teeth between them are counted for you, and you can correct the count",
    watermark: "Watermark",
    watermarkHint:
      "Redraw what is on screen so a watermark in the paper becomes readable — a way of looking, nothing is stored",
    zoomInHint: "Zoom in (+)",
    zoomOutHint: "Zoom out (−)",
    fit: "Fit",
    fitHint: `The whole ${noun} on screen (0)`,
    actualSizeHint:
      "One screen pixel per pixel of the scan itself — past this the picture is enlarged, not sharper",
    ownImage: `Showing the ${noun}'s own image`,
    retainedScan: "Showing this part at full resolution from the retained card scan",
    needScale: "State the resolution you scan at — a measurement is only as good as it.",
    dragRuler: `Drag across the ${noun} to measure it.`,
    dragSize: "Drag a box around the stamp, corner to corner.",
    dragPerforation: "Drag from the first hole of a run to the last.",
    oneMark: "One mark placed — drag to the second.",
    howManyTeeth: "How many teeth lie between the two marks?",
    notPerforation: "That is not a perforation — check the marks and the tooth count.",
    perf: "Perf",
    scanPx: "{n} scan px",
    boxPx: "{w} × {h} scan px",
    mmTeeth: "{mm} mm, {n} teeth",
    mmOverTeeth: "{mm} mm over {n} teeth",
    teethAria: "Teeth between the marks",
    teethBetween: "teeth between the marks",
    counted: "counted",
    countedHint:
      "Counted off the edge between your marks. Check it against the picture — it is a reading, not a fact, and typing over it takes it back.",
    counting: "counting…",
    tooShort: "too short to count — mark a longer run, or type it",
    weak: "couldn't find a perforation here — check the marks, or type it",
    noPicture: "couldn't read the picture — type it",
    profileScale: "{name}, {dpi} dpi ({state})",
    calibrated: "calibrated",
    uncalibrated: "uncalibrated",
    typedScale: "{dpi} dpi (typed)",
    scaleHint: `What this ${subject === "photo" ? "picture" : "card"} was scanned with. Switching here holds for this sitting only — the ${subject === "photo" ? "collection keeps its default" : "scan keeps its profile"}, set in Settings → Scanners.`,
    scaleAria: "Scanning profile",
    anotherResolution: "Another resolution…",
    dpiAria: "Scan resolution in dots per inch",
    clear: "Clear",
    clearHint: "Take the marks off (Esc)",
    channel: "Channel",
    blue: "Blue",
    blueHint: "Usually the best on cream and toned paper, which is most stamp paper — start here",
    green: "Green",
    greenHint: "Worth a try when blue is flat, or on a yellowed back",
    red: "Red",
    redHint: "Worth a try on a blue or green back",
    grey: "Grey",
    greyHint: "All three averaged — the fallback when no single channel is better",
    strength: "Strength",
    strengthHint:
      "How hard the local contrast is stretched. Push it too far and paper grain organises itself into a watermark that is not there — if a mark only appears at the top of this slider, it is not a mark.",
    strengthAria: "Strength of the watermark filter",
    processing: "processing…",
    wmNoPicture: "couldn't read the picture",
    wmCaveat: "The design printed on the front lifts with the watermark — nothing is stored",
    helpMeasure: "Drag to mark · click a mark to select it · hold [[space]] or the middle button to move · [[Esc]] clears",
    helpMeasureZoom: " · zoom to [[1:1]] or closer to place the marks accurately",
    helpLook: "Drag to move · wheel or [[+]]/[[−]] zooms · [[0]] fits",
    helpSides: " · the zoom is kept when you switch sides",
    helpNoSize: " · this photo's original size was not recorded, so it cannot be measured",
  };
}

/** The buyer's languages (#2759), for a photo. English is `englishViewerWords("photo")`. */
const TRANSLATED: Record<string, ViewerWords> = {
  pl: {
    sideHint: "Pokaż {side} tego zdjęcia; powiększenie i położenie zostają",
    ruler: "Linijka",
    rulerHint: "Zmierz odległość między dwoma punktami zdjęcia, w milimetrach",
    size: "Rozmiar",
    sizeHint: "Przeciągnij ramkę wokół znaczka: jego szerokość i wysokość w milimetrach",
    perforation: "Ząbkowanie",
    perforationHint:
      "Zaznacz pierwszy i ostatni otwór szeregu; ząbki między nimi zostaną policzone, a liczbę można poprawić",
    watermark: "Znak wodny",
    watermarkHint: "Przerysuj to, co na ekranie, tak by znak wodny w papierze stał się czytelny; nic nie jest zapisywane",
    zoomInHint: "Powiększ (+)",
    zoomOutHint: "Pomniejsz (−)",
    fit: "Dopasuj",
    fitHint: "Całe zdjęcie na ekranie (0)",
    actualSizeHint: "Jeden piksel ekranu na piksel skanu; dalej obraz jest większy, ale nie ostrzejszy",
    ownImage: "Widać własny obraz zdjęcia",
    retainedScan: "Ten fragment w pełnej rozdzielczości z oryginalnego skanu",
    needScale: "Podaj rozdzielczość skanu; pomiar jest tylko tak dokładny jak ona.",
    dragRuler: "Przeciągnij po zdjęciu, aby zmierzyć.",
    dragSize: "Przeciągnij ramkę wokół znaczka, od rogu do rogu.",
    dragPerforation: "Przeciągnij od pierwszego otworu szeregu do ostatniego.",
    oneMark: "Jeden punkt postawiony; przeciągnij do drugiego.",
    howManyTeeth: "Ile ząbków jest między dwoma znacznikami?",
    notPerforation: "To nie jest ząbkowanie; sprawdź znaczniki i liczbę ząbków.",
    perf: "Ząbk.",
    scanPx: "{n} px skanu",
    boxPx: "{w} × {h} px skanu",
    mmTeeth: "{mm} mm, {n} ząbków",
    mmOverTeeth: "{mm} mm na {n} ząbków",
    teethAria: "Ząbki między znacznikami",
    teethBetween: "ząbków między znacznikami",
    counted: "policzone",
    countedHint:
      "Policzone na krawędzi między znacznikami. Sprawdź na zdjęciu: to odczyt, nie pewnik, a wpisanie liczby go zastępuje.",
    counting: "liczę…",
    tooShort: "za krótko, by policzyć; zaznacz dłuższy szereg albo wpisz liczbę",
    weak: "nie znaleziono tu ząbkowania; sprawdź znaczniki albo wpisz liczbę",
    noPicture: "nie udało się odczytać zdjęcia; wpisz liczbę",
    profileScale: "{name}, {dpi} dpi ({state})",
    calibrated: "skalibrowany",
    uncalibrated: "nieskalibrowany",
    typedScale: "{dpi} dpi (wpisane)",
    scaleHint: "Skala, w jakiej zeskanowano zdjęcie. Zmiana działa tylko teraz i niczego nie zapisuje.",
    scaleAria: "Skala skanu",
    anotherResolution: "Inna rozdzielczość…",
    dpiAria: "Rozdzielczość skanu w punktach na cal",
    clear: "Wyczyść",
    clearHint: "Usuń znaczniki (Esc)",
    channel: "Kanał",
    blue: "Niebieski",
    blueHint: "Zwykle najlepszy na kremowym i zażółconym papierze, czyli na większości znaczków; zacznij od niego",
    green: "Zielony",
    greenHint: "Warto spróbować, gdy niebieski nic nie pokazuje, albo na pożółkłym spodzie",
    red: "Czerwony",
    redHint: "Warto spróbować na niebieskim lub zielonym spodzie",
    grey: "Szary",
    greyHint: "Średnia z trzech kanałów, gdy żaden nie jest lepszy",
    strength: "Siła",
    strengthHint:
      "Jak mocno wzmacniany jest lokalny kontrast. Zbyt mocno, a ziarno papieru ułoży się w znak wodny, którego nie ma: jeśli znak pojawia się dopiero na końcu suwaka, to nie jest znak.",
    strengthAria: "Siła filtra znaku wodnego",
    processing: "przetwarzanie…",
    wmNoPicture: "nie udało się odczytać zdjęcia",
    wmCaveat: "Rysunek z przodu znaczka uwydatnia się razem ze znakiem wodnym; nic nie jest zapisywane",
    helpMeasure: "Przeciągnij, aby zaznaczyć · przytrzymaj [[spację]] lub środkowy przycisk, aby przesunąć · [[Esc]] czyści",
    helpMeasureZoom: " · powiększ do [[1:1]] lub bardziej, aby dokładnie stawiać znaczniki",
    helpLook: "Przeciągnij, aby przesunąć · kółko lub [[+]]/[[−]] powiększa · [[0]] dopasowuje",
    helpSides: " · powiększenie zostaje po zmianie strony",
    helpNoSize: " · nie zapisano oryginalnego rozmiaru tego zdjęcia, więc nie można go mierzyć",
  },
  es: {
    sideHint: "Mostrar el {side} de esta foto; se mantienen el zoom y la posición",
    ruler: "Regla",
    rulerHint: "Medir entre dos puntos de la imagen, en milímetros",
    size: "Tamaño",
    sizeHint: "Arrastre un recuadro alrededor del sello: su ancho y alto en milímetros",
    perforation: "Dentado",
    perforationHint:
      "Marque el primer y el último agujero de una fila; los dientes entre ellos se cuentan solos y puede corregir la cifra",
    watermark: "Filigrana",
    watermarkHint: "Redibuja lo que está en pantalla para que se lea una filigrana del papel; no se guarda nada",
    zoomInHint: "Ampliar (+)",
    zoomOutHint: "Reducir (−)",
    fit: "Ajustar",
    fitHint: "La foto entera en pantalla (0)",
    actualSizeHint: "Un píxel de pantalla por píxel del escaneo; más allá la imagen se agranda, no se hace más nítida",
    ownImage: "Se muestra la imagen de la foto",
    retainedScan: "Esta parte a resolución completa desde el escaneo original",
    needScale: "Indique la resolución del escaneo; una medida es tan buena como ella.",
    dragRuler: "Arrastre sobre la foto para medir.",
    dragSize: "Arrastre un recuadro alrededor del sello, de esquina a esquina.",
    dragPerforation: "Arrastre desde el primer agujero de una fila hasta el último.",
    oneMark: "Una marca puesta; arrastre hasta la segunda.",
    howManyTeeth: "¿Cuántos dientes hay entre las dos marcas?",
    notPerforation: "Eso no es un dentado; revise las marcas y el número de dientes.",
    perf: "Dentado",
    scanPx: "{n} px de escaneo",
    boxPx: "{w} × {h} px de escaneo",
    mmTeeth: "{mm} mm, {n} dientes",
    mmOverTeeth: "{mm} mm en {n} dientes",
    teethAria: "Dientes entre las marcas",
    teethBetween: "dientes entre las marcas",
    counted: "contado",
    countedHint:
      "Contado en el borde entre sus marcas. Compruébelo en la imagen: es una lectura, no un hecho, y escribir encima lo sustituye.",
    counting: "contando…",
    tooShort: "demasiado corto para contar; marque una fila más larga o escríbalo",
    weak: "no se encontró un dentado aquí; revise las marcas o escríbalo",
    noPicture: "no se pudo leer la imagen; escríbalo",
    profileScale: "{name}, {dpi} dpi ({state})",
    calibrated: "calibrado",
    uncalibrated: "sin calibrar",
    typedScale: "{dpi} dpi (indicado)",
    scaleHint: "La escala a la que se escaneó la imagen. Cambiarla solo vale ahora y no guarda nada.",
    scaleAria: "Escala del escaneo",
    anotherResolution: "Otra resolución…",
    dpiAria: "Resolución del escaneo en puntos por pulgada",
    clear: "Borrar",
    clearHint: "Quitar las marcas (Esc)",
    channel: "Canal",
    blue: "Azul",
    blueHint: "Suele ser el mejor en papel crema o tostado, que es la mayoría; empiece aquí",
    green: "Verde",
    greenHint: "Pruebe cuando el azul no muestra nada, o en un dorso amarillento",
    red: "Rojo",
    redHint: "Pruebe en un dorso azul o verde",
    grey: "Gris",
    greyHint: "Los tres canales promediados, cuando ninguno es mejor",
    strength: "Intensidad",
    strengthHint:
      "Cuánto se estira el contraste local. Demasiado, y el grano del papel forma una filigrana que no existe: si una marca solo aparece al final del control, no es una marca.",
    strengthAria: "Intensidad del filtro de filigrana",
    processing: "procesando…",
    wmNoPicture: "no se pudo leer la imagen",
    wmCaveat: "El dibujo del anverso se realza junto con la filigrana; no se guarda nada",
    helpMeasure: "Arrastre para marcar · mantenga [[espacio]] o el botón central para mover · [[Esc]] borra",
    helpMeasureZoom: " · amplíe a [[1:1]] o más para colocar las marcas con precisión",
    helpLook: "Arrastre para mover · la rueda o [[+]]/[[−]] amplían · [[0]] ajusta",
    helpSides: " · el zoom se mantiene al cambiar de cara",
    helpNoSize: " · no se registró el tamaño original de esta foto, así que no se puede medir",
  },
  de: {
    sideHint: "{side} dieses Fotos zeigen; Zoom und Position bleiben",
    ruler: "Lineal",
    rulerHint: "Zwischen zwei Punkten des Bildes messen, in Millimetern",
    size: "Größe",
    sizeHint: "Einen Rahmen um die Marke ziehen: Breite und Höhe in Millimetern",
    perforation: "Zähnung",
    perforationHint:
      "Erstes und letztes Loch einer Reihe markieren; die Zähne dazwischen werden gezählt, die Zahl lässt sich korrigieren",
    watermark: "Wasserzeichen",
    watermarkHint: "Zeichnet das Bild so neu, dass ein Wasserzeichen im Papier lesbar wird; nichts wird gespeichert",
    zoomInHint: "Vergrößern (+)",
    zoomOutHint: "Verkleinern (−)",
    fit: "Einpassen",
    fitHint: "Das ganze Foto auf dem Bildschirm (0)",
    actualSizeHint: "Ein Bildschirmpixel pro Scanpixel; darüber hinaus wird das Bild größer, nicht schärfer",
    ownImage: "Das Bild des Fotos wird gezeigt",
    retainedScan: "Dieser Ausschnitt in voller Auflösung aus dem Originalscan",
    needScale: "Geben Sie die Scanauflösung an; eine Messung ist nur so gut wie sie.",
    dragRuler: "Über das Foto ziehen, um zu messen.",
    dragSize: "Einen Rahmen um die Marke ziehen, von Ecke zu Ecke.",
    dragPerforation: "Vom ersten Loch einer Reihe bis zum letzten ziehen.",
    oneMark: "Eine Markierung gesetzt; zur zweiten ziehen.",
    howManyTeeth: "Wie viele Zähne liegen zwischen den beiden Markierungen?",
    notPerforation: "Das ist keine Zähnung; Markierungen und Zahnzahl prüfen.",
    perf: "Zähnung",
    scanPx: "{n} Scanpixel",
    boxPx: "{w} × {h} Scanpixel",
    mmTeeth: "{mm} mm, {n} Zähne",
    mmOverTeeth: "{mm} mm auf {n} Zähne",
    teethAria: "Zähne zwischen den Markierungen",
    teethBetween: "Zähne zwischen den Markierungen",
    counted: "gezählt",
    countedHint:
      "An der Kante zwischen Ihren Markierungen gezählt. Am Bild prüfen: ein Ablesewert, keine Tatsache; Überschreiben ersetzt ihn.",
    counting: "zähle…",
    tooShort: "zu kurz zum Zählen; eine längere Reihe markieren oder eintippen",
    weak: "hier keine Zähnung gefunden; Markierungen prüfen oder eintippen",
    noPicture: "das Bild konnte nicht gelesen werden; bitte eintippen",
    profileScale: "{name}, {dpi} dpi ({state})",
    calibrated: "kalibriert",
    uncalibrated: "nicht kalibriert",
    typedScale: "{dpi} dpi (angegeben)",
    scaleHint: "Der Maßstab, mit dem das Bild gescannt wurde. Eine Änderung gilt nur jetzt und speichert nichts.",
    scaleAria: "Scanmaßstab",
    anotherResolution: "Andere Auflösung…",
    dpiAria: "Scanauflösung in Punkten pro Zoll",
    clear: "Leeren",
    clearHint: "Markierungen entfernen (Esc)",
    channel: "Kanal",
    blue: "Blau",
    blueHint: "Meist am besten auf cremefarbenem und getöntem Papier, also den meisten Marken; hier beginnen",
    green: "Grün",
    greenHint: "Einen Versuch wert, wenn Blau nichts zeigt, oder auf vergilbter Rückseite",
    red: "Rot",
    redHint: "Einen Versuch wert auf blauer oder grüner Rückseite",
    grey: "Grau",
    greyHint: "Alle drei Kanäle gemittelt, wenn keiner besser ist",
    strength: "Stärke",
    strengthHint:
      "Wie stark der lokale Kontrast gedehnt wird. Zu stark, und die Papierstruktur bildet ein Wasserzeichen, das es nicht gibt: Erscheint ein Zeichen erst am Ende des Reglers, ist es keines.",
    strengthAria: "Stärke des Wasserzeichenfilters",
    processing: "wird verarbeitet…",
    wmNoPicture: "das Bild konnte nicht gelesen werden",
    wmCaveat: "Das Motiv der Vorderseite tritt mit dem Wasserzeichen hervor; nichts wird gespeichert",
    helpMeasure: "Ziehen zum Markieren · [[Leertaste]] oder mittlere Maustaste halten zum Verschieben · [[Esc]] leert",
    helpMeasureZoom: " · auf [[1:1]] oder näher zoomen, um genau zu markieren",
    helpLook: "Ziehen zum Verschieben · Mausrad oder [[+]]/[[−]] zoomt · [[0]] passt ein",
    helpSides: " · der Zoom bleibt beim Seitenwechsel",
    helpNoSize: " · die Originalgröße dieses Fotos wurde nicht erfasst, daher kann es nicht gemessen werden",
  },
  fr: {
    sideHint: "Afficher le {side} de cette photo ; le zoom et la position sont conservés",
    ruler: "Règle",
    rulerHint: "Mesurer entre deux points de l'image, en millimètres",
    size: "Format",
    sizeHint: "Tracez un cadre autour du timbre : sa largeur et sa hauteur en millimètres",
    perforation: "Dentelure",
    perforationHint:
      "Marquez le premier et le dernier trou d'une rangée ; les dents entre eux sont comptées, et vous pouvez corriger le nombre",
    watermark: "Filigrane",
    watermarkHint: "Redessine l'écran pour rendre lisible un filigrane du papier ; rien n'est enregistré",
    zoomInHint: "Agrandir (+)",
    zoomOutHint: "Réduire (−)",
    fit: "Ajuster",
    fitHint: "Toute la photo à l'écran (0)",
    actualSizeHint: "Un pixel d'écran par pixel du scan ; au-delà, l'image est agrandie, pas plus nette",
    ownImage: "L'image de la photo est affichée",
    retainedScan: "Cette partie en pleine résolution depuis le scan d'origine",
    needScale: "Indiquez la résolution du scan ; une mesure ne vaut que ce qu'elle vaut.",
    dragRuler: "Glissez sur la photo pour mesurer.",
    dragSize: "Tracez un cadre autour du timbre, d'un coin à l'autre.",
    dragPerforation: "Glissez du premier trou d'une rangée au dernier.",
    oneMark: "Un repère placé ; glissez jusqu'au second.",
    howManyTeeth: "Combien de dents entre les deux repères ?",
    notPerforation: "Ce n'est pas une dentelure ; vérifiez les repères et le nombre de dents.",
    perf: "Dent.",
    scanPx: "{n} px de scan",
    boxPx: "{w} × {h} px de scan",
    mmTeeth: "{mm} mm, {n} dents",
    mmOverTeeth: "{mm} mm pour {n} dents",
    teethAria: "Dents entre les repères",
    teethBetween: "dents entre les repères",
    counted: "compté",
    countedHint:
      "Compté sur le bord entre vos repères. Vérifiez sur l'image : c'est une lecture, pas un fait, et le saisir le remplace.",
    counting: "comptage…",
    tooShort: "trop court pour compter ; marquez une rangée plus longue ou saisissez-le",
    weak: "aucune dentelure trouvée ici ; vérifiez les repères ou saisissez-le",
    noPicture: "impossible de lire l'image ; saisissez-le",
    profileScale: "{name}, {dpi} dpi ({state})",
    calibrated: "calibré",
    uncalibrated: "non calibré",
    typedScale: "{dpi} dpi (indiqué)",
    scaleHint: "L'échelle à laquelle l'image a été scannée. La changer ne vaut que maintenant et n'enregistre rien.",
    scaleAria: "Échelle du scan",
    anotherResolution: "Autre résolution…",
    dpiAria: "Résolution du scan en points par pouce",
    clear: "Effacer",
    clearHint: "Retirer les repères (Échap)",
    channel: "Canal",
    blue: "Bleu",
    blueHint: "Souvent le meilleur sur papier crème ou teinté, soit la plupart des timbres ; commencez ici",
    green: "Vert",
    greenHint: "À essayer quand le bleu ne montre rien, ou sur un dos jauni",
    red: "Rouge",
    redHint: "À essayer sur un dos bleu ou vert",
    grey: "Gris",
    greyHint: "Moyenne des trois canaux, quand aucun n'est meilleur",
    strength: "Intensité",
    strengthHint:
      "À quel point le contraste local est étiré. Trop, et le grain du papier dessine un filigrane qui n'existe pas : si une marque n'apparaît qu'en haut du curseur, ce n'en est pas une.",
    strengthAria: "Intensité du filtre de filigrane",
    processing: "traitement…",
    wmNoPicture: "impossible de lire l'image",
    wmCaveat: "Le dessin du recto ressort avec le filigrane ; rien n'est enregistré",
    helpMeasure: "Glissez pour marquer · maintenez [[espace]] ou le bouton du milieu pour déplacer · [[Échap]] efface",
    helpMeasureZoom: " · zoomez à [[1:1]] ou plus pour placer les repères avec précision",
    helpLook: "Glissez pour déplacer · la molette ou [[+]]/[[−]] zooment · [[0]] ajuste",
    helpSides: " · le zoom est conservé quand vous changez de côté",
    helpNoSize: " · la taille d'origine de cette photo n'a pas été enregistrée, elle ne peut donc pas être mesurée",
  },
  it: {
    sideHint: "Mostra il {side} di questa foto; zoom e posizione restano",
    ruler: "Righello",
    rulerHint: "Misura tra due punti dell'immagine, in millimetri",
    size: "Formato",
    sizeHint: "Trascina un riquadro attorno al francobollo: larghezza e altezza in millimetri",
    perforation: "Dentellatura",
    perforationHint:
      "Segna il primo e l'ultimo foro di una fila; i denti in mezzo vengono contati e puoi correggere il numero",
    watermark: "Filigrana",
    watermarkHint: "Ridisegna lo schermo perché una filigrana nella carta diventi leggibile; nulla viene salvato",
    zoomInHint: "Ingrandisci (+)",
    zoomOutHint: "Riduci (−)",
    fit: "Adatta",
    fitHint: "Tutta la foto sullo schermo (0)",
    actualSizeHint: "Un pixel dello schermo per pixel della scansione; oltre, l'immagine si ingrandisce ma non diventa più nitida",
    ownImage: "Si vede l'immagine della foto",
    retainedScan: "Questa parte a piena risoluzione dalla scansione originale",
    needScale: "Indica la risoluzione della scansione; una misura vale quanto essa.",
    dragRuler: "Trascina sulla foto per misurare.",
    dragSize: "Trascina un riquadro attorno al francobollo, da angolo ad angolo.",
    dragPerforation: "Trascina dal primo foro di una fila all'ultimo.",
    oneMark: "Un segno posato; trascina fino al secondo.",
    howManyTeeth: "Quanti denti ci sono tra i due segni?",
    notPerforation: "Non è una dentellatura; controlla i segni e il numero dei denti.",
    perf: "Dent.",
    scanPx: "{n} px di scansione",
    boxPx: "{w} × {h} px di scansione",
    mmTeeth: "{mm} mm, {n} denti",
    mmOverTeeth: "{mm} mm su {n} denti",
    teethAria: "Denti tra i segni",
    teethBetween: "denti tra i segni",
    counted: "contati",
    countedHint:
      "Contati sul bordo tra i tuoi segni. Verificali sull'immagine: è una lettura, non un fatto, e scriverci sopra la sostituisce.",
    counting: "conteggio…",
    tooShort: "troppo corto da contare; segna una fila più lunga o scrivilo",
    weak: "nessuna dentellatura trovata qui; controlla i segni o scrivilo",
    noPicture: "impossibile leggere l'immagine; scrivilo",
    profileScale: "{name}, {dpi} dpi ({state})",
    calibrated: "calibrato",
    uncalibrated: "non calibrato",
    typedScale: "{dpi} dpi (indicato)",
    scaleHint: "La scala a cui è stata scansionata l'immagine. Cambiarla vale solo ora e non salva nulla.",
    scaleAria: "Scala della scansione",
    anotherResolution: "Altra risoluzione…",
    dpiAria: "Risoluzione della scansione in punti per pollice",
    clear: "Cancella",
    clearHint: "Togli i segni (Esc)",
    channel: "Canale",
    blue: "Blu",
    blueHint: "Di solito il migliore su carta crema o ingiallita, cioè la maggior parte; inizia da qui",
    green: "Verde",
    greenHint: "Da provare quando il blu non mostra nulla, o su un retro ingiallito",
    red: "Rosso",
    redHint: "Da provare su un retro blu o verde",
    grey: "Grigio",
    greyHint: "Media dei tre canali, quando nessuno è migliore",
    strength: "Intensità",
    strengthHint:
      "Quanto viene tirato il contrasto locale. Troppo, e la grana della carta forma una filigrana che non c'è: se un segno appare solo in cima al cursore, non è un segno.",
    strengthAria: "Intensità del filtro filigrana",
    processing: "elaborazione…",
    wmNoPicture: "impossibile leggere l'immagine",
    wmCaveat: "Il disegno del fronte emerge insieme alla filigrana; nulla viene salvato",
    helpMeasure: "Trascina per segnare · tieni premuto [[spazio]] o il tasto centrale per spostare · [[Esc]] cancella",
    helpMeasureZoom: " · ingrandisci a [[1:1]] o più per posare i segni con precisione",
    helpLook: "Trascina per spostare · rotella o [[+]]/[[−]] ingrandiscono · [[0]] adatta",
    helpSides: " · lo zoom resta quando cambi lato",
    helpNoSize: " · la dimensione originale di questa foto non è stata registrata, quindi non si può misurare",
  },
  nl: {
    sideHint: "De {side} van deze foto tonen; zoom en positie blijven",
    ruler: "Liniaal",
    rulerHint: "Meet tussen twee punten van de afbeelding, in millimeters",
    size: "Formaat",
    sizeHint: "Sleep een kader om de zegel: breedte en hoogte in millimeters",
    perforation: "Tanding",
    perforationHint:
      "Markeer het eerste en laatste gaatje van een rij; de tanden ertussen worden geteld en u kunt het aantal verbeteren",
    watermark: "Watermerk",
    watermarkHint: "Tekent het scherm opnieuw zodat een watermerk in het papier leesbaar wordt; er wordt niets opgeslagen",
    zoomInHint: "Inzoomen (+)",
    zoomOutHint: "Uitzoomen (−)",
    fit: "Passend",
    fitHint: "De hele foto in beeld (0)",
    actualSizeHint: "Eén schermpixel per scanpixel; verder wordt het beeld groter, niet scherper",
    ownImage: "De afbeelding van de foto wordt getoond",
    retainedScan: "Dit deel in volle resolutie uit de originele scan",
    needScale: "Geef de scanresolutie op; een meting is zo goed als die.",
    dragRuler: "Sleep over de foto om te meten.",
    dragSize: "Sleep een kader om de zegel, van hoek tot hoek.",
    dragPerforation: "Sleep van het eerste gaatje van een rij naar het laatste.",
    oneMark: "Eén markering geplaatst; sleep naar de tweede.",
    howManyTeeth: "Hoeveel tanden liggen er tussen de twee markeringen?",
    notPerforation: "Dat is geen tanding; controleer de markeringen en het aantal tanden.",
    perf: "Tanding",
    scanPx: "{n} scanpixels",
    boxPx: "{w} × {h} scanpixels",
    mmTeeth: "{mm} mm, {n} tanden",
    mmOverTeeth: "{mm} mm over {n} tanden",
    teethAria: "Tanden tussen de markeringen",
    teethBetween: "tanden tussen de markeringen",
    counted: "geteld",
    countedHint:
      "Geteld langs de rand tussen uw markeringen. Controleer het op de afbeelding: een aflezing, geen feit, en overtypen vervangt het.",
    counting: "tellen…",
    tooShort: "te kort om te tellen; markeer een langere rij of typ het in",
    weak: "hier geen tanding gevonden; controleer de markeringen of typ het in",
    noPicture: "de afbeelding kon niet worden gelezen; typ het in",
    profileScale: "{name}, {dpi} dpi ({state})",
    calibrated: "gekalibreerd",
    uncalibrated: "niet gekalibreerd",
    typedScale: "{dpi} dpi (opgegeven)",
    scaleHint: "De schaal waarop de afbeelding is gescand. Wijzigen geldt alleen nu en slaat niets op.",
    scaleAria: "Scanschaal",
    anotherResolution: "Andere resolutie…",
    dpiAria: "Scanresolutie in punten per inch",
    clear: "Wissen",
    clearHint: "Markeringen weghalen (Esc)",
    channel: "Kanaal",
    blue: "Blauw",
    blueHint: "Meestal het beste op crème en getint papier, dus de meeste zegels; begin hier",
    green: "Groen",
    greenHint: "Het proberen waard als blauw niets toont, of op een vergeelde achterkant",
    red: "Rood",
    redHint: "Het proberen waard op een blauwe of groene achterkant",
    grey: "Grijs",
    greyHint: "Gemiddelde van de drie kanalen, als geen enkel beter is",
    strength: "Sterkte",
    strengthHint:
      "Hoe sterk het lokale contrast wordt opgerekt. Te sterk, en de papierstructuur vormt een watermerk dat er niet is: verschijnt een teken pas bovenaan de schuif, dan is het er geen.",
    strengthAria: "Sterkte van het watermerkfilter",
    processing: "verwerken…",
    wmNoPicture: "de afbeelding kon niet worden gelezen",
    wmCaveat: "De voorkant komt samen met het watermerk naar voren; er wordt niets opgeslagen",
    helpMeasure: "Sleep om te markeren · houd [[spatie]] of de middelste knop ingedrukt om te verschuiven · [[Esc]] wist",
    helpMeasureZoom: " · zoom in tot [[1:1]] of verder om nauwkeurig te markeren",
    helpLook: "Sleep om te verschuiven · scrollwiel of [[+]]/[[−]] zoomt · [[0]] past in",
    helpSides: " · de zoom blijft bij het wisselen van kant",
    helpNoSize: " · het oorspronkelijke formaat van deze foto is niet vastgelegd, dus hij kan niet worden gemeten",
  },
  pt: {
    sideHint: "Mostrar o {side} desta foto; o zoom e a posição mantêm-se",
    ruler: "Régua",
    rulerHint: "Medir entre dois pontos da imagem, em milímetros",
    size: "Tamanho",
    sizeHint: "Arraste uma moldura à volta do selo: a largura e a altura em milímetros",
    perforation: "Denteado",
    perforationHint:
      "Marque o primeiro e o último furo de uma fila; os dentes entre eles são contados e pode corrigir o número",
    watermark: "Marca de água",
    watermarkHint: "Redesenha o ecrã para tornar legível uma marca de água no papel; nada é guardado",
    zoomInHint: "Ampliar (+)",
    zoomOutHint: "Reduzir (−)",
    fit: "Ajustar",
    fitHint: "A foto inteira no ecrã (0)",
    actualSizeHint: "Um píxel do ecrã por píxel da digitalização; além disso a imagem aumenta, não fica mais nítida",
    ownImage: "Mostra-se a imagem da foto",
    retainedScan: "Esta parte em resolução total a partir da digitalização original",
    needScale: "Indique a resolução da digitalização; uma medida vale o que ela vale.",
    dragRuler: "Arraste sobre a foto para medir.",
    dragSize: "Arraste uma moldura à volta do selo, de canto a canto.",
    dragPerforation: "Arraste do primeiro furo de uma fila até ao último.",
    oneMark: "Uma marca colocada; arraste até à segunda.",
    howManyTeeth: "Quantos dentes há entre as duas marcas?",
    notPerforation: "Isso não é um denteado; verifique as marcas e o número de dentes.",
    perf: "Denteado",
    scanPx: "{n} px de digitalização",
    boxPx: "{w} × {h} px de digitalização",
    mmTeeth: "{mm} mm, {n} dentes",
    mmOverTeeth: "{mm} mm em {n} dentes",
    teethAria: "Dentes entre as marcas",
    teethBetween: "dentes entre as marcas",
    counted: "contado",
    countedHint:
      "Contado na margem entre as suas marcas. Confirme na imagem: é uma leitura, não um facto, e escrever por cima substitui-a.",
    counting: "a contar…",
    tooShort: "curto demais para contar; marque uma fila mais longa ou escreva-o",
    weak: "não se encontrou denteado aqui; verifique as marcas ou escreva-o",
    noPicture: "não foi possível ler a imagem; escreva-o",
    profileScale: "{name}, {dpi} dpi ({state})",
    calibrated: "calibrado",
    uncalibrated: "não calibrado",
    typedScale: "{dpi} dpi (indicado)",
    scaleHint: "A escala a que a imagem foi digitalizada. Mudá-la só vale agora e não guarda nada.",
    scaleAria: "Escala da digitalização",
    anotherResolution: "Outra resolução…",
    dpiAria: "Resolução da digitalização em pontos por polegada",
    clear: "Limpar",
    clearHint: "Tirar as marcas (Esc)",
    channel: "Canal",
    blue: "Azul",
    blueHint: "Normalmente o melhor em papel creme ou tonalizado, a maioria dos selos; comece aqui",
    green: "Verde",
    greenHint: "Vale a pena tentar quando o azul não mostra nada, ou num verso amarelado",
    red: "Vermelho",
    redHint: "Vale a pena tentar num verso azul ou verde",
    grey: "Cinzento",
    greyHint: "Média dos três canais, quando nenhum é melhor",
    strength: "Intensidade",
    strengthHint:
      "Quanto se estica o contraste local. Demasiado, e o grão do papel forma uma marca de água que não existe: se uma marca só aparece no topo do controlo, não é uma marca.",
    strengthAria: "Intensidade do filtro de marca de água",
    processing: "a processar…",
    wmNoPicture: "não foi possível ler a imagem",
    wmCaveat: "O desenho da frente sobressai com a marca de água; nada é guardado",
    helpMeasure: "Arraste para marcar · mantenha [[espaço]] ou o botão do meio para mover · [[Esc]] limpa",
    helpMeasureZoom: " · amplie para [[1:1]] ou mais para colocar as marcas com precisão",
    helpLook: "Arraste para mover · a roda ou [[+]]/[[−]] ampliam · [[0]] ajusta",
    helpSides: " · o zoom mantém-se ao mudar de lado",
    helpNoSize: " · o tamanho original desta foto não foi registado, por isso não pode ser medida",
  },
  cs: {
    sideHint: "Zobrazit {side} této fotografie; přiblížení a poloha zůstávají",
    ruler: "Pravítko",
    rulerHint: "Změřit vzdálenost mezi dvěma body obrázku, v milimetrech",
    size: "Rozměr",
    sizeHint: "Táhněte rámeček kolem známky: její šířka a výška v milimetrech",
    perforation: "Zoubkování",
    perforationHint:
      "Označte první a poslední otvor řady; zoubky mezi nimi se spočítají a počet můžete opravit",
    watermark: "Průsvitka",
    watermarkHint: "Překreslí obrazovku tak, aby průsvitka v papíru byla čitelná; nic se neukládá",
    zoomInHint: "Přiblížit (+)",
    zoomOutHint: "Oddálit (−)",
    fit: "Přizpůsobit",
    fitHint: "Celá fotografie na obrazovce (0)",
    actualSizeHint: "Jeden pixel obrazovky na pixel skenu; dál se obraz zvětšuje, ale není ostřejší",
    ownImage: "Zobrazuje se obrázek fotografie",
    retainedScan: "Tato část v plném rozlišení z původního skenu",
    needScale: "Zadejte rozlišení skenu; měření je jen tak dobré jako ono.",
    dragRuler: "Táhněte přes fotografii a změřte ji.",
    dragSize: "Táhněte rámeček kolem známky, z rohu do rohu.",
    dragPerforation: "Táhněte od prvního otvoru řady k poslednímu.",
    oneMark: "Jedna značka umístěna; táhněte k druhé.",
    howManyTeeth: "Kolik zoubků leží mezi dvěma značkami?",
    notPerforation: "To není zoubkování; zkontrolujte značky a počet zoubků.",
    perf: "Zoubk.",
    scanPx: "{n} px skenu",
    boxPx: "{w} × {h} px skenu",
    mmTeeth: "{mm} mm, {n} zoubků",
    mmOverTeeth: "{mm} mm na {n} zoubků",
    teethAria: "Zoubky mezi značkami",
    teethBetween: "zoubků mezi značkami",
    counted: "spočteno",
    countedHint:
      "Spočteno na okraji mezi vašimi značkami. Ověřte na obrázku: je to odečet, ne fakt, a přepsáním ho nahradíte.",
    counting: "počítám…",
    tooShort: "příliš krátké k počítání; označte delší řadu nebo počet zadejte",
    weak: "zoubkování tu nenalezeno; zkontrolujte značky nebo počet zadejte",
    noPicture: "obrázek nelze přečíst; počet zadejte",
    profileScale: "{name}, {dpi} dpi ({state})",
    calibrated: "kalibrováno",
    uncalibrated: "nekalibrováno",
    typedScale: "{dpi} dpi (zadáno)",
    scaleHint: "Měřítko, ve kterém byl obrázek naskenován. Změna platí jen teď a nic neukládá.",
    scaleAria: "Měřítko skenu",
    anotherResolution: "Jiné rozlišení…",
    dpiAria: "Rozlišení skenu v bodech na palec",
    clear: "Zrušit",
    clearHint: "Odstranit značky (Esc)",
    channel: "Kanál",
    blue: "Modrý",
    blueHint: "Obvykle nejlepší na krémovém a tónovaném papíru, tedy u většiny známek; začněte zde",
    green: "Zelený",
    greenHint: "Stojí za pokus, když modrý nic neukáže, nebo na zažloutlém rubu",
    red: "Červený",
    redHint: "Stojí za pokus na modrém nebo zeleném rubu",
    grey: "Šedý",
    greyHint: "Průměr všech tří kanálů, když žádný není lepší",
    strength: "Síla",
    strengthHint:
      "Jak silně se natahuje místní kontrast. Příliš, a zrno papíru vytvoří průsvitku, která tam není: objeví-li se značka až na konci posuvníku, není to značka.",
    strengthAria: "Síla filtru průsvitky",
    processing: "zpracovávám…",
    wmNoPicture: "obrázek nelze přečíst",
    wmCaveat: "Kresba z líce vystoupí spolu s průsvitkou; nic se neukládá",
    helpMeasure: "Tažením označíte · podržte [[mezerník]] nebo prostřední tlačítko pro posun · [[Esc]] maže",
    helpMeasureZoom: " · přibližte na [[1:1]] nebo víc, abyste značky umístili přesně",
    helpLook: "Tažením posunete · kolečko nebo [[+]]/[[−]] přibližuje · [[0]] přizpůsobí",
    helpSides: " · přiblížení zůstává při změně strany",
    helpNoSize: " · původní rozměr této fotografie nebyl zaznamenán, proto ji nelze měřit",
  },
};

/** The viewer's words for a buyer page in `language`; English for any language without its own. */
export function viewerWords(language: string): ViewerWords {
  const code = normalizeLanguage(language);
  return (code && TRANSLATED[code]) || englishViewerWords("photo");
}

/** The languages with words of their own, for the test. */
export const VIEWER_WORD_LANGUAGES = Object.keys(TRANSLATED);

/** A template with its placeholders filled: `fill("{n} px", { n: 3 })`. */
export function fillWords(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? String(values[key]) : whole
  );
}

/** A help line split into text and keys: `[[Esc]] clears` → text, key, text. */
export function splitKeys(text: string): { text: string; key: boolean }[] {
  return text
    .split(/(\[\[[^\]]+\]\])/)
    .filter((part) => part !== "")
    .map((part) =>
      part.startsWith("[[") ? { text: part.slice(2, -2), key: true } : { text: part, key: false }
    );
}
