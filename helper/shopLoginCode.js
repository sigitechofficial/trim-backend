// One admin switch for all shops: ask business logins for the email code on a
// new device (helper/twoStep.js) or not. Global sync is off, so the table is
// made at server start. No row means on (the code is asked, as before).
const db = require('../models')

const KEY = 'shopLoginCode'

async function ensureAppSettingsSchema() {
  await db.sequelize.query(`CREATE TABLE IF NOT EXISTS appSettings (
    \`key\` VARCHAR(60) NOT NULL PRIMARY KEY, value VARCHAR(500) NULL, updatedAt DATETIME NULL)`)
}

async function isOn() {
  const [rows] = await db.sequelize.query('SELECT value FROM appSettings WHERE `key` = :key', { replacements: { key: KEY } })
  return !rows.length || rows[0].value !== 'off'
}

async function setOn(on) {
  await db.sequelize.query(
    `INSERT INTO appSettings (\`key\`, value, updatedAt) VALUES (:key, :value, UTC_TIMESTAMP())
     ON DUPLICATE KEY UPDATE value = VALUES(value), updatedAt = UTC_TIMESTAMP()`,
    { replacements: { key: KEY, value: on ? 'on' : 'off' } },
  )
  return isOn()
}

module.exports = { ensureAppSettingsSchema, isOn, setOn }
