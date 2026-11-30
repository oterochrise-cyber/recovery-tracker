// Scheduled every 15 min (netlify.toml). Sends at his LOCAL time: 7:30am briefing, 1pm + 5pm words,
// 9:30pm close-the-day, 10:45pm last word — deduped per day via a pushlog doc. ?test=1&key=... sends immediately.
const webpush = require("web-push");
const admin = require("firebase-admin");
const { buildCtx, pickQuote } = require("../lib/quotes");
const { loadTrackerJson } = require("../lib/trackerStore");
const { localNow } = require("../lib/localTime");

function init() {
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
  }
  webpush.setVapidDetails("mailto:chris.otero.healthadvisor@gmail.com",
    process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  return admin.firestore();
}

function compose(slotId, ctx, quote) {
  if (slotId === "morning") return { title: "🧭 Your briefing is ready", body: quote.text, tag: "rt-morning", url: "./index.html" };
  if (slotId === "night") return { title: "🌙 Close the day", body: "Two minutes, honest answers. " + quote.text, tag: "rt-night", url: "./index.html" };
  if (slotId === "late") return { title: "🌙 Last word tonight", body: quote.text, tag: "rt-late", url: "./index.html" };
  if (slotId === "test") return { title: "🔔 Test — you're wired up", body: quote.text, tag: "rt-test", url: "./index.html" };
  return { title: "🧭 Word for the moment", body: quote.text, tag: "rt-" + slotId, url: "./index.html" };
}

exports.handler = async (event) => {
  const qp = (event && event.queryStringParameters) || {};
  const isTest = qp.test === "1";
  if (isTest && qp.key !== process.env.QUOTE_KEY) return { statusCode: 401, body: "unauthorized" };
  let db;
  try { db = init(); } catch (e) { return { statusCode: 500, body: "env not configured: " + e.message }; }

  const userRefs = await db.collection("users").listDocuments();
  let sent = 0; const log = [];
  for (const u of userRefs) {
    try {
      const pushDoc = await db.doc("users/" + u.id + "/tracker/push").get();
      if (!pushDoc.exists || !pushDoc.data().sub || pushDoc.data().enabled === false) continue;
      const sub = JSON.parse(pushDoc.data().sub);
      // DST-safe local time: zone name (tzName) if the app saved one, otherwise Eastern. The old fixed
      // offset (tz) went stale at the Nov 1 clock change and sent everything an hour early.
      const { today, hh, mm } = localNow(pushDoc.data().tzName, pushDoc.data().tz);
      let slotId = null;
      if (isTest) slotId = "test";
      else if (hh === 7 && mm >= 30 && mm < 45) slotId = "morning";  // moved from 8:00 at his request (Aug 10)
      else if (hh === 13 && mm < 15) slotId = "midday";               // moved from 14:00 — hour 13 is the worst slip hour in the record
      else if (hh === 17 && mm < 15) slotId = "evening";               // moved from 18:00 — pre-empts the drive-home window
      else if (hh === 21 && mm >= 30 && mm < 45) slotId = "night";
      else if (hh === 22 && mm >= 45) slotId = "late";                 // new — 34% of impulsive contacts happen after 22:00
      if (!slotId) continue;

      const markerRef = db.doc("users/" + u.id + "/tracker/pushlog");
      const mDoc = await markerRef.get();
      let sentMap = mDoc.exists ? (mDoc.data().sent || {}) : {};
      if (!isTest && sentMap[today + ":" + slotId]) continue;

      let ctx = { hour: hh, minute: mm, seedDate: today };
      try {
        const json = await loadTrackerJson(db, u.id);
        if (json) {
          ctx = Object.assign(buildCtx(JSON.parse(json), today, hh), { seedDate: today, minute: mm });
        }
      } catch (e) { log.push("ctx: " + e.message); }

      const payload = compose(slotId, ctx, pickQuote(ctx));
      try {
        await webpush.sendNotification(sub, JSON.stringify(payload));
        sent++;
        if (!isTest) {
          sentMap[today + ":" + slotId] = Date.now();
          // prune markers older than 7 days
          const cutoff = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
          sentMap = Object.fromEntries(Object.entries(sentMap).filter(([k]) => k.slice(0, 10) >= cutoff));
          await markerRef.set({ sent: sentMap }, { merge: false });
        }
      } catch (e) {
        log.push("send: " + (e.statusCode || "") + " " + e.message);
        if (e.statusCode === 404 || e.statusCode === 410) {
          await db.doc("users/" + u.id + "/tracker/push").set({ sub: null, enabled: false }, { merge: true });
        }
      }
    } catch (e) { log.push("user: " + e.message); }
  }
  return { statusCode: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ sent, log }) };
};
