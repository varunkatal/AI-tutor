// "Add a question" page for the teacher: class, subject, chapter, the question (typed, or read
// from a photo), and the teacher's own method, which the tutor will follow.

import { requireLogin } from "./supabase.js";
import { createQuestion, uploadQuestionPhoto } from "./questions.js";
import { readQuestionPhoto } from "./tutor-api.js";
import { compressPhoto } from "./photo.js";
import { showToast, showAppName } from "./ui.js";

let teacher = null;
let photo = null; // the chosen photo (from photo.js), uploaded when the form is saved

const questionText = document.getElementById("question-text");
const photoStatus = document.getElementById("photo-status");
const saveButton = document.getElementById("save-button");

// Runs when a photo is chosen: shows it and fills in the question text from it.
async function handlePhoto() {
  const input = document.getElementById("photo-input");
  const file = input.files[0];
  input.value = "";
  if (!file) return;

  try {
    photo = await compressPhoto(file);
  } catch (error) {
    showToast(error.message);
    return;
  }
  const preview = document.getElementById("photo-preview");
  preview.src = photo.previewUrl;
  preview.hidden = false;

  showPhotoStatus("Reading the question from the photo…");
  try {
    const result = await readQuestionPhoto(photo);
    if (!questionText.value.trim()) {
      questionText.value = result.question_text;
    }
    showPhotoStatus("Question filled in from the photo. Please check it.");
  } catch (error) {
    showPhotoStatus("Couldn't read the photo. Please type the question.");
    showToast(error.message);
  }
}

// Shows a short note under the photo.
function showPhotoStatus(message) {
  photoStatus.textContent = message;
  photoStatus.hidden = false;
}

// Saves the question (uploading the photo first, if there is one).
async function handleSubmit(event) {
  event.preventDefault();
  const text = questionText.value.trim();
  if (!text) {
    showToast("Please type the question.");
    return;
  }

  saveButton.disabled = true;
  saveButton.textContent = "Saving…";
  try {
    const imagePath = photo ? await uploadQuestionPhoto(teacher.id, photo) : null;
    await createQuestion({
      class_level: Number(document.getElementById("class-level").value),
      subject: document.getElementById("subject").value,
      chapter: document.getElementById("chapter").value.trim() || null,
      question_text: text,
      teacher_solution: document.getElementById("teacher-solution").value.trim() || null,
      question_image_url: imagePath
    });
    location.href = "teacher.html?added=1";
  } catch (error) {
    showToast(error.message);
    saveButton.disabled = false;
    saveButton.textContent = "Save question";
  }
}

// Sets up the page (teacher only).
async function init() {
  showAppName();
  const login = await requireLogin({ teacherOnly: true });
  if (!login) return;
  teacher = login.user;
  document.getElementById("add-page").hidden = false;
  document.getElementById("photo-button").addEventListener("click", () => document.getElementById("photo-input").click());
  document.getElementById("photo-input").addEventListener("change", handlePhoto);
  document.getElementById("question-form").addEventListener("submit", handleSubmit);
}

init().catch((error) => showToast(error.message));
