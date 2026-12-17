// Photos: shrinks a photo in the browser before it is sent, so uploads are small and fast.

// The longest side of the shrunk photo, in pixels (big enough to read small text).
const MAX_SIDE = 1600;
// Biggest photo we send, as base64 text (the server refuses anything over 3,000,000).
const MAX_CHARS = 2_500_000;

// Shrinks a photo file and returns { mimeType, data, previewUrl }.
// data is the photo as base64 text (what the server needs); previewUrl can be shown in an <img>.
// Throws an Error with a friendly message if the photo cannot be opened.
export async function compressPhoto(file) {
  if (!file || !file.type.startsWith("image/")) {
    throw new Error("Please choose a photo (JPG or PNG).");
  }

  const image = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff"; // white behind see-through PNGs
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  // Try good quality first; lower it if the photo is still too big.
  for (const quality of [0.85, 0.7, 0.5]) {
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    const data = dataUrl.split(",")[1];
    if (data.length <= MAX_CHARS) {
      return { mimeType: "image/jpeg", data, previewUrl: dataUrl };
    }
  }
  throw new Error("That photo is too big. Please try a smaller one.");
}

// Opens a photo file as an <img> so it can be drawn on a canvas.
function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Couldn't open that photo. Please try a JPG or PNG photo."));
    };
    image.src = url;
  });
}
