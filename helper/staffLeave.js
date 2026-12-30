// Time off for team members (holidays). The owner, or a manager with team
// access, marks a day as Paid or Unpaid, full day or one half of the person's
// hours that day. Time off is for the person (all their branches): no client
// slots that day, and a full day can't be booked. Unpaid days come off the
// salary of the branch row it was marked on (utils/salariesCalculations.js).
// Global sync is off, so the table is made at server start.
const { Op } = require('sequelize')
const { DateTime } = require('luxon')
const db = require('../models')

const UK = 'Europe/London'
const PARTS = ['full', 'am', 'pm']
const OPEN = ['pending', 'book', 'requested', 'save-unpaid']
const REFUSAL = 'This team member is on time off on this day. Please choose another day or team member.'

const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))
const dayOf = (v) => String(v || '').slice(0, 10)

async function ensureStaffLeaveSchema() {
  await db.sequelize.query(`CREATE TABLE IF NOT EXISTS staffLeaves (
    id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    userId INT NOT NULL,
    employeeId INT NOT NULL,
    salonDetailId INT NOT NULL,
    day DATE NOT NULL,
    part VARCHAR(10) NOT NULL DEFAULT 'full',
    paid TINYINT(1) NOT NULL DEFAULT 0,
    createdBy INT NULL,
    createdAt DATETIME NULL,
    deletedAt DATETIME NULL,
    KEY staffLeaves_user_day (userId, day),
    KEY staffLeaves_employee_day (employeeId, day))`)
}

/** Employee row id → person (userId) for these rows. */
async function usersOf(employeeIds) {
  const ids = [...new Set((Array.isArray(employeeIds) ? employeeIds : [employeeIds]).map(Number).filter((n) => n > 0))]
  if (!ids.length) return new Map()
  const rows = await db.employee.findAll({ where: { id: ids }, attributes: ['id', 'userId'] })
  return new Map(rows.map((r) => [r.id, r.userId]))
}

/** Time off on `day` for these employee rows: Map employeeId → 'full' | 'am' | 'pm'. */
async function partsOn(employeeIds, day) {
  const out = new Map()
  if (!isDay(dayOf(day))) return out
  const users = await usersOf(employeeIds)
  const userIds = [...new Set(users.values())].filter(Boolean)
  if (!userIds.length) return out
  const [rows] = await db.sequelize.query(
    'SELECT userId, part FROM staffLeaves WHERE deletedAt IS NULL AND day = :day AND userId IN (:userIds)',
    { replacements: { day: dayOf(day), userIds } },
  )
  const byUser = new Map(rows.map((r) => [r.userId, r.part]))
  for (const [empId, userId] of users) if (byUser.has(userId)) out.set(empId, byUser.get(userId))
  return out
}

/** One row's time off from `from` to `to` (YYYY-MM-DD): Map day → part. */
async function partsBetween(employeeId, from, to) {
  const users = await usersOf(employeeId)
  const userId = users.get(Number(employeeId))
  if (!userId || !isDay(dayOf(from)) || !isDay(dayOf(to))) return new Map()
  const [rows] = await db.sequelize.query(
    `SELECT DATE_FORMAT(day, '%Y-%m-%d') AS day, part FROM staffLeaves
      WHERE deletedAt IS NULL AND userId = :userId AND day BETWEEN :from AND :to`,
    { replacements: { userId, from: dayOf(from), to: dayOf(to) } },
  )
  return new Map(rows.map((r) => [r.day, r.part]))
}

/** Employee rows that are off for the whole of `day`. */
async function fullDayIds(employeeIds, day) {
  const parts = await partsOn(employeeIds, day)
  return new Set([...parts].filter(([, p]) => p === 'full').map(([id]) => id))
}

/** A message when any of these rows is off for the whole day, else null. */
async function refusalFor(employeeIds, day) {
  return (await fullDayIds(employeeIds, day)).size ? REFUSAL : null
}

const toMin = (t) => {
  const [h, m] = String(t || '0:0').split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}
