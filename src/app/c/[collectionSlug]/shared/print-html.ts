/**
 * Print a document of its own (#3722), not the page: a sheet with a size the page does not have — an
 * envelope — set in its own `@page`. It is written into a frame nobody sees, and the frame is taken away
 * once it was printed or given up.
 *
 * The document holds no script, and everything typed in it was escaped where it was built
 * (`printDocumentHtml`). It is made here and goes nowhere: nothing is fetched and nothing is sent.
 */
export function printHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    // Laid out, but out of sight: some browsers print nothing from a frame that is not displayed.
    Object.assign(frame.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
    frame.onload = () => {
      const page = frame.contentWindow;
      if (!page) {
        frame.remove();
        reject(new Error("The print could not be prepared."));
        return;
      }
      page.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 0), { once: true });
      page.focus();
      page.print();
      resolve();
    };
    frame.srcdoc = html;
    document.body.append(frame);
  });
}
