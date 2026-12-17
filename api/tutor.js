// The tutor server function. For now it only says it is running.
// In Phase 1 it will call Gemini and return the tutor's JSON reply.
export default function handler(req, res) {
  res.status(200).json({ message: "Server is running. Tutor comes in Phase 1." });
}
