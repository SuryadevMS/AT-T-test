const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onObjectFinalized } = require("firebase-functions/v2/storage");
const { setGlobalOptions } = require("firebase-functions/v2");
const { defineString } = require("firebase-functions/params");
const admin = require("firebase-admin");
const { Storage } = require("@google-cloud/storage");
const crypto = require("crypto");

admin.initializeApp();
setGlobalOptions({ region: "asia-south1", maxInstances: 5 });
const db = admin.firestore();
const storage = new Storage();
const ADMIN_EMAIL = defineString("ADMIN_EMAIL");
const BUCKET_NAME = defineString("BUCKET_NAME");
const DAILY_LIMIT = 5 * 1024 * 1024 * 1024;
const MAX_FILE = 100 * 1024 * 1024;
const REQUEST_TTL_MS = 30 * 60 * 1000;
const UPLOAD_TTL_MS = 15 * 60 * 1000;

function requireAdmin(request) {
  const user = request.auth;
  if (!user || !user.token.email || user.token.email.toLowerCase() !== ADMIN_EMAIL.value().toLowerCase() || user.token.email_verified !== true) {
    throw new HttpsError("permission-denied", "Only the configured verified administrator can do this.");
  }
  return user;
}
function utcDay() { return new Date().toISOString().slice(0,10); }
function safeName(name) {
  const base = String(name || "file").split(/[\\/]/).pop().replace(/[^\w.() -]/g, "_").slice(0,140);
  return base || "file";
}
function requestRef(id) { return db.collection("uploadRequests").doc(id); }
function quotaRef(day) { return db.collection("dailyQuotas").doc(day); }

exports.createUploadRequest = onCall({ cors: true, enforceAppCheck: false }, async (request) => {
  const { fileName, size, contentType } = request.data || {};
  if (typeof fileName !== "string" || !fileName.trim() || !Number.isInteger(size) || size <= 0 || size > MAX_FILE) {
    throw new HttpsError("invalid-argument", "Choose a file no larger than 100 MiB.");
  }
  const id = crypto.randomUUID();
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  await requestRef(id).create({
    fileName: safeName(fileName), size, contentType: typeof contentType === "string" ? contentType.slice(0,150) : "application/octet-stream",
    tokenHash, status: "pending", createdAt: admin.firestore.FieldValue.serverTimestamp(),
    expiresAt: Date.now() + REQUEST_TTL_MS, objectPath: null
  });
  return { requestId: id, requestToken: token };
});

exports.getUploadRequestStatus = onCall({ cors: true, enforceAppCheck: false }, async (request) => {
  const { requestId, requestToken } = request.data || {};
  if (typeof requestId !== "string" || typeof requestToken !== "string") throw new HttpsError("invalid-argument", "Invalid request.");
  const snap = await requestRef(requestId).get();
  if (!snap.exists) throw new HttpsError("not-found", "Request not found.");
  const data = snap.data();
  const hash = crypto.createHash("sha256").update(requestToken).digest("hex");
  if (hash !== data.tokenHash) throw new HttpsError("permission-denied", "Invalid request token.");
  if (data.status === "pending" && data.expiresAt < Date.now()) {
    await requestRef(requestId).update({ status: "expired" });
    return { status: "expired" };
  }
  if (data.status === "approved" && data.uploadUrl && data.uploadUrlExpiresAt > Date.now()) {
    return { status: "approved", uploadUrl: data.uploadUrl };
  }
  return { status: data.status };
});

exports.adminListPending = onCall({ cors: true }, async (request) => {
  requireAdmin(request);
  const day = utcDay();
  const [pendingSnap, quotaSnap] = await Promise.all([
    db.collection("uploadRequests").where("status", "==", "pending").orderBy("createdAt", "asc").limit(100).get(),
    quotaRef(day).get()
  ]);
  const q = quotaSnap.exists ? quotaSnap.data() : {};
  return {
    day, dailyLimitBytes: DAILY_LIMIT, usedBytes: q.usedBytes || 0, reservedBytes: q.reservedBytes || 0,
    requests: pendingSnap.docs.map(d => {
      const x = d.data();
      return { id: d.id, fileName: x.fileName, size: x.size, createdAt: x.createdAt ? x.createdAt.toMillis() : Date.now() };
    })
  };
});

