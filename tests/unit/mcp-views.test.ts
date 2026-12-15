import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VIEW_DECLARATIONS, VIEW_URI_PREFIX, declaredView, viewUri } from "../../src/lib/agent-api/views";
import {
  MAX_VIEW_PICTURES,
  MAX_VIEW_PICTURE_EDGE,
  MIN_VIEW_PICTURE_EDGE,
  VIEW_PICTURES_TOOL,
  VIEW_PICTURE_BUDGET_CHARS,
  base64Length,
  fitsPictureBudget,
  viewPictureKey,
  viewPictureRefs,
  viewPicturesSummary,
  type ViewPictureRef,
} from "../../src/lib/agent-api/view-picture-reads";
import { answerOf, refusalSentence, type ToolAnswer } from "../../mcp-views/shared/answers";
import { loadPictures } from "../../mcp-views/shared/pictures";

// **The views the app serves, and what every view shares (#3237, ADR-0091).** The protocol is in
// `agent-api-mcp-views.test.ts` and the build in `mcp-view-build.test.ts`; this is the rest of what
// has no need of a database: the list of views against the folders, the arithmetic of the pictures
// tool, and the two view-side helpers that touch no DOM.

const root = fileURLToPath(new URL("../..", import.meta.url));
const viewsDirectory = path.join(root, "mcp-views");

describe("the views the app serves", () => {
  it("declares exactly the views that have a folder to be built from", () => {
    const folders = readdirSync(viewsDirectory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(path.join(viewsDirectory, entry.name, "index.html")))
      .map((entry) => entry.name)
      .sort();
    assert.deepEqual(VIEW_DECLARATIONS.map((declaration) => declaration.name).sort(), folders);
    assert.ok(!folders.includes("shared"), "shared/ holds what views import and is not one");
    assert.ok(existsSync(path.join(viewsDirectory, "shared", "host.ts")));
  });

  it("names, titles and describes each view, and asks no sandbox domain", () => {
    const names = new Set<string>();
    for (const declaration of VIEW_DECLARATIONS) {
      assert.match(declaration.name, /^[a-z][a-z0-9-]*$/, declaration.name);
      assert.ok(!names.has(declaration.name), `${declaration.name} is declared twice`);
      names.add(declaration.name);
      assert.ok(declaration.title.trim().length > 0, declaration.name);
      assert.ok(declaration.description.trim().length > 0, declaration.name);
      assert.ok(!("domain" in (declaration.sandbox ?? {})), declaration.name);
    }
  });

  it("addresses a view as ui://stamporama/<folder>", () => {
    assert.equal(VIEW_URI_PREFIX, "ui://stamporama/");
    assert.equal(viewUri("auction-review"), "ui://stamporama/auction-review");
    assert.equal(new URL(viewUri("auction-review")).toString(), viewUri("auction-review"));
    assert.deepEqual(
      declaredView({ name: "sheet", title: "Issue sheet", description: "An issue, as a sheet." }, "<!doctype html>"),
      { uri: "ui://stamporama/sheet", name: "Issue sheet", description: "An issue, as a sheet.", html: "<!doctype html>" }
    );
    const sandbox = { permissions: { clipboardWrite: {} } };
    assert.deepEqual(
      declaredView({ name: "sales", title: "Sales", description: "Sales.", sandbox }, "<!doctype html>").sandbox,
      sandbox
    );
  });

  it("keeps the built module out of git and builds it before whatever reads it", () => {
    assert.match(readFileSync(path.join(root, ".gitignore"), "utf8"), /^src\/generated\/mcp-views\.ts$/m);
    const scripts = (JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { scripts: Record<string, string> })
      .scripts;
    for (const before of ["prebuild", "predev", "pretypecheck", "pretest:integration", "postinstall"]) {
      assert.match(scripts[before] ?? "", /build-mcp-views|views:build/, `${before} does not build the views`);
    }
    // The Dockerfile's dependency stage has no `scripts/`; an unguarded call there fails the install.
    assert.match(scripts.postinstall, /if \[ -f scripts\/build-mcp-views\.ts \]/);
    // And `scripts/static-checks.sh` builds them before it runs lint, typecheck and build at once.
    const staticChecks = readFileSync(path.join(root, "scripts", "static-checks.sh"), "utf8");
    assert.ok(
      staticChecks.indexOf("build-mcp-views") > 0 &&
        staticChecks.indexOf("build-mcp-views") < staticChecks.indexOf('names=(lint typecheck build)'),
      "the views are built in the serial prelude"
    );
  });
});

