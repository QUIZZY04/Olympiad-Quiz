/**
 * Computes a real, site-wide average rating + review count from the
 * `feedbacks` collection (student "experience feedback" submitted on
 * result.html - see submitFeedback() there) and publishes it to a single
 * public-read Firestore doc (`site_stats/reviews`).
 *
 * Why this exists: several landing pages briefly carried a hardcoded,
 * fabricated AggregateRating ("4.9 stars, 1530 ratings") that was removed
 * once identified as the kind of self-serving/fake review markup Google
 * penalizes. The replacement here is a number computed from real
 * submissions, recomputed daily so it can never go stale the way a
 * hardcoded figure does, and gated so pages only ever display it once
 * there is at least one real rated submission - never a fake fallback.
 */

const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { db, admin } = require("./config");

const TIME_ZONE = "Asia/Kolkata";
const ADMIN_EMAIL = "madhhu52@gmail.com";

/**
 * The `rating` field on a `feedbacks` doc is a free-text string like
 * "5 Star" (see result.html's submitFeedback) - this pulls the leading
 * 1-5 integer out of it and discards anything that doesn't parse to a
 * valid star value, rather than guessing.
 */
function parseStarRating(raw) {
  // Anchored + not-followed-by-another-digit, so a malformed value like
  // "10 Star" is rejected rather than misread as "1 Star" (a plain /[1-5]/
  // search would match the leading "1" of "10").
  const m = String(raw || "").trim().match(/^([1-5])(?!\d)/);
  return m ? parseInt(m[1], 10) : null;
}

async function computeAndPublishReviewStats() {
  const snap = await db.collection("feedbacks").get();

  let sum = 0;
  let count = 0;
  snap.forEach((docSnap) => {
    const stars = parseStarRating(docSnap.data().rating);
    if (stars != null) {
      sum += stars;
      count += 1;
    }
  });

  const averageRating = count > 0 ? Math.round((sum / count) * 10) / 10 : null;

  await db.collection("site_stats").doc("reviews").set({
    averageRating,
    reviewCount: count,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });

  return { averageRating, reviewCount: count };
}

/**
 * Recomputes daily at 3:00 AM IST - frequent enough to stay current,
 * infrequent enough that a single full collection read per day is
 * negligible cost even as `feedbacks` grows.
 */
const reviewStatsScheduler = onSchedule(
  {
    schedule: "0 3 * * *",
    timeZone: TIME_ZONE,
    timeoutSeconds: 120,
    memory: "256MiB"
  },
  async () => {
    const result = await computeAndPublishReviewStats();
    console.log("[reviewStats] Recomputed:", result);
  }
);

/**
 * Admin-only manual trigger, mirroring generateMondayQuizManual's pattern,
 * so the first real numbers are available immediately instead of waiting
 * for the next scheduled run.
 */
const computeReviewStatsManual = onCall(
  { timeoutSeconds: 120, memory: "256MiB" },
  async (request) => {
    if (!request.auth || request.auth.token?.email !== ADMIN_EMAIL) {
      throw new HttpsError("permission-denied", "Only site administrators can trigger this.");
    }
    try {
      return await computeAndPublishReviewStats();
    } catch (err) {
      console.error("[reviewStats] Manual compute failed:", err);
      throw new HttpsError("internal", err.message || "Failed to compute review stats.");
    }
  }
);

module.exports = {
  reviewStatsScheduler,
  computeReviewStatsManual,
  computeAndPublishReviewStats
};
