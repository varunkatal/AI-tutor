// Voice output: reads the tutor's words aloud with the browser's built-in voices.

let rate = 1; // speaking speed: 0.8, 1 or 1.2
let speakCount = 0; // goes up on every stop, so old speech knows it was cancelled

// True if this browser can speak.
export function isSpeakerSupported() {
  return "speechSynthesis" in window;
}

// Sets the speaking speed (0.8 = slower, 1 = normal, 1.2 = faster).
export function setRate(newRate) {
  rate = newRate;
}

// Stops speaking right away.
export function stopSpeaking() {
  speakCount++;
  if (isSpeakerSupported()) {
    window.speechSynthesis.cancel();
  }
}

// Speaks a list of sentences one after another.
// onStart (optional) is called the moment the voice actually starts.
// Resolves true when everything was spoken, or false if stopSpeaking() cut it short.
export async function speakAll(texts, { onStart } = {}) {
  if (!isSpeakerSupported()) return false;
  stopSpeaking();
  const myCount = speakCount;
  let isFirst = true;

  for (const text of texts) {
    if (!text) continue;
    await speakOne(text, isFirst ? onStart : null);
    isFirst = false;
    if (speakCount !== myCount) return false; // stopped while speaking
  }
  return true;
}

// Speaks one sentence and waits until it is finished.
async function speakOne(text, onStart) {
  const lang = hasHindiLetters(text) ? "hi-IN" : "en-IN";
  const voice = await findVoice(lang);

  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang;
    utterance.rate = rate;
    if (voice) utterance.voice = voice;
    if (onStart) utterance.onstart = () => onStart();
    utterance.onend = () => resolve();
    utterance.onerror = () => resolve(); // e.g. stopped by stopSpeaking()
    window.speechSynthesis.speak(utterance);
  });
}

// True if the text contains Devanagari (Hindi) letters.
function hasHindiLetters(text) {
  return /[\u0900-\u097F]/.test(text);
}

// Picks the best installed voice: Indian English or Hindi first, then any English voice.
// Returns null if none is found (the browser then uses its default voice).
async function findVoice(lang) {
  const voices = await loadVoices();
  const exact = voices.find((voice) => voice.lang.replace("_", "-") === lang);
  if (exact) return exact;
  const sameLanguage = voices.find((voice) => voice.lang.startsWith(lang.slice(0, 2)));
  return sameLanguage || null;
}

// Gets the list of voices. Some browsers load them a moment after the page opens,
// so we wait up to one second for them.
function loadVoices() {
  const voices = window.speechSynthesis.getVoices();
  if (voices.length > 0) return Promise.resolve(voices);

  return new Promise((resolve) => {
    const finish = () => resolve(window.speechSynthesis.getVoices());
    window.speechSynthesis.addEventListener("voiceschanged", finish, { once: true });
    setTimeout(finish, 1000);
  });
}