exports.adminDecideUpload = onCall({ cors: true }, async (request) => {
  requireAdmin(request);
  const { requestId, decision } = request.data || {};
  if (typeof requestId !== "string" || !["approve", "reject"].includes(decision)) throw new HttpsError("invalid-argument", "Invalid decision.");
  const rRef = requestRef(requestId);
  const day = utcDay();
  const qRef = quotaRef(day);
  let approvedData = null;

  await db.runTransaction(async tx => {
    const [rSnap, qSnap] = await Promise.all([tx.get(rRef), tx.get(qRef)]);
    if (!rSnap.exists) throw new HttpsError("not-found", "Request not found.");
    const r = rSnap.data();
    if (r.status !== "pending") throw new HttpsError("failed-precondition", "This request is no longer pending.");
    if (r.expiresAt < Date.now()) {
      tx.update(rRef, { status: "expired" });
      return;
    }
    if (decision === "reject") {
      tx.update(rRef, { status: "rejected", decidedAt: admin.firestore.FieldValue.serverTimestamp() });
      return;
    }
    const q = qSnap.exists ? qSnap.data() : { usedBytes: 0, reservedBytes: 0 };
    if ((q.usedBytes || 0) + (q.reservedBytes || 0) + r.size > DAILY_LIMIT) {
      throw new HttpsError("resource-exhausted", "The daily 5 GiB approved-upload allowance would be exceeded.");
    }
    const objectPath = `uploads/${day}/${requestId}/${safeName(r.fileName)}`;
    tx.set(qRef, { usedBytes: q.usedBytes || 0, reservedBytes: (q.reservedBytes || 0) + r.size, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
    tx.update(rRef, { status: "approved", quotaDay: day, objectPath, approvedAt: admin.firestore.FieldValue.serverTimestamp(), reservationBytes: r.size });
    approvedData = { objectPath, contentType: r.contentType, fileName: r.fileName };
  });

  if (decision === "reject" || !approvedData) return { status: decision === "reject" ? "rejected" : "expired" };

  const bucketName = BUCKET_NAME.value();
  const bucket = storage.bucket(bucketName);
  const [uploadUrl] = await bucket.file(approvedData.objectPath).getSignedUrl({
    version: "v4", action: "write", expires: Date.now() + UPLOAD_TTL_MS,
    contentType: approvedData.contentType || "application/octet-stream"
  });
  await rRef.update({ uploadUrl, uploadUrlExpiresAt: Date.now() + UPLOAD_TTL_MS });
  return { status: "approved" };
});

exports.onApprovedObjectFinalized = onObjectFinalized({ bucket: BUCKET_NAME }, async (event) => {
  const object = event.data;
  const path = object.name || "";
  if (!path.startsWith("uploads/")) return;
  const pathParts = path.split("/");
  const requestId = pathParts.length >= 4 ? pathParts[2] : null;
  if (!requestId) return;
  const rRef = requestRef(requestId);
  await db.runTransaction(async tx => {
    const rSnap = await tx.get(rRef);
    if (!rSnap.exists) return;
    const r = rSnap.data();
    if (r.status !== "approved" || r.objectPath !== path) return;
    const qRef = quotaRef(r.quotaDay);
    const qSnap = await tx.get(qRef);
    const q = qSnap.exists ? qSnap.data() : { usedBytes: 0, reservedBytes: 0 };
    const actual = Number(object.size || r.reservationBytes || 0);
    tx.set(qRef, {
      usedBytes: (q.usedBytes || 0) + actual,
      reservedBytes: Math.max(0, (q.reservedBytes || 0) - (r.reservationBytes || 0)),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    }, { merge: true });
    tx.update(rRef, { status: "completed", completedAt: admin.firestore.FieldValue.serverTimestamp(), actualBytes: actual, uploadUrl: admin.firestore.FieldValue.delete(), uploadUrlExpiresAt: admin.firestore.FieldValue.delete() });
  });
});
