// Run: node --test test/
// helper/cancelShare.js (bug 30): a client's cancellation charge for a home
// visit (policy percentage on the server) and the share Team pay counts.
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('path')
const { DateTime } = require('luxon')

const modelsFile = require.resolve(path.join(__dirname, '..', 'models'))
require.cache[modelsFile] = require.cache[modelsFile] || { id: modelsFile, filename: modelsFile, loaded: true, exports: {} }
const { chargedRatio, hoursBefore, policyPercent } = require('../helper/cancelShare')
const { cancellationCharge } = require('../helper/mobileBarber')

const UK = 'Europe/London'
// The stage shop's policy (3pm Shop): 0-6h 50%, 6-24h 30%, 24-48h 0%.
const policy = [
  { hoursBeforeBooking: '6-24', refundPercentage: 30 },
  { hoursBeforeBooking: '0-6', refundPercentage: 50 },
  { hoursBeforeBooking: '24-48', refundPercentage: 0 },
]
// Commission on one job at a share: what calculatePayoutsOnBooking stores.
const commission = (jobTotal, sharePct, pct) => Math.round(jobTotal * (sharePct / 100) * (pct / 100) * 100) / 100

test('policy window: [start, end), past the last end the last percentage, none when the time passed', () => {
  assert.equal(policyPercent(policy, 0), 50)
  assert.equal(policyPercent(policy, 5), 50)
  assert.equal(policyPercent(policy, 6), 30)
  assert.equal(policyPercent(policy, 23), 30)
  assert.equal(policyPercent(policy, 24), 0)
  assert.equal(policyPercent(policy, 72), 0) // the last window's 0%: free
  assert.equal(policyPercent([{ hoursBeforeBooking: '0-24', refundPercentage: 100 }], 3), 100)
  assert.equal(policyPercent(policy, -1), null)
  assert.equal(policyPercent([{ hoursBeforeBooking: '72', refundPercentage: 0 }], 10), null) // unreadable row, as the app
  assert.equal(policyPercent(policy, null), null)
})

test('hours before the booking are counted in UK time, cut to whole hours', () => {
  const now = DateTime.fromISO('2026-12-29T10:00', { zone: UK })
  assert.equal(hoursBefore('2026-12-29', '17:09:00', now), 7)
  assert.equal(hoursBefore('2026-12-30', '09:30:00', now), 23)
  assert.equal(hoursBefore('2026-12-29', '', now), null)
  // British Summer Time: 10:00 UK is 09:00 UTC; 12:00 UK the same day is 2 hours on.
  assert.equal(hoursBefore('2027-06-01', '12:00:00', DateTime.fromISO('2027-06-01T09:00', { zone: 'UTC' })), 2)
})

test('ordinary booking: the charged share (0%, 50%, 100%, free cancel)', () => {
  // 1885: £120 booking, job £100 at 10%, £60 kept: no-show 1888 gave £5.
  const share = chargedRatio({ charged: 60, total: 120 }) * 100
  assert.equal(share, 50)
  assert.equal(commission(100, share, 10), 5)
  assert.equal(chargedRatio({ charged: 0, total: 120 }), 0)
  assert.equal(chargedRatio({ charged: 120, total: 120 }), 1)
  assert.equal(chargedRatio({ charged: 150, total: 120 }), 1) // never above the booking
  assert.equal(chargedRatio({ charged: 10, total: 0 }), 0)
})

test('two barbers: each job at the same share', () => {
  const share = chargedRatio({ charged: 45, total: 90 }) * 100 // jobs £60 (10%) and £30 (20%)
  assert.equal(commission(60, share, 10), 3)
  assert.equal(commission(30, share, 20), 3)
})

test('discount: the share of what the client was to pay', () => {
  // £100 of services, £20 off: booking £80, 50% kept = £40 -> half of each job.
  const share = chargedRatio({ charged: 40, total: 80 }) * 100
  assert.equal(share, 50)
  assert.equal(commission(100, share, 10), 5)
})

test('home visit 1886: barber not set off / set off; commission on the services only', () => {
  const pct = policyPercent(policy, 2) // within 6 hours: 50%
  const notOff = cancellationCharge({ total: 113, travelFee: 5, percent: pct, barberSetOff: false })
  assert.equal(notOff, 54) // (113 - 5) x 50%, was £0 with the app's 0%
  assert.equal(chargedRatio({ charged: notOff, total: 113, travelFee: 5, travelCharged: 0 }), 0.5)
  const off = cancellationCharge({ total: 113, travelFee: 5, percent: pct, barberSetOff: true })
  assert.equal(off, 59)
  assert.equal(chargedRatio({ charged: off, total: 113, travelFee: 5, travelCharged: 5 }), 0.5)
  // Free window: nothing on the services; the travel fee only once set off.
  const free = policyPercent(policy, 30)
  assert.equal(cancellationCharge({ total: 113, travelFee: 5, percent: free, barberSetOff: false }), 0)
  assert.equal(cancellationCharge({ total: 113, travelFee: 5, percent: free, barberSetOff: true }), 5)
  assert.equal(chargedRatio({ charged: 5, total: 113, travelFee: 5, travelCharged: 5 }), 0)
})
