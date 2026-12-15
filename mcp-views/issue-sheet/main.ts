// The issue sheet view (#3239): `show_issue_sheet`'s answer drawn as a card in the conversation and,
// opened, as a sheet — the stamps in tree order with their pictures, numbers, prices and the copies
// held, the gaps marked in place, and beside them what to fix and the checklists.
//
// **It writes nothing.** Its one call is the shared pictures read; *Ask Claude to fix* puts a message
// in the conversation (`ui/message`) and the assistant fixes the gaps with the tools it already has
// (the owner, 2026-12-15). The DOM is built with `textContent`, never from markup: every word on it
// is the collector's own data.

import "../shared/base.css";
import "./style.css";
import { applyHostContext, connectView, type ToolAnswer, type ViewHost } from "../shared/host";
import { loadPictures, viewPictureKey, type ViewPicture, type ViewPictureRef } from "../shared/pictures";
import {
  checklistMissing,
  fixMessage,
  gapChips,
  gapGroups,
  gapTotal,
  heldText,
  issueTitle,
  priceText,
  readSheet,
  type IssueSheet,
} from "./sheet";

/** How many thumbnails the card shows in its strip. */
const CARD_THUMBNAILS = 12;
/** The thumbnails' size, in pixels on the long edge: what a table row and the strip draw. */
const THUMBNAIL_EDGE = 96;

const root = document.querySelector<HTMLElement>("#sheet")!;
const status = document.querySelector<HTMLElement>("#status")!;
const card = document.querySelector<HTMLElement>("#card")!;
const full = document.querySelector<HTMLElement>("#full")!;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: { className?: string; text?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  node.append(...children);
  return node;
}

function say(text: string): void {
  status.textContent = text;
  status.hidden = text === "";
}

function pictureRef(stampId: string): ViewPictureRef {
  return { kind: "stamp", id: stampId };
}

/** A frame a thumbnail arrives in; dashed and saying so where the stamp has no picture. */
function thumbnail(stampId: string, hasPicture: boolean): HTMLElement {
  const frame = element("span", { className: hasPicture ? "thumb" : "thumb none" });
  if (hasPicture) frame.dataset.picture = viewPictureKey(pictureRef(stampId));
  else frame.textContent = "no pic";
  return frame;
}

function metaLine(sheet: IssueSheet): string {
  return [`#${sheet.issueNo}`, sheet.area, sheet.year !== undefined ? String(sheet.year) : undefined, ...sheet.catalogRanges]
    .filter((part): part is string => part !== undefined && part !== "")
    .join(" · ");
}

function drawCard(sheet: IssueSheet): void {
  card.querySelector(".title")!.textContent = issueTitle(sheet);
  card.querySelector(".meta")!.textContent = metaLine(sheet);
  card
    .querySelector(".strip")!
    .replaceChildren(...sheet.stamps.slice(0, CARD_THUMBNAILS).map((stamp) => thumbnail(stamp.stampId, stamp.picture)));

  const { stamps, variants, held } = sheet.counts;
  const counts = card.querySelector(".counts")!;
  counts.replaceChildren(
    element("b", { text: String(stamps) }),
    ` ${stamps === 1 ? "stamp" : "stamps"}`,
    ...(variants > 0 ? [" + ", element("b", { text: String(variants) }), ` ${variants === 1 ? "variant" : "variants"}`] : []),
    element("span", { className: "muted", text: "  ·  held " }),
    element("b", { text: `${held} / ${sheet.stamps.length}` })
  );

  const chips = gapChips(sheet);
  card
    .querySelector(".chips")!
    .replaceChildren(
      ...(chips.length > 0
        ? chips.map((chip) => element("span", { className: "chip gap", text: chip }))
        : [element("span", { className: "chip ok", text: "Nothing missing" })])
    );
}

