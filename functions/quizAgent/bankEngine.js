/**
 * OlympiadQuiz Automated Mock & Chapterwise Question Bank Engine
 * ==============================================================
 * Generates high-difficulty, syllabus-locked, cross-verified MCQ batches
 * (with inline SVGs and strict word-count & numerical quotas) for Admin preview
 * before publishing to Firestore `questions`.
 */

const crypto = require("crypto");
const { getTopicsForClass, SUBJECT_DETAILS } = require("./syllabus");
const {
  OLYMPIAD_CODES,
  ANSWER_LETTERS,
  getWordLimits,
  countWords,
  normalizeForFingerprint,
  fingerprintOf,
  questionNeedsDiagram,
  getDifficultyGuidance,
  computeTypeQuota,
  buildTopicPlan,
  callGeminiRaw,
  callOpenAIRaw,
  callAIRaw
} = require("./geminiEngine");

const IGKO_BY_CLASS = {
  1: [{ code: "G01", name: "Me and My Surroundings" }, { code: "G02", name: "Plants and Animals" }, { code: "G03", name: "India and the World" }, { code: "G04", name: "Science and Technology" }, { code: "G05", name: "Language and Literature" }, { code: "G06", name: "Earth and Its Environment" }, { code: "G07", name: "Sports" }, { code: "G08", name: "Math Fun" }, { code: "G09", name: "Life Skills" }, { code: "G10", name: "Current Affairs" }],
  2: [{ code: "G01", name: "Me and My Surroundings" }, { code: "G02", name: "Plants and Animals" }, { code: "G03", name: "India and the World" }, { code: "G04", name: "Science and Technology" }, { code: "G05", name: "Language and Literature" }, { code: "G06", name: "Earth and Its Environment" }, { code: "G07", name: "Transport and Communication" }, { code: "G08", name: "Sports" }, { code: "G09", name: "Math Fun" }, { code: "G10", name: "Life Skills" }, { code: "G11", name: "Current Affairs" }],
  3: [{ code: "G01", name: "Me and My Surroundings" }, { code: "G02", name: "Plants and Animals" }, { code: "G03", name: "India and the World" }, { code: "G04", name: "Science and Technology" }, { code: "G05", name: "Language and Literature" }, { code: "G06", name: "Earth and Its Environment" }, { code: "G07", name: "Transport and Communication" }, { code: "G08", name: "Sports" }, { code: "G09", name: "Math Fun" }, { code: "G10", name: "Life Skills" }, { code: "G11", name: "Current Affairs" }],
  4: [{ code: "G01", name: "Our Body and Health" }, { code: "G02", name: "Plants and Animals" }, { code: "G03", name: "India and the World" }, { code: "G04", name: "Science and Technology" }, { code: "G05", name: "Environment and its Conservation" }, { code: "G06", name: "Language and Literature" }, { code: "G07", name: "Entertainment" }, { code: "G08", name: "Sports" }, { code: "G09", name: "Math Fun" }, { code: "G10", name: "Life Skills" }, { code: "G11", name: "Current Affairs" }],
  5: [{ code: "G01", name: "Our Body and Health" }, { code: "G02", name: "Plants and Animals" }, { code: "G03", name: "India and the World" }, { code: "G04", name: "Science and Technology" }, { code: "G05", name: "Environment and its Conservation" }, { code: "G06", name: "Language and Literature" }, { code: "G07", name: "Entertainment" }, { code: "G08", name: "Sports" }, { code: "G09", name: "Quantitative Aptitude and Reasoning" }, { code: "G10", name: "Life Skills" }, { code: "G11", name: "Current Affairs" }]
};
const IGKO_SENIOR_TOPICS = [
  { code: "G01", name: "Plants and Animals" }, { code: "G02", name: "India and the World" }, { code: "G03", name: "Science and Technology" },
  { code: "G04", name: "Earth and Its Environment" }, { code: "G05", name: "Universe" }, { code: "G06", name: "Language and Literature" },
  { code: "G07", name: "Entertainment" }, { code: "G08", name: "Social Studies" }, { code: "G09", name: "Sports" },
  { code: "G10", name: "Quantitative Aptitude and Reasoning" }, { code: "G11", name: "Life Skills" }, { code: "G12", name: "Current Affairs" }
];
const BANK_SUBJECT_DETAILS = {
  ...SUBJECT_DETAILS,
  igko: { name: "General Knowledge (IGKO)", olympiad: "International General Knowledge Olympiad (IGKO)", codePrefix: "G" }
};
const BANK_OLYMPIAD_CODES = { ...OLYMPIAD_CODES, igko: "IGKO (GK)" };

function getTopicsForBank(classNum, subject) {
  const c = parseInt(classNum, 10);
  const sub = String(subject || "").toLowerCase();
  if (sub === "igko") {
    return IGKO_BY_CLASS[c] || IGKO_SENIOR_TOPICS;
  }
  return getTopicsForClass(c, sub);
}

const VISUAL_TOPIC_REGEX = /shape|geometr|triangle|quadrilateral|circle|polygon|symmetry|solid|angle|lines|perimeter|area|volume|mensuration|pictograph|bar graph|data handling|graph|coordinate|time|clock|calendar|measurement|length|weight|fraction|pattern|mirror|water image|paper folding|cube|dice|figure matrix|venn|spatial|grouping|trigonometry|electricity|circuit|light|reflection|refraction|magnet|motion|eye|force|pressure|pulley|lever|number line|place value|roman|addition|subtraction|multiplication|division|money|temperature|map|direction|plant|cell|food chain|digestive|respiratory|skeleton|teeth|seed|leaf|root|stem|habitat|ecosystem|weather|soil|rock|shadow|rainbow|sound|heat|energy|machine|transport|body part|organ/i;

function isVisualTopic(subject, topicCode, topicName) {
  if (String(subject || "").toLowerCase() === "english") return false;
  return VISUAL_TOPIC_REGEX.test(`${topicCode || ""} ${topicName || ""}`);
}

function sanitizeSvg(svgData) {
  if (typeof svgData !== "string") return "";
  return svgData
    .trim()
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "");
}

function isPlausibleSvg(svgData) {
  const clean = sanitizeSvg(svgData);
  const hasWrapper = /<svg[\s>]/i.test(clean) && /<\/svg>/i.test(clean);
  const hasShapes = /<(path|circle|rect|line|polygon|polyline|ellipse|text)\b/i.test(clean);
  return hasWrapper && hasShapes;
}

const SUBJECT_SHORT = {
  maths: "m",
  science: "s",
  english: "eng",
  reasoning: "rea",
  igko: "gk"
};

const STOP_WORDS = new Set([
  "the", "a", "an", "is", "are", "was", "were", "in", "on", "at", "of", "to",
  "for", "and", "or", "by", "with", "from", "that", "this", "which", "what",
  "find", "calculate", "following", "statement", "given", "below", "option",
  "correct", "incorrect", "only", "both", "neither", "assertion", "reason"
]);

