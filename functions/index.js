
const {
  onCall,
  HttpsError
} = require("firebase-functions/v2/https");

const {
  onObjectFinalized
} = require("firebase-functions/v2/storage");

const {
  onSchedule
} = require("firebase-functions/v2/scheduler");

const {
  setGlobalOptions
} = require("firebase-functions/v2");

const {
  defineString
} = require("firebase-functions/params");

const admin = require("firebase-admin");
const { Storage } = require("@google-cloud/storage");
const crypto = require("crypto");

admin.initializeApp();

setGlobalOptions({
  region: "asia-south1",
  maxInstances: 5
});

const db = admin.firestore();
const storage = new Storage();

const ADMIN_EMAIL = defineString("ADMIN_EMAIL");
const BUCKET_NAME = defineString("BUCKET_NAME");

const DAILY_LIMIT = 5 * 1024 * 1024 * 1024;
const MAX_FILE = 100 * 1024 * 1024;

const REQUEST_TTL_MS = 30 * 60 * 1000;
const UPLOAD_TTL_MS = 15 * 60 * 1000;

const IP_REQUEST_LIMIT = 5;
const IP_WINDOW_MS = 60 * 60 * 1000;

function utcDay() {
  return new Date().toISOString().slice(0, 10);
}

function safeName(name) {
  const base = String(name || "file")
    .split(/[\\/]/)
    .pop()
    .replace(/[^\w.() -]/g, "_")
    .slice(0, 140);

  return base || "file";
}

function requestRef(id) {
  return db.collection("uploadRequests").doc(id);
}

function quotaRef(day) {
  return db.collection("dailyQuotas").doc(day);
}

function requireAdmin(request) {
  const user = request.auth;

  if (
    !user ||
    !user.token.email ||
    user.token.email.toLowerCase() !==
      ADMIN_EMAIL.value().toLowerCase() ||
    user.token.email_verified !== true
  ) {
    throw new HttpsError(
      "permission-denied",
      "Only the configured verified administrator can do this."
    );
  }

  return user;
}

function getBucket() {
  return storage.bucket(BUCKET_NAME.value());
}

async function deleteObjectGeneration(path, generation) {
  try {
    await getBucket()
      .file(path)
      .delete({
        ignoreNotFound: true,
        ifGenerationMatch: Number(generation)
      });
  } catch (error) {
    // A different generation may already have replaced this one.
    if (error.code !== 404 && error.code !== 412) {
      console.error("Could not delete object generation:", error);
      throw error;
    }
  }
}

