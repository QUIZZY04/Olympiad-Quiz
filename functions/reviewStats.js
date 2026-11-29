/**
 * Computes real, site-wide stats and publishes them to public-read
 * Firestore docs under `site_stats/`:
 *   - site_stats/reviews: average rating + count from the `feedbacks`
 *     collection (student "experience feedback" submitted on result.html
 *     - see submitFeedback() there).
 *   - site_stats/platform: total registered student count, from a cheap
 *     count() aggregation on the `users` collection (no document reads,
 *     just an index count - negligible cost regardless of collection size).
 *
 * Why this exists: several landing pages, including the homepage, carried
 * hardcoded, unverifiable numbers ("4.9 stars, 1530 ratings", "100K+
 * Students") - the kind of self-serving claim that's either fake review
 * markup Google penalizes, or just a stat nobody keeps updated. Both are
 * replaced here with numbers computed from real data, recomputed daily so
 * they can never go stale the way a hardcoded figure does, and gated so
 * pages only ever display a stat once real data backs it - never a fake
 * fallback.
 */

const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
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
 * Real registered-student count via a count() aggregation query - this
 * counts matching documents server-side without reading them, so cost
 * stays negligible no matter how large `users` grows (unlike a full
 * collection .get(), which would be billed per document).
 */
async function computeAndPublishPlatformStats() {
  const countSnap = await db.collection("users").count().get();
  const studentCount = countSnap.data().count || 0;

  await db.collection("site_stats").doc("platform").set({
    studentCount,
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });

  return { studentCount };
}

async function computeAndPublishAllSiteStats() {
  const [reviews, platform] = await Promise.all([
    computeAndPublishReviewStats(),
    computeAndPublishPlatformStats()
  ]);
  return { reviews, platform };
}

/**
 * Recomputes daily at 3:00 AM IST - frequent enough to stay current,
 * infrequent enough that the cost (one `feedbacks` read + one cheap
 * count() aggregation per day) is negligible even as both collections grow.
 */
const reviewStatsScheduler = onSchedule(
  {
    schedule: "0 3 * * *",
    timeZone: TIME_ZONE,
    timeoutSeconds: 120,
    memory: "256MiB"
  },
  async () => {
    const result = await computeAndPublishAllSiteStats();
    console.log("[siteStats] Recomputed:", result);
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
      return await computeAndPublishAllSiteStats();
    } catch (err) {
      console.error("[siteStats] Manual compute failed:", err);
      throw new HttpsError("internal", err.message || "Failed to compute site stats.");
    }
  }
);

module.exports = {
  reviewStatsScheduler,
  computeReviewStatsManual,
  computeAndPublishReviewStats,
  computeAndPublishPlatformStats,
  computeAndPublishAllSiteStats
};