function getEffectiveWordLimits(classNum, isAchiever, customMin, customMax) {
  const defaults = getWordLimits(classNum, isAchiever);
  const c = parseInt(classNum, 10);
  // Respect explicit Class 1-5 20-40 constraint unless admin explicitly overrides
  const min = Number.isFinite(Number(customMin)) && Number(customMin) >= 10
    ? Number(customMin)
    : (c <= 5 ? 20 : defaults.min);
  const max = Number.isFinite(Number(customMax)) && Number(customMax) >= min + 5
    ? Number(customMax)
    : (c <= 5 ? 40 : defaults.max);
  return { min, max };
}

function getNumericalRatio(subject) {
  const s = (subject || "").toLowerCase();
  if (s === "maths") return 0.55;
  if (s === "science") return 0.35;
  return 0;
}

function isNumericalQuestion(qText, options = [], solution = "") {
  const q = String(qText || "");
  const opts = Array.isArray(options) ? options.join(" ") : "";
  const sol = String(solution || "");
  const hasDigitsInQ = /\d/.test(q);
  const hasMathCue = /[=×÷+\-/%₹°]|cm|mm|km|kg|ml|litre|liter|sec|min|hour|km\/h|m\/s|area|perimeter|volume|speed|distance|time|ratio|percent|profit|loss|average|mass|weight|force|pressure|current|volt|ohm|watt|joule|celsius|fahrenheit|kelvin|sum|difference|product|remainder|angle|degree/i.test(`${q} ${opts} ${sol}`);
  const numericOptions = (options || []).filter(o => /\d/.test(String(o))).length >= 2;
  return (hasDigitsInQ && hasMathCue) || (numericOptions && hasMathCue);
}

function tokenizeNormalized(text) {
  return new Set(
    normalizeForFingerprint(text)
      .split(/\s+/)
      .filter(t => t.length > 2 && t !== "#" && !STOP_WORDS.has(t))
  );
}

