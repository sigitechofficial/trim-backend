// Stripe accounts for branches (owner's choice per brand, Dec 2026).
//
// The owner of a brand picks how its branches take card payments:
//   'shared' (default): every branch uses the main shop's Stripe account;
//   'own': every branch uses its own Stripe account.
// salonDetail.connectAccountId always stays "this shop's own account"; it is
// never copied onto another shop. The main shop is the owner's oldest own shop
// (as in helper/branches.js). Single shops, chair renters and shops without a
// brand use their own account, exactly as before.
//
// Each card booking keeps the account its money is on (booking.stripeAccountId),
// so refunds, captures, releases and fees keep working after the owner switches.
// Bookings from before this have no stored account: their money is on the
// branch's own account (the only account used until now), so no backfill.
//
// A branch whose account is missing or can't take charges takes cash only:
// its wallet's accountConnected is false (the client app hides card payment)
// and the endpoints that start a card payment refuse.
const AppError = require('../utils/appError')
const db = require('../models')

const { sequelize, brand, salonDetail, booking, wallet, customerOnConnectAccount } = db

const MODES = ['shared', 'own']
const DEFAULT_MODE = 'shared'
const COMPLETE = 'COMPLETE'
const CLIENT_NOT_SET_UP = "Card payments aren't set up for this branch yet. Please pay at the shop."
const SHOP_NOT_SET_UP = "Card payments aren't set up for this branch yet."

// Required when used, so files that load this one need no Stripe key.
const lazyStripe = () => require('../controllers/stripe')

const STATUS_ATTRS = [
  'stripeOnboardingStatus', 'stripeDetailsSubmitted', 'stripeChargesEnabled', 'stripePayoutsEnabled',
  'stripeCurrentlyDue', 'stripePastDue', 'stripeDisabledReason', 'stripeRequirementsHash',
  'stripeOnboardingStartedAt', 'createdAt',
]
const SHOP_ATTRS = [
  'id', 'userId', 'brandId', 'salonName', 'isExternalEmployee', 'deleted', 'status', 'closedAt',
  'pausedReason', 'connectAccountId', ...STATUS_ATTRS,
]

// The owner's own shops (not chair-renter shops), oldest first: same as helper/branches.js.
const ownShopsWhere = (ownerUserId) => ({ userId: ownerUserId, isExternalEmployee: false, deleted: false })

const modeOf = (b) => (b && b.stripeMode === 'own' ? 'own' : DEFAULT_MODE)

// Open / paused / closed as the branches feature reports it, and blocked (Trim admin).
const shopState = (s) => (s.status === false ? 'blocked' : s.closedAt ? 'closed' : s.pausedReason ? 'paused' : 'open')

async function brandById(id) {
  try {
    return await brand.findByPk(id, { attributes: ['id', 'ownerUserId', 'name', 'stripeMode'] })
  } catch (err) {
    // stripeMode column not there yet: the default applies.
    console.error('[stripeAccount] brand read failed, using the default mode:', err.message)
    return brand.findByPk(id, { attributes: ['id', 'ownerUserId', 'name'] })
  }
}

async function brandOfOwner(ownerUserId) {
  const b = await brand.findOne({ where: { ownerUserId }, attributes: ['id'] })
  return b ? brandById(b.id) : null
}

async function mainShopOf(ownerUserId) {
  return salonDetail.findOne({ where: ownShopsWhere(ownerUserId), attributes: SHOP_ATTRS, order: [['id', 'ASC']] })
}

/**
 * Which account a shop row uses, and why.
 * { shop, brand, main, mode, isMain, usesMain, accountId, statusRow }
 * statusRow = the shop row that owns accountId (its Stripe status columns).
 * brand is null for single shops / renters (they use their own account).
 */
