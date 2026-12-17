// The tutor server function (Vercel). Every request must come from a logged-in user.
// It does two jobs:
// 1. A lesson turn: the browser sends the session id and the student's new message (and maybe
//    a photo). We load the question, the recent messages and the saved correct answer from the
//    database, ask Gemini for the next step, save everything, remove the hidden answer and send
//    the rest back.
// 2. action "read_photo": the browser sends a photo of a question; we send back the question as
//    text so a lesson can be created from it.

import { buildSystemPrompt, TUTOR_SCHEMA, READ_PHOTO_PROMPT, READ_PHOTO_SCHEMA } from "./_prompts/tutor.js";
import { generateJson, ProviderError } from "./_providers/gemini.js";
import { getUserFromToken, dbSelect, dbSelectOne, dbCount, dbInsert, dbUpsert, dbUpdate } from "./_db/supabase.js";

// Only this many past messages are sent to the AI (keeps us inside free-tier limits).
const MAX_HISTORY = 10;
// Most tutor messages one student can send per day (keeps the free Gemini quota safe).
const DAILY_LIMIT = 50;
// Longest student message we accept, in characters.
const MAX_MESSAGE_LENGTH = 1000;
// How long to wait before the one automatic retry when Gemini is busy (milliseconds).
const RETRY_DELAY_MS = 3000;
// Biggest photo we accept, as base64 text (about 2 MB of image). The browser shrinks photos first.
const MAX_IMAGE_CHARS = 3_000_000;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
// India is 5 hours 30 minutes ahead of UTC; the daily limit resets at midnight India time.
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const VALID_MODES = ["teach", "check", "hint", "explain", "answer_doubt", "complete"];
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Main entry point: Vercel calls this for every request to /api/tutor.
export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Please use POST." });
  }

  let user;
  try {
    user = await getUserFromToken(readToken(req));
  } catch (error) {
    console.error("Login check failed:", error.message);
    return res.status(500).json({ error: "The server is not set up yet (Supabase settings missing)." });
  }
  if (!user) {
    return res.status(401).json({ error: "Please log in again." });
  }

  if (req.body && req.body.action === "read_photo") {
    return readPhoto(req, res);
  }
  return lessonTurn(req, res, user);
}

// Takes the login token from the "Authorization: Bearer <token>" header.
function readToken(req) {
  const header = req.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice(7) : "";
}

// Job 1: one lesson turn (see the top of this file).
async function lessonTurn(req, res, user) {
  const input = readTurnInput(req.body);
  if (input.error) {
    return res.status(400).json({ error: input.error });
  }

  try {
    const session = await dbSelectOne(`sessions?id=eq.${input.sessionId}&select=*,questions(*)`);
    if (!session || session.student_id !== user.id || !session.questions) {
      return res.status(404).json({ error: "Lesson not found. Please go back to the home page." });
    }
    if (session.status === "completed") {
      return res.status(409).json({ error: "This lesson is already complete." });
    }

    const usedToday = await countMessagesToday(user.id);
    if (usedToday >= DAILY_LIMIT) {
      return res.status(429).json({ error: `You've used all ${DAILY_LIMIT} tutor messages for today. Come back tomorrow!` });
    }

    const history = await loadHistory(session.id);
    const saved = await dbSelectOne(`session_answers?session_id=eq.${session.id}&select=expected_answer`);
    const isFirstMessage = history.length === 0;

    const systemPrompt = buildSystemPrompt(session.questions);
    const messages = buildMessages(history, input.studentMessage, input.image, saved ? saved.expected_answer : null);
    const reply = await askGeminiWithRetry(systemPrompt, messages, TUTOR_SCHEMA, isValidReply);

    const expectedAnswer = reply.expected_answer || null;
    delete reply.expected_answer; // the student must never see the answer
    await saveTurn(session.id, input, reply, expectedAnswer, isFirstMessage);
    return res.status(200).json(reply);
  } catch (error) {
    return sendFailure(res, error);
  }
}

