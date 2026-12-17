// Home screen: choose class and subject, ask a new question (typed, spoken or photo),
// practise the teacher's questions, continue unfinished lessons, and see past doubts.

import { supabase, requireLogin, signOut } from "./supabase.js";
import { createQuestion, startSession, uploadQuestionPhoto, openLesson } from "./questions.js";
import { readQuestionPhoto } from "./tutor-api.js";
import { compressPhoto } from "./photo.js";
import { isMicSupported, isListening, startListening, stopListening } from "./mic.js";
import { showToast, showAppName } from "./ui.js";

let user = null;
let profile = null;
let chosenClass = 9;
let chosenSubject = localStorage.getItem("subject") || "Maths";
let isWorking = false;

const askInput = document.getElementById("ask-input");
const askButton = document.getElementById("ask-button");
const askMic = document.getElementById("ask-mic");
const askStatus = document.getElementById("ask-status");

// ---------- Class and subject ----------

// Marks the chosen class, saves it to the profile, and reloads the practice list.
async function chooseClass(classLevel, save = true) {
  chosenClass = classLevel;
  for (const chip of document.querySelectorAll("#class-chips .chip")) {
    chip.setAttribute("aria-pressed", String(Number(chip.dataset.class) === classLevel));
  }
  if (save) {
    const { error } = await supabase.from("profiles").update({ class_level: classLevel }).eq("id", user.id);
    if (error) showToast("Could not save your class: " + error.message);
  }
  loadPracticeQuestions();
}

// Marks the chosen subject and reloads the practice list.
function chooseSubject(subject) {
  chosenSubject = subject;
  localStorage.setItem("subject", subject);
  for (const card of document.querySelectorAll(".subject-card")) {
    card.setAttribute("aria-pressed", String(card.dataset.subject === subject));
  }
  loadPracticeQuestions();
}

// ---------- Lists ----------

// Shows the teacher's questions for the chosen class and subject.
async function loadPracticeQuestions() {
  document.getElementById("practice-label").textContent = `· Class ${chosenClass} ${chosenSubject}`;
  let query = supabase
    .from("questions")
    .select("id, question_text, chapter")
    .eq("class_level", chosenClass)
    .eq("subject", chosenSubject)
    .order("created_at", { ascending: false })
    .limit(30);
  // Row Level Security already limits students to the teacher's questions and their own;
  // here we hide their own (those are in "Doubt history"). The teacher sees their own questions.
  query = profile.role === "teacher" ? query.eq("created_by", user.id) : query.neq("created_by", user.id);

  const { data, error } = await query;
  const list = document.getElementById("practice-list");
  if (error) {
    showToast("Could not load questions: " + error.message);
    return;
  }
  fillList(list, data, "No practice questions here yet.", (question) => ({
    title: question.question_text,
    detail: question.chapter || "",
    action: "Start ▶",
    onClick: () => startLessonOn(question.id)
  }));
}

// Shows the student's unfinished lessons and finished ones ("doubt history").
async function loadSessions() {
  const { data, error } = await supabase
    .from("sessions")
    .select("id, status, current_step, total_steps, created_at, questions(question_text, subject, class_level)")
    .eq("student_id", user.id)
    .order("created_at", { ascending: false })
    .limit(30);
  if (error) {
    showToast("Could not load your lessons: " + error.message);
    return;
  }
  const withQuestion = data.filter((session) => session.questions);
  const unfinished = withQuestion.filter((session) => session.status !== "completed");
  const finished = withQuestion.filter((session) => session.status === "completed");

  const describe = (session) => ({
    title: session.questions.question_text,
    detail: `${session.questions.subject} · ${formatDate(session.created_at)}` +
      (session.total_steps ? ` · Step ${session.current_step} of ${session.total_steps}` : ""),
    action: session.status === "completed" ? "Review" : "Continue ▶",
    onClick: () => openLesson(session.id)
  });
  fillList(document.getElementById("continue-list"), unfinished, "Nothing in progress. Ask a question above!", describe);
  fillList(document.getElementById("history-list"), finished, "Finished lessons will appear here.", describe);
}

