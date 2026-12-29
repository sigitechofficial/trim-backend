// Team pay (11 Dec 2026): who may set or change a team member's pay.
//
// The owner always may. A staff member may only when the owner gave them
// "Team pay" (access key 'pay' at 'high') and they manage the team
// (teamMember 'high'). Even then: never their own pay, the owner's, or the
// pay of someone else who also has Team pay (so two managers can't raise
// each other's pay). Staff no longer choose their own pay on first login.
//
// When pay is first set late, it counts from the day the person joined:
// salary from the join day, commission for the services they already did.
const { DateTime } = require('luxon')
const { Op } = require('sequelize')
const db = require('../models')
const { staffLevel } = require('../middlewares/shopRole')
const { resolveRequestActor: resolveActor } = require('./bookingRequestAccess')
const { SHOP_ZONE } = require('./bookingApproval')

const deny = (res, message) => res.json({ status: '0', message, data: {}, error: '' })
const okNotSaved = (res, message) => res.json({ status: '1', message, data: { saved: false }, error: '' })

async function actorOf(req) {
  if (!req._actor) req._actor = await resolveActor(req)
  return req._actor
}

/** A staff member who may set other people's pay in this branch. */
async function hasTeamPay(employeeId, shopId) {
  if (!employeeId || !shopId) return false
  return (await staffLevel(employeeId, shopId, 'teamMember')) === 'high' &&
    (await staffLevel(employeeId, shopId, 'pay')) === 'high'
}

/** Whether this person's own access has Team pay (only their own rows count). */
async function ownTeamPay(employeeId) {
  const row = await db.employeeAccess.findOne({ where: { employeeId, key: 'pay' }, attributes: ['level'] })
  return row?.level === 'high'
}

const targetIn = (employeeId, shopId) =>
  employeeId > 0 && shopId
    ? db.employee.findOne({ where: { id: employeeId, salonDetailId: shopId }, attributes: ['id', 'isOwner', 'createdAt'] })
    : null

/** null when the actor may set or change this person's pay, else the reason. */
async function blockReason(actor, employeeId) {
  const target = await targetIn(employeeId, actor.shopId)
  if (!target) return 'This team member is not in your shop.'
  if (actor.isOwner) return null
  if (!actor.employeeId) return 'Only the shop owner can do this.'
  if (target.id === actor.employeeId) return "You can't change your own pay."
  if (target.isOwner) return 'Only the shop owner can do this.'
  if (!(await hasTeamPay(actor.employeeId, actor.shopId))) return 'Only the shop owner can set or change pay.'
  if (await ownTeamPay(target.id)) return 'Only the shop owner can change the pay of someone who also has Team pay.'
  return null
}

// PATCH /updateWagesMethod
/** null when the pay amount is fine, else what is wrong with it. */
function valueProblem(body = {}) {
  if (!('value' in body)) return null
  const raw = String(body.value ?? '').trim()
  const n = Number(raw)
  if (raw === '' || !Number.isFinite(n)) return 'Please enter a valid amount.'
  if (n < 0) return 'Pay cannot be less than 0.'
  if (Number(body.wagesMethodId) === 1 && n > 100) return 'Percentage cannot be greater than 100'
  return null
}

async function updateGuard(req, res, next) {
  try {
    const actor = await actorOf(req)
    req.actor = actor
    const reason = await blockReason(actor, parseInt(req.body?.employeeId, 10)) || valueProblem(req.body)
    return reason ? deny(res, reason) : next()
  } catch (err) {
    return next(err)
  }
}

// POST /addWagesMethod. Older apps still show the pay step to a new team
// member on first login, and to a manager adding someone: they get an
// answer that lets them carry on, but nothing is saved and the owner sets
// the pay.
async function addGuard(req, res, next) {
  try {
    const actor = await actorOf(req)
    req.actor = actor
    const id = parseInt(req.body?.employeeId, 10)
    const target = await targetIn(id, actor.shopId)
    if (!target) return deny(res, 'This team member is not in your shop.')
    if (actor.isOwner) return valueProblem(req.body) ? deny(res, valueProblem(req.body)) : next()
    const hasPay = (await db.employeeWagesMethod.count({ where: { employeeId: id } })) > 0
    if (id === actor.employeeId) {
      return hasPay ? deny(res, "You can't change your own pay.") : okNotSaved(res, 'Your pay is set by the shop owner.')
    }
    const reason = await blockReason(actor, id)
    if (!reason) return valueProblem(req.body) ? deny(res, valueProblem(req.body)) : next()
    if (!hasPay && reason === 'Only the shop owner can set or change pay.') {
      return okNotSaved(res, "The shop owner will set this team member's pay.")
    }
    return deny(res, reason)
  } catch (err) {
    return next(err)
  }
}

