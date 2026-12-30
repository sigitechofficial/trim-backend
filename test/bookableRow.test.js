// Run: node --test test/
// helper/accessPeriods.js bookableRow (bug 15): a row whose branch access
// starts later ('scheduled') can be booked on the days of its period only;
// active rows as before; never an ended, blocked or removed one.
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('path')
const { Op } = require('sequelize')

const modelsFile = require.resolve(path.join(__dirname, '..', 'models'))
require.cache[modelsFile] = require.cache[modelsFile] || { id: modelsFile, filename: modelsFile, loaded: true, exports: {} }
const { bookableRow, periodRefusal } = require('../helper/accessPeriods')

// Live users and open shops stand in for the two sub-queries.
const ctx = { userId: new Set([7]), salonDetailId: new Set([413]) }

// Evaluates the where-condition on one row, as the database would.
function holds(where, row) {
  return Reflect.ownKeys(where).every((k) => {
    const v = where[k]
    if (k === Op.or) return v.some((w) => holds(w, row))
    if (k === Op.and) return v.every((w) => holds(w, row))
    const x = row[k]
    if (v === null || typeof v !== 'object' || v instanceof Date) return x === v
    return Reflect.ownKeys(v).every((op) => {
      const want = v[op]
      if (op === Op.or) return want.includes(x)
      if (op === Op.in) return ctx[k].has(x)
      if (op === Op.lte) return x <= want
      if (op === Op.gte) return x >= want
      if (op === Op.gt) return x > want
      throw new Error(`op ${String(op)} not handled`)
    })
  })
}

const uk = (s) => new Date(s) // January: UK time = UTC
const scheduled = { id: 1, userId: 7, salonDetailId: 413, status: false, deleted: false, branchBlocked: false, accessState: 'scheduled', accessFrom: uk('2027-01-10T00:00:00Z'), accessUntil: uk('2027-01-15T23:59:59Z') }
// Bookable on a day: the row condition and the day check, as the routes use them.
const bookableOn = (row, day) => holds(bookableRow(day), row) && !periodRefusal(row, day)

test('scheduled: not before the first day, yes inside, not after the last day', () => {
  assert.equal(bookableOn(scheduled, '2027-01-09'), false)
  assert.equal(bookableOn(scheduled, '2027-01-10'), true)
  assert.equal(bookableOn(scheduled, '2027-01-15'), true)
  assert.equal(bookableOn(scheduled, '2027-01-16'), false)
  // No day yet (team list): listed while the period is ahead; the day is checked later.
  assert.equal(holds(bookableRow(), { ...scheduled, accessUntil: uk('2099-01-15T23:59:59Z') }), true)
  assert.equal(holds(bookableRow(), { ...scheduled, accessUntil: uk('2020-01-15T23:59:59Z') }), false)
  assert.match(periodRefusal(scheduled, '2027-01-09'), /starts at this branch on 10 Jan/)
})

test('active rows as before; ended or switched off rows never', () => {
  const plain = { ...scheduled, status: true, accessState: null, accessFrom: null, accessUntil: null }
  assert.equal(bookableOn(plain, '2027-01-09'), true)
  assert.equal(bookableOn({ ...scheduled, status: true, accessState: 'active' }, '2027-01-12'), true)
  assert.equal(bookableOn({ ...scheduled, accessState: 'ended' }, '2027-01-12'), false)
  assert.equal(bookableOn({ ...plain, status: false }, '2027-01-12'), false)
})

test('scheduled but blocked, removed, or its branch blocked or closed: never', () => {
  assert.equal(bookableOn({ ...scheduled, userId: 8 }, '2027-01-12'), false) // owner blocked the person
  assert.equal(bookableOn({ ...scheduled, deleted: true }, '2027-01-12'), false)
  assert.equal(bookableOn({ ...scheduled, branchBlocked: true }, '2027-01-12'), false)
  assert.equal(bookableOn({ ...scheduled, salonDetailId: 179 }, '2027-01-12'), false) // branch blocked/closed
})