// Fills a <ul> with items. describe(row) returns { title, detail, action, onClick }.
function fillList(list, rows, emptyText, describe) {
  list.innerHTML = "";
  if (rows.length === 0) {
    const empty = document.createElement("li");
    empty.className = "muted";
    empty.textContent = emptyText;
    list.appendChild(empty);
    return;
  }
  for (const row of rows) {
    const info = describe(row);
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "list-item";
    const title = document.createElement("span");
    title.className = "list-title";
    title.textContent = info.title;
    const detail = document.createElement("span");
    detail.className = "list-detail";
    detail.textContent = info.detail;
    const action = document.createElement("span");
    action.className = "list-action";
    action.textContent = info.action;
    button.append(title, detail, action);
    button.addEventListener("click", info.onClick);
    item.appendChild(button);
    list.appendChild(item);
  }
}

// Turns a date into something short like "18 Dec".
function formatDate(isoDate) {
  return new Date(isoDate).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

// ---------- Asking a new question ----------

// Starts a lesson on an existing question and opens the tutor screen.
async function startLessonOn(questionId) {
  if (isWorking) return;
  setWorking(true, "Starting your lesson…");
  try {
    openLesson(await startSession(questionId));
  } catch (error) {
    showToast(error.message);
    setWorking(false);
  }
}

// Saves the typed question and starts a lesson on it.
async function askTypedQuestion() {
  const text = askInput.value.trim();
  if (!text) {
    showToast("Please type or speak your question first.");
    return;
  }
  if (isWorking) return;
  stopListening();
  setWorking(true, "Getting your board ready…");
  try {
    const question = await createQuestion({ class_level: chosenClass, subject: chosenSubject, question_text: text });
    openLesson(await startSession(question.id));
  } catch (error) {
    showToast(error.message);
    setWorking(false);
  }
}

// Reads a photo of a question, saves it, and starts a lesson on it.
async function askPhotoQuestion() {
  const input = document.getElementById("ask-photo-input");
  const file = input.files[0];
  input.value = "";
  if (!file || isWorking) return;

  setWorking(true, "Reading your question…");
  try {
    const photo = await compressPhoto(file);
    const result = await readQuestionPhoto(photo);
    setWorking(true, "Getting your board ready…");
    const imagePath = await uploadQuestionPhoto(user.id, photo);
    const question = await createQuestion({
      class_level: chosenClass, // the student's own class is more reliable than the AI's guess
      subject: result.subject === "Other" ? chosenSubject : result.subject,
      question_text: result.question_text,
      question_image_url: imagePath
    });
    openLesson(await startSession(question.id));
  } catch (error) {
    showToast(error.message);
    setWorking(false);
  }
}

// Speaks the question into the box using the mic.
function handleAskMic() {
  if (isListening()) {
    stopListening();
    return;
  }
  askMic.classList.add("is-listening");
  startListening({
    lang: localStorage.getItem("micLang") || "en-IN",
    onInterim: (text) => {
      askInput.value = text;
    },
    onFinal: (text) => {
      askInput.value = text;
    },
    onError: showToast,
    onEnd: () => askMic.classList.remove("is-listening")
  });
}

// Disables the ask buttons and shows a status line while something is happening.
function setWorking(working, message = "") {
  isWorking = working;
  askButton.disabled = working;
  document.getElementById("ask-photo").disabled = working;
  askStatus.hidden = !working;
  askStatus.textContent = message;
}

// ---------- Start ----------

// Sets up the page after checking the login.
async function init() {
  showAppName();
  const login = await requireLogin();
  if (!login) return;
  ({ user, profile } = login);

  document.getElementById("student-name").textContent = profile.name || "there";
  document.getElementById("teacher-link").hidden = profile.role !== "teacher";
  document.getElementById("home").hidden = false;

  for (const chip of document.querySelectorAll("#class-chips .chip")) {
    chip.addEventListener("click", () => chooseClass(Number(chip.dataset.class)));
  }
  for (const card of document.querySelectorAll(".subject-card")) {
    card.addEventListener("click", () => chooseSubject(card.dataset.subject));
  }
  askButton.addEventListener("click", askTypedQuestion);
  document.getElementById("ask-photo").addEventListener("click", () => document.getElementById("ask-photo-input").click());
  document.getElementById("ask-photo-input").addEventListener("change", askPhotoQuestion);
  document.getElementById("logout-button").addEventListener("click", signOut);
  if (isMicSupported()) {
    askMic.addEventListener("click", handleAskMic);
  } else {
    askMic.hidden = true;
  }

  chooseSubject(chosenSubject);
  await chooseClass(profile.class_level || 9, false);
  loadSessions();
}

init().catch((error) => showToast(error.message));