async function releaseReservation(requestId, expectedStatus) {
  const rRef = requestRef(requestId);

  await db.runTransaction(async (tx) => {
    const rSnap = await tx.get(rRef);

    if (!rSnap.exists) return;

    const r = rSnap.data();

    if (r.status !== expectedStatus) return;

    const qRef = quotaRef(r.quotaDay);
    const qSnap = await tx.get(qRef);

    const q = qSnap.exists
      ? qSnap.data()
      : { usedBytes: 0, reservedBytes: 0 };

    const reserved = Number(r.reservationBytes || 0);

    tx.set(
      qRef,
      {
        reservedBytes: Math.max(
          0,
          Number(q.reservedBytes || 0) - reserved
        ),
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );

    tx.update(rRef, {
      status: "expired",
      uploadUrl: admin.firestore.FieldValue.delete(),
      uploadFields: admin.firestore.FieldValue.delete(),
      uploadUrlExpiresAt: admin.firestore.FieldValue.delete(),
      reservationBytes: 0,
      expiredAt: admin.firestore.FieldValue.serverTimestamp()
    });
  });
}

/*
 * PUBLIC: Create an upload approval request.
 *
 * App Check is not enforced yet because the public page
 * still needs to be updated to initialize App Check.
 * Basic per-IP request throttling is applied here.
 */
exports.createUploadRequest = onCall(
  {
    cors: true,
    enforceAppCheck: false
  },
  async (request) => {
    const { fileName, size, contentType } = request.data || {};

    if (
      typeof fileName !== "string" ||
      !fileName.trim() ||
      !Number.isInteger(size) ||
      size <= 0 ||
      size > MAX_FILE
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Choose a file no larger than 100 MiB."
      );
    }

    const id = crypto.randomUUID();
    const token = crypto.randomBytes(32).toString("hex");

    const tokenHash = crypto
      .createHash("sha256")
      .update(token)
      .digest("hex");

    const ip = request.rawRequest.ip || "unknown";

    const ipHash = crypto
      .createHash("sha256")
      .update(ip)
      .digest("hex");

    const rateRef = db.collection("requestRateLimits").doc(ipHash);
    const rRef = requestRef(id);

    const now = Date.now();

    await db.runTransaction(async (tx) => {
      const rateSnap = await tx.get(rateRef);

      let count = 0;
      let windowStart = now;

      if (rateSnap.exists) {
        const rate = rateSnap.data();

        if (now - rate.windowStart < IP_WINDOW_MS) {
          count = Number(rate.count || 0);
          windowStart = rate.windowStart;
        }
      }

      if (count >= IP_REQUEST_LIMIT) {
        throw new HttpsError(
          "resource-exhausted",
          "Too many requests. Please try again later."
        );
      }

      tx.set(rateRef, {
        count: count + 1,
        windowStart,
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });

      tx.create(rRef, {
        fileName: safeName(fileName),
        size,
        contentType:
          typeof contentType === "string" &&
          contentType.length <= 150
            ? contentType
            : "application/octet-stream",

        tokenHash,
        status: "pending",

        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        expiresAt: now + REQUEST_TTL_MS,

        objectPath: null
      });
    });

    return {
      requestId: id,
      requestToken: token
    };
  }
);

/*
 * PUBLIC: Check the status of an upload request.
 *
 * The request token is required to access the request.
 */
exports.getUploadRequestStatus = onCall(
  {
    cors: true,
    enforceAppCheck: false
  },
  async (request) => {
    const { requestId, requestToken } = request.data || {};

    if (
      typeof requestId !== "string" ||
      typeof requestToken !== "string"
    ) {
      throw new HttpsError("invalid-argument", "Invalid request.");
    }

    const snap = await requestRef(requestId).get();

    if (!snap.exists) {
      throw new HttpsError("not-found", "Request not found.");
    }

    const data = snap.data();

    const hash = crypto
      .createHash("sha256")
      .update(requestToken)
      .digest("hex");

    const expected = Buffer.from(data.tokenHash, "hex");
    const supplied = Buffer.from(hash, "hex");

    if (
      expected.length !== supplied.length ||
      !crypto.timingSafeEqual(expected, supplied)
    ) {
      throw new HttpsError(
        "permission-denied",
        "Invalid request token."
      );
    }

    if (
      data.status === "pending" &&
      data.expiresAt < Date.now()
    ) {
      await requestRef(requestId).update({
        status: "expired"
      });

      return { status: "expired" };
    }

    if (
      data.status === "approved" &&
      data.uploadUrl &&
      data.uploadUrlExpiresAt > Date.now()
    ) {
      return {
        status: "approved",
        uploadUrl: data.uploadUrl,
        uploadFields: data.uploadFields
      };
    }

    return { status: data.status };
  }
);

/*
 * ADMIN: List pending requests and daily quota usage.
 */
exports.adminListPending = onCall(
  { cors: true },
  async (request) => {
    requireAdmin(request);

    const day = utcDay();

    const [pendingSnap, quotaSnap] = await Promise.all([
      db
        .collection("uploadRequests")
        .where("status", "==", "pending")
        .orderBy("createdAt", "asc")
        .limit(100)
        .get(),

      quotaRef(day).get()
    ]);

    const q = quotaSnap.exists ? quotaSnap.data() : {};

    return {
      day,
      dailyLimitBytes: DAILY_LIMIT,
      usedBytes: Number(q.usedBytes || 0),
      reservedBytes: Number(q.reservedBytes || 0),

      requests: pendingSnap.docs.map((doc) => {
        const x = doc.data();

        return {
          id: doc.id,
          fileName: x.fileName,
          size: x.size,
          createdAt: x.createdAt
            ? x.createdAt.toMillis()
            : Date.now()
        };
      })
    };
  }
);

