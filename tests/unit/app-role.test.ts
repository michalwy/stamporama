import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scramVerifier } from "../../scripts/migrate/app-role";
import { appRoleAccess } from "../../src/lib/platform/app-role";

// Which role is the app's own, and how to connect as it (#3474, ADR-0095 decision 7). What the step does
// with it is in `tests/integration/app-role.test.ts`.

const DATABASE_URL = "postgresql://owner:s3cret-word@db.example:6432/stamps?sslmode=disable";
const access = (env: Record<string, string>) => appRoleAccess({ DATABASE_URL, ...env });

describe("the app's own database role", () => {
  it("is named after the database, on the same server with the same settings", () => {
    const { role, url, password, chosen } = access({});
    assert.equal(role, "stamps_app");
    assert.equal(chosen, false);
    assert.equal(url, `postgresql://stamps_app:${password}@db.example:6432/stamps?sslmode=disable`);
  });

  it("has the name the installation gives it, whatever is in it", () => {
    const { role, url, chosen } = access({ STAMPORAMA_APP_DATABASE_ROLE: " my app@home " });
    assert.equal(role, "my app@home");
    assert.equal(chosen, true);
    assert.equal(decodeURIComponent(new URL(url).username), "my app@home");
  });

  it("has a password that comes from the migrating role's and is not it", () => {
    const { password } = access({});
    assert.equal(access({}).password, password, "the same each time");
    assert.match(password!, /^[\w-]{43}$/);
    const others = [
      access({ DATABASE_URL: DATABASE_URL.replace("s3cret-word", "another") }),
      access({ DATABASE_URL: DATABASE_URL.replace("/stamps", "/stamps2"), STAMPORAMA_APP_DATABASE_ROLE: "stamps_app" }),
      access({ STAMPORAMA_APP_DATABASE_ROLE: "another" }),
    ];
    assert.equal(new Set([password, ...others.map((other) => other.password)]).size, 4);
  });

  it("is the one in a connection string of its own, before a name", () => {
    const byHand = "postgresql://mine:pw@db.example/stamps";
    assert.deepEqual(access({ STAMPORAMA_APP_DATABASE_URL: byHand, STAMPORAMA_APP_DATABASE_ROLE: "x" }), {
      role: "mine",
      url: byHand,
      password: null,
      chosen: true,
    });
    assert.equal(access({ STAMPORAMA_APP_DATABASE_URL: "", STAMPORAMA_APP_DATABASE_ROLE: "" }).role, "stamps_app");
  });

  it("reads the forms of a connection string `pg` reads", () => {
    const socket = access({ DATABASE_URL: "postgresql:///stamps?host=/run/postgresql&user=owner&password=word" });
    const query = new URL(socket.url).searchParams;
    assert.deepEqual([query.get("user"), query.get("password"), query.get("host")], ["stamps_app", socket.password, "/run/postgresql"]);
    assert.equal(access({ DATABASE_URL: "postgresql://owner:word@db" }).role, "owner_app", "the database is the user's name");
  });

  it("says what is wrong with a setting and never what is in it", () => {
    const wrong = (env: Record<string, string>, says: RegExp) =>
      assert.throws(
        () => access(env),
        (error: Error) => {
          assert.match(error.message, says);
          assert.doesNotMatch(JSON.stringify(error, Object.getOwnPropertyNames(error)), /hush/);
          return true;
        },
      );
    wrong({ DATABASE_URL: "postgresql://owner:hush@db:port/stamps" }, /^DATABASE_URL is not a connection string/);
    wrong({ DATABASE_URL: "postgresql://owner:hush%zz@db/stamps" }, /^DATABASE_URL has a %/);
    wrong({ DATABASE_URL: "postgresql://owner@db/stamps" }, /no password/);
    wrong({ STAMPORAMA_APP_DATABASE_URL: "app:hush@db" }, /^STAMPORAMA_APP_DATABASE_URL (is not|names no)/);
    wrong({ STAMPORAMA_APP_DATABASE_URL: "postgresql://:hush@db/stamps" }, /names no user/);
    wrong({ STAMPORAMA_APP_DATABASE_ROLE: "é".repeat(32) }, /longer than the 63 bytes/);
  });

  // The example of RFC 7677: with its salt and password the exchange shown there succeeds.
  it("reaches the server as the verifier PostgreSQL would store", () => {
    assert.equal(
      scramVerifier("pencil", Buffer.from("W22ZaJ0SNY7soEsUEjb6gQ==", "base64")),
      "SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=",
    );
  });
});
