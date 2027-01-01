// Run: node --test test/
// helper/clientName.js: whose name a booking shows, for every kind of booking.
const test = require('node:test')
const assert = require('node:assert/strict')
const { clientName, jobClientNameSql, bookingClientNameSql } = require('../helper/clientName')

let DatabaseSync = null
try { ({ DatabaseSync } = require('node:sqlite')) } catch { /* Node below 22: the SQL tests are skipped */ }

const USERS = [
  { id: 1, firstName: 'Sara', lastName: 'Khan' },
  { id: 2, firstName: 'Omar', lastName: null },
  { id: 3, firstName: null, lastName: null },
]
// [what, customerId, first, last on the booking, the name to show]
const BOOKINGS = [
  ['client app booking (column default on the booking)', 1, 'Walkin', 'Customer', 'Sara Khan'],
  ['shop booking for a saved client', 1, 'Sara', 'K', 'Sara Khan'],
  ['account with a first name only', 2, 'Walkin', 'Customer', 'Omar'],
  ['account without a name', 3, 'Ali', 'Raza', 'Ali Raza'],
  ['walk-in with a name', null, 'John', 'Smith', 'John Smith'],
  ['walk-in without a name', null, 'Walkin', 'Customer', 'Walkin Customer'],
  ['client whose data was deleted', null, 'Deleted', 'client', 'Deleted client'],
  ['no name anywhere', null, null, null, null],
]

test('clientName: the account name first, then the name on the booking', () => {
  for (const [what, customerId, clientFirstName, clientLastName, expected] of BOOKINGS) {
    const account = USERS.find((u) => u.id === customerId) || null
    assert.equal(clientName({ clientFirstName, clientLastName }, account), expected || '', what)
  }
})

test('the calendar and the booking history follow the same rule in SQL', { skip: !DatabaseSync }, () => {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE users (id INTEGER, firstName TEXT, lastName TEXT);
    CREATE TABLE bookings (id INTEGER, customerId INTEGER, clientFirstName TEXT, clientLastName TEXT);
    CREATE TABLE jobs (id INTEGER, bookingId INTEGER);`)
  for (const u of USERS) db.prepare('INSERT INTO users VALUES (?, ?, ?)').run(u.id, u.firstName, u.lastName)
  BOOKINGS.forEach(([, customerId, first, last], i) => {
    db.prepare('INSERT INTO bookings VALUES (?, ?, ?, ?)').run(i + 1, customerId, first, last)
    db.prepare('INSERT INTO jobs VALUES (?, ?)').run(i + 1, i + 1)
  })
  const calendar = db.prepare(`SELECT ${jobClientNameSql} AS name FROM jobs ORDER BY id`).all()
  const history = db.prepare(`SELECT ${bookingClientNameSql} AS name FROM bookings AS booking ORDER BY id`).all()
  BOOKINGS.forEach(([what, , , , expected], i) => {
    assert.equal(calendar[i].name, expected, `calendar: ${what}`)
    assert.equal(history[i].name, expected || 'Walk-in client', `history: ${what}`)
  })
})
