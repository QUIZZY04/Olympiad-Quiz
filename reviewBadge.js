/**
 * Fetches the real, server-computed review stats (functions/reviewStats.js
 * recomputes this daily from actual `feedbacks` submissions) and, only
 * when at least one real rating exists:
 *   1. Fills every [data-review-badge] element with visible rating text, and
 *   2. Patches the page's AggregateRating-eligible JSON-LD block
 *      (script[data-add-rating]) to match.
 * Both the visible text and the structured data come from the same
 * number on purpose - Google's structured data guidelines require a
 * marked-up rating to also be visible on the page, and showing one
 * without the other is the failure mode this replaces (a hardcoded,
 * unverifiable rating that was previously flagged and removed).
 * If there's no data yet (reviewCount is 0), this does nothing rather
 * than falling back to any placeholder number.
 */
(async function () {
  try {
    const { initializeApp, getApps, getApp } = await import("https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js");
    const { getFirestore, doc, getDoc } = await import("https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js");

    const firebaseConfig = {
      apiKey: "AIzaSyB49W61ggHHJcAJ5WyYTmX13I8NofsggSY",
      authDomain: "olympiad-portal-d2a5e.firebaseapp.com",
      projectId: "olympiad-portal-d2a5e",
      storageBucket: "olympiad-portal-d2a5e.firebasestorage.app",
      messagingSenderId: "341855557503",
      appId: "1:341855557503:web:5cb0c3a9ee424a6db0ec4a"
    };

    const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
    const db = getFirestore(app);

    const snap = await getDoc(doc(db, "site_stats", "reviews"));
    if (!snap.exists()) return;

    const data = snap.data();
    const averageRating = Number(data.averageRating);
    const reviewCount = Number(data.reviewCount);
    if (!Number.isFinite(averageRating) || !Number.isFinite(reviewCount) || reviewCount < 1) return;

    const ratingStr = averageRating.toFixed(1);
    const badgeText = `⭐ ${ratingStr} out of 5 · ${reviewCount.toLocaleString("en-IN")} student reviews`;

    document.querySelectorAll("[data-review-badge]").forEach((el) => {
      el.textContent = badgeText;
    });

    document.querySelectorAll('script[type="application/ld+json"][data-add-rating]').forEach((scriptEl) => {
      try {
        const json = JSON.parse(scriptEl.textContent);
        json.aggregateRating = {
          "@type": "AggregateRating",
          ratingValue: ratingStr,
          reviewCount: String(reviewCount),
          bestRating: "5",
          worstRating: "1"
        };
        scriptEl.textContent = JSON.stringify(json);
      } catch (e) {
        console.warn("reviewBadge.js: could not patch JSON-LD block", e);
      }
    });
  } catch (err) {
    console.warn("reviewBadge.js: failed to load review stats", err);
  }
})();
