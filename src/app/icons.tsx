/**
 * The app's **one** icon vocabulary (#459; ADR-0030).
 *
 * Every icon on screen comes from here, named for **what it means** rather than for the picture it
 * happens to be — `"edit"`, not `"pencil"`. That is what makes a change of picture a one-line edit
 * in this file instead of a sweep over two hundred call sites, and it is why a surface cannot
 * quietly invent a second glyph for an act the app already has one for: an unknown name does not
 * type-check.
 *
 * The drawings are lucide's. Nothing else in the app imports `lucide-react` — a screen that reached
 * past this module could pick any size, weight and picture it liked, which is the state #459 was
 * filed about.
 *
 * Conventions, all applied here rather than at the call site:
 *
 * - **Size** is one of five steps, never a free number. `md` (16px) is the default and is what a
 *   button, a nav entry or a card header uses; `sm` (14px) is for a menu entry, a chip or a dense
 *   inline marker, `xs` (12px) for a caret inside a small control, `lg` (18px) where an icon leads
 *   a heading, `xl` (24px) for an empty state.
 * - **Stroke** is `1.75` everywhere. Lucide's own default of `2` reads heavy beside this app's
 *   text, and a per-icon weight is exactly the inconsistency being removed.
 * - **Colour** is inherited (`currentColor`): an icon takes the colour of the control it sits in,
 *   so the danger/muted/accent decisions stay with the surface that already makes them. Pass
 *   `color` only where the icon carries a meaning its container does not — a warning marker beside
 *   plain text.
 * - **Alignment** is decided here too, and only once: every icon is an `inline-block` nudged onto
 *   the text's optical centre, so the same element drops into a sentence, a chip and a flex row
 *   without the call site knowing which it is. (A flex row ignores the nudge, which is why one
 *   rule can serve both.)
 * - Icons are **decorative by default** (`aria-hidden`): the control around them carries the label.
 *   An icon that is the control's *only* content needs an `aria-label` on the control itself.
 */
import {
  Album,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowLeftToLine,
  ArrowUp,
  ArrowUpDown,
  Archive,
  Bookmark,
  ArrowUpRight,
  ArrowUpToLine,
  Ban,
  BookOpen,
  Banknote,
  Bell,
  Boxes,
  Calendar,
  Camera,
  ChartPie,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleSlash,
  ClipboardList,
  Coins,
  Columns2,
  Copy,
  CopyPlus,
  CornerDownRight,
  CornerRightUp,
  Dices,
  Diamond,
  Download,
  Ellipsis,
  EllipsisVertical,
  ExternalLink,
  Flag,
  Eye,
  EyeOff,
  Gavel,
  Globe,
  GripVertical,
  Group,
  HandCoins,
  Handshake,
  Hash,
  History,
  House,
  LayoutDashboard,
  LayoutGrid,
  Image,
  ImageOff,
  Images,
  Info,
  Layers,
  Lightbulb,
  Link2,
  Medal,
  Share2,
  Unlink2,
  List,
  ListChecks,
  ListTree,
  Lock,
  Mail,
  LockOpen,
  Pin,
  PinOff,
  Pipette,
  LogOut,
  Map,
  MapPin,
  Maximize,
  Maximize2,
  Menu,
  Merge,
  Replace,
  MessageSquare,
  MessageSquareReply,
  MessagesSquare,
  Minus,
  Package,
  Paperclip,
  FileText,
  Pause,
  Percent,
  Pencil,
  PencilRuler,
  Play,
  Plus,
  Printer,
  Receipt,
  Rows2,
  Rows3,
  RotateCcw,
  RotateCw,
  Ruler,
  RulerDimensionLine,
  Scale,
  ScanLine,
  Search,
  SearchCheck,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Monitor,
  Moon,
  Sun,
  SunMoon,
  SquareDashedMousePointer,
  Highlighter,
  SquarePlus,
  SquareSplitHorizontal,
  Sparkles,
  Stamp,
  Star,
  StickyNote,
  Store,
  Tag,
  Target,
  Tags,
  Trash2,
  Timer,
  TriangleAlert,
  Truck,
  Type,
  Undo2,
  Upload,
  FileUp,
  UserRound,
  Users,
  Workflow,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Library,
  Vault,
  Inbox,
  HeartHandshake,
} from "lucide-react";

/**
 * The vocabulary. Keys are the app's own words for a meaning; values are the drawing.
 *
 * Where two meanings deliberately share a drawing they still get **two names** — `close` and
 * `clear` are both an ✕ and are not the same act, and `auctions` / `bidding` are one subject seen
 * from a nav entry and from a row action. Naming them apart is what lets one of them change later.
 */
