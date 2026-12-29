// Run: node --test test/
// helper/staffLogin.js (bugs 27/28): which row a staff login uses, and why
// someone with no active row is refused.
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('path')

const modelsFile = require.resolve(path.join(__dirname, '..', 'models'))
require.cache[modelsFile] = require.cache[modelsFile] || { id: modelsFile, filename: modelsFile, loaded: true, exports: {} }

// Rows of the fake table; findOne/findAll filter on plain where keys and sort by id.
let rows = []
const match = (r, where) => Object.entries(where).every(([k, v]) => r[k] === v)
const sorted = (list, order) => (order ? [...list].sort((a, b) => a.id - b.id) : list)
Object.assign(require.cache[modelsFile].exports, {
  employee: {
    findOne: async ({ where, order }) => sorted(rows.filter((r) => match(r, where)), order)[0] || null,
    findAll: async ({ where, order }) => sorted(rows.filter((r) => match(r, where)), order),
  },
})
const staffLogin = require('../helper/staffLogin')

const row = (id, salonDetailId, extra = {}) => ({ id, userId: 7, salonDetailId, deleted: false, status: true, branchBlocked: false, accessState: null, accessFrom: null, salonDetail: { closedAt: null }, ...extra })

test('two active branches: the oldest row, as before', async () => {
  rows = [row(764, 179), row(762, 413)]
  assert.equal((await staffLogin.activeStaffRow(7)).id, 762)
  assert.equal(await staffLogin.staffLoginRefusal(7), null)
})

test('one branch blocked: the login uses the open branch', async () => {
  rows = [row(762, 413, { status: false, branchBlocked: true }), row(764, 179)]
  assert.equal((await staffLogin.activeStaffRow(7)).salonDetailId, 179)
  assert.equal(await staffLogin.staffLoginRefusal(7), null)
  assert.equal(await staffLogin.activeStaffRowIn(7, 413), null)
  assert.equal((await staffLogin.activeStaffRowIn(7, 179)).id, 764)
})

test('a closed branch: the open branch first; only closed branches: the oldest, not refused', async () => {
  rows = [row(762, 413, { salonDetail: { closedAt: new Date() } }), row(764, 179)]
  assert.equal((await staffLogin.activeStaffRow(7)).salonDetailId, 179)
  assert.equal((await staffLogin.activeStaffRowIn(7, 413)).id, 762)
  rows = [row(764, 179, { salonDetail: { closedAt: new Date() } }), row(762, 413, { salonDetail: { closedAt: new Date() } })]
  assert.equal((await staffLogin.activeStaffRow(7)).id, 762)
  assert.equal(await staffLogin.staffLoginRefusal(7), null)
})

test('only branch blocked: refused, with the reason', async () => {
  rows = [row(740, 413, { status: false, branchBlocked: true })]
  assert.equal(await staffLogin.activeStaffRow(7), null)
  assert.match(await staffLogin.staffLoginRefusal(7), /branch has been blocked/)
})

test('a period that has not started, or has ended', async () => {
  rows = [row(1, 413, { status: false, accessState: 'scheduled', accessFrom: new Date('2027-01-05T00:00:00Z') })]
  assert.equal(await staffLogin.staffLoginRefusal(7), 'Your access starts on 5 Jan 2027.')
  rows = [row(1, 413, { status: false, accessState: 'ended' })]
  assert.match(await staffLogin.staffLoginRefusal(7), /access has ended/)
})

test('removed, no rows, or switched off for another reason', async () => {
  rows = [row(1, 413, { deleted: true })]
  assert.match(await staffLogin.staffLoginRefusal(7), /no longer on this shop's team/)
  rows = []
  assert.match(await staffLogin.staffLoginRefusal(7), /no longer on this shop's team/)
  rows = [row(1, 413, { status: false })]
  assert.match(await staffLogin.staffLoginRefusal(7), /turned off/)
})