async function accountContext(shopOrId) {
  const id = Number(typeof shopOrId === 'object' && shopOrId !== null ? shopOrId.id : shopOrId)
  if (!id) return null
  const shop = await salonDetail.findByPk(id, { attributes: SHOP_ATTRS })
  if (!shop) return null
  const single = { shop, brand: null, main: null, mode: null, isMain: true, usesMain: false, accountId: shop.connectAccountId || null, statusRow: shop }
  if (!shop.brandId || shop.isExternalEmployee) return single
  const b = await brandById(shop.brandId)
  if (!b || Number(b.ownerUserId) !== Number(shop.userId)) return single
  const main = await mainShopOf(b.ownerUserId)
  if (!main) return single
  const mode = modeOf(b)
  const isMain = main.id === shop.id
  const usesMain = mode === 'shared' && !isMain
  const statusRow = usesMain ? main : shop
  return { shop, brand: b, main, mode, isMain, usesMain, accountId: statusRow.connectAccountId || null, statusRow }
}

/** The account a shop takes NEW card payments on (null = none). */
async function effectiveAccountId(shopOrId) {
  const ctx = await accountContext(shopOrId)
  return ctx?.accountId || null
}

/**
 * Accounts a payment for this shop may be on: the one given first (if it is
 * one of them), then the shop's account now, its own account and the main
 * shop's. Used when a payment may have been made just before the owner switched.
 */
async function candidateAccounts(shopOrId, first = null) {
  const ctx = await accountContext(shopOrId)
  if (!ctx) return []
  const valid = [ctx.accountId, ctx.shop.connectAccountId, ctx.main?.connectAccountId].filter(Boolean)
  const list = first && valid.includes(first) ? [first, ...valid] : valid
  return [...new Set(list)]
}

/**
 * The account a booking's card money is on: the stored one, else (older
 * bookings) the branch's own account. Takes a booking row or plain object;
 * reads the stored account again when the row was loaded without it.
 */
async function bookingAccountId(b) {
  if (!b) return null
  let stored = b.stripeAccountId
  let shopId = b.salonDetailId
  if (stored === undefined && b.id) {
    try {
      const row = await booking.findByPk(b.id, { attributes: ['id', 'salonDetailId', 'stripeAccountId'] })
      stored = row?.stripeAccountId
      if (!shopId) shopId = row?.salonDetailId
    } catch (err) {
      console.error(`[stripeAccount] booking ${b.id} account read failed:`, err.message)
    }
  }
  if (stored) return stored
  const included = b.salonDetail
  if (included && included.connectAccountId !== undefined && (included.id === undefined || !shopId || Number(included.id) === Number(shopId))) {
    return included.connectAccountId || null
  }
  if (!shopId) return null
  const shop = await salonDetail.findByPk(shopId, { attributes: ['connectAccountId'] })
  return shop?.connectAccountId || null
}

/** The client's Stripe customer on an account (customers belong to one account). */
async function customerOnAccount(userId, accountId) {
  if (!userId || !accountId) return null
  const row = await customerOnConnectAccount.findOne({
    where: { userId, connectAccountId: accountId },
    attributes: ['customerId'],
    order: [['updatedAt', 'DESC']],
  })
  return row?.customerId || null
}

/**
 * Release a card hold (or refund a taken payment) with no booking left for
 * it. accounts: one id or a list to search (the first holding the intent is
 * used). A failure is logged with the booking, account and intent, as
 * releaseHeldPayment itself only returns null.
 */
async function releaseHold(intentId, accounts, ctx = {}) {
  if (!intentId) return null
  const Stripe = lazyStripe()
  const list = [...new Set((Array.isArray(accounts) ? accounts : [accounts]).filter(Boolean))]
  let account = list[0] || null
  if (list.length > 1) {
    const found = await Stripe.findPaymentIntentOnAccounts(intentId, list)
    if (found) account = found.accountId
  }
  const result = await Stripe.releaseHeldPayment(intentId, account)
  if (!result) {
    console.error(
      `[stripe-release] FAILED bookingId=${ctx.bookingId ?? '-'} shop=${ctx.salonDetailId ?? '-'} account=${account || 'platform'} intent=${intentId} why=${ctx.why || '-'}`,
    )
  }
  return result
}

