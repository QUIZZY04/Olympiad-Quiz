/**
 * Firebase Cloud Functions v2 handlers for Automated Mock & Chapterwise Question Bank:
 * - getQuestionBankCoverage: Fast server-side topic count matrix via Firestore count()
 * - generateQuestionBankPreview: Generates, validates, & cross-verifies questions for Admin preview
 * - publishQuestionBankBatch: Atomically publishes approved questions + dedup fingerprints
 */

const crypto = require("crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { db, admin } = require("../config");
const { resolveApiKeys } = require("./scheduler");
const {
  generateQuestionBankPreview,
  SUBJECT_SHORT,
  getTopicsForBank,
  sanitizeSvg,
  isPlausibleSvg
} = require("./bankEngine");
const {
  countWords,
  fingerprintOf,
  ANSWER_LETTERS
} = require("./geminiEngine");

const ADMIN_EMAIL = "madhhu52@gmail.com";

function assertAdmin(request) {
  if (!request.auth || !request.auth.token?.email || request.auth.token.email.toLowerCase() !== ADMIN_EMAIL) {
    throw new HttpsError("permission-denied", "Only site administrators can access question bank automation.");
  }
}

/**
 * Lightweight coverage matrix for a class + subject using Firestore aggregation count().
 */
const getQuestionBankCoverage = onCall(
  { timeoutSeconds: 120, memory: "256MiB" },
  async (request) => {
    assertAdmin(request);
    const { classNum, subject } = request.data || {};
    const c = parseInt(classNum, 10);
    const sub = String(subject || "maths").toLowerCase();
    if (isNaN(c) || c < 1 || c > 10) {
      throw new HttpsError("invalid-argument", "Invalid class number (1-10).");
    }

    const clsStr = `class${c}`;
    const topics = getTopicsForBank(c, sub);

    const rows = await Promise.all(
      topics.map(async (t) => {
        const baseQ = db.collection("questions")
          .where("class", "==", clsStr)
          .where("subject", "==", sub)
          .where("topic", "==", t.code);

        const [totalSnap, achSnap] = await Promise.all([
          baseQ.count().get(),
          baseQ.where("isAchiever", "==", true).count().get()
        ]);

        const total = totalSnap.data().count || 0;
        const achiever = achSnap.data().count || 0;
        return {
          code: t.code,
          name: t.name,
          total,
          achiever,
          regular: Math.max(0, total - achiever)
        };
      })
    );

    return { classNum: c, subject: sub, topics: rows };
  }
);

/**
 * Generates validated, SOF-level questions for Admin preview (does NOT publish to DB yet).
 */
const generateQuestionBankPreviewHandler = onCall(
  { timeoutSeconds: 540, memory: "1GiB" },
  async (request) => {
    assertAdmin(request);
    const {
      classNum,
      subject,
      topicCodes,
      count,
      mode,
      customMinWords,
      customMaxWords,
      preferredProvider,
      crossVerify,
      excludeFingerprints,
      excludeStems
    } = request.data || {};

    const { openAIKey, geminiKey } = await resolveApiKeys();
    if (!openAIKey && !geminiKey) {
      throw new HttpsError("failed-precondition", "No Gemini or OpenAI API key configured in Firebase or Secret Manager.");
    }

    try {
      return await generateQuestionBankPreview({
        db,
        openAIKey,
        geminiKey,
        classNum,
        subject,
        topicCodes,
        count,
        mode,
        customMinWords,
        customMaxWords,
        preferredProvider,
        crossVerify,
        excludeFingerprints,
        excludeStems
      });
    } catch (err) {
      console.error("[BANK GEN PREVIEW ERROR]:", err);
      throw new HttpsError("internal", err.message || "Failed to generate preview batch.");
    }
  }
);

/**
 * Publishes admin-reviewed & approved questions into `questions` with unique IDs + fingerprints.
 */
const publishQuestionBankBatch = onCall(
  { timeoutSeconds: 300, memory: "512MiB" },
  async (request) => {
    assertAdmin(request);
    const { items } = request.data || {};
    if (!Array.isArray(items) || items.length === 0) {
      throw new HttpsError("invalid-argument", "No approved questions provided.");
    }

    const now = new Date();
    const yymmdd = [
      String(now.getFullYear()).slice(-2),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0")
    ].join("");

    const FieldValue = admin.firestore.FieldValue;
    const toPublish = [];
    const fingerprints = [];

    for (let i = 0; i < items.length; i++) {
      const raw = items[i];
      if (!raw || typeof raw !== "object") continue;

      const cls = String(raw.class || "").trim().toLowerCase();
      const clsMatch = cls.match(/^class(\d+)$/);
      const classNum = clsMatch ? parseInt(clsMatch[1], 10) : NaN;
      const subject = String(raw.subject || "").trim().toLowerCase();
      const topic = String(raw.topic || "").trim().toUpperCase();
      const q = String(raw.q || "").trim();
      const o = Array.isArray(raw.o) ? raw.o.map(x => String(x || "").trim()) : [];
      const a = parseInt(raw.a, 10);

      if (isNaN(classNum) || !subject || !topic || !q || o.length !== 4 || o.some(x => !x) || isNaN(a) || a < 0 || a > 3) {
        throw new HttpsError("invalid-argument", `Invalid question fields at index ${i}.`);
      }

      // Enforce Class 1-5 word count safety gate on final publish too
      const wc = countWords(q);
      if (classNum <= 5 && (wc < 20 || wc > 40)) {
        throw new HttpsError("invalid-argument", `Class ${classNum} question "${q.slice(0, 35)}..." has ${wc} words (strictly 20-40 required).`);
      }

      const validTopics = getTopicsForBank(classNum, subject);
      const topicMeta = validTopics.find(t => t.code === topic);
      if (!topicMeta) {
        throw new HttpsError("invalid-argument", `Invalid topic code "${topic}" for Class ${classNum} ${subject}.`);
      }

      let svgData = "";
      if (raw.svg_data && String(raw.svg_data).trim()) {
        svgData = sanitizeSvg(String(raw.svg_data));
        if (!isPlausibleSvg(svgData)) {
          throw new HttpsError("invalid-argument", `Invalid SVG markup on question "${q.slice(0, 35)}...".`);
        }
      }

      const subShort = SUBJECT_SHORT[subject] || "q";
      const randHex = crypto.randomBytes(3).toString("hex");
      const docId = `bank_c${classNum}_${subShort}_${topic}_${yymmdd}_${randHex}`;

      const fp = fingerprintOf(q);
      const docPayload = {
        id: docId,
        class: `class${classNum}`,
        subject,
        topic,
        topicName: topicMeta.name,
        q,
        o,
        a,
        hint: String(raw.hint || "").trim(),
        sol: String(raw.sol || `Correct option is: ${o[a]}`).trim(),
        svg_data: svgData,
        image_name: "",
        image_url: String(raw.image_url || "").trim(),
        image_description: String(raw.image_description || "").trim(),
        sub_type: ["SCQ", "SBQ", "ARQ"].includes(String(raw.sub_type || "").toUpperCase()) ? String(raw.sub_type).toUpperCase() : "SCQ",
        isAchiever: raw.isAchiever === true,
        wordCount: wc,
        isNumerical: raw.isNumerical === true,
        pool: "bank",
        verificationStatus: String(raw.verificationStatus || "approved"),
        uploadedAt: FieldValue.serverTimestamp()
      };

      toPublish.push(docPayload);
      fingerprints.push({
        fpDocId: `c${classNum}_${subject}_${fp}`,
        questionId: docId,
        topic
      });
    }

    const BATCH_SIZE = 450;
    for (let i = 0; i < toPublish.length; i += BATCH_SIZE) {
      const chunk = toPublish.slice(i, i + BATCH_SIZE);
      const batch = db.batch();
      chunk.forEach(docPayload => {
        batch.set(db.collection("questions").doc(docPayload.id), docPayload);
      });
      await batch.commit();
    }

    for (let i = 0; i < fingerprints.length; i += BATCH_SIZE) {
      const chunk = fingerprints.slice(i, i + BATCH_SIZE);
      const fpBatch = db.batch();
      chunk.forEach(fp => {
        fpBatch.set(db.collection("quiz_question_fingerprints").doc(fp.fpDocId), {
          questionId: fp.questionId,
          topic: fp.topic,
          pool: "bank",
          createdAt: FieldValue.serverTimestamp()
        }, { merge: true });
      });
      await fpBatch.commit();
    }

    return {
      success: true,
      publishedCount: toPublish.length,
      ids: toPublish.map(d => d.id),
      answerLetters: toPublish.map(d => ANSWER_LETTERS[d.a])
    };
  }
);

module.exports = {
  getQuestionBankCoverage,
  generateQuestionBankPreview: generateQuestionBankPreviewHandler,
  publishQuestionBankBatch
};

