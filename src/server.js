import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { createTicketingStore } from "./index.js";

function send(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 65_536) throw Object.assign(new Error("Request too large"), { status: 413 });
  }
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch { /* handled below */ }
  throw Object.assign(new Error("Expected a JSON object"), { status: 400 });
}

export function startServer({ port = 3000, databasePath = "data/tickets.sqlite", now, holdMs } = {}) {
  const store = createTicketingStore(databasePath, { now, holdMs });
  const server = createServer(async (request, response) => {
    try {
      const path = new URL(request.url, "http://localhost").pathname;
      const method = request.method;
      const token = request.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
      const user = () => store.userForToken(token);
      const attendee = () => {
        const account = user();
        if (account.role !== "attendee") throw Object.assign(new Error("Attendee account required"), { status: 403 });
        return account;
      };
      const organizer = () => {
        const account = user();
        if (account.role !== "organizer") throw Object.assign(new Error("Organizer account required"), { status: 403 });
        return account;
      };
      if (method === "GET" && path === "/health") return send(response, store.health() ? 200 : 503, { status: "ok", database: "connected" });
      if (method === "POST" && path === "/auth/register") {
        const { email, password, role } = await readJson(request);
        return send(response, 201, store.register(email, password, role));
      }
      if (method === "POST" && path === "/auth/login") {
        const { email, password } = await readJson(request);
        return send(response, 200, store.login(email, password));
      }
      if (method === "GET" && path === "/auth/me") return send(response, 200, user());
      if (method === "GET" && path === "/events") return send(response, 200, store.listEvents());
      if (method === "POST" && path === "/events") return send(response, 201, store.createEvent(organizer().id, await readJson(request)));
      const event = path.match(/^\/events\/([^/]+)$/);
      if (method === "GET" && event) return send(response, 200, store.getEvent(event[1]));
      const seats = path.match(/^\/events\/([^/]+)\/seats$/);
      if (method === "GET" && seats) return send(response, 200, store.getAvailableSeats(seats[1]));
      const reservations = path.match(/^\/events\/([^/]+)\/reservations$/);
      if (method === "POST" && reservations) return send(response, 201, store.reserveSeat(reservations[1], (await readJson(request)).seatId, attendee().id));
      const reservation = path.match(/^\/reservations\/([^/]+)$/);
      if (method === "GET" && reservation) return send(response, 200, store.getReservation(reservation[1], attendee().id));
      const cancel = path.match(/^\/reservations\/([^/]+)\/cancel$/);
      if (method === "POST" && cancel) return send(response, 200, store.cancelReservation(cancel[1], attendee().id));
      const checkout = path.match(/^\/reservations\/([^/]+)\/checkout$/);
      if (method === "POST" && checkout) return send(response, 200, store.checkout(checkout[1], attendee().id, (await readJson(request)).paymentToken));
      const booking = path.match(/^\/bookings\/([^/]+)$/);
      if (method === "GET" && booking) return send(response, 200, store.confirmBooking(booking[1], attendee().id));
      return send(response, 404, { error: "Not found" });
    } catch (cause) {
      send(response, cause.status || 500, { error: cause.status ? cause.message : "Internal server error" });
    }
  });
  server.listen(port, "127.0.0.1");
  server.on("close", () => store.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer({ port: Number(process.env.PORT || 3000) });
}
