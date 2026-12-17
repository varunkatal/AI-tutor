// Main flow of the tutor screen.
// Phase 1: text chat with the tutor. Phase 2: the tutor speaks, the student can answer by voice.

import { askTutor } from "./tutor-api.js";
import { isMicSupported, isListening, startListening, stopListening } from "./mic.js";
import { isSpeakerSupported, speakAll, stopSpeaking, setRate } from "./speaker.js";
import { initBoard, clearBoard, prepareStep } from "./whiteboard.js";

// If the voice has not started this long after a reply arrives, write on the board anyway.
const BOARD_FALLBACK_MS = 1500;
// About how many words the voice says per second at 1x speed (used to time the writing).
const WORDS_PER_SECOND = 2.5;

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
let isBusy = false;
let micLang = localStorage.getItem("micLang") || "en-IN";

// Page elements we use often.
const chat = document.getElementById("chat");
const form = document.getElementById("answer-form");
const input = document.getElementById("answer-input");
const sendButton = document.getElementById("send-button");
const micButton = document.getElementById("mic-button");
const startButton = document.getElementById("start-button");
const restartButton = document.getElementById("restart-button");
const autoMic = document.getElementById("auto-mic");
const speedSelect = document.getElementById("speed-select");
const thinking = document.getElementById("thinking");
const stepProgress = document.getElementById("step-progress");
const toast = document.getElementById("toast");

// ---------- Talking to the tutor ----------

// Sends one student message to the tutor, shows the reply and speaks it.
async function sendMessage(studentMessage, showInChat = true) {
  stopSpeaking();
  stopListening();
  if (showInChat) {
    addStudentBubble(studentMessage);
  }
  setBusy(true);

  let reply;
  try {
    reply = await askTutor({ question: SAMPLE_QUESTION, history, studentMessage });
  } catch (error) {
    showToast(error.message);
    if (showInChat) {
      input.value = studentMessage; // give the message back so it can be sent again
      chat.lastElementChild.remove();
    }
    setBusy(false);
    return;
  }

  history.push({ role: "student", text: studentMessage });
  history.push({ role: "tutor", text: JSON.stringify(reply) });
  const playStep = prepareStep(reply);
  addTutorBubble(reply);
  updateProgress(reply);
  if (reply.mode === "complete") {
    finishLesson();
  }
  setBusy(false);

  await speakReplyThenListen(reply, playStep);
}

// Reads the tutor's reply aloud while the board writes the step, then turns the mic on
// for the answer (if that option is on).
async function speakReplyThenListen(reply, playStep) {
  const writingMs = estimateSpeechMs(reply.say);
  // Start writing when the voice starts; if the voice is slow or blocked, start anyway.
  setTimeout(() => playStep(writingMs), isSpeakerSupported() ? BOARD_FALLBACK_MS : 0);

  // If this browser cannot speak, skip straight to listening.
  const finished = isSpeakerSupported()
    ? await speakAll([reply.say, reply.question], { onStart: () => playStep(writingMs) })
    : true;
  const shouldListen = finished && autoMic.checked && reply.question && !lessonFinished && isMicSupported();
  if (shouldListen && !isBusy) {
    beginListening();
  }
}

// Guesses how long the voice will take to say this text, in milliseconds.
function estimateSpeechMs(text) {
  const words = (text || "").split(/\s+/).filter(Boolean).length;
  const rate = Number(speedSelect.value) || 1;
  return Math.max((words / WORDS_PER_SECOND / rate) * 1000, 1200);
}

// ---------- Voice input ----------

// Turns the mic on. The words appear in the box as the student speaks,
// and the answer is sent automatically when they stop.
function beginListening() {
  stopSpeaking();
  input.value = "";
  micButton.classList.add("is-listening");
  micButton.setAttribute("aria-label", "Stop listening");
  input.placeholder = "Listening… speak now";

  startListening({
    lang: micLang,
    onInterim: (text) => {
      input.value = text;
    },
    onFinal: (text) => {
      if (isBusy || lessonFinished) return;
      input.value = "";
      sendMessage(text);
    },
    onError: showToast,
    onEnd: resetMicButton
  });
}

// Puts the mic button back to its normal look after listening ends.
function resetMicButton() {
  micButton.classList.remove("is-listening");
  micButton.setAttribute("aria-label", "Speak your answer");
  input.placeholder = lessonFinished ? "Lesson complete. Tap \"Start again\" to repeat." : "Type or tap the mic…";
}

// Runs when the mic button is tapped: start listening, or stop if already listening.
function handleMicClick() {
  if (isListening()) {
    stopListening();
  } else {
    beginListening();
  }
}

