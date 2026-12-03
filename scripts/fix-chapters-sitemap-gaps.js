// scripts/fix-chapters-sitemap-gaps.js
// Fills the blank "(auto-added, SEO sitemap coverage fix)" placeholder
// sections in sitemap.xml with real <url> entries for every chapter page
// on disk that's missing from the sitemap (found via diffing chapters-c*
// files against existing <loc> entries). Only touches sections that are
// currently pure whitespace between their marker and the next marker.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const sitemapPath = path.join(root, 'sitemap.xml');
let xml = fs.readFileSync(sitemapPath, 'utf8');

const existingLocs = new Set(
  [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])
);

const folders = fs
  .readdirSync(root, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.startsWith('chapters-c'))
  .map((d) => d.name)
  .sort();

const today = '2026-12-03';
let totalAdded = 0;

for (const folder of folders) {
  const marker = `<!-- ================= ${folder} (auto-added, SEO sitemap coverage fix) ================= -->`;
  const markerIdx = xml.indexOf(marker);
  if (markerIdx === -1) continue; // no placeholder for this folder, skip

  const afterMarker = markerIdx + marker.length;
  const nextMarkerIdx = xml.indexOf('<!-- =================', afterMarker);
  const sectionEnd = nextMarkerIdx === -1 ? xml.length : nextMarkerIdx;
  const sectionBody = xml.slice(afterMarker, sectionEnd);

  // Only touch sections that are currently pure whitespace - never risk
  // mangling a section that already has real <url> entries.
  if (sectionBody.trim() !== '') continue;

  const files = fs
    .readdirSync(path.join(root, folder))
    .filter((f) => f.endsWith('.html'))
    .sort();

  const missing = files
    .map((f) => `https://olympiadquiz.org/${folder}/${f}`)
    .filter((loc) => !existingLocs.has(loc));

  if (missing.length === 0) continue;

  const entries = missing
    .map(
      (loc) =>
        `\n  <url>\n    <loc>${loc}</loc>\n    <lastmod>${today}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.90</priority>\n  </url>`
    )
    .join('');

  xml = xml.slice(0, afterMarker) + entries + '\n' + xml.slice(sectionEnd);
  missing.forEach((loc) => existingLocs.add(loc));
  totalAdded += missing.length;
  console.log(`${folder}: added ${missing.length} entries`);
}

fs.writeFileSync(sitemapPath, xml, 'utf8');
console.log(`\nTotal entries added: ${totalAdded}`);
