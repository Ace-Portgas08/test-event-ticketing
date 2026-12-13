import { randomUUID } from "node:crypto";

export function createCheckoutMethods(db, transaction, expireHolds, now, error) {
  function bookingRow(where, id, userId) {
    return db.prepare(`SELECT bookings.id, bookings.reservation_id AS reservationId, bookings.amount_cents AS amountCents, bookings.created_at AS createdAt, seats.event_id AS eventId, seats.id AS seatId, seats.label AS seatLabel, events.name AS eventName, payments.id AS paymentId, COALESCE(payments.status, 'succeeded') AS paymentStatus FROM bookings JOIN reservations ON reservations.id = bookings.reservation_id JOIN seats ON seats.id = reservations.seat_id JOIN events ON events.id = seats.event_id LEFT JOIN payments ON payments.booking_id = bookings.id WHERE ${where} = ? AND bookings.user_id = ?`).get(id, userId);
  }

  function checkout(reservationId, userId, paymentToken) {
    if (paymentToken !== "test_success") throw error(402, "Test payment declined");
    return transaction(() => {
      expireHolds();
      const reservation = db.prepare("SELECT reservations.*, seats.event_id, events.price_cents FROM reservations JOIN seats ON seats.id = reservations.seat_id JOIN events ON events.id = seats.event_id WHERE reservations.id = ? AND reservations.user_id = ?").get(reservationId, userId);
      if (!reservation) throw error(404, "Reservation not found");
      if (reservation.status === "confirmed") return { ...bookingRow("bookings.reservation_id", reservationId, userId), status: "confirmed" };
      if (reservation.status !== "active") throw error(409, "Reservation expired or cancelled");
      const id = randomUUID();
      db.prepare("UPDATE reservations SET status = 'confirmed' WHERE id = ?").run(reservationId);
      db.prepare("UPDATE seats SET status = 'sold' WHERE id = ?").run(reservation.seat_id);
      db.prepare("INSERT INTO bookings VALUES (?, ?, ?, ?, ?)").run(id, reservationId, userId, reservation.price_cents, now());
      db.prepare("INSERT INTO payments VALUES (?, ?, ?, 'succeeded')").run(randomUUID(), id, reservation.price_cents);
      return { ...bookingRow("bookings.id", id, userId), status: "confirmed" };
    });
  }

  function confirmBooking(bookingId, userId) {
    const booking = bookingRow("bookings.id", bookingId, userId);
    if (!booking) throw error(404, "Booking not found");
    return { ...booking, status: "confirmed" };
  }

  return { checkout, confirmBooking };
}
