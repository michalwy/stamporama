// The sales-to-handle view (#3240): the open sales, oldest first, and what each waits for — as
// `show_sales_to_handle` answers it — with tabs *All / Waiting on buyer / Waiting on you*.
//
// **Read-only** (#1949): no sale moves from here. Each row opens the sale in Stamporama, where every
// step is taken. The step's words are `saleNextStepWords`, the same function the tool's text uses.

import "../shared/base.css";
import "./style.css";
import { connectView, type ToolAnswer, type ViewHost } from "../shared/host";
import {
  saleNextStepWords,
  type SaleToHandle,
  type SaleWaitingOn,
  type SalesToHandleView,
} from "../../src/lib/agent-api/sale-view-reads";

const VIEW = "sales-to-handle";

type Tab = "all" | SaleWaitingOn;

const root = document.querySelector<HTMLElement>("#sales")!;

let host: ViewHost | undefined;
let view: SalesToHandleView | undefined;
let tab: Tab = "all";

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

function money(amount: string, currency: string): string {
  try {
    return new Intl.NumberFormat(host?.app.getHostContext()?.locale, { style: "currency", currency }).format(
      Number(amount)
    );
  } catch {
    return `${amount} ${currency}`;
  }
}

function isView(data: Readonly<Record<string, unknown>>): boolean {
  return typeof data.total === "number" && Array.isArray(data.sales);
}

async function openLink(url: string): Promise<void> {
  const status = document.querySelector<HTMLElement>("#status");
  try {
    const result = await host?.app.openLink({ url });
    if (result?.isError && status) status.textContent = `Claude did not open the link. It is ${url}`;
  } catch {
    if (status) status.textContent = `Claude did not open the link. It is ${url}`;
  }
}

function tabButton(id: Tab, label: string, count: number): HTMLButtonElement {
  const node = element("button", id === tab ? "tab selected" : "tab");
  node.type = "button";
  node.setAttribute("role", "tab");
  node.setAttribute("aria-selected", String(id === tab));
  node.append(element("span", "", label), element("span", "count", String(count)));
  node.addEventListener("click", () => {
    tab = id;
    draw();
  });
  return node;
}

function row(sale: SaleToHandle, now: Date): HTMLTableRowElement {
  const line = element("tr");
  line.append(element("td", "sale-no", `S-${sale.saleNo}`));
  const who = element("td", "who");
  who.append(element("span", "", sale.buyer ?? "no buyer"), element("span", "muted", ` · ${sale.platform}`));
  line.append(who);
  line.append(element("td", "sets", `${sale.sets} ${sale.sets === 1 ? "set" : "sets"}`));
  line.append(element("td", "total", money(sale.total, sale.currency)));
  const step = element("td", "step");
  step.append(element("span", `pill ${sale.nextStep.waitingOn} ${sale.nextStep.step}`, saleNextStepWords(sale, now)));
  line.append(step);
  const open = element("td", "open");
  if (sale.url !== null) {
    const link = element("button", "link", "↗ Open in Stamporama");
    link.type = "button";
    link.addEventListener("click", () => void openLink(sale.url!));
    open.append(link);
  }
  line.append(open);
  return line;
}

function draw(): void {
  if (view === undefined) return;
  const now = new Date();
  const head = element("header", "head");
  const title = element("h1");
  title.append(
    element("strong", "", `${view.total} open ${view.total === 1 ? "sale" : "sales"}`),
    element("span", "muted", " · oldest first")
  );
  const tabs = element("div", "tabs");
  tabs.setAttribute("role", "tablist");
  tabs.append(
    tabButton("all", "All", view.sales.length),
    tabButton("buyer", "Waiting on buyer", view.waitingOnBuyer),
    tabButton("you", "Waiting on you", view.waitingOnYou)
  );
  head.append(title, tabs);

  const parts: HTMLElement[] = [head];
  const shown = view.sales.filter((sale) => tab === "all" || sale.nextStep.waitingOn === tab);
  if (shown.length === 0) {
    parts.push(
      element(
        "p",
        "empty muted",
        view.total === 0 ? "No open sales: nothing waits on the buyer or on you." : "Nothing here."
      )
    );
  } else {
    const table = element("table");
    const headRow = element("tr");
    for (const name of ["Sale", "Buyer · marketplace", "Lines", "Total", "Next step", ""]) {
      headRow.append(element("th", "", name));
    }
    table.append(element("thead"), element("tbody"));
    table.tHead!.append(headRow);
    for (const sale of shown) table.tBodies[0].append(row(sale, now));
    parts.push(table);
  }
  if (view.sales.length < view.total) {
    parts.push(element("p", "muted", `The oldest ${view.sales.length} of ${view.total} are shown.`));
  }
  parts.push(
    element(
      "p",
      "foot muted",
      "Read-only: the assistant never moves a sale through payment, packing or shipping. Each row opens the sale in Stamporama."
    )
  );
  const status = element("p", "status");
  status.id = "status";
  status.setAttribute("role", "status");
  parts.push(status);
  root.replaceChildren(...parts);
}

function show(answer: ToolAnswer): void {
  if (!isView(answer.data)) {
    root.replaceChildren(element("p", "status", answer.text || "The sales could not be read."));
    return;
  }
  view = answer.data as unknown as SalesToHandleView;
  draw();
}

async function main(): Promise<void> {
  host = await connectView(VIEW, {
    onResult: show,
    onCancelled: () => {
      const status = document.querySelector<HTMLElement>("#status");
      if (status) status.textContent = "The call was stopped.";
    },
  });
  draw();
}

void main();