// Can this account take card payments? The owning row's saved status first,
// else Stripe (cached briefly). If Stripe can't be asked: yes, as before
// (Stripe itself then refuses a payment the account can't take).
const chargeCache = new Map()
async function accountCanCharge(accountId, statusRow) {
  if (!accountId) return false
  if (statusRow && statusRow.connectAccountId === accountId && statusRow.stripeChargesEnabled === true) return true
  const hit = chargeCache.get(accountId)
  if (hit && Date.now() - hit.at < (hit.ok ? 5 * 60 * 1000 : 60 * 1000)) return hit.ok
  try {
    const account = await lazyStripe().retrieveConnectAccount(accountId)
    const ok = account?.charges_enabled === true
    chargeCache.set(accountId, { ok, at: Date.now() })
    return ok
  } catch (err) {
    console.error(`[stripeAccount] charge check failed for ${accountId}:`, err.message)
    return true
  }
}

/**
 * May this shop start a new card payment, and on which account?
 * { ok, accountId, ctx }. Single shops: always ok (their checks stay as before).
 */
async function cardsFor(shopOrId) {
  const ctx = await accountContext(shopOrId)
  if (!ctx) return { ok: false, accountId: null, ctx: null }
  if (!ctx.brand) return { ok: true, accountId: ctx.accountId, ctx }
  if (!ctx.accountId) return { ok: false, accountId: null, ctx }
  return { ok: await accountCanCharge(ctx.accountId, ctx.statusRow), accountId: ctx.accountId, ctx }
}

/**
 * The shop's wallet row, made if missing (branches added before wallets came
 * with them). A missing row would make wallet.increment count nothing.
 */
const walletMaking = new Map()
async function ensureShopWallet(salonDetailId, { accountConnected } = {}) {
  const id = Number(salonDetailId)
  if (!id) return null
  const found = await wallet.findOne({ where: { salonDetailId: id }, order: [['id', 'ASC']] })
  if (found) return found
  if (walletMaking.has(id)) return walletMaking.get(id)
  let made = false
  const making = (async () => {
    try {
      return await sequelize.transaction(async (transaction) => {
        // A locking read sees a row another server has just added, and makes
        // two servers adding this wallet wait for each other.
        const again = await wallet.findOne({ where: { salonDetailId: id }, order: [['id', 'ASC']], lock: transaction.LOCK.UPDATE, transaction })
        if (again) return again
        console.log(`[stripeAccount] wallet made for shop ${id}`)
        made = true
        return wallet.create({ salonDetailId: id, accountConnected: accountConnected === true }, { transaction })
      })
    } catch (err) {
      console.error(`[stripeAccount] making the wallet for shop ${id} failed:`, err.message)
      return wallet.findOne({ where: { salonDetailId: id }, order: [['id', 'ASC']] })
    } finally {
      walletMaking.delete(id)
    }
  })()
  walletMaking.set(id, making)
  const result = await making
  // A new wallet gets the card flag of the account the shop uses.
  if (made && accountConnected === undefined) {
    await refreshShopFlags([id])
    return wallet.findOne({ where: { salonDetailId: id }, order: [['id', 'ASC']] })
  }
  return result
}

async function setWalletFlag(salonDetailId, flag) {
  const w = await ensureShopWallet(salonDetailId, { accountConnected: flag })
  if (w && Boolean(w.accountConnected) !== flag) await w.update({ accountConnected: flag })
  return w
}

// Is the account on this row ready (the status Trim keeps for it)? Rows from
// before the status columns: the row's own wallet flag.
async function readyOf(statusRow) {
  if (!statusRow?.connectAccountId) return false
  if (statusRow.stripeOnboardingStatus) return statusRow.stripeOnboardingStatus === COMPLETE
  const w = await wallet.findOne({ where: { salonDetailId: statusRow.id }, attributes: ['accountConnected'], order: [['id', 'ASC']] })
  return w?.accountConnected === true
}

