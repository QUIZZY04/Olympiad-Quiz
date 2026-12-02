/**
 * Fetches real, server-computed site stats (functions/reviewStats.js
 * recomputes these daily) and fills in two kinds of elements, each only
 * when real data backs it - never falling back to a fake/placeholder
 * number:
 *
 *   1. [data-review-badge] + script[data-add-rating] - visible star
 *      rating text + matching AggregateRating JSON-LD, from
 *      site_stats/reviews (real `feedbacks` submissions). Both the
 *      visible text and the structured data come from the same number on
 *      purpose - Google's structured data guidelines require a marked-up
 *      rating to also be visible on the page.
 *
 *   2. [data-student-count] - visible registered-student count, from
 *      site_stats/platform (a real count() of the `users` collection).
 *      Existing hardcoded text (e.g. "100K+") stays in place as a
 *      fallback if the live fetch fails or hasn't loaded yet, so the
 *      page never shows blank.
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

    const [reviewsSnap, platformSnap] = await Promise.all([
      getDoc(doc(db, "site_stats", "reviews")),
      getDoc(doc(db, "site_stats", "platform"))
    ]);

    if (reviewsSnap.exists()) {
      const data = reviewsSnap.data();
      const averageRating = Number(data.averageRating);
      const reviewCount = Number(data.reviewCount);
      if (Number.isFinite(averageRating) && Number.isFinite(reviewCount) && reviewCount >= 1) {
        const ratingStr = averageRating.toFixed(1);
        const badgeText = `⭐ ${ratingStr} out of 5 · ${reviewCount.toLocaleString("en-IN")} student reviews`;

        document.querySelectorAll("[data-review-badge]").forEach((el) => {
          el.textContent = badgeText;
        });

        // Homepage trust-bar stat: separate rating/stars elements, kept
        // hidden in markup until real data is ready to fill them in.
        const starStr = "★".repeat(Math.round(averageRating)).padEnd(5, "☆");
        document.querySelectorAll("[data-review-rating]").forEach((el) => {
          el.textContent = `${ratingStr} / 5.0`;
        });
        document.querySelectorAll("[data-review-stars]").forEach((el) => {
          el.textContent = starStr;
        });
        document.querySelectorAll("[data-rating-stat]").forEach((el) => {
          el.style.display = "";
        });
        document.querySelectorAll("[data-rating-sep]").forEach((el) => {
          el.style.display = "";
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
      }
    }

    if (platformSnap.exists()) {
      const studentCount = Number(platformSnap.data().studentCount);
      if (Number.isFinite(studentCount) && studentCount >= 1) {
        // One decimal place for thousands/millions (e.g. "3.3K+") rather
        // than a coarse floor - still rounds to the nearest 0.1 (never
        // inflated beyond normal rounding), just more precise than "3K+".
        const text = studentCount >= 1000000
          ? `${(studentCount / 1000000).toFixed(1)}M+`
          : studentCount >= 1000
            ? `${(studentCount / 1000).toFixed(1)}K+`
            : `${studentCount}+`;
        document.querySelectorAll("[data-student-count]").forEach((el) => {
          el.textContent = text;
        });
      }
    }
  } catch (err) {
    console.warn("reviewBadge.js: failed to load site stats", err);
  }
})();
