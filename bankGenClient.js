/**
 * Admin Panel Controller: Automated Question Bank Generator + Coverage Matrix + Interactive Preview
 * Connects to server-side Cloud Functions (getQuestionBankCoverage, generateQuestionBankPreview,
 * publishQuestionBankBatch) so Gemini & OpenAI API keys remain safely server-side.
 */
(function () {
  let stagedItems = [];
  let activeFilter = "all";
  let coverageCache = {}; // key: classNum_subject -> topics array

  const ANSWER_LETTERS = ["A", "B", "C", "D"];

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function countWords(str) {
    return String(str || "").trim().split(/\s+/).filter(Boolean).length;
  }

  function sanitizeSvgForImg(svgRaw) {
    if (typeof svgRaw !== "string") return "";
    const clean = svgRaw
      .trim()
      .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, "")
      .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, "")
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
    if (!/<svg[\s>]/i.test(clean) || !/<\/svg>/i.test(clean)) return "";
    return clean;
  }

  function appendBankLog(msg, level = "info") {
    const el = document.getElementById("gbLogConsole");
    if (!el) return;
    const color =
      level === "error" ? "#ef4444" :
      level === "success" ? "#10b981" :
      level === "warn" ? "#f59e0b" : "#38bdf8";
    const row = document.createElement("div");
    row.style.cssText = `margin-bottom:4px; color:${color};`;
    row.innerHTML = `<span style="color:#64748b;">[${new Date().toLocaleTimeString()}]</span> ${escapeHtml(msg)}`;
    el.appendChild(row);
    el.scrollTop = el.scrollHeight;
  }

  function setBankProgress(pct, label) {
    const bar = document.getElementById("gbProgressBar");
    const lbl = document.getElementById("gbProgressLabel");
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    if (lbl && label) lbl.innerText = label;
  }

  function getSelectedClasses() {
    return Array.from(document.querySelectorAll(".gb-class-chk:checked"))
      .map(el => parseInt(el.value, 10))
      .filter(n => !isNaN(n));
  }

  function getSelectedSubjects() {
    return Array.from(document.querySelectorAll(".gb-sub-chk:checked"))
      .map(el => el.value)
      .filter(Boolean);
  }

  function getSelectedTopics() {
    return Array.from(document.querySelectorAll(".gb-topic-chk:checked"))
      .map(el => el.value)
      .filter(Boolean);
  }

  function getCallable(name, timeoutMs = 540000) {
    if (!window.firebaseFunctions || !window.firebaseHttpsCallable) {
      throw new Error("Firebase Functions SDK is not initialized yet.");
    }
    return window.firebaseHttpsCallable(window.firebaseFunctions, name, { timeout: timeoutMs });
  }

  function getTopicsForClassSub(classNum, subject) {
    const sof = window.sofTopics || {};
    const clsObj = sof[`class${classNum}`];
    if (clsObj && Array.isArray(clsObj[subject])) return clsObj[subject];
    return [];
  }

  window.gbSyncWordDefaults = function () {
    const classes = getSelectedClasses();
    const mode = (document.getElementById("gbMode")?.value || "balanced");
    const minIn = document.getElementById("gbMinWords");
    const maxIn = document.getElementById("gbMaxWords");
    const note = document.getElementById("gbWordRuleNote");
    if (!minIn || !maxIn) return;

    const hasJunior = classes.some(c => c <= 5);
    const allJunior = classes.length > 0 && classes.every(c => c <= 5);

    if (allJunior) {
      minIn.placeholder = "20 (Class 1-5 default)";
      maxIn.placeholder = "40 (Class 1-5 default)";
      if (note) note.innerText = "Active Rule: Class 1–5 strictly enforced at 20–40 words (leave blank for automatic per-class band).";
    } else if (hasJunior) {
      minIn.placeholder = "Auto (1-5: 20, 6+: 25-40)";
      maxIn.placeholder = "Auto (1-5: 40, 6+: 45-70)";
      if (note) note.innerText = "Active Rule: Mixed selection — Class 1–5 uses 20–40 words; Class 6–10 uses SOF grade bands unless overridden above.";
    } else {
      minIn.placeholder = mode === "achiever" ? "Auto (35-40)" : "Auto (25-30)";
      maxIn.placeholder = mode === "achiever" ? "Auto (65-70)" : "Auto (45-50)";
      if (note) note.innerText = "Active Rule: Class 6–8 (25–45 Reg / 35–65 Ach) · Class 9–10 (30–50 Reg / 40–70 Ach).";
    }
  };

  window.gbSelectClassPreset = function (preset) {
    document.querySelectorAll(".gb-class-chk").forEach(chk => {
      const c = parseInt(chk.value, 10);
      if (preset === "all") chk.checked = true;
      else if (preset === "none") chk.checked = false;
      else if (preset === "1-5") chk.checked = c <= 5;
      else if (preset === "6-10") chk.checked = c >= 6;
    });
    window.gbRenderTopicPicker();
    window.gbSyncWordDefaults();
  };

  window.gbSelectAllSubjects = function (select) {
    document.querySelectorAll(".gb-sub-chk").forEach(chk => { chk.checked = !!select; });
    window.gbRenderTopicPicker();
  };

  window.gbRenderTopicPicker = function () {
    const classes = getSelectedClasses();
    const subjects = getSelectedSubjects();
    const wrap = document.getElementById("gbTopicPickerWrap");
    const grid = document.getElementById("gbTopicGrid");
    const title = document.getElementById("gbTopicPickerTitle");
    if (!wrap || !grid) return;

    // Show exact topic checkboxes whenever 1 class and 1 subject are chosen
    if (classes.length === 1 && subjects.length === 1) {
      const c = classes[0];
      const s = subjects[0];
      const topics = getTopicsForClassSub(c, s);
      const covRows = coverageCache[`${c}_${s}`] || [];
      const covByCode = new Map(covRows.map(r => [r.code, r]));

      wrap.style.display = "block";
      if (title) title.innerText = `📚 Chapters for Class ${c} — ${s.toUpperCase()} (${topics.length} topics; leave unchecked to cover all)`;

      grid.innerHTML = topics.map(t => {
        const cov = covByCode.get(t.code);
        let badge = "";
        let borderCol = "#cbd5e1";
        let bgCol = "#ffffff";
        if (cov) {
          const low = cov.total < 15;
          borderCol = low ? "#f59e0b" : "#10b981";
          bgCol = low ? "#fffbeb" : "#f0fdf4";
          badge = `<span style="margin-left:auto; font-size:11px; font-weight:700; color:${low ? "#b45309" : "#047857"};">${cov.regular}R / ${cov.achiever}A</span>`;
        }
        return `
          <label style="display:flex; align-items:center; gap:6px; padding:7px 10px; border:1px solid ${borderCol}; background:${bgCol}; border-radius:8px; font-size:12px; cursor:pointer;">
            <input type="checkbox" class="gb-topic-chk" value="${escapeHtml(t.code)}">
            <span><strong>${escapeHtml(t.code)}</strong> ${escapeHtml(t.name)}</span>
            ${badge}
          </label>`;
      }).join("");
    } else {
      wrap.style.display = "block";
      if (title) {
        title.innerText = `📚 Multi-Selection Mode (${classes.length} class(es) × ${subjects.length} subject(s) — covers all chapters proportionally per batch)`;
      }
      grid.innerHTML = `<div style="grid-column:1/-1; font-size:12px; color:#64748b; padding:6px 0;">Tip: Select a single Class + single Subject above to pick individual chapters or inspect per-chapter DB gaps.</div>`;
    }
  };

  window.gbSelectLowCoverageTopics = function () {
    const classes = getSelectedClasses();
    const subjects = getSelectedSubjects();
    if (classes.length !== 1 || subjects.length !== 1) {
      alert("Select 1 Class and 1 Subject first, then click Check DB Coverage.");
      return;
    }
    const covRows = coverageCache[`${classes[0]}_${subjects[0]}`];
    if (!covRows) {
      alert("Click 'Check DB Coverage' first to load existing counts.");
      return;
    }
    const lowSet = new Set(covRows.filter(r => r.total < 15).map(r => r.code));
    document.querySelectorAll(".gb-topic-chk").forEach(chk => {
      chk.checked = lowSet.has(chk.value);
    });
    appendBankLog(`Selected ${lowSet.size} low-coverage chapter(s) (< 15 questions) for Class ${classes[0]} ${subjects[0]}.`, "info");
  };

  window.gbToggleAllTopics = function (select) {
    document.querySelectorAll(".gb-topic-chk").forEach(chk => { chk.checked = !!select; });
  };

  window.gbCheckCoverage = async function () {
    const classes = getSelectedClasses();
    const subjects = getSelectedSubjects();
    if (classes.length !== 1 || subjects.length !== 1) {
      alert("Please select exactly 1 Class and 1 Subject to load chapter-wise Firebase counts.");
      return;
    }
    const c = classes[0];
    const s = subjects[0];
    const btn = document.getElementById("gbCoverageBtn");
    if (btn) { btn.disabled = true; btn.innerText = "⏳ Checking..."; }
    appendBankLog(`Checking Firebase question counts for Class ${c} ${s}...`, "info");

    try {
      const fn = getCallable("getQuestionBankCoverage");
      const res = await fn({ classNum: c, subject: s });
      const rows = res.data?.topics || [];
      coverageCache[`${c}_${s}`] = rows;
      window.gbRenderTopicPicker();
      const totalAll = rows.reduce((acc, r) => acc + r.total, 0);
      const lowCount = rows.filter(r => r.total < 15).length;
      appendBankLog(`Coverage loaded: ${totalAll} questions across ${rows.length} topics (${lowCount} topics have < 15 questions).`, "success");
    } catch (err) {
      console.error(err);
      appendBankLog(`Coverage check failed: ${err.message}`, "error");
      alert("Coverage check failed: " + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.innerText = "📊 Check DB Coverage"; }
    }
  };

  window.gbStartBatchPreview = async function () {
    const classes = getSelectedClasses();
    const subjects = getSelectedSubjects();
    if (!classes.length || !subjects.length) {
      alert("Please select at least 1 Class and 1 Subject.");
      return;
    }

    const topicCodes = (classes.length === 1 && subjects.length === 1) ? getSelectedTopics() : [];
    const count = parseInt(document.getElementById("gbCount")?.value || "15", 10);
    const mode = document.getElementById("gbMode")?.value || "balanced";
    const preferredProvider = document.getElementById("gbProvider")?.value || "auto";
    const crossVerify = document.getElementById("gbCrossVerify")?.checked !== false;
    const minVal = document.getElementById("gbMinWords")?.value?.trim();
    const maxVal = document.getElementById("gbMaxWords")?.value?.trim();
    const customMinWords = minVal ? parseInt(minVal, 10) : null;
    const customMaxWords = maxVal ? parseInt(maxVal, 10) : null;

    const WAVE_SIZE = 12;
    const waves = [];
    for (const c of classes) {
      for (const s of subjects) {
        let remaining = count;
        let waveIdx = 1;
        const totalWavesForTask = Math.ceil(count / WAVE_SIZE);
        while (remaining > 0) {
          const waveQty = Math.min(WAVE_SIZE, remaining);
          waves.push({
            classNum: c,
            subject: s,
            topicCodes,
            waveQty,
            waveIdx,
            totalWavesForTask
          });
          remaining -= waveQty;
          waveIdx++;
        }
      }
    }

    const totalRequested = classes.length * subjects.length * count;
    if (totalRequested > 200 && !confirm(`You are generating ${totalRequested} questions across ${classes.length} class(es) × ${subjects.length} subject(s) (${waves.length} waves of ≤${WAVE_SIZE}). Continue?`)) {
      return;
    }

    const genBtn = document.getElementById("gbGenerateBtn");
    if (genBtn) { genBtn.disabled = true; genBtn.innerText = "⏳ Generating & Cross-Verifying..."; }

    stagedItems = [];
    renderPreview();
    setBankProgress(2, `Starting ${waves.length} wave(s) for ${totalRequested} question(s)...`);
    appendBankLog(`Starting generation (${totalRequested} Qs in ${waves.length} wave(s) of ≤${WAVE_SIZE} | Mode: ${mode} | Cross-Verify: ${crossVerify ? "Gemini ↔ ChatGPT" : "Off"})`, "info");

    const seenWaveFingerprints = new Map(); // classNum_subject -> string[]
    const seenWaveStems = new Map(); // classNum_subject -> string[]

    try {
      const fn = getCallable("generateQuestionBankPreview", 540000);
      for (let i = 0; i < waves.length; i++) {
        const w = waves[i];
        const csKey = `${w.classNum}_${w.subject}`;
        const waveTag = w.totalWavesForTask > 1 ? ` [Wave ${w.waveIdx}/${w.totalWavesForTask}]` : "";
        setBankProgress(Math.round((i / waves.length) * 100), `Generating Class ${w.classNum} ${w.subject}${waveTag} (${stagedItems.length}/${totalRequested} ready)...`);
        appendBankLog(`⏳ Class ${w.classNum} ${w.subject}${waveTag}: Generating ${w.waveQty} Qs, validating & cross-verifying...`, "info");

        const res = await fn({
          classNum: w.classNum,
          subject: w.subject,
          topicCodes: w.topicCodes,
          count: w.waveQty,
          mode,
          customMinWords,
          customMaxWords,
          preferredProvider,
          crossVerify,
          excludeFingerprints: seenWaveFingerprints.get(csKey) || [],
          excludeStems: (seenWaveStems.get(csKey) || []).slice(-30)
        });

        const payload = res.data || {};
        const newItems = Array.isArray(payload.items) ? payload.items : [];
        const newFps = Array.isArray(payload.fingerprints) ? payload.fingerprints : [];

        const prevFps = seenWaveFingerprints.get(csKey) || [];
        seenWaveFingerprints.set(csKey, [...prevFps, ...newFps]);

        const prevStems = seenWaveStems.get(csKey) || [];
        seenWaveStems.set(csKey, [...prevStems, ...newItems.map(x => String(x.q || "").slice(0, 90))]);

        newItems.forEach(item => {
          item._selected = item.autoSelect !== false;
          stagedItems.push(item);
        });

        const st = payload.stats || {};
        appendBankLog(
          `✅ Class ${w.classNum} ${w.subject}${waveTag}: +${newItems.length} Qs (Verified: ${st.verifiedCount || 0}, Corrected: ${st.correctedCount || 0}, Review: ${st.needsReviewCount || 0}, Numerical: ${st.numericalCount || 0}, SVG: ${st.svgCount || 0})`,
          st.needsReviewCount > 0 ? "warn" : "success"
        );
        renderPreview();
      }
      setBankProgress(100, `Preview ready: ${stagedItems.length} question(s). Inspect and click Approve & Upload.`);
    } catch (err) {
      console.error(err);
      appendBankLog(`❌ Error: ${err.message}`, "error");
      setBankProgress(0, `Stopped: ${err.message}`);
      alert("Generation failed: " + err.message);
    } finally {
      if (genBtn) { genBtn.disabled = false; genBtn.innerText = "✨ Generate & Preview Questions"; }
    }
  };

  window.gbSetPreviewFilter = function (filter) {
    activeFilter = filter;
    renderPreview();
  };

  window.gbToggleSelectBatch = function (mode) {
    stagedItems.forEach(item => {
      if (mode === "all") item._selected = true;
      else if (mode === "none") item._selected = false;
      else if (mode === "verified") item._selected = item.verificationStatus !== "needs_review";
    });
    renderPreview();
  };

  window.gbUpdateItemField = function (idx, field, value) {
    const item = stagedItems[idx];
    if (!item) return;
    if (field === "q") {
      item.q = value;
      item.wordCount = countWords(value);
      const badge = document.getElementById(`gbWc_${idx}`);
      if (badge) {
        const clsNum = parseInt(String(item.class).replace("class", ""), 10);
        const ok = clsNum <= 5 ? (item.wordCount >= 20 && item.wordCount <= 40) : item.wordCount >= 20;
        badge.innerText = `${item.wordCount} words ${ok ? "✓" : "⚠"}`;
        badge.style.background = ok ? "#ecfdf5" : "#fef2f2";
        badge.style.color = ok ? "#047857" : "#b91c1c";
      }
      return;
    }
    if (field === "a") {
      item.a = parseInt(value, 10);
      updateSummaryBar();
      return;
    }
    if (field.startsWith("opt_")) {
      const optIdx = parseInt(field.split("_")[1], 10);
      if (Array.isArray(item.o) && !isNaN(optIdx)) item.o[optIdx] = value;
      return;
    }
    if (field === "selected") {
      item._selected = !!value;
      updateSummaryBar();
      return;
    }
    if (field === "isAchiever") {
      item.isAchiever = !!value;
      return;
    }
    if (field === "svg_data") {
      item.svg_data = value;
      const imgWrap = document.getElementById(`gbSvgPreview_${idx}`);
      if (imgWrap) {
        const cleanSvg = sanitizeSvgForImg(value);
        if (cleanSvg) {
          const url = "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(cleanSvg)));
          imgWrap.innerHTML = `<img src="${url}" alt="SVG Preview" style="max-width:100%; max-height:180px; display:block; margin:0 auto;">`;
          imgWrap.style.display = "block";
        } else {
          imgWrap.innerHTML = "";
          imgWrap.style.display = "none";
        }
      }
      return;
    }
    item[field] = value;
  };

  window.gbRemoveItem = function (idx) {
    stagedItems.splice(idx, 1);
    renderPreview();
  };

  function updateSummaryBar() {
    const bar = document.getElementById("gbPreviewSummary");
    const pubBtn = document.getElementById("gbPublishBtn");
    const selectedCount = stagedItems.filter(i => i._selected).length;
    if (!bar) return;

    if (!stagedItems.length) {
      bar.style.display = "none";
      if (pubBtn) pubBtn.style.display = "none";
      return;
    }

    const verified = stagedItems.filter(i => i.verificationStatus === "verified").length;
    const corrected = stagedItems.filter(i => i.verificationStatus === "corrected").length;
    const review = stagedItems.filter(i => i.verificationStatus === "needs_review").length;
    const svgCount = stagedItems.filter(i => !!sanitizeSvgForImg(i.svg_data)).length;
    const numCount = stagedItems.filter(i => i.isNumerical).length;
    const dist = { A: 0, B: 0, C: 0, D: 0 };
    stagedItems.forEach(i => { dist[ANSWER_LETTERS[i.a] || "A"]++; });

    bar.style.display = "flex";
    bar.innerHTML = `
      <span><strong>Total:</strong> ${stagedItems.length}</span>
      <span><strong>Selected:</strong> ${selectedCount}</span>
      <span style="color:#047857;">✅ Verified: ${verified}</span>
      <span style="color:#2563eb;">🔧 Corrected: ${corrected}</span>
      <span style="color:#b45309;">⚠️ Needs Review: ${review}</span>
      <span>🖼️ SVG: ${svgCount}</span>
      <span>🔢 Numerical: ${numCount}</span>
      <span>🎲 Key Spread: A:${dist.A} · B:${dist.B} · C:${dist.C} · D:${dist.D}</span>
    `;

    if (pubBtn) {
      pubBtn.style.display = selectedCount > 0 ? "block" : "none";
      pubBtn.innerText = `🚀 Approve & Upload ${selectedCount} Question(s) to Firebase`;
    }
  }

  function renderPreview() {
    const listEl = document.getElementById("gbPreviewList");
    const toolsEl = document.getElementById("gbPreviewToolbar");
    if (!listEl) return;

    updateSummaryBar();
    if (!stagedItems.length) {
      if (toolsEl) toolsEl.style.display = "none";
      listEl.innerHTML = `<p style="color:var(--muted); text-align:center; padding:20px; font-size:13px;">No preview batch generated yet.</p>`;
      return;
    }

    if (toolsEl) toolsEl.style.display = "flex";

    const filtered = stagedItems
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => {
        if (activeFilter === "verified") return item.verificationStatus === "verified" || item.verificationStatus === "corrected";
        if (activeFilter === "review") return item.verificationStatus === "needs_review";
        if (activeFilter === "svg") return !!sanitizeSvgForImg(item.svg_data);
        if (activeFilter === "numerical") return !!item.isNumerical;
        return true;
      });

    listEl.innerHTML = filtered.map(({ item, idx }) => {
      const clsNum = parseInt(String(item.class).replace("class", ""), 10);
      const wc = countWords(item.q);
      const wcOk = clsNum <= 5 ? (wc >= 20 && wc <= 40) : wc >= 20;

      const statusMeta =
        item.verificationStatus === "verified"
          ? { label: "✅ Cross-Verified", bg: "#ecfdf5", fg: "#047857", border: "#a7f3d0" }
          : item.verificationStatus === "corrected"
            ? { label: "🔧 Corrected by Verifier", bg: "#eff6ff", fg: "#1d4ed8", border: "#bfdbfe" }
            : item.verificationStatus === "needs_review"
              ? { label: "⚠️ Needs Review", bg: "#fffbeb", fg: "#b45309", border: "#fde68a" }
              : { label: "ℹ️ Unverified", bg: "#f8fafc", fg: "#475569", border: "#cbd5e1" };

      const cleanSvg = sanitizeSvgForImg(item.svg_data);
      const svgImgUrl = cleanSvg ? "data:image/svg+xml;base64," + btoa(unescape(encodeURIComponent(cleanSvg))) : "";
      const topicOptions = getTopicsForClassSub(clsNum, item.subject)
        .map(t => `<option value="${escapeHtml(t.code)}" ${t.code === item.topic ? "selected" : ""}>${escapeHtml(t.code)} - ${escapeHtml(t.name)}</option>`)
        .join("");

      return `
        <div style="border:1.5px solid ${statusMeta.border}; border-radius:12px; padding:14px; margin-bottom:14px; background:#ffffff;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;">
            <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-weight:700; font-size:13px; margin:0;">
              <input type="checkbox" ${item._selected ? "checked" : ""} onchange="window.gbUpdateItemField(${idx}, 'selected', this.checked)">
              <span>#${idx + 1} · Class ${clsNum} · ${escapeHtml(item.subject.toUpperCase())}</span>
            </label>
            <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
              <span style="padding:3px 8px; border-radius:6px; font-size:11px; font-weight:700; background:${statusMeta.bg}; color:${statusMeta.fg};">${statusMeta.label}</span>
              <span id="gbWc_${idx}" style="padding:3px 8px; border-radius:6px; font-size:11px; font-weight:700; background:${wcOk ? "#ecfdf5" : "#fef2f2"}; color:${wcOk ? "#047857" : "#b91c1c"};">${wc} words ${wcOk ? "✓" : "⚠"}</span>
              <span style="padding:3px 8px; border-radius:6px; font-size:11px; font-weight:700; background:#f1f5f9; color:#334155;">${escapeHtml(item.sub_type || "SCQ")}</span>
              ${item.isNumerical ? `<span style="padding:3px 8px; border-radius:6px; font-size:11px; font-weight:700; background:#eef2ff; color:#4338ca;">🔢 Numerical</span>` : ""}
              <label style="display:flex; align-items:center; gap:4px; font-size:11px; font-weight:700; cursor:pointer; margin:0; background:#fff7ed; color:#c2410c; padding:3px 8px; border-radius:6px;">
                <input type="checkbox" ${item.isAchiever ? "checked" : ""} onchange="window.gbUpdateItemField(${idx}, 'isAchiever', this.checked)"> Achiever (2M)
              </label>
              <button type="button" onclick="window.gbRemoveItem(${idx})" style="background:#fee2e2; color:#b91c1c; border:none; border-radius:6px; padding:4px 8px; font-size:11px; font-weight:700; cursor:pointer;">✕</button>
            </div>
          </div>

          <div style="font-size:11px; color:${statusMeta.fg}; background:${statusMeta.bg}; padding:6px 10px; border-radius:6px; margin-bottom:10px;">
            ${escapeHtml(item.verificationNote || "")}
          </div>

          <div style="display:grid; grid-template-columns: 1fr; gap:8px;">
            <div>
              <label style="font-size:11px; font-weight:700; color:#475569;">Topic Binding</label>
              <select onchange="window.gbUpdateItemField(${idx}, 'topic', this.value)" style="margin:2px 0 6px; padding:6px 10px; font-size:12px;">
                ${topicOptions || `<option value="${escapeHtml(item.topic)}">${escapeHtml(item.topic)}</option>`}
              </select>
            </div>

            <div>
              <label style="font-size:11px; font-weight:700; color:#475569;">Question Text</label>
              <textarea rows="3" oninput="window.gbUpdateItemField(${idx}, 'q', this.value)" style="margin:2px 0; font-size:13px; padding:8px;">${escapeHtml(item.q)}</textarea>
            </div>

            <div id="gbSvgPreview_${idx}" style="display:${svgImgUrl ? "block" : "none"}; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px; text-align:center;">
              ${svgImgUrl ? `<img src="${svgImgUrl}" alt="Diagram Preview" style="max-width:100%; max-height:180px; display:block; margin:0 auto;">` : ""}
            </div>

            <details style="font-size:11px; color:#475569;">
              <summary style="cursor:pointer; font-weight:700;">SVG Markup (${cleanSvg ? "Attached" : "Empty — paste SVG if needed"})</summary>
              <textarea rows="3" oninput="window.gbUpdateItemField(${idx}, 'svg_data', this.value)" style="font-family:monospace; font-size:11px; margin-top:4px; padding:6px;">${escapeHtml(item.svg_data || "")}</textarea>
            </details>

            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:8px;">
              ${(item.o || []).map((opt, oIdx) => `
                <div style="display:flex; align-items:center; gap:6px; background:${item.a === oIdx ? "#ecfdf5" : "#f8fafc"}; border:1px solid ${item.a === oIdx ? "#10b981" : "#e2e8f0"}; padding:6px 8px; border-radius:8px;">
                  <input type="radio" name="gbAns_${idx}" ${item.a === oIdx ? "checked" : ""} onchange="window.gbUpdateItemField(${idx}, 'a', ${oIdx})" title="Mark ${ANSWER_LETTERS[oIdx]} as correct">
                  <strong style="font-size:12px;">${ANSWER_LETTERS[oIdx]})</strong>
                  <input type="text" value="${escapeHtml(opt)}" oninput="window.gbUpdateItemField(${idx}, 'opt_${oIdx}', this.value)" style="margin:0; padding:4px 8px; font-size:12px; flex:1;">
                </div>
              `).join("")}
            </div>

            <div style="display:grid; grid-template-columns: 1fr 2fr; gap:8px;">
              <div>
                <label style="font-size:11px; font-weight:700; color:#475569;">Hint</label>
                <input type="text" value="${escapeHtml(item.hint || "")}" oninput="window.gbUpdateItemField(${idx}, 'hint', this.value)" style="margin:2px 0; padding:6px 8px; font-size:12px;">
              </div>
              <div>
                <label style="font-size:11px; font-weight:700; color:#475569;">Solution</label>
                <input type="text" value="${escapeHtml(item.sol || "")}" oninput="window.gbUpdateItemField(${idx}, 'sol', this.value)" style="margin:2px 0; padding:6px 8px; font-size:12px;">
              </div>
            </div>
          </div>
        </div>
      `;
    }).join("");
  }

  window.gbPublishSelected = async function () {
    const selected = stagedItems.filter(i => i._selected);
    if (!selected.length) {
      alert("Select at least 1 question to upload.");
      return;
    }

    // Client-side pre-flight warning for Class 1-5 word count
    const badWordItems = selected.filter(i => {
      const c = parseInt(String(i.class).replace("class", ""), 10);
      const wc = countWords(i.q);
      return c <= 5 && (wc < 20 || wc > 40);
    });
    if (badWordItems.length > 0) {
      alert(`⚠️ ${badWordItems.length} Class 1–5 question(s) are outside the strict 20–40 word requirement. Please edit or uncheck them before uploading.`);
      return;
    }

    const pubBtn = document.getElementById("gbPublishBtn");
    if (pubBtn) { pubBtn.disabled = true; pubBtn.innerText = "⏳ Publishing to Firebase..."; }

    try {
      const fn = getCallable("publishQuestionBankBatch", 540000);
      const cleanPayload = selected.map(({ _selected, ...rest }) => ({ ...rest }));
      const PUBLISH_CHUNK = 75;
      let totalPublished = 0;
      for (let i = 0; i < cleanPayload.length; i += PUBLISH_CHUNK) {
        const chunk = cleanPayload.slice(i, i + PUBLISH_CHUNK);
        if (pubBtn) pubBtn.innerText = `⏳ Publishing (${totalPublished}/${cleanPayload.length})...`;
        const res = await fn({ items: chunk });
        totalPublished += res.data?.publishedCount || chunk.length;
      }
      appendBankLog(`🎉 Published ${totalPublished} question(s) to Firebase 'questions' with dedup fingerprints!`, "success");
      alert(`✅ Successfully uploaded ${totalPublished} verified questions to Firebase!`);

      // Keep only unselected items in staging
      stagedItems = stagedItems.filter(i => !i._selected);
      renderPreview();
      coverageCache = {};
      window.gbRenderTopicPicker();
    } catch (err) {
      console.error(err);
      appendBankLog(`❌ Publish error: ${err.message}`, "error");
      alert("Publish failed: " + err.message);
    } finally {
      if (pubBtn) { pubBtn.disabled = false; }
      updateSummaryBar();
    }
  };

  window.initQuestionBankGeneratorPanel = function () {
    window.gbRenderTopicPicker();
    window.gbSyncWordDefaults();
  };
})();