const GLYPHS = {
  // Navigation — the sidebar's subjects.
  /** The operational Dashboard (#1808) — the work waiting, in panels. Not `overview`'s house: that
   *  one is the collection as a whole, this one is what to do next. */
  dashboard: LayoutDashboard,
  overview: House,
  issues: Rows3,
  stamps: Stamp,
  /** Checklists that span issues (#1416) — a set collected across publications, on a screen of its
   *  own. A clipboard with a list, deliberately not `selectionActions`' ticked list: that one acts
   *  on the rows ticked on screen, and this is a subject in the sidebar. */
  checklists: ClipboardList,
  /** How complete a chosen part of the catalogue is (#2266) — a pie, the share held of a whole.
   *  Not `checklists`' clipboard: that screen edits sets, this one measures them. */
  completeness: ChartPie,
  /** What is collected and to what standard (#3125) — a target, the thing aimed at. */
  goals: Target,
  inventory: Layers,
  /** The collection's own division of the philatelic world (#775) — countries and the territories
   *  under them, the tree an issue is filed into. A folded map, deliberately not the `locations`
   *  pin: an area is a region of the *catalogue*, not a shelf the paper sits on. */
  areas: Map,
  locations: MapPin,
  /** Printed album pages (#767) — the binder a collection is mounted in, not a book to read. The
   *  drawing is a sheet with a card on it, which is what an album page is. */
  albums: Album,
  offers: Tag,
  /** The collector's own labels (#152) — the plural drawing, deliberately, because `offers`
   *  already holds the single tag: an offer is a price ticket on a thing, a tag is one of several
   *  words the collector hangs on it. Two meanings never share a name here even when they share a
   *  family of drawings. */
  tags: Tags,
  sales: Banknote,
  purchases: ShoppingBag,
  auctions: Gavel,
  /** An exchange with another collector (#646). A handshake, not the `move` arrows: those name a
   *  thing being relocated, while a trade is an agreement between two people. */
  trades: Handshake,
  contacts: Users,
  settings: Settings,
  /** The signed-in person's own account, at the external provider that keeps it (#3479). One person,
   *  where `contacts` are several. */
  account: UserRound,
  signOut: LogOut,
  collections: Boxes,
  /** The sidebar's sections as one icon each, on the folded rail (#2505). Each is told apart from
   *  every entry inside it, since the section's flyout lists those entries with their own icons:
   *  the catalogue is the reference library, the collection the vault it is kept in, Intake what
   *  arrives, Partners the people dealt with both ways (`trades` keeps the bare handshake). Selling
   *  shares `sell`'s coins on purpose — the section is that act. */
  sectionCatalog: Library,
  sectionCollection: Vault,
  sectionSelling: HandCoins,
  sectionIntake: Inbox,
  sectionPartners: HeartHandshake,
  /** The phone screens (#2002, ADR-0072) — the full app's way to the phone start screen. */
  phone: Smartphone,
  /** The full app, seen from a phone screen (#2002) — the way back to the desk's screens. */
  desk: Monitor,
  /** The sidebar's theme switch (#2778), one icon per mode it is in: always light, always dark,
   *  and following the system (`Auto`), which is both. */
  themeLight: Sun,
  themeDark: Moon,
  themeAuto: SunMoon,
  /** Taking a picture with the phone's camera (#2011). Not `snapshot`, which keeps the view on
   * screen as a photo. */
  camera: Camera,
  /** *Worth buying?* (#3816): a lot looked over stamp by stamp. */
  lotCheck: SearchCheck,
  /** A purchase's photos (#2011) — pictures of what was bought, as a whole. */
  purchasePhotos: Images,
  /** Picking pictures already on the phone (#2285) — the gallery, beside `camera`'s new one. */
  gallery: Images,
  /** Shows a picture of the thing beside it: Colnect's, on a *Colnect* button (#3818). */
  picture: Image,
  /** A one-off collage of ticked copies (#2052): stamps laid out on one picture for a buyer. */
  collage: LayoutGrid,
  notifications: Bell,

  // The everyday verbs.
  add: Plus,
  remove: Minus,
  edit: Pencil,
  delete: Trash2,
  /** Dismisses a surface — a dialog, a popup, a card. */
  close: X,
  /** Empties the field it sits in (#446's auxiliary control). */
  clear: X,
  /** Confirms, or marks a state reached. */
  check: Check,
  /** Rejects, beside a `check` that accepts. */
  reject: X,
  /** Calls off something agreed and keeps the record of it — cancel a sale the buyer never paid. */
  cancel: Ban,
  /** Re-derives something the app generated — a text, a category, a bid. */
  refresh: RotateCw,
  /** Puts a state back the way it was: reopen a lot, bring a disposed copy back. */
  restore: RotateCcw,
  /** Puts something out of use without deleting it — a Facebook group no longer posted in (#1543).
   *  Brought back with `restore`. */
  archive: Archive,
  /** A picture turned a quarter to the left / right, to stand it the right way up (#1006). The same
   *  two glyphs as `restore` and `refresh`, because a turn *is* the arrow going round — and never on
   *  the same surface as either of them. */
  turnLeft: RotateCcw,
  turnRight: RotateCw,
  /** Steps a lifecycle *backwards* — an offer back to preparing. */
  revert: Undo2,
  /** Goes to this thing's own screen, inside the app. */
  open: ArrowUpRight,
  /** Leaves the app — a listing on its marketplace, a transaction on its platform. */
  externalLink: ExternalLink,
  /** Hands something to someone outside the app — the read-only link a trade partner opens (#640).
   *  Told apart from `link`, which ties two of our own records together, and from `externalLink`,
   *  which goes somewhere already published: this one is about giving a stranger a way in. */
  share: Share2,
  /** Ties two records together here. */
  link: Link2,
  /** Unties two records tied together here — a tile's back taken off it (#648). */
  unlink: Unlink2,
  copy: Copy,
  /** Makes a second one — the same offer on another platform. */
  duplicate: CopyPlus,
  /** Adds copies of a stamp already on the row. Deliberately not `add`: promoted onto a row it
   * sits beside *Add stamp*, and two identical plus signs name neither (#125). */
  addCopies: CopyPlus,
  print: Printer,
  /** Saves one file to the collector's disk — a single photo beside the ZIP that takes them all (#1865). */
  download: Download,
  move: ArrowLeftRight,
  /** What has happened to a thing over time — a location's moves in and out (#2277). */
  history: History,
  /** A new copy taking an old one's place in the collection — the replacement pairs (#1936). */
  replace: Replace,
  merge: Merge,
  /** Re-derives a declared range from what is inside it. */
  range: Ruler,
  /** Puts a saved width and height onto stamps (#806; ADR-0048). Not `range` or `measure`, which
   *  share the plain ruler: this names a figure already known, not one being taken. */
  sizePreset: RulerDimensionLine,
  /** Enters a stamp's whole variant tree as indented text (#1447) — a tree of lines, which is what
   *  is typed. */
  variantTree: ListTree,
  /** Hand-sorted order, and the way back to the derived one. */
  reorder: ArrowUpDown,
  /** Copies a figure into the field above it. */
  copyUpwards: CornerRightUp,
  /** Takes the value from the level above instead of stating one. */
  inherit: CornerDownRight,

  // Controls that are the same everywhere.
  /** The single `⋮` row-action trigger. */
  rowActions: EllipsisVertical,
  /** The menu of what the **selection** can do, opened from a ticked row's gutter (#991). Never the
   *  `⋮`: that one acts on its own row, and this one acts on every ticked row at once. */
  selectionActions: ListChecks,
  /** A horizontal `⋯`, for a control that opens more of the same. */
  more: Ellipsis,
  /** A read-only list opened over the current screen. */
  list: List,
  /** Reads a file the collector picked into the app — a marketplace's own export (#611, #645).
   *  Told apart from `activate`, whose arrow goes the other way: that one puts *our* record onto
   *  somebody else's site. */
  import: FileUp,
  /** Goes looking for something, where `externalLink` goes to a page already known (#441). */
  search: Search,
  /** A grouping mode on a list. */
  group: Group,
  /** What is inside something — a lot's composition. */
  contents: Menu,
  expand: ChevronRight,
  collapse: ChevronDown,
  /** The caret on a control that opens a menu. */
  caret: ChevronDown,
  next: ChevronRight,
  previous: ChevronLeft,
  /** Folds a side panel away; `expand` brings it back. */
  hidePanel: ChevronLeft,
  /** Folds the sidebar down to its icon rail (#2505), and `unfoldSidebar` opens it again. The
   *  sidebar's own drawing rather than `hidePanel`'s chevron: the chevron folds a panel inside a
   *  screen, and this changes the frame every screen sits in. */
  foldSidebar: PanelLeftClose,
  unfoldSidebar: PanelLeftOpen,
  /** Drag handle on a reorderable row. */
  dragGrip: GripVertical,
  /** Moves something up a hand-sorted order, or into the leading slot. */
  promote: ArrowUp,
  /** One place up or down an order stepped through with buttons — a tier of a condition priority
   *  preset, its *good enough* line (#3125). `promote` is the jump to the lead; these are one step. */
  stepUp: ArrowUp,
  stepDown: ArrowDown,

  // Markers — an icon that says something about the thing beside it.
  warning: TriangleAlert,
  suggestion: Lightbulb,
  /** A suggestion made by the AI model (#3180, #3181): its rows on a tile's shortlist, the
   *  AI suggestions settings page. Never on anything the collector wrote themselves. */
  aiSuggestion: Sparkles,
  /** First place among the other sellers on a marketplace (#3099): a live offer's price review line. */
  firstPlace: Medal,
  /** A price set by a pricing strategy (#3099), against `edit`'s price typed by hand. */
  pricingStrategy: Workflow,
  /** The ⓘ beside a page title (#1469): what the page is for, a hover away rather than a paragraph
   *  under the title. */
  info: Info,
  date: Calendar,
  /** Time running out on something: the buyer link's countdown to closing (#2886). */
  deadline: Timer,
  notes: StickyNote,
  /** What the partner said back through the shared link (#641). Told apart from `notes`, which is
   *  the collector's own writing about their own record: this is somebody else talking. */
  feedback: MessageSquare,
  /** *My feedback*: the reports one has sent, and what was answered (#3640). */
  myFeedback: MessageSquareReply,
  /** What was said with a buyer — the conversation log's button and panel (#2153). Two speech
   *  bubbles against `feedback`'s one: a back-and-forth, not one reply. */
  conversation: MessagesSquare,
  location: MapPin,
  shipping: Truck,
  parcel: Package,
  receipt: Receipt,
  /** A file kept with a record — a conversation entry's attachments (#2150). */
  attachment: Paperclip,
  /** A document that is not a picture, drawn where a thumbnail would be: a PDF attachment (#2150). */
  document: FileText,
  /** Money changing hands: sell an offer, a copy already sold. */
  sell: HandCoins,
  /** The marketplaces this collection lists on, as a subject (#762) — the sidebar group over the
   *  per-platform screens. Told apart from `sell`, which is the act, and from `externalLink`,
   *  which is one listing's own page. */
  marketplaces: Store,
  /** Bidding is running on this. */
  bidding: Gavel,
  /** What a lot came to: closed at a price, or cancelled. */
  settle: Flag,
  /** Called off — the lot never ran (#354). Same drawing as `disposed`, a different fact. */
  cancelled: CircleSlash,
  /** The auction sale (parcel) a record belongs to. */
  auctionSale: Scale,
  /** The default of a set — a main photo, the profile every listing uses. */
  primary: Star,
  visible: Eye,
  hidden: EyeOff,
  /** Stands in for a photo that was never taken, in an empty thumbnail slot. */
  noPhoto: ImageOff,
  /** Left the collection other than by being sold (#394). */
  disposed: CircleSlash,
  /** Deliberately not offered here (#506). */
  excluded: Ban,
  locked: Lock,
  unlocked: LockOpen,
  /** Kept where it is through whatever gets recomputed around it — a copy the bulk-lot builder
   *  must keep in the lot across a re-roll (#760). Its own word rather than `locked`, which is
   *  about a value that may not be changed at all: a pin is a choice, and `unpin` takes it back. */
  pin: Pin,
  unpin: PinOff,
  /** A list's saved views (#2487) — the filters, sort and grouping kept under a name. */
  presets: Bookmark,
  /** Per-language texts (#293–#296). */
  translations: Globe,
  /** Catalogue values recorded for a stamp. */
  prices: Coins,
  /** Catalogue numbers entered for a whole issue at once (#1346). */
  catalogNumbers: Hash,
  /** The per-format multipliers a value is scaled by (ADR-0020). */
  factors: Percent,
  /** Picks a different example at random. */
  random: Dices,
  /** A stamp's own subject, where a *stamp* is one thing among others. */
  stamp: Stamp,
  /** A cover or a fragment — a piece of paper carrying stamps (#2401). */
  piece: Mail,
  /** A variant to be identified (#338–#342). */
  variant: Diamond,

  // Offer lifecycle and the marketplaces.
  /** Puts a prepared offer live. */
  activate: Upload,
  pause: Pause,
  resume: Play,
  withdraw: ArrowLeftToLine,
  /** Posts to the marketplace itself. */
  publish: ShoppingCart,
  /** The Assistant extension does this part (#253). */
  assistant: Zap,
  /** Puts the copies into an offer that already exists. */
  addToOffer: Tag,
  /** Starts a new offer from them. */
  newOffer: SquarePlus,
  // Scan sheet ingest (#566). `merge` above is the other half of the pair — merging two boxes that
  // halved one stamp is the same act as merging anything else, so it does not get a second name.
  /** A retained card scan, and the act of adding one. */
  scan: ScanLine,
  /** Point at a stamp and the box works out its own edges (#1196) — the pointer inside the dashed
   * box is the whole act: the click is what the collector knows, the rectangle is what the app
   * measures. */
  pick: SquareDashedMousePointer,
  /** Mark a tile's condition and certificate before it is identified (#1550) — read off the piece
   * in hand and noted on its picture, as a highlighter notes a line. */
  mark: Highlighter,
  /** Cut one box into a left and a right — two touching stamps taken for one, side by side. */
  splitColumns: Columns2,
  /** …and into a top and a bottom. */
  splitRows: Rows2,
  // Looking closer at a scan (#579). Deliberately not `add` / `remove`: those change how many of
  // something there are, while these change nothing at all — the whole point of a view transform.
  zoomIn: ZoomIn,
  zoomOut: ZoomOut,
  /** Back to the whole thing on screen at once. */
  zoomFit: Maximize,
  /** The picture, with everything on it, taken into the large Measure and mark window (#1442). Not
   * `zoomFit`, which changes the zoom inside the same panel: this changes the panel. */
  enlarge: Maximize2,
  /** Measuring on a scan (#598) — the ruler. The perforation gauge beside it deliberately has no
   * glyph: there is no picture of a gauge that reads faster than the word, and `1:1` above is the
   * same judgement. `range` shares this glyph and means something else entirely (a declared range
   * re-derived) — the map is meanings to pictures, not the other way round. */
  measure: Ruler,
  /** Lays the stamp in hand beside a reference and over it (#1004/#1005). Not `splitColumns`, which
   * cuts a box in two: this puts two pictures together. */
  compare: SquareSplitHorizontal,
  // Marking up a detail and keeping it (#674). Two marks that say nothing numeric — the ruler above
  // is the one that measures — and the act of keeping what is on screen as a photo.
  /** A ring drawn around a detail. */
  annotateRing: Circle,
  /** A straight line drawn for reference. */
  annotateLine: Minus,
  /** A line with graduations and its length, kept on the picture (#1300). Not `measure`, which takes
   * a reading and leaves nothing behind. */
  annotateRuler: PencilRuler,
  /** A note placed on the picture (#1300). */
  annotateText: Type,
  /** The view on screen, marks and all, kept as a new photo. */
  snapshot: Camera,
  /** Takes a colour from the photo itself (#2493) — the cover editor's eyedropper. */
  eyedropper: Pipette,

  /** Fills a bid box with a figure the row already knows — a ceiling, upwards. */
  bidCeiling: ArrowUpToLine,
  /** …and a catalogue value, downwards. */
  bidCatalog: ArrowDownToLine,

  /** An auction lot that is **not stamps** — a catalogue, literature, an accessory (#1624). */
  notStamps: BookOpen,
} satisfies Record<string, LucideIcon>;

