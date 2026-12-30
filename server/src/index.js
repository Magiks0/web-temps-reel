import { createApp } from './app.js';

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10);

const { app, broadcaster } = createApp();

const server = app.listen(PORT, () => {
  console.log(`[server] à l'écoute sur http://localhost:${PORT}`);
});

// Arrêt propre : on ferme les flux SSE, sinon server.close() attendrait indéfiniment
// des connexions qui ne se terminent jamais d'elles-mêmes.
function shutdown(signal) {
  console.log(`[server] ${signal} reçu, arrêt`);
  broadcaster.closeAll();
  server.close(() => process.exit(0));
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
