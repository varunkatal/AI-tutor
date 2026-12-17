// Main flow of the tutor screen (Phase 1: text only, no voice, no whiteboard).
// It keeps the chat history, sends each student message to the tutor,
// and shows the tutor's reply on the page.

import { askTutor } from "./tutor-api.js";

// Phase 1 uses one hard-coded question. Later questions come from the database.
const SAMPLE_QUESTION = {
  class_level: 9,
  subject: "Maths",
  question_text: "In a right triangle, the two shorter sides are 6 cm and 8 cm. Find the hypotenuse.",
  teacher_solution: ""
};

// The first message sent automatically so the tutor starts teaching.
const START_MESSAGE = "Hi! Please start teaching me this question.";

// The whole conversation, oldest first. Each item: { role: "student" | "tutor", text }.
let history = [];
let lessonFinished = false;

// Page elements we use often.
const chat = document.getElementById("chat");
const form = document.getElementById("answer-form");
const input = document.getElementById("answer-input");
const sendButton = document.getElementById("send-button");
const thinking = document.getElementById("thinking");
const stepProgress = document.getElementById("step-progress");
const toast = document.getElementById("toast");

// Sends one student message to the tutor and shows the reply.
async function sendMessage(studentMessage, showInChat = true) {
  if (showInChat) {
    addStudentBubble(studentMessage);
  }
  setBusy(true);

  try {
    const reply = await askTutor({ question: SAMPLE_QUESTION, history, studentMessage });
    history.push({ role: "student", text: studentMessage });
    history.push({ role: "tutor", text: JSON.stringify(reply) });
    addTutorBubble(reply);
    updateProgress(reply);
    if (reply.mode === "complete") {
      finishLesson();
    }
  } catch (error) {
    showToast(error.message);
    if (showInChat) {
      input.value = studentMessage; // give the message back so it can be sent again
      chat.lastElementChild.remove();
    }
  } finally {
    setBusy(false);
  }
}

// Shows the student's message as a chat bubble.
function addStudentBubble(text) {
  const bubble = document.createElement("div");
  bubble.className = "bubble bubble-student";
  bubble.textContent = text;
  chat.appendChild(bubble);
  scrollToBottom();
}

// Shows one tutor reply: what it says, the board lines, and its question.
function addTutorBubble(reply) {
  const bubble = document.createElement("div");
  bubble.className = "bubble bubble-tutor";

  if (reply.is_correct === true) bubble.classList.add("is-correct");
  if (reply.is_correct === false) bubble.classList.add("is-wrong");

  bubble.appendChild(makeParagraph(reply.say, "tutor-say"));

  if (reply.write.length > 0) {
    const board = document.createElement("div");
    board.className = "tutor-write";
    for (const line of reply.write) {
      const className = line.type === "math" ? "write-math" : "write-text";
      board.appendChild(makeParagraph(line.content, className));
    }
    bubble.appendChild(board);
  }

  if (reply.question) {
    bubble.appendChild(makeParagraph(reply.question, "tutor-question"));
  }

  chat.appendChild(bubble);
  scrollToBottom();
}

// Makes a <p> with the given text and CSS class (textContent keeps it safe from HTML).
function makeParagraph(text, className) {
  const paragraph = document.createElement("p");
  paragraph.className = className;
  paragraph.textContent = text;
  return paragraph;
}

// Shows "Step 2 of 5" under the question.
function updateProgress(reply) {
  if (reply.mode === "complete") {
    stepProgress.textContent = "Lesson complete!";
  } else {
    stepProgress.textContent = `Step ${reply.step_number} of ${reply.total_steps}`;
  }
}

// Turns the input and button off while waiting, and shows "Tutor is thinking…".
function setBusy(isBusy) {
  thinking.hidden = !isBusy;
  sendButton.disabled = isBusy || lessonFinished;
  input.disabled = isBusy || lessonFinished;
  if (!isBusy && !lessonFinished) {
    input.focus();
  }
}

// Locks the answer box when the lesson is done.
function finishLesson() {
  lessonFinished = true;
  input.placeholder = "Lesson complete. Tap \"Start again\" to repeat.";
}

// Shows an error message at the bottom of the screen for a few seconds.
function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.hidden = true;
  }, 6000);
}

// Keeps the newest message in view.
function scrollToBottom() {
  window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
}

// Runs when the student presses Send.
function handleSubmit(event) {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || lessonFinished) return;
  input.value = "";
  sendMessage(text);
}

// Clears everything and starts the lesson from step 1.
function restartLesson() {
  history = [];
  lessonFinished = false;
  chat.innerHTML = "";
  stepProgress.textContent = "";
  input.placeholder = "Type your answer or doubt…";
  sendMessage(START_MESSAGE, false);
}

// Sets up the page when it opens.
function init() {
  document.getElementById("question-text").textContent = SAMPLE_QUESTION.question_text;
  form.addEventListener("submit", handleSubmit);
  document.getElementById("restart-button").addEventListener("click", restartLesson);
  sendMessage(START_MESSAGE, false);
}

init();
