// Teacher dashboard: totals, where students get stuck (steps with the most wrong answers),
// recent lessons, and the teacher's own questions.
// Row Level Security lets only the teacher read everyone's lessons.

import { supabase, requireLogin, signOut } from "./supabase.js";
import { startSession, openLesson } from "./questions.js";
import { showToast, showAppName } from "./ui.js";

// How many steps to list per question under "Where students get stuck".
const STUCK_STEPS_SHOWN = 3;

let teacher = null;

// Loads everything the dashboard needs in one go.
async function loadData() {
  const [sessions, profiles, wrongAnswers, questions] = await Promise.all([
    query(supabase
      .from("sessions")
      .select("id, status, current_step, total_steps, created_at, student_id, question_id, questions(question_text, subject, class_level)")
      .order("created_at", { ascending: false })
      .limit(200)),
    query(supabase.from("profiles").select("id, name, role")),
    // Each tutor reply with is_correct = false answers one wrong student answer.
    // "asked" is the tutor's question the student got wrong.
    query(supabase
      .from("messages")
      .select("session_id, step_number, asked:content->>question")
      .eq("role", "tutor")
      .eq("is_correct", false)
      .limit(5000)),
    query(supabase
      .from("questions")
      .select("id, question_text, subject, class_level, chapter, teacher_solution, created_at")
      .eq("created_by", teacher.id)
      .order("created_at", { ascending: false }))
  ]);
  return { sessions, profiles, wrongAnswers, questions };
}

// Runs a Supabase query and returns its rows, or throws a friendly error.
async function query(request) {
  const { data, error } = await request;
  if (error) throw new Error("Could not load the dashboard: " + error.message);
  return data;
}

// Shows the four numbers at the top.
function showStats({ sessions, profiles, wrongAnswers }) {
  const studentIds = new Set(sessions.map((s) => s.student_id).filter((id) => id !== teacher.id));
  const studentProfiles = profiles.filter((p) => p.role === "student");
  document.getElementById("stat-students").textContent = Math.max(studentIds.size, studentProfiles.length);
  document.getElementById("stat-lessons").textContent = sessions.length;
  document.getElementById("stat-completed").textContent = sessions.filter((s) => s.status === "completed").length;
  document.getElementById("stat-wrong").textContent = wrongAnswers.length;
}

// For every question with wrong answers: the steps where students went wrong most often.
function showStuckPoints({ sessions, wrongAnswers }) {
  const sessionById = new Map(sessions.map((s) => [s.id, s]));
  const byQuestion = new Map(); // question id → { question, lessons, steps: Map(step → { count, asked }) }

  for (const session of sessions) {
    if (!session.questions) continue;
    if (!byQuestion.has(session.question_id)) {
      byQuestion.set(session.question_id, { question: session.questions, lessons: 0, total: 0, steps: new Map() });
    }
    byQuestion.get(session.question_id).lessons++;
  }

  for (const wrong of wrongAnswers) {
    const session = sessionById.get(wrong.session_id);
    if (!session || !byQuestion.has(session.question_id)) continue;
    const entry = byQuestion.get(session.question_id);
    entry.total++;
    const step = entry.steps.get(wrong.step_number) || { count: 0, asked: wrong.asked };
    step.count++;
    entry.steps.set(wrong.step_number, step);
  }

  const list = document.getElementById("stuck-list");
  list.innerHTML = "";
  const withWrong = [...byQuestion.values()].filter((e) => e.total > 0).sort((a, b) => b.total - a.total);
  if (withWrong.length === 0) {
    list.appendChild(makeText("p", "No wrong answers yet. 🎉", "muted"));
    return;
  }

  for (const entry of withWrong) {
    const box = document.createElement("div");
    box.className = "stuck-item";
    box.appendChild(makeText("p", entry.question.question_text, "list-title"));
    box.appendChild(makeText("p",
      `Class ${entry.question.class_level} ${entry.question.subject} · ${entry.lessons} lesson(s) · ${entry.total} wrong answer(s)`,
      "list-detail"));
    const steps = document.createElement("ol");
    steps.className = "stuck-steps";
    const topSteps = [...entry.steps.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, STUCK_STEPS_SHOWN);
    for (const [stepNumber, step] of topSteps) {
      const item = document.createElement("li");
      item.appendChild(makeText("strong", `Step ${stepNumber}: ${step.count} wrong`));
      if (step.asked) item.appendChild(makeText("span", ` – "${step.asked}"`, "muted"));
      steps.appendChild(item);
    }
    box.appendChild(steps);
    list.appendChild(box);
  }
}

