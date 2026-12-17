// Talks to our server (/api/tutor): asks for the next tutor step, or reads a question from a photo.

// Asks the tutor for the next step. image (optional) is { mimeType, data } from photo.js.
// Throws an Error with a friendly message if it fails.
export async function askTutor({ question, history, studentMessage, image }) {
  const body = { question, history, studentMessage };
  if (image) {
    body.image = { mimeType: image.mimeType, data: image.data };
  }
  return postToTutor(body);
}

// Sends a photo of a question and gets back { question_text, subject, class_level }.
export async function readQuestionPhoto(image) {
  return postToTutor({ action: "read_photo", image: { mimeType: image.mimeType, data: image.data } });
}

// Sends any request to /api/tutor and returns the JSON reply, or throws a friendly Error.
async function postToTutor(body) {
  let response;
  try {
    response = await fetch("/api/tutor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
  } catch {
    throw new Error("Cannot reach the server. Is your internet (or vercel dev) running?");
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Something went wrong. Please try again.");
  }
  return data;
}
