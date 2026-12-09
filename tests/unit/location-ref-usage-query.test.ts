import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { locationRefUsageQueryOptions } from "@/app/c/[collectionSlug]/shared/location-ref-usage-query";

// #2944 — storing copies on strip S2-1-6 and opening Store again at once offered S2-1-6 under
// *Next ref*: the reopened dialog was handed the reading from before the filing, kept fresh by the
// app's 30-second default. What is pinned here is that a dialog opened after another one closed
// starts from nothing and reads the location as it is now.

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function serve(suggestion: string, highest: string) {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(
      JSON.stringify({ refs: [], highest, suggestion, scheme: null }),
      {
        status: 200,
      },
    );
  }) as typeof fetch;
  return () => calls;
}

/** The app's own defaults (`query-provider.tsx`), which is where the 30 seconds came from. */
function appClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, refetchOnWindowFocus: false },
    },
  });
}

/** Mounts a dialog's read until it has an answer, and returns the answer and the unmount. */
async function openDialog(client: QueryClient) {
  const observer = new QueryObserver(
    client,
    locationRefUsageQueryOptions("col", "loc"),
  );
  const firstRender = observer.getOptimisticResult(
    client.defaultQueryOptions(locationRefUsageQueryOptions("col", "loc")),
  );
  const unsubscribe = observer.subscribe(() => {});
  await client
    .fetchQuery(locationRefUsageQueryOptions("col", "loc"))
    .catch(() => {});
  await new Promise((r) => setTimeout(r, 0));
  return {
    firstRender,
    settled: observer.getCurrentResult(),
    close: unsubscribe,
  };
}

describe("a filing dialog's read of the location's refs", () => {
  it("is never answered from the dialog opened before it", async () => {
    const client = appClient();
    serve("S2-1-6", "S2-1-5");
    const first = await openDialog(client);
    assert.equal(first.settled.data?.suggestion, "S2-1-6");
    first.close();
    // The copies are stored on S2-1-6 and the dialog is opened again straight away.
    await new Promise((r) => setTimeout(r, 0));
    const calls = serve("S2-1-7", "S2-1-6");
    const second = await openDialog(client);
    assert.equal(
      second.firstRender.data,
      undefined,
      "opens on Reading…, not on the old strip",
    );
    assert.equal(second.settled.data?.suggestion, "S2-1-7");
    assert.equal(second.settled.data?.highest, "S2-1-6");
    assert.ok(calls() >= 1);
    second.close();
  });

  it("is dropped from the cache once no dialog shows it", async () => {
    const client = appClient();
    serve("S2-1-6", "S2-1-5");
    const dialog = await openDialog(client);
    dialog.close();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(
      client
        .getQueryCache()
        .find({ queryKey: ["location-ref-usage", "col", "loc"] }),
      undefined,
    );
  });

  it("asks for nothing until a location is chosen", () => {
    assert.equal(locationRefUsageQueryOptions("col", "").enabled, false);
  });
});
