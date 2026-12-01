import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-functions.js";

const firebaseConfig = {
  apiKey: "AIzaSyAd23HNhS2nPuPAL2FkVHMgClKqcZv8YeI",
  authDomain: "att-upload-test.firebaseapp.com",
  projectId: "att-upload-test",
  storageBucket: "att-upload-test.firebasestorage.app",
  messagingSenderId: "117390935307",
  appId: "1:117390935307:web:873484cdf65ecd0b988e0e"
};
const configured=Object.values(firebaseConfig).every(v=>v&&!v.startsWith("PASTE_"));
const app=configured?initializeApp(firebaseConfig):null;
const auth=app?getAuth(app):null;
const functions=app?getFunctions(app,"asia-south1"):null;
const call=name=>httpsCallable(functions,name);
const signIn=document.querySelector("#signIn"),authState=document.querySelector("#authState"),dashboard=document.querySelector("#dashboard"),requests=document.querySelector("#requests"),msg=document.querySelector("#adminMessage");
const say=(s,k="")=>{msg.textContent=s;msg.className=`message ${k}`;};
const fmt=n=>n<1048576?`${Math.ceil(n/1024)} KB`:`${(n/1048576).toFixed(1)} MB`;
let refreshTimer=null;
signIn.onclick=async()=>{
  if(!configured)return say("Add your Firebase Web app configuration in admin.js first.","error");
  try{await signInWithPopup(auth,new GoogleAuthProvider());}catch(e){say(e.message,"error");}
};
onAuthStateChanged(auth,user=>{
  if(refreshTimer)clearInterval(refreshTimer);
  if(!user){dashboard.hidden=true;authState.textContent="Sign in with the administrator Google account.";signIn.textContent="Sign in with Google";return;}
  authState.textContent=`Signed in as ${user.email}`;
  signIn.textContent="Sign out";
  signIn.onclick=()=>signOut(auth);
  dashboard.hidden=false;refresh();refreshTimer=setInterval(refresh,5000);
});
async function refresh(){
  try{
    const result=await call("adminListPending")({});
    const data=result.data;
    const used=data.usedBytes||0, reserved=data.reservedBytes||0, limit=data.dailyLimitBytes;
    const remaining=Math.max(0,limit-used-reserved);
    document.querySelector("#quotaText").textContent=`${fmt(used+reserved)} of ${fmt(limit)} used/reserved`;
    document.querySelector("#quotaBar").style.width=Math.min(100,(used+reserved)/limit*100)+"%";
    document.querySelector("#quotaDate").textContent=`${data.day} · ${fmt(remaining)} remaining`;
    requests.innerHTML="";
    if(!data.requests.length){requests.innerHTML='<div class="empty">No pending requests.</div>';return;}
    for(const r of data.requests){
      const card=document.createElement("article");card.className="request";
      const head=document.createElement("div");head.className="request-head";
      const info=document.createElement("div");
      const name=document.createElement("div");name.className="request-name";name.textContent=r.fileName;
      const meta=document.createElement("div");meta.className="request-meta";meta.textContent=`${fmt(r.size)} · ${new Date(r.createdAt).toLocaleString()}`;
      info.append(name,meta);head.append(info);card.append(head);
      const actions=document.createElement("div");actions.className="actions";
      const approve=document.createElement("button");approve.className="approve";approve.textContent="Approve";
      const reject=document.createElement("button");reject.className="reject";reject.textContent="Reject";
      approve.onclick=()=>decide(r.id,"approve",approve,reject);
      reject.onclick=()=>decide(r.id,"reject",approve,reject);
      actions.append(approve,reject);card.append(actions);requests.append(card);
    }
  }catch(e){say(e.message||"Could not load requests.","error");}
}
async function decide(id,action,a,b){
  a.disabled=true;b.disabled=true;
  try{await call("adminDecideUpload")({requestId:id,decision:action});say(action==="approve"?"Approved. The tester can now upload.":"Request rejected.","success");await refresh();}
  catch(e){say(e.message||"Action failed.","error");a.disabled=false;b.disabled=false;}
}
