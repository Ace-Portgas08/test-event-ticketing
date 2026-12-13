import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

export function startServer({ port = 3000, databasePath = "data/tickets.sqlite" } = {}) {
  mkdirSync(dirname(databasePath), { recursive: true });
  const database = new DatabaseSync(databasePath);
  const server = createServer((request, response) => {
    if (request.url !== "/health") {
      response.writeHead(404).end();
      return;
    }

    const databaseConnected = database.prepare("SELECT 1 AS ok").get().ok === 1;
    response.writeHead(databaseConnected ? 200 : 503, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ status: databaseConnected ? "ok" : "error", database: databaseConnected ? "connected" : "unavailable" }));
  });
  server.listen(port);
  server.on("close", () => database.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServer({ port: Number(process.env.PORT || 3000) });
}