function tokenJaccardSimilarity(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function ensureSvgViewBox(svgRaw) {
  let svg = sanitizeSvg(svgRaw);
  if (!svg) return "";
  if (!/viewBox\s*=/i.test(svg)) {
    const wMatch = svg.match(/\bwidth\s*=\s*["']?(\d+)/i);
    const hMatch = svg.match(/\bheight\s*=\s*["']?(\d+)/i);
    const w = wMatch ? wMatch[1] : "360";
    const h = hMatch ? hMatch[1] : "220";
    svg = svg.replace(/<svg\b/i, `<svg viewBox="0 0 ${w} ${h}"`);
  }
  if (!/xmlns\s*=/i.test(svg)) {
    svg = svg.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return svg;
}

/**
 * Rebalance answer positions cleanly across 0..3 so correct options are genuinely
 * random and distributed without clusters or streaks >2 in a row.
 */
function rebalanceAnswerSequence(items) {
  if (!Array.isArray(items) || items.length < 4) return items;

  const swapCorrectOptionTo = (item, targetIdx) => {
    if (item.a === targetIdx || targetIdx < 0 || targetIdx > 3) return;
    const opts = [...item.o];
    const tmp = opts[targetIdx];
    opts[targetIdx] = opts[item.a];
    opts[item.a] = tmp;
    item.o = opts;
    item.a = targetIdx;
  };

  // Break any streak of 3+ identical answer indices
  for (let i = 2; i < items.length; i++) {
    if (items[i].a === items[i - 1].a && items[i - 1].a === items[i - 2].a) {
      const candidates = [0, 1, 2, 3].filter(idx => idx !== items[i].a);
      const next = candidates[Math.floor(Math.random() * candidates.length)];
      swapCorrectOptionTo(items[i], next);
    }
  }

  // Soft balance: ensure no single letter exceeds 40% of batch when batch >= 8
  if (items.length >= 8) {
    const maxAllowed = Math.ceil(items.length * 0.35);
    const counts = [0, 0, 0, 0];
    items.forEach(q => { counts[q.a] = (counts[q.a] || 0) + 1; });

    for (let i = items.length - 1; i >= 0; i--) {
      const cur = items[i].a;
      if (counts[cur] > maxAllowed) {
        const minIdx = counts.indexOf(Math.min(...counts));
        if (minIdx !== cur) {
          counts[cur]--;
          counts[minIdx]++;
          swapCorrectOptionTo(items[i], minIdx);
        }
      }
    }
  }

  return items;
}

async function loadExistingDedupeContext(db, classNum, subject, selectedTopicCodes) {
  const seenFingerprints = new Set();
  const seenTokenSets = [];
  const avoidStems = [];

  if (!db) return { seenFingerprints, seenTokenSets, avoidStems };

  const clsStr = "class" + classNum;
  const topicSet = new Set((selectedTopicCodes || []).map(t => String(t).toUpperCase()));

  try {
    const snap = await db.collection("questions")
      .where("class", "==", clsStr)
      .where("subject", "==", subject)
      .select("q", "topic")
      .limit(800)
      .get();

    snap.forEach(docSnap => {
      const d = docSnap.data();
      const qText = String(d.q || d.question || "").trim();
      if (!qText) return;
      const fp = fingerprintOf(qText);
      seenFingerprints.add(fp);

      const qTopic = String(d.topic || "").toUpperCase();
      if (!topicSet.size || topicSet.has(qTopic)) {
        seenTokenSets.push(tokenizeNormalized(qText));
        if (avoidStems.length < 25) {
          avoidStems.push(`[${qTopic || "?"}] ${qText.slice(0, 90).replace(/\s+/g, " ")}`);
        }
      }
    });
  } catch (err) {
    console.warn("Existing questions dedupe scan warning:", err.message);
  }

  return { seenFingerprints, seenTokenSets, avoidStems };
}

function normalizeBankItem(raw, {
  classNum,
  subject,
  allowedTopicMap,
  fallbackTopic,
  isAchiever,
  minWords,
  maxWords,
  index
}) {
  if (!raw || typeof raw !== "object") {
    throw new Error(`Item ${index + 1} is not an object.`);
  }

  const q = String(raw.q || raw.question || "").trim();
  if (!q) throw new Error(`Item ${index + 1} missing question text.`);

  const words = countWords(q);
  if (words < minWords || words > maxWords) {
    throw new Error(`Item ${index + 1} word count ${words} outside strict ${minWords}-${maxWords} band.`);
  }

  let o = Array.isArray(raw.o) ? raw.o : (Array.isArray(raw.options) ? raw.options : []);
  o = o.map(opt => String(opt != null ? opt : "").trim());
  if (o.length !== 4 || o.some(opt => !opt)) {
    throw new Error(`Item ${index + 1} must have 4 non-empty options.`);
  }
  const uniqueOpts = new Set(o.map(x => x.toLowerCase().replace(/\s+/g, " ").trim()));
  if (uniqueOpts.size !== 4) {
    throw new Error(`Item ${index + 1} has duplicate option text.`);
  }

  let a = parseInt(raw.a != null ? raw.a : raw.answer, 10);
  if (isNaN(a) || a < 0 || a > 3) {
    const rawAns = String(raw.a != null ? raw.a : raw.answer || "").trim().toUpperCase();
    const letterIdx = ANSWER_LETTERS.indexOf(rawAns);
    if (letterIdx !== -1) {
      a = letterIdx;
    } else {
      throw new Error(`Item ${index + 1} has invalid answer index (${raw.a}).`);
    }
  }

  // Shuffle options immediately so position never relies on model ordering
  const correctText = o[a];
  for (let i = o.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [o[i], o[j]] = [o[j], o[i]];
  }
  a = o.indexOf(correctText);

  const rawTopic = String(raw.topic || "").trim().toUpperCase();
  const topicMeta = allowedTopicMap.get(rawTopic) || allowedTopicMap.get(fallbackTopic.code) || fallbackTopic;
  const topic = topicMeta.code;
  const topicName = topicMeta.name;

  const hint = String(raw.hint || "").trim();
  const sol = String(raw.sol || raw.solution || raw.explanation || `Correct option is: ${o[a]}`).trim();

  let svgData = String(raw.svg_data || "").trim();
  if (svgData) {
    if (!isPlausibleSvg(svgData)) {
      throw new Error(`Item ${index + 1} has invalid or empty SVG markup.`);
    }
    svgData = ensureSvgViewBox(svgData);
  } else if (questionNeedsDiagram(q, "")) {
    throw new Error(`Item ${index + 1} references a visual/figure/diagram but svg_data is empty.`);
  }

  let subType = String(raw.sub_type || "").trim().toUpperCase();
  if (!["SCQ", "SBQ", "ARQ"].includes(subType)) {
    if (/assertion\s*\(a\)/i.test(q) && /reason\s*\(r\)/i.test(q)) subType = "ARQ";
    else if (/statement\s*(i|1)/i.test(q) || /scenario|case study/i.test(q)) subType = "SBQ";
    else subType = "SCQ";
  }

  const subShort = SUBJECT_SHORT[subject] || "q";
  const tmpId = `prev_c${classNum}_${subShort}_${topic}_${crypto.randomBytes(3).toString("hex")}`;

  return {
    id: tmpId,
    class: "class" + classNum,
    subject,
    topic,
    topicName,
    q,
    o,
    a,
    hint,
    sol,
    svg_data: svgData,
    image_name: "",
    image_url: "",
    image_description: String(raw.image_description || "").trim(),
    sub_type: subType,
    isAchiever: !!isAchiever,
    wordCount: words,
    isNumerical: isNumericalQuestion(q, o, sol),
    pool: "bank"
  };
}

/**
 * Call specific AI provider (or auto-fallback) so we can intentionally pair
 * Generator Provider != Verifier Provider for genuine cross-model accuracy checks.
 */
const GEMINI_FAST_MODELS = ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-3.5-flash-lite"];
const OPENAI_FAST_MODELS = ["gpt-4o-mini", "gpt-4o"];

function extractJsonArrayFromText(rawText) {
  let cleaned = String(rawText || "").trim();
  if (!cleaned) throw new Error("Empty model response");
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  const tryParse = (str) => {
    const parsed = JSON.parse(str);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === "object") {
      if (Array.isArray(parsed.questions)) return parsed.questions;
      if (Array.isArray(parsed.items)) return parsed.items;
      if (Array.isArray(parsed.data)) return parsed.data;
    }
    return null;
  };

  // 1) Try direct parse
  try {
    const direct = tryParse(cleaned);
    if (direct) return direct;
  } catch (_) {}

  // 2) Extract from first '[' to last ']'
  const firstArr = cleaned.indexOf("[");
  const lastArr = cleaned.lastIndexOf("]");
  if (firstArr !== -1 && lastArr > firstArr) {
    const slice = cleaned.slice(firstArr, lastArr + 1).replace(/,\s*([}\]])/g, "$1");
    try {
      const arr = tryParse(slice);
      if (arr) return arr;
    } catch (_) {}
  }

  // 3) PARTIAL SALVAGE: response was truncated mid-JSON — extract each complete {...} object individually
  if (firstArr !== -1) {
    const partial = cleaned.slice(firstArr);
    const salvaged = [];
    let depth = 0;
    let objStart = -1;
    let inString = false;
    let escape = false;

    for (let i = 0; i < partial.length; i++) {
      const ch = partial[i];

      if (escape) { escape = false; continue; }
      if (ch === "\\" && inString) { escape = true; continue; }
      if (ch === "\"") { inString = !inString; continue; }
      if (inString) continue;

      if (ch === "{") {
        if (depth === 0) objStart = i;
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0 && objStart !== -1) {
          try {
            const obj = JSON.parse(partial.slice(objStart, i + 1));
            if (obj && typeof obj === "object" && obj.q) salvaged.push(obj);
          } catch (_) {}
          objStart = -1;
        }
      }
    }

    if (salvaged.length > 0) {
      console.warn(`JSON truncation detected — salvaged ${salvaged.length} complete item(s) from partial response.`);
      return salvaged;
    }
  }

  throw new Error("Could not parse JSON array from model response");
}

async function callGeminiFast({ apiKey, prompt, timeoutMs = 20000 }) {
  if (!apiKey) throw new Error("Gemini API key is not configured.");
  let lastErr = new Error("Gemini fast call failed");

  for (const model of GEMINI_FAST_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.55,
            maxOutputTokens: 16384,
            responseMimeType: "application/json"
          }
        })
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        lastErr = new Error(`Gemini ${model} HTTP ${res.status}: ${errBody.slice(0, 140)}`);
        if (res.status === 429) {
          await new Promise(r => setTimeout(r, 700));
        }
        // On 404/500/502/503 skip immediately to next model instead of stalling
        continue;
      }

      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "";
      return extractJsonArrayFromText(text);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function callOpenAIFast({ apiKey, prompt, models = OPENAI_FAST_MODELS, timeoutMs = 30000 }) {
  if (!apiKey) throw new Error("OpenAI API key is not configured.");
  let lastErr = new Error("OpenAI fast call failed");

  for (const model of models) {
    try {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${apiKey}`
        },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model,
          temperature: 0.6,
          max_tokens: 16384,
          messages: [{ role: "user", content: prompt }]
        })
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        lastErr = new Error(`OpenAI ${model} HTTP ${res.status}: ${errBody.slice(0, 140)}`);
        if (res.status === 429) {
          await new Promise(r => setTimeout(r, 700));
        }
        continue;
      }

      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content || "";
      return extractJsonArrayFromText(text);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function callSpecificProvider({ provider, openAIKey, geminiKey, prompt }) {
  if (provider === "openai") {
    if (!openAIKey) throw new Error("OpenAI API key is not configured.");
    try {
      return await callOpenAIFast({ apiKey: openAIKey, prompt });
    } catch (_) {
      return callOpenAIRaw({ apiKey: openAIKey, prompt });
    }
  }
  if (provider === "gemini") {
    if (!geminiKey) throw new Error("Gemini API key is not configured.");
    return callGeminiFast({ apiKey: geminiKey, prompt });
  }
  // Auto: OpenAI-primary for reliable low latency, with fast Gemini fallback
  if (openAIKey) {
    try {
      return await callOpenAIFast({ apiKey: openAIKey, prompt });
    } catch (err) {
      if (geminiKey) return callGeminiFast({ apiKey: geminiKey, prompt });
      return callAIRaw({ openAIKey, geminiKey, prompt });
    }
  }
  if (geminiKey) {
    return callGeminiFast({ apiKey: geminiKey, prompt });
  }
  return callAIRaw({ openAIKey, geminiKey, prompt });
}

/**
 * Cross-model blind answer verification:
 * Generator creates questions; opposite model solves blind without seeing `a`/`sol`.
 * Disagreements go through a 3rd tie-break pass; remaining splits are flagged `needs_review`.
 */
async function crossVerifyQuestions({
  items,
  subject,
  openAIKey,
  geminiKey,
  generatorProviderUsed
}) {
  const verifierProvider =
    generatorProviderUsed === "gemini" && openAIKey ? "openai" :
    generatorProviderUsed === "openai" && geminiKey ? "gemini" :
    (openAIKey ? "openai" : "gemini");

  const CHUNK_SIZE = 15;
  const verdicts = new Map();

  const chunks = [];
  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    chunks.push(items.slice(i, i + CHUNK_SIZE));
  }

  // Run verification chunks with bounded concurrency (2 at a time) for speed without rate spikes
  for (let cIdx = 0; cIdx < chunks.length; cIdx += 2) {
    const pair = chunks.slice(cIdx, cIdx + 2);
    await Promise.all(pair.map(async (chunk) => {
      const prompt = `You are an independent SOF Olympiad Answer-Key Auditor for ${subject}.
Solve each multiple-choice question below from scratch, showing NO bias toward any option order.

${chunk.map((q, idx) => `${idx + 1}. [id: ${q.id}]\n${q.q}${q.svg_data ? `\n[Accompanying SVG Diagram: ${q.svg_data.slice(0, 1200)}]` : ""}\nA) ${q.o[0]}\nB) ${q.o[1]}\nC) ${q.o[2]}\nD) ${q.o[3]}`).join("\n\n")}

Return ONLY a raw JSON array:
[{"id":"<exact id>","correct_option":"A"|"B"|"C"|"D","reason":"1 concise verification line"}]`;

      let raw = null;
      let actualVerifier = verifierProvider;
      try {
        raw = await callSpecificProvider({
          provider: verifierProvider,
          openAIKey,
          geminiKey,
          prompt
        });
      } catch (err) {
        console.warn(`Cross-verification chunk warning (${verifierProvider}):`, err.message);
        if (verifierProvider === "gemini" && openAIKey) {
          try {
            actualVerifier = "gpt-4o";
            raw = await callOpenAIFast({ apiKey: openAIKey, prompt, models: ["gpt-4o", "gpt-4o-mini"] });
          } catch (fbErr) {
            console.warn("Cross-verification fallback (gpt-4o) failed:", fbErr.message);
          }
        }
      }

      if (Array.isArray(raw)) {
        for (const entry of raw) {
          const letter = String(entry?.correct_option || "").trim().toUpperCase();
          const idx = ANSWER_LETTERS.indexOf(letter);
          if (idx !== -1 && entry?.id) {
            verdicts.set(entry.id, { index: idx, reason: String(entry.reason || "").trim(), provider: actualVerifier });
          }
        }
      }
    }));
  }

  const disputed = [];
  for (const item of items) {
    const v = verdicts.get(item.id);
    if (!v) {
      item.verificationStatus = "unverified";
      item.verificationNote = "Verifier could not return a verdict for this item.";
      item.autoSelect = true;
    } else if (v.index === item.a) {
      item.verificationStatus = "verified";
      item.verificationNote = `Agreed by ${generatorProviderUsed} & ${v.provider}: ${ANSWER_LETTERS[item.a]}`;
      item.autoSelect = true;
    } else {
      disputed.push({ item, verifier: v });
    }
  }

  // Tie-break disputed questions with highest-accuracy provider available
  if (disputed.length > 0) {
    const tieProvider = openAIKey ? "openai" : "gemini";
    for (let i = 0; i < disputed.length; i += CHUNK_SIZE) {
      const chunk = disputed.slice(i, i + CHUNK_SIZE);
      const tiePrompt = `You are the Chief Olympiad Referee resolving an answer-key dispute for ${subject}.
Two earlier checks disagreed. Solve each question carefully step-by-step and output the exact undisputed correct letter.

${chunk.map((d, idx) => `${idx + 1}. [id: ${d.item.id}]\n${d.item.q}${d.item.svg_data ? `\n[Accompanying SVG Diagram: ${d.item.svg_data.slice(0, 1200)}]` : ""}\nA) ${d.item.o[0]}\nB) ${d.item.o[1]}\nC) ${d.item.o[2]}\nD) ${d.item.o[3]}`).join("\n\n")}

Return ONLY a raw JSON array:
[{"id":"<exact id>","correct_option":"A"|"B"|"C"|"D","reason":"Concise proof"}]`;

      try {
        const raw = await callSpecificProvider({
          provider: tieProvider,
          openAIKey,
          geminiKey,
          prompt: tiePrompt
        });
        const byId = new Map(chunk.map(d => [d.item.id, d]));
        for (const entry of raw) {
          const d = byId.get(entry?.id);
          if (!d) continue;
          const tieIdx = ANSWER_LETTERS.indexOf(String(entry.correct_option || "").trim().toUpperCase());
          if (tieIdx === -1) continue;

          if (tieIdx === d.item.a) {
            d.item.verificationStatus = "verified";
            d.item.verificationNote = `Tie-break (${tieProvider}) confirmed original answer ${ANSWER_LETTERS[tieIdx]}.`;
            d.item.autoSelect = true;
          } else if (tieIdx === d.verifier.index) {
            d.item.a = tieIdx;
            if (entry.reason) {
              d.item.sol = `${entry.reason} (Verified option: ${d.item.o[tieIdx]})`;
            }
            d.item.verificationStatus = "corrected";
            d.item.verificationNote = `Verifier (${d.verifier.provider}) & tie-break (${tieProvider}) corrected answer to ${ANSWER_LETTERS[tieIdx]}.`;
            d.item.autoSelect = true;
          } else {
            d.item.verificationStatus = "needs_review";
            d.item.verificationNote = `Dispute (Orig: ${ANSWER_LETTERS[d.item.a]}, Verifier: ${ANSWER_LETTERS[d.verifier.index]}, Referee: ${ANSWER_LETTERS[tieIdx]}). Check manually.`;
            d.item.autoSelect = false;
          }
        }
      } catch (err) {
        chunk.forEach(d => {
          d.item.verificationStatus = "needs_review";
          d.item.verificationNote = `Disputed (${ANSWER_LETTERS[d.item.a]} vs ${ANSWER_LETTERS[d.verifier.index]}); tie-break error.`;
          d.item.autoSelect = false;
        });
      }
    }

    // Any remaining disputed items whose tie-break response missed their ID
    for (const d of disputed) {
      if (!d.item.verificationStatus) {
        d.item.verificationStatus = "needs_review";
        d.item.verificationNote = `Disputed (${ANSWER_LETTERS[d.item.a]} vs ${ANSWER_LETTERS[d.verifier.index]}). Manual check recommended.`;
        d.item.autoSelect = false;
      }
    }
  }

  return items;
}

/**
 * Core generator for Mock & Chapterwise question bank preview.
 */
async function generateQuestionBankPreview({
  db,
  openAIKey,
  geminiKey,
  classNum,
  subject,
  topicCodes = [],
  count = 15,
  mode = "balanced", // "regular" | "achiever" | "balanced"
  customMinWords = null,
  customMaxWords = null,
  preferredProvider = "auto", // "auto" | "gemini" | "openai"
  crossVerify = true,
  excludeFingerprints = [],
  excludeStems = []
}) {
  const c = parseInt(classNum, 10);
  const sub = String(subject || "maths").toLowerCase();
  if (isNaN(c) || c < 1 || c > 10) throw new Error("Class must be between 1 and 10.");

  const allTopics = getTopicsForBank(c, sub);
  const topicMap = new Map(allTopics.map(t => [t.code.toUpperCase(), t]));
  const selectedTopics = (Array.isArray(topicCodes) && topicCodes.length > 0)
    ? topicCodes.map(tc => topicMap.get(String(tc).toUpperCase())).filter(Boolean)
    : allTopics;

  if (selectedTopics.length === 0) {
    throw new Error(`No matching topics found for Class ${c} ${sub}.`);
  }

  const totalTarget = Math.min(Math.max(parseInt(count, 10) || 10, 1), 200);
  let regTarget = 0;
  let achTarget = 0;
  if (mode === "regular") {
    regTarget = totalTarget;
  } else if (mode === "achiever") {
    achTarget = totalTarget;
  } else {
    achTarget = totalTarget >= 4 ? Math.max(1, Math.round(totalTarget * 0.2)) : 0;
    regTarget = totalTarget - achTarget;
  }

  const generatorProvider =
    preferredProvider === "openai" && openAIKey ? "openai" :
    preferredProvider === "gemini" && geminiKey ? "gemini" :
    (openAIKey ? "openai" : "gemini");

  if (!openAIKey && !geminiKey) {
    throw new Error("No Gemini or OpenAI API key is configured.");
  }

  const { seenFingerprints, seenTokenSets, avoidStems } = await loadExistingDedupeContext(
    db, c, sub, selectedTopics.map(t => t.code)
  );
  if (Array.isArray(excludeFingerprints)) {
    excludeFingerprints.forEach(fp => { if (fp) seenFingerprints.add(String(fp)); });
  }
  if (Array.isArray(excludeStems)) {
    excludeStems.forEach(st => {
      const s = String(st || "").trim();
      if (!s) return;
      seenTokenSets.push(tokenizeNormalized(s));
      if (avoidStems.length < 30) avoidStems.unshift(s.slice(0, 90));
    });
  }

  const subMeta = BANK_SUBJECT_DETAILS[sub] || { name: sub, olympiad: "Olympiad", codePrefix: "Q" };
  const olympiadName = BANK_OLYMPIAD_CODES[sub] || subMeta.olympiad || subMeta.name;

  async function acceptBankItems(rawArray, isAchiever, minWords, maxWords, currentList) {
    const accepted = [];
    for (let i = 0; i < rawArray.length; i++) {
      let item;
      try {
        item = normalizeBankItem(rawArray[i], {
          classNum: c,
          subject: sub,
          allowedTopicMap: topicMap,
          fallbackTopic: selectedTopics[0],
          isAchiever,
          minWords,
          maxWords,
          index: currentList.length + accepted.length
        });
      } catch (err) {
        console.warn("Skipped bank item:", err.message);
        continue;
      }

      const fp = fingerprintOf(item.q);
      if (seenFingerprints.has(fp)) continue;

      const tokSet = tokenizeNormalized(item.q);
      const isNearDup = seenTokenSets.some(existing => tokenJaccardSimilarity(tokSet, existing) >= 0.72);
      if (isNearDup) continue;

      // Reserve immediately before async Firestore lookup to avoid races under Promise.all
      seenFingerprints.add(fp);
      seenTokenSets.push(tokSet);

      if (db) {
        try {
          const fpSnap = await db.collection("quiz_question_fingerprints").doc(`c${c}_${sub}_${fp}`).get();
          if (fpSnap.exists) continue;
        } catch (_) {}
      }

      item._fingerprint = fp;
      accepted.push(item);
    }
    return accepted;
  }

  async function generateSectionBatch(targetQty, isAchiever) {
    if (targetQty <= 0) return [];
    const { min: minWords, max: maxWords } = getEffectiveWordLimits(c, isAchiever, customMinWords, customMaxWords);
    const difficultyGuidance = getDifficultyGuidance(c, isAchiever);
    const numericalRatio = getNumericalRatio(sub);
    const collected = [];

    const runCall = async (batchPlan, reqQty, forceNumericalOnly = false, forceVisualHint = false) => {
      const bufferQty = Math.min(11, Math.max(reqQty, Math.ceil(reqQty * 1.3)));
      const bufferedPlan = batchPlan.map(p => ({ ...p }));
      let extraLeft = bufferQty - reqQty;
      let bIdx = 0;
      while (extraLeft > 0 && bufferedPlan.length > 0) {
        bufferedPlan[bIdx % bufferedPlan.length].qty += 1;
        extraLeft -= 1;
        bIdx += 1;
      }

      const numericalMin = forceNumericalOnly
        ? bufferQty
        : Math.ceil(bufferQty * numericalRatio);
      const typeQuota = isAchiever
        ? computeTypeQuota(bufferQty, { SCQ: 0.5, SBQ: 0.3, ARQ: 0.2 })
        : computeTypeQuota(bufferQty, { SCQ: 0.6, SBQ: 0.2, ARQ: 0.2 });

      const visualTopicsInPlan = bufferedPlan.filter(p => isVisualTopic(sub, p.code, p.name));
      const hasVisualTopics = visualTopicsInPlan.length > 0 || forceVisualHint;

      const SVG_TEMPLATES = `
SVG DIAGRAM RULES & TEMPLATES — Follow these exact patterns. Adapt values to your question.

━━━ CLOCK DIAGRAM (for time-reading questions) ━━━
MUST include: circle, all 12 hour numbers positioned around face, 60 minute tick marks, center dot, hour hand, minute hand, NO radius labels.
Example for 3:00:
<svg viewBox="0 0 360 220" xmlns="http://www.w3.org/2000/svg">
  <rect width="360" height="220" fill="#ffffff"/>
  <!-- Clock face -->
  <circle cx="180" cy="110" r="90" fill="#f0f9ff" stroke="#1e293b" stroke-width="3"/>
  <!-- Hour numbers -->
  <text x="180" y="30" text-anchor="middle" font-size="14" font-family="Arial" fill="#0f172a" font-weight="bold">12</text>
  <text x="264" y="58" text-anchor="middle" font-size="14" font-family="Arial" fill="#0f172a">1</text>
  <text x="296" y="118" text-anchor="middle" font-size="14" font-family="Arial" fill="#0f172a">3</text>
  <text x="264" y="178" text-anchor="middle" font-size="14" font-family="Arial" fill="#0f172a">5</text>
  <text x="180" y="208" text-anchor="middle" font-size="14" font-family="Arial" fill="#0f172a">6</text>
  <text x="96" y="178" text-anchor="middle" font-size="14" font-family="Arial" fill="#0f172a">7</text>
  <text x="64" y="118" text-anchor="middle" font-size="14" font-family="Arial" fill="#0f172a">9</text>
  <text x="96" y="58" text-anchor="middle" font-size="14" font-family="Arial" fill="#0f172a">11</text>
  <!-- Minute ticks (use transform rotate for all 60) -->
  <!-- Hour hand pointing to 3 -->
  <line x1="180" y1="110" x2="258" y2="110" stroke="#1e293b" stroke-width="5" stroke-linecap="round"/>
  <!-- Minute hand pointing to 12 -->
  <line x1="180" y1="110" x2="180" y2="32" stroke="#1e293b" stroke-width="3" stroke-linecap="round"/>
  <!-- Center dot -->
  <circle cx="180" cy="110" r="5" fill="#1e293b"/>
  <!-- Labels outside circle -->
  <text x="300" y="100" font-size="12" font-family="Arial" fill="#1d4ed8">Hour Hand →</text>
  <text x="190" y="22" font-size="12" font-family="Arial" fill="#dc2626">↑ Minute Hand</text>
  <!-- Time label -->
  <text x="180" y="215" text-anchor="middle" font-size="13" font-family="Arial" fill="#475569">Time shown: 3:00</text>
</svg>

━━━ RECTANGLE / SQUARE (for perimeter/area questions) ━━━
MUST include: filled colored shape, vertex labels (A B C D), dimension lines with arrows, measurement text with unit on each side, NO extra decorations.
Example for 8cm × 5cm rectangle:
<svg viewBox="0 0 360 220" xmlns="http://www.w3.org/2000/svg">
  <rect width="360" height="220" fill="#ffffff"/>
  <!-- Shape -->
  <rect x="70" y="50" width="220" height="120" fill="#bfdbfe" stroke="#1e40af" stroke-width="2.5"/>
  <!-- Vertices -->
  <text x="58" y="48" font-size="13" font-family="Arial" fill="#0f172a" font-weight="bold">A</text>
  <text x="296" y="48" font-size="13" font-family="Arial" fill="#0f172a" font-weight="bold">B</text>
  <text x="296" y="182" font-size="13" font-family="Arial" fill="#0f172a" font-weight="bold">C</text>
  <text x="58" y="182" font-size="13" font-family="Arial" fill="#0f172a" font-weight="bold">D</text>
  <!-- Top dimension arrow -->
  <line x1="70" y1="35" x2="290" y2="35" stroke="#dc2626" stroke-width="1.5" marker-end="url(#arr)" marker-start="url(#arr)"/>
  <text x="180" y="30" text-anchor="middle" font-size="13" font-family="Arial" fill="#dc2626" font-weight="bold">8 cm</text>
  <!-- Right dimension arrow -->
  <line x1="308" y1="50" x2="308" y2="170" stroke="#dc2626" stroke-width="1.5"/>
  <text x="324" y="115" text-anchor="middle" font-size="13" font-family="Arial" fill="#dc2626" font-weight="bold">5 cm</text>
  <!-- Right angle marker at A -->
  <path d="M82 50 L82 62 L70 62" fill="none" stroke="#1e40af" stroke-width="1.5"/>
</svg>

━━━ TRIANGLE (for angle/area questions) ━━━
MUST include: colored triangle, vertex labels, angle arc + degree label at EACH vertex, side length labels.
<svg viewBox="0 0 360 220" xmlns="http://www.w3.org/2000/svg">
  <rect width="360" height="220" fill="#ffffff"/>
  <polygon points="180,20 60,190 300,190" fill="#bbf7d0" stroke="#166534" stroke-width="2.5"/>
  <!-- Vertices -->
  <text x="176" y="16" font-size="14" font-family="Arial" fill="#0f172a" font-weight="bold">A</text>
  <text x="45" y="208" font-size="14" font-family="Arial" fill="#0f172a" font-weight="bold">B</text>
  <text x="302" y="208" font-size="14" font-family="Arial" fill="#0f172a" font-weight="bold">C</text>
  <!-- Angle at A -->
  <path d="M172,38 Q180,45 188,38" fill="none" stroke="#b45309" stroke-width="1.5"/>
  <text x="180" y="58" text-anchor="middle" font-size="12" font-family="Arial" fill="#b45309">60°</text>
  <!-- Angle at B -->
  <path d="M72,180 Q80,172 88,180" fill="none" stroke="#b45309" stroke-width="1.5"/>
  <text x="80" y="195" text-anchor="middle" font-size="12" font-family="Arial" fill="#b45309">60°</text>
  <!-- Angle at C -->
  <path d="M288,180 Q280,172 272,180" fill="none" stroke="#b45309" stroke-width="1.5"/>
  <text x="282" y="195" text-anchor="middle" font-size="12" font-family="Arial" fill="#b45309">60°</text>
  <!-- Side labels -->
  <text x="108" y="118" font-size="13" font-family="Arial" fill="#166534" font-weight="bold">7 cm</text>
  <text x="246" y="118" font-size="13" font-family="Arial" fill="#166534" font-weight="bold">7 cm</text>
  <text x="175" y="207" font-size="13" font-family="Arial" fill="#166534" font-weight="bold">7 cm</text>
</svg>

━━━ LINE OF SYMMETRY (for symmetry questions) ━━━
MUST include: shape in two matching halves, DASHED BLUE line(s) through axis of symmetry, label "Line of Symmetry" on each line, matching color fills on both halves.
<svg viewBox="0 0 360 220" xmlns="http://www.w3.org/2000/svg">
  <rect width="360" height="220" fill="#ffffff"/>
  <!-- Square shape -->
  <rect x="100" y="40" width="160" height="160" fill="#fce7f3" stroke="#9d174d" stroke-width="2"/>
  <!-- Vertical line of symmetry -->
  <line x1="180" y1="20" x2="180" y2="210" stroke="#1d4ed8" stroke-width="2" stroke-dasharray="8 4"/>
  <text x="188" y="18" font-size="12" font-family="Arial" fill="#1d4ed8" font-weight="bold">L₁ — Line of Symmetry</text>
  <!-- Horizontal line of symmetry -->
  <line x1="85" y1="120" x2="275" y2="120" stroke="#7c3aed" stroke-width="2" stroke-dasharray="8 4"/>
  <text x="20" y="118" font-size="12" font-family="Arial" fill="#7c3aed" font-weight="bold">L₂</text>
  <!-- Right angle marks at corners -->
  <path d="M112 40 L112 52 L100 52" fill="none" stroke="#9d174d" stroke-width="1.5"/>
  <!-- Side label -->
  <text x="68" y="125" font-size="13" font-family="Arial" fill="#9d174d" font-weight="bold">9 cm</text>
</svg>

━━━ BAR GRAPH (for data handling questions) ━━━
MUST include: titled axes, labeled axis values, value shown on top of EACH bar, legend if needed.
<svg viewBox="0 0 360 220" xmlns="http://www.w3.org/2000/svg">
  <rect width="360" height="220" fill="#ffffff"/>
  <!-- Title -->
  <text x="180" y="16" text-anchor="middle" font-size="13" font-family="Arial" fill="#0f172a" font-weight="bold">Fruits Sold (Monday)</text>
  <!-- Y axis -->
  <line x1="50" y1="20" x2="50" y2="180" stroke="#374151" stroke-width="2"/>
  <text x="14" y="110" font-size="11" font-family="Arial" fill="#374151" transform="rotate(-90 14 110)">Quantity</text>
  <!-- X axis -->
  <line x1="50" y1="180" x2="340" y2="180" stroke="#374151" stroke-width="2"/>
  <!-- Y axis labels -->
  <text x="42" y="183" text-anchor="end" font-size="10" fill="#374151">0</text>
  <text x="42" y="143" text-anchor="end" font-size="10" fill="#374151">10</text>
  <text x="42" y="103" text-anchor="end" font-size="10" fill="#374151">20</text>
  <text x="42" y="63" text-anchor="end" font-size="10" fill="#374151">30</text>
  <!-- Bars with values on top -->
  <rect x="70" y="100" width="40" height="80" fill="#93c5fd"/>
  <text x="90" y="96" text-anchor="middle" font-size="11" font-family="Arial" fill="#1e40af" font-weight="bold">20</text>
  <text x="90" y="195" text-anchor="middle" font-size="11" font-family="Arial" fill="#374151">Mango</text>
  <rect x="150" y="60" width="40" height="120" fill="#86efac"/>
  <text x="170" y="56" text-anchor="middle" font-size="11" font-family="Arial" fill="#166534" font-weight="bold">30</text>
  <text x="170" y="195" text-anchor="middle" font-size="11" font-family="Arial" fill="#374151">Apple</text>
  <rect x="230" y="140" width="40" height="40" fill="#fca5a5"/>
  <text x="250" y="136" text-anchor="middle" font-size="11" font-family="Arial" fill="#991b1b" font-weight="bold">10</text>
  <text x="250" y="195" text-anchor="middle" font-size="11" font-family="Arial" fill="#374151">Banana</text>
</svg>

━━━ GENERAL RULES (apply to ALL diagrams) ━━━
- font-size MINIMUM 12 for tick/small labels, 13 for dimension labels, 14 for titles/main labels
- fill="#0f172a" for all label text (never white, never light gray)
- All measurement labels include unit (cm, m, kg, L, °C, etc.)
- Do NOT put dimension labels (like "6 cm") on a clock diagram — clocks show time only
- Do NOT use approximate/random values — use the EXACT numbers from the question
- Every shape must have a colored fill (not transparent), contrasting border stroke
- viewBox="0 0 360 220" always; all elements within x:10–350, y:10–210`;

      const visualInstruction = hasVisualTopics
        ? `6. SVG DIAGRAMS — MANDATORY FOR THESE TOPICS: ${visualTopicsInPlan.map(v => `${v.code}(${v.name})`).join(", ") || "geometry/measurement/data/science"}.
   For every visual question, include a precise, fully-labelled SVG diagram in "svg_data". Follow the TEMPLATES below exactly — adapt numbers to your question.
   ${SVG_TEMPLATES}
   NEVER write "refer to figure below" or "as shown in diagram" without a valid <svg>...</svg> in svg_data.`
        : `6. SVG DIAGRAMS: Include a correctly labelled SVG diagram in "svg_data" for any question involving shapes, measurement, graphs, data, circuits, organisms, number lines, or patterns. Leave svg_data:"" only for purely textual/algebraic questions.
   ${SVG_TEMPLATES}`;

      const numericalInstruction = sub === "maths"
        ? `4. NUMERICAL CALCULATION REQUIREMENT: At least ${numericalMin} of ${bufferQty} questions MUST be calculation/numerical problems involving numbers, units, equations, measurements, ratios, or multi-step arithmetic (not pure definitions).`
        : sub === "science"
          ? `4. NUMERICAL SCIENCE REQUIREMENT: At least ${numericalMin} of ${bufferQty} questions MUST be quantitative/numerical Science problems (unit conversions, speed/time/distance, force/pressure/work, temperature scales, electrical/circuit/mirror values, mass/volume/density, data tables, or stoichiometric/age-appropriate numericals for Class ${c}).`
          : `4. ANALYTICAL RIGOR: Avoid trivial 1-word recall; every question must test comprehension, inference, rule application, or reasoning.`;

      const avoidBlock = avoidStems.length > 0
        ? `\nEXISTING QUESTIONS ALREADY IN DB (DO NOT REPEAT OR PARAPHRASE THESE):\n${avoidStems.slice(0, 15).join("\n")}\n`
        : "";

      const sectionLabel = isAchiever ? "ACHIEVERS SECTION (2 Marks / High-Hardship HOTS)" : "REGULAR SECTION (1 Mark / Olympiad Level-1+)";
      const prompt = `You are the Chief Question Setter for the ${olympiadName} (Class ${c}).
Generate EXACTLY ${bufferQty} high-difficulty ${sectionLabel} MCQs strictly within Class ${c} ${subMeta.name} syllabus.

TOPIC QUOTA (COVER ALL SELECTED CHAPTERS EXACTLY):
${bufferedPlan.map(p => `- Topic ${p.code} (${p.name}): ${p.qty} question(s)`).join("\n")}
${avoidBlock}
MANDATORY RULES (VIOLATIONS ARE AUTOMATICALLY REJECTED):
1. DIFFICULTY & SYLLABUS LOCK: ${difficultyGuidance} Compete directly with SOF IMO/NSO/IEO/IGKO papers—no easy textbook one-liners, and stay strictly inside Class ${c} NCERT/SOF syllabus concepts.
2. STRICT WORD COUNT IN "q": Every question text "q" MUST contain BETWEEN ${minWords} AND ${maxWords} WORDS (${c <= 5 ? "Class 1-5 rule: strictly 20 to 40 words" : `strictly ${minWords}-${maxWords} words`}). Count carefully—questions shorter than ${minWords} or longer than ${maxWords} words will be dropped. Use rich problem context without filler fluff.
3. QUESTION TYPE MIX: Output ${typeQuota.SCQ} "SCQ", ${typeQuota.SBQ} "SBQ" ("Statement I: ... Statement II: ..."), and ${typeQuota.ARQ} "ARQ" ("Assertion (A): ... Reason (R): ..."). Set "sub_type" accordingly.
${numericalInstruction}
5. SYMBOLS: Use clean Unicode ("×", "÷", "=", "≠", "≤", "≥", "±", "√", "∴", "∵", "∠", "△", "π", "°", "%", "₹"). NO LaTeX ($ or \\frac).
${visualInstruction}
7. OPTIONS & RANDOMIZED ANSWERS: Exactly 4 DISTINCT non-empty options in "o". Set "a" (integer 0, 1, 2, or 3) and vary "a" randomly across questions.
8. UNIQUENESS: Every question must test a distinct scenario/concept—never repeat a question template with swapped numbers.

RETURN ONLY A RAW JSON ARRAY (NO markdown fences):
[
  {
    "class": "class${c}",
    "subject": "${sub}",
    "topic": "${bufferedPlan[0].code}",
    "q": "Question text strictly between ${minWords} and ${maxWords} words...",
    "svg_data": "",
    "o": ["Option 1", "Option 2", "Option 3", "Option 4"],
    "a": 0,
    "hint": "Concise conceptual hint",
    "sol": "Clear step-by-step Olympiad explanation",
    "sub_type": "SCQ"
  }
]`;

      const rawArray = await callSpecificProvider({
        provider: preferredProvider === "auto" ? "auto" : generatorProvider,
        openAIKey,
        geminiKey,
        prompt
      });
      return acceptBankItems(rawArray, isAchiever, minWords, maxWords, collected);
    };

    // Split into chunks of <= 8 (buffered up to 11) — smaller chunks prevent JSON truncation with large SVGs
    const MAX_PER_CALL = 8;
    const basePlan = buildTopicPlan(selectedTopics, targetQty);
    const activeTopics = basePlan.filter(p => p.qty > 0);

    const chunkJobs = [];
    const remainingPlan = activeTopics.map(p => ({ ...p }));
    while (remainingPlan.some(p => p.qty > 0)) {
      const chunkPlan = [];
      let chunkSum = 0;
      for (const p of remainingPlan) {
        if (p.qty <= 0 || chunkSum >= MAX_PER_CALL) continue;
        const take = Math.min(p.qty, MAX_PER_CALL - chunkSum);
        chunkPlan.push({ code: p.code, name: p.name, qty: take });
        p.qty -= take;
        chunkSum += take;
      }
      if (chunkSum === 0) break;
      chunkJobs.push({ chunkPlan, chunkSum });
    }

    const overflowPool = [];
    for (let j = 0; j < chunkJobs.length; j += 2) {
      const pair = chunkJobs.slice(j, j + 2);
      const pairResults = await Promise.all(pair.map(job => runCall(job.chunkPlan, job.chunkSum, false, false)));
      pairResults.forEach((got, idx) => {
        const wanted = pair[idx].chunkSum;
        collected.push(...got.slice(0, wanted));
        if (got.length > wanted) {
          overflowPool.push(...got.slice(wanted));
        }
      });
    }

    while (collected.length < targetQty && overflowPool.length > 0) {
      collected.push(overflowPool.shift());
    }

    // Replenish count + enforce numerical quota in Maths & Science
    const desiredNumerical = Math.ceil(targetQty * numericalRatio);
    let attempts = 0;
    while ((collected.length < targetQty || collected.filter(q => q.isNumerical).length < desiredNumerical) && attempts < 2) {
      attempts++;
      const currentNumCount = collected.filter(q => q.isNumerical).length;
      const missingTotal = Math.max(0, targetQty - collected.length);
      const missingNumerical = Math.max(0, desiredNumerical - currentNumCount);
      const askQty = Math.min(MAX_PER_CALL, Math.max(missingTotal, missingNumerical));
      if (askQty <= 0) break;

      const topUpPlan = buildTopicPlan(selectedTopics, askQty).filter(p => p.qty > 0);
      const extra = await runCall(topUpPlan, askQty, missingNumerical > 0, false);

      // If we already hit targetQty and only needed numericals, replace non-numericals cleanly
      if (collected.length >= targetQty && missingNumerical > 0) {
        for (const cand of extra) {
          if (!cand.isNumerical) continue;
          const replaceIdx = collected.findIndex(x => !x.isNumerical);
          if (replaceIdx !== -1) collected[replaceIdx] = cand;
        }
      } else {
        collected.push(...extra);
      }
    }

    return collected.slice(0, targetQty);
  }

  const [regularItems, achieverItems] = await Promise.all([
    generateSectionBatch(regTarget, false),
    generateSectionBatch(achTarget, true)
  ]);
  let allItems = [...regularItems, ...achieverItems];

  if (allItems.length === 0) {
    throw new Error("Could not generate any valid questions meeting strict word-count, SVG, and uniqueness rules. Try again or adjust topic selection.");
  }

  // Rebalance answer indices A/B/C/D randomly and evenly
  allItems = rebalanceAnswerSequence(allItems);

  // Cross-model blind answer verification (Gemini <-> ChatGPT)
  if (crossVerify) {
    await crossVerifyQuestions({
      items: allItems,
      subject: sub,
      openAIKey,
      geminiKey,
      generatorProviderUsed: generatorProvider
    });
  } else {
    allItems.forEach(item => {
      item.verificationStatus = "unverified";
      item.verificationNote = "Cross-verification disabled by admin.";
      item.autoSelect = true;
    });
  }

  // Extract fingerprints for cross-wave dedup and strip `_fingerprint` before returning preview items
  const generatedFingerprints = allItems.map(q => q._fingerprint).filter(Boolean);
  const cleanPreviewItems = allItems.map(({ _fingerprint, ...rest }) => rest);

  const answerDistribution = { A: 0, B: 0, C: 0, D: 0 };
  cleanPreviewItems.forEach(q => {
    const l = ANSWER_LETTERS[q.a] || "A";
    answerDistribution[l]++;
  });

  return {
    success: true,
    classNum: c,
    subject: sub,
    generatorProvider,
    items: cleanPreviewItems,
    fingerprints: generatedFingerprints,
    stats: {
      total: cleanPreviewItems.length,
      regularCount: cleanPreviewItems.filter(q => !q.isAchiever).length,
      achieverCount: cleanPreviewItems.filter(q => q.isAchiever).length,
      numericalCount: cleanPreviewItems.filter(q => q.isNumerical).length,
      svgCount: cleanPreviewItems.filter(q => !!q.svg_data).length,
      verifiedCount: cleanPreviewItems.filter(q => q.verificationStatus === "verified").length,
      correctedCount: cleanPreviewItems.filter(q => q.verificationStatus === "corrected").length,
      needsReviewCount: cleanPreviewItems.filter(q => q.verificationStatus === "needs_review").length,
      answerDistribution
    }
  };
}

module.exports = {
  SUBJECT_SHORT,
  getTopicsForBank,
  isVisualTopic,
  sanitizeSvg,
  isPlausibleSvg,
  getEffectiveWordLimits,
  isNumericalQuestion,
  ensureSvgViewBox,
  rebalanceAnswerSequence,
  generateQuestionBankPreview
};