describe("the arithmetic of get_view_pictures", () => {
  it("asks for small pictures, a screenful at a time", () => {
    assert.equal(VIEW_PICTURES_TOOL, "get_view_pictures");
    assert.equal(MAX_VIEW_PICTURES, 24);
    assert.equal(MAX_VIEW_PICTURE_EDGE, 200);
    assert.ok(MIN_VIEW_PICTURE_EDGE < MAX_VIEW_PICTURE_EDGE);
    // Under what a host hands over as a tool's answer, with room for the JSON around the pictures.
    assert.ok(VIEW_PICTURE_BUDGET_CHARS <= 130_000);
  });

  it("orders what a call names by kind, each once", () => {
    assert.deepEqual(viewPictureRefs({ stamps: ["s2", "s1", "s2"], copies: ["c1"], offers: ["o1", "o1"] }), [
      { kind: "stamp", id: "s2" },
      { kind: "stamp", id: "s1" },
      { kind: "copy", id: "c1" },
      { kind: "offer", id: "o1" },
    ]);
    assert.deepEqual(viewPictureRefs({ stamps: [], copies: [], offers: [] }), []);
    // The same id under two kinds is two things.
    assert.equal(viewPictureRefs({ stamps: ["x"], copies: ["x"], offers: ["x"] }).length, 3);
    assert.equal(viewPictureKey({ kind: "copy", id: "c1" }), "copy:c1");
  });

  it("reckons base64 as it is written", () => {
    for (const bytes of [0, 1, 2, 3, 4, 5, 6, 1000, 8191]) {
      assert.equal(base64Length(bytes), Buffer.alloc(bytes).toString("base64").length, String(bytes));
    }
  });

  it("stops at the budget, and never before the first picture", () => {
    assert.equal(fitsPictureBudget(0, VIEW_PICTURE_BUDGET_CHARS, 0), true);
    assert.equal(fitsPictureBudget(0, VIEW_PICTURE_BUDGET_CHARS * 3, 0), true, "one picture always goes");
    assert.equal(fitsPictureBudget(VIEW_PICTURE_BUDGET_CHARS - 10, 10, 5), true);
    assert.equal(fitsPictureBudget(VIEW_PICTURE_BUDGET_CHARS - 10, 11, 5), false);
  });

  it("says in words what a reader without a view would otherwise not learn", () => {
    assert.match(viewPicturesSummary({ pictures: 1, withoutPicture: 0, remaining: 0 }), /^1 thumbnail for a view\./);
    assert.match(
      viewPicturesSummary({ pictures: 9, withoutPicture: 2, remaining: 13 }),
      /^9 thumbnails for a view, 2 with no picture, 13 left to ask for again\./
    );
    assert.match(viewPicturesSummary({ pictures: 0, withoutPicture: 0, remaining: 0 }), /not in this text/);
  });
});

describe("what a view reads of a tool's answer", () => {
  it("takes the structured content, and the text beside it", () => {
    assert.deepEqual(
      answerOf({ content: [{ type: "text", text: "Two lots." }], structuredContent: { lots: 2 } }),
      { data: { lots: 2 }, text: "Two lots." }
    );
  });

  it("reads the text as the answer when a tool sends no structured content", () => {
    assert.deepEqual(answerOf({ content: [{ type: "text", text: '{"total":3}' }] }), {
      data: { total: 3 },
      text: '{"total":3}',
    });
    // Not an object, not JSON, nothing at all: no data, and no throw.
    assert.deepEqual(answerOf({ content: [{ type: "text", text: "[1,2]" }] }).data, {});
    assert.deepEqual(answerOf({ content: [{ type: "text", text: "plain words" }] }).data, {});
    assert.deepEqual(answerOf({}), { data: {}, text: "" });
    assert.deepEqual(answerOf({ structuredContent: ["not", "an", "object"] }).data, {});
    // Pictures between the text blocks are skipped, and the text keeps its order.
    assert.equal(
      answerOf({ content: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }] }).text,
      "a\nb"
    );
  });

  it("shows a person the sentence of a refusal and not the JSON after it", () => {
    const refusal =
      '"offers" names an offer this collection does not have: "o9". Send ids from this collection\'s own answers; nothing was read.\n\n{"error":{"code":"not_found"}}';
    assert.equal(
      refusalSentence(refusal),
      '"offers" names an offer this collection does not have: "o9". Send ids from this collection\'s own answers; nothing was read.'
    );
    assert.equal(refusalSentence("Just the sentence."), "Just the sentence.");
    assert.match(refusalSentence(""), /did not say why/);
  });
});

