import { SHARE_STYLESHEET } from "@/app/t/[token]/share-styles";

// The buyer's page (#699) is drawn in the **same** sheet the partner's page is (#640/#666), plus the
// handful of rules its own shape needs.
//
// Reused rather than restated because the two pages are the same kind of thing: a document with no
// app around it, reached by a secret link, read by somebody with no account. Everything the choice
// itself is made of — the option cards, the thumbnails, the saving state — is literally the same
// control (`SharePhotos`, the `ts-choice-*` rules), and a second copy of those rules would drift
// against the first the day either page is touched.
//
// What is added here is the one thing a trade has no equivalent of: the order's own lines, each
// standing on its own rather than in a two-column list of a hundred.

export const SALE_SHARE_STYLESHEET = `${SHARE_STYLESHEET}
/* One line of the order: what was bought, and the copies it could be. A card rather than a row —
   there are one or two of these, not five hundred, and each is a question waiting for an answer. */
.ss-line {
  border: 1px solid var(--color-border);
  border-radius: 0.75rem;
  padding: 1rem 1.25rem 1.25rem;
  margin-top: 1.25rem;
  background: var(--color-bg-elevated);
}
.ss-line-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem 0.75rem;
}
/* One catalogue number, two parts (#2897): the catalogue on a tinted cell, the number beside it. The
   main number is larger and in the accent; the others, on their own line, smaller and muted. */
.ss-cn {
  display: inline-flex;
  align-items: stretch;
  border: 1px solid var(--color-border);
  border-radius: 0.375rem;
  overflow: hidden;
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 0.75rem;
  white-space: nowrap;
}
.ss-cn-cat {
  padding: 0.0625rem 0.4rem;
  font-weight: 700;
  color: var(--color-text-muted);
  background: var(--color-bg-page);
  border-right: 1px solid var(--color-border);
}
.ss-cn-no { padding: 0.0625rem 0.45rem; font-weight: 600; color: var(--color-text-secondary); }
.ss-cn[data-main="true"] {
  font-size: 0.9375rem;
  border: 1.5px solid var(--color-action-primary);
}
.ss-cn[data-main="true"] .ss-cn-cat {
  color: var(--color-bg-page);
  background: var(--color-action-primary);
  border-right: 0;
}
.ss-cn[data-main="true"] .ss-cn-no { font-weight: 700; color: var(--color-text-primary); }
.ss-cn-others {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.375rem;
  margin-top: 0.4rem;
}
.ss-cn-also {
  font-size: 0.6875rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--color-text-muted);
}
/* The copies' condition, once for the line (#2897), is the app's own chip (#2915): drawn inline from
   \`ROW_CHIP\` and the condition's colour, so it needs no rule here. */
.ss-meta { font-size: 0.8125rem; color: var(--color-text-muted); }
.ss-version { margin: 1.5rem 0 0; text-align: center; font-size: 0.6875rem; color: var(--color-text-muted); opacity: 0.8; font-variant-numeric: tabular-nums; }
/* The choice sits directly under the stamps it is about, so the rule down its side is not needed to
   tie it to anything — on this page the card already does that. */
.ss-line .ts-choice { border-left: 0; padding-left: 0; }
/* The language switcher: plain links, so the page needs no script to change language. */
.ss-lang { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.25rem 0.75rem; margin-top: 0.75rem; font-size: 0.8125rem; color: var(--color-text-muted); }
.ss-lang a { color: var(--color-text-secondary); }
.ss-lang [aria-current="true"] { font-weight: 600; color: var(--color-text-primary); text-decoration: none; }
/* The copies' scans, large enough to compare side by side (#2774): the centring, the perforation
   and the cancel are what the buyer is choosing between, and at the trade page's 4rem none of it
   shows without opening every copy. 10rem is about 160 CSS px, which the 320 px \`thumb\` variant
   draws sharply on a 2x screen; on a phone the size follows the width so an option with a front and
   a back still fits one line, and options wrap rather than scroll. */
.ss-line .ts-thumb { width: min(10rem, 36vw); height: min(10rem, 36vw); }
.ss-line .ts-choice-pics { min-height: min(10rem, 36vw); }
.ss-line .ts-choice-nopic { width: min(10rem, 36vw); height: min(10rem, 36vw); }
.ss-line .ts-choice-opts { gap: 1.25rem; }
.ss-line .ts-thumb-more { font-size: 0.8125rem; }
@media (max-width: 40rem) {
  .ts-page { padding: 1.5rem 1rem 4rem; }
  .ss-line { padding: 0.75rem; }
  .ss-line .ts-choice-opts { gap: 0.75rem; }
}
/* An option's frame is as wide as its pictures (#2897): only the radio and the copy's number sit
   under them, and the pick is marked on the picture and by the frame, not by a caption beside the
   radio that would widen it. */
.ss-line .ts-choice-opt { width: max-content; max-width: 100%; }
.ss-line .ts-choice-pick { white-space: nowrap; }
.ss-line .ts-choice-pics { position: relative; }
.ss-line .ts-choice-opt[data-picked="true"] {
  border-color: var(--color-action-primary);
  box-shadow: 0 0 0 1px var(--color-action-primary);
}
/* The pills on a copy's picture (#2922): *Your choice* top left, *Compare* top right. One wrapping
   row rather than two absolutely placed pills, because the frame is only one picture wide and in
   some languages the two do not fit side by side; then Compare drops under the badge, still on the
   right. The row itself lets clicks through to the picture. */
.ss-pic-badges {
  position: absolute;
  top: 0.375rem;
  left: 0.375rem;
  right: 0.375rem;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 0.25rem;
  pointer-events: none;
}
/* Said once the buyer has answered, on the picture of the option they chose. */
.ss-answered {
  padding: 0.0625rem 0.5rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
  white-space: nowrap;
  color: var(--color-bg-page);
  background: var(--color-success);
  pointer-events: none;
}
/* The question is closed (#2828): said in a banner at the top rather than in a grey line among the
   notes, which buyers read past. */
.ss-closed {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  margin: 1rem 0 0.5rem;
  padding: 0.875rem 1rem;
  border: 1px solid var(--color-warning-border);
  border-left-width: 4px;
  border-radius: 0.5rem;
  background: var(--color-warning-soft);
}
.ss-closed-icon { flex: 0 0 auto; color: var(--color-warning); margin-top: 0.1rem; }
.ss-closed-title { margin: 0; font-size: 1rem; font-weight: 700; color: var(--color-warning); }
.ss-closed-text { margin: 0.25rem 0 0; font-size: 0.875rem; color: var(--color-text-primary); }
/* The buyer's own confirmation (#2910) closed it: the same banner, in the success colours, since
   nothing went wrong. */
.ss-closed[data-confirmed="true"] {
  border-color: var(--color-success-border);
  background: var(--color-success-soft);
}
.ss-closed[data-confirmed="true"] .ss-closed-icon,
.ss-closed[data-confirmed="true"] .ss-closed-title { color: var(--color-success); }
/* *Done choosing?* (#2910): under the lines while the choice is open, with the confirm step in place. */
.ss-confirm {
  margin-top: 1.5rem;
  padding: 1rem 1.25rem;
  border: 1px solid var(--color-border);
  border-radius: 0.75rem;
  background: var(--color-bg-elevated);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem 1rem;
}
.ss-confirm-text { flex: 1 1 18rem; min-width: 0; }
.ss-confirm-title { margin: 0; font-size: 1rem; font-weight: 700; color: var(--color-text-primary); }
.ss-confirm-note { margin: 0.25rem 0 0; font-size: 0.875rem; color: var(--color-text-secondary); }
.ss-confirm-warn { margin: 0.375rem 0 0; font-size: 0.875rem; color: var(--color-warning); }
.ss-confirm-actions { display: flex; gap: 0.5rem; flex: 0 0 auto; }
.ss-confirm .ss-btn { font-size: 0.875rem; padding: 0.45rem 1rem; }
.ss-confirm .ss-btn:disabled { opacity: 0.6; cursor: default; }
/* The time left to choose (#2886), while an open link has an expiry: the banner's shape in the info
   colours, since nothing is closed yet. */
.ss-countdown {
  display: flex;
  align-items: flex-start;
  gap: 0.75rem;
  margin: 1rem 0 0.5rem;
  padding: 0.875rem 1rem;
  border: 1px solid var(--color-info-border);
  border-left-width: 4px;
  border-radius: 0.5rem;
  background: var(--color-info-soft);
}
.ss-countdown-title { margin: 0; font-size: 0.875rem; font-weight: 600; color: var(--color-info); }
/* The clock itself is quiet (#2893; the owner, 2026-12-08: the frame is fine, the counter too
   aggressive): body size and weight in the secondary text colour, so the ticking seconds inform
   without pulling the eye from the copies. Tabular figures keep it from jittering as it ticks. */
.ss-countdown-clock {
  margin: 0.125rem 0 0;
  font-size: 0.875rem;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-secondary);
}
.ss-countdown-text { margin: 0.25rem 0 0; font-size: 0.875rem; color: var(--color-text-primary); }
/* While closed, a copy is something to look at, not to pick: no pointer, and the copies the buyer
   did not pick step back so the pick is the one that reads. */
.ss-choice-closed { cursor: default; font-weight: 600; }
.ts-choice-opt[data-closed="true"]:not([data-picked="true"]) { opacity: 0.55; }
/* Under an option's pictures: only the radio and the number (#2909). */
.ss-opt-foot { display: flex; align-items: center; gap: 0.5rem; }
/* Compare sits on the picture's top right corner, opposite *Your choice* (in .ss-pic-badges), so it is never read as
   the choice (#2909). Solid background: it must read on any scan. */
.ss-compare-btn {
  margin-left: auto;
  pointer-events: auto;
  padding: 0.0625rem 0.5rem;
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  background: var(--color-bg-elevated);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 0.75rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.ss-compare-btn:hover { color: var(--color-text-primary); }
/* On a phone the picture is narrower than the longest *In comparison ✕*: the pills shrink a step
   and, as a last resort, wrap inside the picture rather than run past its edge (#2922). */
.ss-pic-badges > * { max-width: 100%; }
@media (max-width: 40rem) {
  .ss-answered, .ss-compare-btn { font-size: 0.6875rem; padding: 0 0.375rem; white-space: normal; }
}
.ss-compare-btn[data-on="true"] {
  border-color: var(--color-action-primary);
  color: var(--color-action-primary);
}
.ss-compare-bar {
  position: sticky;
  bottom: 0.75rem;
  z-index: 2;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem 0.75rem;
  margin-top: 0.875rem;
  padding: 0.5rem 0.75rem;
  border: 1px solid var(--color-action-primary);
  border-radius: 0.5rem;
  background: var(--color-bg-elevated);
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.25);
  font-size: 0.875rem;
  font-weight: 600;
}
.ss-compare-gap { flex: 1; }
.ss-btn {
  padding: 0.3rem 0.75rem;
  border: 1px solid var(--color-border-strong);
  border-radius: 0.375rem;
  background: var(--color-bg-elevated);
  color: var(--color-text-secondary);
  font: inherit;
  font-size: 0.8125rem;
  font-weight: 600;
  cursor: pointer;
}
.ss-btn-primary {
  border-color: var(--color-action-primary);
  background: var(--color-action-primary);
  color: var(--color-bg-page);
}
/* The viewer (#2898): one pane, or two equal columns that stack on a narrow screen. */
.ss-viewer {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 1rem;
  padding: 1rem 1.25rem 0.5rem;
}
.ss-viewer[data-two="true"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.ss-viewer-pane { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.ss-viewer-label { margin: 0 0 0.5rem; font-weight: 700; color: var(--color-text-primary); }
.ss-viewer-note { margin: 0; padding: 0 1.25rem 1rem; font-size: 0.8125rem; color: var(--color-text-muted); }
/* On a narrow screen the two stack, each tall enough to look at, and the window scrolls between them. */
@media (max-width: 40rem) {
  .ss-viewer { padding: 0.75rem; overflow-y: auto; }
  .ss-viewer[data-two="true"] { grid-template-columns: minmax(0, 1fr); }
  .ss-viewer[data-two="true"] .ss-viewer-pane { min-height: 70vh; }
}
/* A set of several copies shows every one of them (#3120): a column per copy, its front over its
   back, then which stamp of the series it is and its own number. Smaller pictures than a single
   copy's, so a run of three still sits beside the next lot. */
.ss-set { display: flex; flex-wrap: wrap; gap: 0.625rem; }
.ss-set-copy { display: flex; flex-direction: column; align-items: center; gap: 0.375rem; }
.ss-set-pics { display: flex; flex-direction: column; gap: 0.375rem; }
.ss-line .ss-set .ts-thumb,
.ss-line .ss-set .ts-choice-nopic { width: min(7.5rem, 28vw); height: min(7.5rem, 28vw); }
.ss-set-cap { display: flex; flex-direction: column; align-items: center; line-height: 1.25; font-size: 0.75rem; }
.ss-set-cap b { font-family: var(--font-mono, ui-monospace, monospace); font-weight: 600; color: var(--color-text-secondary); }
.ss-set-cap span { color: var(--color-text-muted); }
/* *Variant not determined* (#3120): dashed, in the warning colours, under the copy it is about. */
.ss-set-cap .ss-unk, .ss-unk {
  display: inline-block;
  margin-top: 0.2rem;
  padding: 0 0.4rem;
  border: 1px dashed var(--color-warning-border);
  border-radius: 999px;
  font-size: 0.6875rem;
  font-weight: 600;
  white-space: nowrap;
  color: var(--color-warning);
  background: var(--color-warning-soft);
}
/* A copy not found (#3162) or damaged (#3718) at the packing table: solid in the error colours, so it is the loudest
   mark on the page — a fact about the parcel, not about the stamp. */
.ss-set-cap .ss-miss, .ss-miss {
  display: inline-block;
  margin-top: 0.2rem;
  padding: 0.0625rem 0.5rem;
  border-radius: 999px;
  font-size: 0.6875rem;
  font-weight: 700;
  white-space: nowrap;
  color: var(--color-bg-page);
  background: var(--color-error);
}
.ss-set-copy[data-missing="true"] .ss-set-pics,
.ts-choice-opt[data-missing="true"] .ts-choice-pics {
  outline: 2px solid var(--color-error);
  outline-offset: 3px;
  border-radius: 0.25rem;
}
.ss-set-copy[data-missing="true"] .ts-thumb,
.ts-choice-opt[data-missing="true"] .ts-thumb { opacity: 0.7; }
/* The banner at the top that names them (#3162), the closed banner's shape in the error colours. */
.ss-missing {
  margin: 1rem 0 0.5rem;
  padding: 0.875rem 1rem;
  border: 1px solid var(--color-error-border);
  border-left: 4px solid var(--color-error);
  border-radius: 0.5rem;
  background: var(--color-error-soft);
}
.ss-missing-head { display: flex; align-items: flex-start; gap: 0.75rem; }
.ss-missing-icon {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.375rem;
  height: 1.375rem;
  margin-top: 0.05rem;
  border-radius: 50%;
  font-weight: 800;
  font-size: 0.875rem;
  color: var(--color-bg-page);
  background: var(--color-error);
}
.ss-missing-title { margin: 0; font-size: 1rem; font-weight: 700; color: var(--color-error); }
.ss-missing-text { margin: 0.25rem 0 0; font-size: 0.875rem; color: var(--color-text-primary); }
.ss-missing-pics { margin-top: 0.75rem; }
.ss-missing-pics .ss-set .ts-thumb,
.ss-missing-pics .ss-set .ts-choice-nopic { width: min(6rem, 24vw); height: min(6rem, 24vw); }
/* Inside a banner every copy is what its title says: the frame and the pill would only repeat its title. */
.ss-missing-pics .ss-miss { display: none; }
.ss-missing-pics .ss-set-copy[data-missing="true"] .ss-set-pics { outline: none; }
.ss-missing-pics .ss-set-copy[data-missing="true"] .ts-thumb { opacity: 1; }
.ss-rest-missing { color: var(--color-error); font-weight: 700; }
/* The rest of the order (#3120): a switch, off on every visit, that opens the lines with nothing to
   choose. A disclosure drawn as a switch, so it works with no script. */
.ss-rest { margin-top: 1.5rem; }
.ss-rest > summary {
  list-style: none;
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.45rem 0.9rem;
  border: 1px solid var(--color-border-strong);
  border-radius: 999px;
  background: var(--color-bg-elevated);
  color: var(--color-text-secondary);
  font-size: 0.875rem;
  font-weight: 600;
  cursor: pointer;
}
.ss-rest > summary::-webkit-details-marker { display: none; }
.ss-rest-toggle { position: relative; flex: 0 0 auto; width: 2rem; height: 1.1rem; border-radius: 999px; background: var(--color-border-strong); }
.ss-rest-toggle::after { content: ""; position: absolute; top: 0.15rem; left: 0.15rem; width: 0.8rem; height: 0.8rem; border-radius: 50%; background: var(--color-bg-page); }
.ss-rest[open] .ss-rest-toggle { background: var(--color-action-primary); }
.ss-rest[open] .ss-rest-toggle::after { left: 1.05rem; }
.ss-rest-note { margin: 0.75rem 0 0; font-size: 0.875rem; color: var(--color-text-muted); }
.ss-line[data-rest="true"] { background: transparent; border-style: dashed; }
.ss-rest-pics { margin-top: 0.75rem; }
.ss-line .ss-rest-pics .ts-thumb,
.ss-line .ss-rest-pics .ts-choice-nopic { width: min(7.5rem, 28vw); height: min(7.5rem, 28vw); }
.ss-free {
  padding: 0.0625rem 0.5rem;
  border: 1px solid var(--color-success-border);
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--color-success);
  background: var(--color-success-soft);
}
/* The line's viewer (#3150): a bar, the stage with ‹ › on its sides, and the choices strip with the
   pick button under it. The whole set is a column per stamp, each a button that opens it alone. */
.ss-cv-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem 0.75rem;
  padding: 0.625rem 1.25rem;
  border-bottom: 1px solid var(--color-border);
  font-size: 0.875rem;
}
.ss-cv-gap { flex: 1; }
.ss-cv-labels { font-family: var(--font-mono, ui-monospace, monospace); font-size: 0.8125rem; color: var(--color-text-muted); }
.ss-cv-tabs, .ss-cv-seg { display: inline-flex; }
.ss-cv-tabs .ss-btn, .ss-cv-seg .ss-btn { border-radius: 0; margin-left: -1px; }
.ss-cv-tabs .ss-btn { font-family: var(--font-mono, ui-monospace, monospace); }
.ss-cv-tabs .ss-btn:first-child, .ss-cv-seg .ss-btn:first-child { border-radius: 0.375rem 0 0 0.375rem; margin-left: 0; }
.ss-cv-tabs .ss-btn:last-child, .ss-cv-seg .ss-btn:last-child { border-radius: 0 0.375rem 0.375rem 0; }
.ss-cv-bar .ss-btn[data-on="true"] { position: relative; border-color: var(--color-action-primary); color: var(--color-action-primary); }
.ss-cv-bar .ss-btn:disabled { opacity: 0.5; cursor: default; }
.ss-cv-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  padding: 1rem 4.5rem;
}
.ss-cv-stage[data-stamp="true"] { padding: 0.75rem 4.5rem 0.5rem; }
.ss-cv-zoom { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.ss-cv-set {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  touch-action: pan-y;
}
.ss-cv-col {
  position: relative;
  flex: 0 1 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 8px;
  border: 1px solid transparent;
  border-radius: 0.625rem;
  background: none;
  color: inherit;
  font: inherit;
  cursor: zoom-in;
}
.ss-cv-col[data-shut="true"] { cursor: default; }
.ss-cv-col:not([data-shut="true"]):hover,
.ss-cv-col:focus-visible { border-color: var(--color-action-primary); }
.ss-cv-look {
  position: absolute;
  top: -0.6rem;
  left: 50%;
  transform: translateX(-50%);
  padding: 0 0.5rem;
  border-radius: 999px;
  background: var(--color-action-primary);
  color: var(--color-bg-page);
  font-size: 0.6875rem;
  font-weight: 700;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
}
.ss-cv-col:hover .ss-cv-look, .ss-cv-col:focus-visible .ss-cv-look { opacity: 1; }
.ss-cv-pic { display: block; object-fit: contain; }
.ss-cv-nopic {
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px dashed var(--color-border-strong);
  border-radius: 0.375rem;
  font-size: 0.75rem;
  color: var(--color-text-muted);
}
.ss-cv-cap { display: flex; flex-direction: column; align-items: center; line-height: 1.3; font-size: 0.8125rem; }
.ss-cv-cap b { font-family: var(--font-mono, ui-monospace, monospace); color: var(--color-text-primary); }
.ss-cv-cap span { color: var(--color-text-muted); }
.ss-cv-arrow {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 2.75rem;
  height: 4rem;
  border: 1px solid var(--color-border-strong);
  border-radius: 0.625rem;
  background: var(--color-bg-elevated);
  color: var(--color-text-primary);
  font-size: 1.75rem;
  line-height: 1;
  cursor: pointer;
  z-index: 2;
}
.ss-cv-arrow[data-side="left"] { left: 0.875rem; }
.ss-cv-arrow[data-side="right"] { right: 0.875rem; }
.ss-cv-arrow:disabled { opacity: 0.3; cursor: default; }
.ss-cv-foot {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.75rem 1.25rem;
  border-top: 1px solid var(--color-border);
}
.ss-cv-strip { display: flex; gap: 0.5rem; align-items: flex-end; overflow-x: auto; padding-top: 0.5rem; min-width: 0; }
.ss-cv-opt {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.125rem;
  padding: 0.25rem;
  border: 2px solid transparent;
  border-radius: 0.5rem;
  background: var(--color-bg-subtle);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.ss-cv-opt[data-current="true"] { border-color: var(--color-text-primary); }
.ss-cv-opt-pics { display: flex; gap: 2px; align-items: center; }
.ss-cv-opt-pics img, .ss-cv-opt-none { width: 2rem; height: 2.25rem; object-fit: contain; }
.ss-cv-opt-none { display: inline-block; border: 1px dashed var(--color-border-strong); border-radius: 0.25rem; }
.ss-cv-opt-more { font-size: 0.6875rem; color: var(--color-text-muted); padding: 0 0.125rem; }
.ss-cv-opt-name { font-family: var(--font-mono, ui-monospace, monospace); font-size: 0.6875rem; color: var(--color-text-muted); }
.ss-cv-opt-ok {
  position: absolute;
  top: -0.55rem;
  left: 50%;
  transform: translateX(-50%);
  padding: 0 0.3rem;
  border-radius: 999px;
  background: var(--color-action-primary);
  color: var(--color-bg-page);
  font-size: 0.5625rem;
  font-weight: 700;
  white-space: nowrap;
}
.ss-cv-dots { display: none; gap: 0.375rem; }
.ss-cv-dots span { width: 0.5rem; height: 0.5rem; border-radius: 50%; background: var(--color-border-strong); }
.ss-cv-dots span[data-chosen="true"] { background: var(--color-action-primary); }
.ss-cv-dots span[data-current="true"] { background: var(--color-text-primary); }
.ss-cv-hint { font-size: 0.75rem; color: var(--color-text-muted); white-space: nowrap; }
.ss-cv-choose { font-size: 0.875rem; padding: 0.45rem 1rem; white-space: nowrap; }
.ss-cv-choose:disabled { opacity: 0.6; cursor: default; }
.ss-cv-chosen {
  padding: 0.45rem 1rem;
  border: 1px solid var(--color-action-primary);
  border-radius: 0.375rem;
  color: var(--color-action-primary);
  font-size: 0.875rem;
  font-weight: 700;
  white-space: nowrap;
}
/* A phone: dots for the strip, the button across the bottom, the arrows small at the edges. */
@media (max-width: 40rem) {
  .ss-cv-bar { padding: 0.5rem 0.75rem; }
  .ss-cv-stage, .ss-cv-stage[data-stamp="true"] { padding: 0.75rem 0.5rem; }
  .ss-cv-arrow { width: 2rem; height: 3rem; font-size: 1.25rem; opacity: 0.85; }
  .ss-cv-arrow[data-side="left"] { left: 0.25rem; }
  .ss-cv-arrow[data-side="right"] { right: 0.25rem; }
  .ss-cv-foot { flex-wrap: wrap; justify-content: center; padding: 0.625rem 0.75rem; }
  .ss-cv-strip, .ss-cv-foot .ss-cv-gap { display: none; }
  .ss-cv-dots { display: flex; }
  .ss-cv-hint { flex-basis: 100%; text-align: center; }
  .ss-cv-choose, .ss-cv-chosen { flex-basis: 100%; text-align: center; }
}
`;
