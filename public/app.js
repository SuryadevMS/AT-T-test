
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import {
  getFunctions,
  httpsCallable
} from "https://www.gstatic.com/firebasejs/11.6.0/firebase-functions.js";

// Replace these placeholders with your Firebase Web App config.
const firebaseConfig = {
  apiKey: "AIzaSyAd23HNhS2nPuPAL2FkVHMgClKqcZv8YeI",
  authDomain: "att-upload-test.firebaseapp.com",
  projectId: "att-upload-test",
  storageBucket: "att-upload-test.firebasestorage.app",
  messagingSenderId: "117390935307",
  appId: "1:117390935307:web:873484cdf65ecd0b988e0e"
};

const configured = Object.values(firebaseConfig).every(
  value => value && !value.startsWith("PASTE_")
);

const functions = configured
  ? getFunctions(initializeApp(firebaseConfig), "asia-south1")
  : null;

const call = name => httpsCallable(functions, name);

const MAX = 100 * 1024 * 1024;

const fileInput = document.querySelector("#file");
const choose = document.querySelector("#choose");
const submit = document.querySelector("#submit");
const filename = document.querySelector("#filename");
const message = document.querySelector("#message");
const progressWrap = document.querySelector("#progressWrap");

let file = null;
let requestId = null;
let requestToken = null;
let pollTimer = null;
let busy = false;
let uploadStarted = false;

const say = (text, kind = "") => {
  message.textContent = text;
  message.className = `message ${kind}`;
};

const pretty = bytes =>
  bytes < 1048576
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / 1048576).toFixed(1)} MB`;

choose.onclick = () => {
  if (!busy) fileInput.click();
};

fileInput.onchange = () => {
  if (busy) return;

  file = fileInput.files?.[0] || null;
  requestId = null;
  requestToken = null;
  uploadStarted = false;

  if (pollTimer) clearInterval(pollTimer);

  progressWrap.hidden = true;
  say("");

  filename.textContent = file
    ? `${file.name} · ${pretty(file.size)}`
    : "No file selected";

  submit.disabled = !file || file.size > MAX;

  if (file && file.size > MAX) {
    say("This file exceeds the 100 MiB limit.", "error");
  }
};

submit.onclick = async () => {
  if (!configured) {
    return say(
      "Add your Firebase Web app configuration in app.js first.",
      "error"
    );
  }

  if (!file || busy) return;

  busy = true;
  submit.disabled = true;
  choose.disabled = true;

  say("Submitting your approval request…");

  try {
    const result = await call("createUploadRequest")({
      fileName: file.name,
      size: file.size,
      contentType: file.type || "application/octet-stream"
    });

    requestId = result.data.requestId;
    requestToken = result.data.requestToken;

    say(
      "Request submitted. Waiting for the owner to review it.",
      "success"
    );

    pollTimer = setInterval(checkStatus, 3000);

    await checkStatus();
  } catch (error) {
    console.error(error);

    say(
      error.message || "Could not submit your request.",
      "error"
    );

    finish();
  }
};

async function checkStatus() {
  if (!requestId || uploadStarted) return;

  try {
    const result = await call("getUploadRequestStatus")({
      requestId,
      requestToken
    });

    const data = result.data;

    if (data.status === "rejected") {
      clearInterval(pollTimer);
      say("Your upload request was declined.", "error");
      finish();
      return;
    }

    if (data.status === "expired") {
      clearInterval(pollTimer);
      say(
        "This request expired. Please select the file and try again.",
        "error"
      );
      finish();
      return;
    }

    if (
      data.status === "approved" &&
      data.uploadUrl &&
      data.uploadFields
    ) {
      uploadStarted = true;
      clearInterval(pollTimer);

      await uploadApproved(data.uploadUrl, data.uploadFields);
      return;
    }

    if (data.status === "completed") {
      clearInterval(pollTimer);
      say("Upload complete. Thank you!", "success");
      finish();
    }
  } catch (error) {
    console.error("Status check failed:", error);
  }
}

function uploadApproved(url, fields) {
  progressWrap.hidden = false;

  const bar = document.querySelector("#bar");
  const percent = document.querySelector("#percent");
  const label = document.querySelector("#progressText");

  label.textContent = "Uploading approved file…";

  return new Promise(resolve => {
    const formData = new FormData();

    // Add every signed policy field returned by the backend.
    for (const [key, value] of Object.entries(fields)) {
      formData.append(key, value);
    }

    // The file must be the final form field.
    formData.append("file", file);

    const xhr = new XMLHttpRequest();

    xhr.open("POST", url);

    xhr.upload.onprogress = event => {
      if (event.lengthComputable) {
        const progress = Math.min(
          100,
          Math.round((event.loaded / event.total) * 100)
        );

        bar.style.width = `${progress}%`;
        percent.textContent = `${progress}%`;
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        say("File sent. Confirming storage…", "success");

        pollTimer = setInterval(checkStatus, 2500);
      } else {
        console.error(
          "Storage upload failed:",
          xhr.status,
          xhr.responseText
        );

        say(
          "Upload failed. Your approval link may have expired. Please contact the owner.",
          "error"
        );

        finish();
      }

      resolve();
    };

    xhr.onerror = () => {
      say(
        "Network error during upload. Please contact the owner.",
        "error"
      );

      finish();
      resolve();
    };

    xhr.send(formData);
  });
}

function finish() {
  busy = false;
  uploadStarted = false;

  file = null;
  fileInput.value = "";

  filename.textContent = "No file selected";
  submit.disabled = true;
  choose.disabled = false;
}
