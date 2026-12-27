import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { Bucket } from "../fixtures/outside/bucket";
import { Collector, Installation, freePort, until, wait, type Copy } from "./fixtures/installation";

// Two copies that serve pages and two that do background work, on one database and one bucket, each
// with a disk of its own (#3460; ADR-0094). Each step of it has tests of its own; what is seen here is
// that they hold together in the processes an installation really runs. A person's requests reach any
// copy, as they do behind a proxy.

describe("an installation of several copies (#3460)", () => {
  let bucket: Bucket;
  let installation: Installation;
  let a: Copy;
  let b: Copy;
  let collector: Collector;
  let metricsPort: number;

  before(async () => {
    bucket = await new Bucket().open();
    installation = await Installation.create("several", { ...bucket.env, STAMPORAMA_ALLOW_REGISTRATION: "true" });
    await installation.migrate();
    metricsPort = await freePort();
    [a, b] = await Promise.all([installation.web("web a", { STAMPORAMA_METRICS_PORT: String(metricsPort) }), installation.web("web b"), installation.worker("worker 1")]);
    await Promise.all(installation.copies.map((copy) => copy.untilReady()));
    collector = await Collector.signUp(installation, a);
  });

  after(async () => {
    await installation?.end();
    bucket?.close();
  });

  const workers = () => installation.copies.filter((copy) => copy.name.startsWith("worker") && !copy.ended);

  /** The card scans there are, and the runs of the worker that made them. */
  const scansPrepared = () =>
    installation.one<{ sheets: number; runs: number; failed: number }>(
      `select (select count(*)::int from scan_sheet) as sheets, count(*)::int as runs, (count(*) filter (where outcome <> 'ok'))::int as failed
       from background_job_run where job = 'scan-upload-worker'`
    );

  it("connects as its own database role, whichever copy it is", async () => {
    for (const copy of installation.copies) await until(`${copy.name} says as whom`, () => copy.connectedAs() !== null);
    assert.deepEqual(new Set(installation.copies.map((copy) => copy.connectedAs())), new Set([installation.role]));
    assert.deepEqual(await installation.accounts(), [installation.role]);
  });

  it("counts its MCP calls on a port of its own where it is given one, and there alone", async () => {
    // The route that counts and the start that opens the port are built apart (#3695), which only a built app shows.
    const metrics = async () => (await fetch(`http://127.0.0.1:${metricsPort}/metrics`)).text();
    const refused = /^mcp_requests_refused_total\{reason="no-token"\} (\d+)$/m;
    assert.equal(refused.exec(await metrics())?.[1], "0");
    for (const copy of [a, b]) assert.equal((await copy.ask("/api/mcp", { method: "POST", body: "{}" })).status, 401);
    assert.equal(refused.exec(await metrics())?.[1], "1");
    assert.doesNotMatch(await (await a.ask("/metrics")).text(), /mcp_requests/);
    assert.doesNotMatch(b.log, /\[metrics\]/);
  });

  it("counts a limit together", async () => {
    // Twenty a minute for one address, wherever they arrive.
    const confirm = async (copy: Copy) => {
      const response = await copy.ask("/api/s/nobody/confirm", { method: "POST", headers: { "x-forwarded-for": "203.0.113.7" } });
      return response.status;
    };
    const allowed = await Promise.all(Array.from({ length: 20 }, (_, i) => confirm(i % 2 ? a : b)));
    assert.deepEqual(new Set(allowed), new Set([404]));
    assert.deepEqual([await confirm(a), await confirm(b)], [429, 429]);
  });

  it("shows in one copy how far the work in another has got", async () => {
    const { db } = installation;
    await db.query(`insert into collection_area (id, name, "collectionId") values ('area', 'Poland', 'c')`);
    await db.query(`insert into stamp_condition (id, name, abbreviation, "sortOrder", "collectionId") values ('mnh', 'Mint', 'MNH', 0, 'c')`);
    await db.query(`insert into platform (id, name, "platformCurrency", "collectionId") values ('platform', 'Colnect', 'PLN', 'c')`);
    await db.query(`insert into stamp (id, "stampNo", name, "issuedYear", "collectionId") values ('stamp', 1, 'Stamp', 1960, 'c')`);
    await db.query(`insert into stamp_collection_area ("stampId", "collectionAreaId", "isPrimary") values ('stamp', 'area', true)`);
    await db.query(
      `insert into item (id, "itemNo", "stampId", "conditionId", "forSale", "deliveryState", "collectionId")
       select 'item' || n, n, 'stamp', 'mnh', true, 'delivered', 'c' from generate_series(1, 5) n`
    );
    const query = "platformId=platform&mode=singles&packaging=multi&ids=item1,item2,item3,item4,item5";
    const { fingerprint } = await collector.json<{ fingerprint: object }>(a, `/api/collections/c/offers/generator?${query}`);
    const progress = async (copy: Copy) =>
      (await collector.json<{ progress: { step: string } | null }>(copy, "/api/collections/c/offers/generator/progress?run=generation-1")).progress;

    // The pass cannot write its offers while this is open, so it is seen on its way.
    await db.query("begin");
    await db.query("lock table offer in share mode");
    const pass = collector.act<{ status: string }>(a, "/c/c/inventory", "generateOffersAction", ["c", query, fingerprint, "generation-1"]);
    await until("the other copy tells how far it is", async () => (await progress(b)) !== null).finally(() => db.query("commit"));
    assert.equal((await pass).status, "success");
    assert.equal(await progress(b), null);
    assert.ok((await installation.one<{ n: number }>("select count(*)::int as n from offer")).n > 0);
  });

  it("finishes in one copy a connection begun in another", async () => {
    const settings = "/c/c/settings";
    const application = { clientId: "id", clientSecret: "secret", sandbox: false, applicationName: "" };
    assert.deepEqual(await collector.act(a, settings, "saveAllegroCredentialsAction", ["c", application]), { status: "success" });
    const { url } = await collector.act<{ url: string }>(a, settings, "startAllegroCodeFlowAction", ["c"]);
    const state = new URL(url).searchParams.get("state");

    const back = await collector.ask(b, `/api/allegro/callback?state=${state}&code=the-code`);
    assert.equal(new URL(back.headers.get("location")!).searchParams.get("allegro"), "connected");
    assert.deepEqual(await collector.act(a, settings, "testAllegroConnectionAction", ["c"]), {
      status: "success",
      detail: "Allegro answered as collector.",
    });
  });

  it("puts together a card scan whose parts reached both copies, and begins as soon as it is asked", async () => {
    // Without a wake the worker looks every five seconds, so six in a row at once are no accident.
    for (let i = 1; i <= 6; i++) {
      const { id, parts } = await collector.sendCard(() => [a, b]);
      assert.ok(parts > 4, `${parts} parts`);
      await installation.prepared(id);
      // A run is written down, and the parts are deleted, just after the scan counts as prepared.
      await until("the run is written down", async () => (await scansPrepared()).runs === i);
      const { waited } = await installation.one<{ waited: number }>(
        `select extract(epoch from (select max("startedAt") from background_job_run where job = 'scan-upload-worker') - "queuedAt")::float8 as waited
         from scan_upload where id = $1`,
        [id]
      );
      assert.ok(waited >= 0 && waited < 1.5, `begun ${waited} s after it was queued`);
    }
    assert.ok(bucket.written.some((name) => name.startsWith("staging/")), "the parts went by way of the bucket");
    await until("the parts are gone", () => ![...bucket.objects.keys()].some((name) => name.startsWith("staging/")));
  });

  it("has a large photo made, and a card cut, by a worker while the copy that was asked waits", async () => {
    const made = () =>
      installation.one<{ runs: number; failed: number }>(
        `select count(*)::int as runs, (count(*) filter (where outcome <> 'ok'))::int as failed
         from background_job_run where job = 'picture-job-worker'`
      );
    // More than the 10 MB Next lets through where the proxy runs, and more than one read of a socket.
    const photo = await sharp(randomBytes(4200 * 3150 * 3), { raw: { width: 4200, height: 3150, channels: 3 } })
      .jpeg({ quality: 95 })
      .toBuffer();
    assert.ok(photo.length > 11_000_000, `${photo.length} bytes`);
    const staged = await collector.json<{ id: string; width: number }>(a, "/api/collections/c/photos/uploads", {
      method: "POST",
      headers: { "content-type": "image/jpeg" },
      body: new Uint8Array(photo),
    });
    assert.equal(staged.width, 2500);
    const { width } = await installation.one<{ width: number }>(`select original_width as width from photo_upload where id = $1`, [staged.id]);
    assert.equal(width, 4200);
    await until("the run is written down", async () => (await made()).runs === 1);

    const { id } = await installation.one<{ id: string }>(`select id from scan_sheet order by "createdAt" limit 1`);
    const cut = await collector.act<{ status: string; result: { created: number } }>(b, "/c/c/purchases", "commitCutAction", [
      "c",
      id,
      [{ x: 100, y: 100, w: 300, h: 400 }, { x: 600, y: 100, w: 300, h: 400 }],
    ]);
    assert.deepEqual([cut.status, cut.result?.created], ["success", 2], JSON.stringify(cut));
    await until("the run is written down", async () => (await made()).runs === 2);
    assert.equal((await made()).failed, 0);
  });

  it("prepares somebody else's card scan in a second worker while the first has one in hand", async () => {
    await (await installation.worker("worker 2")).untilReady();
    const neighbour = await Collector.signUp(installation, b, "d");
    let letGo = () => {};
    // A process prepares one scan at a time, and the first of these cannot be put together yet.
    bucket.held = { prefix: "staging/", until: new Promise<void>((resolve) => (letGo = resolve)) };
    try {
      const mine = await collector.sendCard(() => [a, b]);
      const statusOf = async (id: string) =>
        (await installation.one<{ status: string }>("select status from scan_upload where id = $1", [id])).status;
      await until("a worker has it in hand", async () => (await statusOf(mine.id)) === "preparing");
      bucket.held.prefix = `staging/${mine.id}/`;
      await installation.prepared((await neighbour.sendCard(() => [a, b])).id);
      assert.equal(await statusOf(mine.id), "preparing");
      letGo();
      await installation.prepared(mine.id);
    } finally {
      letGo();
      bucket.held = null;
    }
    await until("both runs are written down", async () => (await scansPrepared()).runs === 8);
  });

  it("spreads one collection's listing photos over the workers there are, with one added and one stopped under load", async () => {
    const { db } = installation;
    const scan = await sharp({ create: { width: 120, height: 160, channels: 3, background: "#2878c8" } }).jpeg().toBuffer();
    const offers = Array.from({ length: 5 }, (_, i) => `offer${i + 1}`);
    for (const [i, offer] of offers.entries()) {
      const [item, scanned] = [`for ${offer}`, `photos/c/scan of ${offer}`];
      bucket.objects.set(`${scanned}/full.jpg`, { bytes: scan, type: "image/jpeg" });
      await db.query(
        `insert into item (id, "itemNo", "stampId", "conditionId", "forSale", "deliveryState", "collectionId") values ($1, $2, 'stamp', 'mnh', true, 'delivered', 'c')`,
        [item, 100 + i]
      );
      await db.query(
        `insert into photo (id, "itemId", role, "storageBackend", "storageKey", mime, width, height, "sizeBytes") values ($1, $1, 'front', 'gcs', $2, 'image/jpeg', 120, 160, $3)`,
        [item, scanned, scan.length]
      );
      await db.query(
        `insert into offer (id, "collectionId", "offerNo", "platformId", price, currency, "collageRows", "collageColumns", "collageGapPercent", "collageBackground", "collageLabelPercent")
         values ($1, 'c', $2, 'platform', 9, 'PLN', 1, 1, 0, '#ffffff', 0)`,
        [offer, 100 + i]
      );
      await db.query(`insert into offer_set (id, "offerId") values ($1, $1)`, [offer]);
      await db.query(`insert into offer_set_item ("offerSetId", "itemId") values ($1, $2)`, [offer, item]);
    }
    const count = async (status: string) =>
      (await installation.one<{ n: number }>(`select count(*)::int as n from offer_photo_generation where status = $1 and "offerId" = any($2)`, [status, offers])).n;
    let letGo = () => {};
    // A process makes the photos of one offer at a time, and gets no further than the scans.
    bucket.held = { prefix: "photos/c/scan of ", until: new Promise<void>((resolve) => (letGo = resolve)) };
    try {
      for (const offer of offers) {
        assert.deepEqual(await collector.act(a, "/c/c/offers", "generateOfferPhotosAction", ["c", offer]), { status: "success" });
      }
      await until("each worker has one in hand", async () => (await count("running")) === 2);
      await (await installation.worker("worker 3")).untilReady();
      await until("the one that was added has one too", async () => (await count("running")) === 3);
      // It gets half a minute to finish, and cannot.
      await workers()[0].stop();
      assert.equal(await count("running"), 2, "what it had is back in the queue, and nobody has a second one");
      assert.equal(await count("queued"), 3);
    } finally {
      letGo();
      bucket.held = null;
    }
    await until("every offer has its photos", async () => (await count("ready")) === offers.length);
    const made = await installation.one<{ photos: number; offers: number }>(
      `select count(*)::int as photos, count(distinct "offerId")::int as offers from photo where "offerId" = any($1)`,
      [offers]
    );
    assert.deepEqual(made, { photos: offers.length, offers: offers.length });
    const runs = () => installation.one<{ n: number }>(`select count(*)::int as n from background_job_run where job = 'offer-photo-worker'`);
    await until("every run is written down", async () => (await runs()).n >= offers.length);
    assert.equal((await runs()).n, offers.length);
  });

  it("does a job once, and does it again after its worker was killed in the middle of it", async () => {
    const { outside, db } = installation;
    const [first, other] = workers();
    await other.stop();
    outside.holdMail = true;
    await db.query(`insert into mail_message (id, "collectionId", subject, text) values ('m', 'c', 'held', 't')`);
    await until("the worker sends it", () => outside.mail.length === 1);

    const second = await (await installation.worker("worker 4")).untilReady();
    await until("the second one works too", second.hasTheWork);
    await wait(5_000);
    assert.equal(outside.mail.length, 1, "and leaves the first one's job alone");

    outside.holdMail = false;
    await first.stop("SIGKILL");
    await until("the second worker sends it again", () => outside.mail.length === 2, 60_000);
    // The provider sees one message: the repeat goes under the same key.
    assert.equal(outside.mail[1].idempotencyKey, outside.mail[0].idempotencyKey);
    await until("it counts as sent", async () => {
      const { status } = await installation.one<{ status: string }>("select status from mail_message where id = 'm'");
      return status === "sent";
    });
  });

  it("is updated copy by copy under load, and nobody notices", async () => {
    let serving = [a, b];
    let over = false;
    const problems: string[] = [];
    let pages = 0;
    const people = Array.from({ length: 4 }, async (_, person) => {
      for (let turn = person; !over; turn++) {
        const copy = serving[turn % serving.length];
        const answer = await collector.ask(copy, "/c/c/purchases").then(
          async (response) => (await response.arrayBuffer(), response.status),
          (error) => String(error.cause ?? error)
        );
        if (answer !== 200) problems.push(`${copy.name}: ${answer}`);
        pages++;
      }
    });
    const cards: string[] = [];
    const scanning = (async () => {
      while (!over) cards.push((await collector.sendCard(() => serving)).id);
    })();
    scanning.catch(() => {});

    // The workers: the new one works beside the old one before that goes, twice over.
    let [old] = workers();
    for (const name of ["worker 5", "worker 6"]) {
      const next = await (await installation.worker(name)).untilReady();
      await until(`${name} works`, next.hasTheWork, 10_000);
      await old.stop();
      old = next;
    }
    // Those that serve: out of the proxy's sight first, then stopped, with requests still in hand.
    for (const [i, name] of ["web c", "web d"].entries()) {
      const next = await (await installation.web(name)).untilReady();
      const gone = serving[0];
      serving = [serving[1], next];
      // What was sent to it before that has reached it by now, and is not all answered yet.
      await wait(100);
      await gone.stop();
      assert.ok(gone.ended, `${name} takes the place of copy ${i + 1}`);
    }
    over = true;
    await Promise.all([...people, scanning]);

    assert.deepEqual(problems, []);
    assert.ok(pages > 50 && cards.length > 5, `${pages} pages, ${cards.length} scans`);
    for (const id of cards) await installation.prepared(id);
    // Each was prepared once: no run was repeated by the next worker, and none broke off.
    const all = cards.length + 8;
    await until("every run is written down", async () => (await scansPrepared()).runs >= all);
    assert.deepEqual(await scansPrepared(), { sheets: all, runs: all, failed: 0 });
  });
});
