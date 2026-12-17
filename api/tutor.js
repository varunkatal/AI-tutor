// The tutor server function (Vercel). The browser sends the question, the recent chat
// and the student's new message; this function asks Gemini for the next tutor step,
// checks the reply, removes the hidden answer and sends the rest back.

import { buildSystemPrompt, TUTOR_SCHEMA } from "./_prompts/tutor.js";
import { generateJson, ProviderError } from "./_providers/gemini.js";

// Only this many past messages are sent to the AI (keeps us inside free-tier limits).
const MAX_HISTORY = 10;
// Longest student message we accept, in characters.
const MAX_MESSAGE_LENGTH = 1000;
// How long to wait before the one automatic retry when Gemini is busy (milliseconds).
const RETRY_DELAY_MS = 3000;

const VALID_MODES = ["teach", "check", "hint", "explain", "answer_doubt", "complete"];

// Main entry point: Vercel calls this for every request to /api/tutor.
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Please use POST." });
  }

  const input = readInput(req.body);
  if (input.error) {
    return res.status(400).json({ error: input.error });
  }

  const systemPrompt = buildSystemPrompt(input.question);
  const messages = buildMessages(input.history, input.studentMessage);

  try {
    const reply = await askGeminiWithRetry(systemPrompt, messages);
    delete reply.expected_answer; // the student must never see the answer
    return res.status(200).json(reply);
  } catch (error) {
    console.error("Tutor failed:", error.message);
    if (isBusyError(error)) {
      return res.status(429).json({ error: "The tutor is busy. Please wait a moment and try again." });
    }
    return res.status(502).json({ error: "The tutor could not answer just now. Please try again." });
  }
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

  const history = Array.isArray(body.history) ? body.history : [];
  return { question, studentMessage, history };
}

// Keeps the last few valid history items, adds the new student message,
// and makes sure the list starts with a student message (Gemini needs that).
function buildMessages(history, studentMessage) {
  const cleanHistory = history
    .filter((item) => (item.role === "student" || item.role === "tutor") && typeof item.text === "string")
    .slice(-MAX_HISTORY);

  while (cleanHistory.length > 0 && cleanHistory[0].role !== "student") {
    cleanHistory.shift();
  }

  const note = wrongTriesNote(cleanHistory);
  return [...cleanHistory, { role: "student", text: studentMessage + note }];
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

  const triesLeft = 3 - wrongCount;
  if (triesLeft > 1) {
    return `\n\n(Note for tutor: wrong tries on this question so far: ${wrongCount}. ` +
      `If this answer is wrong, use mode "hint" and do NOT explain or reveal the answer.)`;
  }
  return `\n\n(Note for tutor: wrong tries on this question so far: ${wrongCount}. ` +
    `If this answer is also wrong, that is 3 wrong tries: use mode "explain".)`;
}

// Asks Gemini for a reply. Retries once if Gemini is busy or sends a bad reply.
async function askGeminiWithRetry(systemPrompt, messages) {
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const text = await generateJson({ systemPrompt, messages, schema: TUTOR_SCHEMA });
      const reply = parseJson(text);
      if (isValidReply(reply)) {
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
