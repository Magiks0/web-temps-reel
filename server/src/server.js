import { createServer as createHttpServer } from 'node:http';
import { createApp } from './app.js';
import { attachWebSocket } from './wsServer.js';

/**
 * Crée le serveur HTTP + WebSocket sans l'écouter : utilisé par index.js et par les
 * scripts de vérification, qui le démarrent sur un port libre.
 */
export function createServer(options = {}) {
  const { app, broadcaster } = createApp();
  const httpServer = createHttpServer(app);
  const ws = attachWebSocket(httpServer, options);

  return {
    httpServer,
    ws,
    listen(port) {
      return new Promise((resolve) => httpServer.listen(port, () => resolve(httpServer.address())));
    },
    async close() {
      broadcaster.closeAll();
      await ws.close();
      await new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}
