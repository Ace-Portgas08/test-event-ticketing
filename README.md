# Event Ticketing Platform

Build a production-style ticket booking system that handles inventory, concurrency, payments, and booking workflows.

## Requirements

- [x] Users can browse events
- [x] Users can select seats or tickets
- [x] Users can reserve tickets
- [x] Users can complete a simulated payment
- [x] Users receive booking confirmation
- [x] Organizers can create events

## Milestones

### Project Setup
- [x] Backend running locally
- [x] Database connected

### User & Authentication
- [x] Authentication flow implemented

### Event Management
- [x] Create event
- [x] List events

### Ticket Inventory
- [x] Display seats/tickets
- [x] Track availability

### Booking Flow
- [x] Reserve ticket
- [x] Confirm booking

### Concurrency & Overselling
- [x] Prevent double booking

### Payments & Confirmation
- [x] Simulated payment / checkout step
- [x] Booking confirmation

## Getting Started

1. Clone this repository (Node.js 22.13 or newer is required for built-in SQLite)
2. Run `npm install`
3. Run `npm test` to verify the API and booking flow
4. Run `npm start`, then open `http://localhost:3000/health` to verify the backend and SQLite connection. The database is stored in `data/tickets.sqlite`.
5. Use the API below. The server listens on `127.0.0.1:3000` (set `PORT` to change the port).

## API

Send and receive JSON. Register an `attendee` or `organizer` with an email and a password of at least 8 characters. Login returns a bearer token valid for one day; send it as `Authorization: Bearer <token>`.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/auth/register` | `{ "email": "buyer@example.com", "password": "password123", "role": "attendee" }` |
| POST | `/auth/login` | `{ "email": "buyer@example.com", "password": "password123" }` |
| GET | `/auth/me` | Read the signed-in user |
| POST | `/events` | Organizer creates an event with `name`, `venue`, `date`, `seatCount`, and `priceCents` |
| GET | `/events` | List events and available, reserved, and sold seat counts |
| GET | `/events/:eventId` | Read one event and its seat counts |
| GET | `/events/:eventId/seats` | List seats and their `available`, `reserved`, or `sold` status |
| POST | `/events/:eventId/reservations` | Attendee reserves a seat with `{ "seatId": "..." }` for 10 minutes |
| GET | `/reservations/:reservationId` | Attendee checks a hold |
| POST | `/reservations/:reservationId/cancel` | Attendee releases an active hold |
| POST | `/reservations/:reservationId/checkout` | Attendee pays with `{ "paymentToken": "test_success" }` |
| GET | `/bookings/:bookingId` | Attendee reads their booking confirmation |

The checkout is a **local test simulator**: `test_success` succeeds and any other token returns HTTP 402. No money moves. A successful checkout stores a payment receipt and confirms the reservation in one transaction. The booking response includes `paymentId` and `paymentStatus`, and can be retrieved again through the booking endpoint. SQLite's transaction and conditional seat update ensure that only one attendee can reserve a seat at a time. Expired holds are released on the next read or reservation attempt. This local demo has no email delivery or external payment provider.

## Important

This is YOUR project. Build it in your own development environment (Cursor, VS Code, etc.).
PrepVenture will guide, test, and evaluate your work — not write it for you.
