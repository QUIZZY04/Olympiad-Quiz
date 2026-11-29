/**
 * Deterministic (non-AI) SVG renderers for the common Olympiad diagram
 * archetypes: clock faces, rectangles/squares, garden-pathway (nested
 * rectangle) word problems, triangles, and bar graphs.
 * =====================================================================
 * Why this exists: asking an LLM to hand-draw precise pixel coordinates
 * from text instructions (exact clock-numeral positions, rectangle
 * bounds, dimension-label placement) is fundamentally unreliable - it's
 * asking a language model to do freehand coordinate geometry correctly,
 * every time, across a whole batch, while ALSO juggling word-count,
 * question-type-mix, and numerical-quota instructions in the same prompt.
 * Several rounds of prompt-tuning (see git history: "Improve SVG",
 * "Inject SVG template examples", "strict SVG bounds + pathway/clock
 * templates") still left diagrams imperfect, because the failure mode
 * isn't a missing instruction - it's that this category of task doesn't
 * suit free-text generation at all.
 *
 * Instead, the generation prompt asks the model for a small STRUCTURED
 * params object (e.g. {"type":"clock","hour":3,"minute":45}) - just the
 * semantic numbers the question is actually about - and this module
 * renders the real SVG deterministically from those numbers. A clock's
 * hour hand is placed by actual trigonometry from the given time, not by
 * an LLM echoing back coordinates it was told in a prompt; a rectangle's
 * corners are computed from the given width/height, not guessed.
 *
 * Every renderer returns either a valid self-contained
 * <svg viewBox="0 0 360 220">...</svg> string, or null if the params are
 * missing/invalid (e.g. a triangle that fails the triangle inequality) -
 * callers should fall back to the existing freehand svg_data path when a
 * renderer returns null, never ship a null/empty SVG as if it were valid.
 */

const VB_W = 360;
const VB_H = 220;
const TEXT_COLOR = "#0f172a";
const FONT = `font-family="system-ui, sans-serif" font-size="13"`;

function svgWrap(innerContent) {
  return `<svg viewBox="0 0 ${VB_W} ${VB_H}" xmlns="http://www.w3.org/2000/svg">${innerContent}</svg>`;
}

/**
 * Every renderer's numeric fields are validated by num() below and can
 * never contain markup, but free-text fields the model controls (unit,
 * innerLabel, outerLabel, title, category names) are interpolated
 * directly into SVG text content - an unescaped &/</> there is a fatal
 * XML parse error for the data:image/svg+xml <img> path (same failure
 * class as a duplicate attribute), so every such field is escaped here
 * before use.
 */
