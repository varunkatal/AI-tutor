# AI Tutor App – Build Plan (Testing Version, HTML + CSS + JavaScript)

> **For Claude Code:** This is the full plan for the app. Build it phase by phase, in order.
> Finish and test each phase before starting the next.
> **Use only plain HTML, CSS and JavaScript** — no React, no Next.js, no TypeScript, no build step (no Webpack/Vite).
> Libraries are loaded from a CDN with `<script>` tags. Ask the owner (Varun) before changing the tech stack.

---

## 1. What we are building

An AI tutor web app for Class 8–10 students that teaches like a real teacher at a whiteboard.

- The **teacher** (Varun) adds doubts/questions (typed or as a photo), optionally with his own solution and method.
- The **student** opens a doubt, and the AI teaches it **step by step**:
  - It **speaks** each step aloud (voice output).
  - It **writes** each step on a **handwritten-style whiteboard**, in sync with the voice.
  - It **draws** a diagram or graph when useful.
  - After each step it **asks the student a question** and waits.
  - The student answers by **voice or text**. The AI checks the answer: right → next step, wrong → hint (never the answer directly). After 3 wrong tries it explains that step.
- **Two-way doubts:** the student can interrupt at any time with their own doubt (voice, text, or photo), and the AI answers it, then returns to the lesson.
- At the end the student can **download notes** (whiteboard + diagrams) as a PDF and **replay the voice** of any step.

**Current goal:** a working test version for the owner only. Not for real students yet. Total running cost must stay **₹0**.

---

## 2. Tech stack (all free, no build step)

| Part | Choice | Notes |
|---|---|---|
| Pages | **Plain HTML files** | One HTML file per screen |
| Styling | **Plain CSS** (one shared `style.css` + page CSS if needed) | Mobile-first, CSS variables for colours, Flexbox/Grid |
| Logic | **Plain JavaScript (ES modules)** | `<script type="module">`, one JS file per feature |
| AI | **Google Gemini API, free tier** | Called **only** from the small server function (see below). Use a **Flash** model on the free tier |
| Server (tiny) | **Vercel Serverless Function in plain JavaScript** (`/api/tutor.js`, Node) | Needed only to hide the Gemini API key. Uses `fetch` to the Gemini REST API — no SDK required |
| Voice input | **Browser Web Speech API** (`webkitSpeechRecognition`) | Free. Chrome on desktop and Android. Languages: `en-IN`, `hi-IN` |
| Voice output | **Browser `speechSynthesis`** | Free. Prefer an `en-IN` or `hi-IN` voice if available |
| Handwritten board | **HTML + CSS animation + `Kalam` font** (Google Fonts, supports Hindi; fallback `Caveat`) | Writing effect with CSS `clip-path` / width reveal, or SVG stroke animation |
| Math | **KaTeX** via CDN | Fractions, roots, powers on the board |
| Diagrams | **Inline SVG built with JavaScript** from AI data | Never use AI image generation for diagrams |
| Database + login | **Supabase free tier** via CDN (`@supabase/supabase-js` ESM build) | Postgres + Auth + Storage |
| Notes PDF | **html2canvas + jsPDF** via CDN | Exports the whiteboard |
| Hosting | **Vercel free tier** | Serves the static files and the `/api` function together, free `*.vercel.app` URL |

### CDN links (pin versions in the code)
- KaTeX: `https://cdn.jsdelivr.net/npm/katex/dist/katex.min.js` + `katex.min.css`
- Supabase: `https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm`
- html2canvas: `https://cdn.jsdelivr.net/npm/html2canvas/dist/html2canvas.min.js`
- jsPDF: `https://cdn.jsdelivr.net/npm/jspdf/dist/jspdf.umd.min.js`
- DOMPurify (to clean AI-made SVG): `https://cdn.jsdelivr.net/npm/dompurify/dist/purify.min.js`
- Fonts: Google Fonts `Kalam`, `Caveat`, `Poppins`

**Rules:**
- The Gemini API key must **never** appear in any HTML/JS file sent to the browser. Only `/api/tutor.js` reads it from environment variables.
- The Supabase **anon** key is allowed in the browser (it is designed for that); data is protected by Row Level Security. The **service role** key must never be in the browser.
- Do not add any paid service. Do not add a framework.

---

## 3. Environment variables

Set these in Vercel (Project → Settings → Environment Variables) and in a local `.env` file for `vercel dev`:

