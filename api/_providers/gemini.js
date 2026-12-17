// Talks to the Google Gemini REST API. All Gemini-specific code lives here,
// so another AI provider can be added later without touching the rest of the app.

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models";

// How long to wait for Gemini before giving up (in milliseconds).
// Two tries plus the retry wait must fit inside the 60 seconds set in vercel.json.
const TIMEOUT_MS = 25000;

// An error that also remembers the HTTP status, e.g. 429 = too many requests.
export class ProviderError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// Turns our simple history items into the "contents" list Gemini expects.
// Student messages become "user" turns; tutor replies become "model" turns.
// A message may carry a photo: { mimeType, data } where data is base64 text.
function toGeminiContents(messages) {
  return messages.map((message) => {
    const parts = [];
    if (message.image) {
      parts.push({ inlineData: { mimeType: message.image.mimeType, data: message.image.data } });
    }
    parts.push({ text: message.text });
    return { role: message.role === "tutor" ? "model" : "user", parts };
  });
}

// Sends one request to Gemini and returns the reply text (a JSON string).
// Throws a ProviderError if Gemini answers with an error or takes too long.
export async function generateJson({ systemPrompt, messages, schema }) {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  const model = (process.env.GEMINI_MODEL || "").trim();
  if (!apiKey || !model) {
    throw new ProviderError("GEMINI_API_KEY or GEMINI_MODEL is missing in .env", 500);
  }

  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: toGeminiContents(messages),
    generationConfig: {
      responseMimeType: "application/json",
      responseJsonSchema: schema
    }
  };

  // Optional: let the model "think" before answering (more careful, a bit slower).
  // Set GEMINI_THINKING_LEVEL in .env to "low", "medium" or "high"; leave it empty to skip.
  const thinkingLevel = (process.env.GEMINI_THINKING_LEVEL || "").trim();
  if (thinkingLevel) {
    body.generationConfig.thinkingConfig = { thinkingLevel };
  }

  let response;
  try {
    response = await fetch(`${GEMINI_URL}/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (error) {
    // Network problem or timeout: treat like "busy" so we retry once.
    throw new ProviderError("Gemini did not answer in time: " + error.message, 503);
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const reason = data.error ? data.error.message : response.statusText;
    throw new ProviderError("Gemini error: " + reason, response.status);
  }

  const parts = data.candidates?.[0]?.content?.parts || [];
  const text = parts.map((part) => part.text || "").join("");
  if (!text) {
    throw new ProviderError("Gemini sent an empty reply", 502);
  }
  return text;
}
