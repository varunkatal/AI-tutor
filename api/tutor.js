// The tutor server function (Vercel). It does two jobs:
// 1. Normal turn: the browser sends the question, the recent chat and the student's new
//    message (and maybe a photo); we ask Gemini for the next tutor step, check the reply,
//    remove the hidden answer and send the rest back.
// 2. action "read_photo": the browser sends a photo of a question; we send back the
//    question as text so the lesson can start.

import { buildSystemPrompt, TUTOR_SCHEMA, READ_PHOTO_PROMPT, READ_PHOTO_SCHEMA } from "./_prompts/tutor.js";
import { generateJson, ProviderError } from "./_providers/gemini.js";

// Only this many past messages are sent to the AI (keeps us inside free-tier limits).
const MAX_HISTORY = 10;
// Longest student message we accept, in characters.
const MAX_MESSAGE_LENGTH = 1000;
// How long to wait before the one automatic retry when Gemini is busy (milliseconds).
const RETRY_DELAY_MS = 3000;
// Biggest photo we accept, as base64 text (about 2 MB of image). The browser shrinks photos first.
const MAX_IMAGE_CHARS = 3_000_000;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

const VALID_MODES = ["teach", "check", "hint", "explain", "answer_doubt", "complete"];

// Main entry point: Vercel calls this for every request to /api/tutor.
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Please use POST." });
  }

  if (req.body && req.body.action === "read_photo") {
    return readPhoto(req, res);
  }

  const input = readInput(req.body);
  if (input.error) {
    return res.status(400).json({ error: input.error });
  }

  const systemPrompt = buildSystemPrompt(input.question);
  const messages = buildMessages(input.history, input.studentMessage, input.image);

  try {
    const reply = await askGeminiWithRetry(systemPrompt, messages, TUTOR_SCHEMA, isValidReply);
    delete reply.expected_answer; // the student must never see the answer
    return res.status(200).json(reply);
  } catch (error) {
    return sendFailure(res, error);
  }
}

// Job 2: reads the question from a photo and returns { question_text, subject, class_level }.
async function readPhoto(req, res) {
  const image = readImage(req.body.image);
  if (!image || image.error) {
    return res.status(400).json({ error: (image && image.error) || "Please choose a photo." });
  }

  const messages = [{ role: "student", text: "Read the question in this photo.", image }];
  try {
    const result = await askGeminiWithRetry(READ_PHOTO_PROMPT, messages, READ_PHOTO_SCHEMA, isValidPhotoResult);
    if (!result.found || !result.question_text.trim()) {
      const reason = result.problem ? " (" + result.problem + ")" : "";
      return res.status(422).json({ error: "I couldn't find a question in that photo" + reason + ". Please try a clearer photo." });
    }
    return res.status(200).json({
      question_text: result.question_text.trim(),
      subject: result.subject,
      class_level: result.class_level
    });
  } catch (error) {
    return sendFailure(res, error);
  }
}

// Sends a friendly error to the browser (and logs the real one for the owner).
function sendFailure(res, error) {
  console.error("Tutor failed:", error.message);
  if (isBusyError(error)) {
    return res.status(429).json({ error: "The tutor is busy. Please wait a moment and try again." });
  }
  return res.status(502).json({ error: "The tutor could not answer just now. Please try again." });
}

// Checks a photo sent by the browser: { mimeType, data } with base64 data.
// Returns null if there is no photo, { error } if it is not usable, or the clean photo.
function readImage(image) {
  if (!image) return null;
  if (typeof image !== "object" || typeof image.data !== "string" || !IMAGE_TYPES.includes(image.mimeType)) {
    return { error: "That photo type is not supported. Please use a JPG or PNG photo." };
  }
  if (image.data.length > MAX_IMAGE_CHARS) {
    return { error: "That photo is too big. Please try a smaller one." };
  }
  if (!/^[A-Za-z0-9+/=]+$/.test(image.data)) {
    return { error: "That photo could not be read. Please try again." };
  }
  return { mimeType: image.mimeType, data: image.data };
}

// Checks the request body and pulls out the parts we need.
// Returns { error } if something is missing or wrong.
function readInput(body) {
  if (!body || typeof body !== "object") {
    return { error: "Missing request body." };
  }

  const question = body.question || {};
  if (!question.question_text || !question.subject || !question.class_level) {
    return { error: "The question needs question_text, subject and class_level." };
  }

  const studentMessage = String(body.studentMessage || "").trim();
  if (!studentMessage) {
    return { error: "Please type a message." };
  }
  if (studentMessage.length > MAX_MESSAGE_LENGTH) {
    return { error: "That message is too long. Please keep it short." };
  }

  const image = readImage(body.image);
  if (image && image.error) {
    return { error: image.error };
  }

  const history = Array.isArray(body.history) ? body.history : [];
  return { question, studentMessage, history, image };
}

