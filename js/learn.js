// Main flow of the tutor screen.
// Phase 1: text chat. Phase 2: voice. Phase 3-4: whiteboard and diagrams.
// Phase 5: questions from a photo, photos with messages, and the "I have a doubt" button.

import { askTutor, readQuestionPhoto } from "./tutor-api.js";
import { compressPhoto } from "./photo.js";
import { isMicSupported, isListening, startListening, stopListening } from "./mic.js";
import { isSpeakerSupported, speakAll, stopSpeaking, setRate } from "./speaker.js";
import { initBoard, clearBoard, prepareStep } from "./whiteboard.js";

// If the voice has not started this long after a reply arrives, write on the board anyway.
const BOARD_FALLBACK_MS = 1500;
// About how many words the voice says per second at 1x speed (used to time the writing).
const WORDS_PER_SECOND = 2.5;

// The sample question used until the student picks one from a photo.
// (In Phase 6 questions will come from the database.)
const SAMPLE_QUESTION = {
  class_level: 9,
  subject: "Maths",
  question_text: "In a right triangle, the two shorter sides are 6 cm and 8 cm. Find the hypotenuse.",
  teacher_solution: ""
};

// The first message sent automatically so the tutor starts teaching.
const START_MESSAGE = "Hi! Please start teaching me this question.";
// Sent when the student sends a photo without typing anything.
const PHOTO_ONLY_MESSAGE = "Please look at my photo.";
// Put in front of a doubt so the tutor knows it is a doubt, not an answer.
const DOUBT_PREFIX = "(My own doubt) ";

// The whole conversation, oldest first. Each item: { role: "student" | "tutor", text }.
let history = [];
let lessonFinished = false;
let isBusy = false;
let currentQuestion = SAMPLE_QUESTION;
let doubtMode = false; // true after tapping "I have a doubt": the next message is a doubt
let pendingPhoto = null; // a photo waiting to be sent with the next message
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
const doubtButton = document.getElementById("doubt-button");
const attachButton = document.getElementById("attach-button");
const attachInput = document.getElementById("attach-input");
const attachment = document.getElementById("attachment");
const photoQuestionInput = document.getElementById("photo-question-input");

// ---------- Talking to the tutor ----------

// Sends what the student typed or said, together with any waiting photo and doubt mode.
function sendFromStudent(text) {
  const photo = pendingPhoto;
  const isDoubt = doubtMode;
  if (!text && !photo) return;
  input.value = "";
  clearAttachment();
  setDoubtMode(false);
  sendMessage(text || PHOTO_ONLY_MESSAGE, { photo, isDoubt });
}

// Sends one student message to the tutor, shows the reply and speaks it.
// Options: showInChat (false for the automatic first message), photo, isDoubt.
async function sendMessage(text, { showInChat = true, photo = null, isDoubt = false } = {}) {
  stopSpeaking();
  stopListening();
  if (showInChat) {
    addStudentBubble(text, photo, isDoubt);
  }
  setBusy(true);

  const studentMessage = isDoubt ? DOUBT_PREFIX + text : text;
  let reply;
  try {
    reply = await askTutor({ question: currentQuestion, history, studentMessage, image: photo });
  } catch (error) {
    showToast(error.message);
    if (showInChat) {
      // Give everything back so the student can simply send it again.
      input.value = text === PHOTO_ONLY_MESSAGE ? "" : text;
      if (photo) setAttachment(photo);
      setDoubtMode(isDoubt);
      chat.lastElementChild.remove();
    }
    setBusy(false);
    return;
  }

  // The photo itself is only sent once; the history just remembers that there was one.
  history.push({ role: "student", text: photo ? studentMessage + " [I sent a photo]" : studentMessage });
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
      sendFromStudent(text);
    },
    onError: showToast,
    onEnd: resetMicButton
  });
}