// Access levels: only the owner changes "Team pay". Someone else saving a
// person's access (or an older app that doesn't know the key) keeps the
// level that person has.
async function keepPayLevel(req, res, next) {
  try {
    const list = req.body?.accesslevels
    const employeeId = parseInt(req.body?.employeeId, 10)
    if (!Array.isArray(list) || !(employeeId > 0)) return next()
    const actor = await actorOf(req)
    const sent = list.find((a) => a && a.key === 'pay')
    if (actor.isOwner && sent) {
      if (!['none', 'high'].includes(sent.level)) sent.level = 'none' // Team pay has no middle level
      sent.access = 'Team pay'
      return next()
    }
    const current = await db.employeeAccess.findOne({ where: { employeeId, key: 'pay' }, attributes: ['level'] })
    req.body.accesslevels = list.filter((a) => !a || a.key !== 'pay')
    if (current) req.body.accesslevels.push({ access: 'Team pay', key: 'pay', level: current.level })
    return next()
  } catch (err) {
    return next(err)
  }
}

// The shop's default levels never give Team pay.
function stripFromDefaults(req, res, next) {
  if (Array.isArray(req.body?.accesslevels)) req.body.accesslevels = req.body.accesslevels.filter((a) => !a || a.key !== 'pay')
  next()
}

/** May this actor add a chair renter? The rent is their pay. */
async function mayAddRenter(req) {
  const actor = await actorOf(req)
  return actor.isOwner || !actor.shopId || (await hasTeamPay(actor.employeeId, actor.shopId))
}

// ---- Pushes ----

const money = (v) => `£${Number(v || 0).toFixed(2).replace(/\.00$/, '')}`

function describePay(w) {
  if (!w) return 'pay'
  const cycle = w.cycle ? ` ${String(w.cycle).toLowerCase()}` : ''
  if (Number(w.wagesMethodId) === 1) return `${Number(w.value || 0)}% commission`
  if (Number(w.wagesMethodId) === 3) return `${money(w.value)}${cycle} chair rent`
  return `${money(w.value)}${cycle} salary`
}

async function nameOfEmployee(employeeId) {
  const e = await db.employee.findByPk(employeeId, { include: { model: db.user, attributes: ['firstName', 'lastName'] }, attributes: ['id'] })
  return e?.user ? `${e.user.firstName || ''} ${e.user.lastName || ''}`.trim() : 'A team member'
}

async function pushOwner(salonDetailId, title, body) {
  try {
    const salon = await db.salonDetail.findByPk(salonDetailId, { attributes: ['userId', 'salonName'] })
    if (!salon?.userId) return
    const tokens = await require('./staffDevices').ownDeviceTokens([salon.userId])
    if (!tokens.length) return
    require('../utils/throwNotification')(tokens, { title, body }, { type: 'team_pay', salonId: String(salonDetailId) }, salon.userId)
  } catch (err) {
    console.error('[teamPay] push failed:', err.message)
  }
}

/** A team member was added by someone who can't set pay: tell the owner. */
async function newMemberWithoutPay(req, employeeId) {
  try {
    const actor = await actorOf(req)
    if (actor.isOwner || !actor.shopId) return
    if (await hasTeamPay(actor.employeeId, actor.shopId)) return
    const e = await db.employee.findByPk(employeeId, { attributes: ['bookable', 'salonDetailId'] })
    if (!e || e.bookable === false) return
    const who = await nameOfEmployee(employeeId)
    pushOwner(e.salonDetailId, 'Pay not set', `${who} was added by ${actor.name || 'a team member'}. Please set their pay.`)
  } catch (err) {
    console.error('[teamPay] new member push failed:', err.message)
  }
}

// ---- After pay is saved ----

const ukDay = (d) => DateTime.fromJSDate(new Date(d)).setZone(SHOP_ZONE).toISODate()
const round2 = (n) => Math.round(Number(n || 0) * 100) / 100

/**
 * Pay was set for the first time: count it from the day they joined.
 * Salary: the last paid day becomes the join day, so the weeks or months
 * since then are due. Commission: one record for each service they already
 * did (charged cancellations and no-shows at the charged share), skipping
 * any service that already has one.
 */
