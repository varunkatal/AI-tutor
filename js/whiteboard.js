// The handwritten whiteboard: each tutor step's "write" lines appear one by one
// with a writing animation (left to right), maths is drawn with KaTeX, and diagrams
// appear under the step. All earlier steps stay on the board, like real notes.

import { renderDiagram } from "./diagram.js";

// Each line takes at least / at most this long to "write" (milliseconds).
const MIN_LINE_MS = 500;
const MAX_LINE_MS = 4000;
// How long a diagram takes to appear (milliseconds).
const DIAGRAM_MS = 1200;

let board = null;

// Remembers which element on the page is the board.
export function initBoard(element) {
  board = element;
}

// Wipes the board clean and writes the question at the top (used when a lesson starts).
export function clearBoard(questionText) {
  board.innerHTML = "";
  if (questionText) {
    const question = document.createElement("p");
    question.className = "board-question";
    question.textContent = "Q: " + questionText;
    board.appendChild(question);
  }
  board.appendChild(makeEmptyMessage());
}

// Puts one step on the board, hidden, and returns a play(totalMs) function that
// writes it out. Call play when the tutor starts speaking; totalMs is roughly how
// long the speech lasts, so the writing finishes with the voice.
// Calling play more than once does nothing the second time.
export function prepareStep(reply) {
  const lines = reply.write || [];
  const diagram = renderDiagram(reply.draw);
  if (lines.length === 0 && !diagram) {
    return () => {};
  }

  removeEmptyMessage();
  const step = document.createElement("section");
  step.className = "board-step";
  if (reply.mode === "hint") step.classList.add("is-hint");
  step.appendChild(makeStepTitle(reply));

  const lineElements = lines.map((line) => makeLine(line));
  for (const element of lineElements) {
    step.appendChild(element);
  }

  let diagramHolder = null;
  if (diagram) {
    diagramHolder = document.createElement("div");
    diagramHolder.className = "board-diagram board-hidden";
    diagramHolder.appendChild(diagram);
    step.appendChild(diagramHolder);
  }

  board.appendChild(step);

  let played = false;
  return (totalMs) => {
    if (played) return;
    played = true;
    writeStep(lineElements, diagramHolder, totalMs);
  };
}

// Writes the lines one after another, then shows the diagram.
// totalMs = 0 means "show everything at once" (used for saved lessons).
async function writeStep(lineElements, diagramHolder, totalMs) {
  if (totalMs === 0) {
    for (const element of [...lineElements, diagramHolder].filter(Boolean)) {
      element.classList.remove("board-hidden");
    }
    scrollBoardTo(lineElements[lineElements.length - 1] || diagramHolder);
    return;
  }

  const totalChars = lineElements.reduce((sum, el) => sum + el.dataset.chars.length, 0) || 1;

  for (const element of lineElements) {
    const share = (element.dataset.chars.length / totalChars) * totalMs;
    const duration = Math.min(Math.max(share, MIN_LINE_MS), MAX_LINE_MS);
    await revealLeftToRight(element, duration);
  }

  if (diagramHolder) {
    await revealLeftToRight(diagramHolder, DIAGRAM_MS);
  }
}

// Shows an element by uncovering it from left to right, like a pen writing.
async function revealLeftToRight(element, duration) {
  element.classList.remove("board-hidden");
  scrollBoardTo(element);

  if (prefersReducedMotion()) return;
  element.animate(
    [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0 0 0)" }],
    { duration, easing: "linear" }
  );
  // Wait with a plain timer: the browser's "animation finished" signal can pause
  // when the tab is in the background, which would stop the next lines from appearing.
  await wait(duration);
}

// Waits for the given number of milliseconds.
function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Makes one board line: handwriting for text, KaTeX for maths. Starts hidden.
function makeLine(line) {
  const element = document.createElement("div");
  element.className = "board-line board-hidden";
  element.dataset.chars = line.content; // used to share out the writing time

  if (line.type === "math" && window.katex) {
    element.classList.add("board-math");
    window.katex.render(line.content, element, { throwOnError: false, displayMode: false });
  } else {
    element.classList.add("board-text");
    element.textContent = line.content;
  }
  return element;
}

// Makes the small heading above each step, e.g. "Step 2" or "Your doubt".
function makeStepTitle(reply) {
  const title = document.createElement("p");
  title.className = "board-step-title";
  if (reply.mode === "answer_doubt") {
    title.textContent = "Your doubt";
  } else if (reply.mode === "hint") {
    title.textContent = "Hint";
  } else if (reply.mode === "complete") {
    title.textContent = "Answer";
  } else {
    title.textContent = `Step ${reply.step_number}`;
  }
  return title;
}

// The note shown on an empty board.
function makeEmptyMessage() {
  const message = document.createElement("p");
  message.className = "board-empty";
  message.textContent = "The tutor will write here…";
  return message;
}

// Removes the "The tutor will write here…" note once real writing starts.
function removeEmptyMessage() {
  const message = board.querySelector(".board-empty");
  if (message) message.remove();
}

// Scrolls the board so the line being written is visible.
function scrollBoardTo(element) {
  board.scrollTo({ top: element.offsetTop - board.clientHeight + element.offsetHeight + 24, behavior: "smooth" });
}

// True if the student's device asks for less animation (an accessibility setting).
function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
