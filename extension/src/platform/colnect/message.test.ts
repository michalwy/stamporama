import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import {
  colnectComposeLink,
  fillColnectComposeForm,
  findColnectComposeForm,
  isColnectComposeUrl,
  matchesColnectCompose,
} from "./message";

// The private message to a Colnect buyer (#2919). The form below is the shape read on 2026-12-09 on
// the owner's account (nothing typed or sent): phpBB's `#postform`, Colnect's prefilled subject and
// `[tr]` line, a recipient, and three submit buttons. Filling it must fire no `submit` and no `click`.

const ASK = encodeURIComponent(btoa(JSON.stringify({ to_uid: "252271", mode: "trans", trans: "hOSzs" })));
const COMPOSE_URL = `https://colnect.com/en/forums/ucp.php?i=pm&mode=compose&ask=${ASK}`;

const COMPOSE = `
<form id="postform" method="post" action="./ucp.php?i=pm&amp;mode=compose">
  <input type="text" name="username_list" id="username_list" value="">
  <input type="submit" name="add_to" value="Add">
  <button type="submit" name="remove_u[252271]">Remove</button>
  <input type="hidden" name="address_list[u][252271]" value="to">
  <input type="text" name="subject" id="subject" value="Transaction hOSzs">
  <textarea name="message" id="message">I have a question about [tr]hOSzs[/tr]
</textarea>
  <input type="submit" name="save" value="Save draft">
  <input type="submit" name="preview" value="Preview">
  <input type="submit" name="post" value="Submit">
</form>`;

function doc(html: string): Document {
  return parseHTML(`<!doctype html><html><body>${html}</body></html>`).document as unknown as Document;
}

const BODY = "Hello,\n\nChoose here:\nhttps://stamporama.example/s/abc\n\nBest regards";

describe("Colnect compose page (#2919)", () => {
  it("recognises the compose page and the compose address the Assistant may open", () => {
    assert.equal(matchesColnectCompose(COMPOSE_URL), true);
    assert.equal(matchesColnectCompose("https://colnect.com/en/forums/ucp.php?i=pm&mode=view"), false);
    assert.equal(isColnectComposeUrl(COMPOSE_URL), true);
    assert.equal(isColnectComposeUrl(COMPOSE_URL.replace("https:", "http:")), false);
    assert.equal(isColnectComposeUrl(COMPOSE_URL.replace("colnect.com", "evil.example")), false);
    assert.equal(isColnectComposeUrl("https://colnect.com/en/forums/ucp.php?i=pm&mode=compose"), false);
  });

  it("writes the message, keeps Colnect's transaction link and subject, and sends nothing", () => {
    const d = doc(COMPOSE);
    const form = findColnectComposeForm(d);
    assert.ok(form);
    const fired: string[] = [];
    form.addEventListener("submit", () => fired.push("submit"));
    for (const button of Array.from(form.querySelectorAll("button, input[type=submit]"))) {
      button.addEventListener("click", () => fired.push("button click"));
    }
    d.addEventListener("click", () => fired.push("click"));

    assert.equal(fillColnectComposeForm(form, BODY), true);
    const message = form.querySelector("textarea") as HTMLTextAreaElement;
    assert.equal(message.value, `${BODY}\n\n[tr]hOSzs[/tr]`);
    assert.equal((form.querySelector("#subject") as HTMLInputElement).value, "Transaction hOSzs");
    assert.deepEqual(fired, []);
  });

  it("writes a subject only into an empty field", () => {
    const d = doc(COMPOSE.replace('value="Transaction hOSzs"', 'value=""'));
    const form = findColnectComposeForm(d)!;
    fillColnectComposeForm(form, BODY);
    assert.equal((form.querySelector("#subject") as HTMLInputElement).value, "Transaction hOSzs");
  });

  it("knows no form without a recipient, a subject or the message box", () => {
    assert.equal(findColnectComposeForm(doc(COMPOSE.replace(/<input type="hidden"[^>]*>/, ""))), null);
    assert.equal(findColnectComposeForm(doc(COMPOSE.replace(/<input type="text" name="subject"[^>]*>/, ""))), null);
    assert.equal(findColnectComposeForm(doc("<form><input name=subject></form>")), null);
  });

  it("finds the transaction page's own message link for this transaction only", () => {
    const page = doc(
      `<a href="/en/forums/ucp.php?i=pm&amp;mode=compose&amp;ask=${encodeURIComponent(btoa(JSON.stringify({ to_uid: "1", mode: "trans", trans: "other" })))}">other</a>` +
        `<a href="/en/forums/ucp.php?i=pm&amp;mode=compose&amp;ask=${ASK}">Send a message</a>`
    );
    const url = colnectComposeLink(page, "https://colnect.com/en/transaction/show/id/hOSzs", "hOSzs");
    assert.ok(url);
    assert.equal(isColnectComposeUrl(url), true);
    assert.match(url, /^https:\/\/colnect\.com\/en\/forums\/ucp\.php\?/);
    assert.equal(colnectComposeLink(page, "https://colnect.com/en/transaction/show/id/x", "nope"), null);
  });
});