async function countFromJoinDay(employeeId) {
  const e = await db.employee.findByPk(employeeId, { attributes: ['id', 'createdAt'] })
  const w = await db.employeeWagesMethod.findOne({ where: { employeeId } })
  if (!e || !w) return
  const joined = ukDay(e.createdAt)
  const today = DateTime.now().setZone(SHOP_ZONE).toISODate()

  if (Number(w.wagesMethodId) === 2) {
    if (!w.prevSalaryDate && joined < today) await w.update({ prevSalaryDate: joined })
    return
  }
  if (Number(w.wagesMethodId) !== 1) return

  const pct = Number(w.value || 0)
  const done = new Set((await db.employeeCommission.findAll({ where: { employeeId }, attributes: ['jobId'] })).map((c) => Number(c.jobId)))
  const jobs = await db.jobs.findAll({
    where: { employeeId, status: ['complete', 'cancel', 'no-show'] },
    include: { model: db.booking, attributes: ['id', 'status', 'finalPayment', 'total', 'subTotal'] },
    attributes: ['id', 'bookingId', 'status', 'total'],
  })
  const rows = []
  for (const j of jobs) {
    if (done.has(Number(j.id)) || !j.booking) continue
    const b = j.booking
    if (j.status === 'complete') {
      if (['cancel', 'no-show'].includes(b.status)) continue
      const total = round2(j.total)
      rows.push({ jobId: j.id, bookingId: j.bookingId, employeeId, total, commission: round2(total * pct / 100), withPercentage: pct, appointmentClosed: b.finalPayment === 'paid' })
      continue
    }
    // A cancelled or no-show booking that was charged: the share charged.
    if (b.status !== j.status || b.finalPayment !== 'paid') continue
    // The same share as a client's cancellation (helper/cancelShare.js).
    const ratio = require('./cancelShare').chargedRatio({ charged: b.total, total: b.subTotal })
    if (!(ratio > 0)) continue
    const total = round2(Number(j.total || 0) * ratio)
    rows.push({ jobId: j.id, bookingId: j.bookingId, employeeId, total, commission: round2(total * pct / 100), withPercentage: pct, byJob: j.status, appointmentClosed: true })
  }
  if (rows.length) await db.employeeCommission.bulkCreate(rows)
}

/** After /addWagesMethod or /updateWagesMethod saved pay. */
async function afterPaySaved(req, employeeId, firstTime) {
  try {
    if (firstTime) await countFromJoinDay(employeeId)
  } catch (err) {
    console.error('[teamPay] count from join day failed:', err.message)
  }
  try {
    const actor = await actorOf(req)
    if (actor.isOwner || !actor.shopId) return
    const w = await db.employeeWagesMethod.findOne({ where: { employeeId } })
    const who = await nameOfEmployee(employeeId)
    pushOwner(actor.shopId, firstTime ? 'Pay set' : 'Pay changed',
      `${actor.name || 'A team member'} ${firstTime ? 'set' : 'changed'} ${who}'s pay: ${describePay(w)}.`)
  } catch (err) {
    console.error('[teamPay] pay push failed:', err.message)
  }
}

// ---- POST /pay-remind: a team member asks for their pay to be set ----

/** Staff in this branch, other than `exceptId`, who have Team pay. */
async function teamPayHolders(shopId, exceptId) {
  const staff = await db.employee.findAll({
    where: { salonDetailId: shopId, isOwner: { [Op.or]: [false, null] }, status: true, deleted: { [Op.or]: [false, null] } },
    attributes: ['id', 'userId'],
  })
  const out = []
  for (const m of staff) if (m.id !== exceptId && (await hasTeamPay(m.id, shopId))) out.push(m)
  return out
}

/**
 * The owner and anyone in the branch with Team pay get a push (and a row
 * in their notifications). Once a day per team member.
 */
async function remind(req, res) {
  const actor = await actorOf(req)
  if (!actor.shopId || !actor.employeeId || actor.isOwner) return deny(res, 'Only team members can send this.')
  const me = await db.employee.findByPk(actor.employeeId, { include: { model: db.employeeWagesMethod }, attributes: ['id', 'salonDetailId'] })
  if (!me) return deny(res, 'This team member is not in your shop.')
  if (me.employeeWagesMethod) return res.json({ status: '1', message: 'Your pay is already set.', data: { sent: false }, error: '' })

  const salon = await db.salonDetail.findByPk(actor.shopId, { attributes: ['userId'] })
  const managers = await teamPayHolders(actor.shopId, actor.employeeId)
  const userIds = [...new Set([salon?.userId, ...managers.map((m) => m.userId)].map(Number).filter((n) => n > 0))]
  if (!userIds.length) return deny(res, 'There is no one to remind.')

  const who = await nameOfEmployee(actor.employeeId)
  const title = 'Pay reminder'
  const body = `${who} is asking you to set their pay.`
  const dayStart = DateTime.now().setZone(SHOP_ZONE).startOf('day').toJSDate()
  const already = await db.pushNotification.count({ where: { userId: userIds, title, body, createdAt: { [Op.gte]: dayStart } } })
  if (already) return res.json({ status: '1', message: 'Reminder already sent today.', data: { sent: false }, error: '' })

  const data = { type: 'team_pay', salonId: String(actor.shopId), employeeId: String(actor.employeeId) }
  const devices = require('./staffDevices')
  for (const userId of userIds) {
    try {
      const tokens = await devices.ownDeviceTokens([userId])
      if (tokens.length) require('../utils/throwNotification')(tokens, { title, body }, { ...data }, userId)
      else await db.pushNotification.create({ at: new Date(), title, body, data, userId })
    } catch (err) {
      console.error('[teamPay] reminder failed:', err.message)
    }
  }
  const to = managers.length ? 'the shop owner and your manager' : 'the shop owner'
  return res.json({ status: '1', message: `Reminder sent to ${to}.`, data: { sent: true }, error: '' })
}