// Puts the mic button back to its normal look after listening ends.
function resetMicButton() {
  micButton.classList.remove("is-listening");
  micButton.setAttribute("aria-label", "Speak your answer");
  if (lessonFinished) {
    input.placeholder = "Lesson complete. Tap \"Start again\" to repeat.";
  } else if (doubtMode) {
    input.placeholder = "Type or say your doubt…";
  } else {
    input.placeholder = "Type or tap the mic…";
  }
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

// Shows the student's message as a chat bubble (with their photo, and marked if it is a doubt).
function addStudentBubble(text, photo, isDoubt) {
  const bubble = document.createElement("div");
  bubble.className = "bubble bubble-student";
  if (isDoubt) bubble.classList.add("bubble-doubt");

  if (photo) {
    const image = document.createElement("img");
    image.src = photo.previewUrl;
    image.alt = "Your photo";
    bubble.appendChild(image);
  }
  const words = document.createElement("span");
  words.textContent = (isDoubt ? "🙋 Doubt: " : "") + text;
  bubble.appendChild(words);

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
  attachButton.disabled = locked;
  doubtButton.disabled = locked;
}

// Locks the answer box when the lesson is done.
function finishLesson() {
  lessonFinished = true;
  setDoubtMode(false);
  clearAttachment();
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
  if (lessonFinished || isBusy) return;
  sendFromStudent(input.value.trim());
}

// ---------- Photos and doubts ----------

// Turns doubt mode on or off. In doubt mode the next message is sent as the student's own doubt.
function setDoubtMode(on) {
  doubtMode = on;
  doubtButton.setAttribute("aria-pressed", String(on));
  doubtButton.textContent = on ? "🙋 Doubt mode on – ask your doubt (tap to cancel)" : "🙋 I have a doubt";
  if (!isListening()) resetMicButton();
}

// Runs when "I have a doubt" is tapped: stops the voice and gets ready for the doubt.
function handleDoubtClick() {
  const turningOn = !doubtMode;
  setDoubtMode(turningOn);
  if (turningOn) {
    stopSpeaking();
    if (autoMic.checked && isMicSupported()) {
      beginListening();
    } else {
      input.focus();
    }
  }
}

// Shows the photo that will be sent with the next message.
function setAttachment(photo) {
  pendingPhoto = photo;
  document.getElementById("attachment-preview").src = photo.previewUrl;
  attachment.hidden = false;
}

// Removes the waiting photo.
function clearAttachment() {
  pendingPhoto = null;
  attachment.hidden = true;
  attachInput.value = "";
}

// Runs when the student picks a photo to send with their next message.
async function handleAttachPhoto() {
  const file = attachInput.files[0];
  if (!file) return;
  try {
    setAttachment(await compressPhoto(file));
    input.focus();
  } catch (error) {
    showToast(error.message);
    clearAttachment();
  }
}

// Runs when the student picks a photo of a NEW question: reads it, then starts the lesson.
async function handlePhotoQuestion() {
  const file = photoQuestionInput.files[0];
  photoQuestionInput.value = "";
  if (!file) return;

  stopSpeaking();
  stopListening();
  thinking.textContent = "Reading your question…";
  setBusy(true);
  try {
    const photo = await compressPhoto(file);
    const result = await readQuestionPhoto(photo);
    currentQuestion = {
      class_level: result.class_level,
      subject: result.subject,
      question_text: result.question_text,
      teacher_solution: ""
    };
    showQuestion(photo.previewUrl);
    setBusy(false);
    startLesson();
  } catch (error) {
    showToast(error.message);
    setBusy(false);
  } finally {
    thinking.textContent = "Tutor is thinking…";
  }
}

// Shows the current question (and its photo, if it came from one) at the top of the page.
function showQuestion(photoUrl) {
  document.getElementById("question-label").textContent =
    `Class ${currentQuestion.class_level} · ${currentQuestion.subject}`;
  document.getElementById("question-text").textContent = currentQuestion.question_text;
  const photo = document.getElementById("question-photo");
  photo.hidden = !photoUrl;
  if (photoUrl) photo.src = photoUrl;
}

// Starts (or restarts) the lesson from step 1.
// It must run from a button tap: browsers only allow speech after the user taps something.
function startLesson() {
  stopSpeaking();
  stopListening();
  history = [];
  lessonFinished = false;
  chat.innerHTML = "";
  clearBoard(currentQuestion.question_text);
  stepProgress.textContent = "";
  startButton.hidden = true;
  restartButton.hidden = false;
  setDoubtMode(false);
  clearAttachment();
  resetMicButton();
  sendMessage(START_MESSAGE, { showInChat: false });
}

// Sets up the page when it opens.
function init() {
  showQuestion(null);
  initBoard(document.getElementById("board"));
  clearBoard(currentQuestion.question_text);

  speedSelect.value = localStorage.getItem("speechRate") || "1";
  handleSpeedChange();
  setMicLanguage(micLang);
  showVoiceWarning();

  form.addEventListener("submit", handleSubmit);
  doubtButton.addEventListener("click", handleDoubtClick);
  attachButton.addEventListener("click", () => attachInput.click());
  attachInput.addEventListener("change", handleAttachPhoto);
  document.getElementById("attachment-remove").addEventListener("click", clearAttachment);
  document.getElementById("photo-question-button").addEventListener("click", () => photoQuestionInput.click());
  photoQuestionInput.addEventListener("change", handlePhotoQuestion);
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