function drawTable(sheet: IssueSheet): void {
  const table = full.querySelector("table")!;
  const missingPrice = new Map(sheet.gaps.prices.map((gap) => [gap.stampId, new Set(gap.conditions)]));
  const missingName = new Set(sheet.gaps.translations.flatMap((gap) => (gap.stampId ? [gap.stampId] : [])));
  const onChecklistGap = checklistMissing(sheet);
  const currency = sheet.edition?.currency;

  const head = element("tr", {}, element("th", { className: "pic" }), element("th", { text: "Numbers" }), element("th", { text: "Value · name" }));
  for (const condition of sheet.conditions) {
    head.append(
      element("th", { className: "num", text: `${condition.abbreviation ?? condition.name}${currency ? ` ${currency}` : ""}` })
    );
  }
  head.append(element("th", { text: "You hold" }));
  table.querySelector("thead")!.replaceChildren(head);

  table.querySelector("tbody")!.replaceChildren(
    ...sheet.stamps.map((stamp) => {
      const row = element("tr", { className: stamp.depth > 0 ? "variant" : "" });
      row.style.setProperty("--depth", String(stamp.depth));

      row.append(element("td", { className: "pic" }, thumbnail(stamp.stampId, stamp.picture)));

      const [lead, ...others] = stamp.numbers;
      row.append(
        element(
          "td",
          { className: "numbers" },
          element("b", { text: lead ?? `st ${stamp.stampNo}` }),
          ...others.map((number) => element("span", { className: "muted", text: number }))
        )
      );

      const words = [stamp.denomination, stamp.name].filter((part): part is string => part !== undefined).join(" · ");
      const named = element("td", { className: "name", text: words || "—" });
      if (stamp.umbrella) named.append(element("span", { className: "muted", text: " (has variants)" }));
      if (missingName.has(stamp.stampId)) named.classList.add("gap-name");
      row.append(named);

      for (const condition of sheet.conditions) {
        const cell = element("td", { className: "num" });
        const text = priceText(stamp, condition.name);
        if (missingPrice.get(stamp.stampId)?.has(condition.name)) {
          cell.append(element("span", { className: "chip gap", text: "missing" }));
        } else {
          cell.textContent = text;
          if (stamp.prices.find((price) => price.condition === condition.name)?.rolledUp) cell.classList.add("muted");
        }
        row.append(cell);
      }

      const holds = element("td", { className: "held" });
      const held = heldText(stamp);
      if (held !== "") holds.append(element("span", { className: "chip held", text: held }));
      else if (onChecklistGap.has(stamp.stampId)) holds.append(element("span", { className: "chip missing", text: "missing" }));
      else holds.textContent = "—";
      row.append(holds);
      return row;
    })
  );

  const foot = [
    sheet.edition ? `Prices: ${sheet.edition.name}, as recorded.` : "No primary catalogue edition for this area, so no prices.",
    "A variant sits under its stamp.",
    "“missing” under You hold = a gap in a checklist.",
  ];
  full.querySelector(".foot")!.textContent = foot.join(" ");
}

function drawPanels(sheet: IssueSheet): void {
  const groups = gapGroups(sheet);
  const total = gapTotal(sheet);
  const toFix = full.querySelector<HTMLElement>("#to-fix")!;
  toFix.querySelector("h2")!.textContent = `To fix · ${total}`;
  toFix
    .querySelector(".groups")!
    .replaceChildren(
      ...(groups.length > 0
        ? groups.map((group) =>
            element("div", { className: "group" }, element("p", { text: group.title }), element("p", { className: "muted small", text: group.items.join(", ") }))
          )
        : [element("p", { className: "muted", text: "Nothing is missing." })])
    );
  toFix.querySelector<HTMLButtonElement>("[data-do=fix]")!.textContent = `Ask Claude to fix all ${total}`;

  const lists = full.querySelector<HTMLElement>("#checklists")!;
  lists.hidden = sheet.checklists.length === 0;
  lists.querySelector(".lists")!.replaceChildren(
    ...sheet.checklists.map((checklist) =>
      element(
        "div",
        { className: "group" },
        element(
          "p",
          { className: "between" },
          element("span", { text: checklist.type === "specialised" ? `${checklist.name} (specialised)` : checklist.name }),
          element("b", { text: `${checklist.held} / ${checklist.required}` })
        ),
        element("p", {
          className: "muted small",
          text: checklist.missing.length > 0 ? `Missing: ${checklist.missing.map((stamp) => stamp.label).join(", ")}` : "Complete.",
        })
      )
    )
  );
}

function drawFull(sheet: IssueSheet): void {
  full.querySelector(".title")!.textContent = issueTitle(sheet);
  full.querySelector(".meta")!.textContent = metaLine(sheet);
  full.querySelector<HTMLElement>("[data-do=app]")!.hidden = sheet.url === undefined;
  drawTable(sheet);
  drawPanels(sheet);
}

