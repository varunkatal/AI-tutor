// Voice input: turns the student's speech into text using the browser's
// built-in speech recognition (works in Chrome on desktop and Android).

// Chrome calls it webkitSpeechRecognition; some browsers use the plain name.
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

let recognition = null;
let listening = false;

// True if this browser can do voice typing.
export function isMicSupported() {
  return Boolean(Recognition);
}

// True while the mic is on.
export function isListening() {
  return listening;
}

// Turns the mic on and listens for one answer.
// lang: "en-IN" or "hi-IN".
// onInterim(text): called with the words heard so far (to show them live).
// onFinal(text): called once with the full answer when the student stops speaking.
// onError(message): called with a friendly message if something goes wrong.
// onEnd(): called when the mic turns off (always, even after an error).
export function startListening({ lang, onInterim, onFinal, onError, onEnd }) {
  if (!isMicSupported()) {
    onError("Voice typing needs Google Chrome. Please open this page in Chrome.");
    onEnd();
    return;
  }
  stopListening();

  recognition = new Recognition();
  recognition.lang = lang;
  recognition.interimResults = true; // show words while the student is still talking
  recognition.continuous = false; // stop by itself after the student pauses
  recognition.maxAlternatives = 1;

  let finalText = "";

  recognition.onresult = (event) => {
    let interimText = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const words = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalText += words;
      } else {
        interimText += words;
      }
    }
    onInterim((finalText + interimText).trim());
  };

  recognition.onerror = (event) => {
    const message = friendlyMicError(event.error);
    if (message) onError(message);
  };

  recognition.onend = () => {
    listening = false;
    recognition = null;
    if (finalText.trim()) {
      onFinal(finalText.trim());
    }
    onEnd();
  };

  listening = true;
  recognition.start();
}

// Turns the mic off. Whatever was already heard is still sent through onFinal.
export function stopListening() {
  if (recognition) {
    recognition.stop();
  }
}

// Turns a speech-recognition error code into a message a student understands.
// Returns "" for errors that need no message (e.g. the student pressed stop).
function friendlyMicError(code) {
  if (code === "not-allowed" || code === "service-not-allowed") {
    return "Please allow the microphone for this site (tap the lock icon in the address bar).";
  }
  if (code === "no-speech") {
    return "I didn't hear anything. Tap the mic and try again.";
  }
  if (code === "audio-capture") {
    return "No microphone found. Please check your mic.";
  }
  if (code === "network") {
    return "Voice typing needs the internet. Please check your connection.";
  }
  if (code === "aborted") {
    return "";
  }
  return "Voice typing stopped (" + code + "). Please try again.";
}
