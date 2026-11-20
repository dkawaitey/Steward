/**
 * Print a self-contained HTML document (the official receipt).
 *
 * Printing the app page directly is unreliable: fixed-position dialogs and
 * `overflow` ancestors clip content to the on-screen box, so parts of the
 * receipt (the amount, QR code, verification line…) never make it onto
 * paper. Instead the receipt is written into a hidden same-document iframe
 * and that iframe's document is printed — the browser prints exactly that
 * document, in full, on its own pages. No popups or new tabs are needed, so
 * this works inside sandboxed preview iframes too.
 */

export function printHtml(html: string): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  Object.assign(frame.style, {
    position: "fixed",
    right: "0",
    bottom: "0",
    width: "0",
    height: "0",
    border: "0",
    visibility: "hidden",
  });
  document.body.appendChild(frame);

  const cleanup = () => {
    setTimeout(() => frame.remove(), 1_000);
  };

  frame.onload = () => {
    try {
      const win = frame.contentWindow;
      if (!win) {
        cleanup();
        return;
      }
      win.focus();
      win.print();
      win.onafterprint = cleanup;
      // Safety net if the browser never fires afterprint.
      setTimeout(cleanup, 60_000);
    } catch {
      cleanup();
    }
  };

  const doc = frame.contentDocument;
  if (!doc) {
    cleanup();
    return;
  }
  doc.open();
  doc.write(html);
  doc.close();
}
