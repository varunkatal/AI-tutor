// Login page: the user types their email and gets a "magic link" (no password).
// Tapping the link logs them in and brings them back to the app.

import { supabase, isConfigured, getCurrentUser } from "./supabase.js";
import { showToast } from "./ui.js";

const form = document.getElementById("login-form");
const emailInput = document.getElementById("email");
const loginButton = document.getElementById("login-button");
const sentMessage = document.getElementById("sent-message");

// The page to open after logging in. Only pages on this site are allowed.
function nextPage() {
  const next = new URLSearchParams(location.search).get("next") || "/index.html";
  const isSafe = next.startsWith("/") && !next.startsWith("//");
  return isSafe ? next : "/index.html";
}

// Sends the magic-link email.
async function handleSubmit(event) {
  event.preventDefault();
  const email = emailInput.value.trim();
  if (!email) return;

  loginButton.disabled = true;
  loginButton.textContent = "Sending…";
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { emailRedirectTo: location.origin + nextPage() }
  });
  loginButton.disabled = false;
  loginButton.textContent = "Send me a login link";

  if (error) {
    showToast("Could not send the email: " + error.message);
    return;
  }
  document.getElementById("sent-email").textContent = email;
  form.hidden = true;
  sentMessage.hidden = false;
}

// Shows the email form again.
function tryAgain() {
  sentMessage.hidden = true;
  form.hidden = false;
  emailInput.focus();
}

// Sets up the page: if already logged in, go straight to the app.
async function init() {
  if (!isConfigured) {
    showToast("Supabase is not set up yet. Fill in js/config.js first.");
    loginButton.disabled = true;
    return;
  }
  if (await getCurrentUser()) {
    location.href = nextPage();
    return;
  }
  form.addEventListener("submit", handleSubmit);
  document.getElementById("try-again").addEventListener("click", tryAgain);
}

init();
