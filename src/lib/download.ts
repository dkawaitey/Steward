/**
 * Robust browser download helper shared by every export (PDF, CSV, JSON
 * backup).
 *
 * The old pattern — clicking a detached anchor and revoking the object URL
 * immediately — silently fails in Safari/WebViews (and on iOS, where the
 * `download` attribute on blob URLs is ignored entirely), so the anchor is
 * attached to the DOM before clicking and the URL is kept alive until the
 * browser has had a chance to start the download.
 *
 * Sandboxed preview iframes (like the Freebuff builder preview) commonly
 * block programmatic downloads entirely AND popup tabs, so neither the
 * anchor nor a new tab can deliver a PDF. For PDFs in that context the blob
 * is rendered inside an in-app viewer instead — a same-document iframe can
 * always load the blob, and the native PDF viewer (or the viewer's Save
 * button) is where the user saves or prints the file.
 */

function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) &&
      typeof navigator.maxTouchPoints === "number" &&
      navigator.maxTouchPoints > 1)
  );
}

function isEmbedded(): boolean {
  if (typeof window === "undefined" || typeof window.self === "undefined") {
    return false;
  }
  return window.self !== window.top;
}

/** Open a blob URL in a new tab; returns false when popups are blocked. */
function openBlobInTab(url: string): boolean {
  try {
    const win = window.open(url, "_blank");
    if (!win) return false;
    // Keep the blob alive long enough for the viewer to load it.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch {
    return false;
  }
}

const PDF_VIEWER_ID = "steward-pdf-viewer";

/** Render a PDF inside the app itself (embedded contexts where popups and
 *  downloads are blocked). A same-document blob URL always loads. */
function openPdfViewer(blob: Blob, filename: string): void {
  document.getElementById(PDF_VIEWER_ID)?.remove();
  const url = URL.createObjectURL(blob);

  const overlay = document.createElement("div");
  overlay.id = PDF_VIEWER_ID;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-label", `PDF: ${filename}`);
  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    zIndex: "2147483000",
    background: "rgba(10, 12, 9, 0.78)",
    display: "flex",
    flexDirection: "column",
    fontFamily:
      "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
  });

  const header = document.createElement("div");
  Object.assign(header.style, {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "10px 14px",
    background: "#171a15",
    color: "#e7e5da",
    borderBottom: "1px solid #33382d",
  });

  const title = document.createElement("span");
  title.textContent = filename;
  Object.assign(title.style, {
    flex: "1",
    minWidth: "0",
    fontSize: "12px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  });

  const makeButton = (label: string, primary: boolean) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    Object.assign(button.style, {
      fontSize: "12px",
      fontFamily: "inherit",
      padding: "6px 12px",
      borderRadius: "6px",
      border: "1px solid",
      cursor: "pointer",
      whiteSpace: "nowrap",
      ...(primary
        ? {
            background: "#66bb6a",
            borderColor: "#66bb6a",
            color: "#0c130d",
            fontWeight: "600",
          }
        : {
            background: "transparent",
            borderColor: "#4a5044",
            color: "#e7e5da",
          }),
    });
    return button;
  };

  const save = makeButton("Save PDF", true);
  save.title = "Download this PDF (may be blocked in the preview — the viewer has its own Save/Print).";
  save.onclick = () => {
    // Best-effort real download when the environment allows it.
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const close = makeButton("Close", false);
  close.onclick = () => {
    overlay.remove();
    URL.revokeObjectURL(url);
  };

  const frame = document.createElement("iframe");
  frame.src = url;
  frame.title = filename;
  Object.assign(frame.style, {
    flex: "1",
    border: "0",
    background: "#ffffff",
    width: "100%",
  });

  header.append(title, save, close);
  overlay.append(header, frame);
  document.body.appendChild(overlay);
}

/** Download a blob as a file, with an iOS/embedded-safe fallback. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);

  // iOS Safari ignores programmatic anchor downloads of blob URLs.
  // Open the blob in a new tab so the user can save it from the viewer.
  if (isIOS()) {
    if (openBlobInTab(url)) return;
  }

  // Sandboxed preview iframes block anchor downloads and often popups too.
  // For PDFs there, render the document in an in-app viewer instead — the
  // PDF is always visible/openable, with a Save button and the browser's
  // native viewer toolbar.
  if (blob.type === "application/pdf" && isEmbedded()) {
    openPdfViewer(blob, filename);
    return;
  }

  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke after the browser has had time to start the download — revoking
  // synchronously can cancel it before it begins.
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}
