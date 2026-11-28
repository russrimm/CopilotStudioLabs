/**
 * Lab Preview: the "Download walkthrough PDF" button.
 *
 * The button is shown only after the server says a PDF is ready or can be made for the lab (GET /api/labs/:id/pdf/status).
 * When it cannot be, one plain sentence next to "Print / Save PDF" says so. A person never sees a command, a folder, or a
 * status code here: every message is a sentence they can act on.
 */

const LAB_PDF_UNAVAILABLE_TEXT = "A ready-made PDF is not available for this lab yet. Use Print / Save PDF to make one from your browser.";
const LAB_PDF_UNCHECKED_TEXT = "A ready-made PDF is not available right now. Use Print / Save PDF to make one from your browser.";
const LAB_PDF_FAILED_TEXT = "The PDF could not be downloaded right now. Use Print / Save PDF to make one from your browser.";

function labPdfParts() {
  return { button: document.getElementById("pdf-download-button"), status: document.getElementById("pdf-download-status") };
}

function labPdfShowUnavailable(message) {
  const { button, status } = labPdfParts();
  if (button) button.style.display = "none";
  if (status) status.textContent = message;
}

/** Hide the button, ask the server, and show the button or the sentence for the lab that is now selected. */
async function refreshLabPdfAvailability(labId) {
  const { button, status } = labPdfParts();
  if (button) button.style.display = "none";
  if (status) status.textContent = "";

  let available = false;
  let message = LAB_PDF_UNCHECKED_TEXT;
  try {
    const res = await fetch(`/api/labs/${encodeURIComponent(labId)}/pdf/status`);
    if (res.ok) {
      const body = await res.json();
      available = Boolean(body) && body.available === true;
      message = body && typeof body.message === "string" && body.message ? body.message : LAB_PDF_UNAVAILABLE_TEXT;
    }
  } catch {
    // The sentence below stands in for the check that could not be made.
  }

  // The person chose another lab while the server was answering: that lab's own check decides what is shown.
  if (typeof selectedLabId !== "undefined" && selectedLabId !== labId) return;
  if (available) {
    if (button) button.style.display = "inline-flex";
    if (status) status.textContent = "";
  } else {
    labPdfShowUnavailable(message);
  }
}

/** The file name the server suggests in Content-Disposition, or the fallback. */
function labPdfFileName(res, fallback) {
  const header = (res.headers && res.headers.get && res.headers.get("Content-Disposition")) || "";
  const encoded = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch {
      // Fall through to the plain name.
    }
  }
  const plain = header.match(/filename="([^"]+)"/i);
  return plain ? plain[1] : fallback;
}

async function downloadCurrentPdf() {
  if (!selectedLabId) return;

  const labId = selectedLabId;
  const { button, status } = labPdfParts();
  if (status) status.textContent = "Preparing PDF...";
  if (button) button.disabled = true;

  let message = "";
  try {
    const res = await fetch(`/api/labs/${encodeURIComponent(labId)}/pdf`);
    if (!res.ok) {
      message = LAB_PDF_FAILED_TEXT;
      try {
        const body = await res.json();
        if (body && typeof body.error === "string" && body.error) message = body.error;
      } catch {
        // The plain sentence above stands in when the answer is not readable.
      }
      // No PDF for this lab after all: stop offering the button.
      if (res.status === 404 && selectedLabId === labId && button) button.style.display = "none";
    } else {
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = labPdfFileName(res, `${labId}-walkthrough.pdf`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    }
  } catch {
    message = LAB_PDF_FAILED_TEXT;
  } finally {
    if (button) button.disabled = false;
  }
  if (status) status.textContent = message || "PDF download started.";
}