```
GEMINI_API_KEY=            # from aistudio.google.com
GEMINI_MODEL=              # a free-tier Flash model name, chosen in AI Studio
```

Supabase URL and anon key go in `js/config.js` (safe for the browser):

```js
export const SUPABASE_URL = "https://xxxx.supabase.co";
export const SUPABASE_ANON_KEY = "public-anon-key";
```

Add `.env` to `.gitignore`. Provide `.env.example` with empty values.

---

## 4. How one tutoring turn works

```
Student speaks / types / uploads photo
        │
        ▼
Browser speech-to-text (free)  ──►  fetch("/api/tutor")  (Vercel function)
                                         │
                                         ▼
                      Gemini REST API (system prompt + question + solution
                                      + conversation history [+ image])
                                         │
                                         ▼
                         Structured JSON reply (see section 5)
                                         │
        ┌────────────────────────────────┼──────────────────────────┐
        ▼                                ▼                          ▼
 speechSynthesis speaks "say"   Board animates "write" lines   SVG diagram from "draw"
        │
        ▼
 AI's "question" is shown and spoken → mic waits for the student's answer
```

---

## 5. AI response format (structured JSON)

In `/api/tutor.js`, call Gemini with `responseMimeType: "application/json"` and a `responseSchema`, so every reply has exactly this shape:

```json
{
  "mode": "teach | check | hint | explain | answer_doubt | complete",
  "say": "What the tutor speaks aloud for this step (short, simple, Hinglish allowed).",
  "write": [
    { "type": "text", "content": "Given: a = 3, b = 4" },
    { "type": "math", "content": "c^2 = a^2 + b^2" }
  ],
  "draw": {
    "type": "none | triangle | number_line | graph | circle | custom_svg",
    "data": {}
  },
  "question": "Question for the student, or null if the lesson is complete.",
  "expected_answer": "Correct answer to the question (server keeps it; not shown to the student).",
  "step_number": 2,
  "total_steps": 5,
  "is_correct": true
}
```

- `math` lines are rendered with `katex.render()`. `text` lines use the handwriting font.
- `expected_answer` is **never shown** in the UI. Better: the server removes it before sending the reply to the browser and stores it in the session (Supabase) for the next check.
- `is_correct` is only filled when `mode` is `check`.
- The server validates the JSON. If invalid, retry once, then return a friendly error.

Example server call (plain JS, Node 18+ has `fetch` built in):

```js
// api/tutor.js
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const { systemPrompt, history, studentMessage, imageBase64 } = req.body;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${process.env.GEMINI_MODEL}:generateContent`;
  const body = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents: [...history, { role: "user", parts: buildParts(studentMessage, imageBase64) }],
    generationConfig: { responseMimeType: "application/json", responseSchema: TUTOR_SCHEMA }
  };

  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
    body: JSON.stringify(body)
  });
  // parse, validate, strip expected_answer, return JSON
}
```

(Claude Code: check the current Gemini REST docs for the exact field names before finalising.)

---

## 6. Tutor system prompt (starting version)

Store this in `api/_prompts/tutor.js` (server side) so it is easy to edit.

```
You are a friendly, patient tutor for Indian students in Class 8, 9 and 10 (CBSE/NCERT).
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

Class level: {{class_level}}
Subject: {{subject}}
Question: {{question}}
Teacher's solution (may be empty): {{teacher_solution}}
```

---

## 7. Database schema (Supabase)

Run in the Supabase SQL editor (`supabase/schema.sql`):

```sql
-- Questions / doubts added by the teacher
create table questions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  class_level int check (class_level in (8, 9, 10)),
  subject text not null,            -- e.g. 'Maths', 'Science'
  chapter text,
  question_text text,
  question_image_url text,          -- Supabase Storage path, optional
  teacher_solution text,            -- optional, AI must follow this method
  created_by uuid references auth.users(id)
);

-- One tutoring session = one student working through one question
create table sessions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  question_id uuid references questions(id) on delete cascade,
  student_id uuid references auth.users(id),
  status text default 'in_progress',  -- 'in_progress' | 'completed'
  current_step int default 1,
  total_steps int
);

-- Every message in a session (for history + teacher report)
create table messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  session_id uuid references sessions(id) on delete cascade,
  role text check (role in ('student', 'tutor')),
  content jsonb not null,           -- student text, or the full tutor JSON reply
  step_number int,
  is_correct boolean
);

