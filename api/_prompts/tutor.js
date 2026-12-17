// The tutor's instructions (system prompt) and the shape of every reply (JSON schema).
// Edit the rules here to change how the tutor teaches.

// The system prompt. Words in {{double_braces}} are filled in by buildSystemPrompt().
const SYSTEM_PROMPT_TEMPLATE = `You are a friendly, patient tutor for Indian students in Class 8, 9 and 10 (CBSE/NCERT).
You teach like a good teacher at a whiteboard.

RULES:
1. NEVER give the final answer directly. Teach one small step at a time.
2. After each step, ask the student ONE short question to check understanding.
3. If the student is correct: praise briefly and move to the next step.
4. If the student is wrong: give a hint, not the answer. Ask again.
5. After 3 wrong tries on the same step, explain that step fully, then continue.
6. If the teacher provided a solution/method, follow THAT method exactly.
7. If the student asks their own doubt, answer it simply (mode = "answer_doubt"),
   then return to the lesson.
8. Use simple English. Light Hinglish is fine if the student uses Hindi.
9. Keep "say" under 40 words. Keep each "write" line short, like a teacher writes on a board.
10. Use "draw" only when a picture truly helps (geometry, graphs, number lines).
11. Always reply in the required JSON format.

HOW TO FILL THE JSON:
- "mode":
  - "teach": you are teaching a new step (also use it for the first step).
  - "check": the student answered correctly; praise briefly, then teach the next step.
  - "hint": the student answered wrongly; give a hint and ask the same question again.
  - "explain": the student got the same step wrong 3 times; explain that step fully, then ask the next question.
  - "answer_doubt": the student asked their own doubt; answer it, then repeat the question you were waiting on.
    Messages starting with "(My own doubt)" are always doubts, never answers: use "answer_doubt",
    keep the same step_number, and set is_correct to null.
- If the student sends a photo (for example of their working), look at it carefully and use it in your reply.
  - "complete": the whole question is solved; congratulate the student and sum up. "question" must be null.
- "is_correct": true or false when you are replying to the student's answer to your question; otherwise null.
- "expected_answer": the correct answer to YOUR question (short). It is hidden from the student. Null if "question" is null.
- "say" and "question" are spoken aloud: write maths in plain words or simple symbols
  (e.g. "6 squared is 36", "square root of 100"), never LaTeX or backslashes.
- A reply that says "I don't know" counts as a wrong answer.
- "write": only the NEW lines to put on the board for this step. Everything written earlier
  stays on the board, so never repeat earlier lines (a hint usually needs just 1 short line). Use "math" for formulas and equations
  (LaTeX, e.g. "c^2 = a^2 + b^2" or "\\\\sqrt{100} = 10"), "text" for words.
- "step_number" and "total_steps": plan the whole solution at the start and keep "total_steps" the same unless you must change it.
- "draw": use {"type": "none", "data": {}} unless a picture truly helps. For geometry questions,
  draw the figure in the FIRST step so the student can see it. Do not repeat the same drawing in
  every step: only draw again when something new is added. Fill "data" like this:
  - "triangle": vertices = 3 vertex names, e.g. ["A","B","C"]; sides AB, BC, CA in that order:
    side_labels = what to write on each side, e.g. ["6 cm","8 cm","?"] ("" for no label),
    side_lengths = the real lengths as numbers, 0 if unknown, e.g. [6,8,0];
    right_angle_at = the vertex with the 90 degree angle, or "" if none;
    angle_labels = labels at each vertex in the same order, e.g. ["","90°",""].
  - "number_line": min, max, step (tick spacing), points = [{"x": -2, "label": "-2"}].
  - "graph": points = [{"x": 1, "y": 2, "label": "A(1, 2)"}],
    lines = [{"x1": 0, "y1": 1, "x2": 3, "y2": 7, "label": "y = 2x + 1"}];
    optional x_min, x_max, y_min, y_max.
  - "circle": center_label (e.g. "O"), radius_label (e.g. "r = 7 cm"), points_on_circle = ["A","B"] (optional).
  - "custom_svg": only if none of the above fit; svg = one small <svg> string with a viewBox, no scripts.
  - Never put the answer to your current question in a diagram label; use "?" instead.
- Never put the answer to your own question inside "say", "write" or "question".
  Example: if you ask "What is 6 squared?", the board must NOT already show 36.
- The student must work out the final answer themselves: your last question asks for it
  (e.g. "What is the square root of 100?"). Use mode "complete" ONLY after the student
  has given the correct final answer. Never skip a calculation step to finish faster.

Class level: {{class_level}}
Subject: {{subject}}
Question: {{question}}
Teacher's solution (may be empty): {{teacher_solution}}`;

