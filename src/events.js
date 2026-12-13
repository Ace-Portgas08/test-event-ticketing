import { randomUUID } from "node:crypto";

export function createEventMethods(db, transaction, expireHolds, error) {
  const eventFields = "events.id, events.name, events.venue, events.date, events.price_cents AS priceCents, COUNT(seats.id) AS seatCount, SUM(seats.status = 'available') AS availableCount, SUM(seats.status = 'reserved') AS reservedCount, SUM(seats.status = 'sold') AS soldCount";

  function createEvent(organizerId, { name, venue, date, seatCount, priceCents }) {
    if (typeof name !== "string" || !name.trim() || typeof venue !== "string" || !venue.trim() || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || !Number.isInteger(seatCount) || seatCount < 1 || seatCount > 1000 || !Number.isSafeInteger(priceCents) || priceCents < 0) {
      throw error(400, "Name, venue, date, seatCount (1-1000), and nonnegative priceCents are required");
    }
    const id = randomUUID();
    transaction(() => {
      db.prepare("INSERT INTO events VALUES (?, ?, ?, ?, ?, ?)").run(id, organizerId, name.trim(), venue.trim(), date, priceCents);
      const insert = db.prepare("INSERT INTO seats VALUES (?, ?, ?, 'available')");
      for (let i = 1; i <= seatCount; i++) insert.run(randomUUID(), id, `S${i}`);
    });
    return { id, name: name.trim(), venue: venue.trim(), date, seatCount, priceCents };
  }

  function listEvents() {
    transaction(expireHolds);
    return db.prepare(`SELECT ${eventFields} FROM events JOIN seats ON seats.event_id = events.id GROUP BY events.id ORDER BY events.date, events.name`).all();
  }

  function getEvent(eventId) {
    transaction(expireHolds);
    const event = db.prepare(`SELECT ${eventFields} FROM events JOIN seats ON seats.event_id = events.id WHERE events.id = ? GROUP BY events.id`).get(eventId);
    if (!event) throw error(404, "Event not found");
    return event;
  }

  function getAvailableSeats(eventId) {
    if (!db.prepare("SELECT 1 FROM events WHERE id = ?").get(eventId)) throw error(404, "Event not found");
    transaction(expireHolds);
    return db.prepare("SELECT id, label, status FROM seats WHERE event_id = ? ORDER BY label").all(eventId);
  }

  return { createEvent, listEvents, getEvent, getAvailableSeats };
}
