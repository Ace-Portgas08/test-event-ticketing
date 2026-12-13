import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const error = (status, message) => Object.assign(new Error(message), { status });

export function createTicketingStore(databasePath = "data/tickets.sqlite", { now = Date.now, holdMs = 600_000 } = {}) {
  mkdirSync(dirname(databasePath), { recursive: true });
  const db = new DatabaseSync(databasePath);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, hash BLOB NOT NULL, salt BLOB NOT NULL, role TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, organizer_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, venue TEXT NOT NULL, date TEXT NOT NULL, price_cents INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS seats (id TEXT PRIMARY KEY, event_id TEXT NOT NULL REFERENCES events(id), label TEXT NOT NULL, status TEXT NOT NULL, UNIQUE(event_id, label));
    CREATE TABLE IF NOT EXISTS reservations (id TEXT PRIMARY KEY, seat_id TEXT NOT NULL REFERENCES seats(id), user_id TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS bookings (id TEXT PRIMARY KEY, reservation_id TEXT UNIQUE NOT NULL REFERENCES reservations(id), user_id TEXT NOT NULL REFERENCES users(id), amount_cents INTEGER NOT NULL, created_at INTEGER NOT NULL);
  `);

  function transaction(work) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (cause) {
      db.exec("ROLLBACK");
      throw cause;
    }
  }

  function expireHolds() {
    const cutoff = now();
    db.prepare("UPDATE seats SET status = 'available' WHERE id IN (SELECT seat_id FROM reservations WHERE status = 'active' AND expires_at <= ?)").run(cutoff);
    db.prepare("UPDATE reservations SET status = 'expired' WHERE status = 'active' AND expires_at <= ?").run(cutoff);
  }

  function register(email, password, role = "attendee") {
    email = String(email || "").trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email) || typeof password !== "string" || password.length < 8 || !["attendee", "organizer"].includes(role)) {
      throw error(400, "Valid email, password of at least 8 characters, and role are required");
    }
    if (db.prepare("SELECT 1 FROM users WHERE email = ?").get(email)) throw error(409, "Email already registered");
    const id = randomUUID(), salt = randomBytes(16);
    db.prepare("INSERT INTO users VALUES (?, ?, ?, ?, ?)").run(id, email, scryptSync(password, salt, 64), salt, role);
    return { id, email, role };
  }

  function login(email, password) {
    const user = db.prepare("SELECT * FROM users WHERE email = ?").get(String(email || "").trim().toLowerCase());
    if (!user || typeof password !== "string" || !timingSafeEqual(scryptSync(password, user.salt, 64), user.hash)) throw error(401, "Invalid credentials");
    const token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(createHash("sha256").update(token).digest("hex"), user.id, now() + 86_400_000);
    return { token, user: { id: user.id, email: user.email, role: user.role } };
  }

  function userForToken(token) {
    const user = token && db.prepare("SELECT users.id, users.email, users.role FROM sessions JOIN users ON users.id = sessions.user_id WHERE token_hash = ? AND expires_at > ?").get(createHash("sha256").update(token).digest("hex"), now());
    if (!user) throw error(401, "Sign in required");
    return user;
  }

  function createEvent(organizerId, { name, venue, date, seatCount, priceCents }) {
    if (typeof name !== "string" || !name.trim() || typeof venue !== "string" || !venue.trim() || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || !Number.isInteger(seatCount) || seatCount < 1 || seatCount > 1000 || !Number.isSafeInteger(priceCents) || priceCents < 0) {
      throw error(400, "Name, venue, date, seatCount (1-1000), and nonnegative priceCents are required");
    }
    const id = randomUUID();
    transaction(() => {
      db.prepare("INSERT INTO events VALUES (?, ?, ?, ?, ?, ?)").run(id, organizerId, name.trim(), venue.trim(), date.trim(), priceCents);
      const insert = db.prepare("INSERT INTO seats VALUES (?, ?, ?, 'available')");
      for (let i = 1; i <= seatCount; i++) insert.run(randomUUID(), id, `S${i}`);
    });
    return { id, name, venue, date, seatCount, priceCents };
  }

  function listEvents() {
    transaction(expireHolds);
    return db.prepare("SELECT events.id, events.name, events.venue, events.date, events.price_cents AS priceCents, COUNT(seats.id) AS seatCount, SUM(seats.status = 'available') AS availableCount FROM events JOIN seats ON seats.event_id = events.id GROUP BY events.id ORDER BY events.date, events.name").all();
  }

  function getAvailableSeats(eventId) {
    transaction(expireHolds);
    if (!db.prepare("SELECT 1 FROM events WHERE id = ?").get(eventId)) throw error(404, "Event not found");
    return db.prepare("SELECT id, label, status FROM seats WHERE event_id = ? ORDER BY label").all(eventId);
  }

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

  function bookingRow(where, id, userId) {
    return db.prepare(`SELECT bookings.id, bookings.reservation_id AS reservationId, bookings.amount_cents AS amountCents, bookings.created_at AS createdAt, seats.event_id AS eventId, seats.id AS seatId, seats.label AS seatLabel, events.name AS eventName FROM bookings JOIN reservations ON reservations.id = bookings.reservation_id JOIN seats ON seats.id = reservations.seat_id JOIN events ON events.id = seats.event_id WHERE ${where} = ? AND bookings.user_id = ?`).get(id, userId);
  }

  function checkout(reservationId, userId, paymentToken) {
    if (paymentToken !== "test_success") throw error(402, "Test payment declined");
    return transaction(() => {
      expireHolds();
      const reservation = db.prepare("SELECT reservations.*, seats.event_id, events.price_cents FROM reservations JOIN seats ON seats.id = reservations.seat_id JOIN events ON events.id = seats.event_id WHERE reservations.id = ? AND reservations.user_id = ?").get(reservationId, userId);
      if (!reservation) throw error(404, "Reservation not found");
      if (reservation.status === "confirmed") return { ...bookingRow("bookings.reservation_id", reservationId, userId), status: "confirmed" };
      if (reservation.status !== "active") throw error(409, "Reservation expired");
      const id = randomUUID();
      db.prepare("UPDATE reservations SET status = 'confirmed' WHERE id = ?").run(reservationId);
      db.prepare("UPDATE seats SET status = 'sold' WHERE id = ?").run(reservation.seat_id);
      db.prepare("INSERT INTO bookings VALUES (?, ?, ?, ?, ?)").run(id, reservationId, userId, reservation.price_cents, now());
      return { ...bookingRow("bookings.id", id, userId), status: "confirmed" };
    });
  }

  function confirmBooking(bookingId, userId) {
    const booking = bookingRow("bookings.id", bookingId, userId);
    if (!booking) throw error(404, "Booking not found");
    return { ...booking, status: "confirmed" };
  }

  return { register, login, userForToken, createEvent, listEvents, getAvailableSeats, reserveSeat, getReservation, checkout, confirmBooking, health: () => db.prepare("SELECT 1 AS ok").get().ok === 1, close: () => db.close() };
}
