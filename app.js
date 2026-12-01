import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getStorage, ref, uploadBytesResumable } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-storage.js";

// Paste the Web app config from Firebase Console > Project settings > Your apps.
const firebaseConfig = {
  apiKey: "PASTE_YOUR_API_KEY",
  authDomain: "PASTE_YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "PASTE_YOUR_PROJECT_ID",
  storageBucket: "PASTE_YOUR_STORAGE_BUCKET",
  messagingSenderId: "PASTE_YOUR_MESSAGING_SENDER_ID",
  appId: "PASTE_YOUR_APP_ID"
};

const MAX_FILE_BYTES = 100 * 1024 * 1024; // 100 MiB
const configIsComplete = Object.values(firebaseConfig).every(v => v && !v.startsWith("PASTE_"));
const app = configIsComplete ? initializeApp(firebaseConfig) : null;
const storage = app ? getStorage(app) : null;

const input = document.querySelector("#file-input");
const chooseButton = document.querySelector("#choose-button");
const uploadButton = document.querySelector("#upload-button");
const fileName = document.querySelector("#file-name");
const status = document.querySelector("#status");
const progressArea = document.querySelector("#progress-area");
const progressFill = document.querySelector("#progress-fill");
const progressPercent = document.querySelector("#progress-percent");
const progressLabel = document.querySelector("#progress-label");
const progressTrack = document.querySelector("#progress-track");

let selectedFile = null;
let isUploading = false;

function setStatus(message, type = "") {
  status.textContent = message;
  status.className = `status ${type}`.trim();
}
function setBusy(busy) {
  isUploading = busy;
  chooseButton.disabled = busy;
  uploadButton.disabled = busy || !selectedFile || selectedFile.size > MAX_FILE_BYTES;
  uploadButton.textContent = busy ? "Uploading…" : "Upload file";
}
function updateProgress(percent) {
  progressFill.style.width = `${percent}%`;
  progressPercent.textContent = `${percent}%`;
  progressTrack.setAttribute("aria-valuenow", String(percent));
  progressLabel.textContent = percent === 100 ? "Finishing…" : "Uploading…";
}
function formatBytes(bytes) {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
function friendlyError(error) {
  switch (error?.code) {
    case "storage/unauthorized": return "Firebase rejected this upload. Check Storage rules and App Check settings.";
    case "storage/canceled": return "Upload canceled.";
    case "storage/quota-exceeded": return "A Firebase Storage quota or billing limit was reached.";
    case "storage/unauthenticated": return "Firebase requires authentication. Check Storage rules.";
    case "storage/retry-limit-exceeded": return "The connection was interrupted. Please try again.";
    default: return error?.message || "Something went wrong. Please try again.";
  }
}

chooseButton.addEventListener("click", () => input.click());
input.addEventListener("change", () => {
  selectedFile = input.files?.[0] ?? null;
  progressArea.hidden = true;
  setStatus("");
  if (!selectedFile) {
    fileName.textContent = "No file selected";
    uploadButton.disabled = true;
    return;
  }
  fileName.textContent = `${selectedFile.name} · ${formatBytes(selectedFile.size)}`;
  if (selectedFile.size > MAX_FILE_BYTES) {
    setStatus("This file exceeds the 100 MiB limit.", "error");
    uploadButton.disabled = true;
  } else {
    uploadButton.disabled = false;
  }
});

uploadButton.addEventListener("click", () => {
  if (!selectedFile || isUploading) return;
  if (!storage) {
    setStatus("Add your Firebase Web app configuration in app.js before uploading.", "error");
    return;
  }
  if (selectedFile.size > MAX_FILE_BYTES) {
    setStatus("This file exceeds the 100 MiB limit.", "error");
    return;
  }

  setBusy(true);
  setStatus("");
  progressArea.hidden = false;
  updateProgress(0);

  const safeName = selectedFile.name.replace(/[\\/]/g, "_").replace(/[^\w.() -]/g, "_");
  const uniqueName = `${Date.now()}-${crypto.randomUUID()}-${safeName}`;
  const fileRef = ref(storage, `uploads/${uniqueName}`);
  const task = uploadBytesResumable(fileRef, selectedFile, {
    contentType: selectedFile.type || "application/octet-stream",
    customMetadata: { originalName: selectedFile.name }
  });

  task.on("state_changed",
    snapshot => updateProgress(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100)),
    error => {
      console.error("Firebase upload failed:", error);
      setBusy(false);
      setStatus(friendlyError(error), "error");
    },
    () => {
      updateProgress(100);
      setBusy(false);
      setStatus("Upload complete.", "success");
      selectedFile = null;
      input.value = "";
      fileName.textContent = "No file selected";
      uploadButton.disabled = true;
    }
  );
});
