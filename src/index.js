import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createEventMethods } from "./events.js";
import { createReservationMethods } from "./reservations.js";
import { createCheckoutMethods } from "./checkout.js";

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
    CREATE UNIQUE INDEX IF NOT EXISTS one_live_reservation_per_seat ON reservations(seat_id) WHERE status IN ('active', 'confirmed');
    CREATE TABLE IF NOT EXISTS bookings (id TEXT PRIMARY KEY, reservation_id TEXT UNIQUE NOT NULL REFERENCES reservations(id), user_id TEXT NOT NULL REFERENCES users(id), amount_cents INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, booking_id TEXT UNIQUE NOT NULL REFERENCES bookings(id), amount_cents INTEGER NOT NULL, status TEXT NOT NULL);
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

  const { createEvent, listEvents, getEvent, getAvailableSeats } = createEventMethods(db, transaction, expireHolds, error);
  const { reserveSeat, getReservation, cancelReservation } = createReservationMethods(db, transaction, expireHolds, now, holdMs, error);
  const { checkout, confirmBooking } = createCheckoutMethods(db, transaction, expireHolds, now, error);

  return { register, login, userForToken, createEvent, listEvents, getEvent, getAvailableSeats, reserveSeat, getReservation, cancelReservation, checkout, confirmBooking, health: () => db.prepare("SELECT 1 AS ok").get().ok === 1, close: () => db.close() };
}
