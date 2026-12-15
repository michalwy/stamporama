// Builds one MCP view into one self-contained HTML document (#3237, ADR-0091).
//
// A view is a folder: `index.html`, the document, and the script it names. A host draws a view in a
// sandboxed frame whose default content policy allows nothing from outside — no script, no style
// sheet, no picture, no request — and a view here asks for no exception, so **everything it needs
// has to be in the one file**: the script and every module it imports as one inline `<script>`, the
// style sheets those modules import as one inline `<style>`.
//
// The document says where its script is the way any page does:
//
//     <script type="module" src="./main.ts"></script>
//
// and that one tag is replaced by the bundle. There is no second convention to learn and nothing to
// keep in step: the entry is the file the document names.
//
// **A library, with no I/O beyond reading the view's folder.** `scripts/build-mcp-views.ts` writes
// the views the app serves into a generated module; `tests/unit/mcp-view-build.test.ts` builds a
// fixture view with the same function and never writes anything. Both get the same document.

import { build, type Message } from "esbuild";
import { readFile } from "node:fs/promises";
import path from "node:path";

/** The one tag a view's document must carry: its entry module, beside the document. */
const ENTRY_TAG = /<script type="module" src="\.\/([A-Za-z0-9_.-]+)"><\/script>/g;

/** The browsers a view has to run in are the hosts' own, all current. */
const VIEW_TARGET = "es2022";

export class ViewBuildError extends Error {}

function describe(messages: readonly Message[]): string {
  return messages
    .map((message) => {
      const at = message.location ? ` (${message.location.file}:${message.location.line})` : "";
      return `${message.text}${at}`;
    })
    .join("; ");
}

/**
 * Whatever in a built document would be **loaded from somewhere else**, each as a short description.
 * Empty for a document that is self-contained.
 *
 * It reads the three parts of a document separately, because each loads in its own way: the markup
 * through elements and attributes, a style sheet through `@import` and `url()`, a module through
 * `import`. A `data:` address is the document's own bytes and a `#fragment` its own element, so
 * neither counts.
 *
 * **What it does not judge is a request a script makes while running** — `fetch`, a socket. Nothing
 * static can, and it is not what holds a view to its own file: the host's content policy is, and a
 * view that declares no `csp` is allowed no connection at all. This is the check that the *build*
 * put everything in the file.
 */
export function externalReferences(html: string): string[] {
  const found: string[] = [];
  const scripts: string[] = [];
  const styles: string[] = [];

  // Inline scripts and styles are lifted out first, so their text is not read as markup.
  let markup = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi, (_all, attributes: string, body: string) => {
    if (/\bsrc\s*=/i.test(attributes)) found.push(`a script loaded by address: <script${attributes}>`);
    scripts.push(body);
    return "";
  });
  markup = markup.replace(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi, (_all, body: string) => {
    styles.push(body);
    return "";
  });

  for (const tag of markup.match(/<(?:link|iframe|frame|object|embed|base|script|style)\b[^>]*>/gi) ?? []) {
    found.push(`an element that loads or redirects: ${tag}`);
  }
  for (const tag of markup.match(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh[^>]*>/gi) ?? []) {
    found.push(`a redirect: ${tag}`);
  }
  const addressed = /\b(src|srcset|href|poster|data|action|formaction|background|ping|manifest)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  for (const match of markup.matchAll(addressed)) {
    const value = (match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (value === "" || value.startsWith("#") || /^data:/i.test(value)) continue;
    found.push(`an address in the markup: ${match[1]}="${value}"`);
  }
  for (const match of markup.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    styles.push(match[1] ?? match[2] ?? "");
  }

  for (const style of styles) {
    if (/@import\b/i.test(style)) found.push("a style sheet imported by address (@import)");
    for (const match of style.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\)/gi)) {
      const value = (match[1] ?? match[2] ?? match[3] ?? "").trim();
      if (value === "" || value.startsWith("#") || /^data:/i.test(value)) continue;
      found.push(`an address in a style sheet: url(${value})`);
    }
  }

  for (const script of scripts) {
    // What a bundle that still imports something looks like. A dynamic `import()` of a computed
    // address cannot be told from one that is never reached, so every one counts.
    if (/(?:^|[;}\s])import\s*(?:[\w${},*\s]+from\s*)?["'][^"']+["']/.test(script)) {
      found.push("a module imported by address (import … from)");
    }
    if (/(?:^|[^\w$.])import\s*\(/.test(script)) found.push("a module imported while running (import())");
  }
  return found;
}

