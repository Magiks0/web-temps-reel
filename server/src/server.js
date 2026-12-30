import { createServer as createHttpServer } from 'node:http';
import { createApp } from './app.js';
import { attachWebSocket } from './wsServer.js';

/**
 * Crée le serveur HTTP + WebSocket sans l'écouter : utilisé par index.js et par les
 * scripts de vérification, qui le démarrent sur un port libre.
 */
export function createServer(options = {}) {
  let ws = null;
  const app = createApp({ getConnections: () => ws?.size ?? 0 });
  const httpServer = createHttpServer(app);
  ws = attachWebSocket(httpServer, options);

  return {
    httpServer,
    ws,
    listen(port) {
      return new Promise((resolve) => httpServer.listen(port, () => resolve(httpServer.address())));
    },
    async close() {
      await ws.close();
      await new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}
