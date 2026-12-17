// Connects the browser to Supabase (login + database + photo storage) and has small helpers
// that every page uses: who is logged in, their profile, and "send to login if not logged in".

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";

// True once js/config.js has real values instead of the placeholders.
export const isConfigured = SUPABASE_URL.startsWith("https://") && !SUPABASE_PUBLISHABLE_KEY.startsWith("PASTE");

// The one Supabase client the whole app shares.
export const supabase = isConfigured ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY) : null;

// Returns the logged-in user, or null.
export async function getCurrentUser() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session ? data.session.user : null;
}

// Returns the login token to send to our own server (/api/tutor), or "" if not logged in.
export async function getAccessToken() {
  if (!supabase) return "";
  const { data } = await supabase.auth.getSession();
  return data.session ? data.session.access_token : "";
}

// Loads the logged-in user's profile row ({ id, name, role, class_level }).
export async function getProfile(userId) {
  const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).single();
  if (error) throw new Error("Could not load your profile: " + error.message);
  return data;
}

// Makes sure someone is logged in (and is the teacher, if teacherOnly).
// If not, sends them to the login page and returns null. Otherwise returns { user, profile }.
export async function requireLogin({ teacherOnly = false } = {}) {
  if (!isConfigured) {
    showSetupMessage();
    return null;
  }
  const user = await getCurrentUser();
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    location.href = `login.html?next=${next}`;
    return null;
  }
  const profile = await getProfile(user.id);
  if (teacherOnly && profile.role !== "teacher") {
    location.href = "index.html";
    return null;
  }
  return { user, profile };
}

// Logs out and goes to the login page.
export async function signOut() {
  if (supabase) await supabase.auth.signOut();
  location.href = "login.html";
}

// Shows a clear message when js/config.js has not been filled in yet.
function showSetupMessage() {
  document.body.innerHTML =
    '<main class="page"><h1>Almost ready</h1><p>Supabase is not set up yet. ' +
    "Put your Supabase URL and publishable key in <code>js/config.js</code>.</p></main>";
}
