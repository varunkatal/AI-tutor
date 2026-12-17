// Sends the student's message to our server (/api/tutor) and returns the tutor's reply.

// Asks the tutor for the next step. Throws an Error with a friendly message if it fails.
export async function askTutor({ question, history, studentMessage }) {
  let response;
  try {
    response = await fetch("/api/tutor", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, history, studentMessage })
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
