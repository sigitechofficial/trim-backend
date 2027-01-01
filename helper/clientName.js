/**
 * The client's name on a booking, the same everywhere: the account name first,
 * then the name typed on the booking (walk-ins without an account).
 * The booking's own name can't come first: every booking made in the client app
 * carries the column default "Walkin Customer" there.
 */
const fullName = (row, first, last) => `${row?.[first] || ''} ${row?.[last] || ''}`.trim()

const clientName = (booking, account) =>
  fullName(account, 'firstName', 'lastName') || fullName(booking, 'clientFirstName', 'clientLastName')

const nameSql = (first, last) => `NULLIF(TRIM(CONCAT(IFNULL(${first}, ''), ' ', IFNULL(${last}, ''))), '')`

/** SQL for the same rule. `b` and `u` are the aliases of the bookings and users tables. */
const clientNameSql = (b, u) =>
  `COALESCE(${nameSql(`${u}.firstName`, `${u}.lastName`)}, ${nameSql(`${b}.clientFirstName`, `${b}.clientLastName`)})`

/** The client's name for a row of `jobs` (calendar tiles). */
const jobClientNameSql = `(SELECT ${clientNameSql('bookings', 'users')}
          FROM bookings
          LEFT JOIN users ON users.id = bookings.customerId
          WHERE bookings.id = jobs.bookingId
          LIMIT 1)`

/** The client's name for a row of `booking` (booking history). */
const bookingClientNameSql = `COALESCE(
        (SELECT ${nameSql('u.firstName', 'u.lastName')} FROM users u WHERE u.id = booking.customerId),
        ${nameSql('booking.clientFirstName', 'booking.clientLastName')},
        'Walk-in client')`

module.exports = { clientName,jobClientNameSql, bookingClientNameSql }