/*
 * ADMIN: Approve or reject a request.
 *
 * Approval reserves quota and creates a short-lived,
 * size-restricted Google Cloud Storage POST policy.
 */
exports.adminDecideUpload = onCall(
  { cors: true },
  async (request) => {
    requireAdmin(request);

    const { requestId, decision } = request.data || {};

    if (
      typeof requestId !== "string" ||
      !["approve", "reject"].includes(decision)
    ) {
      throw new HttpsError(
        "invalid-argument",
        "Invalid decision."
      );
    }

    const rRef = requestRef(requestId);
    const day = utcDay();
    const qRef = quotaRef(day);

    let approvedData = null;

    await db.runTransaction(async (tx) => {
      const [rSnap, qSnap] = await Promise.all([
        tx.get(rRef),
        tx.get(qRef)
      ]);

      if (!rSnap.exists) {
        throw new HttpsError("not-found", "Request not found.");
      }

      const r = rSnap.data();

      if (r.status !== "pending") {
        throw new HttpsError(
          "failed-precondition",
          "This request is no longer pending."
        );
      }

      if (r.expiresAt < Date.now()) {
        tx.update(rRef, { status: "expired" });
        return;
      }

      if (decision === "reject") {
        tx.update(rRef, {
          status: "rejected",
          decidedAt: admin.firestore.FieldValue.serverTimestamp()
        });
        return;
      }

      const q = qSnap.exists
        ? qSnap.data()
        : { usedBytes: 0, reservedBytes: 0 };

      const used = Number(q.usedBytes || 0);
      const reserved = Number(q.reservedBytes || 0);

      if (used + reserved + r.size > DAILY_LIMIT) {
        throw new HttpsError(
          "resource-exhausted",
          "The daily 5 GiB approved-upload allowance would be exceeded."
        );
      }

      const objectPath =
        `uploads/${day}/${requestId}/${crypto.randomUUID()}-${safeName(r.fileName)}`;

      tx.set(
        qRef,
        {
          usedBytes: used,
          reservedBytes: reserved + r.size,
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        },
        { merge: true }
      );

      tx.update(rRef, {
        status: "approved",
        quotaDay: day,
        objectPath,
        approvedAt: admin.firestore.FieldValue.serverTimestamp(),
        reservationBytes: r.size
      });

      approvedData = {
        objectPath,
        contentType: r.contentType || "application/octet-stream",
        size: r.size
      };
    });

    if (decision === "reject") {
      return { status: "rejected" };
    }

    if (!approvedData) {
      return { status: "expired" };
    }

    const rRefAfterApproval = requestRef(requestId);
    const expiresAt = Date.now() + UPLOAD_TTL_MS;

    try {
      const file = getBucket().file(approvedData.objectPath);

      const [policy] = await file.generateSignedPostPolicyV4({
        expires: expiresAt,

        fields: {
          key: approvedData.objectPath,
          "Content-Type": approvedData.contentType,
          "x-goog-meta-request-id": requestId
        },

        conditions: [
          [
            "content-length-range",
            approvedData.size,
            approvedData.size
          ],
          [
            "eq",
            "$Content-Type",
            approvedData.contentType
          ],
          [
            "eq",
            "$x-goog-meta-request-id",
            requestId
          ]
        ]
      });

      await rRefAfterApproval.update({
        uploadUrl: policy.url,
        uploadFields: policy.fields,
        uploadUrlExpiresAt: expiresAt
      });

      return { status: "approved" };
    } catch (error) {
      console.error("Could not create signed upload policy:", error);

      await releaseReservation(requestId, "approved");

      throw new HttpsError(
        "internal",
        "Could not prepare the upload. Please try again."
      );
    }
  }
);

/*
 * STORAGE TRIGGER:
 * Verify the uploaded object's actual size.
 * Finalize quota accounting.
 * Remove unexpected or duplicate generations.
 */
