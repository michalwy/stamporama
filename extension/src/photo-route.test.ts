import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { build } from "esbuild";
import { parseHTML } from "linkedom";
import { PHOTO_CAPABLE_ATTRIBUTE, PHOTO_ELEMENT_ID } from "./core/colnect-photo-handoff";

// **The picture's whole route through the built scripts** (#3794): the instance page's, the worker's and
// the Colnect page's, each in a world of its own with Chrome's messaging between them. Every part had its
// own tests and the picture still never arrived, because nothing registered the Colnect page's listener:
// what is under test here is that each script, as it is loaded, answers the next.

type Listener = (msg: unknown, sender: unknown, sendResponse: (r: unknown) => void) => unknown;

const src = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const bundles = build({
  entryPoints: {
    background: src("./background/index.ts"),
    content: src("./content/index.ts"),
    instance: src("./content/instance.ts"),
  },
  outdir: "unused",
  write: false,
  bundle: true,
  format: "iife",
  target: "chrome110",
  platform: "browser",
  logLevel: "silent",
  // `build.mjs`'s own two settings without which these do not build.
  loader: { ".png": "dataurl" },
  define: { __DEV_BUILD__: "false" },
}).then(({ outputFiles }) => (name: string) => outputFiles.find((f) => f.path.endsWith(`${name}.js`))!.text);

/** The parts of `chrome` the route does not use: any call answers nothing. */
function inert(known: Record<string, unknown> = {}): unknown {
  return new Proxy(function () {}, {
    get: (_t, key) => (key in known ? known[key as string] : key === "then" ? undefined : inert()),
    apply: () => Promise.resolve(undefined),
  });
}

/** Chrome's rule for a message: the first answer wins, and where listeners are there but none of them
 *  takes the message, the sender is answered with nothing. */
function deliver(listeners: Listener[], msg: unknown): Promise<unknown> {
  if (listeners.length === 0) return Promise.reject(new Error("Receiving end does not exist."));
  return new Promise((resolve) => {
    const kept = [...listeners].map((l) => l(structuredClone(msg), { tab: { id: 1 } }, resolve));
    if (!kept.includes(true)) resolve(undefined);
  });
}

function world(html: string, url: string, chrome: unknown, fetch: unknown = undefined) {
  const { window, document } = parseHTML(html) as unknown as { window: Record<string, unknown>; document: Document };
  const globals: Record<string, unknown> = {
    document,
    chrome,
    fetch,
    location: new URL(url),
    MutationObserver: window.MutationObserver,
    DOMParser: window.DOMParser,
    addEventListener() {},
    console,
    URL,
    AbortSignal,
    DOMException,
    setTimeout,
    clearTimeout,
  };
  globals.window = globals.self = globals;
  const context = vm.createContext(globals);
  return { document, run: (code: string) => vm.runInContext(code, context) };
}

/** One question from the page's node, and what was asked of Colnect on the way. */
async function askForPicture(colnectId: string, answer: () => { status: number; body: string }) {
  const code = await bundles;
  const workerListeners: Listener[] = [];
  const colnectListeners: Listener[] = [];
  const fetched: string[] = [];
  const toWorker = {
    getManifest: () => ({ version: "1.0.0" }),
    sendMessage: (msg: unknown) => deliver(workerListeners, msg),
  };

  const colnect = world(
    "<!doctype html><html><head></head><body></body></html>",
    "https://colnect.com/en",
    inert({
      runtime: inert({ ...toWorker, onMessage: { addListener: (l: Listener) => colnectListeners.push(l) } }),
    }),
    async (path: string) => {
      fetched.push(path);
      const { status, body } = answer();
      return { status, ok: status < 400, text: async () => body };
    }
  );
  const instance = world(
    "<!doctype html><html><head></head><body></body></html>",
    "https://stamps.example/c/main",
    inert({ runtime: inert({ ...toWorker, onMessage: { addListener() {} } }) })
  );
  const worker = world(
    "<html></html>",
    "https://worker.example/",
    inert({
      runtime: inert({ onMessage: { addListener: (l: Listener) => workerListeners.push(l) } }),
      storage: inert({ local: inert({ get: async () => ({}) }) }),
      tabs: inert({
        query: async () => [{ id: 7, status: "complete", url: "https://colnect.com/en" }],
        sendMessage: (_tab: number, msg: unknown) => deliver(colnectListeners, msg),
      }),
      // A tab opened before the Assistant was: the script arrives with the worker's own injection.
      scripting: inert({ executeScript: async () => colnect.run(code("content")) }),
    })
  );
  worker.run(code("background"));
  instance.run(code("instance"));

  const { document } = instance;
  assert.ok(document.documentElement.hasAttribute(PHOTO_CAPABLE_ATTRIBUTE));
  const node = document.createElement("div");
  node.id = PHOTO_ELEMENT_ID;
  node.textContent = JSON.stringify({ v: 1, requestId: "r1", task: { colnectId } });
  document.body.appendChild(node);

  for (let i = 0; i < 200 && !node.hasAttribute("data-photo-state"); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return {
    fetched,
    request: node.getAttribute("data-photo-request"),
    state: node.getAttribute("data-photo-state"),
    url: node.getAttribute("data-photo-url"),
    variants: node.getAttribute("data-photo-variants"),
    message: node.getAttribute("data-photo-message"),
  };
}

describe("a stamp's Colnect picture, from the page's question to its answer (#3794)", () => {
  it("arrives from a Colnect tab that has read nothing before, for one page read", async () => {
    const body = `<html><head></head><body><div id="item_full_top"><div id="item_pics_row"><div class="item_z_pic"><img data-src="//i.colnect.net/f/5914/599/Eagle.jpg" src="data:image/gif;base64,R0lGOD"></div></div><div id="item_full_details"><dl><dt></dt><dd class="minor_variants_dd"><a><strong>Minor variant of #136748</strong></a></dd></dl></div></div></body></html>`;
    assert.deepEqual(await askForPicture("873427", () => ({ status: 200, body })), {
      fetched: ["/en/stamps/stamp/873427"],
      request: "r1",
      state: "done",
      url: "https://i.colnect.net/f/5914/599/Eagle.jpg",
      variants: '{"variants":false,"minorVariants":0,"minorVariantOf":"136748"}',
      message: "",
    });
  });

  it("says that what the page tells of variants could not be read, which is not the same as none (#3812)", async () => {
    const body = `<html><head></head><body><div id="item_full_top"><div id="item_pics_row"></div></div></body></html>`;
    const res = await askForPicture("873427", () => ({ status: 200, body }));
    assert.equal(res.state, "done");
    assert.equal(res.variants, "null");
  });

  it("says that Colnect challenged the browser, and asks no second time", async () => {
    const body = "<html><head><title>Human Challenge</title></head><body>You have made many suspicious requests</body></html>";
    const res = await askForPicture("873427", () => ({ status: 200, body }));
    assert.equal(res.state, "challenged");
    assert.equal(res.url, null);
    assert.equal(res.variants, null);
    assert.equal(res.fetched.length, 1);
  });

  it("says what went wrong when Colnect does not answer with the stamp's page", async () => {
    const res = await askForPicture("873427", () => ({ status: 404, body: "<html><body>Not here</body></html>" }));
    assert.equal(res.state, "error");
    assert.match(res.message ?? "", /HTTP 404/);
  });
});
