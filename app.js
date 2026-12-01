// Firebase web configuration goes here. These values are available in
// Firebase Console > Project settings > Your apps > SDK setup and configuration.
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getStorage, ref, uploadBytesResumable } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-storage.js";

const firebaseConfig = {
  apiKey: "AIzaSyAd23HNhS2nPuPAL2FkVHMgCIKqczV8YeI",
  authDomain: "att-upload-test.firebaseapp.com",
  projectId: "att-upload-test",
  storageBucket: "att-upload-test.firebasestorage.app",
  messagingSenderId: "117390935307",
  appId: "1:117390935307:web:873484cdf65ecd0b988e0e",
  measurementId: "G-VNNRQPGLGL"
};

const MAX_FILE_BYTES = 100 * 1024 * 1024;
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
let storageInstance = null;

function setStatus(message, type = "") {
  status.textContent = message;
  status.className = `status ${type}`.trim();
}

function setBusy(busy) {
  isUploading = busy;
  chooseButton.disabled = busy;
  uploadButton.disabled = busy || !selectedFile;
  uploadButton.textContent = busy ? "Uploading…" : "Upload file";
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
    setStatus("This file is larger than the 100 MB limit.", "error");
    uploadButton.disabled = true;
    return;
  }
  uploadButton.disabled = false;
});

uploadButton.addEventListener("click", async () => {
  if (!selectedFile || isUploading) return;

  if (!firebaseConfig.apiKey || firebaseConfig.apiKey.startsWith("PASTE_")) {
    setStatus("Add your Firebase web app configuration in app.js before uploading.", "error");
    return;
  }

  if (selectedFile.size > MAX_FILE_BYTES) {
    setStatus("This file is larger than the 100 MB limit.", "error");
    return;
  }

  setBusy(true);
  setStatus("");
  progressArea.hidden = false;
  updateProgress(0);

  try {
    if (!storageInstance) {
      const app = initializeApp(firebaseConfig);
      storageInstance = getStorage(app);
    }
    const storage = storageInstance;
    // A generated filename avoids collisions and preserves the original extension.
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
  } catch (error) {
    console.error("Upload setup failed:", error);
    setBusy(false);
    setStatus(friendlyError(error), "error");
  }
});

function updateProgress(percent) {
  progressFill.style.width = `${percent}%`;
  progressPercent.textContent = `${percent}%`;
  progressTrack.setAttribute("aria-valuenow", String(percent));
  progressLabel.textContent = percent === 100 ? "Finishing…" : "Uploading…";
}

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function friendlyError(error) {
  switch (error?.code) {
    case "storage/unauthorized":
      return "Firebase rejected this upload. Check your Storage security rules.";
    case "storage/canceled":
      return "Upload canceled.";
    case "storage/quota-exceeded":
      return "Firebase Storage quota or billing limit has been reached.";
    case "storage/unauthenticated":
      return "Firebase requires authentication. Check your Storage rules.";
    case "storage/retry-limit-exceeded":
      return "The connection was interrupted. Please try again.";
    default:
      return error?.message || "Something went wrong. Please try again.";
  }
}