async function stateOf(row) {
  if (!row?.connectAccountId) return 'not_set_up'
  return (await readyOf(row)) ? 'connected' : 'incomplete'
}

/** Work out the card flag (wallet.accountConnected) of these shops again. */
async function refreshShopFlags(shopIds) {
  for (const id of shopIds) {
    try {
      const ctx = await accountContext(id)
      if (!ctx) continue
      await setWalletFlag(id, ctx.accountId ? await readyOf(ctx.statusRow) : false)
    } catch (err) {
      console.error(`[stripeAccount] card flag of shop ${id} failed:`, err.message)
    }
  }
}

/**
 * An account's status changed (webhook, backfill, app open): set the card
 * flag of every shop that takes payments on it (in shared mode, every branch
 * of the brand), and of no shop that doesn't.
 */
async function syncWalletFlagsForAccount(accountId, isComplete) {
  if (!accountId) return
  const owners = await salonDetail.findAll({
    where: { connectAccountId: accountId },
    attributes: ['id', 'userId', 'brandId', 'isExternalEmployee'],
  })
  const ids = new Set()
  for (const o of owners) {
    ids.add(o.id)
    if (!o.brandId || o.isExternalEmployee) continue
    const b = await brandById(o.brandId)
    if (!b) continue
    const shops = await salonDetail.findAll({ where: ownShopsWhere(b.ownerUserId), attributes: ['id'] })
    for (const s of shops) ids.add(s.id)
  }
  for (const id of ids) {
    try {
      if ((await effectiveAccountId(id)) !== accountId) continue
      await setWalletFlag(id, isComplete === true)
    } catch (err) {
      console.error(`[stripeAccount] card flag of shop ${id} failed:`, err.message)
    }
  }
}

// What checkStripeAccountStatus calls "connected", from an account already read.
const connectedFrom = (account) =>
  account?.charges_enabled === true &&
  account?.payouts_enabled === true &&
  !account?.requirements?.disabled_reason &&
  (account?.requirements?.currently_due || []).length === 0

/**
 * Bug 4: the Stripe status the business app shows for a shop (the acting
 * branch; in shared mode a branch shows the main shop's account). Reads the
 * account live, saves its status on the row that owns it and the card flag
 * on every shop using it.
 * { ctx, accountId, accountConnected, stripeRestrictions, stripeStatus }
 */
async function stripeViewFor(shopOrId) {
  const { buildStripeStatusPayload, buildSalonStripeStatusUpdate, STRIPE_STATUS } = require('./stripeConnectStatusHelper')
  const ctx = await accountContext(shopOrId)
  if (!ctx) return null
  if (!ctx.accountId) {
    try {
      await setWalletFlag(ctx.shop.id, false)
    } catch (err) {
      console.error(`[stripeAccount] card flag of shop ${ctx.shop.id} failed:`, err.message)
    }
    return {
      ctx,
      accountId: null,
      accountConnected: false,
      stripeRestrictions: null,
      stripeStatus: buildStripeStatusPayload({ connectAccountId: null, stripeOnboardingStatus: STRIPE_STATUS.NOT_STARTED }),
    }
  }
  let accountConnected = null
  let stripeRestrictions = null
  try {
    const live = await lazyStripe().retrieveConnectAccount(ctx.accountId)
    const { update } = buildSalonStripeStatusUpdate(live, ctx.statusRow)
    await ctx.statusRow.update(update)
    accountConnected = connectedFrom(live)
    stripeRestrictions = { reason: live?.requirements?.disabled_reason || null, currentlyDue: live?.requirements?.currently_due || [] }
    await syncWalletFlagsForAccount(ctx.accountId, accountConnected)
  } catch (err) {
    console.error(`[stripeAccount] live status of ${ctx.accountId} failed:`, err.message)
  }
  if (accountConnected === null) {
    // Stripe not reachable: what Trim last saved.
    const w = await wallet.findOne({ where: { salonDetailId: ctx.shop.id }, attributes: ['accountConnected'], order: [['id', 'ASC']] })
    accountConnected = w?.accountConnected === true
  }
  return { ctx, accountId: ctx.accountId, accountConnected, stripeRestrictions, stripeStatus: buildStripeStatusPayload(ctx.statusRow) }
}

