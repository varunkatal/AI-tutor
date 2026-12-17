# AI Tutor (test version)

An AI tutor for Class 8–10 students. See `AI_TUTOR_PLAN.md` for the full plan.

## Run it on your computer
1. Install the Vercel CLI once: `npm i -g vercel`
2. Log in once: `vercel login`
3. Put your Gemini key and model name in `.env` (copy `.env.example` if `.env` is missing).
4. In this folder run: `vercel dev`
5. Open http://localhost:3000

## Keys
- `GEMINI_API_KEY`: from https://aistudio.google.com (free). Never put it in any HTML/JS/CSS file.
- `GEMINI_MODEL`: a free-tier Flash model name shown in AI Studio.
- Supabase URL + anon key go in `js/config.js` (added in Phase 6).
