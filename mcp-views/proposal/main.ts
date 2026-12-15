// The proposal view (#3240): a proposal being put together for a buyer, as `show_proposal` answers it.
//
// Inline it is a card — the buyer, the status, the lots' pictures, the total, *Open proposal* and
// *Copy message*. Full screen (or opened in place where a host has no full screen) it is the
// proposal: each lot with its copies' pictures, its title, number and price, the total and the
// message for the buyer.
//
// **What it may change, and how** (`docs/agents/mcp-views.md`): a lot's price, through
// `set_proposal_lot_price`, when the person changes the box; a lot taken off, through
// `remove_proposal_lot`, when they press its ✕ — one press, one change, each refused by the app's
// own rules with the app's own sentence. Nothing else: **nothing reaches the buyer from here**
// (#2303, #712). *Copy message* puts the text on the collector's clipboard and marks nothing sent;
// the link is made and sent from Stamporama.

import "../shared/base.css";
import "./style.css";
import type { McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { connectView, type ToolAnswer, type ViewHost } from "../shared/host";
import { loadPictures, viewPictureKey, type ViewPicture, type ViewPictureRef } from "../shared/pictures";
import type { ProposalView, ProposalViewLot } from "../../src/lib/agent-api/sale-view-reads";

const VIEW = "proposal";
const SHOW_TOOL = "show_proposal";
const PRICE_TOOL = "set_proposal_lot_price";
const REMOVE_TOOL = "remove_proposal_lot";

/** Copies drawn beside a lot; a lot of more says how many more. */
const COPIES_PER_LOT = 4;
/** Lots drawn on the inline card. */
const CARD_THUMBNAILS = 8;

const STATUS_WORDS: Record<string, string> = {
  preparing: "being prepared",
  sent: "sent",
  sold: "sold",
  declined: "declined",
};

const root = document.querySelector<HTMLElement>("#proposal")!;

let host: ViewHost | undefined;
let proposal: ProposalView | undefined;
let language: string | undefined;
/** The person asked for the whole proposal and the host had no full screen: it opens in place. */
let expanded = false;
let note = "";
let noteIsError = false;
const pictures = new Map<string, ViewPicture>();
/** Lots with a change on the way, by lot number: their controls wait for the answer. */
const busy = new Set<number>();

// ── Reading the answer ───────────────────────────────────────────────────────

function isProposal(data: Readonly<Record<string, unknown>>): boolean {
  return typeof data.id === "string" && typeof data.proposalNo === "number" && Array.isArray(data.lots);
}

function hostContext(): McpUiHostContext | undefined {
  return host?.app.getHostContext();
}

/** How the host draws the view now: kept here from the host's own word, each time it says. */
let displayMode: string | undefined;

function fullScreen(): boolean {
  return displayMode === "fullscreen";
}

function canGoFullScreen(): boolean {
  return hostContext()?.availableDisplayModes?.includes("fullscreen") === true;
}

function money(amount: string | null, currency: string): string {
  if (amount === null) return "no price";
  const value = Number(amount);
  try {
    return new Intl.NumberFormat(hostContext()?.locale, { style: "currency", currency }).format(value);
  } catch {
    return `${amount} ${currency}`;
  }
}

function languageName(code: string | null): string | null {
  if (code === null) return null;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

// ── Drawing ──────────────────────────────────────────────────────────────────

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const node = element("button", className, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

/** A thumbnail slot, filled now if its picture is here and when it arrives otherwise. */
function thumbnail(ref: ViewPictureRef, className: string): HTMLElement {
  const slot = element("span", className);
  slot.dataset.picture = viewPictureKey(ref);
  const picture = pictures.get(viewPictureKey(ref));
  if (picture) slot.append(image(picture));
  return slot;
}

function image(picture: ViewPicture): HTMLImageElement {
  const node = element("img");
  node.src = picture.src;
  node.alt = "";
  return node;
}

function lotRefs(lot: ProposalViewLot): ViewPictureRef[] {
  return lot.copyIds.length > 0
    ? lot.copyIds.slice(0, COPIES_PER_LOT).map((id) => ({ kind: "copy" as const, id }))
    : [{ kind: "offer" as const, id: lot.offerId }];
}

function statusLine(): HTMLElement {
  const line = element("p", noteIsError ? "status error" : "status", note);
  line.id = "status";
  line.setAttribute("role", "status");
  return line;
}

function drawCard(view: ProposalView): void {
  const card = element("section", "card");
  const head = element("header", "card-head");
  head.append(element("h1", "", `Proposal for ${view.contact.name}`), element("span", "muted", STATUS_WORDS[view.status] ?? view.status));

  const strip = element("div", "card-strip");
  for (const lot of view.lots.slice(0, CARD_THUMBNAILS)) {
    strip.append(thumbnail({ kind: "offer", id: lot.offerId }, "thumb small"));
  }
  if (view.lots.length > CARD_THUMBNAILS) strip.append(element("span", "muted", `+${view.lots.length - CARD_THUMBNAILS}`));

  const facts = element("p", "facts");
  facts.append(
    element("span", "", `${view.lots.length} ${view.lots.length === 1 ? "lot" : "lots"}`),
    element("span", "", `total ${money(view.total, view.currency)}`)
  );
  const spoken = languageName(view.language);
  if (view.message !== null && spoken) facts.append(element("span", "muted", `message in ${spoken}`));

  const actions = element("div", "actions");
  actions.append(button("Open proposal", "primary", () => void openProposal()));
  if (view.message !== null) actions.append(button("Copy message", "secondary", () => void copyMessage()));

  card.append(head, strip, facts, actions, statusLine());
  root.replaceChildren(card);
}

function drawFull(view: ProposalView): void {
  const head = element("header", "full-head");
  const summary = element("p", "summary");
  summary.append(
    element("strong", "", `${view.lots.length} ${view.lots.length === 1 ? "lot" : "lots"} · ${money(view.total, view.currency)}`),
    element("span", "muted", ` · ${view.platform.name} · ${STATUS_WORDS[view.status] ?? view.status}`)
  );
  head.append(element("h1", "", `Proposal for ${view.contact.name}`), summary);
  const links = element("div", "head-links");
  if (view.url !== null) links.append(button("↗ Open in Stamporama", "link", () => void openLink(view.url!)));
  if (!fullScreen() && expanded) links.append(button("Close", "link", () => { expanded = false; draw(); }));
  head.append(links);

  const list = element("ol", "lots");
  for (const lot of view.lots) list.append(drawLot(view, lot));

  const parts: HTMLElement[] = [head];
  if (view.unpriced > 0) {
    parts.push(element("p", "muted", `${view.unpriced} ${view.unpriced === 1 ? "lot has" : "lots have"} no price yet and ${view.unpriced === 1 ? "is" : "are"} left out of the total.`));
  }
  parts.push(list);

  const explain = view.editable
    ? view.lotsRemovable
      ? "Change a price in its box: it is saved at once. ✕ takes a lot off the proposal."
      : `Change a price in its box: it is saved at once. The lots are Facebook post #${view.post?.postNo ?? ""}'s own and change on the post.`
    : "This proposal is not being prepared any more: it is shown as it stands. Reopen it in Stamporama to change it.";
  parts.push(element("p", "muted explain", explain));

  const message = element("section", "message");
  if (view.message === null) {
    message.append(element("p", "muted", "No message: the Direct platform has no template in the buyer's language."));
  } else {
    const text = element("textarea", "message-text");
    text.readOnly = true;
    text.value = view.message;
    text.rows = Math.min(12, view.message.split("\n").length + 1);
    text.setAttribute("aria-label", "Message for the buyer");
    const row = element("div", "actions");
    row.append(
      button("Copy message", "primary", () => void copyMessage()),
      element("span", "muted", "The link itself is made and sent from Stamporama.")
    );
    message.append(text, row);
  }
  parts.push(message, statusLine());
  root.replaceChildren(...parts);
}

function drawLot(view: ProposalView, lot: ProposalViewLot): HTMLElement {
  const line = element("li", "lot");
  line.append(element("span", "lot-no", `#${lot.lotNo}`));

  const photos = element("span", "lot-photos");
  for (const ref of lotRefs(lot)) photos.append(thumbnail(ref, "thumb"));
  if (lot.copyIds.length > COPIES_PER_LOT) photos.append(element("span", "more", `+${lot.copyIds.length - COPIES_PER_LOT}`));
  line.append(photos);

  const words = element("span", "lot-words");
  words.append(element("span", "lot-title", lot.title));
  const detail = [`offer #${lot.offerNo}`];
  if (lot.state !== "active") detail.push(lot.state);
  if (lot.copies.length > 0) detail.push(`${lot.copies.length === 1 ? "copy" : "copies"} ${lot.copies.join(", ")}`);
  if (lot.pick === "picked") detail.push("the buyer picked it");
  if (lot.pick === "unavailable") detail.push("picked, no longer available");
  words.append(element("span", "muted lot-detail", detail.join(" · ")));
  line.append(words);

  const price = element("span", "lot-price");
  if (lot.priceEditable) {
    const field = element("input", "price-input");
    field.type = "text";
    field.inputMode = "decimal";
    field.value = lot.price ?? "";
    field.placeholder = "price";
    field.disabled = busy.has(lot.lotNo);
    field.setAttribute("aria-label", `Price of lot ${lot.lotNo}, ${lot.currency}`);
    const save = () => void savePrice(lot, field.value);
    field.addEventListener("change", save);
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter") field.blur();
    });
    price.append(field, element("span", "muted currency", lot.currency));
  } else {
    price.append(element("span", "price-text", money(lot.price, lot.currency)));
  }
  line.append(price);

  if (view.lotsRemovable) {
    const remove = button("✕", "remove", () => void removeLot(lot));
    remove.title = `Take lot ${lot.lotNo} off the proposal`;
    remove.setAttribute("aria-label", remove.title);
    remove.disabled = busy.has(lot.lotNo);
    line.append(remove);
  }
  return line;
}

function draw(): void {
  if (proposal === undefined) return;
  root.dataset.mode = fullScreen() || expanded ? "full" : "card";
  if (fullScreen() || expanded) drawFull(proposal);
  else drawCard(proposal);
  void fetchPictures();
}

function say(text: string, error = false): void {
  note = text;
  noteIsError = error;
  const line = document.querySelector<HTMLElement>("#status");
  if (line) {
    line.textContent = text;
    line.className = error ? "status error" : "status";
  }
}

// ── Pictures ─────────────────────────────────────────────────────────────────

async function fetchPictures(): Promise<void> {
  if (host === undefined || proposal === undefined) return;
  const wanted =
    fullScreen() || expanded
      ? proposal.lots.flatMap(lotRefs)
      : proposal.lots.slice(0, CARD_THUMBNAILS).map((lot) => ({ kind: "offer" as const, id: lot.offerId }));
  const missing = wanted.filter((ref) => !pictures.has(viewPictureKey(ref)));
  if (missing.length === 0) return;
  try {
    await loadPictures(host.call, missing, {
      maxEdge: 120,
      onBatch: (batch) => {
        for (const [key, picture] of batch) {
          pictures.set(key, picture);
          for (const slot of document.querySelectorAll<HTMLElement>(`[data-picture="${CSS.escape(key)}"]`)) {
            if (slot.childElementCount === 0) slot.append(image(picture));
          }
        }
      },
    });
  } catch (error) {
    say(`The pictures did not load: ${error instanceof Error ? error.message : String(error)}`, true);
  }
}

// ── What the person does ─────────────────────────────────────────────────────

async function openProposal(): Promise<void> {
  if (host !== undefined && canGoFullScreen()) {
    try {
      const result = await host.app.requestDisplayMode({ mode: "fullscreen" });
      displayMode = result.mode;
      if (result.mode === "fullscreen") {
        draw();
        return;
      }
    } catch {
      // The host would not: the proposal opens in place instead.
    }
  }
  expanded = true;
  draw();
}

async function openLink(url: string): Promise<void> {
  try {
    const result = await host?.app.openLink({ url });
    if (result?.isError) say(`Claude did not open the link. It is ${url}`, true);
  } catch {
    say(`Claude did not open the link. It is ${url}`, true);
  }
}

async function copyMessage(): Promise<void> {
  const text = proposal?.message;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    say("The message is copied. Nothing was sent: paste it to the buyer yourself.");
  } catch {
    // No clipboard here: show the text selected, for the person to copy.
    if (!fullScreen() && !expanded) {
      expanded = true;
      draw();
    }
    const field = document.querySelector<HTMLTextAreaElement>(".message-text");
    field?.focus();
    field?.select();
    say("This window may not copy for you: the message is selected — copy it with Ctrl+C or ⌘C.", true);
  }
}