function escapeXml(v) {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Clock face - hour/minute hands placed by real trigonometry from the
 * given time, never from LLM-guessed coordinates. 12 numerals at their
 * true positions around the dial (computed, not hardcoded per-number).
 */
function renderClock({ hour, minute }) {
  const h = num(hour);
  const m = num(minute);
  if (h == null || m == null || h < 0 || h > 12 || m < 0 || m > 59) return null;

  const cx = 180, cy = 110, r = 85;
  const numerals = [];
  for (let i = 1; i <= 12; i++) {
    const angle = (i * 30 - 90) * (Math.PI / 180); // 12 at top, clockwise
    const nx = cx + Math.cos(angle) * (r - 18);
    const ny = cy + Math.sin(angle) * (r - 18) + 5; // +5 to vertically center the glyph
    numerals.push(`<text x="${nx.toFixed(1)}" y="${ny.toFixed(1)}" text-anchor="middle" ${FONT} fill="${TEXT_COLOR}" font-weight="700">${i}</text>`);
  }

  const hour12 = h % 12;
  const minuteAngleDeg = m * 6 - 90;
  const hourAngleDeg = (hour12 * 30 + m * 0.5) - 90; // hour hand creeps with the minutes

  const minuteRad = minuteAngleDeg * (Math.PI / 180);
  const hourRad = hourAngleDeg * (Math.PI / 180);
  const minuteLen = r - 15; // minute hand reaches further
  const hourLen = r - 38;   // hour hand is shorter

  const mx = cx + Math.cos(minuteRad) * minuteLen;
  const my = cy + Math.sin(minuteRad) * minuteLen;
  const hx = cx + Math.cos(hourRad) * hourLen;
  const hy = cy + Math.sin(hourRad) * hourLen;

  const timeLabel = `${hour12 === 0 ? 12 : hour12}:${String(m).padStart(2, "0")}`;

  return svgWrap(`
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="#f8fafc" stroke="#334155" stroke-width="3"/>
    ${Array.from({ length: 60 }, (_, i) => {
      const a = (i * 6 - 90) * (Math.PI / 180);
      const isHour = i % 5 === 0;
      const r1 = isHour ? r - 10 : r - 6;
      const x1 = (cx + Math.cos(a) * r1).toFixed(1);
      const y1 = (cy + Math.sin(a) * r1).toFixed(1);
      const x2 = (cx + Math.cos(a) * r).toFixed(1);
      const y2 = (cy + Math.sin(a) * r).toFixed(1);
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#64748b" stroke-width="${isHour ? 2 : 1}"/>`;
    }).join("")}
    ${numerals.join("")}
    <line x1="${cx}" y1="${cy}" x2="${hx.toFixed(1)}" y2="${hy.toFixed(1)}" stroke="#0f172a" stroke-width="5" stroke-linecap="round"/>
    <line x1="${cx}" y1="${cy}" x2="${mx.toFixed(1)}" y2="${my.toFixed(1)}" stroke="#1d4ed8" stroke-width="3" stroke-linecap="round"/>
    <circle cx="${cx}" cy="${cy}" r="5" fill="#0f172a"/>
    <text x="${cx}" y="${VB_H - 8}" text-anchor="middle" ${FONT} fill="${TEXT_COLOR}" font-weight="700">${timeLabel}</text>
  `);
}

/**
 * Rectangle or square with labeled vertices and dimension callouts -
 * scaled from the real width/height ratio (clamped to a safe aspect
 * range) so the drawn shape always matches the numbers in the question.
 */
function renderRectangle({ width, height, unit = "", shape = "rectangle", showDiagonal = false }) {
  const w = num(width);
  const h = num(height);
  if (w == null || h == null || w <= 0 || h <= 0) return null;

  const isSquare = shape === "square" || Math.abs(w - h) < 1e-9;
  const effH = isSquare ? w : h;

  // Scale into a safe drawing box, clamping aspect ratio so extreme
  // width:height inputs (e.g. 50:1) still render as a legible shape.
  const maxBoxW = 260, maxBoxH = 140;
  const rawAspect = w / effH;
  const aspect = Math.min(Math.max(rawAspect, 0.35), 2.8);
  let boxW = maxBoxW, boxH = maxBoxW / aspect;
  if (boxH > maxBoxH) { boxH = maxBoxH; boxW = maxBoxH * aspect; }

  const x0 = (VB_W - boxW) / 2;
  const y0 = (VB_H - boxH) / 2 + 5;
  const x1 = x0 + boxW;
  const y1 = y0 + boxH;

  const safeUnit = escapeXml(unit);
  const wLabel = `${w}${safeUnit ? " " + safeUnit : ""}`;
  const hLabel = `${effH}${safeUnit ? " " + safeUnit : ""}`;

  return svgWrap(`
    <rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" fill="#dbeafe" stroke="#1d4ed8" stroke-width="2.5"/>
    ${showDiagonal ? `<line x1="${x0.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y0.toFixed(1)}" stroke="#ea580c" stroke-width="2" stroke-dasharray="6 3"/>` : ""}
    <rect x="${x0.toFixed(1)}" y="${y0.toFixed(1)}" width="12" height="12" fill="none" stroke="#0f172a" stroke-width="1.5"/>
    <text x="${(x0 - 14).toFixed(1)}" y="${(y0 - 6).toFixed(1)}" ${FONT} fill="${TEXT_COLOR}" font-weight="700">A</text>
    <text x="${(x1 + 4).toFixed(1)}" y="${(y0 - 6).toFixed(1)}" ${FONT} fill="${TEXT_COLOR}" font-weight="700">B</text>
    <text x="${(x1 + 4).toFixed(1)}" y="${(y1 + 16).toFixed(1)}" ${FONT} fill="${TEXT_COLOR}" font-weight="700">C</text>
    <text x="${(x0 - 14).toFixed(1)}" y="${(y1 + 16).toFixed(1)}" ${FONT} fill="${TEXT_COLOR}" font-weight="700">D</text>
    <text x="${((x0 + x1) / 2).toFixed(1)}" y="${(y0 - 14).toFixed(1)}" text-anchor="middle" ${FONT} fill="#b91c1c" font-weight="700">${wLabel}</text>
    <text x="${(x1 + 22).toFixed(1)}" y="${((y0 + y1) / 2).toFixed(1)}" text-anchor="middle" ${FONT} fill="#b91c1c" font-weight="700" transform="rotate(90 ${(x1 + 22).toFixed(1)} ${((y0 + y1) / 2).toFixed(1)})">${hLabel}</text>
  `);
}

/**
 * Nested-rectangle "garden + pathway" word-problem diagram - outer
 * rectangle (garden + path) and inner rectangle (garden only) are drawn
 * in true proportion to the given numbers, with the path gap labeled.
 */
function renderPathway({ innerLength, innerWidth, pathWidth, unit = "", innerLabel = "Garden", outerLabel = "Garden + Pathway" }) {
  const iL = num(innerLength);
  const iW = num(innerWidth);
  const pW = num(pathWidth);
  if (iL == null || iW == null || pW == null || iL <= 0 || iW <= 0 || pW <= 0) return null;

  const oL = iL + 2 * pW;
  const oW = iW + 2 * pW;

  const maxBoxW = 240, maxBoxH = 130;
  const aspect = Math.min(Math.max(oL / oW, 0.4), 2.5);
  let boxW = maxBoxW, boxH = maxBoxW / aspect;
  if (boxH > maxBoxH) { boxH = maxBoxH; boxW = maxBoxH * aspect; }

  const ox0 = (VB_W - boxW) / 2;
  const oy0 = (VB_H - boxH) / 2 + 8;
  const insetX = (pW / oL) * boxW;
  const insetY = (pW / oW) * boxH;

  const ix0 = ox0 + insetX;
  const iy0 = oy0 + insetY;
  const iBoxW = boxW - 2 * insetX;
  const iBoxH = boxH - 2 * insetY;

  const safeUnit = escapeXml(unit);
  const safeInnerLabel = escapeXml(innerLabel);
  const safeOuterLabel = escapeXml(outerLabel);
  const unitSuffix = safeUnit ? " " + safeUnit : "";

  return svgWrap(`
    <rect x="${ox0.toFixed(1)}" y="${oy0.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" fill="#bbf7d0" stroke="#15803d" stroke-width="2.5"/>
    <rect x="${ix0.toFixed(1)}" y="${iy0.toFixed(1)}" width="${iBoxW.toFixed(1)}" height="${iBoxH.toFixed(1)}" fill="#bfdbfe" stroke="#1d4ed8" stroke-width="2"/>
    <text x="${(ox0 + boxW / 2).toFixed(1)}" y="${(oy0 - 10).toFixed(1)}" text-anchor="middle" ${FONT} font-weight="700" fill="#15803d">${safeOuterLabel}: ${oL}×${oW}${unitSuffix}</text>
    <text x="${(ix0 + iBoxW / 2).toFixed(1)}" y="${(iy0 + iBoxH / 2).toFixed(1)}" text-anchor="middle" ${FONT} font-weight="700" fill="#1d4ed8"><tspan x="${(ix0 + iBoxW / 2).toFixed(1)}" dy="-8">${safeInnerLabel}</tspan><tspan x="${(ix0 + iBoxW / 2).toFixed(1)}" dy="16">${iL}×${iW}${unitSuffix}</tspan></text>
    <line x1="${ox0.toFixed(1)}" y1="${(oy0 + boxH + 14).toFixed(1)}" x2="${ix0.toFixed(1)}" y2="${(oy0 + boxH + 14).toFixed(1)}" stroke="#b91c1c" stroke-width="2" marker-start="url(#arrow)" marker-end="url(#arrow)"/>
    <text x="${((ox0 + ix0) / 2).toFixed(1)}" y="${(oy0 + boxH + 30).toFixed(1)}" text-anchor="middle" ${FONT} fill="#b91c1c" font-weight="700">${pW}${unitSuffix}</text>
  `);
}

/**
 * Triangle from three side lengths (law of cosines placement, guaranteed
 * valid as long as the triangle inequality holds) or from a right
 * triangle's base/height.
 */
function renderTriangle({ a, b, c, base, height }) {
  let A, B, C;
  const maxW = 280, maxH = 160;
  const x0 = (VB_W - maxW) / 2, y1 = (VB_H + maxH) / 2 - 10;

  if (num(base) != null && num(height) != null) {
    const bse = num(base), hgt = num(height);
    if (bse <= 0 || hgt <= 0) return null;
    const scale = Math.min(maxW / bse, maxH / hgt);
    A = { x: x0, y: y1 };
    B = { x: x0 + bse * scale, y: y1 };
    C = { x: x0, y: y1 - hgt * scale };
  } else {
    const sa = num(a), sb = num(b), sc = num(c);
    if (sa == null || sb == null || sc == null || sa <= 0 || sb <= 0 || sc <= 0) return null;
    // Triangle inequality - reject degenerate/impossible triangles rather
    // than silently drawing something wrong.
    if (sa + sb <= sc || sb + sc <= sa || sa + sc <= sb) return null;

    const scale = maxW / Math.max(sa, sb, sc, 1);
    A = { x: x0, y: y1 };
    B = { x: x0 + sc * scale, y: y1 }; // side AB = c
    // Law of cosines for angle A (between sides b and c)
    const cosA = (sb * sb + sc * sc - sa * sa) / (2 * sb * sc);
    const angleA = Math.acos(Math.max(-1, Math.min(1, cosA)));
    C = { x: x0 + sb * scale * Math.cos(angleA), y: y1 - sb * scale * Math.sin(angleA) };
  }

  const mid = (P, Q) => ({ x: (P.x + Q.x) / 2, y: (P.y + Q.y) / 2 });
  const abMid = mid(A, B), bcMid = mid(B, C), caMid = mid(C, A);
  const sideLabel = (p1, p2, len) => len != null ? `<text x="${p1.x.toFixed(1)}" y="${(p1.y + (p1.y > p2.y ? 16 : -8)).toFixed(1)}" text-anchor="middle" ${FONT} fill="#b91c1c">${len}</text>` : "";

  return svgWrap(`
    <polygon points="${A.x.toFixed(1)},${A.y.toFixed(1)} ${B.x.toFixed(1)},${B.y.toFixed(1)} ${C.x.toFixed(1)},${C.y.toFixed(1)}" fill="#fef3c7" stroke="#b45309" stroke-width="2.5"/>
    <text x="${(A.x - 14).toFixed(1)}" y="${(A.y + 5).toFixed(1)}" ${FONT} fill="${TEXT_COLOR}" font-weight="700">A</text>
    <text x="${(B.x + 8).toFixed(1)}" y="${(B.y + 5).toFixed(1)}" ${FONT} fill="${TEXT_COLOR}" font-weight="700">B</text>
    <text x="${C.x.toFixed(1)}" y="${(C.y - 8).toFixed(1)}" text-anchor="middle" ${FONT} fill="${TEXT_COLOR}" font-weight="700">C</text>
    ${base != null ? sideLabel(abMid, C, base) : (c != null ? sideLabel(abMid, C, c) : "")}
    ${a != null ? sideLabel(bcMid, A, a) : ""}
    ${b != null ? sideLabel(caMid, B, b) : ""}
    ${height != null ? `<line x1="${A.x.toFixed(1)}" y1="${A.y.toFixed(1)}" x2="${A.x.toFixed(1)}" y2="${C.y.toFixed(1)}" stroke="#1d4ed8" stroke-width="1.5" stroke-dasharray="4 3"/><text x="${(A.x - 28).toFixed(1)}" y="${((A.y + C.y) / 2).toFixed(1)}" ${FONT} fill="#1d4ed8">${height}</text>` : ""}
  `);
}

/**
 * Bar graph - bar heights/x-positions computed proportionally from the
 * given category values, values and category names always correctly
 * positioned since they're derived from the same data, not guessed.
 */
function renderBarGraph({ categories, title = "", unit = "" }) {
  if (!Array.isArray(categories) || categories.length === 0 || categories.length > 8) return null;
  const vals = categories.map(c => num(c.value));
  if (vals.some(v => v == null || v < 0)) return null;
  const maxVal = Math.max(...vals, 1);

  const axisX = 50, axisY = 180, axisRight = 340, axisTop = 35;
  const plotW = axisRight - axisX;
  const plotH = axisY - axisTop;
  const n = categories.length;
  const gap = plotW / n;
  const barW = Math.min(gap * 0.6, 44);

  const safeUnit = escapeXml(unit);
  const bars = categories.map((cat, i) => {
    const v = num(cat.value);
    const h = (v / maxVal) * plotH;
    const bx = axisX + gap * i + (gap - barW) / 2;
    const by = axisY - h;
    const name = escapeXml(String(cat.name || `Item ${i + 1}`).slice(0, 10));
    return `
      <rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="#60a5fa" stroke="#1d4ed8" stroke-width="1.5"/>
      <text x="${(bx + barW / 2).toFixed(1)}" y="${(by - 6).toFixed(1)}" text-anchor="middle" ${FONT} fill="${TEXT_COLOR}" font-weight="700">${v}${safeUnit}</text>
      <text x="${(bx + barW / 2).toFixed(1)}" y="${(axisY + 16).toFixed(1)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" fill="${TEXT_COLOR}">${name}</text>
    `;
  }).join("");

  const safeTitle = escapeXml(title);
  return svgWrap(`
    ${safeTitle ? `<text x="${VB_W / 2}" y="18" text-anchor="middle" ${FONT} fill="${TEXT_COLOR}" font-weight="700">${safeTitle}</text>` : ""}
    <line x1="${axisX}" y1="${axisTop - 8}" x2="${axisX}" y2="${axisY}" stroke="#334155" stroke-width="2"/>
    <line x1="${axisX}" y1="${axisY}" x2="${axisRight}" y2="${axisY}" stroke="#334155" stroke-width="2"/>
    ${bars}
  `);
}

const RENDERERS = {
  clock: renderClock,
  rectangle: renderRectangle,
  square: (p) => renderRectangle({ ...p, shape: "square" }),
  pathway: renderPathway,
  triangle: renderTriangle,
  bar_graph: renderBarGraph
};

/**
 * @param {{type: string, [key: string]: any}} diagram - structured params
 *   the model returned in place of freehand svg_data.
 * @returns {string|null} a valid self-contained SVG string, or null if
 *   the type is unrecognized or the params don't produce a valid diagram
 *   (caller should fall back to the freehand svg_data path on null, never
 *   treat null as "no diagram needed").
 */
function renderStructuredDiagram(diagram) {
  if (!diagram || typeof diagram !== "object") return null;
  const type = String(diagram.type || "").trim().toLowerCase();
  const renderer = RENDERERS[type];
  if (!renderer) return null;
  try {
    return renderer(diagram);
  } catch (err) {
    console.warn(`diagramEngine: renderer for "${type}" threw:`, err.message);
    return null;
  }
}

module.exports = {
  SUPPORTED_DIAGRAM_TYPES: Object.keys(RENDERERS),
  renderStructuredDiagram
};
