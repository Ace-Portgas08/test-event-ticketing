import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../src/server.js";

async function withServer(run, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), "ticketing-flow-"));
  const server = startServer({ port: 0, databasePath: join(directory, "tickets.sqlite"), ...options });
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const api = async (method, path, body, token) => {
      const response = await fetch(base + path, {
        method,
        headers: { ...(body && { "Content-Type": "application/json" }), ...(token && { Authorization: `Bearer ${token}` }) },
        ...(body && { body: JSON.stringify(body) }),
      });
      return { status: response.status, data: await response.json() };
    };
    await run(api);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    rmSync(directory, { recursive: true, force: true });
  }
}

async function account(api, email, role) {
  assert.equal((await api("POST", "/auth/register", { email, password: "password123", role })).status, 201);
  const login = await api("POST", "/auth/login", { email, password: "password123" });
  assert.equal(login.status, 200);
  return login.data.token;
}

test("authentication checks passwords and organizer role", () => withServer(async (api) => {
  const organizer = await account(api, "org@example.com", "organizer");
  const attendee = await account(api, "buyer@example.com", "attendee");
  assert.equal((await api("POST", "/auth/login", { email: "org@example.com", password: "wrongpass" })).status, 401);
  assert.equal((await api("GET", "/auth/me")).status, 401);
  assert.equal((await api("GET", "/auth/me", undefined, organizer)).data.role, "organizer");
  assert.equal((await api("POST", "/events", { name: "Concert", venue: "Hall", date: "2027-01-01", seatCount: 2, priceCents: 500 }, attendee)).status, 403);
}));

test("organizers create events; everyone can list events and seats", () => withServer(async (api) => {
  const organizer = await account(api, "org@example.com", "organizer");
  assert.equal((await api("POST", "/events", { name: "Bad date", venue: "Hall", date: "tomorrow", seatCount: 2, priceCents: 500 }, organizer)).status, 400);
  const created = await api("POST", "/events", { name: "Concert", venue: "Hall", date: "2027-01-01", seatCount: 2, priceCents: 500 }, organizer);
  assert.equal(created.status, 201);
  const events = await api("GET", "/events");
  assert.equal(events.data.length, 1);
  assert.equal(events.data[0].availableCount, 2);
  const detail = await api("GET", `/events/${created.data.id}`);
  assert.equal(detail.data.name, "Concert");
  assert.equal(detail.data.priceCents, 500);
  assert.equal((await api("GET", "/events/missing")).status, 404);
  const seats = await api("GET", `/events/${created.data.id}/seats`);
  assert.deepEqual(seats.data.map((seat) => seat.status), ["available", "available"]);
}));

test("one buyer wins a seat; test checkout confirms a booking", () => withServer(async (api) => {
  const organizer = await account(api, "org@example.com", "organizer");
  const first = await account(api, "first@example.com", "attendee");
  const second = await account(api, "second@example.com", "attendee");
  const event = (await api("POST", "/events", { name: "Show", venue: "Hall", date: "2027-01-01", seatCount: 1, priceCents: 500 }, organizer)).data;
  const seat = (await api("GET", `/events/${event.id}/seats`)).data[0];
  const attempts = await Promise.all([first, second].map((token) => api("POST", `/events/${event.id}/reservations`, { seatId: seat.id }, token)));
  assert.deepEqual(attempts.map((attempt) => attempt.status).sort(), [201, 409]);
  const winner = attempts[0].status === 201 ? first : second;
  const loser = attempts[0].status === 201 ? second : first;
  const reservation = attempts.find((attempt) => attempt.status === 201).data;
  assert.equal((await api("GET", `/events/${event.id}/seats`)).data[0].status, "reserved");
  assert.equal((await api("GET", `/events/${event.id}`)).data.reservedCount, 1);
  assert.equal((await api("POST", `/reservations/${reservation.id}/checkout`, { paymentToken: "test_decline" }, winner)).status, 402);
  assert.equal((await api("GET", `/reservations/${reservation.id}`, undefined, winner)).data.status, "active");
  const checkout = await api("POST", `/reservations/${reservation.id}/checkout`, { paymentToken: "test_success" }, winner);
  assert.equal(checkout.status, 200);
  assert.equal(checkout.data.status, "confirmed");
  assert.equal(checkout.data.paymentStatus, "succeeded");
  assert.ok(checkout.data.paymentId);
  assert.equal(checkout.data.amountCents, 500);
  const confirmation = await api("GET", `/bookings/${checkout.data.id}`, undefined, winner);
  assert.equal(confirmation.data.seatLabel, "S1");
  assert.equal(confirmation.data.paymentId, checkout.data.paymentId);
  assert.equal((await api("GET", `/bookings/${checkout.data.id}`, undefined, loser)).status, 404);
  assert.equal((await api("GET", `/events/${event.id}/seats`)).data[0].status, "sold");
  assert.equal((await api("GET", `/events/${event.id}`)).data.soldCount, 1);
  assert.equal((await api("POST", `/events/${event.id}/reservations`, { seatId: seat.id }, loser)).status, 409);
  assert.equal((await api("POST", `/reservations/${reservation.id}/checkout`, { paymentToken: "test_success" }, winner)).data.id, checkout.data.id);
}));

test("expired holds release seats and cannot be checked out", () => {
  let clock = 1_000_000;
  return withServer(async (api) => {
    const organizer = await account(api, "org@example.com", "organizer");
    const buyer = await account(api, "buyer@example.com", "attendee");
    const event = (await api("POST", "/events", { name: "Show", venue: "Hall", date: "2027-01-01", seatCount: 1, priceCents: 500 }, organizer)).data;
    const seat = (await api("GET", `/events/${event.id}/seats`)).data[0];
    const reservation = (await api("POST", `/events/${event.id}/reservations`, { seatId: seat.id }, buyer)).data;
    clock += 1001;
    assert.equal((await api("GET", `/events/${event.id}/seats`)).data[0].status, "available");
    assert.equal((await api("POST", `/reservations/${reservation.id}/checkout`, { paymentToken: "test_success" }, buyer)).status, 409);
    const replacement = await api("POST", `/events/${event.id}/reservations`, { seatId: seat.id }, buyer);
    assert.equal(replacement.status, 201);
    assert.equal((await api("POST", `/reservations/${replacement.data.id}/cancel`, undefined, buyer)).data.status, "cancelled");
    assert.equal((await api("GET", `/events/${event.id}/seats`)).data[0].status, "available");
    assert.equal((await api("POST", `/reservations/${replacement.data.id}/checkout`, { paymentToken: "test_success" }, buyer)).status, 409);
  }, { now: () => clock, holdMs: 1000 });
});
