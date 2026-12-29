// Bug 30: a client's cancellation, worked out on the server.
// - chargedRatio: the share of the booking that was charged, so Team pay
//   counts a charged cancellation at that share (as no-shows and the "count
//   from join day" records do), never at the 0% the client app sends.
// - policyPercent / hoursBefore: the cancellation policy percentage for a home
//   visit from the booking's own policy version and the shop's UK time, read
//   the same way the client app reads it.
const { DateTime } = require('luxon')
const { SHOP_ZONE } = require('./bookingApproval')

/**
 * Charged share of a booking, 0..1: charged / total (helper/teamPay.js
 * countFromJoinDay, the same sum). A home visit counts the services only: the
 * travel fee is taken off both sides (travelCharged: the part of the charge
 * that was the travel fee). Nothing to share (total 0) = 0.
 */
function chargedRatio({ charged, total, travelFee = 0, travelCharged = 0 }) {
  const sub = Number(total || 0) - Number(travelFee || 0)
  if (!(sub > 0)) return 0
  const services = Number(charged || 0) - Number(travelCharged || 0)
  return Math.min(1, Math.max(0, services / sub))
}

/**
 * Whole hours from now to the booking's start, in the shop's time (UK): the
 * client app's sum (Duration.inHours, cut towards 0), but on UK time instead
 * of the phone's clock. null when the booking has no day or time.
 */
function hoursBefore(on, startTime, now = DateTime.now()) {
  const day = on instanceof Date ? DateTime.fromJSDate(on).setZone(SHOP_ZONE).toISODate() : String(on || '').slice(0, 10)
  const time = String(startTime || '').slice(0, 5)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return null
  const start = DateTime.fromISO(`${day}T${time}`, { zone: SHOP_ZONE })
  if (!start.isValid) return null
  return Math.trunc(start.diff(now, 'minutes').minutes / 60)
}

// "0-6" -> [0, 6); "48+" -> [48, ∞); anything else is skipped (as the app does).
function windowOf(raw) {
  const s = String(raw ?? '').replace(/–/g, '-').replace(/\s/g, '')
  if (!s) return null
  if (s.endsWith('+')) {
    const start = parseInt(s.slice(0, -1), 10)
    return Number.isNaN(start) ? null : { start, end: null }
  }
  const parts = s.split('-')
  if (parts.length !== 2 || !/^\d+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) return null
  return { start: parseInt(parts[0], 10), end: parseInt(parts[1], 10) }
}

/**
 * The policy percentage for cancelling `hours` before the booking, read as the
 * client app reads it: the window [start, end) that holds it; past the last
 * window's end, the last window's percentage (the app shows the last window as
 * open-ended). null when no window matches (no readable rows, or the booking
 * time has passed): the caller keeps what it had.
 */
function policyPercent(policies, hours) {
  if (hours === null || hours === undefined || Number.isNaN(Number(hours))) return null
  const windows = (policies || [])
    .map((p) => ({ w: windowOf(p.hoursBeforeBooking), pct: Number(p.refundPercentage) || 0 }))
    .filter((x) => x.w)
    .sort((a, b) => a.w.start - b.w.start)
  if (!windows.length) return null
  for (const x of windows) {
    if (hours >= x.w.start && (x.w.end === null || hours < x.w.end)) return x.pct
  }
  const last = windows[windows.length - 1]
  if (last.w.end !== null && hours >= last.w.end) return last.pct
  return null
}

module.exports = { chargedRatio, hoursBefore, policyPercent }
