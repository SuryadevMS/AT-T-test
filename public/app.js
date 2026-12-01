import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-functions.js";

// Replace with the Firebase Web App config for your project.
const firebaseConfig = {
  apiKey: "PASTE_YOUR_API_KEY",
  authDomain: "PASTE_YOUR_PROJECT_ID.firebaseapp.com",
  projectId: "PASTE_YOUR_PROJECT_ID",
  storageBucket: "PASTE_YOUR_STORAGE_BUCKET",
  messagingSenderId: "PASTE_YOUR_MESSAGING_SENDER_ID",
  appId: "PASTE_YOUR_APP_ID"
};
const configured = Object.values(firebaseConfig).every(v => v && !v.startsWith("PASTE_"));
const functions = configured ? getFunctions(initializeApp(firebaseConfig), "asia-south1") : null;
const call = name => httpsCallable(functions, name);
const MAX = 100 * 1024 * 1024;
const fileInput = document.querySelector("#file");
const choose = document.querySelector("#choose");
const submit = document.querySelector("#submit");
const filename = document.querySelector("#filename");
const message = document.querySelector("#message");
const progressWrap = document.querySelector("#progressWrap");
let file = null, requestId = null, requestToken = null, pollTimer = null, busy = false;
const say = (s, kind="") => { message.textContent=s; message.className=`message ${kind}`; };
const pretty = n => n < 1048576 ? `${Math.ceil(n/1024)} KB` : `${(n/1048576).toFixed(1)} MB`;
choose.onclick = () => fileInput.click();
fileInput.onchange = () => {
  file = fileInput.files?.[0] || null; requestId=null; requestToken=null;
  if (pollTimer) clearInterval(pollTimer);
  progressWrap.hidden=true; say("");
  filename.textContent = file ? `${file.name} · ${pretty(file.size)}` : "No file selected";
  submit.disabled = !file || file.size > MAX || busy;
  if (file && file.size > MAX) say("This file exceeds the 100 MiB limit.", "error");
};
submit.onclick = async () => {
  if (!configured) return say("Add your Firebase Web app configuration in app.js first.", "error");
  if (!file || busy) return;
  busy=true; submit.disabled=true; choose.disabled=true; say("Submitting your approval request…");
  try {
    const result = await call("createUploadRequest")({
      fileName:file.name, size:file.size, contentType:file.type || "application/octet-stream"
    });
    requestId=result.data.requestId; requestToken=result.data.requestToken;
    say("Request submitted. Waiting for the owner to review it.", "success");
    pollTimer=setInterval(checkStatus, 3000);
    await checkStatus();
  } catch(e) { say(e.message || "Could not submit request.", "error"); busy=false; submit.disabled=false; choose.disabled=false; }
};
async function checkStatus() {
  if (!requestId) return;
  try {
    const result=await call("getUploadRequestStatus")({requestId,requestToken});
    const data=result.data;
    if (data.status==="rejected") { clearInterval(pollTimer); say("Your upload request was declined.", "error"); finish(); }
    if (data.status==="expired") { clearInterval(pollTimer); say("This request expired. Please select the file and try again.", "error"); finish(); }
    if (data.status==="approved" && data.uploadUrl) {
      clearInterval(pollTimer); await uploadApproved(data.uploadUrl);
    }
    if (data.status==="completed") { clearInterval(pollTimer); say("Upload complete. Thank you!", "success"); finish(); }
  } catch(e) { console.error(e); }
}
async function uploadApproved(url) {
  progressWrap.hidden=false;
  const bar=document.querySelector("#bar"), percent=document.querySelector("#percent"), label=document.querySelector("#progressText");
  label.textContent="Uploading approved file…";
  try {
    const xhr=new XMLHttpRequest();
    xhr.open("PUT",url);
    xhr.setRequestHeader("Content-Type",file.type || "application/octet-stream");
    xhr.upload.onprogress=e=>{ if(e.lengthComputable){const p=Math.round(e.loaded/e.total*100);bar.style.width=p+"%";percent.textContent=p+"%";} };
    xhr.onload=()=>{ if(xhr.status>=200 && xhr.status<300){say("File sent. Confirming storage…","success"); pollTimer=setInterval(checkStatus,2500);} else {say("Upload failed. Please contact the owner to release the reserved quota.","error"); finish();} };
    xhr.onerror=()=>{say("Network error during upload. Please contact the owner.","error");finish();};
    xhr.send(file);
  } catch(e) { say(e.message || "Upload failed.","error"); finish(); }
}
function finish(){busy=false;file=null;fileInput.value="";filename.textContent="No file selected";submit.disabled=true;choose.disabled=false;}
