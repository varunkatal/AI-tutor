// Shared helpers for questions and lessons (sessions): used by the home page and the teacher pages.

import { supabase } from "./supabase.js";

// Saves a new question and returns it. `fields` has class_level, subject, question_text and
// optionally chapter, teacher_solution, question_image_url.
export async function createQuestion(fields) {
  const { data, error } = await supabase.from("questions").insert(fields).select().single();
  if (error) throw new Error("Could not save the question: " + error.message);
  return data;
}

// Starts a new lesson for the logged-in student on a question, and returns its id.
export async function startSession(questionId) {
  const { data, error } = await supabase.from("sessions").insert({ question_id: questionId }).select("id").single();
  if (error) throw new Error("Could not start the lesson: " + error.message);
  return data.id;
}

// Uploads a photo (from photo.js) to the private "question-images" storage and returns its path.
export async function uploadQuestionPhoto(userId, photo) {
  const blob = await (await fetch(photo.previewUrl)).blob();
  const path = `${userId}/${Date.now()}.jpg`;
  const { error } = await supabase.storage.from("question-images").upload(path, blob, { contentType: "image/jpeg" });
  if (error) throw new Error("Could not upload the photo: " + error.message);
  return path;
}

// Returns a temporary link (valid 1 hour) to show a private question photo, or "" on failure.
export async function photoLink(path) {
  if (!path) return "";
  const { data, error } = await supabase.storage.from("question-images").createSignedUrl(path, 3600);
  return error ? "" : data.signedUrl;
}

// Goes to the tutor screen for a lesson.
export function openLesson(sessionId) {
  location.href = `learn.html?session=${sessionId}`;
}
