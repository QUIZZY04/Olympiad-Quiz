const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");

// Firebase Storage download URLs don't send Access-Control-Allow-Origin by
// default, so pdf.js's in-browser fetch() of a magazine PDF (for the
// flipbook viewer) is blocked by CORS when loaded cross-origin. This proxy
// streams the file from Storage with a permissive CORS header instead, so
// the browser can read the bytes. Direct downloads (the "Download PDF"
// button, a plain <a> navigation) don't need this - only in-page fetches do.
exports.servePdf = onRequest({ cors: true }, async (req, res) => {
  const code = req.query.code;
  if (!code || typeof code !== "string") {
    res.status(400).send("Missing code parameter.");
    return;
  }

  try {
    const db = admin.firestore();
    const docRef = db.collection("magazines").doc(code);
    const snap = await docRef.get();

    if (!snap.exists) {
      res.status(404).send("Magazine not found.");
      return;
    }

    const pdfPath = snap.data().pdfPath;
    if (!pdfPath) {
      res.status(404).send("No file associated with this magazine.");
      return;
    }

    const bucket = admin.storage().bucket("olympiad-portal-d2a5e.firebasestorage.app");
    const file = bucket.file(pdfPath);
    const [exists] = await file.exists();
    if (!exists) {
      res.status(404).send("File not found in storage.");
      return;
    }

    res.set("Content-Type", "application/pdf");
    res.set("Cache-Control", "public, max-age=3600");

    file.createReadStream()
      .on("error", (err) => {
        console.error("servePdf stream error:", err);
        if (!res.headersSent) res.status(500).send("Error reading file.");
        else res.end();
      })
      .pipe(res);
  } catch (err) {
    console.error("servePdf error:", err);
    res.status(500).send("Internal error.");
  }
});
