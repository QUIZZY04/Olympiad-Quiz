/**
 * One-time, admin-triggered correction for feedback/report docs that
 * already have a generic "Student" (or similar) name baked in from before
 * result.html's submitFeedback/submitReport started resolving a real name
 * at submission time (see resolveSubmitterName there). Runs with the
 * Admin SDK, which bypasses firestore.rules, so it can read other users'
 * `users/{uid}` profiles - something no public page is allowed to do.
 */

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { db, admin } = require("./config");

const ADMIN_EMAIL = "madhhu52@gmail.com";
const GENERIC_NAMES = new Set(["Student", "Guest", "Visitor", "User", "anonymous", ""]);
const COLLECTIONS_TO_FIX = ["feedbacks", "feedback"];

async function backfillCollection(collectionName, userCache) {
  const snap = await db.collection(collectionName).get();
  let updated = 0;
  let checked = 0;
  const batchWrites = [];

  for (const docSnap of snap.docs) {
    const data = docSnap.data();
    const currentName = (data.name || "").trim();
    if (!GENERIC_NAMES.has(currentName)) continue;
    const uid = data.uid;
    if (!uid || uid === "anonymous") continue;

    checked += 1;

    let uData = userCache.get(uid);
    if (uData === undefined) {
      const uSnap = await db.collection("users").doc(uid).get();
      uData = uSnap.exists ? uSnap.data() : null;
      userCache.set(uid, uData);
    }
    if (!uData) continue;

    const realName = (uData.name && !GENERIC_NAMES.has(uData.name) && uData.name) ||
      (uData.fullName && !GENERIC_NAMES.has(uData.fullName) && uData.fullName) ||
      null;
    if (!realName) continue;

    batchWrites.push(docSnap.ref.update({ name: realName }));
    updated += 1;
  }

  await Promise.all(batchWrites);
  return { checked, updated, total: snap.size };
}

async function backfillAllFeedbackNames() {
  const userCache = new Map();
  const results = {};
  for (const col of COLLECTIONS_TO_FIX) {
    results[col] = await backfillCollection(col, userCache);
  }
  return results;
}

const backfillFeedbackNamesManual = onCall(
  { timeoutSeconds: 300, memory: "256MiB" },
  async (request) => {
    if (!request.auth || request.auth.token?.email !== ADMIN_EMAIL) {
      throw new HttpsError("permission-denied", "Only site administrators can trigger this.");
    }
    try {
      return await backfillAllFeedbackNames();
    } catch (err) {
      console.error("[backfillFeedbackNames] Failed:", err);
      throw new HttpsError("internal", err.message || "Backfill failed.");
    }
  }
);

module.exports = { backfillFeedbackNamesManual, backfillAllFeedbackNames };