async function main(): Promise<void> {
  let sheet: IssueSheet | null = null;
  const pictures = new Map<string, ViewPicture>();
  /** Stamps whose pictures were asked for already, so a second opening asks for nothing twice. */
  const asked = new Set<string>();
  let expanded = false;

  const place = (batch: ReadonlyMap<string, ViewPicture>) => {
    for (const [key, picture] of batch) {
      pictures.set(key, picture);
      for (const frame of root.querySelectorAll<HTMLElement>(`[data-picture="${CSS.escape(key)}"]`)) {
        if (frame.querySelector("img")) continue;
        const image = element("img");
        image.src = picture.src;
        image.alt = "";
        frame.append(image);
      }
    }
  };

  const fetchPictures = async (host: ViewHost, stampIds: readonly string[]) => {
    const refs = stampIds.filter((id) => !asked.has(id)).map(pictureRef);
    for (const ref of refs) asked.add(ref.id);
    if (refs.length === 0) return;
    try {
      await loadPictures(host.call, refs, { maxEdge: THUMBNAIL_EDGE, onBatch: place });
    } catch (error) {
      say(`The pictures did not load: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const showMode = (host: ViewHost) => {
    const mode = host.app.getHostContext()?.displayMode;
    const wide = mode === "fullscreen" || expanded;
    root.dataset.mode = wide ? "full" : "inline";
    if (!sheet) return;
    card.hidden = wide;
    full.hidden = !wide;
    full.querySelector<HTMLElement>("[data-do=close]")!.textContent = mode === "fullscreen" ? "Back to the conversation" : "Back to the card";
    place(pictures);
    if (wide) void fetchPictures(host, sheet.stamps.filter((stamp) => stamp.picture).map((stamp) => stamp.stampId));
  };

  const draw = (host: ViewHost, answer: ToolAnswer) => {
    sheet = readSheet(answer.data);
    if (!sheet) {
      card.hidden = true;
      full.hidden = true;
      say(answer.text.split("\n\n")[0] || "The sheet could not be read.");
      return;
    }
    say("");
    drawCard(sheet);
    drawFull(sheet);
    for (const button of root.querySelectorAll<HTMLButtonElement>("[data-do=fix]")) {
      button.disabled = gapTotal(sheet) === 0;
    }
    showMode(host);
    void fetchPictures(
      host,
      sheet.stamps
        .slice(0, CARD_THUMBNAILS)
        .filter((stamp) => stamp.picture)
        .map((stamp) => stamp.stampId)
    );
  };

  // A result may arrive during the handshake, before `host` is ours to draw with: it waits here.
  const early: { host: ViewHost | null; answer: ToolAnswer | null } = { host: null, answer: null };
  const host = await connectView("issue-sheet", {
    onInput: () => say("Reading the issue…"),
    onResult: (answer) => {
      if (early.host) draw(early.host, answer);
      else early.answer = answer;
    },
    onCancelled: () => say("The call was stopped."),
  });
  early.host = host;
  if (early.answer) draw(host, early.answer);

  host.app.onhostcontextchanged = (context) => {
    applyHostContext(context);
    showMode(host);
  };

  root.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-do]");
    if (!button || !sheet) return;
    const action = button.dataset.do;
    if (action === "open") {
      const modes = host.app.getHostContext()?.availableDisplayModes ?? [];
      if (modes.includes("fullscreen")) {
        host.app.requestDisplayMode({ mode: "fullscreen" }).then(() => showMode(host), () => {
          expanded = true;
          showMode(host);
        });
      } else {
        expanded = true;
        showMode(host);
      }
    } else if (action === "close") {
      expanded = false;
      if (host.app.getHostContext()?.displayMode === "fullscreen") {
        host.app.requestDisplayMode({ mode: "inline" }).then(() => showMode(host), () => showMode(host));
      } else {
        showMode(host);
      }
    } else if (action === "app" && sheet.url) {
      void host.app.openLink({ url: sheet.url });
    } else if (action === "fix") {
      const buttons = root.querySelectorAll<HTMLButtonElement>("[data-do=fix]");
      for (const each of buttons) each.disabled = true;
      host.app
        .sendMessage({ role: "user", content: [{ type: "text", text: fixMessage(sheet) }] })
        .then((result) => {
          if (result.isError) throw new Error("The conversation did not take the message.");
          for (const each of buttons) each.textContent = "Asked Claude to fix";
        })
        .catch((error: unknown) => {
          for (const each of buttons) each.disabled = false;
          say(error instanceof Error ? error.message : String(error));
        });
    }
  });
}

void main();
