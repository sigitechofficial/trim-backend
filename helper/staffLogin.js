// Bugs 27/28: the employee row a staff login (and the employee session) uses.
// Only an active row (not removed, switched on) may sign in: a row of a
// blocked branch, of an access period that has not started or has ended, or
// a removed one never gives a token. Several active rows: the oldest first,
// the order logins had before, but a row of an open branch before one of a
// closed branch (a closed branch keeps its staff rows switched on, and the
// login's branch list leaves it out).
const { DateTime } = require('luxon')
const { employee, salonDetail } = require('../models')

const UK = 'Europe/London'
const ACTIVE = { deleted: false, status: true }

/**
 * The oldest active row of this staff user in an open branch; if every
 * active row is in a closed branch, the oldest active row (the login is not
 * refused for that). opts (include, attributes) apply to the row returned.
 */
async function activeStaffRow(userId, opts = {}) {
  const rows = await employee.findAll({
    where: { userId, ...ACTIVE },
    attributes: ['id'],
    include: { model: salonDetail, attributes: ['id', 'closedAt'], required: false },
    order: [['id', 'ASC']],
  })
  const pick = rows.find((r) => r.salonDetail && !r.salonDetail.closedAt) || rows[0]
  if (!pick) return null
  return employee.findOne({ where: { id: pick.id }, ...opts })
}

/** This staff user's active row in one branch, or null. */
function activeStaffRowIn(userId, salonDetailId, opts = {}) {
  return employee.findOne({ where: { userId, salonDetailId, ...ACTIVE }, ...opts })
}

/**
 * Why a staff user with no active row can't sign in (rows: all of theirs).
 * A blocked branch first, then a period that starts later, then one that
 * ended, then any other switched-off row; no live row at all = removed.
 */
function refusalFor(rows) {
  const live = (rows || []).filter((r) => !r.deleted)
  if (!live.length) return "You're no longer on this shop's team. Please contact the shop owner."
  if (live.some((r) => r.branchBlocked)) return 'Your branch has been blocked, so you can\'t sign in. Please contact the shop owner.'
  const later = live
    .filter((r) => r.accessState === 'scheduled' && r.accessFrom)
    .map((r) => DateTime.fromJSDate(new Date(r.accessFrom)).setZone(UK))
    .filter((d) => d.isValid)
    .sort((a, b) => a - b)[0]
  if (later) return `Your access starts on ${later.toFormat('d LLL yyyy')}.`
  if (live.some((r) => r.accessState === 'ended')) return 'Your access has ended. Please contact the shop owner.'
  return 'Your access has been turned off. Please contact the shop owner.'
}

/** null when this staff user has an active row, else the message for the login. */
async function staffLoginRefusal(userId) {
  if (await employee.findOne({ where: { userId, ...ACTIVE }, attributes: ['id'] })) return null
  const rows = await employee.findAll({
    where: { userId },
    attributes: ['id', 'deleted', 'status', 'branchBlocked', 'accessState', 'accessFrom'],
    order: [['id', 'ASC']],
  })
  return refusalFor(rows)
}

module.exports = { activeStaffRow, activeStaffRowIn, refusalFor, staffLoginRefusal }