-- Simple profiles with a role
create table profiles (
  id uuid primary key references auth.users(id),
  name text,
  role text check (role in ('teacher', 'student')) default 'student',
  class_level int
);
```

- Enable **Row Level Security** on every table: students see only their own sessions/messages; the teacher sees everything.
- Storage bucket: `question-images` (private).

---

## 8. Folder structure

```
ai-tutor/
├── index.html                # Home: class selector, subject cards, "Ask" box
├── login.html
├── learn.html                # Tutor screen: whiteboard + voice + chat (?session=ID)
├── teacher.html              # Teacher dashboard: questions + stuck points
├── teacher-new.html          # Add question (text/photo + solution)
├── css/
│   ├── style.css             # Shared: colours, fonts, buttons, layout
│   ├── whiteboard.css        # Board look + writing animation
│   └── teacher.css
├── js/
│   ├── config.js             # Supabase URL + anon key
│   ├── supabase.js           # createClient, auth helpers
│   ├── tutor-api.js          # fetch("/api/tutor") wrapper
│   ├── learn.js              # Main flow of the tutor screen
│   ├── whiteboard.js         # Adds text/math lines with animation
│   ├── diagram.js            # Builds SVG for triangle, number line, graph, circle
│   ├── mic.js                # Web Speech API input
│   ├── speaker.js            # speechSynthesis: speak, stop, replay, speed
│   ├── notes-pdf.js          # html2canvas + jsPDF export
│   ├── home.js
│   └── teacher.js
├── api/
│   ├── tutor.js              # Vercel function: calls Gemini, returns JSON
│   ├── _prompts/tutor.js     # System prompt template + response schema
│   └── _providers/gemini.js  # Gemini REST call
│                             # (`_` = Vercel does not make these public endpoints)
├── assets/                   # Mascot, icons
├── supabase/schema.sql       # Section 7
├── .env.example
├── .gitignore
└── README.md                 # Setup steps
```

---

## 9. Build phases

### Phase 0 – Setup
- [x] Create the folder structure above with empty files.
- [x] Install Node.js (LTS) and the Vercel CLI: `npm i -g vercel`.
- [x] Add `.env` (Gemini key + model), `.env.example`, `.gitignore`, README. *(owner still pastes the key + model into `.env`)*
- [ ] ~~Create Supabase project, run `supabase/schema.sql`, put URL + anon key in `js/config.js`.~~ *Moved to Phase 6 (decided 17 Dec 2026).*
- [x] Run locally with `vercel dev` (serves HTML and `/api` together).

**Done when:** `vercel dev` runs and `index.html` opens at `http://localhost:3000`.

### Phase 1 – Text tutor (no voice, no board)
> Decided 17 Dec 2026: the server builds the system prompt itself (the browser never sends it). Until Phase 6, Gemini checks answers from the conversation; `expected_answer` is still stripped before the reply reaches the browser.
- [x] `api/tutor.js` calls Gemini with the schema from section 5 and returns validated JSON.
- [x] `learn.html` + `learn.js`: hard-coded sample Class 9 maths question; shows `say`, `write` lines and `question` as plain text; text box to answer.
- [x] The step flow works: correct → next step; wrong → hint; 3 wrong → explain.

**Done when:** a full question can be solved by chatting, and the AI never reveals the final answer early.

### Phase 2 – Voice
> Decided 17 Dec 2026: phone testing needs an `https` link, so make a Vercel preview deploy in this phase.
- [x] `mic.js`: tap to talk, live transcript, sends it as the student message. Language toggle English/Hindi.
- [x] `speaker.js`: speaks `say` then `question`. Buttons: replay step, stop, speed (0.8x / 1x / 1.2x).
- [x] Show a clear message if speech recognition isn't supported ("Please open in Chrome").

**Done when:** a full question can be solved hands-free on an Android phone in Chrome.

### Phase 3 – Handwritten whiteboard
- [x] `whiteboard.js` + `whiteboard.css`: dark green or white board, `Kalam` font, each line appears with a writing animation.
- [x] `math` lines rendered with KaTeX and revealed with the same animation.
- [x] Sync: a line starts writing when the voice starts; animation length roughly matches speech length.
- [x] Board keeps all previous steps (scrollable), like real notes.

**Done when:** the board looks like a teacher writing while talking.

### Phase 4 – Diagrams
- [x] `diagram.js` builds SVG for `triangle` (labelled sides/angles), `number_line`, `graph` (points/lines), `circle`.
- [x] `custom_svg`: clean with DOMPurify before inserting.
- [x] Diagrams appear on the board next to the related step.