/**
 * The Stripe dashboard link for a shop's account. In shared mode the main
 * shop's dashboard is the owner's only (a branch's staff get none).
 */
async function dashboardLinkFor(ctx, isOwner) {
  if (!ctx?.accountId) return null
  if (ctx.usesMain && !isOwner) return null
  const Stripe = lazyStripe()
  try {
    return (await Stripe.createStripeLoginLink(ctx.accountId)) || (await Stripe.createStripeAccountLink(ctx.accountId))
  } catch (err) {
    console.error(`[stripeAccount] dashboard link for ${ctx.accountId} failed:`, err.message)
    return null
  }
}

/* ---------------- Owner endpoints ---------------- */

async function branchView(shop, ctx) {
  return {
    salonDetailId: shop.id,
    name: shop.salonName,
    isMain: !!ctx?.isMain,
    status: shopState(shop),
    stripe: {
      state: ctx?.accountId ? await stateOf(ctx.statusRow) : 'not_set_up',
      usesMain: !!ctx?.usesMain,
      own: { state: await stateOf(shop) },
    },
  }
}

/** GET: the brand's mode and every branch's Stripe state (closed, paused, blocked included). */
async function stripeModeView(ownerUserId) {
  const b = await brandOfOwner(ownerUserId)
  const shops = await salonDetail.findAll({ where: ownShopsWhere(ownerUserId), attributes: SHOP_ATTRS, order: [['id', 'ASC']] })
  const branches = []
  for (const s of shops) branches.push(await branchView(s, await accountContext(s.id)))
  return {
    mode: b ? modeOf(b) : DEFAULT_MODE,
    brand: b ? { id: b.id, name: b.name } : null,
    mainSalonDetailId: shops[0]?.id ?? null,
    branches,
  }
}

/** PUT: switch the brand's mode. Branches without a ready account go cash only. */
async function setStripeMode(ownerUserId, mode) {
  const wanted = String(mode || '').trim().toLowerCase()
  if (!MODES.includes(wanted)) throw new AppError("Please choose 'shared' or 'own'.", 200)
  const b = await brandOfOwner(ownerUserId)
  if (!b) throw new AppError('This setting is for businesses with more than one branch.', 200)
  if (modeOf(b) !== wanted) {
    await brand.update({ stripeMode: wanted }, { where: { id: b.id } })
    console.log(`[stripeAccount] brand ${b.id} stripeMode ${modeOf(b)} -> ${wanted}`)
    const shops = await salonDetail.findAll({ where: ownShopsWhere(ownerUserId), attributes: SHOP_ATTRS, order: [['id', 'ASC']] })
    // Fresh status of every account first, so the card flags are right.
    const { buildSalonStripeStatusUpdate } = require('./stripeConnectStatusHelper')
    for (const s of shops) {
      if (!s.connectAccountId) continue
      try {
        const live = await lazyStripe().retrieveConnectAccount(s.connectAccountId)
        await s.update(buildSalonStripeStatusUpdate(live, s).update)
        chargeCache.delete(s.connectAccountId)
      } catch (err) {
        console.error(`[stripeAccount] status of ${s.connectAccountId} (shop ${s.id}) failed:`, err.message)
      }
    }
    // Tap to Pay locations need nothing here: each knows the account it was
    // made on and a new one is made on the new account (stripe.js).
    await refreshShopFlags(shops.map((s) => s.id))
  }
  return stripeModeView(ownerUserId)
}