// Changes the mic language (English or Hindi) and remembers the choice.
function setMicLanguage(lang) {
  micLang = lang;
  localStorage.setItem("micLang", lang);
  for (const button of document.querySelectorAll(".toggle[data-lang]")) {
    button.setAttribute("aria-pressed", String(button.dataset.lang === lang));
  }
}

// Changes the speaking speed and remembers the choice.
function handleSpeedChange() {
  setRate(Number(speedSelect.value));
  localStorage.setItem("speechRate", speedSelect.value);
}

// ---------- Showing messages ----------

// Shows the student's message as a chat bubble.
function addStudentBubble(text) {
  const bubble = document.createElement("div");
  bubble.className = "bubble bubble-student";
  bubble.textContent = text;
  chat.appendChild(bubble);
  scrollToBottom();
}

// Shows one tutor reply in the chat: what it says, its question and a replay button.
// (The board lines and diagrams go on the whiteboard instead.)
function addTutorBubble(reply) {
  const bubble = document.createElement("div");
  bubble.className = "bubble bubble-tutor";

  if (reply.is_correct === true) bubble.classList.add("is-correct");
  if (reply.is_correct === false) bubble.classList.add("is-wrong");

  bubble.appendChild(makeParagraph(reply.say, "tutor-say"));

  if (reply.question) {
    bubble.appendChild(makeParagraph(reply.question, "tutor-question"));
  }

  if (isSpeakerSupported()) {
    bubble.appendChild(makeReplayButton(reply));
  }

  chat.appendChild(bubble);
  scrollToBottom();
}

// Makes the "Replay" button that reads this step aloud again.
function makeReplayButton(reply) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "replay-button";
  button.textContent = "🔊 Replay";
  button.addEventListener("click", () => {
    stopListening();
    speakAll([reply.say, reply.question]);
  });
  return button;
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

// ---------- Page state ----------

// Turns the input and buttons off while waiting, and shows "Tutor is thinking…".
function setBusy(busy) {
  isBusy = busy;
  thinking.hidden = !busy;
  const locked = busy || lessonFinished;
  sendButton.disabled = locked;
  input.disabled = locked;
  micButton.disabled = locked || !isMicSupported();
}

// Locks the answer box when the lesson is done.
function finishLesson() {
  lessonFinished = true;
  stopListening();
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

// Shows a note if this browser cannot do voice, so the student knows to use Chrome.
function showVoiceWarning() {
  const warning = document.getElementById("voice-warning");
  if (!isMicSupported()) {
    warning.textContent = "Voice typing isn't available in this browser. Please open this page in Google Chrome. You can still type your answers.";
    warning.hidden = false;
    autoMic.checked = false;
    autoMic.disabled = true;
  } else if (!isSpeakerSupported()) {
    warning.textContent = "This browser can't read aloud. Please open this page in Google Chrome.";
    warning.hidden = false;
  }
}

// ---------- Buttons ----------

// Runs when the student presses Send.
function handleSubmit(event) {
  event.preventDefault();
  const text = input.value.trim();
  if (!text || lessonFinished || isBusy) return;
  input.value = "";
  sendMessage(text);
}

// Starts (or restarts) the lesson from step 1.
// It must run from a button tap: browsers only allow speech after the user taps something.
function startLesson() {
  stopSpeaking();
  stopListening();
  history = [];
  lessonFinished = false;
  chat.innerHTML = "";
  clearBoard();
  stepProgress.textContent = "";
  startButton.hidden = true;
  restartButton.hidden = false;
  resetMicButton();
  sendMessage(START_MESSAGE, false);
}

// Sets up the page when it opens.
function init() {
  document.getElementById("question-text").textContent = SAMPLE_QUESTION.question_text;
  initBoard(document.getElementById("board"));
  clearBoard();

  speedSelect.value = localStorage.getItem("speechRate") || "1";
  handleSpeedChange();
  setMicLanguage(micLang);
  showVoiceWarning();

  form.addEventListener("submit", handleSubmit);
  micButton.addEventListener("click", handleMicClick);
  startButton.addEventListener("click", startLesson);
  restartButton.addEventListener("click", startLesson);
  speedSelect.addEventListener("change", handleSpeedChange);
  document.getElementById("stop-button").addEventListener("click", () => {
    stopSpeaking();
    stopListening();
  });
  for (const button of document.querySelectorAll(".toggle[data-lang]")) {
    button.addEventListener("click", () => setMicLanguage(button.dataset.lang));
  }
  // Typing into the box turns the mic off, so the two don't fight.
  input.addEventListener("keydown", () => {
    if (isListening()) stopListening();
  });
}

init();