// ---- GET /pay-status: what the home screen shows ----

/**
 * { canSetPay, missing: [{ employeeId, name, joined, salonDetailId, branchName }],
 *   myPayMissing, askWho: 'owner' | 'owner or manager' }
 * The owner sees everyone in all their branches who takes bookings and has
 * no pay yet; a staff member with Team pay sees their branch (without
 * themselves and others with Team pay); a team member is told when their
 * own pay isn't set. Each person comes with their branch's name.
 */
async function status(req, res) {
  const actor = await actorOf(req)
  const out = { canSetPay: false, missing: [], myPayMissing: false, askWho: 'owner' }
  if (!actor.shopId) return res.json({ status: '1', message: 'Pay status', data: out, error: '' })

  let shopIds = []
  if (actor.isOwner) {
    const shop = await db.salonDetail.findByPk(actor.shopId, { attributes: ['userId'] })
    // Open and paused branches only: a closed branch can't be opened to set
    // pay, so its people would stay in the list for good.
    shopIds = (await db.salonDetail.findAll({
      where: { userId: shop.userId, closedAt: null, isExternalEmployee: { [Op.or]: [false, null] }, deleted: { [Op.or]: [false, null] } },
      attributes: ['id'],
    })).map((s) => s.id)
    out.canSetPay = true
  } else if (actor.employeeId) {
    out.canSetPay = await hasTeamPay(actor.employeeId, actor.shopId)
    if (out.canSetPay) shopIds = [actor.shopId]
    const me = await db.employee.findByPk(actor.employeeId, { include: { model: db.employeeWagesMethod }, attributes: ['id', 'bookable'] })
    out.myPayMissing = !!me && me.bookable !== false && !me.employeeWagesMethod
    if (out.myPayMissing) {
      const managers = await db.employee.findAll({
        where: { salonDetailId: actor.shopId, isOwner: { [Op.or]: [false, null] }, status: true, deleted: { [Op.or]: [false, null] } },
        attributes: ['id'],
      })
      for (const m of managers) {
        if (m.id !== actor.employeeId && (await hasTeamPay(m.id, actor.shopId))) { out.askWho = 'owner or manager'; break }
      }
    }
  }

  if (shopIds.length) {
    const rows = await db.employee.findAll({
      where: {
        salonDetailId: shopIds,
        isOwner: { [Op.or]: [false, null] },
        isExternalEmployee: { [Op.or]: [false, null] },
        status: true,
        deleted: { [Op.or]: [false, null] },
      },
      include: [
        { model: db.employeeWagesMethod, required: false },
        { model: db.user, attributes: ['firstName', 'lastName'] },
        { model: db.salonDetail, attributes: ['salonName'] },
      ],
      attributes: ['id', 'bookable', 'createdAt', 'salonDetailId'],
      order: [['createdAt', 'ASC']],
    })
    for (const r of rows) {
      if (r.employeeWagesMethod || r.bookable === false) continue
      if (!actor.isOwner && (r.id === actor.employeeId || (await ownTeamPay(r.id)))) continue
      out.missing.push({
        employeeId: r.id,
        name: r.user ? `${r.user.firstName || ''} ${r.user.lastName || ''}`.trim() : '',
        joined: ukDay(r.createdAt),
        salonDetailId: r.salonDetailId,
        branchName: r.salonDetail?.salonName || '',
      })
    }
  }
  return res.json({ status: '1', message: 'Pay status', data: out, error: '' })
}

module.exports = {
  hasTeamPay,
  blockReason,
  updateGuard,
  addGuard,
  keepPayLevel,
  stripFromDefaults,
  mayAddRenter,
  newMemberWithoutPay,
  countFromJoinDay,
  afterPaySaved,
  describePay,
  status,
  remind,
}