const WALLET_FIELDS = [
  'onlineAmount', 'cashAmount', 'tipAmount', 'tipPayout', 'commissionPayout',
  'salaryPayout', 'rentalPayout', 'accruedRent', 'totalPayout',
]
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100

/**
 * GET: every branch's wallet (closed, paused and blocked included) with
 * totals; salonDetailId picks one branch. Each salonWallet has the fields of
 * GET /salonWallet.
 */
async function combinedWallet(ownerUserId, { salonDetailId } = {}) {
  let shops = await salonDetail.findAll({
    where: ownShopsWhere(ownerUserId),
    attributes: ['id', 'salonName', 'vatType', 'status', 'closedAt', 'pausedReason'],
    order: [['id', 'ASC']],
  })
  const mainId = shops[0]?.id ?? null
  let filter = null
  if (salonDetailId !== undefined && salonDetailId !== null && String(salonDetailId).trim() !== '') {
    filter = Number(salonDetailId)
    shops = shops.filter((s) => s.id === filter)
    if (!shops.length) throw new AppError('This branch is not yours.', 200)
  }
  const ids = shops.map((s) => s.id)
  for (const id of ids) await ensureShopWallet(id)
  const rows = ids.length ? await wallet.findAll({ where: { salonDetailId: ids }, order: [['id', 'ASC']] }) : []
  const walletOf = new Map()
  for (const r of rows) if (!walletOf.has(r.salonDetailId)) walletOf.set(r.salonDetailId, r)

  // VAT as GET /salonWallet: the bookings' VAT, for VAT-exclusive shops.
  const exclusive = shops.filter((s) => s.vatType === 'Exclusive').map((s) => s.id)
  const vatOf = new Map()
  if (exclusive.length) {
    const [vat] = await sequelize.query(
      'SELECT salonDetailId, SUM(vatAmount) AS vat FROM bookings WHERE salonDetailId IN (:ids) GROUP BY salonDetailId',
      { replacements: { ids: exclusive } },
    )
    for (const v of vat) vatOf.set(Number(v.salonDetailId), round2(v.vat))
  }

  const branches = shops.map((s) => {
    const w = walletOf.get(s.id)
    let salonWallet = null
    if (w) {
      const { salonDetailId: _s, employeeId: _e, createdAt: _c, updatedAt: _u, ...rest } = w.get({ plain: true })
      salonWallet = rest
      salonWallet.totalAmount =
        parseFloat(rest.onlineAmount || 0) + parseFloat(rest.cashAmount || 0) + parseFloat(rest.tipAmount || 0) +
        parseFloat(rest.accruedRent || 0) - parseFloat(rest.totalPayout || 0) - parseFloat(rest.tipPayout || 0)
      salonWallet.totalVatAmount = vatOf.get(s.id) || 0
    }
    return { salonDetailId: s.id, name: s.salonName, isMain: s.id === mainId, status: shopState(s), salonWallet }
  })
  const totals = {}
  for (const k of [...WALLET_FIELDS, 'totalAmount', 'totalVatAmount']) {
    totals[k] = round2(branches.reduce((n, b) => n + (parseFloat(b.salonWallet?.[k]) || 0), 0))
  }
  return { filter, mainSalonDetailId: mainId, branches, totals }
}

module.exports = {
  MODES,
  DEFAULT_MODE,
  CLIENT_NOT_SET_UP,
  SHOP_NOT_SET_UP,
  accountContext,
  effectiveAccountId,
  candidateAccounts,
  bookingAccountId,
  customerOnAccount,
  releaseHold,
  cardsFor,
  ensureShopWallet,
  refreshShopFlags,
  syncWalletFlagsForAccount,
  stripeViewFor,
  dashboardLinkFor,
  stripeModeView,
  setStripeMode,
  combinedWallet,
}