// Keeps the last few valid history items, adds the new student message (with its photo,
// if any), and makes sure the list starts with a student message (Gemini needs that).
// Only the newest message carries a photo; older photos are not sent again.
function buildMessages(history, studentMessage, image) {
  const cleanHistory = history
    .filter((item) => (item.role === "student" || item.role === "tutor") && typeof item.text === "string")
    .slice(-MAX_HISTORY);

  while (cleanHistory.length > 0 && cleanHistory[0].role !== "student") {
    cleanHistory.shift();
  }

  const note = wrongTriesNote(cleanHistory);
  return [...cleanHistory, { role: "student", text: studentMessage + note, image }];
}

// Counts the wrong answers the student has already given to the CURRENT question,
// and returns a note telling the AI whether to hint or explain (rule 5: explain after 3).
function wrongTriesNote(history) {
  const tutorReplies = history
    .filter((item) => item.role === "tutor")
    .map((item) => parseJson(item.text))
    .filter((reply) => reply !== null);

  const lastReply = tutorReplies[tutorReplies.length - 1];
  if (!lastReply || !lastReply.question) return "";

  // Walk back through the tutor's replies while it was still hinting on this same question.
  let wrongCount = 0;
  for (let i = tutorReplies.length - 1; i >= 0; i--) {
    const reply = tutorReplies[i];
    if (reply.mode === "answer_doubt") continue; // a doubt does not count as a try
    if (reply.mode === "hint" && reply.step_number === lastReply.step_number) {
      wrongCount++;
    } else {
      break;
    }
  }

  // First tell the AI to check the answer carefully, THEN what to do if it is wrong.
  // (Saying "this is the last try" alone made the AI mark correct answers as wrong.)
  const ifWrong = wrongCount >= 2
    ? `use mode "explain" (that makes 3 wrong tries)`
    : `use mode "hint" and do NOT reveal the answer`;
  return `\n\n(Note for tutor: first work out the correct answer to your last question ` +
    `("${lastReply.question}") yourself, then compare it with the student's answer. ` +
    `Equivalent answers count as correct (e.g. "13", "13 cm", "PR = 13"). ` +
    `If it is correct: mode "check", is_correct true. ` +
    `If it is wrong: ${ifWrong}, is_correct false. ` +
    `Wrong tries on this question so far: ${wrongCount}.)`;
}

// Asks Gemini for a reply that follows `schema` and passes the `isValid` check.
// Retries once if Gemini is busy or sends a bad reply.
async function askGeminiWithRetry(systemPrompt, messages, schema, isValid) {
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const text = await generateJson({ systemPrompt, messages, schema });
      const reply = parseJson(text);
      if (isValid(reply)) {
        return reply;
      }
      lastError = new Error("Gemini reply did not match the schema: " + text.slice(0, 200));
    } catch (error) {
      lastError = error;
      if (isBusyError(error) && attempt === 1) {
        await wait(RETRY_DELAY_MS);
      }
    }
  }
  throw lastError;
}

// Checks that the reply has every field with the right type.
function isValidReply(reply) {
  if (!reply || typeof reply !== "object") return false;
  if (!VALID_MODES.includes(reply.mode)) return false;
  if (typeof reply.say !== "string") return false;
  if (!Array.isArray(reply.write)) return false;
  const writeOk = reply.write.every(
    (line) => line && (line.type === "text" || line.type === "math") && typeof line.content === "string"
  );
  if (!writeOk) return false;
  if (!reply.draw || typeof reply.draw.type !== "string") return false;
  if (reply.question !== null && typeof reply.question !== "string") return false;
  if (!Number.isInteger(reply.step_number) || !Number.isInteger(reply.total_steps)) return false;
  if (reply.is_correct !== null && typeof reply.is_correct !== "boolean") return false;
  return true;
}

// Checks the reply from reading a photo.
function isValidPhotoResult(result) {
  return Boolean(result) && typeof result.found === "boolean" && typeof result.question_text === "string";
}

// True when Gemini is busy or rate-limited (worth waiting and trying again).
function isBusyError(error) {
  return error instanceof ProviderError && (error.status === 429 || error.status === 503);
}

// Turns a JSON string into an object, or returns null if it is not valid JSON.
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// Waits for the given number of milliseconds.
function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
