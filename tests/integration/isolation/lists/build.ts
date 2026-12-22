// Small words the lists are written in (#3461). Pure, like the lists.
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Ask } from "./types";

/** Arguments that are ids and nothing else: `ids("collection", "sale")`. */
export const ids =
  (...rows: readonly string[]) =>
  ({ id }: Ask): readonly unknown[] =>
    rows.map((row) => id(row));

/** The collection's id alone, which is what most settings lists are asked with. */
export const collection = ids("collection");

/** A form as a dialog sends one. */
export function form(fields: Readonly<Record<string, string | Blob | readonly string[]>>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    for (const one of Array.isArray(value) ? value : [value]) data.append(name, one as string);
  }
  return data;
}

/** What the caller types into a text field. */
export const TYPED = "typed by the caller";

/** A small picture, as a file the caller picks. */
export const picture = (): File =>
  new File(
    [
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAMAAABpA6zvAAAAA1BMVEWqiGYkHjNCAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQ4jWNgGAWjYBSMguEAAATOAAE9WQaqAAAAAElFTkSuQmCC",
        "base64"
      ),
    ],
    "typed.png",
    { type: "image/png" }
  );

/** A list as Colnect exports one. */
export const colnectList = (): File =>
  new File([readFileSync(path.join(process.cwd(), "tests/fixtures/colnect/own-wish-list.csv"), "utf8")], "own-wish-list.csv", {
    type: "text/csv",
  });
