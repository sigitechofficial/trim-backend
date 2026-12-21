/**
 * Idempotent schema setup for the Help & Support website link (global sync is
 * off). Adds only the `website` column to the helpSupport table if missing.
 * No default value is written into the row: the apps fall back when empty.
 * Safe on every boot.
 */

async function ensureHelpSupportSchema(db) {
  const qi = db.sequelize.getQueryInterface()
  const { DataTypes } = db.Sequelize
  const table = db.helpSupport.getTableName()

  let existing
  try {
    existing = await qi.describeTable(table)
  } catch (err) {
    console.error(`[helpSupportSchema] describeTable(${table}) failed:`, err.message)
    return
  }
  if (existing.website) return
  try {
    await qi.addColumn(table, 'website', { type: DataTypes.STRING, allowNull: true })
    console.log(`[helpSupportSchema] added column ${table}.website`)
  } catch (err) {
    console.error(`[helpSupportSchema] addColumn ${table}.website failed:`, err.message)
  }
}

module.exports = { ensureHelpSupportSchema }
