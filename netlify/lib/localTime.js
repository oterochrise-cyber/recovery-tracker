// Local wall-clock time for a user, DST-safe.
// The push doc used to hold only a fixed UTC offset captured when notifications were enabled
// (e.g. -4 on Oct 31). When the clocks changed, every notification fired an hour off.
// Now: use the IANA zone name (tzName) so daylight/standard time is handled automatically.
// A fixed offset is only a last resort if the zone name is missing AND the default fails.
const DEFAULT_ZONE = "America/New_York";

function localNow(tzName, tzOffset, nowMs) {
  const now = nowMs != null ? nowMs : Date.now();
  for (const zone of [tzName, DEFAULT_ZONE]) {
    if (!zone) continue;
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: zone, hourCycle: "h23",
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit"
      }).formatToParts(new Date(now));
      const p = {}; parts.forEach(x => { p[x.type] = x.value; });
      return { today: p.year + "-" + p.month + "-" + p.day, hh: +p.hour % 24, mm: +p.minute, zone };
    } catch (e) { /* unknown zone name — try the next one */ }
  }
  const off = tzOffset != null ? +tzOffset : -5;
  const local = new Date(now + off * 3600 * 1000);
  return { today: local.toISOString().slice(0, 10), hh: local.getUTCHours(), mm: local.getUTCMinutes(), zone: "offset" + off };
}

module.exports = { localNow, DEFAULT_ZONE };
