module.exports = (sequelize, DataTypes) => {
  const booking = sequelize.define('booking', {
    status: {
      type: DataTypes.ENUM(
        'pending',
        'book',
        'complete',
        'cancel',
        'no-show',
        'save-unpaid',
        'requested',
      ),
      allowNull: false,
      defaultValue: 'book',
    },
    subTotal: {
      type: DataTypes.DECIMAL(20, 2),
      allowNull: true,
      defaultValue: 0,
    },
    platformFee: {
      type: DataTypes.DECIMAL(20, 2),
      defaultValue: 0,
    },
    discount: {
      type: DataTypes.DECIMAL(20, 2),
      allowNull: true,
      defaultValue: 0,
    },
    total: {
      type: DataTypes.DECIMAL(20, 2),
      allowNull: true,
      defaultValue: 0,
    },
    initialPayment: {
      type: DataTypes.DECIMAL(20, 2),
      allowNull: true,
      defaultValue: 0,
    },
    actualCapturedAmount: {
      // after complete , cancel or no-show
      type: DataTypes.DECIMAL(20, 2),
      allowNull: true,
      defaultValue: 0,
    },
    finalPayment: {
      type: DataTypes.ENUM('paid', 'unpaid'),
      allowNull: false,
      defaultValue: 'unpaid',
    },
    promoCode: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    note: {
      type: DataTypes.STRING(),
      allowNull: true,
    },
    salonNote: {
      type: DataTypes.STRING(),
      allowNull: true,
    },
    startTime: {
      type: DataTypes.TIME,
      allowNull: true,
    },
    endTime: {
      type: DataTypes.TIME,
      allowNull: true,
    },
    reScheduleCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    duration: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    on: {
      type: DataTypes.DATEONLY,
      allowNull: true,
    },
    tip: {
      type: DataTypes.DECIMAL(20, 2),
      defaultValue: 0,
    },
    stripeCardId: {
      type: DataTypes.STRING(),
      allowNull: true,
    },
    initialPaymentIntend: {
      type: DataTypes.STRING(),
      allowNull: true,
    },
    finalPaymentIntend: {
      type: DataTypes.STRING(),
      allowNull: true,
    },
    upFrontPaymentPercentage: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    paymentMethod: {
      type: DataTypes.ENUM('card', 'cash', 'tap_to_pay'),
      allowNull: false,
      defaultValue: 'card',
    },
    rating: {
      type: DataTypes.ENUM('pending', 'done', 'skiped', 'cancel'),
      allowNull: false,
      defaultValue: 'pending',
    },
    clientRemoved: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },
    cancellationPolicyVersion: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    reschedulePolicyVersion: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    upFrontPolicyVersion: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    noshowPolicyVersion: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    by: {
      type: DataTypes.ENUM('online', 'walkin'),
      allowNull: false,
      defaultValue: 'walkin',
    },
    noshowCharges: {
      type: DataTypes.DECIMAL(20, 2),
      defaultValue: 0,
    },
    cancellationCharges: {
      type: DataTypes.DECIMAL(20, 2),
      defaultValue: 0,
    },
    penaltyAmount: {
      type: DataTypes.DECIMAL(20, 2),
      defaultValue: 0,
    },
    refundAmount: {
      type: DataTypes.DECIMAL(20, 2),
      defaultValue: 0,
    },
    customerStatus: {
      type: DataTypes.ENUM('repeat', 'new'),
      allowNull: false,
      defaultValue: 'new',
    },
    feedback: {
      type: DataTypes.STRING(),
      allowNull: true,
    },
    salonReply: {
      type: DataTypes.STRING(),
      allowNull: true,
    },
    penaltyPaymentIntend: {
      type: DataTypes.STRING(),
      allowNull: true,
    },
    penaltyAmount: {
      type: DataTypes.DECIMAL(20, 2),
      defaultValue: 0,
    },
    refundPaymentIntend: {
      type: DataTypes.STRING(),
      allowNull: true,
    },
    clientFirstName: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: 'Walkin',
    },
    clientLastName: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: 'Customer',
    },

    countryCode: {
      type: DataTypes.STRING(10),
      allowNull: true,
      defaultValue: '',
    },
    phoneNum: {
      type: DataTypes.STRING(15),
      allowNull: true,
      defaultValue: '',
    },
    reminderSent: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },
    vatAmount:{
      type:DataTypes.STRING(),
      allowNull:true,
    },
    vatOriginalAmount:{
      type:DataTypes.STRING(),
      allowNull:true,
    },
    twoHoursReminder: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },
    // Manual approval: a 'requested' booking must be answered before this time.
    requestExpiresAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    respondedAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    // 'accepted' | 'declined' | 'expired' | 'withdrawn' (client cancelled while waiting).
    // Declined/expired/withdrawn bookings use status 'cancel' so existing flows treat them as cancelled.
    requestOutcome: {
      type: DataTypes.STRING(16),
      allowNull: true,
    },
    requestReminderSent: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },
    // Chair renter moved shop after this booking's day: the address the client
    // actually went to (addressDBS id). Null = use the salon's current address.
    visitAddressId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    // Accept with a new time: the shop moved the request and waits for the
    // client to confirm (requestOutcome 'proposed'). previous* = the time the
    // client originally asked for.
    previousOn: { type: DataTypes.DATEONLY, allowNull: true },
    previousStartTime: { type: DataTypes.TIME, allowNull: true },
    previousEndTime: { type: DataTypes.TIME, allowNull: true },
    proposalComment: { type: DataTypes.STRING(500), allowNull: true },
    // Staff the client originally asked for, when the shop suggested someone else.
    previousStaffName: { type: DataTypes.STRING(255), allowNull: true },
    proposedAt: { type: DataTypes.DATE, allowNull: true },
    // How many times the shop has suggested a new time (at most 2).
    proposalCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // What the client wrote when declining a suggested time.
    clientDeclineNote: { type: DataTypes.STRING(500), allowNull: true },
    // When the client declined a suggested time (tells an expiry while back
    // with the shop apart from one while waiting on the client).
    clientDeclinedAt: { type: DataTypes.DATE, allowNull: true },
    // Who answered the request for the shop (owner or staff name).
    respondedByName: { type: DataTypes.STRING(255), allowNull: true },
    // Loyalty reward used on this booking (set by the server, never the app).
    loyaltyDiscount: { type: DataTypes.DECIMAL(20, 2), allowNull: false, defaultValue: 0 },
    loyaltyPercentage: { type: DataTypes.DECIMAL(5, 2), allowNull: true },
    loyaltyCardId: { type: DataTypes.INTEGER, allowNull: true },
    // Mobile barber visit: the barber travels to the client's address
    // (visitAddressId). travelFee is part of total, set by the server.
    isMobileVisit: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    travelFee: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
    travelMiles: { type: DataTypes.DECIMAL(6, 1), allowNull: true },
    // Home visit day (helper/mobileVisitStatus.js): barber set off with an ETA,
    // arrived, and the one-off reminder / running-late notice times.
    onTheWayAt: { type: DataTypes.DATE, allowNull: true },
    etaMinutes: { type: DataTypes.INTEGER, allowNull: true },
    arrivedAt: { type: DataTypes.DATE, allowNull: true },
    arrivedDistanceM: { type: DataTypes.INTEGER, allowNull: true }, // metres from the pin at I've arrived
    // Where the barber was at On my way / I've arrived, and checks against fake GPS.
    onTheWayLat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    onTheWayLng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    arrivedLat: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    arrivedLng: { type: DataTypes.DECIMAL(10, 7), allowNull: true },
    arrivedAccuracyM: { type: DataTypes.INTEGER, allowNull: true },
    mockAttempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    // null, 'suspicious' (too fast from On my way) or 'mock' (fake location seen before)
    arrivalFlag: { type: DataTypes.STRING(16), allowNull: true },
    // Client's answer to "Is your barber here?": 'yes', 'no' or 'auto_yes' (no answer in time)
    clientConfirm: { type: DataTypes.STRING(8), allowNull: true },
    clientConfirmAt: { type: DataTypes.DATE, allowNull: true },
    barberRemindedAt: { type: DataTypes.DATE, allowNull: true },
    lateNoticeAt: { type: DataTypes.DATE, allowNull: true },
    // The Stripe connected account the card payment was taken on (deposit,
    // hold or saved card). Later refunds, captures and fees use this account.
    // Null for older bookings: those used the branch's own account.
    stripeAccountId: { type: DataTypes.STRING(64), allowNull: true },
  })

  booking.associate = (models) => {
    models.user.hasMany(booking, { foreignKey: 'customerId' })
    booking.belongsTo(models.user, { foreignKey: 'customerId' })

    models.salonDetail.hasMany(booking)
    booking.belongsTo(models.salonDetail)

    booking.hasMany(models.bookingHistory)
    models.bookingHistory.belongsTo(booking)

    booking.hasOne(models.cancelledBooking)
    models.cancelledBooking.belongsTo(booking)

    booking.hasMany(models.rating)
    models.rating.belongsTo(booking)

    booking.hasMany(models.rentChairEarning)
    models.rentChairEarning.belongsTo(booking)

    booking.hasMany(models.employeeCommission)
    models.employeeCommission.belongsTo(booking)

    booking.hasMany(models.tip)
    models.tip.belongsTo(booking)

    booking.hasMany(models.couponOnBooking)
    models.couponOnBooking.belongsTo(booking)
  }

  return booking
}