const toTime = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00`

/**
 * Busy blocks (like jobs and breaks) for time off on `day` within the
 * person's hours: the whole day, or its first / second half.
 */
function blocksFor(part, openingTime, closingTime) {
  if (!part) return []
  const open = toMin(openingTime)
  let close = toMin(closingTime)
  if (close <= open) close = 24 * 60
  if (part === 'full') return [{ startTime: toTime(open), endTime: close >= 24 * 60 ? '24:00:00' : toTime(close) }]
  const mid = open + Math.round((close - open) / 2 / 5) * 5
  return part === 'am'
    ? [{ startTime: toTime(open), endTime: toTime(mid) }]
    : [{ startTime: toTime(mid), endTime: close >= 24 * 60 ? '24:00:00' : toTime(close) }]
}

/**
 * For "Anyone" lists (rows with `times` and `jobs`): drop rows off all day,
 * and add a half day's time off to the busy times of the others.
 */
async function applyToRows(rows, day) {
  if (!rows?.length) return rows
  const parts = await partsOn(rows.map((r) => r.id), day)
  if (!parts.size) return rows
  const out = rows.filter((r) => parts.get(Number(r.id)) !== 'full')
  for (const r of out) {
    const p = parts.get(Number(r.id))
    const t = r.times?.[0]
    if (p && t && Array.isArray(r.jobs)) r.jobs.push(...blocksFor(p, t.openingTime, t.closingTime))
  }
  return out
}

/** Open bookings this person has on `day` in any branch (time off warning). */
async function bookingsOn(userId, day) {
  const rows = await db.employee.findAll({ where: { userId, deleted: false }, attributes: ['id'] })
  if (!rows.length) return []
  const jobs = await db.jobs.findAll({
    where: { employeeId: rows.map((r) => r.id), status: 'assign', on: day },
    attributes: ['bookingId', 'startTime', 'endTime'],
    include: {
      model: db.booking,
      where: { status: OPEN },
      attributes: ['id', 'salonDetailId'],
      required: true,
      include: { model: db.salonDetail, attributes: ['salonName'] },
    },
    order: [['startTime', 'ASC']],
  })
  const seen = new Set()
  return jobs
    .filter((j) => !seen.has(j.bookingId) && seen.add(j.bookingId))
    .map((j) => ({
      bookingId: j.bookingId,
      salonId: j.booking.salonDetailId,
      branch: j.booking.salonDetail?.salonName || '',
      startTime: String(j.startTime || '').slice(0, 5),
      endTime: String(j.endTime || '').slice(0, 5),
    }))
}

const todayUK = () => DateTime.now().setZone(UK).toISODate()

/** The person's time off from 60 days ago on, for the app's list. */
async function list(employeeId) {
  const row = await db.employee.findByPk(employeeId, { attributes: ['id', 'userId'] })
  if (!row) return []
  const from = DateTime.now().setZone(UK).minus({ days: 60 }).toISODate()
  const [rows] = await db.sequelize.query(
    `SELECT l.id, DATE_FORMAT(l.day, '%Y-%m-%d') AS day, l.part, l.paid, l.salonDetailId, s.salonName AS branch
       FROM staffLeaves l LEFT JOIN salonDetails s ON s.id = l.salonDetailId
      WHERE l.deletedAt IS NULL AND l.userId = :userId AND l.day >= :from
      ORDER BY l.day ASC`,
    { replacements: { userId: row.userId, from } },
  )
  return rows.map((r) => ({ ...r, paid: !!Number(r.paid) }))
}

/**
 * Mark a day. With open bookings that day and no `confirm`, nothing is saved:
 * the answer lists the bookings so the app can warn first.
 */
async function add({ employeeId, day, part, paid, confirm, salonDetailId, byUserId }) {
  const row = await db.employee.findOne({ where: { id: employeeId, deleted: false }, attributes: ['id', 'userId', 'salonDetailId'] })
  if (!row) return { status: '0', message: 'This team member is not in your shop.' }
  if (!isDay(day)) return { status: '0', message: 'Please choose a day.' }
  if (day < todayUK()) return { status: '0', message: 'Please choose today or a later day.' }
  const p = PARTS.includes(part) ? part : 'full'
  if (!confirm) {
    const bookings = await bookingsOn(row.userId, day)
    if (bookings.length) {
      return {
        status: '2',
        message: `This team member has ${bookings.length} booking${bookings.length > 1 ? 's' : ''} on this day.`,
        data: { bookings },
      }
    }
  }
  const [existing] = await db.sequelize.query(
    'SELECT id FROM staffLeaves WHERE deletedAt IS NULL AND userId = :userId AND day = :day LIMIT 1',
    { replacements: { userId: row.userId, day } },
  )
  if (existing.length) {
    await db.sequelize.query(
      'UPDATE staffLeaves SET part = :part, paid = :paid, employeeId = :employeeId, salonDetailId = :salonDetailId, createdBy = :by WHERE id = :id',
      { replacements: { part: p, paid: paid ? 1 : 0, employeeId: row.id, salonDetailId: salonDetailId || row.salonDetailId, by: byUserId || null, id: existing[0].id } },
    )
  } else {
    await db.sequelize.query(
      `INSERT INTO staffLeaves (userId, employeeId, salonDetailId, day, part, paid, createdBy, createdAt)
       VALUES (:userId, :employeeId, :salonDetailId, :day, :part, :paid, :by, UTC_TIMESTAMP())`,
      { replacements: { userId: row.userId, employeeId: row.id, salonDetailId: salonDetailId || row.salonDetailId, day, part: p, paid: paid ? 1 : 0, by: byUserId || null } },
    )
  }
  return { status: '1', message: 'Time off saved.', data: { timeOff: await list(row.id) } }
}

async function remove({ employeeId, id }) {
  const row = await db.employee.findByPk(employeeId, { attributes: ['id', 'userId'] })
  if (!row) return { status: '0', message: 'This team member is not in your shop.' }
  await db.sequelize.query(
    'UPDATE staffLeaves SET deletedAt = UTC_TIMESTAMP() WHERE id = :id AND userId = :userId AND deletedAt IS NULL',
    { replacements: { id: Number(id) || 0, userId: row.userId } },
  )
  return { status: '1', message: 'Time off removed.', data: { timeOff: await list(row.id) } }
}

/**
 * Unpaid days (a half counts 0.5) marked on this employee row with
 * from < day <= to (YYYY-MM-DD), for the salary of that period.
 */
async function unpaidDays(employeeId, from, to) {
  if (!employeeId || !isDay(dayOf(from)) || !isDay(dayOf(to))) return 0
  const [rows] = await db.sequelize.query(
    `SELECT COALESCE(SUM(CASE WHEN part = 'full' THEN 1 ELSE 0.5 END), 0) AS n
       FROM staffLeaves WHERE deletedAt IS NULL AND paid = 0 AND employeeId = :employeeId
        AND day > :from AND day <= :to`,
    { replacements: { employeeId, from: dayOf(from), to: dayOf(to) } },
  )
  return Number(rows?.[0]?.n || 0)
}

module.exports = {
  ensureStaffLeaveSchema,
  partsOn,
  partsBetween,
  fullDayIds,
  refusalFor,
  blocksFor,
  applyToRows,
  bookingsOn,
  list,
  add,
  remove,
  unpaidDays,
  REFUSAL,
}