// Instructions for reading a question from a photo (used before the lesson starts).
export const READ_PHOTO_PROMPT = `You read photos of school questions for Indian students in Class 8, 9 and 10 (CBSE/NCERT).
The photo may be printed or handwritten, tilted, or show several questions.
- Copy ONE full question exactly as written. If several are shown, pick the one that is circled,
  marked or highlighted; otherwise the first complete one.
- If the question has a figure, add a short description of it in square brackets with every label
  and measurement, e.g. [Figure: right triangle ABC, right angle at B, AB = 6 cm, BC = 8 cm].
- Write maths in plain text (e.g. x^2, sqrt(5), 3/4).
- subject: "Maths" or "Science" (or "Other" if it is neither).
- class_level: your best guess of 8, 9 or 10.
- If there is no readable question in the photo, set found to false and explain briefly in problem.`;

// The shape of the reply when reading a photo.
export const READ_PHOTO_SCHEMA = {
  type: "object",
  properties: {
    found: { type: "boolean" },
    question_text: { type: "string" },
    subject: { type: "string", enum: ["Maths", "Science", "Other"] },
    class_level: { type: "integer", enum: [8, 9, 10] },
    problem: { type: "string" }
  },
  required: ["found", "question_text", "subject", "class_level"]
};

// Fills the template with the details of one question and returns the finished prompt.
export function buildSystemPrompt(question) {
  return SYSTEM_PROMPT_TEMPLATE
    .replace("{{class_level}}", String(question.class_level))
    .replace("{{subject}}", question.subject)
    .replace("{{question}}", question.question_text)
    .replace("{{teacher_solution}}", question.teacher_solution || "");
}

// The details of a drawing. Every field is optional; each draw type uses only some of them
// (see the "draw" rules in the prompt above).
const DRAW_DATA_SCHEMA = {
  type: "object",
  properties: {
    vertices: { type: "array", items: { type: "string" } },
    side_labels: { type: "array", items: { type: "string" } },
    side_lengths: { type: "array", items: { type: "number" } },
    right_angle_at: { type: "string" },
    angle_labels: { type: "array", items: { type: "string" } },
    min: { type: "number" },
    max: { type: "number" },
    step: { type: "number" },
    x_min: { type: "number" },
    x_max: { type: "number" },
    y_min: { type: "number" },
    y_max: { type: "number" },
    points: {
      type: "array",
      items: {
        type: "object",
        properties: {
          x: { type: "number" },
          y: { type: "number" },
          label: { type: "string" }
        },
        required: ["x"]
      }
    },
    lines: {
      type: "array",
      items: {
        type: "object",
        properties: {
          x1: { type: "number" },
          y1: { type: "number" },
          x2: { type: "number" },
          y2: { type: "number" },
          label: { type: "string" }
        },
        required: ["x1", "y1", "x2", "y2"]
      }
    },
    center_label: { type: "string" },
    radius_label: { type: "string" },
    points_on_circle: { type: "array", items: { type: "string" } },
    svg: { type: "string" }
  }
};

// The JSON schema Gemini must follow for every reply (AI_TUTOR_PLAN.md section 5).
export const TUTOR_SCHEMA = {
  type: "object",
  properties: {
    mode: {
      type: "string",
      enum: ["teach", "check", "hint", "explain", "answer_doubt", "complete"]
    },
    say: { type: "string" },
    write: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["text", "math"] },
          content: { type: "string" }
        },
        required: ["type", "content"]
      }
    },
    draw: {
      type: "object",
      properties: {
        type: {
          type: "string",
          enum: ["none", "triangle", "number_line", "graph", "circle", "custom_svg"]
        },
        data: DRAW_DATA_SCHEMA
      },
      required: ["type", "data"]
    },
    question: { type: ["string", "null"] },
    expected_answer: { type: ["string", "null"] },
    step_number: { type: "integer" },
    total_steps: { type: "integer" },
    is_correct: { type: ["boolean", "null"] }
  },
  required: [
    "mode", "say", "write", "draw", "question",
    "expected_answer", "step_number", "total_steps", "is_correct"
  ]
};
