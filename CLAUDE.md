# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# AI Tutor App

## About this project
An AI tutor web app for Class 8–10 students (CBSE/NCERT). The AI teaches a doubt step by step on a
handwritten-style whiteboard, speaks each step aloud, asks the student a question after every step,
checks the answer, gives hints, and answers the student's own doubts mid-lesson.

- **Owner:** Varun, a Class 8–10 Maths/Science teacher and a **beginner** programmer.
- **Current goal:** a working **test version** for the owner only. No real students yet.
- **Budget:** running cost must stay **₹0** (free tiers only).
- **Full plan:** `AI_TUTOR_PLAN.md` – read it before starting any work, and follow its phases in order.

## Tech stack (do not change without asking)
- **Plain HTML, CSS and JavaScript only.** No React, Next.js, Vue, TypeScript, Tailwind, or bundlers (Vite/Webpack).
- Libraries come from a **CDN** via `<script>` / ES module imports, with **pinned versions**:
  KaTeX, `@supabase/supabase-js`, html2canvas, jsPDF, DOMPurify. Fonts: Kalam, Caveat, Poppins (Google Fonts).
- **AI:** Google **Gemini API, free tier**, a Flash model. Model name comes from the `GEMINI_MODEL` env variable.
  Call the Gemini **REST API with `fetch`** (no SDK needed).
- **Server:** only **Vercel Serverless Functions in plain JavaScript** inside `/api`.
- **Voice:** browser Web Speech API (`webkitSpeechRecognition`) for input, `speechSynthesis` for output. `en-IN` and `hi-IN`.
- **Database / auth / storage:** Supabase free tier.
- **Hosting:** Vercel free tier.
- Never add a paid service.

## Commands
- Run locally: `vercel dev` → opens at `http://localhost:3000` (serves HTML and `/api` together)
- Deploy: `vercel` (preview) / `vercel --prod`
- No build step and no `npm run build`. `package.json` is only for Vercel function settings if needed.

## Security rules (must follow)
- The **Gemini API key** lives only in environment variables (`.env` locally, Vercel settings online).
  It must **never** appear in any file under the site root that the browser loads (`*.html`, `/js`, `/css`).
- Only files in `/api` may read `process.env`.
- The Supabase **publishable key** (new name for the anon key) may be in `js/config.js`. The Supabase **secret key**
  (new name for the service role key, env var `SUPABASE_SECRET_KEY`) must never reach the browser; only `/api` uses it.
- Turn on **Row Level Security** for every Supabase table.
- `expected_answer` from the AI reply must be **removed on the server** before the reply is sent to the browser.
- Clean any AI-generated SVG with **DOMPurify** before inserting it into the page.
- Never commit `.env`. Keep `.env.example` up to date with empty values.

## Folder structure
```
*.html            one file per screen (index, login, learn, teacher, teacher-new). App name: Board Guru
css/              style.css (shared), whiteboard.css, teacher.css
js/               one ES module per feature (learn, whiteboard, diagram, mic, speaker, notes-pdf, ...)
api/              tutor.js (Vercel function) + _prompts/tutor.js (system prompt + JSON schema)
api/_providers/   gemini.js (now). Keep AI calls here so another provider can be added later.
api/_db/          supabase.js: server-side Supabase REST helpers (secret key).
                  Helper folders in /api start with `_` so Vercel does not turn them into public endpoints.
supabase/         schema.sql
assets/           mascot, icons
```

## AI reply format
Every tutor reply is JSON with: `mode`, `say`, `write[]` (items of type `text` or `math`), `draw`,
`question`, `expected_answer`, `step_number`, `total_steps`, `is_correct`.
Use Gemini JSON mode with a response schema. Validate on the server; retry once if invalid.
Exact schema and the system prompt are in `AI_TUTOR_PLAN.md` sections 5 and 6.

## Teaching rules the AI must follow (keep in the system prompt)
1. Never give the final answer directly; one small step at a time.
2. Ask one short question after each step.
3. Correct → praise briefly, next step. Wrong → hint, not the answer. After 3 wrong tries → explain the step.
4. Follow the teacher's solution method when provided.
5. Student's own doubt → answer simply (`answer_doubt`), then resume the lesson.
6. Simple English; light Hinglish is fine.

## Code style
- Modern JavaScript (ES2020+): `const`/`let`, `async/await`, ES modules. No jQuery.
- **Write for a beginner:** small functions with clear names, a short comment above each function
  explaining what it does, no clever one-liners.
- Mobile-first CSS using CSS variables for colours. Test at 360px width.
- Show errors on screen (a small toast/message). Never fail silently.
- Handle Gemini free-tier rate limits: friendly "please wait" message + one automatic retry.
- Send only the last ~10 messages of history to the AI.

## How to work with the owner
- Work **one phase at a time** from `AI_TUTOR_PLAN.md`. At the end of a phase, stop and tell the owner:
  what was built, how to test it (exact steps), and what's next.
- Explain any new concept in one or two simple sentences.
- Before installing anything or creating an account, tell the owner exactly what to do and why.
- Ask before changing the stack, the folder structure, or the database schema.
- Tick the checkboxes in `AI_TUTOR_PLAN.md` as tasks are completed.

## Not now (planned for later – do not build yet, but don't block them)
- Claude API as a second provider (switch via an `AI_PROVIDER` env variable).
- RAG over the owner's notes/NCERT + a lesson cache, using Supabase pgvector.
- Natural voices (e.g., Sarvam), streaks/coins/leaderboard, PWA/Android app, custom domain.