describe("loading a view's pictures", () => {
  const refs = (kind: ViewPictureRef["kind"], count: number, from = 0): ViewPictureRef[] =>
    Array.from({ length: count }, (_unused, index) => ({ kind, id: `${kind}-${from + index}` }));

  /** A stand-in for the tool: every stamp and copy has a picture, offers have none. */
  function tool(options: { perAnswer?: number } = {}) {
    const calls: Record<string, unknown>[] = [];
    const call = async (name: string, input: Readonly<Record<string, unknown>> = {}): Promise<ToolAnswer> => {
      assert.equal(name, VIEW_PICTURES_TOOL);
      calls.push({ ...input });
      const asked = viewPictureRefs({
        stamps: (input.stamps as string[] | undefined) ?? [],
        copies: (input.copies as string[] | undefined) ?? [],
        offers: (input.offers as string[] | undefined) ?? [],
      });
      const pictured = asked.filter((ref) => ref.kind !== "offer");
      const answered = pictured.slice(0, options.perAnswer ?? pictured.length);
      return {
        text: "",
        data: {
          pictures: answered.map((ref) => ({ ...ref, mimeType: "image/webp", data: "AAAA", widthPx: 120, heightPx: 200 })),
          withoutPicture: asked.filter((ref) => ref.kind === "offer"),
          remaining: pictured.slice(answered.length),
        },
      };
    };
    return { call, calls };
  }

  it("asks once for a screenful and files each picture as a data: address", async () => {
    const { call, calls } = tool();
    const pictures = await loadPictures(call, [...refs("stamp", 2), ...refs("copy", 1), ...refs("offer", 1)]);
    assert.deepEqual(calls, [{ stamps: ["stamp-0", "stamp-1"], copies: ["copy-0"], offers: ["offer-0"] }]);
    assert.deepEqual([...pictures.keys()], ["stamp:stamp-0", "stamp:stamp-1", "copy:copy-0"]);
    assert.deepEqual(pictures.get("copy:copy-0"), { src: "data:image/webp;base64,AAAA", widthPx: 120, heightPx: 200 });
    assert.equal(pictures.has("offer:offer-0"), false, "what has no picture is simply absent");
  });

  it("asks in calls of at most the tool's limit, and names each thing once", async () => {
    const { call, calls } = tool();
    const wanted = [...refs("stamp", MAX_VIEW_PICTURES + 6), ...refs("stamp", 3)];
    const pictures = await loadPictures(call, wanted);
    assert.equal(calls.length, 2);
    assert.equal((calls[0].stamps as string[]).length, MAX_VIEW_PICTURES);
    assert.equal((calls[1].stamps as string[]).length, 6);
    assert.equal(pictures.size, MAX_VIEW_PICTURES + 6);
  });

  it("asks again for what an answer left out, and tells the view as each answer arrives", async () => {
    const { call, calls } = tool({ perAnswer: 4 });
    const batches: number[] = [];
    const pictures = await loadPictures(call, refs("copy", 10), {
      maxEdge: 96,
      onBatch: (arrived) => batches.push(arrived.size),
    });
    assert.equal(pictures.size, 10);
    assert.deepEqual(batches, [4, 4, 2]);
    assert.deepEqual(
      calls.map((sent) => (sent.copies as string[]).length),
      [10, 6, 2]
    );
    assert.ok(calls.every((sent) => sent.max_edge === 96));
  });

  it("stops when an answer gives nothing and leaves everything, rather than asking for ever", async () => {
    const { call, calls } = tool({ perAnswer: 0 });
    const pictures = await loadPictures(call, refs("stamp", 3));
    assert.equal(pictures.size, 0);
    assert.equal(calls.length, 1);
  });

  it("asks nothing for nothing, and lets a refusal through", async () => {
    const { call, calls } = tool();
    assert.equal((await loadPictures(call, [])).size, 0);
    assert.equal(calls.length, 0);
    await assert.rejects(
      () =>
        loadPictures(async () => {
          throw new Error("This collection does not have that stamp.");
        }, refs("stamp", 1)),
      /does not have that stamp/
    );
  });

  it("ignores what is not a picture of something it asked about", async () => {
    const pictures = await loadPictures(
      async () => ({
        text: "",
        data: {
          pictures: [
            { kind: "stamp", id: "stamp-0", mimeType: "image/webp", data: "AAAA" },
            { kind: "album", id: "a1", mimeType: "image/webp", data: "AAAA" },
            { kind: "stamp", id: "stamp-1" },
            "nonsense",
          ],
          remaining: [{ kind: "stamp", id: "never-asked" }],
        },
      }),
      refs("stamp", 2)
    );
    assert.deepEqual([...pictures.keys()], ["stamp:stamp-0"]);
    assert.deepEqual(pictures.get("stamp:stamp-0"), { src: "data:image/webp;base64,AAAA", widthPx: 0, heightPx: 0 });
  });
});
