// Run: node --test test/
// helper/staffLeave.js (time off) and the unpaid-leave cut in salaries, with a
// fake database.
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('path')

let leaveRows = [] // { userId, employeeId, day, part, paid, scope }
const covers = (l, r) => (l.scope === 'branch' ? r.empIds.includes(l.employeeId) : r.userIds.includes(l.userId))
const employees = [
  { id: 11, userId: 5, salonDetailId: 1 }, // branch A row
  { id: 22, userId: 5, salonDetailId: 2 }, // same person, branch B row
  { id: 33, userId: 6, salonDetailId: 1 },
]

const modelsFile = require.resolve(path.join(__dirname, '..', 'models'))
require.cache[modelsFile] = require.cache[modelsFile] || { id: modelsFile, filename: modelsFile, loaded: true, exports: {} }
Object.assign(require.cache[modelsFile].exports, {
  employee: {
    findAll: async ({ where }) => employees.filter((e) => [].concat(where.id ?? []).includes(e.id) || (where.userId && e.userId === where.userId)),
    findByPk: async (id) => employees.find((e) => e.id === Number(id)) || null,
  },
  tip: { sum: async () => 0 },
  sequelize: {
    query: async (sql, { replacements: r } = {}) => {
      if (/SUM\(CASE/.test(sql)) {
        const n = leaveRows
          .filter((l) => !l.paid && covers(l, r) && l.day > r.from && l.day <= r.to)
          .reduce((a, l) => a + (l.part === 'full' ? 1 : 0.5), 0)
        return [[{ n }]]
      }
      if (/day = :day/.test(sql)) return [leaveRows.filter((l) => l.day === r.day && covers(l, r)).map((l) => ({ scope: 'all', ...l }))]
      if (/BETWEEN :from AND :to/.test(sql)) return [leaveRows.filter((l) => covers(l, r) && l.day >= r.from && l.day <= r.to)]
      return [[]]
    },
  },
})
const leave = require('../helper/staffLeave')
const { calculateSalaryFromLastDateToToday } = require('../utils/salariesCalculations')

test('half days split the hours; a full day covers them all', () => {
  assert.deepEqual(leave.blocksFor('full', '09:00:00', '17:00:00'), [{ startTime: '09:00:00', endTime: '17:00:00' }])
  assert.deepEqual(leave.blocksFor('am', '09:00:00', '17:00:00'), [{ startTime: '09:00:00', endTime: '13:00:00' }])
  assert.deepEqual(leave.blocksFor('pm', '09:00:00', '17:00:00'), [{ startTime: '13:00:00', endTime: '17:00:00' }])
  assert.deepEqual(leave.blocksFor('pm', '10:00:00', '00:00:00'), [{ startTime: '17:00:00', endTime: '24:00:00' }])
  assert.deepEqual(leave.blocksFor(undefined, '09:00', '17:00'), [])
})

test('time off is for the person: every branch row is off', async () => {
  leaveRows = [{ userId: 5, employeeId: 11, day: '2027-01-10', part: 'full', paid: false }]
  assert.ok(await leave.refusalFor(11, '2027-01-10'))
  assert.ok(await leave.refusalFor(22, '2027-01-10'), 'other branch row is off too')
  assert.equal(await leave.refusalFor(33, '2027-01-10'), null, 'someone else is not')
  assert.equal(await leave.refusalFor(11, '2027-01-11'), null, 'other day is fine')
})

test('a half day does not refuse the day, only adds busy time for "Anyone"', async () => {
  leaveRows = [{ userId: 5, employeeId: 11, day: '2027-01-10', part: 'am', paid: false }]
  assert.equal(await leave.refusalFor(22, '2027-01-10'), null)
  const rows = [
    { id: 22, times: [{ openingTime: '09:00:00', closingTime: '17:00:00' }], jobs: [] },
    { id: 33, times: [{ openingTime: '09:00:00', closingTime: '17:00:00' }], jobs: [] },
  ]
  const out = await leave.applyToRows(rows, '2027-01-10')
  assert.equal(out.length, 2)
  assert.deepEqual(out[0].jobs, [{ startTime: '09:00:00', endTime: '13:00:00' }])
  assert.deepEqual(out[1].jobs, [])
  leaveRows[0].part = 'full'
  const out2 = await leave.applyToRows(rows.map((r) => ({ ...r, jobs: [] })), '2027-01-10')
  assert.deepEqual(out2.map((r) => r.id), [33])
})

test('only this branch: slots close there only; the other branch is open', async () => {
  leaveRows = [{ userId: 5, employeeId: 11, day: '2027-01-10', part: 'full', paid: false, scope: 'branch' }]
  assert.ok(await leave.refusalFor(11, '2027-01-10'))
  assert.equal(await leave.refusalFor(22, '2027-01-10'), null, 'other branch row works that day')
  assert.equal((await leave.partsBetween(22, '2027-01-01', '2027-01-31')).size, 0)
  assert.equal((await leave.partsBetween(11, '2027-01-01', '2027-01-31')).get('2027-01-10'), 'full')
})

test('unpaid days: all branches cut every branch salary; only this branch cuts that one; paid never', async () => {
  leaveRows = [
    { userId: 5, employeeId: 11, day: '2027-01-10', part: 'full', paid: false, scope: 'all' },
    { userId: 5, employeeId: 11, day: '2027-01-11', part: 'pm', paid: false, scope: 'branch' },
    { userId: 5, employeeId: 11, day: '2027-01-12', part: 'full', paid: true, scope: 'all' },
  ]
  assert.equal(await leave.unpaidDays(11, '2027-01-01', '2027-01-31'), 1.5)
  assert.equal(await leave.unpaidDays(22, '2027-01-01', '2027-01-31'), 1, 'other branch: only the all-branches day')
  assert.equal(await leave.unpaidDays(33, '2027-01-01', '2027-01-31'), 0, 'someone else')
  assert.equal(await leave.unpaidDays(11, '2027-01-10', '2027-01-31'), 0.5, 'from is not included')
})

test('salary to date: unpaid days come off at salary / cycle days', async () => {
  const today = new Date()
  const iso = (d) => d.toLocaleDateString('en-CA')
  const back = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return d }
  leaveRows = [{ userId: 5, employeeId: 11, day: iso(back(2)), part: 'full', paid: false }]
  const withLeave = await calculateSalaryFromLastDateToToday(700, back(7), 'Weekly', 11)
  const without = await calculateSalaryFromLastDateToToday(700, back(7), 'Weekly', 33)
  assert.equal((parseFloat(without.amount) - parseFloat(withLeave.amount)).toFixed(2), '100.00')
  assert.match(withLeave.salaryType, /Unpaid leave 1 day -£100\.00/)
  assert.doesNotMatch(without.salaryType, /Unpaid/)
  const noId = await calculateSalaryFromLastDateToToday(700, back(7), 'Weekly')
  assert.equal(noId.amount, without.amount, 'old callers without an id are unchanged')
})