// Fills the "Recent lessons" table.
function showLessons({ sessions, profiles, wrongAnswers }) {
  const nameById = new Map(profiles.map((p) => [p.id, p.name || "Student"]));
  const wrongBySession = new Map();
  for (const wrong of wrongAnswers) {
    wrongBySession.set(wrong.session_id, (wrongBySession.get(wrong.session_id) || 0) + 1);
  }

  const rows = document.getElementById("lesson-rows");
  rows.innerHTML = "";
  if (sessions.length === 0) {
    const row = rows.insertRow();
    const cell = row.insertCell();
    cell.colSpan = 6;
    cell.className = "muted";
    cell.textContent = "No lessons yet.";
    return;
  }
  for (const session of sessions.slice(0, 50)) {
    const row = rows.insertRow();
    const isMe = session.student_id === teacher.id;
    row.insertCell().textContent = (nameById.get(session.student_id) || "Student") + (isMe ? " (you)" : "");
    row.insertCell().textContent = session.questions ? shorten(session.questions.question_text, 70) : "—";
    row.insertCell().textContent = session.status === "completed"
      ? "✅ Done"
      : session.total_steps ? `Step ${session.current_step} of ${session.total_steps}` : "Not started";
    row.insertCell().textContent = wrongBySession.get(session.id) || 0;
    row.insertCell().textContent = new Date(session.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
    const viewCell = row.insertCell();
    const link = document.createElement("a");
    link.href = `learn.html?session=${session.id}`;
    link.textContent = "View";
    viewCell.appendChild(link);
  }
}

// Lists the teacher's own questions, each with "Try" (start a lesson yourself) and "Delete".
function showQuestions({ questions }) {
  const list = document.getElementById("question-list");
  list.innerHTML = "";
  if (questions.length === 0) {
    list.appendChild(makeText("li", "No questions yet. Tap \"+ Add question\".", "muted"));
    return;
  }
  for (const question of questions) {
    const item = document.createElement("li");
    item.className = "question-row";
    const text = document.createElement("div");
    text.appendChild(makeText("p", question.question_text, "list-title"));
    const details = [`Class ${question.class_level}`, question.subject, question.chapter, question.teacher_solution ? "has your method" : ""];
    text.appendChild(makeText("p", details.filter(Boolean).join(" · "), "list-detail"));

    const tryButton = makeButton("▶ Try", "button button-small", async () => {
      try {
        openLesson(await startSession(question.id));
      } catch (error) {
        showToast(error.message);
      }
    });
    const deleteButton = makeButton("Delete", "button button-small button-danger", () => deleteQuestion(question));
    const actions = document.createElement("div");
    actions.className = "row-actions";
    actions.append(tryButton, deleteButton);
    item.append(text, actions);
    list.appendChild(item);
  }
}

// Deletes a question (and its lessons) after asking first.
async function deleteQuestion(question) {
  const sure = confirm(`Delete this question and all its lessons?\n\n${shorten(question.question_text, 120)}`);
  if (!sure) return;
  const { error } = await supabase.from("questions").delete().eq("id", question.id);
  if (error) {
    showToast("Could not delete: " + error.message);
    return;
  }
  showToast("Question deleted.", "info");
  refresh();
}

// ---------- Small helpers ----------

// Makes an element with text (textContent keeps it safe from HTML).
function makeText(tag, text, className = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

// Makes a button that runs onClick.
function makeButton(label, className, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

// Cuts long text and adds "…".
function shorten(text, maxLength) {
  return text.length > maxLength ? text.slice(0, maxLength - 1) + "…" : text;
}

// Loads and shows everything.
async function refresh() {
  const data = await loadData();
  showStats(data);
  showStuckPoints(data);
  showLessons(data);
  showQuestions(data);
}

// Sets up the page (teacher only).
async function init() {
  showAppName();
  const login = await requireLogin({ teacherOnly: true });
  if (!login) return;
  teacher = login.user;
  document.getElementById("logout-button").addEventListener("click", signOut);
  document.getElementById("dashboard").hidden = false;
  if (new URLSearchParams(location.search).get("added")) {
    showToast("Question added! ✅", "info");
  }
  await refresh();
}

init().catch((error) => showToast(error.message));
