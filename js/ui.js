// Small things every screen uses: the error/info message ("toast") and the app name in the header.

import { APP_NAME } from "./config.js";

// Shows a message at the bottom of the screen for a few seconds.
// type "error" is red (default); type "info" is green.
export function showToast(message, type = "error") {
  let toast = document.getElementById("toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "toast";
    toast.setAttribute("role", "alert");
    document.body.appendChild(toast);
  }
  toast.className = type === "info" ? "toast toast-info" : "toast";
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    toast.hidden = true;
  }, 6000);
}

// Fills every element with class "app-name" with the app's name.
export function showAppName() {
  for (const element of document.querySelectorAll(".app-name")) {
    element.textContent = APP_NAME;
  }
}