/** Run one change the person asked for, then read the proposal again as it now stands. */
async function change(lot: ProposalViewLot, tool: string, input: Record<string, unknown>, done: string): Promise<void> {
  if (host === undefined || proposal === undefined) return;
  busy.add(lot.lotNo);
  draw();
  const proposalId = proposal.id;
  try {
    await host.call(tool, { proposal: proposalId, lot: String(lot.lotNo), ...input });
    busy.delete(lot.lotNo);
    await refresh(proposalId);
    say(done);
  } catch (error) {
    busy.delete(lot.lotNo);
    draw();
    say(error instanceof Error ? error.message : String(error), true);
  }
}

async function savePrice(lot: ProposalViewLot, value: string): Promise<void> {
  const price = value.trim().replace(",", ".");
  if (price === (lot.price ?? "")) return;
  if (!/^\d+(\.\d{1,2})?$/.test(price)) {
    say(`Lot ${lot.lotNo}: write the price as a number with at most two decimals, such as 12.50.`, true);
    return;
  }
  await change(lot, PRICE_TOOL, { price }, `Lot ${lot.lotNo} is now ${money(price, lot.currency)}.`);
}

async function removeLot(lot: ProposalViewLot): Promise<void> {
  await change(lot, REMOVE_TOOL, {}, `Lot ${lot.lotNo} (${lot.title}) is off the proposal; its offer stays on Direct.`);
}

async function refresh(proposalId: string): Promise<void> {
  if (host === undefined) return;
  const answer = await host.call(SHOW_TOOL, { proposal: proposalId, ...(language ? { language } : {}) });
  show(answer);
}

function show(answer: ToolAnswer): void {
  if (!isProposal(answer.data)) {
    root.replaceChildren(element("p", "status", answer.text || "The proposal could not be read."));
    return;
  }
  proposal = answer.data as unknown as ProposalView;
  draw();
}

async function main(): Promise<void> {
  host = await connectView(VIEW, {
    onInput: (input) => {
      language = typeof input.language === "string" ? input.language : undefined;
    },
    onResult: (answer) => {
      note = "";
      show(answer);
    },
    onCancelled: () => say("The call was stopped."),
  });
  displayMode = host.app.getHostContext()?.displayMode;
  host.app.addEventListener("hostcontextchanged", (changed) => {
    if (changed.displayMode !== undefined && changed.displayMode !== displayMode) {
      displayMode = changed.displayMode;
      if (displayMode === "fullscreen") expanded = false;
      draw();
    }
  });
  draw();
}

void main();