exports.onApprovedObjectFinalized = onObjectFinalized(
  { bucket: BUCKET_NAME },
  async (event) => {
    const object = event.data;
    const path = object.name || "";
    const generation = object.generation;

    if (!path.startsWith("uploads/")) return;

    const parts = path.split("/");
    const requestId = parts.length >= 4 ? parts[2] : null;

    if (!requestId || !generation) {
      await deleteObjectGeneration(path, generation);
      return;
    }

    const rRef = requestRef(requestId);

    let shouldDelete = false;

    await db.runTransaction(async (tx) => {
      const rSnap = await tx.get(rRef);

      if (!rSnap.exists) {
        shouldDelete = true;
        return;
      }

      const r = rSnap.data();

      if (r.status === "completed") {
        // Allow the already-recorded generation, but remove replays.
        if (String(r.objectGeneration) !== String(generation)) {
          shouldDelete = true;
        }
        return;
      }

      if (
        r.status !== "approved" ||
        r.objectPath !== path
      ) {
        shouldDelete = true;
        return;
      }

      const actualBytes = Number(object.size || 0);
      const reservedBytes = Number(r.reservationBytes || 0);

      const qRef = quotaRef(r.quotaDay);
      const qSnap = await tx.get(qRef);

      const q = qSnap.exists
        ? qSnap.data()
        : { usedBytes: 0, reservedBytes: 0 };

      if (
        actualBytes !== reservedBytes ||
        actualBytes <= 0 ||
        actualBytes > MAX_FILE
      ) {
        tx.set(
          qRef,
          {
            reservedBytes: Math.max(
              0,
              Number(q.reservedBytes || 0) - reservedBytes
            ),
            updatedAt: admin.firestore.FieldValue.serverTimestamp()
          },
          { merge: true }
        );

        tx.update(rRef, {
          status: "rejected",
          reservationBytes: 0,
          rejectedAt: admin.firestore.FieldValue.serverTimestamp()
        });

        shouldDelete = true;
        return;
      }

      tx.set(
        qRef,
        {
          usedBytes: Number(q.usedBytes || 0) + actualBytes,
          reservedBytes: Math.max(
            0,
            Number(q.reservedBytes || 0) - reservedBytes
          ),
          updatedAt: admin.firestore.FieldValue.serverTimestamp()
        },
        { merge: true }
      );

      tx.update(rRef, {
        status: "completed",
        actualBytes,
        objectGeneration: String(generation),
        completedAt: admin.firestore.FieldValue.serverTimestamp(),

        uploadUrl: admin.firestore.FieldValue.delete(),
        uploadFields: admin.firestore.FieldValue.delete(),
        uploadUrlExpiresAt: admin.firestore.FieldValue.delete()
      });
    });

    if (shouldDelete) {
      await deleteObjectGeneration(path, generation);
    }
  }
);

/*
 * SCHEDULED CLEANUP:
 * Expire abandoned pending requests.
 * Release quota for approved requests whose upload URL expired
 * and for which no object was created.
 */
exports.cleanupExpiredRequests = onSchedule(
  {
    schedule: "every 15 minutes",
    timeZone: "UTC"
  },
  async () => {
    const now = Date.now();

    const pendingSnap = await db
      .collection("uploadRequests")
      .where("status", "==", "pending")
      .where("expiresAt", "<=", now)
      .limit(200)
      .get();

    for (const doc of pendingSnap.docs) {
      await doc.ref.update({
        status: "expired",
        expiredAt: admin.firestore.FieldValue.serverTimestamp()
      });
    }

    const approvedSnap = await db
      .collection("uploadRequests")
      .where("status", "==", "approved")
      .where("uploadUrlExpiresAt", "<=", now)
      .limit(200)
      .get();

    for (const doc of approvedSnap.docs) {
      const data = doc.data();

      // If an object exists, let the Storage trigger process it.
      const [exists] = await getBucket()
        .file(data.objectPath)
        .exists();

      if (exists) continue;

      await releaseReservation(doc.id, "approved");
    }
  }
);