// Checks the request body for a lesson turn. Returns { error } if something is wrong.
function readTurnInput(body) {
  if (!body || typeof body !== "object") {
    return { error: "Missing request body." };
  }
  const sessionId = String(body.sessionId || "");
  if (!UUID_PATTERN.test(sessionId)) {
    return { error: "Lesson not found. Please go back to the home page." };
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
  return { sessionId, studentMessage, image };
}

// Counts the messages this student has sent today (India time) across all their lessons.
async function countMessagesToday(userId) {
  const indiaNow = new Date(Date.now() + IST_OFFSET_MS);
  const indiaMidnight = Date.UTC(indiaNow.getUTCFullYear(), indiaNow.getUTCMonth(), indiaNow.getUTCDate());
  const since = new Date(indiaMidnight - IST_OFFSET_MS).toISOString();
  return dbCount(
    `messages?select=id,sessions!inner(student_id)&sessions.student_id=eq.${userId}` +
    `&role=eq.student&created_at=gte.${since}`
  );
}

// Loads the last few messages of a session, oldest first, as { role, text } items.
async function loadHistory(sessionId) {
  const rows = await dbSelect(
    `messages?session_id=eq.${sessionId}&select=role,content&order=created_at.desc&limit=${MAX_HISTORY}`
  );
  return rows.reverse().map((row) => {
    if (row.role === "tutor") {
      return { role: "tutor", text: JSON.stringify(row.content) };
    }
    const text = row.content.text + (row.content.had_photo ? " [I sent a photo]" : "");
    return { role: "student", text };
  });
}

// Saves the student's message, the tutor's reply, the hidden correct answer and the progress.
async function saveTurn(sessionId, input, reply, expectedAnswer, isFirstMessage) {
  const now = Date.now();
  const studentRow = {
    session_id: sessionId,
    role: "student",
    content: { text: input.studentMessage, had_photo: Boolean(input.image), auto: isFirstMessage },
    step_number: reply.step_number,
    is_correct: reply.is_correct,
    created_at: new Date(now).toISOString()
  };
  const tutorRow = {
    session_id: sessionId,
    role: "tutor",
    content: reply,
    step_number: reply.step_number,
    is_correct: reply.is_correct,
    created_at: new Date(now + 1).toISOString() // 1 ms later, so the order is always right
  };

  await Promise.all([
    dbInsert("messages", [studentRow, tutorRow]),
    dbUpsert("session_answers", {
      session_id: sessionId,
      expected_answer: expectedAnswer,
      updated_at: new Date(now).toISOString()
    }),
    dbUpdate("sessions", `id=eq.${sessionId}`, {
      current_step: reply.step_number,
      total_steps: reply.total_steps,
      status: reply.mode === "complete" ? "completed" : "in_progress"
    })
  ]);
}

// Puts together what Gemini sees: the recent history plus the new student message (with its
// photo, if any). The list must start with a student message (Gemini needs that).
// Only the newest message carries a photo; older photos are not sent again.
function buildMessages(history, studentMessage, image, expectedAnswer) {
  const cleanHistory = [...history];
  while (cleanHistory.length > 0 && cleanHistory[0].role !== "student") {
    cleanHistory.shift();
  }
  const note = answerCheckNote(cleanHistory, expectedAnswer);
  return [...cleanHistory, { role: "student", text: studentMessage + note, image }];
}

// Builds a note for the AI about the student's answer: the saved correct answer to the last
// question, and how many wrong tries there have been (rule 5: explain after 3 wrong tries).
function answerCheckNote(history, expectedAnswer) {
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

  // First the correct answer, then how to judge, then what to do if it is wrong.
  // (Saying "this is the last try" alone made the AI mark correct answers as wrong.)
  const answerHint = expectedAnswer
    ? `The saved correct answer is: "${expectedAnswer}" (never show it to the student). `
    : `First work out the correct answer yourself. `;
  const ifWrong = wrongCount >= 2
    ? `use mode "explain" (that makes 3 wrong tries)`
    : `use mode "hint" and do NOT reveal the answer`;
  return `\n\n(Note for tutor: your last question was "${lastReply.question}". ${answerHint}` +
    `Compare it with the student's answer. ` +
    `Equivalent answers count as correct (e.g. "13", "13 cm", "PR = 13"). ` +
    `If it is correct: mode "check", is_correct true. ` +
    `If it is wrong: ${ifWrong}, is_correct false. ` +
    `If the message is the student's own doubt, use "answer_doubt". ` +
    `Wrong tries on this question so far: ${wrongCount}.)`;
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
  if (!(error instanceof ProviderError) && error.message.startsWith("Database")) {
    return res.status(500).json({ error: "Could not load or save your lesson. Please try again." });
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