/** Every meaning the app has an icon for. An unknown name is a type error, deliberately. */
export type IconName = keyof typeof GLYPHS;

/** The five steps. A size outside this scale is what made icons look hand-placed (#459). */
export const ICON_SIZE = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 18,
  xl: 24,
} as const;

export type IconSize = keyof typeof ICON_SIZE;

/** One weight for every icon, everywhere. */
export const ICON_STROKE = 1.75;

export function Icon({
  name,
  size = "md",
  color,
  title,
  style,
}: {
  name: IconName;
  size?: IconSize;
  /** Only where the icon means something its container's colour does not. */
  color?: string;
  /** Makes the icon meaningful to assistive tech, for the rare marker that is not decorative. */
  title?: string;
  /** Layout only — margins and alignment. Sizing and colour belong to the props above. */
  style?: React.CSSProperties;
}) {
  const Glyph = GLYPHS[name];
  return (
    <Glyph
      size={ICON_SIZE[size]}
      strokeWidth={ICON_STROKE}
      color={color}
      aria-hidden={title ? undefined : true}
      aria-label={title}
      role={title ? "img" : undefined}
      // Never squeezed by the flex row it often sits in, and never a source of extra line height.
      style={{ flexShrink: 0, display: "inline-block", verticalAlign: "-0.15em", ...style }}
    />
  );
}
