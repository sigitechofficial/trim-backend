/**
 * Idempotent schema setup for branches and roles (Step A; global sync is off).
 * Creates brands, adds the new salonDetails/employee columns and fills
 * employee.role for rows from before Step A. Safe on every boot.
 * sql/multi_branch.sql makes the same changes by hand.
 */
async function addMissingColumns(qi, table, columns) {
  const existing = await qi.describeTable(table)
  for (const [name, definition] of Object.entries(columns)) {
    if (existing[name]) continue
    await qi.addColumn(table, name, definition)
    console.log(`[branchSchema] added column ${table}.${name}`)
  }
}

async function addIndexOnce(qi, table, fields, name) {
  const indexes = await qi.showIndex(table)
  if (indexes.some((i) => i.name === name)) return
  await qi.addIndex(table, fields, { name })
}

// Branch Stripe accounts (helper/stripeAccount.js). Each column on its own,
// so one failure neither stops the others nor the rest of the branch schema.
async function ensureStripeAccountColumns(qi, DataTypes) {
  const wanted = [
    // The owner's choice for the brand: 'shared' (main shop's account, default) or 'own'.
    ['brands', 'stripeMode', { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'shared' }],
    // The account a booking's card payment was taken on (null = branch's own, older bookings).
    ['bookings', 'stripeAccountId', { type: DataTypes.STRING(64), allowNull: true }],
    // The account a shop's Tap to Pay location was made on.
    ['salonDetails', 'terminalLocationAccountId', { type: DataTypes.STRING(64), allowNull: true }],
  ]
  for (const [table, name, definition] of wanted) {
    try {
      await addMissingColumns(qi, table, { [name]: definition })
    } catch (err) {
      console.error(`[branchSchema] ${table}.${name} failed:`, err.message)
    }
  }
}

async function ensureBranchSchema(db) {
  const qi = db.sequelize.getQueryInterface()
  const { DataTypes } = db.Sequelize
  await db.brand.sync()
  await addMissingColumns(qi, 'brands', {
    planPrice: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
    planCurrency: { type: DataTypes.STRING(8), allowNull: true },
  })
  await ensureStripeAccountColumns(qi, DataTypes)
  await db.activityLog.sync() // Step C
  await db.approvalRequest.sync()
  await db.approvalRule.sync()
  await db.trustedDevice.sync()
  await db.loginChallenge.sync()
  await db.customRole.sync()
  await db.sharedSetting.sync()
  await db.dataRequest.sync() // clients' requests to delete their data
  // The owner's choice: managers also need two-step login.
  await addMissingColumns(qi, 'users', {
    twoStepForManagers: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // The owner's choice: managers may answer approval requests of their branches.
    managersApprove: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // A client's choice: a brand's branches see each other's notes about them.
    shareAcrossBranches: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  })
  await addMissingColumns(qi, 'salonDetails', {
    brandId: { type: DataTypes.INTEGER, allowNull: true },
    planSource: { type: DataTypes.STRING(8), allowNull: false, defaultValue: 'own' },
    pausedReason: { type: DataTypes.STRING(32), allowNull: true },
    closedAt: { type: DataTypes.DATE, allowNull: true },
  })
  await addIndexOnce(qi, 'salonDetails', ['brandId'], 'salonDetails_brandId')
  await addMissingColumns(qi, 'employees', {
    role: { type: DataTypes.STRING(16), allowNull: true },
    bookable: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    allBranches: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Turned off by Trim blocking this branch (so unblock restores only these).
    branchBlocked: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    // Step C: an owner's custom role, and access to a branch for a period.
    customRoleId: { type: DataTypes.INTEGER, allowNull: true },
    accessFrom: { type: DataTypes.DATE, allowNull: true },
    accessUntil: { type: DataTypes.DATE, allowNull: true },
    accessState: { type: DataTypes.STRING(16), allowNull: true }, // scheduled | active | ended
  })
  // Rows from before Step A: the owner row is 'owner', everyone else 'barber'.
  await db.sequelize.query(
    "UPDATE employees SET role = CASE WHEN isOwner = 1 THEN 'owner' ELSE 'barber' END WHERE role IS NULL",
  )
}

module.exports = { ensureBranchSchema }
