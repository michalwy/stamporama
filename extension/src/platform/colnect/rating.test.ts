import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseHTML } from "linkedom";
import {
  fillColnectRatingForm,
  findColnectRatingForm,
  readColnectSellerRating,
} from "./rating";

// The buyer rating on a Colnect transaction page (#2788). The form below is the shape served on
// 2026-12-04 on the owner's live transaction, read without submitting anything.
//
// The one outcome that must never happen is a rating sent without the collector pressing Colnect's
// own button: a Colnect marketplace rating is public and cannot be changed once given. So the fill is
// asserted to fire no `submit`, no `click`, and to leave the submit buttons alone.

function page(ratingBySeller = '<a href="#rate">Rate now</a>', withForm = true): Document {
  const form = withForm
    ? `
      <h3>Rate the buyer</h3>
      <form action="/en/transaction/comment/id/hOQMH" method="post">
        <fieldset>
          <div class="form-field _t-trans-cmt-rating">
            <h4>Rating <span class="warning">*</span></h4>
            <ul class="box-list _bl-clickable _bl-radio-list radio_list" data-act="radio">
              <li class="_bl-c _bl-radio"><input name="transaction_comment[rating]" type="radio" value="1" id="transaction_comment_rating_1"><div class="method_detail">Positive</div></li>
              <li class="_bl-c _bl-radio"><input name="transaction_comment[rating]" type="radio" value="0" id="transaction_comment_rating_0"><div class="method_detail">Neutral</div></li>
              <li class="_bl-c _bl-radio"><input name="transaction_comment[rating]" type="radio" value="-1" id="transaction_comment_rating_-1"><div class="method_detail">Negative</div></li>
            </ul>
          </div>
          <h4>Add comment</h4>
          <textarea name="transaction_comment[comment]" maxlength="4000"></textarea>
        </fieldset>
        <button type="submit" name="save">Save</button>
        <button type="submit" name="cancel">Cancel</button>
      </form>`
    : "";
  return parseHTML(`<!doctype html><html><body>
    <h1>Transactions › Transaction #hOQMH</h1>
    <h3>Rating by seller</h3><div>${ratingBySeller}</div>
    <h3>Rating by buyer</h3><div>-</div>
    ${form}
  </body></html>`).document;
}

function checkedValue(doc: Document): string | null {
  const checked = Array.from(doc.querySelectorAll("input")).find(
    (input) => (input as HTMLInputElement).checked
  );
  return checked?.getAttribute("value") ?? null;
}

describe("findColnectRatingForm (#2788)", () => {
  it("finds the form that carries all three ratings and the comment", () => {
    const form = findColnectRatingForm(page());
    assert.ok(form);
    assert.equal(form.getAttribute("action"), "/en/transaction/comment/id/hOQMH");
  });

  it("finds nothing where the page offers no form", () => {
    assert.equal(findColnectRatingForm(page(undefined, false)), null);
  });

  it("finds nothing where the form is not the one it knows", () => {
    const doc = page();
    doc.querySelector('input[value="-1"]')?.remove();
    assert.equal(findColnectRatingForm(doc), null);
    const other = page();
    other.querySelector("textarea")?.remove();
    assert.equal(findColnectRatingForm(other), null);
  });
});

describe("fillColnectRatingForm (#2788)", () => {
  it("selects the rating and writes the comment, and submits nothing", () => {
    const doc = page();
    const form = findColnectRatingForm(doc);
    assert.ok(form);

    const fired: string[] = [];
    form.addEventListener("submit", () => fired.push("submit"));
    for (const button of Array.from(doc.querySelectorAll("button"))) {
      button.addEventListener("click", () => fired.push("button click"));
    }
    doc.addEventListener("click", () => fired.push("click"));

    const ok = fillColnectRatingForm(form, {
      rating: "positive",
      comment: "Smooth transaction and prompt payment. Thank you!",
    });

    assert.equal(ok, true);
    assert.equal(checkedValue(doc), "1");
    assert.equal(
      (doc.querySelector("textarea") as HTMLTextAreaElement).value,
      "Smooth transaction and prompt payment. Thank you!"
    );
    assert.deepEqual(fired, []);
  });

  it("selects exactly one rating, the one proposed", () => {
    const doc = page();
    const form = findColnectRatingForm(doc)!;
    fillColnectRatingForm(form, { rating: "negative", comment: "x" });
    fillColnectRatingForm(form, { rating: "neutral", comment: "y" });
    assert.equal(checkedValue(doc), "0");
    const checked = Array.from(doc.querySelectorAll("input")).filter(
      (input) => (input as HTMLInputElement).checked
    );
    assert.equal(checked.length, 1);
  });

  it("keeps the comment within Colnect's 4000 characters", () => {
    const doc = page();
    fillColnectRatingForm(findColnectRatingForm(doc)!, { rating: "positive", comment: "a".repeat(5000) });
    assert.equal((doc.querySelector("textarea") as HTMLTextAreaElement).value.length, 4000);
  });
});

describe("readColnectSellerRating (#2788)", () => {
  it("reads no rating while the page offers to rate", () => {
    assert.equal(readColnectSellerRating(page()), null);
  });

  it("reads the page's own word when the rating is given", () => {
    assert.equal(readColnectSellerRating(page("Positive Smooth transaction.", false)), "Positive");
    assert.equal(readColnectSellerRating(page("<b>neutral</b> slow payment", false)), "Neutral");
  });

  it("reads a rating drawn as an icon from its alt or title, or its class", () => {
    assert.equal(
      readColnectSellerRating(page('<img alt="Negative" src="x.png"> never paid', false)),
      "Negative"
    );
    assert.equal(
      readColnectSellerRating(page('<span class="rating_positive"></span> Thanks', false)),
      "Positive"
    );
  });

  it("does not read the buyer's rating of the seller", () => {
    const doc = parseHTML(`<!doctype html><html><body>
      <h3>Rating by seller</h3><div>-</div>
      <h3>Rating by buyer</h3><div>Positive Great seller</div>
    </body></html>`).document;
    assert.equal(readColnectSellerRating(doc), null);
  });
});