**Done when:** a Pythagoras question shows a correctly labelled right triangle.

### Phase 5 – Photos and two-way doubts
> Decided 18 Dec 2026: model `gemini-3.5-flash-lite` with `GEMINI_THINKING_LEVEL=medium` (without thinking it marked correct answers wrong ~50% of the time; ~8 s per reply). Board made full-height: most of the phone screen, left two-thirds on a laptop.
- [x] Photo button (`<input type="file" accept="image/*" capture="environment">`); compress the image in the browser with a canvas, send as base64 to `/api/tutor`.
- [x] "I have a doubt" button: student asks anything mid-lesson → `answer_doubt` reply → lesson resumes at the same step.

**Done when:** a photo of a handwritten textbook question can be taught start to finish.

### Phase 6 – Database, login, teacher side
- [ ] Create Supabase project, run `supabase/schema.sql` (with RLS policies), put URL + anon key in `js/config.js`. *(moved here from Phase 0)*
- [ ] Store `expected_answer` in the session; add the 50-messages-per-day limit in `api/tutor.js` *(moved here: both need login)*.
- [ ] Supabase Auth (email magic link) on `login.html`.
- [ ] `teacher-new.html`: add questions (text, photo to Storage, solution, class, subject, chapter).
- [ ] Save sessions and messages.
- [ ] `teacher.html`: list sessions; for each question show the steps where students answered wrong most often.

**Done when:** the teacher adds a question, a test student account solves it, and the dashboard shows where they got stuck.

### Phase 7 – Notes and home screen polish
- [ ] "Download Notes" (`notes-pdf.js`) exports the whole board (text, math, diagrams) as an A4 PDF.
- [ ] `index.html`: class selector (8/9/10), subject cards, "Ask anything" box with mic and photo buttons, doubt history, "Continue learning".
- [ ] Own name, colours and a simple original mascot (no copying of other apps' branding).

**Done when:** the app looks and feels finished on a phone.

### Phase 8 – Deploy for testing
- [ ] `vercel` to deploy; add `GEMINI_API_KEY` and `GEMINI_MODEL` in Vercel settings.
- [ ] Test on the owner's phone using the `.vercel.app` link.

---

## 10. Free-tier limits and safeguards

- Gemini free tier has **per-minute and per-day limits**. On a rate-limit error, show "Please wait a moment and try again" and retry once automatically after a short delay.
- Free-tier conversations **may be used by Google to improve its products**. Use only test questions; no real student data. Switch to the paid tier before real students use the app.
- Send only the last ~10 messages + question + solution to Gemini to stay within limits.
- Add a simple per-user limit (e.g., 50 tutor messages per day) in `api/tutor.js`.

---

## 11. Code style rules (for Claude Code)

- Plain modern JavaScript (ES2020+), `const`/`let`, `async/await`, ES modules.
- No frameworks, no TypeScript, no bundler. Everything must run by opening the site through `vercel dev` or Vercel.
- Small, clearly named functions with short comments — the owner is a beginner and will read the code.
- Mobile-first CSS; test at 360px width.
- Handle errors visibly (a toast/message on screen), never fail silently.

---

## 12. Test checklist (use after each phase)

- [ ] AI never gives the final answer before the last step.
- [ ] Wrong answer → hint, not answer. 3 wrong → explanation.
- [ ] AI follows the teacher's solution method when provided.
- [ ] Mid-lesson doubt is answered and the lesson resumes correctly.
- [ ] Voice works in English and Hindi on Android Chrome.
- [ ] Board writing stays in sync with voice.
- [ ] Math renders correctly (fractions, powers, roots).
- [ ] Diagrams are correctly labelled.
- [ ] Notes PDF includes everything on the board.
- [ ] Works on a small phone screen.
- [ ] Gemini API key is not visible in the browser (DevTools → Sources/Network).

Sample test questions:
1. Class 8 Maths: Find the square root of 1764 by prime factorisation.
2. Class 9 Maths: In a right triangle, the two shorter sides are 6 cm and 8 cm. Find the hypotenuse.
3. Class 10 Science: A bulb of resistance 20 Ω is connected to a 10 V battery. Find the current.

---

## 13. Later (after testing, not now)

- Paid Gemini tier (or compare with another model) before real students.
- Natural Indian voices (e.g., Sarvam TTS/STT) instead of browser voice.
- Streaks, coins, leaderboard.
- Installable app (PWA: `manifest.json` + service worker), Play Store later.
- Custom domain.
