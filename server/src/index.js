import { createServer } from './server.js';

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10);

const server = createServer({
  heartbeatMs: Number.parseInt(process.env.HEARTBEAT_MS ?? '30000', 10),
});

server.listen(PORT).then(() => {
  console.log(`[server] à l'écoute sur http://localhost:${PORT} (WebSocket : /ws)`);
});

// Arrêt propre : les connexions longues (WebSocket, SSE) sont fermées explicitement, sinon
// httpServer.close() attendrait indéfiniment qu'elles se terminent d'elles-mêmes.
async function shutdown(signal) {
  console.log(`[server] ${signal} reçu, arrêt`);
  await server.close();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
