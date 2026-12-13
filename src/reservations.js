import { randomUUID } from "node:crypto";

export function createReservationMethods(db, transaction, expireHolds, now, holdMs, error) {
  function reserveSeat(eventId, seatId, userId) {
    return transaction(() => {
      expireHolds();
      if (!db.prepare("SELECT 1 FROM seats WHERE id = ? AND event_id = ?").get(seatId, eventId)) throw error(404, "Seat not found");
      if (!db.prepare("UPDATE seats SET status = 'reserved' WHERE id = ? AND status = 'available'").run(seatId).changes) throw error(409, "Seat is unavailable");
      const reservation = { id: randomUUID(), eventId, seatId, userId, status: "active", expiresAt: now() + holdMs };
      db.prepare("INSERT INTO reservations VALUES (?, ?, ?, 'active', ?)").run(reservation.id, seatId, userId, reservation.expiresAt);
      return reservation;
    });
  }

  function getReservation(reservationId, userId) {
    transaction(expireHolds);
    const row = db.prepare("SELECT reservations.id, reservations.seat_id AS seatId, seats.event_id AS eventId, reservations.status, reservations.expires_at AS expiresAt FROM reservations JOIN seats ON seats.id = reservations.seat_id WHERE reservations.id = ? AND reservations.user_id = ?").get(reservationId, userId);
    if (!row) throw error(404, "Reservation not found");
    return row;
  }

  function cancelReservation(reservationId, userId) {
    return transaction(() => {
      expireHolds();
      const row = db.prepare("SELECT seat_id, status FROM reservations WHERE id = ? AND user_id = ?").get(reservationId, userId);
      if (!row) throw error(404, "Reservation not found");
      if (row.status !== "active") throw error(409, "Only active reservations can be cancelled");
      db.prepare("UPDATE reservations SET status = 'cancelled' WHERE id = ?").run(reservationId);
      db.prepare("UPDATE seats SET status = 'available' WHERE id = ?").run(row.seat_id);
      return { id: reservationId, status: "cancelled" };
    });
  }

  return { reserveSeat, getReservation, cancelReservation };
}
