// Privacy policy and terms links the apps open (admin → Help & support →
// App links). Global sync is off, so the table is made at server start.
// A link left empty means the apps keep the link built into them.
const db = require('../models')
const AppError = require('../utils/appError')

// privacyPolicy: both apps. customerTerms: client app. businessTerms: business app.
const KEYS = ['privacyPolicy', 'customerTerms', 'businessTerms']

async function ensureAppLinksSchema() {
  await db.sequelize.query(`CREATE TABLE IF NOT EXISTS appLinks (
    \`key\` VARCHAR(40) NOT NULL PRIMARY KEY, url VARCHAR(500) NULL, updatedAt DATETIME NULL)`)
}

async function getLinks() {
  const [rows] = await db.sequelize.query('SELECT `key`, url FROM appLinks')
  const links = Object.fromEntries(KEYS.map((k) => [k, '']))
  for (const r of rows) if (KEYS.includes(r.key)) links[r.key] = r.url || ''
  return links
}

function cleanUrl(value) {
  const url = `${value ?? ''}`.trim()
  if (!url) return ''
  let parsed
  try {
    parsed = new URL(url)
  } catch (_) {
    parsed = null
  }
  if (!parsed || parsed.protocol !== 'https:' || !parsed.hostname.includes('.')) {
    throw new AppError('Please enter a full link starting with https://', 200)
  }
  if (url.length > 500) throw new AppError('This link is too long.', 200)
  return url
}

async function saveLinks(body = {}) {
  const changes = KEYS.filter((k) => k in body).map((k) => [k, cleanUrl(body[k])])
  for (const [key, url] of changes) {
    await db.sequelize.query(
      'INSERT INTO appLinks (`key`, url, updatedAt) VALUES (:key, :url, UTC_TIMESTAMP()) ON DUPLICATE KEY UPDATE url = VALUES(url), updatedAt = UTC_TIMESTAMP()',
      { replacements: { key, url: url || null } },
    )
  }
  return getLinks()
}

module.exports = { ensureAppLinksSchema, getLinks, saveLinks }
