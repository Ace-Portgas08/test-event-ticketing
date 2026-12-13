# Event Ticketing Platform

Build a production-style ticket booking system that handles inventory, concurrency, payments, and booking workflows.

## Requirements

- [ ] Users can browse events
- [ ] Users can select seats or tickets
- [ ] Users can reserve tickets
- [ ] Users can pay
- [ ] Users receive booking confirmation
- [ ] Organizers can create events

## Milestones

### Project Setup
- [ ] Backend running locally
- [ ] Database connected

### User & Authentication
- [ ] Authentication flow implemented

### Event Management
- [ ] Create event
- [ ] List events

### Ticket Inventory
- [ ] Display seats/tickets
- [ ] Track availability

### Booking Flow
- [ ] Reserve ticket
- [ ] Confirm booking

### Concurrency & Overselling
- [ ] Prevent double booking

### Payments & Confirmation
- [ ] Payment / checkout step
- [ ] Booking confirmation

## Getting Started

1. Clone this repository (Node.js 22.13 or newer is required for built-in SQLite)
2. Run `npm install`
3. Run `npm test` to see current test status
4. Run `npm start`, then open `http://localhost:3000/health` to verify the backend and SQLite connection. The database is stored in `data/tickets.sqlite`.
5. Implement features milestone by milestone
6. Push your changes — PrepVenture will track your progress

## Important

This is YOUR project. Build it in your own development environment (Cursor, VS Code, etc.).
PrepVenture will guide, test, and evaluate your work — not write it for you.
