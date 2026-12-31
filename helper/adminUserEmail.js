// Admin changes the login email of an app user (customer, shop owner, team
// member, chair renter). Rules agreed with the client:
// - the new email may not belong to any other account (deleted accounts do
//   not count, the same as at sign up);
// - capital letters and spaces at the ends make no difference.
// Admin team accounts are not changed here.
const db = require('../models')
const AppError = require('../utils/appError')

const ADMIN_TYPES = [4, 5]

function clean(email) {
  return String(email || '').trim().toLowerCase()
}

async function findAppUser(userId) {
  const u = await db.user.findOne({
    where: { id: Number(userId) || 0, deleted: false },
    attributes: ['id', 'firstName', 'lastName', 'email', 'userTypeId'],
  })
  if (!u || ADMIN_TYPES.includes(Number(u.userTypeId))) {
    throw new AppError('Account not found.', 200)
  }
  return u
}

async function get(userId) {
  const u = await findAppUser(userId)
  return { id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email || '' }
}

// Another account (not deleted) that already has this email, or null.
async function takenBy(email, exceptUserId) {
  const [rows] = await db.sequelize.query(
    'SELECT id FROM users WHERE deleted = 0 AND id <> ? AND LOWER(TRIM(email)) = ? LIMIT 1',
    { replacements: [Number(exceptUserId) || 0, email] },
  )
  return rows[0] || null
}

async function change(userId, newEmail) {
  const email = clean(newEmail)
  if (!email) throw new AppError('Please enter the new email.', 200)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError('Please enter a valid email.', 200)
  }
  const u = await findAppUser(userId)
  if (clean(u.email) === email) {
    throw new AppError('This account already uses this email.', 200)
  }
  if (await takenBy(email, u.id)) {
    throw new AppError('This email is already used by another account.', 200)
  }
  await u.update({ email })
  return { id: u.id, email }
}

module.exports = { get, change, clean, takenBy }
