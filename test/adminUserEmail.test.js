// Run: node --test test/
// helper/adminUserEmail.js (admin changes a user's login email), fake database.
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('path')

let users = []
const modelsFile = require.resolve(path.join(__dirname, '..', 'models'))
require.cache[modelsFile] = require.cache[modelsFile] || { id: modelsFile, filename: modelsFile, loaded: true, exports: {} }
Object.assign(require.cache[modelsFile].exports, {
  user: {
    findOne: async ({ where }) => {
      const u = users.find((x) => x.id === where.id && x.deleted === where.deleted)
      return u ? { ...u, update: async (v) => Object.assign(u, v) } : null
    },
  },
  sequelize: {
    query: async (sql, { replacements: [except, email] }) => [
      users.filter((u) => !u.deleted && u.id !== except && String(u.email).trim().toLowerCase() === email).map((u) => ({ id: u.id })),
    ],
  },
})
const h = require('../helper/adminUserEmail')

const reset = () => {
  users = [
    { id: 1, email: 'cust@test.com', userTypeId: 1, deleted: false },
    { id: 2, email: ' Owner@Test.com ', userTypeId: 2, deleted: false },
    { id: 3, email: 'old@test.com', userTypeId: 3, deleted: true },
    { id: 4, email: 'admin@test.com', userTypeId: 4, deleted: false },
  ]
}
const err = async (p) => { try { await p; return null } catch (e) { return e.message } }

test('changes to a free email, saved trimmed and small letters', async () => {
  reset()
  assert.deepEqual(await h.change(1, '  New@Test.COM '), { id: 1, email: 'new@test.com' })
  assert.equal(users[0].email, 'new@test.com')
})

test('email of another account is refused, whatever the capitals or spaces', async () => {
  reset()
  assert.equal(await err(h.change(1, 'owner@test.com')), 'This email is already used by another account.')
  assert.equal(await err(h.change(1, 'OWNER@TEST.COM')), 'This email is already used by another account.')
  assert.equal(await err(h.change(1, 'admin@test.com')), 'This email is already used by another account.')
  assert.equal(users[0].email, 'cust@test.com')
})

test('email of a deleted account can be used (same as sign up)', async () => {
  reset()
  assert.equal((await h.change(1, 'old@test.com')).email, 'old@test.com')
})

test('same email, empty, bad email', async () => {
  reset()
  assert.equal(await err(h.change(2, 'owner@test.com')), 'This account already uses this email.')
  assert.equal(await err(h.change(1, '  ')), 'Please enter the new email.')
  assert.equal(await err(h.change(1, 'abc@')), 'Please enter a valid email.')
})

test('admin team and deleted or unknown accounts are not changed', async () => {
  reset()
  assert.equal(await err(h.change(4, 'x@test.com')), 'Account not found.')
  assert.equal(await err(h.change(3, 'x@test.com')), 'Account not found.')
  assert.equal(await err(h.change(99, 'x@test.com')), 'Account not found.')
  assert.equal(await err(h.get(4)), 'Account not found.')
  assert.equal((await h.get(2)).email, ' Owner@Test.com ')
})