/**
 * The view in `directory`, built: its `index.html` with the entry module and its style sheets
 * bundled, minified and written into the document itself.
 *
 * It throws a `ViewBuildError` for anything that would make the document wrong rather than emit it:
 * no entry tag or several, an import that cannot be bundled, a warning from the bundler, text in the
 * bundle that would end its own element early, or — last — anything `externalReferences` finds.
 */
export async function buildViewHtml(directory: string): Promise<string> {
  const documentPath = path.join(directory, "index.html");
  let document: string;
  try {
    document = await readFile(documentPath, "utf8");
  } catch {
    throw new ViewBuildError(`A view needs an index.html: none at ${documentPath}`);
  }
  if (!/^<!doctype html>/i.test(document)) {
    throw new ViewBuildError(`${documentPath} must start with <!doctype html>`);
  }
  const entries = [...document.matchAll(ENTRY_TAG)];
  if (entries.length !== 1) {
    throw new ViewBuildError(
      `${documentPath} must name its entry module exactly once, as <script type="module" src="./main.ts"></script>; found ${entries.length}`
    );
  }
  if (!/<\/head>/i.test(document)) {
    throw new ViewBuildError(`${documentPath} needs a <head>, where the styles are written`);
  }
  const entry = path.join(directory, entries[0][1]);

  let result;
  try {
    result = await build({
      entryPoints: [entry],
      bundle: true,
      format: "esm",
      platform: "browser",
      target: VIEW_TARGET,
      minify: true,
      legalComments: "none",
      // Nothing is written: the outputs are read below. `outdir` only names them.
      write: false,
      outdir: path.join(directory, ".built"),
      entryNames: "view",
      logLevel: "silent",
    });
  } catch (error) {
    const errors = (error as { errors?: Message[] }).errors;
    throw new ViewBuildError(
      `The view in ${directory} does not bundle: ${errors ? describe(errors) : String(error)}`
    );
  }
  // A warning here is a dynamic import the bundler could not follow or a module it had to guess at —
  // either way a document that may not be whole.
  if (result.warnings.length > 0) {
    throw new ViewBuildError(`The view in ${directory} bundles with warnings: ${describe(result.warnings)}`);
  }

  let script = "";
  let style = "";
  for (const file of result.outputFiles) {
    if (file.path.endsWith(".js")) script += file.text;
    else if (file.path.endsWith(".css")) style += file.text;
    else throw new ViewBuildError(`The view in ${directory} produced a file that cannot be inlined: ${file.path}`);
  }
  // The bundler writes `<\/script` and `<\/style` for these, so they are not expected — and a
  // document that ended its own script early would run the rest of the bundle as markup.
  if (/<\/script/i.test(script) || /<!--/.test(script)) {
    throw new ViewBuildError(`The bundled script of ${directory} contains "</script" or "<!--", which cannot be inlined`);
  }
  if (/<\/style/i.test(style)) {
    throw new ViewBuildError(`The bundled styles of ${directory} contain "</style", which cannot be inlined`);
  }

  // Replaced with functions: a bundle is full of `$&` and `$1`, which a replacement *string* expands.
  let html = document.replace(ENTRY_TAG, () => `<script type="module">${script}</script>`);
  if (style !== "") html = html.replace(/<\/head>/i, () => `<style>${style}</style></head>`);

  const outside = externalReferences(html);
  if (outside.length > 0) {
    throw new ViewBuildError(`The view in ${directory} is not self-contained: ${outside.join("; ")}`);
  }
  return html;
}
