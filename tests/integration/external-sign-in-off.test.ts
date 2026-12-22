import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Browser, configureInstallation } from "./fixtures/external-installation";

// An installation that sets nothing about where accounts come from (#3479, ADR-0096 decision 1): it
// has none of what an external provider adds. That its own accounts work as they did is what every
// other suite says, because all of them run without the setting.

describe("without an external provider", () => {
  configureInstallation({});

  after(async () => {
    const { prisma } = await import("../../src/lib/db");
    await prisma.$disconnect();
  });

  it("has nothing at the addresses a sign-in there uses", async () => {
    for (const address of ["/sign-in/start", "/sign-in/switch"]) {
      assert.match((await new Browser().open(address)).words, /^404 /, address);
    }
    assert.equal((await new Browser().send("GET", "/api/auth/callback/oidc?code=x&state=y")).status, 302);
    for (const address of ["/sign-in/refused", "/signed-out"]) {
      assert.equal((await new Browser().open(address)).trail[1], "/sign-in", address);
    }
  });

  it("keeps its own sign-in page, password endpoints and sessions", async () => {
    const place = await new Browser().open("/sign-in");
    assert.equal(place.path, "/sign-in");
    const { auth } = await import("../../src/lib/auth");
    assert.equal(auth.options.emailAndPassword?.enabled, true);
    assert.equal(auth.options.disabledPaths, undefined);
    assert.equal(auth.options.secret, process.env.BETTER_AUTH_SECRET, "so sessions made before go on");
    const answer = await new Browser().send("POST", "/api/auth/sign-in/email", {
      email: "nobody@external-sign-in-off.example.com",
      password: "not the password",
    });
    assert.equal(answer.status, 401);
  });
});
