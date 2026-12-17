// "Download notes": turns the whole whiteboard (text, maths and diagrams) into an A4 PDF.
// html2canvas takes a picture of the board; jsPDF puts that picture on A4 pages.
// Both libraries are loaded only when the button is first pressed (pinned versions).

import { APP_NAME } from "./config.js";

const HTML2CANVAS_URL = "https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js";
const JSPDF_URL = "https://cdn.jsdelivr.net/npm/jspdf@4.2.1/dist/jspdf.umd.min.js";

// A4 paper size and margin, in millimetres.
const PAGE_WIDTH_MM = 210;
const PAGE_HEIGHT_MM = 297;
const MARGIN_MM = 10;

// SVG drawing styles that come from our CSS. They must be copied onto the drawing itself,
// because html2canvas draws SVGs without the page's CSS.
const SVG_STYLE_NAMES = ["stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "fill", "opacity", "font-family", "font-size", "font-weight"];

// Makes the PDF from the board and downloads it.
export async function downloadNotes(board, question) {
  const button = document.getElementById("notes-button");
  if (button) {
    button.disabled = true;
    button.textContent = "Making PDF…";
  }
  try {
    await loadScript(HTML2CANVAS_URL);
    await loadScript(JSPDF_URL);
    const sheet = buildNotesSheet(board, question);
    document.body.appendChild(sheet);
    copySvgStyles(sheet);
    const canvas = await window.html2canvas(sheet, { scale: 2, backgroundColor: "#ffffff", useCORS: true });
    sheet.remove();
    savePdf(canvas);
  } catch (error) {
    throw new Error("Could not make the notes PDF: " + error.message);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "📄 Download notes";
    }
  }
}

// Builds a full-length copy of the board (the real one scrolls) with a title on top.
function buildNotesSheet(board, question) {
  const sheet = document.createElement("div");
  sheet.className = "notes-sheet";

  const title = document.createElement("h1");
  title.textContent = `${APP_NAME} – Notes`;
  const details = document.createElement("p");
  const today = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  details.textContent = `Class ${question.class_level} · ${question.subject} · ${today}`;

  const copy = board.cloneNode(true);
  copy.removeAttribute("id");
  copy.className = "board notes-board";
  for (const hidden of copy.querySelectorAll(".board-hidden")) {
    hidden.classList.remove("board-hidden");
  }
  for (const empty of copy.querySelectorAll(".board-empty")) {
    empty.remove();
  }

  sheet.append(title, details, copy);
  return sheet;
}

// Writes the CSS styles of every SVG part directly onto it (see SVG_STYLE_NAMES above).
function copySvgStyles(sheet) {
  for (const element of sheet.querySelectorAll("svg *")) {
    const computed = getComputedStyle(element);
    for (const name of SVG_STYLE_NAMES) {
      element.style.setProperty(name, computed.getPropertyValue(name));
    }
  }
}

// Cuts the picture of the board into A4-sized pieces and saves them as a PDF.
function savePdf(canvas) {
  const pdf = new window.jspdf.jsPDF({ unit: "mm", format: "a4" });
  const imageWidthMm = PAGE_WIDTH_MM - 2 * MARGIN_MM;
  const mmPerPixel = imageWidthMm / canvas.width;
  const pixelsPerPage = Math.floor((PAGE_HEIGHT_MM - 2 * MARGIN_MM) / mmPerPixel);

  for (let top = 0, page = 0; top < canvas.height; top += pixelsPerPage, page++) {
    const sliceHeight = Math.min(pixelsPerPage, canvas.height - top);
    const slice = document.createElement("canvas");
    slice.width = canvas.width;
    slice.height = sliceHeight;
    slice.getContext("2d").drawImage(canvas, 0, top, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);

    if (page > 0) pdf.addPage();
    pdf.addImage(slice.toDataURL("image/jpeg", 0.92), "JPEG", MARGIN_MM, MARGIN_MM, imageWidthMm, sliceHeight * mmPerPixel);
  }

  const date = new Date().toISOString().slice(0, 10);
  pdf.save(`${APP_NAME.toLowerCase().replace(/\s+/g, "-")}-notes-${date}.pdf`);
}

// Loads a library from a <script> URL once, and waits until it is ready.
function loadScript(url) {
  if (document.querySelector(`script[src="${url}"]`)) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("could not load " + url));
    document.head.appendChild(script);
  });
}
