-- Board Guru database (Supabase / Postgres).
-- HOW TO USE: Supabase dashboard → SQL Editor → New query → paste this whole file → Run.
-- It is safe to run once on a new, empty project.
--
-- Who can see what (Row Level Security, "RLS"):
--   * Students see only their own sessions and messages, the teacher's questions, and their own questions.
--   * The teacher sees everything.
--   * session_answers (the hidden correct answers) can only be read by the server, never by a browser.
--   * Messages and answers are written only by the server (/api/tutor), so nobody can fake them.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

-- Simple profiles with a role. One row per user, created automatically on first login (see trigger below).
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text,
  role text check (role in ('teacher', 'student')) default 'student',
  class_level int check (class_level in (8, 9, 10))
);

-- Questions / doubts. Added by the teacher, or by a student (their own photo or typed question).
create table public.questions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  class_level int check (class_level in (8, 9, 10)),
  subject text not null,            -- e.g. 'Maths', 'Science'
  chapter text,
  question_text text,
  question_image_url text,          -- Supabase Storage path, optional
  teacher_solution text,            -- optional, AI must follow this method
  created_by uuid references auth.users(id) default auth.uid()
);

-- One tutoring session = one student working through one question.
create table public.sessions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  question_id uuid references public.questions(id) on delete cascade,
  student_id uuid references auth.users(id) default auth.uid(),
  status text default 'in_progress',  -- 'in_progress' | 'completed'
  current_step int default 1,
  total_steps int
);

-- Every message in a session (for history + teacher report).
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  session_id uuid references public.sessions(id) on delete cascade,
  role text check (role in ('student', 'tutor')),
  content jsonb not null,           -- student: {"text": ...}, tutor: the tutor JSON reply (no answer)
  step_number int,
  is_correct boolean
);

-- The correct answer to the tutor's current question, per session.
-- Server only: RLS is on and there are NO policies, so browsers can never read it.
create table public.session_answers (
  session_id uuid primary key references public.sessions(id) on delete cascade,
  expected_answer text,
  updated_at timestamptz default now()
);

create index messages_session_idx on public.messages (session_id, created_at);
create index sessions_student_idx on public.sessions (student_id, created_at);

-- ---------------------------------------------------------------------------
-- 2. Helper: is this user the teacher?
-- "security definer" lets it read profiles without being blocked by RLS itself.
-- ---------------------------------------------------------------------------
create or replace function public.is_teacher(user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles where id = user_id and role = 'teacher'
  );
$$;

-- Same check for a storage folder name (folders are named after the user's id).
create or replace function public.is_teacher_folder(folder text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles where id::text = folder and role = 'teacher'
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. Create a profile automatically when someone logs in for the first time.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, name)
  values (new.id, split_part(new.email, '@', 1));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 4. Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.questions enable row level security;
alter table public.sessions enable row level security;
alter table public.messages enable row level security;
alter table public.session_answers enable row level security;

-- profiles: see your own (the teacher sees all); change only your name and class, never your role.
create policy "profiles: read own or teacher" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or public.is_teacher());

create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

revoke update on public.profiles from authenticated;
grant update (name, class_level) on public.profiles to authenticated;

-- questions: everyone logged in sees the teacher's questions; students also see their own.
create policy "questions: read" on public.questions
  for select to authenticated
  using (
    created_by = (select auth.uid())
    or public.is_teacher(created_by)
    or public.is_teacher()
  );

create policy "questions: add own" on public.questions
  for insert to authenticated
  with check (created_by = (select auth.uid()));

create policy "questions: change own or teacher" on public.questions
  for update to authenticated
  using (created_by = (select auth.uid()) or public.is_teacher())
  with check (created_by = (select auth.uid()) or public.is_teacher());

create policy "questions: delete own or teacher" on public.questions
  for delete to authenticated
  using (created_by = (select auth.uid()) or public.is_teacher());

-- sessions: students see and start their own; the teacher sees all.
-- (Progress fields are updated only by the server.)
create policy "sessions: read own or teacher" on public.sessions
  for select to authenticated
  using (student_id = (select auth.uid()) or public.is_teacher());

create policy "sessions: start own" on public.sessions
  for insert to authenticated
  with check (student_id = (select auth.uid()));

-- messages: read your own session's messages (teacher: all). Only the server writes them.
create policy "messages: read own or teacher" on public.messages
  for select to authenticated
  using (
    public.is_teacher()
    or exists (
      select 1 from public.sessions s
      where s.id = messages.session_id and s.student_id = (select auth.uid())
    )
  );

-- session_answers: no policies on purpose (server only).

-- ---------------------------------------------------------------------------
-- 5. Storage for question photos (private bucket)
-- Files are saved as  <user id>/<file name>.jpg
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('question-images', 'question-images', false)
on conflict (id) do nothing;

create policy "question images: upload to own folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'question-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "question images: read own, teacher's, or all if teacher" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'question-images'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or public.is_teacher()
      or public.is_teacher_folder((storage.foldername(name))[1])
    )
  );

-- ---------------------------------------------------------------------------
-- 6. AFTER you have logged in once, make yourself the teacher:
--    (change the email, select ONLY this line, and run it)
--
-- update public.profiles set role = 'teacher'
-- where id = (select id from auth.users where email = 'your-email@example.com');
-- ---------------------------------------------------------------------------
